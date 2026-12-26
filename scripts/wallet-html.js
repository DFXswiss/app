// Safari reads the manifest at load, so wallet.html carries the wallet manifest from the first byte. It also carries
// the tags Safari on iOS reads when the wallet is added to the home screen: open it without the browser bar, with
// the light status bar of the wallet's white page, and name it DFX Web Wallet.
const WALLET_HEAD_TAGS =
  '<meta name="mobile-web-app-capable" content="yes">' +
  '<meta name="apple-mobile-web-app-capable" content="yes">' +
  '<meta name="apple-mobile-web-app-status-bar-style" content="default">' +
  '<meta name="apple-mobile-web-app-title" content="DFX Web Wallet">';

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
  return html.replace(pattern, `${WALLET_HEAD_TAGS}<link rel="manifest" href="/wallet-manifest.json"`);
}

module.exports = { toWalletHtml, WALLET_HEAD_TAGS };
