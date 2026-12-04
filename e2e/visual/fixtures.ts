// The test object of every spec in the visual gate. It answers pictures of other hosts from their copies
// (see e2e/helpers/external-images.ts) in every page of the test, so no gate screenshot depends on a host
// outside localhost. Gate specs import `test` and `expect` from here instead of '@playwright/test'.
import { test as base } from '@playwright/test';
import { answerExternalImages } from '../helpers/external-images';

export * from '@playwright/test';

export const test = base.extend<{ externalImages: void }>({
  externalImages: [
    async ({ context }, use) => {
      await answerExternalImages(context);
      await use();
    },
    { auto: true },
  ],
});
