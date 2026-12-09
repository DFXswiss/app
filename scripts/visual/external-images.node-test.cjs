'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  EXTERNAL_DIR,
  answerExternalImages,
  assertCopies,
  externalCopy,
  isExternalImage,
} = require('./external-images.cjs');

test('assertCopies passes without missing pictures and lists each missing one once', () => {
  assert.doesNotThrow(() => assertCopies([]));
  assert.throws(
    () => assertCopies(['https://a.example/x.png', 'https://b.example/y.svg', 'https://a.example/x.png']),
    (error) => error.message.endsWith('\nhttps://a.example/x.png\nhttps://b.example/y.svg'),
  );
});

function copies() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-external-'));
  fs.mkdirSync(path.join(dir, 'dfx.swiss/images/app'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'dfx.swiss/images/app/logo dark.SVG'), '<svg/>');
  fs.writeFileSync(path.join(dir, 'dfx.swiss/images/app/berge.jpg'), 'jpg');
  fs.writeFileSync(path.join(dir, 'secret.png'), 'outside');
  return dir;
}

test('external pictures are images on other hosts', () => {
  assert.equal(isExternalImage(new URL('https://dfx.swiss/images/app/logo-dark.svg')), true);
  assert.equal(isExternalImage(new URL('https://dfx.swiss/images/app/berge.JPG')), true);
  assert.equal(isExternalImage(new URL('https://dfx.swiss/v1/language')), false);
  assert.equal(isExternalImage(new URL('http://localhost:3001/images/wallet.jpg')), false);
  assert.equal(isExternalImage(new URL('http://127.0.0.1:9/x.png')), false);
});

test('a copy is found only inside the folder of its host', () => {
  const dir = copies();
  assert.equal(
    externalCopy(new URL('https://dfx.swiss/images/app/logo%20dark.SVG'), dir),
    path.join(dir, 'dfx.swiss/images/app/logo dark.SVG'),
  );
  assert.equal(externalCopy(new URL('https://dfx.swiss/images/app/missing.png'), dir), undefined);
  // The URL parser removes a plain or dot-encoded `..`; an encoded slash survives it and decodes to `/../`.
  assert.equal(new URL('https://dfx.swiss/%2e%2e%2fsecret.png').pathname, '/%2e%2e%2fsecret.png');
  assert.equal(externalCopy(new URL('https://dfx.swiss/%2e%2e%2fsecret.png'), dir), undefined);
  assert.equal(externalCopy(new URL('https://other.example/x.png')), undefined);
  assert.ok(EXTERNAL_DIR.endsWith(path.join('e2e', 'fixtures', 'external')));
});

function fakeContext() {
  const context = { routes: [], fulfilled: [], listeners: {} };
  context.route = async (match, handler) => context.routes.push({ match, handler });
  context.on = (event, listener) => (context.listeners[event] = listener);
  context.fail = (href) => context.listeners.requestfailed({ url: () => href });
  context.open = async (href) => {
    const url = new URL(href);
    const entry = context.routes.find((route) => route.match(url));
    await entry.handler({
      request: () => ({ url: () => href }),
      fulfill: async (answer) => context.fulfilled.push(answer),
    });
  };
  return context;
}

test('answers copies with their type and records missing pictures', async () => {
  const dir = copies();
  const context = fakeContext();
  const missing = await answerExternalImages(context, { dir, record: '' });
  await context.open('https://dfx.swiss/images/app/logo%20dark.SVG');
  await context.open('https://dfx.swiss/images/app/berge.jpg');
  await context.open('https://dfx.swiss/images/app/gone.png');
  assert.deepEqual(
    context.fulfilled.map((answer) => [answer.status, answer.contentType, String(answer.body)]),
    [
      [200, 'image/svg+xml', '<svg/>'],
      [200, 'image/jpeg', 'jpg'],
      [404, undefined, ''],
    ],
  );
  assert.deepEqual(missing, ['https://dfx.swiss/images/app/gone.png']);
});

test('a failed picture request to another host counts as missing, other failed requests do not', async () => {
  const context = fakeContext();
  const missing = await answerExternalImages(context, { dir: copies(), record: '' });
  context.fail('https://dfx.swiss/images/app/logo-dark.svg');
  context.fail('https://explorer-api.walletconnect.com/v3/wallets');
  context.fail('http://localhost:3001/images/wallet.jpg');
  assert.deepEqual(missing, ['https://dfx.swiss/images/app/logo-dark.svg']);
});

test('records missing pictures to a file instead of failing', async () => {
  const dir = copies();
  const record = path.join(dir, 'missing.txt');
  const context = fakeContext();
  const missing = await answerExternalImages(context, { dir, record });
  await context.open('https://dfx.swiss/images/app/gone.png');
  assert.deepEqual(missing, []);
  assert.equal(fs.readFileSync(record, 'utf8'), 'https://dfx.swiss/images/app/gone.png\n');
});

test('defaults to the repository copies and the environment', async () => {
  const saved = process.env.VISUAL_RECORD_EXTERNAL;
  delete process.env.VISUAL_RECORD_EXTERNAL;
  try {
    const context = fakeContext();
    const missing = await answerExternalImages(context);
    await context.open('https://unknown.example/none.png');
    assert.deepEqual(missing, ['https://unknown.example/none.png']);
  } finally {
    if (saved !== undefined) process.env.VISUAL_RECORD_EXTERNAL = saved;
  }
});
