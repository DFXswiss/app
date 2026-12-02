'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { markedParse } = require('./build.js');

test('preserves heading ids and ordinary Markdown links and images', () => {
  const html = markedParse(
    '# Partner Wallets\n\n[local](../README.md#partner)\n\n![wallet](screenshots/wallet.png)',
  );
  assert.match(html, /<h1 id="partner-wallets">Partner Wallets<\/h1>/u);
  assert.match(html, /href="\.\.\/README\.md#partner"/u);
  assert.match(html, /src="screenshots\/wallet\.png"/u);
});

test('removes active HTML, event attributes and unsafe URL schemes', () => {
  const html = markedParse(`
<script type="application/json">{}</script>
<iframe src="https://example.test"></iframe>
<object data="https://example.test"></object>
<embed src="https://example.test">
<img src="data:text/plain,sample" onerror="" alt="sample">

[js](javascript:void%200)
[vb](vbscript:empty)
[protocol-relative](//example.test/x)
`);
  assert.doesNotMatch(html, /<(?:script|iframe|object|embed)\b/iu);
  assert.doesNotMatch(html, /\bonerror\s*=/iu);
  assert.doesNotMatch(html, /\b(?:href|src)="(?:javascript|vbscript|data):/iu);
  assert.doesNotMatch(html, /(?:href|src)="\/\//iu);
});

test('keeps only explicit attributes on allowed Markdown tags', () => {
  const html = markedParse(
    '<a href="https://dfx.swiss" title="DFX" target="_blank" style="color:red" onclick="">DFX</a>',
  );
  assert.match(html, /<a href="https:\/\/dfx\.swiss" title="DFX">DFX<\/a>/u);
  assert.doesNotMatch(html, /\b(?:target|style|onclick)\s*=/iu);
});

test('preserves only the two inert GFM task-list states', () => {
  const html = markedParse(
    '- [x] reviewed\n- [ ] pending\n\n' +
      '<input type="text" name="unsafe" value="secret" onclick="alert(1)">' +
      '<input type="checkbox" checked name="unsafe" value="secret" onfocus="alert(1)">',
  );
  assert.equal(
    html,
    '<ul>\n' +
      '<li><input type="checkbox" disabled checked /> reviewed</li>\n' +
      '<li><input type="checkbox" disabled /> pending</li>\n' +
      '</ul>\n' +
      '<p><input type="checkbox" disabled checked /></p>\n',
  );
});
