import { expect, test } from '@playwright/test';

test.describe('GlassReef Web — Production Smoke E2E', () => {
  test('renders GlassReef onboarding cleanly with all 4 auth modes and zero overflow', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          version: '0.1.0',
          install_id: 'reef-smoke-test',
          auth_required: true,
          auth_providers: ['keycloak'],
          auth_flows: ['native_pkce', 'password'],
          oidc_issuer: 'https://auth.example.com/realms/glassreef',
          active_profile: 'reef',
          profiles: [],
        }),
      });
    });

    await page.goto('/', { waitUntil: 'networkidle' });

    await expect(page).toHaveTitle(/GlassReef/i);
    await expect(page.getByRole('heading', { name: /GlassReef/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Check/i })).toBeVisible();

    // Verify legacy Demo Worlds buttons remain removed
    await expect(page.getByRole('button', { name: /Launch .* Demo/i })).toHaveCount(0);

    // Probe a server URL to reveal the 3-tier pluggable auth modes
    await page.locator('input').first().fill('https://api.example.com');
    await page.getByRole('button', { name: /Check/i }).click();

    await expect(page.getByRole('tab', { name: /Browser SSO/i })).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Password$/i })).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Token$/i })).toBeVisible();
    await expect(page.getByRole('tab', { name: /^No Auth$/i })).toBeVisible();

    // Switch to Password mode and verify credential input appears
    await page.getByRole('tab', { name: /^Password$/i }).click();
    await expect(page.locator('input[type="password"]')).toBeVisible();

    // Switch to Token mode and verify token input appears
    await page.getByRole('tab', { name: /^Token$/i }).click();
    await expect(page.locator('input[type="password"]')).toBeVisible();

    // Zero horizontal overflow
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasOverflow).toBe(false);
    expect(pageErrors).toEqual([]);
  });
});
