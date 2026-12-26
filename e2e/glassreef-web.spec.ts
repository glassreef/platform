import { expect, test } from '@playwright/test';

test.describe('GlassReef Command Center', () => {
  test('launches into board-first Command Center, enforces compact phone density, and navigates 4-stage loop, Ops drawer, Routines & Artifacts', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');

    // Verify GlassReef Industrial theme pack is active
    await expect(page.locator('html')).toHaveAttribute('data-theme-pack', 'glassreef-industrial');

    // Launch 1-click GlassReef Demo
    const launchBtn = page.getByRole('button', { name: /Launch GlassReef Demo/i });
    await expect(launchBtn).toBeVisible();
    await launchBtn.click();

    const viewport = page.viewportSize() ?? { width: 1440, height: 900 };
    const isMobile = viewport.width < 768;

    const kanbanViewport = page.getByTestId('factory-kanban-viewport');
    await expect(kanbanViewport).toBeVisible({ timeout: 15_000 });

    if (isMobile) {
      // On phone viewports, telemetry + approvals collapse into compact single-line bars by default
      const mobileTelemetryToggle = page.getByTestId('mobile-telemetry-toggle');
      await expect(mobileTelemetryToggle).toBeVisible();
      await expect(mobileTelemetryToggle).toHaveAttribute('aria-expanded', 'false');

      const box = await kanbanViewport.boundingBox();
      expect(box).not.toBeNull();
      // Even with DemoModeBanner + Header + Compact Telemetry + Compact Decision Bar + Bottom Nav active,
      // the Kanban board claims the majority of vertical space on a 390x844 phone screen.
      expect((box?.height ?? 0) / viewport.height).toBeGreaterThan(0.65);

      // Expand compact telemetry on mobile to inspect KPIs & step through the 4-stage loop
      await mobileTelemetryToggle.click();
      await expect(mobileTelemetryToggle).toHaveAttribute('aria-expanded', 'true');
    } else {
      await expect(page.getByTestId('connection-status-pill')).toBeVisible();
      // On desktop, telemetry also starts collapsed into a single ~44px Loop + KPI summary row
      // so the Kanban board gets maximum vertical height above the fold.
      const desktopTelemetryToggle = page.getByTestId('desktop-telemetry-toggle');
      await expect(desktopTelemetryToggle).toBeVisible();
      await expect(desktopTelemetryToggle).toHaveAttribute('aria-expanded', 'false');

      const box = await kanbanViewport.boundingBox();
      expect(box).not.toBeNull();
      expect((box?.height ?? 0) / viewport.height).toBeGreaterThan(0.70);

      await desktopTelemetryToggle.click();
      await expect(desktopTelemetryToggle).toHaveAttribute('aria-expanded', 'true');
    }

    // Command Center telemetry strip & 4-stage loop stepper
    await expect(page.getByText('First-Pass QA')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('71.4%').last()).toBeVisible();

    const scoutTab = page.locator('[data-loop-stage="scout"]');
    const pickTab = page.locator('[data-loop-stage="pick"]');
    const buildTab = page.locator('[data-loop-stage="build-qa"]');
    const retroTab = page.locator('[data-loop-stage="retro"]');

    await expect(scoutTab).toBeVisible();
    await expect(pickTab).toBeVisible();
    await expect(buildTab).toBeVisible();
    await expect(retroTab).toBeVisible();

    // Step through continuous loop stages
    await scoutTab.click();
    await expect(scoutTab).toHaveAttribute('aria-selected', 'true');

    await pickTab.click();
    await expect(pickTab).toHaveAttribute('aria-selected', 'true');

    await buildTab.click();
    await expect(buildTab).toHaveAttribute('aria-selected', 'true');

    // Open Retro via stage 4
    await retroTab.click();
    const opsDrawer = page.getByRole('complementary', { name: 'Operations Drawer' });
    await expect(opsDrawer).toBeVisible();
    await expect(opsDrawer.getByRole('tab', { name: 'Retro', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Switch Operations Drawer to Lane Roster & verify GlassReef agents
    await opsDrawer.getByRole('tab', { name: 'Roster' }).click();
    await expect(opsDrawer.getByText(/Factory Lane Roster/i)).toBeVisible();
    await expect(opsDrawer.getByText('GlassReef', { exact: true }).first()).toBeVisible();

    // Close drawer on mobile so navigation tabs are unobstructed
    if (isMobile) {
      await page.getByRole('button', { name: 'Close operations drawer' }).click();
    }

    // Navigate to Routines view
    await page.getByRole('button', { name: 'Routines' }).first().click();
    await expect(page.getByText('R&D Scout Daily Brief')).toBeVisible({ timeout: 10_000 });

    // Navigate to Artifacts view & test Rendered | Source toggle
    await page.getByRole('button', { name: 'Artifacts' }).first().click();
    await expect(page.getByRole('button', { name: 'Source' })).toBeVisible();
    await page.getByRole('button', { name: 'Source' }).click();
    await expect(page.locator('pre code')).toBeVisible();
    await page.getByRole('button', { name: 'Rendered' }).click();

    // Toggle light/dark theme
    await page.getByRole('button', { name: 'Toggle color theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.getByRole('button', { name: 'Toggle color theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    expect(pageErrors).toEqual([]);
  });
});
