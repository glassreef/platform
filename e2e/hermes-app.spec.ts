import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR;

async function captureScreenshot(page: Page, filename: string): Promise<void> {
  if (!SCREENSHOT_DIR) return;
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, filename),
    fullPage: false,
  });
}

function attachErrorGuards(page: Page): {
  pageErrors: string[];
  consoleErrors: string[];
} {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  return { pageErrors, consoleErrors };
}

async function launchHomeOpsDemo(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Eidolon for Hermes' })).toBeVisible();
  await page.getByRole('button', { name: /Try Demo Mode/i }).click();
  await expect(page.getByRole('heading', { name: /Explore Interactive Demo Worlds/i })).toBeVisible();
  await page.getByRole('button', { name: /Hermes Home Ops/i }).click();
  await expect(page.getByRole('region', { name: 'Demo mode banner' })).toContainText(
    'Demo · Hermes Home Ops',
  );
}

test.describe('Eidolon for Hermes — Desktop E2E', () => {
  test.beforeEach(({ viewport }) => {
    test.skip(!viewport || viewport.width < 1200, 'Desktop-only full workspace suite');
  });

  test('full desktop user journey across all features and demo worlds', async ({ page }) => {
    test.setTimeout(90_000);
    const { pageErrors, consoleErrors } = attachErrorGuards(page);

    // a) Onboarding -> Try Demo Mode -> Hermes Home Ops
    await launchHomeOpsDemo(page);

    // Verify Companion Carousel & Unified Recent Feed
    const chatsContext = page.getByRole('region', { name: 'Chats and companions' });
    await expect(chatsContext.getByRole('heading', { name: 'Companions' })).toBeVisible();
    await expect(chatsContext.getByText('Hermes', { exact: true }).first()).toBeVisible();
    await expect(chatsContext.getByText('Atlas', { exact: true }).first()).toBeVisible();
    await expect(chatsContext.getByText('Lyra', { exact: true }).first()).toBeVisible();
    await expect(chatsContext.getByText('Helios', { exact: true }).first()).toBeVisible();
    await expect(chatsContext.getByRole('heading', { name: 'Recent' })).toBeVisible();

    // b) Direct Chat: open Hermes main chat, verify pending approval card, screenshot, send message & settle approval
    await chatsContext.getByRole('button', { name: /^Hermes/i }).first().click();
    const chatPane = page.getByRole('region', { name: 'Active conversation' });
    await expect(chatPane.getByText(/Three things actually need you today/i)).toBeVisible();
    await expect(chatPane.getByRole('button', { name: 'Allow Once' })).toBeVisible();

    // Capture Desktop 3-col chat w/ approval screenshot
    await captureScreenshot(page, 'desktop-chat-approval.png');

    // Answer the inline pending approval card and verify it settles cleanly
    await chatPane.getByRole('button', { name: 'Allow Once' }).click();
    await expect(chatPane.getByRole('button', { name: 'Allow Once' })).toHaveCount(0);

    // Send a direct chat message and verify streaming reply arrives
    const composer = chatPane.getByPlaceholder(/Message/i);
    await composer.fill('Give me a quick status check on the ZFS pool.');
    await composer.press('Enter');
    await expect(
      chatPane.getByText('Give me a quick status check on the ZFS pool.', { exact: true }),
    ).toBeVisible();
    // Wait for streamed assistant reply to render (more than the initial greeting)
    await expect(async () => {
      const articles = await chatPane.locator('article, [data-role="assistant"], .prose').count();
      expect(articles).toBeGreaterThanOrEqual(2);
    }).toPass({ timeout: 15_000 });

    // c) Companion Profile -> SOUL.md editor, CompanionMindModal (Memories/Skills/Curator), CompanionUsageModal
    await chatPane.getByRole('button', { name: /Hermes/i }).first().click();
    const inspector = page.getByRole('complementary', { name: 'Companion profile inspector' });
    await expect(inspector).toBeVisible();
    await expect(inspector.getByRole('heading', { name: 'Hermes' })).toBeVisible();

    // Capture Companion Profile screenshot
    await captureScreenshot(page, 'desktop-companion-profile.png');

    // Open SOUL.md editor
    await inspector.getByRole('button', { name: /SOUL\.md/i }).click();
    const soulDialog = page.getByRole('dialog');
    await expect(soulDialog).toBeVisible();
    await expect(soulDialog.getByText(/SOUL\.md/i).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(soulDialog).toHaveCount(0);

    // Open CompanionMindModal (Memories / Skills / Curator)
    await inspector.getByRole('button', { name: /MEMORY/i }).click();
    const mindDialog = page.getByRole('dialog');
    await expect(mindDialog).toBeVisible();
    await expect(mindDialog.getByRole('tab', { name: /Memories/i })).toBeVisible();
    await mindDialog.getByRole('tab', { name: /Skills/i }).click();
    await expect(mindDialog.getByText(/morning-briefing/i)).toBeVisible();
    await mindDialog.getByRole('tab', { name: /Curator/i }).click();
    await expect(mindDialog.getByRole('button', { name: /Tidy Up Memories/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(mindDialog).toHaveCount(0);

    // Open CompanionUsageModal via Companion options menu
    await inspector.getByRole('button', { name: 'Companion options' }).click();
    await page.getByRole('menuitem', { name: /Usage & Cost/i }).click();
    const usageDialog = page.getByRole('dialog');
    await expect(usageDialog).toBeVisible();
    await expect(usageDialog.getByText(/Usage & Cost/i).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(usageDialog).toHaveCount(0);

    // Close inspector so workspace has full width
    await inspector.getByRole('button', { name: 'Close companion profile' }).click();
    await expect(inspector).toHaveCount(0);

    // d) Multi-Agent Room: open Weekend Homelab Upgrade room, send a message, verify multi-companion reply
    await chatsContext.getByText(/Weekend Homelab Upgrade/i).first().click();
    await expect(chatPane.getByText(/Weekend Homelab Upgrade/i).first()).toBeVisible();
    const roomComposer = chatPane.getByRole('textbox').last();
    await roomComposer.fill('@all Ready for the Saturday cutover?');
    await roomComposer.press('Enter');
    await expect(
      chatPane.getByText('@all Ready for the Saturday cutover?', { exact: true }),
    ).toBeVisible();
    // Wait for multi-companion replies in the room
    await expect(async () => {
      const replies = await chatPane.locator('article').count();
      expect(replies).toBeGreaterThanOrEqual(4);
    }).toPass({ timeout: 15_000 });

    // e) Work Hub: Kanban Board swimlanes (desktop) & card creation/move, Routine Inbox, Schedules
    const primaryNav = page.getByRole('complementary', { name: 'Primary navigation' });
    await primaryNav.getByRole('button', { name: /^Work/i }).click();
    await expect(page.getByRole('heading', { name: 'Work', exact: true })).toBeVisible();

    // Capture Desktop Kanban Swimlanes screenshot
    await captureScreenshot(page, 'desktop-kanban-swimlanes.png');

    // Create a new Kanban card
    await page.getByRole('button', { name: /New Card/i }).click();
    const newCardDialog = page.getByRole('dialog');
    await expect(newCardDialog).toBeVisible();
    await newCardDialog.getByLabel('Title').fill('Verify E2E ZFS Scrub');
    await newCardDialog.getByRole('button', { name: 'Create Card' }).click();
    await expect(page.getByText('Verify E2E ZFS Scrub').first()).toBeVisible();

    // Open the created card detail drawer and move it to "ready"
    await page.getByText('Verify E2E ZFS Scrub').first().click();
    const cardDrawer = page.getByRole('dialog', { name: 'Verify E2E ZFS Scrub' });
    await expect(cardDrawer).toBeVisible();
    await cardDrawer.getByLabel('Move card to column').selectOption('ready');
    await expect(cardDrawer.getByText('ready', { exact: true }).first()).toBeVisible();
    await cardDrawer.getByRole('button', { name: 'Close panel' }).click();
    await expect(cardDrawer).toHaveCount(0);

    // Routine Inbox tab
    await page.getByRole('tab', { name: /Inbox/i }).click();
    await expect(page.getByText(/Morning Briefing|Solar|ZFS/i).first()).toBeVisible();

    // Schedules tab -> RoutineBuilderModal + Run Now
    await page.getByRole('tab', { name: /Schedules/i }).click();
    await page.getByRole('button', { name: /New Routine/i }).click();
    const routineDialog = page.getByRole('dialog');
    await expect(routineDialog).toBeVisible();
    await expect(routineDialog.getByText(/Daily/i).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(routineDialog).toHaveCount(0);

    // Click Run Now on first existing routine
    await page.getByRole('button', { name: /Run Now/i }).first().click();

    // f) Media Library & Global Search
    await primaryNav.getByRole('button', { name: /^Library/i }).click();
    await expect(page.getByRole('heading', { name: /Library/i }).first()).toBeVisible();

    // Filter Images / Files / Links
    await page.getByRole('button', { name: /^Images/i }).first().click();
    await page.getByRole('button', { name: /^Files/i }).first().click();

    // Open a document viewer (Rendered | Source) if a file item is present
    const docButton = page.getByRole('button', { name: /Homelab Audit|homelab-audit\.md/i }).first();
    if (await docButton.isVisible()) {
      await docButton.click();
      const docDialog = page.getByRole('dialog');
      await expect(docDialog).toBeVisible();
      await expect(docDialog.getByRole('button', { name: /Source/i })).toBeVisible();
      await docDialog.getByRole('button', { name: /Source/i }).click();
      await page.keyboard.press('Escape');
      await expect(docDialog).toHaveCount(0);
    }

    // Global Search
    await primaryNav.getByRole('button', { name: /^Search/i }).click();
    const searchInput = page.getByPlaceholder(/Search/i).first();
    await expect(searchInput).toBeVisible();
    await searchInput.fill('Kyoto');
    await expect(page.getByText(/Kyoto/i).first()).toBeVisible({ timeout: 10_000 });

    // h) Settings: switch theme to Light (Warm Paper), capture screenshot, switch back to Dark (OLED Black)
    await primaryNav.getByRole('button', { name: /^Settings/i }).click();
    const settingsDialog = page.getByRole('dialog');
    await expect(settingsDialog).toBeVisible();

    await settingsDialog.getByRole('button', { name: 'Light', exact: true }).click();
    await settingsDialog.getByRole('button', { name: 'Warm Paper', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('html')).toHaveAttribute('data-canvas', 'warm-paper');

    // Close settings briefly to capture full-window Light theme screenshot on Chats
    await page.keyboard.press('Escape');
    await expect(settingsDialog).toHaveCount(0);
    await primaryNav.getByRole('button', { name: /^Chats/i }).click();
    await captureScreenshot(page, 'desktop-light-theme.png');

    // Switch back to Dark (OLED Black)
    await primaryNav.getByRole('button', { name: /^Settings/i }).click();
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole('button', { name: 'Dark', exact: true }).click();
    await settingsDialog.getByRole('button', { name: 'OLED Black', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-canvas', 'oled');
    await page.keyboard.press('Escape');
    await expect(settingsDialog).toHaveCount(0);

    // g) Switch Demo Worlds -> Eidolon Strategy & Science, then Eidolon Inner Circle (verify strict tenant isolation)
    await page.getByRole('button', { name: 'Switch Demo' }).click();
    await page.getByRole('button', { name: /Eidolon Strategy & Science/i }).click();
    await expect(page.getByRole('region', { name: 'Demo mode banner' })).toContainText(
      'Demo · Eidolon Strategy & Science',
    );
    await expect(chatsContext.getByText('Sophia', { exact: true }).first()).toBeVisible();
    await expect(chatsContext.getByText('Elena', { exact: true }).first()).toBeVisible();
    // Zero leftover Home Ops companions/chats
    await expect(chatsContext.getByText('Atlas', { exact: true })).toHaveCount(0);
    await expect(chatsContext.getByText(/Weekend Homelab Upgrade/i)).toHaveCount(0);

    await page.getByRole('button', { name: 'Switch Demo' }).click();
    await page.getByRole('button', { name: /Eidolon Inner Circle/i }).click();
    await expect(page.getByRole('region', { name: 'Demo mode banner' })).toContainText(
      'Demo · Eidolon Inner Circle',
    );
    await expect(chatsContext.getByText('Iris', { exact: true }).first()).toBeVisible();
    await expect(chatsContext.getByText('Nova', { exact: true }).first()).toBeVisible();
    // Zero leftover Strategy & Science or Home Ops companions
    await expect(chatsContext.getByText('Elena', { exact: true })).toHaveCount(0);
    await expect(chatsContext.getByText('Atlas', { exact: true })).toHaveCount(0);

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join('\n')}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join('\n')}`).toEqual([]);
  });
});

test.describe('Eidolon for Hermes — Mobile E2E', () => {
  test.beforeEach(({ viewport }) => {
    test.skip(!viewport || viewport.width >= 768, 'Mobile-only responsive suite');
  });

  test('mobile bottom tabs, chat push navigation, work hub, and theme toggle', async ({ page }) => {
    test.setTimeout(60_000);
    const { pageErrors, consoleErrors } = attachErrorGuards(page);

    await launchHomeOpsDemo(page);

    // Mobile bottom navigation is visible on root Chats Hub
    const bottomNav = page.getByRole('navigation', { name: 'Bottom navigation' });
    await expect(bottomNav).toBeVisible();
    await expect(bottomNav.getByRole('button', { name: /^Chats/i })).toBeVisible();
    await expect(bottomNav.getByRole('button', { name: /^Work/i })).toBeVisible();
    await expect(bottomNav.getByRole('button', { name: /^Library/i })).toBeVisible();
    await expect(bottomNav.getByRole('button', { name: /^Search/i })).toBeVisible();

    // Capture Mobile viewport screenshot
    await captureScreenshot(page, 'mobile-chats-hub.png');

    // Tap Hermes -> pushes detail view and hides bottom navigation
    await page.getByRole('button', { name: /^Hermes/i }).first().click();
    await expect(bottomNav).toHaveCount(0);
    const chatPane = page.getByRole('region', { name: 'Active conversation' });
    await expect(chatPane.getByRole('button', { name: 'Allow Once' })).toBeVisible();
    await chatPane.getByRole('button', { name: 'Allow Once' }).click();
    await expect(chatPane.getByRole('button', { name: 'Allow Once' })).toHaveCount(0);

    // Back button returns to Chats Hub and restores bottom navigation
    await chatPane.getByRole('button', { name: 'Back to chats' }).click();
    await expect(bottomNav).toBeVisible();

    // Switch across mobile tabs: Work -> Library -> Search
    await bottomNav.getByRole('button', { name: /^Work/i }).click();
    await expect(page.getByRole('heading', { name: 'Work', exact: true })).toBeVisible();

    await bottomNav.getByRole('button', { name: /^Library/i }).click();
    await expect(page.getByRole('heading', { name: /Library/i }).first()).toBeVisible();

    await bottomNav.getByRole('button', { name: /^Search/i }).click();
    await expect(page.getByPlaceholder(/Search/i).first()).toBeVisible();

    // Mobile Settings -> Light theme and back to Dark
    await page.getByRole('button', { name: 'Settings' }).click();
    const settingsDialog = page.getByRole('dialog');
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole('button', { name: 'Light', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await settingsDialog.getByRole('button', { name: 'Dark', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.keyboard.press('Escape');

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join('\n')}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join('\n')}`).toEqual([]);
  });
});
