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

/**
 * The refusal of every request while only the user's choice can settle the session's wallet. A screen that turns a
 * failed wallet request into a fallback of its own (the manual transfer of /sell and /swap) shows this text instead:
 * nothing was asked of any wallet, and only signing in again with the chosen wallet helps.
 */
export class WalletChoiceRequiredError extends TranslatedError {
  constructor() {
    super(WALLET_CHOICE_REQUIRED);
    this.name = 'WalletChoiceRequiredError';
  }
}

export function isWalletChoiceRequiredError(error: unknown): error is WalletChoiceRequiredError {
  return error instanceof WalletChoiceRequiredError;
}

let pinned: InjectedWallet | undefined;
let restoring: Promise<RestoreResult> | undefined;
let isChoiceRequired = false;

export function pinInjectedWallet(wallet: InjectedWallet): void {
  pinned = wallet;
  restoring = undefined;
  isChoiceRequired = false;
  moveStandInListeners();
}

export function unpinInjectedWallet(): void {
  pinned = undefined;
  moveStandInListeners();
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
      moveStandInListeners();
    },
    () => {
      if (restoring === result) restoring = undefined;
    },
  );
}

function legacyProvider(): Eip1193Provider | undefined {
  return (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
}

// The listeners added to a stand-in. They hear the wallet the stand-in stands for: `window.ethereum` while the restore
// runs, the wallet it or the user chose once there is one, and no wallet while only the user's choice can settle it
// (the events of a wallet nobody chose are not passed on). They move along when that changes, so a subscription made
// during the restore keeps hearing the session's wallet afterwards.
type Listener = (...args: unknown[]) => void;
const standInListeners: { event: string; listener: Listener }[] = [];
let listenedTo: Eip1193Provider | undefined;

function eventSource(): Eip1193Provider | undefined {
  if (pinned) return pinned.provider;
  if (isChoiceRequired) return undefined;
  return legacyProvider();
}

function moveStandInListeners(): void {
  const source = standInListeners.length ? eventSource() : undefined;
  if (source === listenedTo) return;
  standInListeners.forEach(({ event, listener }) => listenedTo?.removeListener?.(event, listener));
  standInListeners.forEach(({ event, listener }) => source?.on?.(event, listener));
  listenedTo = source;
}

// The wallet flags (isMetaMask, isRabby, ...) of a stand-in are those of `window.ethereum`: they say which wallet the
// browser offers, as they did before the switch, while the requests wait for the session's wallet or are refused.
function standIn(request: Eip1193Provider['request']): Eip1193Provider {
  return new Proxy({} as Eip1193Provider, {
    get(_target, key) {
      if (key === 'request') return request;
      if (key === 'on')
        return (event: string, listener: Listener) => {
          standInListeners.push({ event, listener });
          if (listenedTo) listenedTo.on?.(event, listener);
          else moveStandInListeners();
        };
      if (key === 'removeListener')
        return (event: string, listener: Listener) => {
          const index = standInListeners.findIndex((entry) => entry.event === event && entry.listener === listener);
          if (index < 0) return;
          standInListeners.splice(index, 1);
          listenedTo?.removeListener?.(event, listener);
          moveStandInListeners();
        };
      const legacy = legacyProvider() as unknown as Record<PropertyKey, unknown> | undefined;
      return typeof key === 'string' && key.startsWith('is') ? legacy?.[key] : undefined;
    },
  });
}

const choiceRequiredProvider = standIn(() => Promise.reject(new WalletChoiceRequiredError()));

// A request asked while the restore runs is sent once it has ended, to the wallet it chose or as refused.
const waitingProvider = standIn((args) => {
  const pending = restoring ?? Promise.resolve(undefined);
  const send = () => injectedProvider()?.request(args) ?? Promise.reject(new Error('Provider not set or invalid'));
  return pending.then(send, send);
});

/** The provider every request to an injected wallet uses. */
export function injectedProvider(): Eip1193Provider | undefined {
  const legacy = legacyProvider();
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
  standInListeners.forEach(({ event, listener }) => listenedTo?.removeListener?.(event, listener));
  standInListeners.length = 0;
  listenedTo = undefined;
}
