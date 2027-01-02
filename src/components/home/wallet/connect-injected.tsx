import { Blockchain, useApi, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLoadingSpinner,
} from '@dfx.swiss/react-components';
import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { isMobile } from 'react-device-detect';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import { WalletBlockchains, WalletType, supportsBlockchain, useWalletContext } from '../../../contexts/wallet.context';
import { useWeb3 } from '../../../hooks/web3.hook';
import { pinInjectedWallet, pinnedInjectedWallet, unpinInjectedWallet } from '../../../hooks/wallets/injected-provider';
import { getChainId, personalSign, reconfirmAccounts, requestAccounts } from '../../../hooks/wallets/injected-rpc';
import { PENDING_WALLET_REQUEST_HINT } from '../../../util/pending-wallet-request';
import { InjectedWallet, discoverInjectedWallets } from '../../../util/wallet-login/injected-wallets';
import { DriftWatch, watchWalletDrift } from '../../../util/wallet-login/wallet-drift';
import {
  OpenSignatureOrigin,
  forgetOpenSignature,
  noteOpenSignature,
  openSignatureOf,
} from '../../../util/wallet-login/open-signature';
import { WalletLoginAttempt } from '../../../util/wallet-login/wallet-login-attempt';
import {
  WalletLoginError,
  WalletLoginErrorKind,
  toWalletLoginError,
} from '../../../util/wallet-login/wallet-login-error';
import {
  WalletLoginMetric,
  WalletLoginOutcome,
  buildWalletLoginMetric,
  sendWalletLoginMetric,
} from '../../../util/wallet-login/wallet-login-metrics';
import { WALLET_PHASES, WalletLoginPhase, walletLoginDeadlines } from '../../../util/wallet-login/wallet-login-phase';
import { walletTimeoutText } from '../../../util/wallet-login/wallet-login-timeout-text';
import { ConnectError, ConnectProps } from '../connect-shared';
import { InstallHint } from '../install-hint';

// EIP-3326: the wallet does not know the chain yet, so it is added (EIP-3085)
const UNKNOWN_CHAIN_CODE = 4902;

// After this long in a phase that waits for the wallet, the screen says where to find the wallet's window.
export const WALLET_HINT_DELAY = 10_000;

// While nothing announced itself: how long a desktop browser waits for a late wallet extension, as a part of the
// discovery deadline. A mobile browser has its wallet in place at once and falls back to WalletConnect without waiting.
const DISCOVERY_WAIT_SHARE = 0.8;
const MOBILE_DISCOVERY_WAIT = 400;

type View =
  | { kind: 'busy'; phase: WalletLoginPhase }
  | { kind: 'choose'; wallets: InjectedWallet[] }
  | { kind: 'error'; error: WalletLoginError }
  // a signature request may still be open in the wallet, of the page before a reload or of this one (open-signature.ts)
  | { kind: 'stale'; wallet: InjectedWallet; origin: OpenSignatureOrigin }
  | { kind: 'install' };

interface AttemptContext {
  wallet?: InjectedWallet;
  chain?: Blockchain;
}

const PHASE_TEXT: Record<WalletLoginPhase, string> = {
  [WalletLoginPhase.DISCOVERY]: 'Looking for wallets in your browser …',
  [WalletLoginPhase.PERMISSION]: 'Please confirm the connection in {{wallet}}.',
  [WalletLoginPhase.CHAIN_READ]: 'Checking the network in {{wallet}} …',
  [WalletLoginPhase.CHAIN_SWITCH]: 'Please confirm the switch to {{network}} in {{wallet}}.',
  [WalletLoginPhase.CHAIN_ADD]: 'Please confirm adding {{network}} in {{wallet}}.',
  [WalletLoginPhase.LOGOUT]: 'Ending the previous session …',
  [WalletLoginPhase.CHALLENGE]: 'Preparing the sign-in …',
  [WalletLoginPhase.SIGNING]: 'Please sign the message in {{wallet}}.',
  [WalletLoginPhase.AUTH]: 'Signing in to DFX …',
  [WalletLoginPhase.SESSION]: 'Loading your account …',
};

// The texts of a signature request that may still be open in the wallet, by where it comes from (open-signature.ts).
export const OPEN_SIGNATURE_TEXT: Record<OpenSignatureOrigin, string> = {
  reload:
    'Before the page was reloaded, a signature request was sent to {{wallet}}. It may still be open there. Close it in {{wallet}}, then continue here.',
  'this-load':
    'A signature request sent to {{wallet}} earlier was not answered yet. It may still be open there. Close it in {{wallet}}, then continue here.',
};

