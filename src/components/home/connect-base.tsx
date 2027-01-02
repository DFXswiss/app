import { Blockchain, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import {
  SpinnerSize,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLoadingSpinner,
} from '@dfx.swiss/react-components';
import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { WalletSwitchError } from 'src/util/wallet-switch-error';
import { FeatureFlags } from '../../config/feature-flags';
import { BitcoinAddressType } from '../../config/key-path';
import { useSettingsContext } from '../../contexts/settings.context';
import { WalletBlockchains, WalletType, supportsBlockchain, useWalletContext } from '../../contexts/wallet.context';
import { AbortError } from '../../util/abort-error';
import { leaveSignIn } from '../../util/wallet-login/left-sign-in';
import { WalletLoginAttempt } from '../../util/wallet-login/wallet-login-attempt';
import { WalletLoginError, WalletLoginErrorKind } from '../../util/wallet-login/wallet-login-error';
import { WalletLoginPhase, walletLoginDeadlines } from '../../util/wallet-login/wallet-login-phase';
import { genericWalletTimeoutText } from '../../util/wallet-login/wallet-login-timeout-text';
import { Account, ConnectContentProps, ConnectProps } from './connect-shared';
import { InstallHint } from './install-hint';
import { SignHint } from './sign-hint';

// The longest wait of a step the user paces outside the app, such as scanning a QR code with another device
// (WalletConnect) or confirming an LNURL login in a wallet app (DFX Taro, whose challenge itself expires earlier).
export const USER_PACED_DEADLINE = 600_000;

// The wallets whose account step the user paces outside the app.
export const USER_PACED_WALLETS: readonly WalletType[] = [WalletType.WALLET_CONNECT, WalletType.DFX_TARO];

// The hardware wallets, whose account step ends with the user's choice of an address on DFX's own screen. No deadline
// cuts that choice off (a timeout would leave the address list on screen with nothing waiting for it): the step stays
// unbounded as before, and the user leaves it with Back, which ends the attempt, so its late answer changes nothing.
export const ADDRESS_CHOICE_WALLETS: readonly WalletType[] = [
  WalletType.LEDGER_BTC,
  WalletType.LEDGER_ETH,
  WalletType.TREZOR_BTC,
  WalletType.TREZOR_ETH,
  WalletType.BITBOX_BTC,
  WalletType.BITBOX_ETH,
];

type SignFunction = (address: string, message: string) => Promise<string>;

interface Props extends ConnectProps {
  isSupported: () => boolean | Promise<boolean>;
  fallback?: WalletType;
  getAccount: (wallet: WalletType, blockchain: Blockchain, isReconnect: boolean) => Promise<Account>;
  signMessage: (
    msg: string,
    address: string,
    blockchain: Blockchain,
    accountIndex?: number,
    index?: number,
    type?: BitcoinAddressType,
  ) => Promise<string>;
  renderContent: (props: ConnectContentProps) => JSX.Element;
  autoConnect?: boolean;
}

/** The text of an error that ended a bounded step (walletLoginResilience); the other errors keep their own text. */
export function boundedErrorText(error: WalletLoginError): string | undefined {
  switch (error.kind) {
    case WalletLoginErrorKind.TIMEOUT:
      return genericWalletTimeoutText(error.phase);
    case WalletLoginErrorKind.OFFLINE:
      return 'You are offline. Check your internet connection and try again.';
    case WalletLoginErrorKind.UNREACHABLE:
      return 'DFX cannot be reached right now. Please try again in a moment.';
    case WalletLoginErrorKind.EXPIRED:
      return 'The sign-in request has expired. Please try again.';
    default:
      return undefined;
  }
}

export function ConnectBase({
  rootRef,
  wallet,
  blockchain,
  isConnect,
  isSupported,
  fallback,
  getAccount,
  signMessage,
  renderContent,
  onLogin,
  onCancel,
  onSwitch,
  autoConnect,
}: Props): JSX.Element {
  const { login, setSession, switchBlockchain, activeWallet } = useWalletContext();
  const { logout, isLoggedIn } = useSessionContext();
  const { session } = useAuthContext();

  const [isLoading, setIsLoading] = useState(true);
  const [showInstallHint, setShowInstallHint] = useState(false);
  const [showSignHint, setShowSignHint] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string>();

  const isMounted = useRef(true);
  // SEC-275: set once a sign-in of this connect step logged out a live session; a retry after a failed sign-in finds no
  // session any more and still replaces it, until a sign-in succeeds
  const replacedSession = useRef(false);
  // walletLoginResilience: the attempt on screen; a new connect, a cancel or the closing screen ends it
  const attemptRef = useRef<WalletLoginAttempt | undefined>(undefined);
  // the sign function of the sign-in this connect step began last: the closing screen leaves that sign-in
  const signRef = useRef<SignFunction | undefined>(undefined);

  const deadlines = useMemo(() => {
    const configured = walletLoginDeadlines(process.env.REACT_APP_WALLET_LOGIN_DEADLINES);
    return USER_PACED_WALLETS.includes(wallet)
      ? { ...configured, [WalletLoginPhase.PERMISSION]: USER_PACED_DEADLINE }
      : configured;
  }, [wallet]);

  useEffect(() => {
    isMounted.current = true;
    init();

    return () => {
      isMounted.current = false;
      attemptRef.current?.cancel();
      if (signRef.current) leaveSignIn(signRef.current);
    };
  }, []);

  async function init() {
    let supported = false;
    try {
      supported = await isSupported();
    } catch {
      supported = false;
    }

    if (!isMounted.current) return;

    if (!supported && fallback) onSwitch(fallback);

    setShowInstallHint(!supported);
    setIsLoading(false);

    if (autoConnect && supported) connect();
  }

  function cancel() {
    attemptRef.current?.cancel();
    onCancel();
  }

  async function connect(chain?: Blockchain) {
    setIsConnecting(true);
    setConnectError(undefined);

    let usedChain = chain ?? blockchain;
    if (!usedChain || !supportsBlockchain(wallet, usedChain)) usedChain = WalletBlockchains[wallet]?.[0];

    if (!usedChain) throw new Error('No blockchain');

    // walletLoginResilience: each step is bounded by the deadline of its phase and ends with the attempt; the error a
    // step itself threw is kept, so a rejection, a switch of the wallet and every wallet text stay as they were
    attemptRef.current?.cancel();
    const attempt = FeatureFlags.walletLoginResilience ? new WalletLoginAttempt({ deadlines, win: window }) : undefined;
    attemptRef.current = attempt;
    let stepError: unknown;
    const step = <T,>(phase: WalletLoginPhase, task: () => Promise<T>): Promise<T> =>
      attempt
        ? attempt.run(phase, () =>
            task().catch((e) => {
              stepError = e;
              throw e;
            }),
          )
        : task();
    const isCurrent = () => isMounted.current && (!attempt || attempt.isActive);

    const accountTask = () => getAccount(wallet, usedChain, activeWallet === wallet);
    await (ADDRESS_CHOICE_WALLETS.includes(wallet) ? accountTask() : step(WalletLoginPhase.PERMISSION, accountTask))
      .then((a) => (isCurrent() ? doLogin({ ...a, blockchain: usedChain }, step, attempt) : undefined))
      .then(() => {
        if (!isCurrent()) return;
        attempt?.end();
        // the replacement ends with the sign-in that succeeded: a later one in this step replaces nothing it did not see
        replacedSession.current = false;
        onLogin();
      })
      .catch((caught) => {
        if (!isMounted.current || (attempt && attemptRef.current !== attempt)) return;

        const typed = caught instanceof WalletLoginError ? caught : undefined;
        if (typed?.kind === WalletLoginErrorKind.CANCELLED) {
          // The sign-in ended while this screen and its attempt are still the current ones (another sign-in began, or
          // the device stores another session): the screen stops waiting and shows its content again, without an error.
          attempt?.end();
          setIsConnecting(false);
          setShowSignHint(false);
          return;
        }
        const text = typed && boundedErrorText(typed);
        const e = text || !typed ? caught : (stepError ?? caught);
        attempt?.end();

        setIsConnecting(false);

        if (text) {
          // The signing deadline can expire while the extension still holds its promise.
          setShowSignHint(false);
          setConnectError(text);
        } else if (e instanceof AbortError) {
          onCancel();
        } else if (e instanceof WalletSwitchError) {
          onSwitch(e.wallet);
          return getAccount(e.wallet, usedChain, activeWallet === e.wallet);
        } else {
          setConnectError(e.message);
        }
      });
  }

  async function doLogin(
    account: Account & { blockchain: Blockchain },
    step: <T>(phase: WalletLoginPhase, task: () => Promise<T>) => Promise<T>,
    attempt: WalletLoginAttempt | undefined,
  ) {
    const isSwitchingBlockchain =
      activeWallet === wallet &&
      'address' in account &&
      account.address.toLowerCase() === session?.address?.toLowerCase() &&
      !isConnect;

    if (isSwitchingBlockchain) {
      return switchBlockchain(account.blockchain);
    }

    // SEC-275: a sign-in that logs out a live session and signs in at once carries only what this page load's own link
    // brought, never what an earlier visit or the identity of that session stored. An expired session has ended its
    // invitation already (app-handling.context.tsx), so a sign-in after it replaces nothing. A retry of a sign-in that
    // logged out a live session still replaces it: it sends this page load's own values, never stored ones.
    if (!isConnect && isLoggedIn) replacedSession.current = true;
    const replacesSession = replacedSession.current;
    if (!isConnect) {
      await step(WalletLoginPhase.LOGOUT, () => logout());
    }

    if ('session' in account) {
      return setSession(account.session, wallet, account.blockchain);
    }

    const sign: SignFunction = (a, m) =>
      account.signature
        ? Promise.resolve(account.signature)
        : onSignMessage(a, account.blockchain, m, account.accountIndex, account.index, account.type);
    signRef.current = sign;

    return login(
      wallet,
      account.address,
      account.blockchain,
      sign,
      account.key,
      account.signInfo,
      replacesSession,
      // with the switch off the login is called exactly as before, without steps
      ...(attempt ? [{ run: step, isCurrent: () => attempt.isActive }] : []),
    );
  }

  async function onSignMessage(
    address: string,
    blockchain: Blockchain,
    message: string,
    accountIndex?: number,
    index?: number,
    addressType?: BitcoinAddressType,
  ): Promise<string> {
    const signingAttempt = attemptRef.current;
    if (isMounted.current) setShowSignHint(true);

    return signMessage(message, address, blockchain, accountIndex, index, addressType).finally(() => {
      if (isMounted.current && attemptRef.current === signingAttempt) setShowSignHint(false);
    });
  }

  const contentOverride = isLoading ? (
    <StyledLoadingSpinner size={SpinnerSize.LG} />
  ) : showInstallHint ? (
    <InstallHint type={wallet} onConfirm={onCancel} />
  ) : showSignHint ? (
    <>
      <SignHint />
      {FeatureFlags.walletLoginResilience && <CancelButton onClick={cancel} />}
    </>
  ) : undefined;

  return (
    <>
      {contentOverride}
      <span className={'w-full flex flex-col items-center' + (contentOverride ? ' hidden' : '')}>
        {renderContent({
          rootRef,
          back: FeatureFlags.walletLoginResilience ? cancel : onCancel,
          connect,
          isConnecting,
          error: connectError,
          onSwitch,
        })}
      </span>
    </>
  );
}

// The way out of a signature the wallet does not answer: ends the attempt and goes back to the wallet selection.
function CancelButton({ onClick }: { onClick: () => void }): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <StyledButton
      className="mt-4"
      label={translate('general/actions', 'Cancel')}
      onClick={onClick}
      color={StyledButtonColor.GRAY_OUTLINE}
      width={StyledButtonWidth.MIN}
    />
  );
}
