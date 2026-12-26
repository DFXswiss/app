import { Eip1193Provider } from './injected-wallets';
import { WalletLoginErrorKind } from './wallet-login-error';

export type WalletDrift = WalletLoginErrorKind.IDENTITY_CHANGED | WalletLoginErrorKind.NETWORK_CHANGED;

export interface DriftWatch {
  // the account the wallet shared for this attempt; set once the wallet named it
  setAccount: (address: string) => void;
  // the chain the attempt signs in on; set once the wallet is on it
  setChain: (chainId: number) => void;
  stop: () => void;
}

function chainNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value)) return parseInt(value, 16);
  return undefined;
}

/**
 * Watches the chosen wallet while an attempt runs: a change of the account after the wallet shared one, or of the
 * network after the attempt is on its chain, ends the attempt (`onDrift`), so the login never signs in with an
 * identity or on a network the user no longer sees. `stop` removes both listeners.
 */
export function watchWalletDrift(provider: Eip1193Provider, onDrift: (drift: WalletDrift) => void): DriftWatch {
  let account: string | undefined;
  let chain: number | undefined;

  const onAccounts = (accounts: unknown) => {
    if (account === undefined) return;
    const next = Array.isArray(accounts) && typeof accounts[0] === 'string' ? accounts[0].toLowerCase() : undefined;
    if (next !== account) onDrift(WalletLoginErrorKind.IDENTITY_CHANGED);
  };

  const onChain = (chainId: unknown) => {
    if (chain === undefined) return;
    if (chainNumber(chainId) !== chain) onDrift(WalletLoginErrorKind.NETWORK_CHANGED);
  };

  provider.on?.('accountsChanged', onAccounts);
  provider.on?.('chainChanged', onChain);

  return {
    setAccount: (address) => {
      account = address.toLowerCase();
    },
    setChain: (chainId) => {
      chain = chainId;
    },
    stop: () => {
      provider.removeListener?.('accountsChanged', onAccounts);
      provider.removeListener?.('chainChanged', onChain);
    },
  };
}
