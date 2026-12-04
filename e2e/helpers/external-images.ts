import fs from 'fs';
import path from 'path';
import type { BrowserContext } from '@playwright/test';

// The CI gate reaches no host outside localhost (playwright.config.ts). Pictures the app loads from other
// hosts (the DFX logo, the wallet card background and the tiles from dfx.swiss, partner logos) are answered
// from copies in e2e/fixtures/external/<host>/<path>, taken once from those hosts, so a screenshot shows
// the real picture and does not change when the host changes it. A picture without a copy is answered
// with 404, and VISUAL_RECORD_EXTERNAL=<file> appends its address to that file, so it can be added.
export const EXTERNAL_DIR = path.join(__dirname, '../fixtures/external');

const CONTENT_TYPES: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const IMAGE = /\.(?:svg|png|jpe?g|webp|gif)$/i;

export function isExternalImage(url: URL): boolean {
  return url.hostname !== 'localhost' && url.hostname !== '127.0.0.1' && IMAGE.test(url.pathname);
}

/** The copy of an external picture, or undefined. */
export function externalCopy(url: URL, dir: string = EXTERNAL_DIR): string | undefined {
  const file = path.join(dir, url.hostname, decodeURIComponent(url.pathname));
  if (!file.startsWith(path.join(dir, url.hostname) + path.sep)) return undefined;
  return fs.existsSync(file) ? file : undefined;
}

export async function answerExternalImages(context: BrowserContext): Promise<void> {
  await context.route(isExternalImage, async (route) => {
    const url = new URL(route.request().url());
    const file = externalCopy(url);
    if (!file) {
      const record = process.env.VISUAL_RECORD_EXTERNAL;
      if (record) fs.appendFileSync(record, `${url.href}\n`);
      await route.fulfill({ status: 404, body: '' });
      return;
    }
    const type = CONTENT_TYPES[path.extname(file).toLowerCase()];
    await route.fulfill({ status: 200, contentType: type, body: fs.readFileSync(file) });
  });
}
