import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4173';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: './browser-tests',
  testMatch: '**/*.pw.mjs',
  use: {
    browserName: 'chromium',
    baseURL,
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
    // Allow testing with an already-installed Chromium when offline.
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: 'node browser-tests/serve.mjs',
    url: baseURL,
    reuseExistingServer: false,
  },
});
