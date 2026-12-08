import { defineConfig } from '@playwright/test';

const port = process.env.BOOKWORM_PORT ?? '4173';
const baseURL = 'http://127.0.0.1:' + port;

export default defineConfig({
  testDir: './tests',
  testMatch: process.env.BOOKWORM_SCREENS ? '**/screens.spec.js' : ['**/reader.spec.js', '**/library.spec.js'],
  timeout: 60_000,
  use: {
    baseURL,
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    colorScheme: 'light',
  },
  projects: ['webkit', 'chromium'].map(browserName => ({ name: browserName, use: { browserName } })),
  webServer: {
    command: 'python3 -m http.server ' + port + ' --bind 127.0.0.1',
    cwd: process.env.BOOKWORM_DIST ?? './dist',
    url: baseURL,
  },
});
