import { passkeyExitGuideUrl } from '../components/home/wallet/passkey-help-links';

describe('passkeyExitGuideUrl', () => {
  it('links the guide in each language of docs.dfx.swiss', () => {
    expect(passkeyExitGuideUrl('DE')).toBe('https://docs.dfx.swiss/de/wallet-exit.html');
    expect(passkeyExitGuideUrl('en')).toBe('https://docs.dfx.swiss/en/wallet-exit.html');
    expect(passkeyExitGuideUrl('FR')).toBe('https://docs.dfx.swiss/fr/wallet-exit.html');
    expect(passkeyExitGuideUrl('IT')).toBe('https://docs.dfx.swiss/it/wallet-exit.html');
  });

  it('falls back to English without a language or for a language the docs do not have', () => {
    expect(passkeyExitGuideUrl()).toBe('https://docs.dfx.swiss/en/wallet-exit.html');
    expect(passkeyExitGuideUrl('ES')).toBe('https://docs.dfx.swiss/en/wallet-exit.html');
    expect(passkeyExitGuideUrl('')).toBe('https://docs.dfx.swiss/en/wallet-exit.html');
  });
});
