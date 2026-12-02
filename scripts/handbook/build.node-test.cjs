'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { resolveGroupKeys, verifyOwnedReferences } = require('./build.js');

test('keeps every manual Partner Dashboard design in its own stable group', () => {
  const groups = resolveGroupKeys([
    'partner-dashboard-design-desktop.png',
    'partner-dashboard-design-mobile.png',
    'partner-dashboard-design-tablet.png',
    'partner-dashboard-handbook.spec.ts-desktop-default-chromium-darwin.png',
    'partner-legacy.png',
  ]);

  for (const filename of [
    'partner-dashboard-design-desktop.png',
    'partner-dashboard-design-mobile.png',
    'partner-dashboard-design-tablet.png',
  ]) {
    assert.equal(groups.get(filename), 'partner-dashboard-design');
  }
  assert.equal(
    groups.get('partner-dashboard-handbook.spec.ts-desktop-default-chromium-darwin.png'),
    'partner-dashboard-handbook',
  );
  assert.equal(groups.get('partner-legacy.png'), 'partner');
});

test('checks root-relative owned images in both index and individual document pages', () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-refs-'));
  try {
    fs.mkdirSync(path.join(outDir, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(outDir, 'screenshots', 'baseline'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'screenshots', 'design.png'), 'design');
    fs.writeFileSync(path.join(outDir, 'screenshots', 'baseline', 'frontend.png'), 'frontend');
    const images =
      '<img src="/screenshots/design.png">' +
      '<img src="/screenshots/baseline/frontend.png">';
    fs.writeFileSync(path.join(outDir, 'index.html'), images);
    fs.writeFileSync(path.join(outDir, 'docs', 'comparison.html'), images);

    assert.equal(verifyOwnedReferences(outDir, ['index.html', 'docs/comparison.html']), 4);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('recognizes screenshots, assets and docs as the three owned output roots', () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-roots-'));
  try {
    for (const file of ['screenshots/example.png', 'assets/logo.svg', 'docs/guide.html']) {
      fs.mkdirSync(path.dirname(path.join(outDir, file)), { recursive: true });
      fs.writeFileSync(path.join(outDir, file), file);
    }
    fs.writeFileSync(
      path.join(outDir, 'index.html'),
      '<img src="/screenshots/example.png"><img src="/assets/logo.svg"><a href="/docs/guide.html">Guide</a>',
    );

    assert.equal(verifyOwnedReferences(outDir, ['index.html']), 3);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('fails for missing and out-of-root owned references while leaving app routes alone', async (t) => {
  await t.test('missing root-relative image', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-missing-'));
    try {
      fs.writeFileSync(path.join(outDir, 'index.html'), '<img src="/screenshots/missing.png">');
      assert.throws(
        () => verifyOwnedReferences(outDir, ['index.html']),
        /integrity check failed \(index\.html\): missing \/screenshots\/missing\.png/u,
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('missing normalized root-relative image', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-normalized-root-'));
    try {
      fs.writeFileSync(path.join(outDir, 'index.html'), '<img src="/./screenshots/missing.png">');
      assert.throws(
        () => verifyOwnedReferences(outDir, ['index.html']),
        /integrity check failed \(index\.html\): missing \/\.\/screenshots\/missing\.png/u,
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('missing normalized document-relative image', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-normalized-document-'));
    try {
      fs.mkdirSync(path.join(outDir, 'docs'), { recursive: true });
      fs.writeFileSync(
        path.join(outDir, 'docs', 'page.html'),
        '<img src="../screenshots/missing.png">',
      );
      assert.throws(
        () => verifyOwnedReferences(outDir, ['docs/page.html']),
        /integrity check failed \(docs\/page\.html\): missing \.\.\/screenshots\/missing\.png/u,
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('missing document-relative image that exists only at the output root', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-nested-missing-'));
    try {
      fs.mkdirSync(path.join(outDir, 'docs'), { recursive: true });
      fs.mkdirSync(path.join(outDir, 'screenshots'), { recursive: true });
      fs.writeFileSync(path.join(outDir, 'screenshots', 'example.png'), 'root only');
      fs.writeFileSync(
        path.join(outDir, 'docs', 'comparison.html'),
        '<img src="screenshots/example.png">',
      );
      assert.throws(
        () => verifyOwnedReferences(outDir, ['docs/comparison.html']),
        /integrity check failed \(docs\/comparison\.html\): missing screenshots\/example\.png/u,
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('owned traversal', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-outside-'));
    try {
      fs.writeFileSync(path.join(outDir, 'index.html'), '<img src="/screenshots/../../outside.png">');
      assert.throws(
        () => verifyOwnedReferences(outDir, ['index.html']),
        /owned reference leaves output root/u,
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('unowned routes and external links', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-unowned-routes-'));
    try {
      fs.writeFileSync(
        path.join(outDir, 'index.html'),
        '<a href="/sell">Sell</a><a href="https://dfx.swiss">DFX</a>',
      );
      fs.mkdirSync(path.join(outDir, 'docs'));
      fs.writeFileSync(path.join(outDir, 'docs/contributing.html'), '<a href="REVIEW.md">Review rules</a>');
      assert.equal(verifyOwnedReferences(outDir, ['index.html', 'docs/contributing.html']), 0);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});