/**
 * The text that explains an error, as a translation key; `undefined` shows the error through ConnectError, which
 * reports it: the API's or wallet's own text, and for a request still open in the wallet the pending-request hint.
 * A rejection in the wallet shows nothing: the screen goes back to the wallet selection, as a cancel does.
 */
export function errorText(error: WalletLoginError): string | undefined {
  switch (error.kind) {
    case WalletLoginErrorKind.TIMEOUT:
      return walletTimeoutText(error.phase);

    case WalletLoginErrorKind.OFFLINE:
      return 'You are offline. Check your internet connection and try again.';

    case WalletLoginErrorKind.UNREACHABLE:
      return 'DFX cannot be reached right now. Please try again in a moment.';

    case WalletLoginErrorKind.EXPIRED:
      return 'The sign-in request has expired. Please try again.';

    case WalletLoginErrorKind.IDENTITY_CHANGED:
      return 'The account in {{wallet}} changed during the sign-in. Please try again with the account you want to use.';

    case WalletLoginErrorKind.NETWORK_CHANGED:
      return 'The network in {{wallet}} is not {{network}}. Please try again.';

    case WalletLoginErrorKind.NO_ACCOUNT:
      return '{{wallet}} shared no account. Unlock {{wallet}} and try again.';

    case WalletLoginErrorKind.UNAUTHORIZED:
      return '{{wallet}} has not allowed DFX to use your account on {{network}}. Connect {{wallet}} again and confirm your account, then sign the message.';

    default:
      return undefined;
  }
}

