import { readFileSync } from 'fs';
import { join } from 'path';
import { toWalletHtml } from '../../scripts/wallet-html';

const template = readFileSync(join(__dirname, '../../public/index.html'), 'utf8');
const manifestHref = 'href="%REACT_APP_PUBLIC_URL%/manifest.json"';

describe('toWalletHtml', () => {
  it('changes only the manifest href of the real index template', () => {
    expect(template.split(manifestHref)).toHaveLength(2);
    expect(template).toContain('rel="icon"');
    expect(template).toContain('rel="apple-touch-icon"');

    const transformed = toWalletHtml(template);

    expect(transformed).toBe(template.replace(manifestHref, 'href="/wallet-manifest.json"'));
    expect(transformed).toContain('rel="icon" href="%REACT_APP_PUBLIC_URL%/favicon.ico"');
    expect(transformed).toContain('rel="apple-touch-icon" href="%REACT_APP_PUBLIC_URL%/logo.png"');
  });

  it('replaces a minified built manifest link', () => {
    const html = '<link rel="manifest" href="https://dev-app.dfx.swiss/manifest.json"/>';
    expect(toWalletHtml(html)).toBe('<link rel="manifest" href="/wallet-manifest.json"/>');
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
