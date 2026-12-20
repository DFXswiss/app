// The test object of every spec in the visual gate. It answers pictures of other hosts from their copies
// (see scripts/visual/external-images.cjs) in every page of the test, so no gate screenshot depends on a
// host outside localhost, and it fails the test when a picture has no copy, so a broken picture never
// becomes a baseline. It also fails the test when the dev server's error overlay ("Uncaught runtime
// errors") is open at its end: that overlay shows the app's uncaught error with bundle line numbers, so a
// baseline with it would test no page and change with every build. When a screenshot differs, it names
// where (see describeDifferences). Gate specs import `test` and `expect` from here instead of
// '@playwright/test'.
import fs from 'node:fs';
import { expect, test as base, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { answerExternalImages, assertCopies } from '../../scripts/visual/external-images.cjs';

export * from '@playwright/test';

/**
 * Waits until every picture of the page is loaded and decoded. The pictures of other hosts (the header logo, the
 * wallet tiles) are answered from their copies after the first paint, so a screenshot can be taken, and found
 * stable, before one of them arrives; a gate spec calls this before such a screenshot.
 */
export async function imagesLoaded(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => Array.from(document.images).every((image) => image.complete))).toBe(true);
  await page.evaluate(() =>
    Promise.all(Array.from(document.images).map((image) => image.decode().catch(() => undefined))),
  );
}

// The iframe webpack-dev-server (react-scripts start) opens for an uncaught error or unhandled rejection.
const ERROR_OVERLAY = '#webpack-dev-server-client-overlay';

/**
 * For every diff image of a failed comparison: the box of its differing (red) pixels and the element of the
 * test's page at the box centre, as a line `::error title=<image>::...`. In CI this line becomes an annotation
 * of the run, which anyone can read without signing in (the diff images are an artifact that needs a sign-in).
 */
async function describeDifferences(context: BrowserContext, testInfo: TestInfo): Promise<void> {
  const diffs = testInfo.attachments.filter((item) => item.path && item.name.endsWith('-diff.png'));
  const [shown] = context.pages();
  if (diffs.length === 0 || !shown) return;
  const reader = await context.newPage();
  for (const diff of diffs) {
    const data = `data:image/png;base64,${fs.readFileSync(diff.path as string).toString('base64')}`;
    const box = await reader.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const draw = canvas.getContext('2d') as CanvasRenderingContext2D;
      draw.drawImage(image, 0, 0);
      const { data: px } = draw.getImageData(0, 0, image.width, image.height);
      let [x0, y0, x1, y1, n] = [Infinity, Infinity, -1, -1, 0];
      for (let i = 0; i < px.length; i += 4) {
        if (px[i] > 200 && px[i + 1] < 60 && px[i + 2] < 60) {
          const x = (i / 4) % image.width;
          const y = Math.floor(i / 4 / image.width);
          [x0, y0, x1, y1, n] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y), n + 1];
        }
      }
      return n ? { x0, y0, x1, y1, n, width: image.width, height: image.height } : null;
    }, data);
    if (!box) continue;
    const element = await shown
      .evaluate(
        ({ x, y }) => {
          window.scrollTo(0, Math.max(0, y - window.innerHeight / 2));
          const node = document.elementFromPoint(x, y - window.scrollY);
          if (!node) return 'no element';
          const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
          return `<${node.tagName.toLowerCase()} class="${String(node.getAttribute('class') ?? '').slice(0, 60)}"> "${text}"`;
        },
        { x: Math.round((box.x0 + box.x1) / 2), y: Math.round((box.y0 + box.y1) / 2) },
      )
      .catch(() => 'page closed');
    console.log(
      `::error title=${diff.name}::${box.n} pixels differ in ${box.x0},${box.y0}-${box.x1},${box.y1} ` +
        `of ${box.width}x${box.height}; at the centre now: ${element.replace(/[\r\n%]/g, ' ')}`,
    );
  }
  await reader.close();
}

export const test = base.extend<{ externalImages: void }>({
  externalImages: [
    async ({ context }, use, testInfo) => {
      // The gate builds with test.json, where the switch walletExpertMode is on. Its specs show the wallet as a build
      // with the switch off has it (STG and PRD today), with the runtime switch-off of passkey-network-mode.ts, which only
      // a development or test build reads; passkey-expert-mode.spec.ts lifts it and covers the switch on.
      await context.addInitScript(() => {
        (window as unknown as { __dfxWalletExpertModeOff?: boolean }).__dfxWalletExpertModeOff = true;
      });
      const missing = await answerExternalImages(context);
      await use();
      if (testInfo.status !== testInfo.expectedStatus) await describeDifferences(context, testInfo);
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
