'use strict';

// The CI gate reaches no host outside localhost (playwright.config.ts). Pictures the app loads from other
// hosts (the DFX logo, the wallet card background and the tiles from dfx.swiss, partner logos) are
// answered from copies in e2e/fixtures/external/<host>/<path>, taken once from those hosts, so a
// screenshot shows the real picture and does not change when the host changes it.
//
// A picture without a copy is answered with 404 and recorded as missing; e2e/visual/fixtures.ts fails the
// test with the list, so a broken picture never becomes a baseline. With VISUAL_RECORD_EXTERNAL=<file>
// the missing addresses are appended to that file instead and the test does not fail, so a full run
// lists every copy to add.

const fs = require('fs');
const path = require('path');

const EXTERNAL_DIR = path.resolve(__dirname, '../../e2e/fixtures/external');

const CONTENT_TYPES = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const IMAGE = /\.(?:svg|png|jpe?g|webp|gif)$/i;

/** True for a picture on a host other than this app's. */
function isExternalImage(url) {
  return url.hostname !== 'localhost' && url.hostname !== '127.0.0.1' && IMAGE.test(url.pathname);
}

/** The copy of an external picture inside `dir/<host>/`, or undefined. */
function externalCopy(url, dir = EXTERNAL_DIR) {
  const hostDir = path.join(dir, url.hostname);
  const file = path.join(hostDir, decodeURIComponent(url.pathname));
  if (!file.startsWith(hostDir + path.sep)) return undefined;
  return fs.existsSync(file) ? file : undefined;
}

/**
 * Answers every external picture of `context` (a Playwright BrowserContext) from its copy. Returns the
 * list the addresses without a copy are pushed to (empty while recording to `record`).
 */
async function answerExternalImages(context, { dir = EXTERNAL_DIR, record = process.env.VISUAL_RECORD_EXTERNAL } = {}) {
  const missing = [];
  const note = (href) => {
    if (record) fs.appendFileSync(record, `${href}\n`);
    else missing.push(href);
  };
  // A page route of a spec can take a picture request before this context route sees it; a picture that
  // then fails (the gate's proxy refuses every other host) is reported as missing as well.
  context.on('requestfailed', (request) => {
    if (isExternalImage(new URL(request.url()))) note(request.url());
  });
  await context.route(isExternalImage, async (route) => {
    const url = new URL(route.request().url());
    const file = externalCopy(url, dir);
    if (!file) {
      note(url.href);
      await route.fulfill({ status: 404, body: '' });
      return;
    }
    const contentType = CONTENT_TYPES[path.extname(file).toLowerCase()];
    await route.fulfill({ status: 200, contentType, body: fs.readFileSync(file) });
  });
  return missing;
}

/** Throws with every address (once) that had no copy; does nothing for an empty list. */
function assertCopies(missing) {
  if (missing.length === 0) return;
  throw new Error(
    `Pictures of other hosts without a copy in e2e/fixtures/external (add them, see CONTRIBUTING.md):\n${[
      ...new Set(missing),
    ].join('\n')}`,
  );
}

module.exports = { EXTERNAL_DIR, answerExternalImages, assertCopies, externalCopy, isExternalImage };
