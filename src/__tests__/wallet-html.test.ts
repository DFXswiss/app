import { readFileSync } from 'fs';
import { join } from 'path';
import { toWalletHtml, WALLET_HEAD_TAGS } from '../../scripts/wallet-html';

const template = readFileSync(join(__dirname, '../../public/index.html'), 'utf8');
const manifestLink = '<link rel="manifest" href="%REACT_APP_PUBLIC_URL%/manifest.json"';

describe('toWalletHtml', () => {
  it('changes only the manifest link of the real index template and adds the home screen tags before it', () => {
    expect(template.split(manifestLink)).toHaveLength(2);
    expect(template).toContain('rel="icon"');
    expect(template).toContain('rel="apple-touch-icon"');
    expect(template).not.toContain('apple-mobile-web-app');

    const transformed = toWalletHtml(template);

    expect(transformed).toBe(
      template.replace(manifestLink, `${WALLET_HEAD_TAGS}<link rel="manifest" href="/wallet-manifest.json"`),
    );
    expect(transformed).toContain('rel="icon" href="%REACT_APP_PUBLIC_URL%/favicon.ico"');
    expect(transformed).toContain('rel="apple-touch-icon" href="%REACT_APP_PUBLIC_URL%/icons/apple-touch-icon.png"');
  });

  it('adds the tags Safari reads when the wallet is added to the home screen', () => {
    expect(WALLET_HEAD_TAGS).toBe(
      '<meta name="mobile-web-app-capable" content="yes">' +
        '<meta name="apple-mobile-web-app-capable" content="yes">' +
        '<meta name="apple-mobile-web-app-status-bar-style" content="default">' +
        '<meta name="apple-mobile-web-app-title" content="DFX Web Wallet">',
    );
  });

  it('replaces a minified built manifest link', () => {
    const html = '<link rel="manifest" href="https://dev-app.dfx.swiss/manifest.json"/>';
    expect(toWalletHtml(html)).toBe(`${WALLET_HEAD_TAGS}<link rel="manifest" href="/wallet-manifest.json"/>`);
  });

  it('throws when there is not exactly one manifest link', () => {
    expect(() => toWalletHtml('<link rel="icon" href="/favicon.ico">')).toThrow(
      'Expected exactly one manifest link, found 0',
    );
    expect(() =>
      toWalletHtml('<link rel="manifest" href="/a.json"><link rel="manifest" href="/b.json">'),
    ).toThrow('Expected exactly one manifest link, found 2');
  });
});
