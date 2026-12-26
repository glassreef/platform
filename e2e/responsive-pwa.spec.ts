import { expect, test } from '@playwright/test';

const VIEWPORTS = [
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'laptop-1280', width: 1280, height: 800 },
  { name: 'tablet-landscape-1024', width: 1024, height: 768 },
  { name: 'tablet-portrait-768', width: 768, height: 1024 },
  { name: 'phone-pwa-390', width: 390, height: 844 },
] as const;

test.describe('GlassReef Responsive & Dead-Control Regression Suite', () => {
  test('enforces zero horizontal page overflow across 5 viewports and verifies swimlane collapse/expand + DropdownMenu selectors', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: /Launch GlassReef Demo/i }).click();

    const kanbanViewport = page.getByTestId('factory-kanban-viewport');
    await expect(kanbanViewport).toBeVisible({ timeout: 15_000 });

    // Verify DropdownMenu selectors (replaced native <select> elements)
    await expect(page.getByRole('button', { name: 'Select Kanban board' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Filter by companion assignee' })).toBeVisible();

    // Verify swimlane collapse -> expand works on desktop
    const collapseBtn = page.locator('button[aria-label^="Collapse "][aria-label$=" column"]').first();
    await expect(collapseBtn).toBeVisible();
    const collapseLabel = (await collapseBtn.getAttribute('aria-label')) ?? '';
    const colName = collapseLabel.replace(/^Collapse\s+/i, '').replace(/\s+column$/i, '');
    await collapseBtn.click();

    const expandBtn = page.locator(`button[aria-label^="Expand ${colName} column"]`);
    await expect(expandBtn).toBeVisible();
    await expandBtn.click();
    await expect(page.locator(`button[aria-label="Collapse ${colName} column"]`)).toBeVisible();

    // Sweep all 5 viewports and assert zero document-level horizontal overflow
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await expect(kanbanViewport).toBeVisible();
      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflowPx, `Horizontal overflow on ${vp.name} (${vp.width}x${vp.height})`).toBeLessThanOrEqual(1);
    }

    expect(pageErrors).toEqual([]);
  });
});
