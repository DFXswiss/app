// The timeout text of a wallet login by the phase that ran out of time (#2225): only a phase where the wallet may be
// locked asks to unlock it; a network change or a signature asks for an answer to that request.

import de from '../../../translations/languages/de.json';
import fr from '../../../translations/languages/fr.json';
import it_ from '../../../translations/languages/it.json';
import { WALLET_LOGIN_PHASES, WalletLoginPhase as P } from '../wallet-login-phase';
import { genericWalletTimeoutText, walletTimeoutText } from '../wallet-login-timeout-text';

const UNLOCK = '{{wallet}} did not answer in time. Open {{wallet}}, check that it is unlocked, then try again.';
const NETWORK =
  '{{wallet}} did not answer in time. Open {{wallet}} and confirm or reject the network change, then try again.';
const SIGNATURE =
  '{{wallet}} did not answer in time. Open {{wallet}} and confirm or reject the signature request, then try again.';
const DFX = 'DFX did not answer in time. Please try again.';
const GENERIC_WALLET = 'Your wallet did not answer in time. Check your wallet and try again.';
const GENERIC_SIGNATURE =
  'Your wallet did not answer in time. Confirm or reject the signature request in your wallet, then try again.';

describe('walletTimeoutText', () => {
  it.each([
    [P.DISCOVERY, 'No wallet answered. Check that your wallet extension is on.'],
    [P.PERMISSION, UNLOCK],
    [P.CHAIN_READ, UNLOCK],
    [P.CHAIN_SWITCH, NETWORK],
    [P.CHAIN_ADD, NETWORK],
    [P.LOGOUT, DFX],
    [P.CHALLENGE, DFX],
    [P.SIGNING, SIGNATURE],
    [P.AUTH, DFX],
    [P.SESSION, DFX],
  ])('explains a timeout in %s', (phase, text) => {
    expect(walletTimeoutText(phase)).toBe(text);
  });

  it('never asks to unlock a wallet that holds a signature or network request', () => {
    for (const phase of [P.SIGNING, P.CHAIN_SWITCH, P.CHAIN_ADD]) {
      expect(walletTimeoutText(phase)).not.toContain('unlocked');
    }
  });
});

describe('genericWalletTimeoutText', () => {
  it.each([
    [P.DISCOVERY, DFX],
    [P.PERMISSION, GENERIC_WALLET],
    [P.CHAIN_READ, GENERIC_WALLET],
    [P.CHAIN_SWITCH, GENERIC_WALLET],
    [P.CHAIN_ADD, GENERIC_WALLET],
    [P.LOGOUT, DFX],
    [P.CHALLENGE, DFX],
    [P.SIGNING, GENERIC_SIGNATURE],
    [P.AUTH, DFX],
    [P.SESSION, DFX],
  ])('explains a timeout in %s', (phase, text) => {
    expect(genericWalletTimeoutText(phase)).toBe(text);
  });
});

describe('timeout texts in the catalogs', () => {
  const keys = new Set(
    WALLET_LOGIN_PHASES.flatMap((phase) => [walletTimeoutText(phase), genericWalletTimeoutText(phase)]),
  );

  it.each([
    ['de', de],
    ['fr', fr],
    ['it', it_],
  ])('translates every timeout text in %s', (_language, catalog) => {
    // The screens translate these texts in the namespace screens/home only.
    const texts = (catalog as Record<string, Record<string, string>>)['screens/home'];
    for (const key of keys) {
      expect(texts[key]).toEqual(expect.any(String));
      expect(texts[key]).not.toBe(key);
    }
  });
});
