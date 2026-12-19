'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rewriteDocLink, installDocLinks, renderDocument } = require('./doc-links.js');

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

test('installDocLinks rewrites the href and keeps the renderer, its this and the other token fields', () => {
  class StubRenderer {
    constructor() {
      this.tag = 'a';
    }
    link({ href, title, text }) {
      return `<${this.tag} href="${href}" title="${title}">${text}</${this.tag}>`;
    }
  }
  const renderer = new StubRenderer();
  const ctx = { fromSrc: 'CONTRIBUTING.md', fromOutDir: 'docs', docOutBySrc };
  assert.equal(installDocLinks(renderer, ctx), renderer);
  assert.equal(
    renderer.link({ href: 'docs/ci-workflows.md#x', title: 't', text: 'docs/ci-workflows.md' }),
    '<a href="ci-workflows.html#x" title="t">docs/ci-workflows.md</a>',
  );
  assert.equal(
    renderer.link({ href: 'docs/missing.md', title: null, text: 'm' }),
    '<a href="docs/missing.md" title="null">m</a>',
  );
});

test('renderDocument renders the full page relative to its directory and the preview relative to the root', () => {
  const calls = [];
  const parse = (md, ctx) => {
    calls.push(ctx);
    return `${md}|${rewriteDocLink('docs/ci-workflows.md', ctx.fromSrc, ctx.fromOutDir, ctx.docOutBySrc)}`;
  };
  assert.deepEqual(
    renderDocument(parse, 'MD', { src: 'CONTRIBUTING.md', out: 'docs/CONTRIBUTING.html' }, docOutBySrc),
    {
      page: 'MD|ci-workflows.html',
      preview: 'MD|docs/ci-workflows.html',
    },
  );
  assert.deepEqual(calls, [
    { fromSrc: 'CONTRIBUTING.md', fromOutDir: 'docs', docOutBySrc },
    { fromSrc: 'CONTRIBUTING.md', fromOutDir: '', docOutBySrc },
  ]);
});
