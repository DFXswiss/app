// Safari reads the manifest at load, so wallet.html carries the wallet manifest from the first byte.

/**
 * @param {string} html
 * @returns {string}
 */
function toWalletHtml(html) {
  const pattern = /<link rel="manifest" href="[^"]*"/g;
  const matches = html.match(pattern);
  const count = matches === null ? 0 : matches.length;
  if (count !== 1) {
    throw new Error(`Expected exactly one manifest link, found ${count}`);
  }
  return html.replace(pattern, '<link rel="manifest" href="/wallet-manifest.json"');
}

module.exports = { toWalletHtml };
