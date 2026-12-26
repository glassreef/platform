import { expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createGlassReefConnectServer,
  type GlassReefConnectInstance,
} from '../packages/glassreef-connect/src/server';

test.describe('Go-Live Setup Wizard & ReconnectBanner E2E (Sandbox glassreef-connect)', () => {
  let tmpDir: string;
  let connectServer: GlassReefConnectInstance;
  let connectBaseUrl: string;
  let keysDir: string;

  test.beforeAll(async () => {
    tmpDir = mkdtempSync(path.join(tmpdir(), 'glassreef-e2e-connect-'));
    keysDir = path.join(tmpDir, 'keys');
    connectServer = createGlassReefConnectServer({
      dbPath: path.join(tmpDir, 'glassreef-connect.sqlite'),
      keyDir: path.join(tmpDir, 'jwks'),
      gatewayKeysDir: keysDir,
      masterKey: '11'.repeat(32),
      port: 0,
      sandboxMode: true,
      defaultTenantId: 'tenant-e2e',
    });
    const started = await connectServer.start();
    connectBaseUrl = started.baseUrl;
  });

  test.afterAll(async () => {
    await connectServer.stop();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  test('hot-reloads LLM key, completes 1-click Sandbox Gmail OAuth, and surfaces ReconnectBanner on token expiry', async ({
    page,
    request,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Proxy /api/connectors/* from the Vite preview page to our live in-process glassreef-connect
    await page.route(/\/api\/connectors(\/.*)?$/, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const targetUrl = `${connectBaseUrl}${url.pathname}${url.search}`;
      const method = req.method();
      const body = req.postData();
      const upstream = await request.fetch(targetUrl, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(body ? { data: body } : {}),
      });
      await route.fulfill({
        status: upstream.status(),
        headers: upstream.headers(),
        body: await upstream.body(),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Launch GlassReef Demo/i }).click();
    await expect(page.getByTestId('factory-kanban-viewport')).toBeVisible({ timeout: 15_000 });

    // Open Go-Live Setup Wizard from server switcher menu
    await page.getByRole('button', { name: 'Switch factory server' }).click();
    await page.getByRole('menuitem', { name: /Go-Live Setup & Connectors/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();

    // Advance from Step 0 (Server) to Step 1 (LLM Provider / Gateway & API Key)
    await page.getByRole('button', { name: /Next/i }).click();
    await expect(page.getByText(/2\. LLM Provider \/ Gateway/i)).toBeVisible({ timeout: 10_000 });

    // Step 1: Hot-reload LLM API key via glassreef-connect
    const apiKeyInput = page.locator('input[type="password"]').first();
    await apiKeyInput.fill('sk-ant-e2e-sandbox-key-12345');
    await page.getByRole('button', { name: 'Save & Hot-Reload', exact: true }).click();
    await expect(apiKeyInput).toHaveValue('', { timeout: 10_000 });

    // Verify watched key file was written atomically on disk
    const keyFile = readFileSync(path.join(keysDir, 'anthropic.key'), 'utf8');
    expect(keyFile).toBe('sk-ant-e2e-sandbox-key-12345');

    // Step 5: Navigate to Domain Connectors tab
    await page.getByRole('button', { name: /Connectors/i }).first().click();
    await expect(page.getByText(/OAuth Connectors \(Dev Sandbox\)/i)).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText('Business Gmail')).toBeVisible();

    // Click Connect on Business Gmail -> opens real Sandbox OAuth consent page in popup
    const popupPromise = page.waitForEvent('popup');
    const gmailRow = page
      .locator('div', { hasText: 'Business Gmail' })
      .filter({ has: page.getByRole('button', { name: 'Connect', exact: true }) })
      .last();
    await gmailRow.getByRole('button', { name: 'Connect', exact: true }).click();
    const popup = await popupPromise;
    await expect(popup.getByRole('heading', { name: /GlassReef Dev Sandbox OAuth/i })).toBeVisible({
      timeout: 10_000,
    });
    await popup.getByRole('link', { name: /Approve & Connect/i }).click();
    await popup.waitForURL(/connector=google_gmail&status=connected/, { timeout: 10_000 });
    await popup.close();

    // Refresh connectors inside wizard and verify Connected state
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByText(/owner@sandbox-studio\.example \(Gmail\)/i)).toBeVisible({
      timeout: 10_000,
    });

    // Fetch connectionId & trigger simulate-expire on glassreef-connect
    const listRes = await request.get(`${connectBaseUrl}/api/connectors`);
    const listJson = (await listRes.json()) as {
      connectors: Array<{ provider: string; connectionId: string | null }>;
    };
    const gmailConnId = listJson.connectors.find((c) => c.provider === 'google_gmail')?.connectionId;
    expect(gmailConnId).toBeTruthy();

    const expireRes = await request.post(
      `${connectBaseUrl}/api/connectors/${gmailConnId}/simulate-expire`,
    );
    expect(expireRes.status()).toBe(200);

    // Refresh connectors so $needsReauthConnectors updates & close wizard
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByText(/Expired — reconnect required/i)).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');

    // Verify ReconnectBanner surfaces in the main Command Center shell
    const alertBanner = page.getByRole('alert').filter({ hasText: 'Business Gmail' });
    await expect(alertBanner).toBeVisible({ timeout: 10_000 });
    await expect(
      alertBanner.getByRole('button', { name: /Reconnect Business Gmail/i }),
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
