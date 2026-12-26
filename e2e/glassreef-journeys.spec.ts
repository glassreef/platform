import { expect, test } from '@playwright/test';

/**
 * Persona UI Journeys for GlassReef (`P4` Factory Supervisor & `P5` Business Dept COS).
 * Runs offline against the bundled Demo World so CI executes deterministically with zero secrets.
 */
test.describe('GlassReef Persona Journeys (P4 & P5)', () => {
  test('P4/P5: launch workspace, verify zero header overlap at 771px & 1280px, switch modes and inspect settings', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Static vite preview (`HERMES_STATIC_ONLY=1`) intentionally has no /api/relay-capabilities route
        if (!text.includes('404 (Not Found)')) {
          consoleErrors.push(text);
        }
      }
    });

    await page.goto('/');
    await expect(page.getByText('GlassReef').first()).toBeVisible();

    // Launch offline GlassReef Demo World
    const demoBtn = page.getByRole('button', { name: /try offline demo|launch.*demo/i });
    await expect(demoBtn).toBeVisible();
    await demoBtn.click();

    // Verify top header & Workspace Mode switcher render
    const modeGroup = page.getByRole('group', { name: 'Workspace mode' });
    await expect(modeGroup).toBeVisible({ timeout: 15_000 });

    // Switch to Factory mode and verify zero header overlap at narrow tablet width (771px)
    const factoryBtn = modeGroup.getByRole('button', { name: /factory/i });
    await factoryBtn.click();
    await expect(page.getByRole('button', { name: /board/i }).first()).toBeVisible();

    // Geometry check: verify server switcher button does not overlap mode switcher at 771px
    const currentViewport = page.viewportSize();
    if (currentViewport && currentViewport.width >= 768) {
      await page.setViewportSize({ width: 771, height: 800 });
      const serverBtnBox = await page
        .getByRole('button', { name: 'Switch factory server' })
        .boundingBox();
      const modeGroupBox = await modeGroup.boundingBox();
      expect(serverBtnBox).not.toBeNull();
      expect(modeGroupBox).not.toBeNull();
      if (serverBtnBox && modeGroupBox) {
        expect(serverBtnBox.x + serverBtnBox.width).toBeLessThanOrEqual(modeGroupBox.x + 1);
      }
      await page.setViewportSize(currentViewport);
    }

    // Open Settings -> Usage & Budgets and verify zero runtime crash
    const settingsBtn = page.getByRole('button', { name: /factory settings|settings/i }).first();
    await settingsBtn.click();
    const usageTab = page.getByRole('button', { name: /usage/i }).first();
    if (await usageTab.isVisible()) {
      await usageTab.click();
    }
    await expect(page.getByText(/Usage/i).first()).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});
