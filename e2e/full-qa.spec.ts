import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  createGlassReefConnectServer,
  type GlassReefConnectInstance,
} from '../packages/glassreef-connect/src/server';

test.describe('GlassReef Platform Full E2E QA Regression Suite', () => {
  let tmpDir: string;
  let connectServer: GlassReefConnectInstance;
  let connectBaseUrl: string;

  test.beforeAll(async () => {
    tmpDir = mkdtempSync(path.join(tmpdir(), 'glassreef-e2e-full-qa-'));
    connectServer = createGlassReefConnectServer({
      dbPath: path.join(tmpDir, 'glassreef-connect.sqlite'),
      keyDir: path.join(tmpDir, 'jwks'),
      gatewayKeysDir: path.join(tmpDir, 'keys'),
      masterKey: '22'.repeat(32),
      port: 0,
      sandboxMode: true,
      defaultTenantId: 'tenant-qa',
    });
    const started = await connectServer.start();
    connectBaseUrl = started.baseUrl;
  });

  test.afterAll(async () => {
    await connectServer.stop();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  test('verifies chat & New Chat isolation, Kanban cards, War Room, Routines, API-key connectors, and hidden Hermes built-ins', async ({
    page,
    request,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Proxy /api/connectors/* to our live in-process glassreef-connect
    await page.route(/\/api\/connectors(\/.*)?$/, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const targetUrl = `${connectBaseUrl}${url.pathname}${url.search}`;
      const body = req.postData();
      const upstream = await request.fetch(targetUrl, {
        method: req.method(),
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

    // --- 1. Chat & New Chat Isolation ---
    const opsDrawer = page.getByRole('complementary', { name: 'Operations Drawer' });
    await expect(opsDrawer).toBeVisible();

    const composer = opsDrawer.locator('textarea').first();
    await expect(composer).toBeVisible({ timeout: 10_000 });
    await composer.fill('QA smoke ping in main chat');
    await opsDrawer.getByRole('button', { name: /Send message/i }).click();
    await expect(opsDrawer.getByText('QA smoke ping in main chat')).toBeVisible({
      timeout: 10_000,
    });

    // Click Chat options -> New Chat and confirm fresh empty session (previous message absent)
    await opsDrawer.getByRole('button', { name: /Chat options/i }).click();
    await page.getByRole('menuitem', { name: 'New Chat', exact: true }).click();
    await expect(opsDrawer.getByText('QA smoke ping in main chat')).toHaveCount(0, {
      timeout: 10_000,
    });

    // Verify client-side `/new` slash command works without triggering unsupported_command
    await composer.fill('/status');
    await opsDrawer.getByRole('button', { name: /Send message/i }).click();
    await expect(opsDrawer.getByText(/Workspace:.*Demo Mode/i)).toBeVisible({ timeout: 10_000 });
    await composer.fill('/new');
    await opsDrawer.getByRole('button', { name: /Send message/i }).click();
    await expect(opsDrawer.getByText(/Workspace:.*Demo Mode/i)).toHaveCount(0, {
      timeout: 10_000,
    });
    await expect(page.getByText('Command failed')).toHaveCount(0);

    // --- 2. War Room / Rooms Group Chat ---
    await opsDrawer.getByRole('tab', { name: 'Rooms', exact: true }).click();
    const roomComposer = opsDrawer.locator('textarea').first();
    await expect(roomComposer).toBeVisible({ timeout: 10_000 });
    await roomComposer.fill('QA room check-in');
    await opsDrawer.getByRole('button', { name: /Send/i }).last().click();
    await expect(opsDrawer.getByText('QA room check-in').first()).toBeVisible({ timeout: 10_000 });

    // --- 3. Kanban Card Creation & Detail Drawer ---
    await page.getByRole('button', { name: /New Card/i }).first().click();
    const cardDialog = page.getByRole('dialog');
    await expect(cardDialog).toBeVisible();
    await cardDialog.locator('input').first().fill('QA E2E Regression Card');
    await cardDialog.getByRole('button', { name: /Create Card/i }).click();
    await expect(page.getByText('QA E2E Regression Card').first()).toBeVisible({ timeout: 10_000 });

    // Open card detail drawer and close it
    await page.getByText('QA E2E Regression Card').first().click();
    await expect(page.getByRole('button', { name: /Close/i }).first()).toBeVisible({
      timeout: 10_000,
    });
    await page.keyboard.press('Escape');

    // --- 4. Routines (Schedules & Routine Inbox) ---
    await page.getByRole('button', { name: 'Routines' }).first().click();
    await expect(page.getByText('R&D Scout Daily Brief')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Routine Inbox' }).click();

    // --- 5. Governed Setup Wizard: API-Key Connector + extAuthz + Hidden Legacy Button ---
    await page.getByRole('button', { name: 'Switch factory server' }).click();
    await page.getByRole('menuitem', { name: /Go-Live Setup & Connectors/i }).click();
    const wizard = page.getByRole('dialog');
    await expect(wizard).toBeVisible();

    await wizard.getByRole('button', { name: /Connectors/i }).first().click();
    await expect(wizard.getByText(/OAuth Connectors \(Dev Sandbox\)/i)).toBeVisible({
      timeout: 10_000,
    });
    // Legacy Hermes "Configure Connectors & MCP" button must be hidden in governed mode
    await expect(wizard.getByRole('button', { name: /Configure Connectors & MCP/i })).toHaveCount(0);

    // Connect Resend Email via API Token
    const resendRow = wizard.getByTestId('connector-row-resend');
    await expect(resendRow).toBeVisible({ timeout: 10_000 });
    await resendRow.getByRole('button', { name: 'Add Token', exact: true }).click();
    await resendRow.getByPlaceholder(/Paste Resend Email API token/i).fill('re_qa_sandbox_12345678');
    await resendRow.getByRole('button', { name: 'Save Token', exact: true }).click();
    await expect(resendRow.getByText(/API Token \(re_q…5678\)/i)).toBeVisible({ timeout: 10_000 });

    // Verify glassreef-connect extAuthz injects the encrypted Bearer token
    const extRes = await request.get(`${connectBaseUrl}/internal/v1/ext-authz/resend`, {
      headers: { 'x-glassreef-tenant-id': 'tenant-qa' },
    });
    expect(extRes.status()).toBe(200);
    expect(extRes.headers()['authorization']).toBe('Bearer re_qa_sandbox_12345678');

    // Disconnect Resend Email and verify status reverts
    await resendRow.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(resendRow.getByText(/API Token \(re_q…5678\)/i)).toHaveCount(0, {
      timeout: 10_000,
    });
    await wizard.getByRole('button', { name: /Close/i }).first().click();
    await expect(wizard).toBeHidden({ timeout: 10_000 });

    // --- 6. Settings -> ConnectorsModal hides Hermes built-in tabs in governed mode ---
    await page.getByRole('button', { name: 'Factory settings' }).click();
    const settingsDialog = page.getByRole('dialog');
    await expect(settingsDialog).toBeVisible();
    const openConnectorsBtn = settingsDialog.getByRole('button', { name: /Connectors/i }).first();
    if (await openConnectorsBtn.isVisible()) {
      await openConnectorsBtn.click();
      await expect(page.getByText('Governed Connectors')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('tab', { name: /Connected Apps/i })).toHaveCount(0);
      await expect(page.getByRole('tab', { name: /MCP Servers/i })).toHaveCount(0);
    }

    expect(pageErrors).toEqual([]);
  });
});
