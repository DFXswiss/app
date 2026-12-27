// The change of the next deploy (build b of build-all.sh): the buy screen, a split chunk of the app, gets one statement
// that runs when its chunk loads and marks the document. The marker tells a test which build's buy chunk ran, and the
// change gives the buy chunk, and with it the main script and the worker, new content hashes, as a real deploy does.
import { readFileSync, writeFileSync } from 'node:fs';

export const NEXT_DEPLOY_MARK = 'next-deploy';

const [file] = process.argv.slice(2);
if (!file) throw new Error('usage: next-deploy.mjs <buy screen source file>');

const source = readFileSync(file, 'utf8');
if (!/export default function BuyScreen\b/.test(source)) {
  throw new Error(`${file} has no default export BuyScreen: the change of the next deploy would miss the buy chunk`);
}
writeFileSync(
  file,
  `${source}\n// The next deploy of the frontend-pages service (e2e-stack/images/frontend-pages/next-deploy.mjs).\n` +
    `document.documentElement.dataset.e2eBuyScreen = '${NEXT_DEPLOY_MARK}';\n`,
);
