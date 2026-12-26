import { defineConfig, devices } from '@playwright/test';

const COMPANION_PORT = Number(process.env.PLAYWRIGHT_PORT ?? 4273);
const GLASSREEF_PORT = Number(process.env.PLAYWRIGHT_GLASSREEF_PORT ?? 4274);
const COMPANION_URL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${COMPANION_PORT}`;
const GLASSREEF_URL = process.env.PLAYWRIGHT_GLASSREEF_URL ?? `http://127.0.0.1:${GLASSREEF_PORT}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: COMPANION_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop-chromium',
      testMatch: /hermes-app\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        baseURL: COMPANION_URL,
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'mobile-chromium',
      testMatch: /hermes-app\.spec\.ts/,
      use: {
        ...devices['Pixel 7'],
        baseURL: COMPANION_URL,
        viewport: { width: 390, height: 844 },
      },
    },
    {
      name: 'glassreef-desktop-chromium',
      testMatch: /(glassreef-web|glassreef-journeys|responsive-pwa|connectors-wizard|full-qa)\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        baseURL: GLASSREEF_URL,
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'glassreef-mobile-chromium',
      testMatch: /(glassreef-web|glassreef-journeys)\.spec\.ts/,
      use: {
        ...devices['Pixel 7'],
        baseURL: GLASSREEF_URL,
        viewport: { width: 390, height: 844 },
      },
    },
  ],
  webServer: [
    {
      command: `HERMES_STATIC_ONLY=1 npx vite preview --host 127.0.0.1 --port ${COMPANION_PORT} --strictPort`,
      url: COMPANION_URL,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `HERMES_STATIC_ONLY=1 npx vite preview --config vite.glassreef.config.ts --host 127.0.0.1 --port ${GLASSREEF_PORT} --strictPort`,
      url: GLASSREEF_URL,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
