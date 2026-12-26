import { passkeyExitGuideUrl, passkeySupportUrl } from '../components/home/wallet/passkey-help-links';

describe('passkeySupportUrl', () => {
  it('links the DFX FAQ in each language of docs.dfx.swiss and falls back to English', () => {
    expect(passkeySupportUrl('DE')).toBe('https://docs.dfx.swiss/de/faq.html');
    expect(passkeySupportUrl('fr')).toBe('https://docs.dfx.swiss/fr/faq.html');
    expect(passkeySupportUrl('IT')).toBe('https://docs.dfx.swiss/it/faq.html');
    expect(passkeySupportUrl('EN')).toBe('https://docs.dfx.swiss/en/faq.html');
    expect(passkeySupportUrl()).toBe('https://docs.dfx.swiss/en/faq.html');
    expect(passkeySupportUrl('SQ')).toBe('https://docs.dfx.swiss/en/faq.html');
  });
});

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
