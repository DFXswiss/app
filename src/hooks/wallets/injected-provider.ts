import { FeatureFlags } from '../../config/feature-flags';
import { TranslatedError } from '../../util/translated-error';
import { Eip1193Provider, InjectedWallet } from '../../util/wallet-login/injected-wallets';

// The injected wallet the user chose for the login, kept in the memory of this tab only (never stored on the device),
// so every later request to an injected wallet - the network, balances, transactions, payment links - goes to that same
// wallet and not to whichever extension holds `window.ethereum`. With the switch walletLoginResilience off, and while
// nothing is chosen and nothing is being restored, the requests go to `window.ethereum` as before.
//
// After a reload the session's wallet is looked for again (injected-wallet-restore.hook.ts). While that runs, a request
// waits for its result. When it finds no single wallet for the session although several wallets are installed, no
// wallet is taken by the order of their announcements or by `window.ethereum`: every request is refused until the user
// chooses a wallet on the login screen.

export type RestoreResult = InjectedWallet | 'ambiguous' | undefined;

export const WALLET_CHOICE_REQUIRED =
  'Several wallets in this browser could belong to this session. Sign in again and choose your wallet.';

let pinned: InjectedWallet | undefined;
let restoring: Promise<RestoreResult> | undefined;
let isChoiceRequired = false;

export function pinInjectedWallet(wallet: InjectedWallet): void {
  pinned = wallet;
  restoring = undefined;
  isChoiceRequired = false;
}

export function unpinInjectedWallet(): void {
  pinned = undefined;
}

export function pinnedInjectedWallet(): InjectedWallet | undefined {
  return FeatureFlags.walletLoginResilience ? pinned : undefined;
}

/** True while the session's wallet is ambiguous and only the user's choice can settle it. */
export function isWalletChoiceRequired(): boolean {
  return FeatureFlags.walletLoginResilience && !pinned && isChoiceRequired;
}

/** Starts using the result of a restore: requests wait for it, and an ambiguous result requires the user's choice. */
export function beginInjectedWalletRestore(result: Promise<RestoreResult>): void {
  restoring = result;
  result.then(
    (wallet) => {
      if (restoring !== result) return;
      restoring = undefined;
      if (wallet === 'ambiguous') isChoiceRequired = true;
      else if (wallet && !pinned) pinned = wallet;
    },
    () => {
      if (restoring === result) restoring = undefined;
    },
  );
}

// Neither stand-in sends events: a listener added to it waits for nothing (the callers subscribe with `on` and
// `removeListener` and expect both to exist).
const noEvents = { on: () => undefined, removeListener: () => undefined };

const choiceRequiredProvider: Eip1193Provider = {
  ...noEvents,
  request: () => Promise.reject(new TranslatedError(WALLET_CHOICE_REQUIRED)),
};

// A request asked while the restore runs is sent once it has ended, to the wallet it chose or as refused.
const waitingProvider: Eip1193Provider = {
  ...noEvents,
  request: (args) => {
    const pending = restoring ?? Promise.resolve(undefined);
    return pending.then(
      () => injectedProvider()?.request(args) ?? Promise.reject(new Error('Provider not set or invalid')),
      () => injectedProvider()?.request(args) ?? Promise.reject(new Error('Provider not set or invalid')),
    );
  },
};

/** The provider every request to an injected wallet uses. */
export function injectedProvider(): Eip1193Provider | undefined {
  const legacy = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
  if (!FeatureFlags.walletLoginResilience) return legacy;
  if (pinned) return pinned.provider;
  if (isChoiceRequired) return choiceRequiredProvider;
  if (restoring) return waitingProvider;
  return legacy;
}

/** For tests: forgets the choice and every restore. */
export function resetInjectedWallet(): void {
  pinned = undefined;
  restoring = undefined;
  isChoiceRequired = false;
}
