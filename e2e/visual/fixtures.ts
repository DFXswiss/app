// The test object of every spec in the visual gate. It answers pictures of other hosts from their copies
// (see scripts/visual/external-images.cjs) in every page of the test, so no gate screenshot depends on a
// host outside localhost, and it fails the test when a picture has no copy, so a broken picture never
// becomes a baseline. Gate specs import `test` and `expect` from here instead of '@playwright/test'.
import { test as base } from '@playwright/test';
import { answerExternalImages } from '../../scripts/visual/external-images.cjs';

export * from '@playwright/test';

export const test = base.extend<{ externalImages: void }>({
  externalImages: [
    async ({ context }, use) => {
      const missing = await answerExternalImages(context);
      await use();
      if (missing.length > 0) {
        throw new Error(
          `Pictures of other hosts without a copy in e2e/fixtures/external (add them, see CONTRIBUTING.md):\n${[
            ...new Set(missing),
          ].join('\n')}`,
        );
      }
    },
    { auto: true },
  ],
});
