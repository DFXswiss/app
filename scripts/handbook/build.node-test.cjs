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

  for (const reference of [
    '../../screenshots/missing.png',
    '%2e%2e/%2E%2e/screenshots/missing.png',
    '..\\..\\screenshots\\missing.png',
  ]) {
    await t.test(`missing browser-normalized image: ${reference}`, () => {
      const outDir = fs.mkdtempSync(
        path.join(os.tmpdir(), 'handbook-owned-browser-normalized-'),
      );
      try {
        fs.mkdirSync(path.join(outDir, 'docs'), { recursive: true });
        fs.writeFileSync(
          path.join(outDir, 'docs', 'comparison.html'),
          `<img src="${reference}">`,
        );
        assert.throws(
          () => verifyOwnedReferences(outDir, ['docs/comparison.html']),
          /integrity check failed \(docs\/comparison\.html\): missing/u,
        );
      } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    });
  }

  await t.test('missing normalized image after an earlier canceled segment', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-canceled-segment-'));
    try {
      fs.mkdirSync(path.join(outDir, 'docs'), { recursive: true });
      fs.writeFileSync(
        path.join(outDir, 'docs', 'comparison.html'),
        '<img src="irrelevant/../../screenshots/missing.png">',
      );
      assert.throws(
        () => verifyOwnedReferences(outDir, ['docs/comparison.html']),
        /integrity check failed \(docs\/comparison\.html\): missing irrelevant\/\.\.\/\.\.\/screenshots\/missing\.png/u,
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('missing normalized image after a canceled index segment', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-index-segment-'));
    try {
      fs.writeFileSync(
        path.join(outDir, 'index.html'),
        '<img src="tmp/../screenshots/missing.png">',
      );
      assert.throws(
        () => verifyOwnedReferences(outDir, ['index.html']),
        /integrity check failed \(index\.html\): missing tmp\/\.\.\/screenshots\/missing\.png/u,
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('recognizes a root-owned image after leading ASCII whitespace', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-whitespace-'));
    try {
      fs.writeFileSync(
        path.join(outDir, 'index.html'),
        '<img src=" /screenshots/missing.png">',
      );
      assert.throws(
        () => verifyOwnedReferences(outDir, ['index.html']),
        /integrity check failed \(index\.html\): missing  \/screenshots\/missing\.png/u,
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('rejects root-owned traversal after leading ASCII whitespace', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-whitespace-traversal-'));
    try {
      fs.writeFileSync(
        path.join(outDir, 'index.html'),
        '<img src=" /screenshots/../../outside.png">',
      );
      assert.throws(
        () => verifyOwnedReferences(outDir, ['index.html']),
        /owned reference leaves output root/u,
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('captures a single-quoted root-owned image', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-single-quote-'));
    try {
      fs.writeFileSync(path.join(outDir, 'index.html'), "<img src='/screenshots/missing.png'>");
      assert.throws(
        () => verifyOwnedReferences(outDir, ['index.html']),
        /integrity check failed \(index\.html\): missing \/screenshots\/missing\.png/u,
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('accepts existing browser-normalized image variants', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-browser-existing-'));
    try {
      fs.mkdirSync(path.join(outDir, 'docs'), { recursive: true });
      fs.mkdirSync(path.join(outDir, 'screenshots'), { recursive: true });
      fs.writeFileSync(path.join(outDir, 'screenshots', 'existing.png'), 'existing');
      fs.writeFileSync(
        path.join(outDir, 'docs', 'comparison.html'),
        [
          '../../screenshots/existing.png',
          '%2e%2e/%2E%2e/screenshots/existing.png',
          '..\\..\\screenshots\\existing.png',
        ]
          .map((reference) => `<img src="${reference}">`)
          .join(''),
      );

      assert.equal(verifyOwnedReferences(outDir, ['docs/comparison.html']), 3);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('treats encoded delimiters as filename characters before query and fragment suffixes', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-query-fragment-'));
    try {
      fs.mkdirSync(path.join(outDir, 'screenshots'), { recursive: true });
      for (const filename of ['hash#tag.png', 'question?tag.png', 'literal%23tag.png']) {
        fs.writeFileSync(path.join(outDir, 'screenshots', filename), filename);
      }
      fs.writeFileSync(
        path.join(outDir, 'index.html'),
        '<img src="/screenshots/hash%23tag.png?cache=1#preview">' +
          '<img src="/screenshots/question%3Ftag.png?cache=2#preview">' +
          '<img src="/screenshots/literal%2523tag.png?cache=3#preview">',
      );

      assert.equal(verifyOwnedReferences(outDir, ['index.html']), 3);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('does not resolve a storage name by decoding it twice', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-once-decoded-'));
    try {
      fs.mkdirSync(path.join(outDir, 'screenshots'), { recursive: true });
      fs.writeFileSync(path.join(outDir, 'screenshots', 'twice#decoded.png'), 'twice decoded');
      fs.writeFileSync(
        path.join(outDir, 'index.html'),
        '<img src="/screenshots/twice%2523decoded.png?cache=4#preview">',
      );

      assert.throws(
        () => verifyOwnedReferences(outDir, ['index.html']),
        /integrity check failed \(index\.html\): missing \/screenshots\/twice%23decoded\.png\?cache=4#preview/u,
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

  await t.test('owned traversal introduced by later percent decoding', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-double-encoded-outside-'));
    try {
      fs.writeFileSync(
        path.join(outDir, 'index.html'),
        '<img src="/screenshots/%252e%252e/outside.png">',
      );
      assert.throws(
        () => verifyOwnedReferences(outDir, ['index.html']),
        /owned reference leaves output root/u,
      );
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  await t.test('owned symlink cannot escape the real output root', () => {
    const parentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-owned-realpath-'));
    const outDir = path.join(parentDir, 'output');
    try {
      fs.mkdirSync(path.join(outDir, 'screenshots'), { recursive: true });
      fs.writeFileSync(path.join(parentDir, 'outside.png'), 'outside');
      fs.symlinkSync(
        path.join(parentDir, 'outside.png'),
        path.join(outDir, 'screenshots', 'linked.png'),
      );
      fs.writeFileSync(path.join(outDir, 'index.html'), '<img src="/screenshots/linked.png">');

      assert.throws(
        () => verifyOwnedReferences(outDir, ['index.html']),
        /owned reference leaves output root/u,
      );
    } finally {
      fs.rmSync(parentDir, { recursive: true, force: true });
    }
  });

  await t.test('unowned routes and external links', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-unowned-routes-'));
    try {
      fs.writeFileSync(
        path.join(outDir, 'index.html'),
        '<a href="/sell">Sell</a><a href="https://dfx.swiss/docs">DFX</a>' +
          '<a href="//dfx.swiss/screenshots/example.png">External image</a>' +
          '<a href="/help/docs/topic">Nested route</a>' +
          '<a href="/shop/products/screenshots/logo.png">Nested app screenshot route</a>' +
          '<a href="http://[">Malformed legacy link</a>',
      );
      fs.mkdirSync(path.join(outDir, 'docs'));
      fs.writeFileSync(path.join(outDir, 'docs/contributing.html'), '<a href="REVIEW.md">Review rules</a>');
      assert.equal(verifyOwnedReferences(outDir, ['index.html', 'docs/contributing.html']), 0);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});
