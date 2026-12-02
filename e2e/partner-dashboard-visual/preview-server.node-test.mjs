import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import { Writable } from 'node:stream';
import test from 'node:test';
import {
  createPreviewRequestHandler,
  isLoopbackAddress,
  isLoopbackHost,
  resolveContainedFile,
} from './preview-server.mjs';

class ResponseCapture extends Writable {
  body = [];
  headers = {};
  statusCode = 0;

  _write(chunk, _encoding, callback) {
    this.body.push(Buffer.from(chunk));
    callback();
  }

  writeHead(statusCode, headers) {
    this.statusCode = statusCode;
    this.headers = headers;
    return this;
  }

  text() {
    return Buffer.concat(this.body).toString('utf8');
  }
}

function createScope() {
  const root = mkdtempSync(join(tmpdir(), 'partner-preview-server-'));
  const outputDir = join(root, 'output');
  mkdirSync(join(outputDir, 'nested'), { recursive: true });
  writeFileSync(join(outputDir, 'entry.js'), 'window.preview = true;');
  writeFileSync(join(outputDir, 'entry.bin'), 'binary');
  writeFileSync(join(outputDir, 'nested', 'entry.css'), 'body{}');
  writeFileSync(join(root, 'fixture-responses.json'), '{"fixture":true}');
  writeFileSync(join(root, 'period-inputs.json'), '{"period":true}');
  writeFileSync(join(root, 'logo.svg'), '<svg/>');
  writeFileSync(join(root, 'outside.txt'), 'outside');
  symlinkSync(join(root, 'outside.txt'), join(outputDir, 'outside-link.txt'));
  symlinkSync(join(outputDir, 'entry.js'), join(outputDir, 'inside-link.js'));

  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  const handler = createPreviewRequestHandler({
    fixturePath: join(root, 'fixture-responses.json'),
    headers,
    html: '<!doctype html><title>Preview</title>',
    logoPath: join(root, 'logo.svg'),
    outputDir,
    periodInputsPath: join(root, 'period-inputs.json'),
  });
  return { handler, outputDir, root };
}

async function dispatch(handler, overrides = {}) {
  const response = new ResponseCapture();
  const request = {
    headers: { host: '127.0.0.1:4173' },
    method: 'GET',
    socket: { remoteAddress: '127.0.0.1' },
    url: '/',
    ...overrides,
  };
  handler(request, response);
  await finished(response);
  return response;
}

test('accepts only explicit loopback addresses and Host values', () => {
  for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
    assert.equal(isLoopbackAddress(address), true, address);
  }
  for (const address of [undefined, '', '0.0.0.0', '192.0.2.1', '::ffff:192.0.2.1']) {
    assert.equal(isLoopbackAddress(address), false, String(address));
  }
  for (const host of ['127.0.0.1', '127.0.0.1:4173', 'localhost', 'localhost:4173', '[::1]', '[::1]:4173']) {
    assert.equal(isLoopbackHost(host), true, host);
  }
  for (const host of [
    undefined,
    '',
    'example.test',
    'localhost.example.test',
    'localhost@evil.test',
    'localhost/path',
    'localhost#fragment',
    '[::1',
  ]) {
    assert.equal(isLoopbackHost(host), false, String(host));
  }
});

test('rejects remote clients and invalid or absent Host headers without reflecting input', async () => {
  const scope = createScope();
  try {
    for (const overrides of [
      { socket: { remoteAddress: '192.0.2.4' } },
      { headers: { host: 'example.test' } },
      { headers: {} },
    ]) {
      const response = await dispatch(scope.handler, overrides);
      assert.equal(response.statusCode, 403);
      assert.equal(response.text(), 'Loopback clients only');
      assert.equal(response.headers['Cache-Control'], 'no-store');
    }

    const head = await dispatch(scope.handler, {
      method: 'HEAD',
      socket: { remoteAddress: '192.0.2.4' },
    });
    assert.equal(head.statusCode, 403);
    assert.equal(head.text(), '');
  } finally {
    rmSync(scope.root, { recursive: true, force: true });
  }
});

