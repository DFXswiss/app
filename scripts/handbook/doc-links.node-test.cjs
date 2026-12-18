'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rewriteDocLink } = require('./doc-links.js');

// Output paths as build.js names them: docs/ is stripped from the source, the
// page lands under docs/ of the handbook with .html.
const docOutBySrc = new Map([
  ['CONTRIBUTING.md', 'docs/CONTRIBUTING.html'],
  ['README.md', 'docs/README.html'],
  ['docs/ci-workflows.md', 'docs/ci-workflows.html'],
  ['docs/sub/deep doc.md', 'docs/sub/deep doc.html'],
]);

test('a root document links to a docs/ document: page and index preview (release #2236 regression)', () => {
  // docs/CONTRIBUTING.html shows the link next to docs/ci-workflows.html.
  assert.equal(rewriteDocLink('docs/ci-workflows.md', 'CONTRIBUTING.md', 'docs', docOutBySrc), 'ci-workflows.html');
  // index.html at the handbook root shows the same link in its preview.
  assert.equal(rewriteDocLink('docs/ci-workflows.md', 'CONTRIBUTING.md', '', docOutBySrc), 'docs/ci-workflows.html');
  assert.equal(rewriteDocLink('./docs/ci-workflows.md', 'CONTRIBUTING.md', 'docs', docOutBySrc), 'ci-workflows.html');
});

test('fragment and query stay, links between docs/ documents and back to the root', () => {
  assert.equal(
    rewriteDocLink('docs/ci-workflows.md#main', 'CONTRIBUTING.md', 'docs', docOutBySrc),
    'ci-workflows.html#main',
  );
  assert.equal(
    rewriteDocLink(
      'ci-workflows.md?x=1#a',
      'docs/README.md',
      'docs',
      new Map([['docs/ci-workflows.md', 'docs/ci-workflows.html']]),
    ),
    'ci-workflows.html?x=1#a',
  );
  assert.equal(
    rewriteDocLink('../CONTRIBUTING.md#ci-start-rule', 'docs/ci-workflows.md', 'docs', docOutBySrc),
    'CONTRIBUTING.html#ci-start-rule',
  );
  assert.equal(
    rewriteDocLink('../ci-workflows.md', 'docs/sub/deep doc.md', 'docs/sub', docOutBySrc),
    '../ci-workflows.html',
  );
  assert.equal(rewriteDocLink('sub/deep%20doc.md', 'docs/ci-workflows.md', 'docs', docOutBySrc), 'sub/deep%20doc.html');
  assert.equal(rewriteDocLink('CONTRIBUTING.md', 'CONTRIBUTING.md', 'docs', docOutBySrc), 'CONTRIBUTING.html');
});

test('every other link stays exactly as written, so the integrity check still judges it', () => {
  for (const href of [
    'docs/missing.md',
    'docs/ci-workflows.html',
    'screenshots/baseline/x.png',
    '../outside.md',
    'https://example.com/docs/ci-workflows.md',
    'mailto:a@example.com',
    '//example.com/a.md',
    '/docs/ci-workflows.md',
    '#ci-start-rule',
    '?group=documentation',
    'docs/%E0%A4%A.md',
    '',
  ]) {
    assert.equal(rewriteDocLink(href, 'CONTRIBUTING.md', 'docs', docOutBySrc), href, href);
  }
  assert.equal(rewriteDocLink(undefined, 'CONTRIBUTING.md', 'docs', docOutBySrc), undefined);
});
