// The test object of every spec in the visual gate. It answers pictures of other hosts from their copies
// (see scripts/visual/external-images.cjs) in every page of the test, so no gate screenshot depends on a
// host outside localhost, and it fails the test when a picture has no copy, so a broken picture never
// becomes a baseline. It also fails the test when the dev server's error overlay ("Uncaught runtime
// errors") is open at its end: that overlay shows the app's uncaught error with bundle line numbers, so a
// baseline with it would test no page and change with every build. Gate specs import `test` and `expect`
// from here instead of '@playwright/test'.
import { test as base } from '@playwright/test';
import { answerExternalImages, assertCopies } from '../../scripts/visual/external-images.cjs';

export * from '@playwright/test';

// The iframe webpack-dev-server (react-scripts start) opens for an uncaught error or unhandled rejection.
const ERROR_OVERLAY = '#webpack-dev-server-client-overlay';

export const test = base.extend<{ externalImages: void }>({
  externalImages: [
    async ({ context }, use) => {
      const missing = await answerExternalImages(context);
      await use();
      assertCopies(missing);
      for (const page of context.pages()) {
        if (await page.locator(ERROR_OVERLAY).count()) {
          throw new Error(`the app threw an uncaught error on ${page.url()} (dev server error overlay)`);
        }
      }
    },
    { auto: true },
  ],
});