test('allows GET and HEAD and rejects unsupported methods with an Allow header', async () => {
  const scope = createScope();
  try {
    assert.equal((await dispatch(scope.handler)).statusCode, 200);
    assert.equal((await dispatch(scope.handler, { url: undefined })).statusCode, 200);
    const head = await dispatch(scope.handler, { method: 'HEAD' });
    assert.equal(head.statusCode, 200);
    assert.equal(head.text(), '');

    const post = await dispatch(scope.handler, { method: 'POST' });
    assert.equal(post.statusCode, 405);
    assert.equal(post.headers.Allow, 'GET, HEAD');
    assert.equal(post.text(), 'Method not allowed');

    const absentMethod = await dispatch(scope.handler, { method: undefined });
    assert.equal(absentMethod.statusCode, 405);
  } finally {
    rmSync(scope.root, { recursive: true, force: true });
  }
});

test('serves the page, committed fixtures, logo and contained bundle files', async () => {
  const scope = createScope();
  try {
    for (const [url, type, body] of [
      ['/', 'text/html; charset=utf-8', '<!doctype html><title>Preview</title>'],
      ['/fixture-responses.json', 'application/json; charset=utf-8', '{"fixture":true}'],
      ['/period-inputs.json', 'application/json; charset=utf-8', '{"period":true}'],
      ['/logo.svg', 'image/svg+xml', '<svg/>'],
      ['/entry.js?cache=1', 'text/javascript; charset=utf-8', 'window.preview = true;'],
      ['/entry.bin', 'application/octet-stream', 'binary'],
      ['/nested/entry.css', 'text/css; charset=utf-8', 'body{}'],
    ]) {
      const response = await dispatch(scope.handler, { url });
      assert.equal(response.statusCode, 200, url);
      assert.equal(response.headers['Content-Type'], type, url);
      assert.equal(response.text(), body, url);
    }
  } finally {
    rmSync(scope.root, { recursive: true, force: true });
  }
});

test('returns no body for HEAD responses, including missing files', async () => {
  const scope = createScope();
  try {
    const fixture = await dispatch(scope.handler, { method: 'HEAD', url: '/fixture-responses.json' });
    assert.equal(fixture.statusCode, 200);
    assert.equal(fixture.text(), '');

    const missing = await dispatch(scope.handler, { method: 'HEAD', url: '/missing.js' });
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.text(), '');
  } finally {
    rmSync(scope.root, { recursive: true, force: true });
  }
});

test('rejects malformed URLs and malformed path encoding', async () => {
  const scope = createScope();
  try {
    for (const url of ['http://[', 'http://localhost:4173/entry.js', '/%E0%A4%A', '/entry.js%00']) {
      const response = await dispatch(scope.handler, { url });
      assert.equal(response.statusCode, 400, url);
      assert.equal(response.text(), 'Bad request', url);
    }
  } finally {
    rmSync(scope.root, { recursive: true, force: true });
  }
});

test('rejects outside paths and symlinks and distinguishes missing files', async () => {
  const scope = createScope();
  try {
    for (const url of ['/%2e%2e%2foutside.txt', '/outside-link.txt', '/inside-link.js']) {
      const response = await dispatch(scope.handler, { url });
      assert.equal(response.statusCode, 403, url);
      assert.equal(response.text(), 'Forbidden', url);
    }

    const missing = await dispatch(scope.handler, { url: '/missing.js' });
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.text(), 'Not found');

    assert.deepEqual(resolveContainedFile(scope.outputDir, '/'), { kind: 'forbidden' });
    assert.deepEqual(resolveContainedFile(scope.outputDir, 'entry.js'), { kind: 'bad-request' });
    assert.deepEqual(resolveContainedFile(scope.outputDir, '/nested'), { kind: 'not-found' });

    const unavailable = {
      lstatSync: () => {
        throw new Error('injected lstat failure');
      },
      realpathSync: () => assert.fail('realpath must not run'),
    };
    assert.deepEqual(resolveContainedFile(scope.outputDir, '/entry.js', unavailable), { kind: 'not-found' });

    const disappearing = {
      lstatSync: () => ({ isFile: () => true, isSymbolicLink: () => false }),
      realpathSync: () => {
        throw new Error('injected realpath failure');
      },
    };
    assert.deepEqual(resolveContainedFile(scope.outputDir, '/entry.js', disappearing), { kind: 'not-found' });

    let realpathCall = 0;
    const redirected = {
      lstatSync: () => ({ isFile: () => true, isSymbolicLink: () => false }),
      realpathSync: () => (realpathCall++ === 0 ? scope.outputDir : join(scope.root, 'outside.txt')),
    };
    assert.deepEqual(resolveContainedFile(scope.outputDir, '/entry.js', redirected), { kind: 'forbidden' });
  } finally {
    rmSync(scope.root, { recursive: true, force: true });
  }
});