export default function ConnectInjected({
  wallet,
  blockchain,
  isConnect,
  onLogin,
  onCancel,
  onSwitch,
}: ConnectProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { login, switchBlockchain, activeWallet } = useWalletContext();
  const { logout, isLoggedIn } = useSessionContext();
  const { session } = useAuthContext();
  const { call } = useApi();
  const { toChainHex, toChainObject } = useWeb3();

  const deadlines = useMemo(() => walletLoginDeadlines(process.env.REACT_APP_WALLET_LOGIN_DEADLINES), []);

  const [view, setView] = useState<View>({ kind: 'busy', phase: WalletLoginPhase.DISCOVERY });
  const [shown, setShown] = useState<AttemptContext>({});
  const [showWalletHint, setShowWalletHint] = useState(false);

  const isMounted = useRef(true);
  const attemptRef = useRef<WalletLoginAttempt | undefined>(undefined);
  const contextRef = useRef<AttemptContext>({});
  const discovered = useRef<InjectedWallet[]>([]);
  const discoveryMs = useRef<number | undefined>(undefined);
  const retries = useRef(0);
  // SEC-275, as in ConnectBase: once a sign-in of this screen logged out a live session, a retry still replaces it
  const replacedSession = useRef(false);
  const loggedIn = useRef(isLoggedIn);
  loggedIn.current = isLoggedIn;
  const sessionWaiters = useRef<(() => void)[]>([]);

  useEffect(() => {
    if (!isLoggedIn) return;
    sessionWaiters.current.splice(0).forEach((resolve) => resolve());
  }, [isLoggedIn]);

  useEffect(() => {
    isMounted.current = true;
    start();

    return () => {
      isMounted.current = false;
      // the screen closed: the attempt ends, and nothing it still waits for is used
      endCurrent(WalletLoginErrorKind.CANCELLED);
    };
  }, []);

  const busyPhase = view.kind === 'busy' ? view.phase : undefined;
  useEffect(() => {
    setShowWalletHint(false);
    if (!busyPhase || !WALLET_PHASES.includes(busyPhase)) return;

    const timer = setTimeout(() => setShowWalletHint(true), WALLET_HINT_DELAY);
    return () => clearTimeout(timer);
  }, [busyPhase]);

  // Called once per attempt: for the attempt that runs (endCurrent), or by the attempt itself when it ends.
  function report(attempt: WalletLoginAttempt, outcome: WalletLoginOutcome, apiCode?: string): void {
    attempt.end();

    if (!FeatureFlags.walletLoginMetrics) return;
    const context = contextRef.current;
    const metric = buildWalletLoginMetric({
      attemptId: attempt.id,
      outcome,
      phase: attempt.phase,
      timings: attempt.timings,
      walletFamily: context.wallet?.family,
      walletSource: context.wallet?.source,
      walletCount: discovered.current.length,
      userAgent: window.navigator.userAgent,
      mobile: isMobile,
      isConnect,
      retry: retries.current,
      apiCode,
    });
    sendWalletLoginMetric(metric, (data: WalletLoginMetric) =>
      call({ url: 'telemetry/wallet-login', method: 'POST', data, token: false, skipAuthHandling: true }),
    );
  }

  // Ends the attempt on screen, if one runs, and counts it with `outcome`.
  function endCurrent(outcome: WalletLoginOutcome): void {
    const attempt = attemptRef.current;
    if (attempt?.isActive) report(attempt, outcome);
  }

  function waitForSession(): Promise<void> {
    if (loggedIn.current) return Promise.resolve();
    return new Promise((resolve) => sessionWaiters.current.push(resolve));
  }

  function usedChain(): Blockchain | undefined {
    const chain = blockchain && supportsBlockchain(wallet, blockchain) ? blockchain : undefined;
    return chain ?? WalletBlockchains[wallet]?.[0];
  }

  // `reconfirm`: the wallet refused a request as not authorized (MetaMask 13 adds a network without the site's account),
  // and the visitor chose to confirm the account in the wallet again before the attempt goes on
  async function start(choice?: InjectedWallet, { reconfirm = false } = {}): Promise<void> {
    // never two attempts at once: a new one ends the one before, whose late answers are then ignored
    endCurrent(WalletLoginErrorKind.CANCELLED);

    const attempt = new WalletLoginAttempt({
      deadlines,
      win: window,
      // only an active attempt enters a phase, and only the current one on a mounted screen is active
      onPhase: (phase) => setView({ kind: 'busy', phase }),
    });
    attemptRef.current = attempt;
    const context: AttemptContext = { wallet: choice, chain: usedChain() };
    contextRef.current = context;
    setShown(context);
    if (choice && discoveryMs.current !== undefined) attempt.timings[WalletLoginPhase.DISCOVERY] = discoveryMs.current;

    let drift: DriftWatch | undefined;
    try {
      let selected = choice;
      if (!selected) {
        const waitMs = isMobile ? MOBILE_DISCOVERY_WAIT : deadlines[WalletLoginPhase.DISCOVERY] * DISCOVERY_WAIT_SHARE;
        const wallets = await attempt.run(WalletLoginPhase.DISCOVERY, (signal) =>
          discoverInjectedWallets({ waitMs, signal }),
        );
        discovered.current = wallets;
        discoveryMs.current = attempt.timings[WalletLoginPhase.DISCOVERY];
        if (!wallets.length) throw new WalletLoginError(WalletLoginErrorKind.NO_WALLET, WalletLoginPhase.DISCOVERY);

        const pinned = pinnedInjectedWallet();
        selected =
          wallets.find((w) => w.provider === pinned?.provider) ?? (wallets.length === 1 ? wallets[0] : undefined);
        if (!selected) {
          // several wallets and none chosen yet: the user chooses, and the attempt with that wallet starts then
          attempt.end();
          setView({ kind: 'choose', wallets });
          return;
        }
      }

      context.wallet = selected;
      setShown({ ...context });
      pinInjectedWallet(selected);
      const provider = selected.provider;
      drift = watchWalletDrift(provider, (kind) => attempt.fail(kind));

      // A connected wallet answers eth_requestAccounts without asking; only wallet_requestPermissions opens its window
      // again, so the visitor can confirm the account for every network of the site, the newly added one included.
      const accounts = await attempt.run(WalletLoginPhase.PERMISSION, () =>
        reconfirm ? reconfirmAccounts(provider) : requestAccounts(provider),
      );
      const address = accounts?.[0];
      if (!address) throw new WalletLoginError(WalletLoginErrorKind.NO_ACCOUNT, WalletLoginPhase.PERMISSION);
      drift.setAccount(address);

      const chain = context.chain;
      if (!chain) throw new Error('No blockchain');
      const target = toChainHex(chain);
      const targetId = target ? parseInt(target, 16) : undefined;

      const current = await attempt.run(WalletLoginPhase.CHAIN_READ, () => getChainId(provider));
      if (targetId !== undefined && current !== targetId) {
        const answer = await attempt.run(WalletLoginPhase.CHAIN_SWITCH, () =>
          provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: target }] }).then(
            () => 'switched',
            (e: { code?: unknown } | undefined) => {
              if (e?.code === UNKNOWN_CHAIN_CODE) return 'unknown';
              throw e;
            },
          ),
        );
        if (answer === 'unknown') {
          await attempt.run(WalletLoginPhase.CHAIN_ADD, () =>
            provider.request({ method: 'wallet_addEthereumChain', params: [toChainObject(chain)] }),
          );
        }

        const switched = await attempt.run(WalletLoginPhase.CHAIN_READ, () => getChainId(provider));
        if (switched !== targetId) {
          throw new WalletLoginError(WalletLoginErrorKind.NETWORK_CHANGED, WalletLoginPhase.CHAIN_SWITCH);
        }
      }
      if (targetId !== undefined) drift.setChain(targetId);

      const isSwitchingBlockchain =
        activeWallet === wallet && address.toLowerCase() === session?.address?.toLowerCase() && !isConnect;
      if (isSwitchingBlockchain) {
        switchBlockchain(chain);
      } else {
        // A signature request may still be open in this wallet, of the page before a reload or one this page stopped
        // waiting for: the visitor closes it first, or goes on knowingly with this wallet (which forgets its note), before
        // a second one is sent and before a live session is logged out (#2225). Every wallet is asked on its own.
        const open = openSignatureOf(selected);
        if (open) {
          report(attempt, WalletLoginErrorKind.PENDING);
          setView({ kind: 'stale', wallet: selected, origin: open });
          return;
        }

        if (!isConnect && loggedIn.current) replacedSession.current = true;
        if (!isConnect) await attempt.run(WalletLoginPhase.LOGOUT, () => logout());

        const signer = selected;
        await login(
          wallet,
          address,
          chain,
          (a, message) => {
            const answered = noteOpenSignature(signer);
            return personalSign(provider, message, a).finally(answered);
          },
          undefined,
          undefined,
          replacedSession.current,
          { run: (phase, task) => attempt.run(phase, task), isCurrent: () => attempt.isActive },
        );
        await attempt.run(WalletLoginPhase.SESSION, () => waitForSession());
        replacedSession.current = false;
      }

      report(attempt, 'success');
      onLogin();
    } catch (e) {
      // an attempt that a cancel, a retry or the closing screen ended is counted by whoever ended it
      if (attemptRef.current !== attempt || !isMounted.current) return;

      const error = toWalletLoginError(e, attempt.phase, window.navigator.onLine);
      if (error.kind === WalletLoginErrorKind.CANCELLED) {
        // The sign-in ended while this attempt still runs (another sign-in began, or the device stores another
        // session): the attempt ends, and the screen goes back to the wallet selection, without an error.
        if (attempt.isActive) {
          report(attempt, WalletLoginErrorKind.CANCELLED);
          onCancel();
        }
        return;
      }

      report(attempt, error.kind, error.code);
      // a rejection in the wallet is the user's cancel: back to the wallet selection, no error shown and no error
      // report (the metrics record above counts it as rejected)
      if (error.kind === WalletLoginErrorKind.REJECTED) {
        onCancel();
        return;
      }
      if (error.kind === WalletLoginErrorKind.NO_WALLET) {
        if (isMobile) onSwitch(WalletType.WALLET_CONNECT);
        else setView({ kind: 'install' });
        return;
      }
      setView({ kind: 'error', error });
    } finally {
      drift?.stop();
    }
  }

  function retry(after?: WalletLoginError): void {
    const retried = contextRef.current.wallet;
    // the timeout said to confirm or reject the signature request first: Try again is the visitor's word that it is
    // done, for this wallet only
    if (retried && after?.kind === WalletLoginErrorKind.TIMEOUT && after.phase === WalletLoginPhase.SIGNING) {
      forgetOpenSignature(retried);
    }
    retries.current += 1;
    start(retried);
  }

  // The wallet did not authorize the request: the visitor confirms the account in the wallet again, and a new attempt
  // with the same wallet asks for one new signature. Only the visitor's click starts it, never the screen itself.
  function reconnect(): void {
    retries.current += 1;
    start(contextRef.current.wallet, { reconfirm: true });
  }

  // The visitor closed the open request of `stale`, or goes on knowingly: the wallet may then hold two. The decision
  // holds for this wallet alone, and the attempt goes on with exactly this wallet, never another one.
  function continueAfterStale(stale: InjectedWallet): void {
    forgetOpenSignature(stale);
    retries.current += 1;
    start(stale);
  }

  // offered only while the last search found more than one wallet
  function changeWallet(): void {
    endCurrent(WalletLoginErrorKind.CANCELLED);
    unpinInjectedWallet();
    retries.current = 0;
    setView({ kind: 'choose', wallets: discovered.current });
  }

  function cancel(): void {
    endCurrent(WalletLoginErrorKind.CANCELLED);
    onCancel();
  }

  function choose(choice: InjectedWallet): void {
    retries.current = 0;
    start(choice);
  }

  const params = {
    wallet: shown.wallet?.name ?? translate('screens/home', 'your wallet'),
    network: shown.chain ?? '',
  };
  const canChangeWallet = discovered.current.length > 1;

  const backControl = (
    <StyledButton
      label={translate('general/actions', 'Back')}
      onClick={cancel}
      color={StyledButtonColor.GRAY_OUTLINE}
      width={StyledButtonWidth.MIN}
    />
  );
  const changeButton = canChangeWallet && (
    <StyledButton
      label={translate('screens/home', 'Change wallet')}
      onClick={changeWallet}
      color={StyledButtonColor.GRAY_OUTLINE}
      width={StyledButtonWidth.MIN}
    />
  );

  switch (view.kind) {
    case 'install':
      return <InstallHint type={WalletType.META_MASK} onConfirm={onCancel} />;

    case 'choose':
      return (
        <div className="w-full flex flex-col items-center gap-4">
          <h2 className="text-dfxGray-700">{translate('screens/home', 'Choose your wallet')}</h2>
          <p className="text-dfxGray-700">
            {translate(
              'screens/home',
              'Several wallets are installed in this browser. Choose the one to sign in with.',
            )}
          </p>
          <ul
            className="w-full max-w-sm flex flex-col gap-2"
            aria-label={translate('screens/home', 'Choose your wallet')}
          >
            {view.wallets.map((w) => (
              <li key={w.key}>
                <button
                  type="button"
                  className="w-full flex items-center gap-3 rounded-lg border border-dfxGray-400 px-4 py-3 text-left text-dfxBlue-800 hover:bg-dfxGray-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-dfxBlue-400"
                  onClick={() => choose(w)}
                >
                  {w.icon && <img src={w.icon} alt="" className="h-6 w-6" />}
                  <span className="font-semibold">{w.name}</span>
                </button>
              </li>
            ))}
          </ul>
          {backControl}
        </div>
      );

    case 'stale':
      return (
        <div className="w-full flex flex-col items-center gap-4">
          <div role="alert" className="flex flex-col items-center gap-2">
            {view.wallet.icon && <img src={view.wallet.icon} alt="" className="h-8 w-8" />}
            <h2 className="text-dfxGray-700">{translate('screens/home', 'Signature request still open')}</h2>
            <p className="text-dfxGray-700">{translate('screens/home', OPEN_SIGNATURE_TEXT[view.origin], params)}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <StyledButton
              label={translate('general/actions', 'Continue')}
              onClick={() => continueAfterStale(view.wallet)}
              width={StyledButtonWidth.MIN}
            />
            {changeButton}
            {backControl}
          </div>
        </div>
      );

    case 'error': {
      const text = errorText(view.error);
      return (
        <div className="w-full flex flex-col items-center gap-4">
          {text ? (
            <div role="alert">
              <h2 className="text-dfxGray-700">{translate('screens/home', 'Connection failed!')}</h2>
              <p className="text-dfxRed-150">{translate('screens/home', text, params)}</p>
            </div>
          ) : (
            <div role="alert">
              <ConnectError
                error={
                  view.error.kind === WalletLoginErrorKind.PENDING
                    ? PENDING_WALLET_REQUEST_HINT
                    : (view.error.detail ?? 'An unexpected error occurred.')
                }
              />
            </div>
          )}
          <div className="flex flex-wrap justify-center gap-2">
            {view.error.isRetryable && (
              <StyledButton
                label={translate('general/actions', 'Try again')}
                onClick={() => retry(view.error)}
                width={StyledButtonWidth.MIN}
              />
            )}
            {view.error.kind === WalletLoginErrorKind.UNAUTHORIZED && (
              <StyledButton
                label={translate('screens/home', 'Connect {{wallet}} again', params)}
                onClick={reconnect}
                width={StyledButtonWidth.MIN}
              />
            )}
            {changeButton}
            {backControl}
          </div>
        </div>
      );
    }

    case 'busy':
      return (
        <div className="w-full flex flex-col items-center gap-4">
          <div role="status" aria-live="polite" className="flex flex-col items-center gap-4">
            <StyledLoadingSpinner size={SpinnerSize.LG} />
            {shown.wallet?.icon && <img src={shown.wallet.icon} alt="" className="h-8 w-8" />}
            <p className="text-dfxGray-700">{translate('screens/home', PHASE_TEXT[view.phase], params)}</p>
            {showWalletHint && (
              <p className="text-dfxGray-700 text-sm">
                {translate(
                  'screens/home',
                  'No window opened? Click the {{wallet}} icon in the toolbar of your browser and check that {{wallet}} is unlocked.',
                  params,
                )}
              </p>
            )}
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            {WALLET_PHASES.includes(view.phase) && changeButton}
            <StyledButton
              label={translate('general/actions', 'Cancel')}
              onClick={cancel}
              color={StyledButtonColor.GRAY_OUTLINE}
              width={StyledButtonWidth.MIN}
            />
          </div>
        </div>
      );
  }
}
