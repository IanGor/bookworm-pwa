import { test as base, chromium, webkit } from '@playwright/test';

export { expect } from '@playwright/test';

export const test = base.extend({
  context: async ({ browserName, contextOptions }, use) => {
    if (browserName === 'webkit') {
      // A regular WebKit profile supports IndexedDB File values used by the library.
      const profile = await webkit.launchPersistentContext('', contextOptions);
      try {
        await use(profile);
      } finally {
        await profile.close();
      }
    } else {
      const browser = await chromium.launch();
      try {
        await use(await browser.newContext(contextOptions));
      } finally {
        await browser.close();
      }
    }
  },
});
