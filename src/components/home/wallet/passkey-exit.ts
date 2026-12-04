import { bitcoinAccountDescriptor, bitcoinSegwitAccountKey, type KeyRing } from '@dfx.swiss/wallet';

// What another wallet needs to open this wallet without DFX (measure M-04). Everything here is public: the
// account path, the master fingerprint, the account public key (also in its SegWit form zpub/vpub, which Electrum
// and BlueWallet need), the descriptors and the first receive address. The device derives it from the unlocked key
// ring; nothing is fetched and no secret is read.
export interface ExitDetails {
  path: string;
  fingerprint: string;
  xpub: string;
  zpub: string;
  firstAddress: string;
  multipath: string;
  receive: string;
  change: string;
}

export function exitDetails(keys: KeyRing): ExitDetails {
  const { path, fingerprint, xpub } = keys.bitcoinAccount();
  return {
    path,
    fingerprint,
    xpub,
    zpub: bitcoinSegwitAccountKey(keys),
    firstAddress: keys.bitcoinAddress(0, 0).address,
    ...bitcoinAccountDescriptor(keys),
  };
}

// The EVM path MetaMask uses as well; KeyRing.evm(index) derives the same accounts.
export const EVM_EXIT_PATH = "m/44'/60'/0'/0/i";

// The public guide on docs.dfx.swiss (DFXswiss/docs, src/<lang>/wallet-exit.md), in the app language when the
// guide exists in it, otherwise in English.
const GUIDE_LANGUAGES = ['en', 'de', 'fr', 'it'];

export function exitGuideUrl(languageSymbol?: string): string {
  const language = languageSymbol?.toLowerCase();
  const shown = language !== undefined && GUIDE_LANGUAGES.includes(language) ? language : 'en';
  return `https://docs.dfx.swiss/${shown}/wallet-exit.html`;
}
