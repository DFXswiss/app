import { Blockchain, Utils, useApiSession, useSessionContext, useUserContext } from '@dfx.swiss/react';
import { AuthWalletType } from '@dfx.swiss/react/dist/definitions/auth';
import { parsePath, resolvePath, type DataRouter as Router } from 'react-router-dom';
import browserLang from 'browser-lang';
import { jwtDecode } from 'jwt-decode';
import { PropsWithChildren, createContext, useContext, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { lockOpenPasskey } from '../components/home/wallet/passkey-lock';
import { openPageOrAccount } from '../config/internal-pages';
import { SignInfo, signsStaticMessage, useSignInChallenge } from '../hooks/sign-in-challenge.hook';
import { UrlLoginGate } from '../components/url-login-gate';
import { useStore } from '../hooks/store.hook';
import { WalletType as MetaMaskWalletType, useMetaMask } from '../hooks/wallets/metamask.hook';
import { useInjectedWalletRestore } from '../hooks/wallets/injected-wallet-restore.hook';
import { isSignInLeft } from '../util/wallet-login/left-sign-in';
import { WalletLoginError, WalletLoginErrorKind } from '../util/wallet-login/wallet-login-error';
import { WalletLoginPhase } from '../util/wallet-login/wallet-login-phase';
import { walletParam } from '../util/app-param-names';
import { markInviteDelivered } from '../util/invite-delivery';
import { isPendingInviteOn } from '../util/invite-switches';
import { AddToAccount } from '../util/login-address.util';
import { storageGet } from '../util/safe-storage';
import { storedSessionReplacedBy } from '../util/stored-session';
import { ReplacedSession, checkLinkSession, installLinkSessionCheck, takeReplacedSession } from '../util/url-login';
import { webWalletType } from '../util/wallet-type-capability.util';
import { useAppHandlingContext } from './app-handling.context';
import { useBalanceContext } from './balance.context';

export enum WalletType {
  META_MASK = 'MetaMask',
  LEDGER_BTC = 'LedgerBtc',
  LEDGER_ETH = 'LedgerEth',
  BITBOX_BTC = 'BitBoxBtc',
  BITBOX_ETH = 'BitBoxEth',
  TREZOR_BTC = 'TrezorBtc',
  TREZOR_ETH = 'TrezorEth',
  CLI_BTC = 'CliBtc',
  CLI_SPARK = 'CliSpark',
  CLI_ARK = 'CliArk',
  CLI_FIRO = 'CliFiro',
  CLI_XMR = 'CliXmr',
  CLI_ZANO = 'CliZano',
  CLI_ICP = 'CliIcp',
  CLI_ETH = 'CliEth',
  CLI_ADA = 'CliAda',
  CLI_LN = 'CliLn',
  CLI_SOL = 'CliSol',
  CLI_TRX = 'CliTrx',
  DFX_TARO = 'DfxTaro',
  WALLET_CONNECT = 'WalletConnect',
  CAKE = 'Cake',
  MONERO = 'Monero',
  PHANTOM_SOL = 'PhantomSol',
  TRUST_SOL = 'TrustSol',
  TRUST_TRX = 'TrustTrx',
  TRONLINK_TRX = 'TronLinkTrx',
  MAIL = 'Mail',
  ADDRESS = 'Address',
  PASSKEY = 'Passkey',
}

export const WalletBlockchains: { [w in WalletType]?: Blockchain[] } = {
  [WalletType.META_MASK]: [
    Blockchain.ETHEREUM,
    Blockchain.ARBITRUM,
    Blockchain.OPTIMISM,
    Blockchain.POLYGON,
    Blockchain.BASE,
    Blockchain.GNOSIS,
    Blockchain.HAQQ,
    Blockchain.BINANCE_SMART_CHAIN,
    Blockchain.CITREA,
    Blockchain.CITREA_TESTNET,
    Blockchain.SEPOLIA,
  ],
  [WalletType.LEDGER_BTC]: [Blockchain.BITCOIN],
  [WalletType.LEDGER_ETH]: [Blockchain.ETHEREUM, Blockchain.ARBITRUM, Blockchain.OPTIMISM, Blockchain.POLYGON],
  [WalletType.BITBOX_BTC]: [Blockchain.BITCOIN],
  [WalletType.BITBOX_ETH]: [Blockchain.ETHEREUM, Blockchain.ARBITRUM, Blockchain.OPTIMISM, Blockchain.POLYGON],
  [WalletType.TREZOR_BTC]: [Blockchain.BITCOIN],
  [WalletType.TREZOR_ETH]: [Blockchain.ETHEREUM, Blockchain.ARBITRUM, Blockchain.OPTIMISM, Blockchain.POLYGON],
  [WalletType.CLI_BTC]: [Blockchain.BITCOIN],
  [WalletType.CLI_SPARK]: [Blockchain.SPARK],
  [WalletType.CLI_ARK]: [Blockchain.ARKADE],
  [WalletType.CLI_FIRO]: [Blockchain.FIRO],
  [WalletType.CLI_LN]: [Blockchain.LIGHTNING],
  [WalletType.CLI_XMR]: [Blockchain.MONERO],
  [WalletType.CLI_ZANO]: [Blockchain.ZANO],
  [WalletType.CLI_ICP]: [Blockchain.INTERNET_COMPUTER],
  [WalletType.CLI_ETH]: [
    Blockchain.ETHEREUM,
    Blockchain.ARBITRUM,
    Blockchain.OPTIMISM,
    Blockchain.POLYGON,
    Blockchain.BASE,
    Blockchain.GNOSIS,
    Blockchain.HAQQ,
    Blockchain.BINANCE_SMART_CHAIN,
    Blockchain.CITREA,
    Blockchain.CITREA_TESTNET,
    Blockchain.SEPOLIA,
  ],
  [WalletType.CLI_ADA]: [Blockchain.CARDANO],
  [WalletType.CLI_SOL]: [Blockchain.SOLANA],
  [WalletType.CLI_TRX]: [Blockchain.TRON],
  [WalletType.DFX_TARO]: [Blockchain.LIGHTNING],
  [WalletType.WALLET_CONNECT]: [
    Blockchain.ETHEREUM,
    Blockchain.ARBITRUM,
    Blockchain.OPTIMISM,
    Blockchain.POLYGON,
    Blockchain.BASE,
    Blockchain.GNOSIS,
    Blockchain.HAQQ,
    Blockchain.BINANCE_SMART_CHAIN,
    Blockchain.CITREA,
    Blockchain.CITREA_TESTNET,
    Blockchain.SEPOLIA,
  ],
  [WalletType.CAKE]: [Blockchain.MONERO, Blockchain.ZANO],
  [WalletType.MONERO]: [Blockchain.MONERO],
  [WalletType.PHANTOM_SOL]: [Blockchain.SOLANA],
  [WalletType.TRUST_SOL]: [Blockchain.SOLANA],
  [WalletType.TRUST_TRX]: [Blockchain.TRON],
  [WalletType.TRONLINK_TRX]: [Blockchain.TRON],
};

export function supportsBlockchain(wallet: WalletType, blockchain: Blockchain): boolean {
  const supportedChains = WalletBlockchains[wallet];
  return !supportedChains || supportedChains.includes(blockchain);
}

// The in-app target of the `redirect` URL parameter. React Router 6 opened the path of an absolute http(s) URL
// of any origin in the app (`https://host/buy?x=1` -> `/buy?x=1`); version 7 refuses another origin, so the
// path is taken here. Every other value goes to the router as it is: a relative one (`?tab=1`, `#h`, `sell`)
// resolves against the current page as before, and the router refuses another scheme such as javascript:.
const ABSOLUTE_HTTP_URL = /^(?:https?:)?\/\//i;

function redirectTarget(redirect: string): string {
  if (!ABSOLUTE_HTTP_URL.test(redirect.trim())) return redirect;
  try {
    // The pattern admits only http(s) and protocol-relative URLs, which take the protocol of the page.
    const target = new URL(redirect.trim(), window.location.origin);
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    // not a valid URL
    return redirect;
  }
}

// The address router.navigate opens for a target. The router resolves a relative one against the matched routes of the
// current page, not against its segments: each leading `..` leaves one route (on /buy/info, `../sell` is /sell), and one
// above the first route is the root.
function resolvedPathname({ state: { location, matches } }: Router, target: string): string {
  const { pathname } = parsePath(target);
  if (!pathname) return location.pathname;

  const segments = pathname.split('/');
  const up = segments.findIndex((segment) => segment !== '..');
  const above = up === -1 ? segments.length : up;
  const routes = matches.filter((match, index) => index === 0 || match.route.path);
  const from = routes[routes.length - 1 - above];
  const base = above === 0 ? from.pathname : (from?.pathnameBase ?? '/');
  return resolvePath(segments.slice(above).join('/'), base).pathname;
}

const WalletTypeMap: { [k in WalletType]: AuthWalletType | undefined } = {
  [WalletType.META_MASK]: AuthWalletType.METAMASK,
  [WalletType.LEDGER_BTC]: AuthWalletType.LEDGER,
  [WalletType.LEDGER_ETH]: AuthWalletType.LEDGER,
  [WalletType.BITBOX_BTC]: AuthWalletType.BIT_BOX,
  [WalletType.BITBOX_ETH]: AuthWalletType.BIT_BOX,
  [WalletType.TREZOR_BTC]: AuthWalletType.TREZOR,
  [WalletType.TREZOR_ETH]: AuthWalletType.TREZOR,
  [WalletType.CLI_BTC]: AuthWalletType.CLI,
  [WalletType.CLI_SPARK]: AuthWalletType.CLI,
  [WalletType.CLI_ARK]: AuthWalletType.CLI,
  [WalletType.CLI_FIRO]: AuthWalletType.CLI,
  [WalletType.CLI_LN]: AuthWalletType.CLI,
  [WalletType.CLI_XMR]: AuthWalletType.CLI,
  [WalletType.CLI_ZANO]: AuthWalletType.CLI,
  [WalletType.CLI_ICP]: AuthWalletType.CLI,
  [WalletType.CLI_ETH]: AuthWalletType.CLI,
  [WalletType.CLI_ADA]: AuthWalletType.CLI,
  [WalletType.CLI_SOL]: AuthWalletType.CLI,
  [WalletType.CLI_TRX]: AuthWalletType.CLI,
  [WalletType.DFX_TARO]: AuthWalletType.DFX_TARO,
  [WalletType.WALLET_CONNECT]: AuthWalletType.WALLET_CONNECT,
  [WalletType.PHANTOM_SOL]: AuthWalletType.PHANTOM,
  [WalletType.TRUST_SOL]: AuthWalletType.TRUST,
  [WalletType.TRUST_TRX]: AuthWalletType.TRUST,
  [WalletType.TRONLINK_TRX]: AuthWalletType.TRON_LINK,
  [WalletType.CAKE]: undefined,
  [WalletType.MONERO]: undefined,
  [WalletType.MAIL]: undefined,
  [WalletType.ADDRESS]: undefined,
  // only while the DFX API names it (webWalletType, login)
  [WalletType.PASSKEY]: undefined,
};

// The wallet a new address of the passkey wallet belongs to on the DFX API, unless its link names another one. It is sent
// only together with the wallet type (webWalletType): an API that does not name the type may still have a wallet of this
// name, and would store it with the address. Without the name it takes its default wallet, as before.
const WEB_WALLET_NAME = 'WebWallet';

/**
 * How the browser wallet screen bounds and guards the steps of its login (switch walletLoginResilience): each step runs
 * through `run`, which ends it by its phase's deadline or when the attempt ends, and `isCurrent` tells whether the
 * attempt is still the one on screen. A step of an attempt that ended writes no session and logs nothing out.
 */
export interface LoginSteps {
  run: <T>(phase: WalletLoginPhase, task: () => Promise<T>) => Promise<T>;
  isCurrent: () => boolean;
}

interface WalletInterface {
  isInitialized: boolean;
  blockchain?: Blockchain;
  switchBlockchain: (to: Blockchain) => void;
  login: (
    wallet: WalletType,
    address: string,
    blockchain: Blockchain,
    onSignMessage: (address: string, message: string) => Promise<string>,
    key?: string,
    signInfo?: SignInfo,
    /** The sign-in replaces a session in one flow: it sends only this page load's own invitation (SEC-275). */
    replacesSession?: boolean,
    steps?: LoginSteps,
    /**
     * The sign-in goes without the current DFX session from the start: the passkey wallet's sign-in that replaces
     * another account's session or renews its own after a merge, so the DFX API never adds the address to that session's
     * account (passkey-dfx-account.ts).
     */
    withoutSession?: boolean,
    /**
     * The sign-in adds the address to exactly this account, the one the customer chose, or fails with
     * AddToAccountRefused; it never opens another account (hooks/sign-in-challenge.hook.ts).
     */
    addTo?: AddToAccount,
  ) => Promise<void>;
  setSession: (session: string, wallet?: WalletType, blockchain?: Blockchain) => Promise<void>;
  setWallet: (wallet?: WalletType) => void;
  activeWallet: WalletType | undefined;
  /**
   * A sign-in of `wallet` with `address` would replace the DFX session stored on this device, read at the moment of the
   * call (util/stored-session.ts): also one another tab signed in, which this tab's SDK state does not see.
   */
  replacesStoredSession: (wallet: WalletType, address: string) => boolean;
}

interface WalletContextProps extends PropsWithChildren {
  router: Router;
}

const WalletContext = createContext<WalletInterface>(undefined as any);

export function useWalletContext(): WalletInterface {
  return useContext(WalletContext);
}

// The SDK keeps the session it sends as the Bearer token under this key.
const SESSION_KEY = 'dfx.authenticationToken';

function knownWalletType(value?: string): WalletType | undefined {
  return Object.values(WalletType).includes(value as WalletType) ? (value as WalletType) : undefined;
}

export function WalletContextProvider(props: WalletContextProps): JSX.Element {
  const { isInitialized: isSessionInitialized, isLoggedIn, logout } = useSessionContext();
  const { updateSession } = useApiSession();
  const api = useSessionContext();
  const {
    isInitialized: isParamsInitialized,
    params: appParams,
    isWidget,
    inviteKeyForSignIn,
    signInParams,
    inviteRedeemed,
  } = useAppHandlingContext();
  const { getSignInfo, authenticate: authenticateWithChallenge } = useSignInChallenge();
  const { readBalances } = useBalanceContext();
  const { activeWallet: activeWalletStore } = useStore();
  const { reloadUser } = useUserContext();
  const { getWalletType } = useMetaMask();

  const [isInitialized, setIsInitialized] = useState(false);
  const [activeWallet, setActiveWallet] = useState<WalletType | undefined>(() =>
    knownWalletType(activeWalletStore.get()),
  );
  const [activeBlockchain, setActiveBlockchain] = useState<Blockchain>();
  const lastAppliedCredentials = useRef<{ address?: string; signature?: string; session?: string }>({});
  // Link credentials of the signed-in account that failed and gave the replaced session back; never tried again, also
  // not after a logout, so a later change of the parameters cannot end the restored session.
  const rejectedLinkCredentials = useRef<{ address?: string; signature?: string; session?: string }>({});
  const wasLoggedIn = useRef(false);
  // the number of the newest sign-in: an earlier one is no longer the current one
  const signInSeq = useRef(0);
  // how often the app has shown the end of a session (signed in, then no longer): a logout, or a session that ended
  const sessionEnds = useRef(0);
  const isShownSignedIn = useRef(isLoggedIn);
  if (isShownSignedIn.current !== isLoggedIn) {
    if (!isLoggedIn) sessionEnds.current += 1;
    isShownSignedIn.current = isLoggedIn;
  }
  const restoreSession = useRef(restoreReplacedSession);
  restoreSession.current = restoreReplacedSession;

  // After a reload of a browser wallet session, the wallet that shares the session's address is chosen again.
  useInjectedWalletRestore(isLoggedIn && activeWallet === WalletType.META_MASK);

  // The launch signature is never replayed (SEC-084); only a link session of the same account stays on trial.
  useEffect(() => {
    if (isWidget) return;
    return installLinkSessionCheck(
      (replaced, rejectedToken) => {
        rejectedLinkCredentials.current = { session: rejectedToken };
        restoreSession.current(replaced);
      },
      () => storageGet('localStorage', SESSION_KEY),
    );
  }, [isWidget]);

  // A DFX logout (the menu, an expired or rejected session) also locks the passkey wallet of this tab. Only the
  // step from logged in to logged out does: the passkey wallet opens without a DFX session as well.
  useEffect(() => {
    if (!isSessionInitialized) return;
    if (wasLoggedIn.current && !isLoggedIn) lockOpenPasskey();
    wasLoggedIn.current = isLoggedIn;
  }, [isSessionInitialized, isLoggedIn]);

  // initialize
  useEffect(() => {
    if (isSessionInitialized && !isLoggedIn) {
      setWallet();
      lastAppliedCredentials.current = {}; // Reset on logout to allow re-login with same credentials
      if (isInitialized) readBalances(undefined);
    }
    // A special code of a link is added to a signed-in account only after the customer confirms it
    // (special-code-confirmation.tsx, SEC-082).
  }, [isSessionInitialized, isLoggedIn, isInitialized]);

  useEffect(() => {
    if (isParamsInitialized) {
      setIsInitialized(false);
      handleParamSession().then((hasSession) => {
        if (hasSession) {
          setWallet(appParams.type as WalletType);
          // The router refuses an external target (a scheme such as javascript:) with a rejection; the
          // customer then stays on the current page. A closed staff page (switch `internalPages`) gives way to /account,
          // also for a relative target that leads there.
          appParams.redirect &&
            props.router
              .navigate(
                openPageOrAccount(redirectTarget(appParams.redirect), (target) =>
                  resolvedPathname(props.router, target),
                ),
              )
              .catch(() => undefined);
        }
        setIsInitialized(true);
      });
    }
  }, [isParamsInitialized, appParams]);

  async function handleParamSession(): Promise<boolean> {
    const lastCreds = lastAppliedCredentials.current;
    const rejected = rejectedLinkCredentials.current;

    try {
      if (appParams.address && appParams.signature) {
        // Skip if same credentials were already applied (prevent duplicate login) or failed for the signed-in account
        if (
          (lastCreds.address === appParams.address && lastCreds.signature === appParams.signature) ||
          (rejected.address === appParams.address && rejected.signature === appParams.signature)
        ) {
          return false;
        }

        // Set credentials BEFORE async call to prevent race conditions (React StrictMode double-render)
        const credentials = { address: appParams.address, signature: appParams.signature };
        lastAppliedCredentials.current = credentials;
        await createSession(appParams.address, appParams.signature, appParams.pubkey);
        takeReplacedSession();
        return true;
      } else if (appParams.session) {
        // Skip if same session was already applied or the API rejected it for the signed-in account
        if (lastCreds.session === appParams.session || rejected.session === appParams.session) {
          return false;
        }

        // Set session BEFORE call to prevent race conditions
        const credentials = { session: appParams.session };
        lastAppliedCredentials.current = credentials;
        if (!Utils.isJwt(appParams.session)) {
          throw new Error('Invalid session');
        }
        authenticatedCustomerIdentity(appParams.session);
        // A session that replaced one of the same account stays on trial until the API has answered it (url-login.ts).
        checkLinkSession(appParams.session);
        updateSession(appParams.session);
        return true;
      }
    } catch (e) {
      // A failed link login of the account that was already signed in keeps that session (url-login.ts) and is not
      // tried again.
      const replaced = takeReplacedSession();
      if (replaced) {
        rejectedLinkCredentials.current = lastAppliedCredentials.current;
        restoreReplacedSession(replaced);
      } else {
        logout();
      }
      // Reset on error to allow retry
      lastAppliedCredentials.current = {};
    }

    return false;
  }

  function restoreReplacedSession(replaced: ReplacedSession): void {
    updateSession(replaced.token);
    setWallet(knownWalletType(replaced.wallet));
  }

  function authenticatedCustomerIdentity(token: string): number {
    const account = jwtDecode<{ account?: number }>(token).account;
    if (typeof account !== 'number') throw new Error('Authenticated session has no customer identity');
    return account;
  }

  function setWallet(walletType?: WalletType) {
    setActiveWallet(walletType);
    walletType ? activeWalletStore.set(walletType) : activeWalletStore.remove();
  }

  // public API
  async function login(
    wallet: WalletType,
    address: string,
    blockchain: Blockchain,
    onSignMessage: (address: string, message: string) => Promise<string>,
    key?: string,
    signInfo?: SignInfo,
    replacesSession?: boolean,
    steps?: LoginSteps,
    withoutSession?: boolean,
    addTo?: AddToAccount,
  ): Promise<void> {
    const previousSession = wallet === WalletType.PASSKEY ? storageGet('localStorage', SESSION_KEY) : undefined;
    const step = <T,>(phase: WalletLoginPhase, task: () => Promise<T>): Promise<T> =>
      steps ? steps.run(phase, task) : task();
    // A sign-in is the current one until another sign-in begins, its steps end, its page is gone, or the device no
    // longer stores what it stored when the sign-in began: another session, or none after a logout or a session that
    // ended. One that is no longer current asks nothing again, asks the wallet for nothing, and leaves the session as
    // it is now: it neither ends it, nor replaces it, nor puts an earlier one back. A screen that logs out right before
    // it signs in has done so by the time the sign-in begins, so that logout does not end it.
    const seq = ++signInSeq.current;
    const stored = () => storageGet('localStorage', SESSION_KEY) || undefined;
    const sessionAtStart = stored();
    const endsAtStart = sessionEnds.current;
    const isNewest = () => seq === signInSeq.current && (!steps || steps.isCurrent()) && !isSignInLeft(onSignMessage);
    const isCurrent = () => isNewest() && stored() === sessionAtStart;
    // The SDK drops the session itself when the request of this very sign-in is answered 401 for it. That alone does
    // not end the sign-in: it fails as the current one. The drop comes in the same tick as the failure, so the app has
    // not shown a logout since the sign-in began; a logout that it has shown ended the sign-in before.
    let isRequestSent = false;
    const isDroppedByOwnRequest = (e: unknown) =>
      isRequestSent &&
      (e as { statusCode?: number } | undefined)?.statusCode === 401 &&
      isNewest() &&
      !!sessionAtStart &&
      !stored() &&
      sessionEnds.current === endsAtStart;
    const ended = (phase: WalletLoginPhase) => new WalletLoginError(WalletLoginErrorKind.CANCELLED, phase);
    // false once this sign-in got its session but did not take it, because it was no longer the current one
    let isTaken = true;
    try {
      // A signature made before the login (the command line) comes with the sign info it was made for.
      const info =
        signInfo ?? (await step(WalletLoginPhase.CHALLENGE, () => getSignInfo(address, undefined, isCurrent)));
      if (!isCurrent()) throw ended(WalletLoginPhase.CHALLENGE);
      // An API that issues a single-use challenge verifies the signature over it, so the challenge is signed and sent
      // back unchanged; without one, the static message is signed. The passkey wallet's LoginAutoSigner
      // (@dfx.swiss/wallet) signs only the static login text, so it keeps that text until the wallet package accepts
      // the challenge. A custodial Lightning address is checked against its stored signature over the static message,
      // so it signs that message and sends no challenge either.
      const challenge = wallet === WalletType.PASSKEY || signsStaticMessage(address) ? undefined : info.challenge;
      const signature = await step(WalletLoginPhase.SIGNING, () => onSignMessage(address, challenge ?? info.message));
      if (!isCurrent()) throw ended(WalletLoginPhase.SIGNING);
      const webWallet = wallet === WalletType.PASSKEY ? webWalletType(info) : undefined;
      isRequestSent = true;
      await step(WalletLoginPhase.AUTH, () =>
        createSession(
          address,
          signature,
          key,
          wallet,
          challenge,
          replacesSession,
          withoutSession,
          addTo,
          webWallet,
          () => (isTaken = isCurrent()),
        ),
      );
    } catch (e) {
      // A sign-in that is no longer the current one (a cancel, a retry, a deadline, a newer sign-in or session, a
      // logout, a page that is gone) leaves the session as it is now: a logout here could end the session that replaced
      // it, and putting the earlier session back would undo a logout.
      if (!isCurrent() && !isDroppedByOwnRequest(e)) throw e;

      // A failed sign-in of the passkey wallet (the Bank purchase or To bank tile, or the wallet's own /wallet/buy or
      // /wallet/sell page) keeps the session that existed: a logout here would lock the open wallet, and
      // the page shows "DFX could not be reached" instead.
      // The SDK drops the current token itself when /auth answers 401 for it; restoring it in the same tick
      // keeps the session (React applies both updates together), so the wallet does not lock either.
      // A sign-in with `addTo` never drops the session, and it may have failed because the customer changed it: nothing
      // is restored over the newer state.
      if (wallet !== WalletType.PASSKEY) {
        api.logout();
        setWallet();
      } else if (previousSession && !addTo) {
        updateSession(previousSession);
      }

      throw e;
    }

    if (!isTaken || !isNewest()) {
      // Whoever ended the steps or closed the page knows that no sign-in happened. A sign-in that another sign-in or
      // another session ended tells its caller so: it signed nothing in.
      if ((steps && !steps.isCurrent()) || isSignInLeft(onSignMessage)) return;
      throw ended(WalletLoginPhase.AUTH);
    }

    setWallet(wallet);
    setActiveBlockchain(blockchain);

    reloadUser();
  }

  async function setSession(session: string, wallet?: WalletType, blockchain?: Blockchain): Promise<void> {
    updateSession(session);

    setWallet(wallet);
    setActiveBlockchain(blockchain);
  }

  async function createSession(
    address: string,
    signature: string,
    key?: string,
    wallet?: WalletType,
    challenge?: string,
    replacesSession?: boolean,
    withoutSession?: boolean,
    addTo?: AddToAccount,
    webWallet?: AuthWalletType,
    // whether the sign-in may still write its session; the sign-in of a link comes without it and always writes it
    mayTake?: () => boolean,
  ): Promise<string> {
    let authWallet = webWallet ?? (wallet && WalletTypeMap[wallet]);

    if (wallet === WalletType.META_MASK) {
      const detectedWallet = getWalletType();
      switch (detectedWallet) {
        case MetaMaskWalletType.META_MASK:
          authWallet = AuthWalletType.METAMASK;
          break;

        case MetaMaskWalletType.RABBY:
          authWallet = AuthWalletType.RABBY;
          break;

        case MetaMaskWalletType.IN_APP_BROWSER:
          authWallet = AuthWalletType.WALLET_BROWSER;
          break;
      }
    }

    // Detect browser language (consistent with settings.context)
    const browserLanguage = browserLang({ languages: ['de', 'en', 'fr', 'it'], fallback: 'en' })?.toUpperCase();

    // The key of an invite the DFX API keeps (its switch pendingInvite): the sign-in sends it, and the API takes the
    // invitation's wallet and redeems the invite. The SDK's sign-in cannot send it, so such a sign-in goes through the
    // app's own call, as one with a challenge does. A sign-in that starts while the invite of the link is still being
    // handed to the API (a link or widget with invite, address and signature) waits for the key.
    const sentInviteKey = isPendingInviteOn() ? await inviteKeyForSignIn(replacesSession) : undefined;
    // SEC-275: the wallet, invite, ref code and recommendation code are read when the sign-in is sent, not taken from the
    // render before a logout that ended them; a sign-in that replaces a live session sends only what this page load's
    // own link or widget brought.
    const sent = signInParams(replacesSession);
    // Next to the key of a pending invite the name of the web wallet is only the fallback: the API replaces it with the
    // invitation's wallet, and uses it when the invite can no longer be redeemed.
    const sentWallet = walletParam(sent) || (webWallet ? WEB_WALLET_NAME : undefined);

    // The API adds a special code sent with the login to the account, also to an existing one: the special code of
    // a link waits for the customer's confirmation after the login instead (special-code-confirmation.tsx, SEC-082).
    // Every sign-in takes the app's own call, which writes no session itself: the session is written here, and only
    // while the sign-in is still the current one, so the session of a sign-in that ended before the answer came is
    // never written. Without a challenge, an invite key, `withoutSession` and `addTo` that call sends the request of
    // the SDK's own sign-in, with the current session and its repeat after a 409.
    const session = await authenticateWithChallenge(
      address,
      signature,
      key,
      undefined,
      sentWallet,
      sent.refcode,
      authWallet,
      sent.recommendationCode,
      browserLanguage,
      challenge,
      sentInviteKey,
      withoutSession,
      ...((addTo ? [addTo] : []) as [AddToAccount?]),
    );
    if (!mayTake || mayTake()) updateSession(session);
    // The first sign-in with the key has redeemed the invite on the DFX API: the device deletes the key.
    if (sentInviteKey) inviteRedeemed(sentInviteKey);
    // Without the DFX API keeping it: the passkey wallet's own account has signed in with the invitation, and the API
    // has decided on it, so the open wallet no longer signs in for it alone. Any sign-in carries the invitation, and the
    // change of the DFX session it brings ends it (SEC-275, app-handling.context.tsx).
    if (!isPendingInviteOn() && wallet === WalletType.PASSKEY && sent.invite) markInviteDelivered(sent.invite);
    return session;
  }

  const context: WalletInterface = useMemo(
    () => ({
      isInitialized: isInitialized && isSessionInitialized && isParamsInitialized,
      blockchain: activeBlockchain,
      switchBlockchain: setActiveBlockchain,
      login,
      setSession,
      setWallet,
      activeWallet,
      replacesStoredSession: storedSessionReplacedBy,
    }),
    [isInitialized, isSessionInitialized, isParamsInitialized, activeWallet, activeBlockchain, api, appParams],
  );

  return (
    <WalletContext.Provider value={context}>
      <UrlLoginGate>{props.children}</UrlLoginGate>
    </WalletContext.Provider>
  );
}
