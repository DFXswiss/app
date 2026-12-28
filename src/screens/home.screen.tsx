import { Blockchain, useAuthContext, useSessionContext, useUserContext } from '@dfx.swiss/react';
import { DfxIcon, IconVariant, SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import {
  Fragment,
  PropsWithChildren,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
} from 'react';
import { Trans } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { CustodyAssets } from 'src/components/home/wallet/custody-assets';
import PasskeyFrameNote from 'src/components/home/passkey-frame-note';
import { PasskeyGlyph } from 'src/components/home/wallet/passkey-glyph';
import {
  PasskeyFlowBack,
  PasskeyFlowBackSlot,
  type PasskeyFlowBackAction,
} from 'src/components/home/wallet/passkey-login-frame';
import { getOpenPasskey, subscribeOpenPasskey } from 'src/components/home/wallet/passkey-session';
import { WalletChoice } from 'src/components/home/wallet/passkey-wallet-choice';
import { isWalletNewPath, isWalletPath } from 'src/components/home/wallet/passkey-wallet-routes';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { Service } from '../App';
import { FeatureFlags } from '../config/feature-flags';
import ConnectKeyPair from '../components/home/connect-key-pair';
import { ConnectWrapper } from '../components/home/connect-wrapper';
import { agentLoginAllowed } from '../components/home/agent-environment';
import { CloseType, useAppHandlingContext } from '../contexts/app-handling.context';
import { useSettingsContext } from '../contexts/settings.context';
import { supportsBlockchain, useWalletContext, WalletType } from '../contexts/wallet.context';
import { useWalletDesign } from '../contexts/wallet-design.context';
import { useAppParams } from '../hooks/app-params.hook';
import { PASSKEY_FLAG } from '../hooks/feature-flag.hook';
import { isWallet, Tile, useFeatureTree, Wallet } from '../hooks/feature-tree.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { useResizeObserver } from '../hooks/resize-observer.hook';
import { normalizeRoute } from '../util/deleted-address';
import { HOME_SCREEN_STATE } from '../util/home-screen-state';
import { LOGIN_DEFAULT_TARGET, LOGIN_PASSKEY_PATH, loginTarget } from '../util/login-redirect';
import { isLoginReturnAnchor, loginReturnPath, pendingLoginReturn } from '../util/login-return';
import { Stack } from '../util/stack';

export default function HomeScreen(): JSX.Element {
  const { key, pathname } = useLocation();

  return (
    // Reload home on navigation. The passkey wallet pages share one desk, so its loaded account and the
    // unlocked session view survive moving between /wallet and its subpages.
    <Fragment key={isWalletPath(pathname) ? 'wallet' : key}>
      <HomeScreenContent />
    </Fragment>
  );
}

export enum SpecialMode {
  LOGIN = 'Login',
  LOGIN_MAIL = 'LoginMail',
  LOGIN_WALLET = 'LoginWallet',
  LOGIN_PASSKEY = 'LoginPasskey',
  LOGIN_KEY_PAIR = 'LoginKeyPair',
  CONNECT = 'Connect',
  WALLET = 'Wallet',
}

const SpecialModes: { [m in SpecialMode]: string } = {
  [SpecialMode.LOGIN]: 'login',
  [SpecialMode.LOGIN_MAIL]: 'login',
  [SpecialMode.LOGIN_WALLET]: 'wallets',
  [SpecialMode.LOGIN_PASSKEY]: 'login',
  // The login choices, which the address shows where the key pair login is not allowed.
  [SpecialMode.LOGIN_KEY_PAIR]: 'login',
  [SpecialMode.CONNECT]: 'wallets',
  // Empty so the page under the passkey form is the home service grid.
  [SpecialMode.WALLET]: '',
};

// The passkey wallet routes (WALLET_ROUTES in passkey-wallet-routes.ts, including /wallet/tx/:txid) run
// the wallet unlock flow; any other /wallet/... path is no special mode. Only for a standalone visitor (neither embedded
// nor with an integrator's redirect-uri, which the home screen passes as `standalone`) are the two entries of the
// login's wallet choice, /login and /login/wallet, compared the way the router matches them (any case, trailing
// slashes), so the DFX Bitcoin Wallet tile is hidden there too, and so is /login/key-pair. Otherwise, and always for
// /login/mail and /connect, the routes are compared exactly. /login/passkey is always compared as the router does, also
// in a frame, whose note it shows.
export function getMode(pathName: string, standalone = false): SpecialMode | undefined {
  if (normalizeRoute(pathName) === LOGIN_PASSKEY_PATH) return SpecialMode.LOGIN_PASSKEY;
  switch (standalone ? normalizeRoute(pathName) : pathName) {
    case '/login':
      return SpecialMode.LOGIN;
    case '/login/wallet':
      return SpecialMode.LOGIN_WALLET;
    case '/login/key-pair':
      return SpecialMode.LOGIN_KEY_PAIR;
  }
  switch (pathName) {
    case '/login/mail':
      return SpecialMode.LOGIN_MAIL;
    case '/connect':
      return SpecialMode.CONNECT;
    default:
      return isWalletPath(pathName) ? SpecialMode.WALLET : undefined;
  }
}

type Page = { page: string; allowedTiles: string[] | undefined };

// The page stack a route starts with: the page of its special mode, else the page the app params name.
function startPages(specialMode: SpecialMode | undefined, mode: string | undefined): Stack<Page> {
  const page = specialMode ? SpecialModes[specialMode] : mode;
  return page ? new Stack([{ page, allowedTiles: undefined }]) : new Stack<Page>();
}

// The passkey login tile of /login, a link to /login/passkey (feature-tree.ts). In the sign-in card it shows the passkey
// icon in the same field as the signs of its neighbours; the older layout without the card keeps its picture
// (TileComponent).
const PASSKEY_LOGIN_TILE = 'login-with-passkey';

// The key pair tile of /login, a link to /login/key-pair.
const KEY_PAIR_LOGIN_TILE = 'login-with-agent';

// The DFX Bitcoin Wallet tile of the wallet choice (page `wallets`), a link to /wallet.
const PASSKEY_WALLET_TILE = 'dfx-passkey-wallet';

const AuthTileLabelOverrides: Record<string, string> = {
  'login-with-crypto-wallet': 'Crypto wallet',
  'login-with-mail': 'Email',
  'login-with-passkey': 'Passkey',
  'login-with-agent': 'Key pair (suitable for AI agents)',
  'dfx-wallet': 'DFX Bitcoin Wallet',
  'dfx-passkey-wallet': 'DFX Web Wallet',
  metamask: 'MetaMask or Rabby',
  'hw-wallet': 'Hardware wallet',
  'phantom-sol': 'Phantom',
  'trust-sol': 'Trust Wallet',
  'tronlink-trx': 'TronLink',
  walletconnect: 'WalletConnect',
  cli: 'Command line wallet',
  cake: 'Cake Wallet',
  'monero-wallet': 'Monero Wallet',
  'trust-trx': 'Trust Wallet',
  bitbox: 'BitBox',
  ledger: 'Ledger',
  trezor: 'Trezor',
};

const WalletChoiceLogos: Record<string, readonly string[]> = {
  'login-with-agent': ['/images/wallets/ai-agent.svg'],
  metamask: ['/images/wallets/metamask.svg', '/images/wallets/rabby.svg'],
  'phantom-sol': ['/images/wallets/phantom.svg'],
  'trust-sol': ['/images/wallets/trust-wallet.svg'],
  'trust-trx': ['/images/wallets/trust-wallet.svg'],
  'tronlink-trx': ['/images/wallets/tronlink.png'],
  walletconnect: ['/images/wallets/walletconnect.svg'],
  ledger: ['/images/wallets/ledger.svg'],
  trezor: ['/images/wallets/trezor.svg'],
  bitbox: ['/images/wallets/bitbox.svg'],
  cake: ['/images/wallets/cake.svg'],
  'monero-wallet': ['/images/wallets/monero.png'],
  'dfx-wallet': ['/images/wallets/dfx.svg'],
};

function authTileLabel(tile: Tile): string {
  return (
    AuthTileLabelOverrides[tile.id] ??
    tile.id
      .split('-')
      .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
      .join(' ')
  );
}

function HomeScreenContent(): JSX.Element {
  const { translate } = useSettingsContext();
  const openPasskey = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const { isLoggedIn, isInitialized: isSessionInitialized } = useSessionContext();
  const { session } = useAuthContext();
  const { user, isUserLoading, hasAddress } = useUserContext();
  const { hasSession, canClose, service, isEmbedded, redirectPath, setRedirectPath, closeServices } =
    useAppHandlingContext();
  const { isInitialized, activeWallet } = useWalletContext();
  const { navigate, goBack } = useNavigation();
  const { pathname } = useLocation();
  const { getPage, getWallet, setOptions } = useFeatureTree();
  const appParams = useAppParams();
  const { rootRef } = useLayoutContext();
  // Embedded in another site (a frame or the widget) the passkey wallet never opens: no form, no desk, no
  // entry tiles.
  const framed = isEmbedded;
  // getMode compares the login's URLs the way the router matches them only for a standalone visitor.
  const standalone = !isEmbedded && !canClose;
  const walletDesign = useWalletDesign();

  const [chosenWallet, setConnectTo] = useState<Wallet>();
  const [loginSuccessful, setLoginSuccessful] = useState(false);
  // Starts on the route's page already in the first render: an empty stack would show the fallback page
  // of the feature tree (the home service grid) for that render.
  const [pages, setPages] = useState(() => startPages(getMode(pathname, standalone), appParams.mode));
  const connectToRef = useRef<Wallet | undefined>(undefined);
  // Counts the restarts of the wallet on a wallet page: Cancel and Back start the passkey wallet over
  // instead of leaving it.
  const [walletStart, setWalletStart] = useState(0);
  // Counts the arrivals on /wallet/new (switch walletNewEntry): each one starts the wallet screen fresh on its welcome
  // step, while leaving it for /wallet (the existing-customer login, or the wallet just created) keeps the screen, so a
  // wallet that opened there stays open and nothing of it is dropped.
  const newEntryRef = useRef({ arrivals: 0, on: false });
  const onNewEntry = FeatureFlags.walletNewEntry && isWalletNewPath(pathname);
  if (onNewEntry && !newEntryRef.current.on) newEntryRef.current.arrivals += 1;
  newEntryRef.current.on = onNewEntry;

  const currentPageId = pages.current?.page;
  const allowedTiles = pages.current?.allowedTiles;
  const currentPage = getPage(currentPageId, allowedTiles);
  const unfilteredCurrentPage = getPage(currentPageId);

  const specialMode = getMode(pathname, standalone);
  // /login/passkey of a standalone visitor shows the passkey sign-in and nothing else, from its first render on. With an
  // integrator's redirect-uri, where no passkey is offered, the page shows the other ways to sign in, like /login.
  const passkeyLogin = specialMode === SpecialMode.LOGIN_PASSKEY && standalone;
  const connectTo: Wallet | undefined = passkeyLogin ? { type: WalletType.PASSKEY } : chosenWallet;
  const selectedBlockchain = (connectTo?.blockchain ?? appParams.blockchain) as Blockchain | undefined;
  const framedWallet = (specialMode === SpecialMode.WALLET || specialMode === SpecialMode.LOGIN_PASSKEY) && framed;
  // A wallet page of the standalone app: it shows only the passkey wallet, never a way into the main app.
  const walletOnly = specialMode === SpecialMode.WALLET && !framed;
  // The key pair login, its tile and its page: DEV only (a Staging or Production build never shows it, whatever its
  // switch says), and only for a standalone visitor.
  const allowKeyPairLogin = FeatureFlags.agentWalletLogin && agentLoginAllowed() && standalone;
  const onKeyPairLogin = allowKeyPairLogin && specialMode === SpecialMode.LOGIN_KEY_PAIR;
  const waitingForSession = (specialMode === SpecialMode.WALLET || passkeyLogin) && !isSessionInitialized;
  const isWalletChoice = (tile: Tile) => isWallet(tile) || tile.walletType != null;
  const isWalletChoicePage =
    unfilteredCurrentPage != null &&
    unfilteredCurrentPage.tiles.some(isWalletChoice) &&
    unfilteredCurrentPage.tiles.every(
      (tile) =>
        tile.disabled ||
        isWalletChoice(tile) ||
        (tile.next != null &&
          getPage(tile.next.page)?.tiles.every((nextTile) => nextTile.disabled || isWalletChoice(nextTile)) === true),
    );
  // An open passkey wallet is the wallet itself, not a sign-in step: it keeps its own frame. The
  // surface only drops its frame then, so the connect screen stays mounted when the wallet opens or
  // closes (a revoked wallet keeps its notice on the login card). /login/passkey shows no wallet and keeps its frame.
  const openWallet = openPasskey != null && connectTo?.type === WalletType.PASSKEY && !passkeyLogin;
  const usesAuthSurface =
    walletDesign &&
    !framedWallet &&
    ((specialMode != null && specialMode !== SpecialMode.WALLET) ||
      connectTo != null ||
      unfilteredCurrentPage?.id === 'login' ||
      isWalletChoicePage);

  useEffect(() => {
    const isConnectAddress = connectTo?.type === WalletType.ADDRESS;

    if (
      specialMode === SpecialMode.CONNECT &&
      isLoggedIn &&
      !session?.address &&
      !isConnectAddress &&
      (hasAddress || CustodyAssets.includes(appParams.assetOut ?? ''))
    ) {
      setConnectTo({ type: WalletType.ADDRESS });
    } else if (!isLoggedIn && isConnectAddress) {
      setConnectTo(undefined);
    } else if (specialMode === SpecialMode.LOGIN_MAIL) {
      setConnectTo({ type: WalletType.MAIL });
    } else if (walletOnly && isSessionInitialized) {
      // A wallet page shows the passkey wallet and nothing else: with or without a DFX session, the wallet
      // stays the screen (the wallet is a product of its own and never falls back to the main app's grid).
      setConnectTo({ type: WalletType.PASSKEY });
    }
  }, [specialMode, isLoggedIn, session, hasAddress, isSessionInitialized]);

  useEffect(() => {
    if (isInitialized && isLoggedIn && user && loginSuccessful) {
      if (service === Service.CONNECT) {
        close();
      } else {
        start();
      }
    }
  }, [isInitialized, isLoggedIn, user, activeWallet, loginSuccessful, hasSession]);

  useEffect(() => {
    setPages(startPages(specialMode, appParams.mode));
  }, [appParams.mode, appParams.wallets, specialMode]);

  useEffect(() => {
    if (
      currentPage?.id.includes('wallets') &&
      appParams.blockchain &&
      session?.blockchains.includes(appParams.blockchain as Blockchain) &&
      !specialMode
    )
      start();
  }, [currentPage, session, appParams, specialMode]);

  // tile handling
  function handleNext(tile: Tile) {
    if (tile.link && tile.walletType === WalletType.PASSKEY && passkeyLoginReturn()) {
      // A page of LOGIN_RETURN_PATHS asked for this sign-in: every passkey tile, also the DFX Bitcoin Wallet of a wallet
      // selection, signs in to DFX for it instead of opening the wallet.
      navigate(LOGIN_PASSKEY_PATH);
    } else if (isWallet(tile)) {
      const wallet = getWallet(tile, appParams);
      connectToRef.current = wallet;
      setConnectTo(wallet);
    } else if (tile.link) {
      navigate(tile.link);
    } else if (tile.next) {
      if (tile.next.options) setOptions(tile.next.options);
      const page = { page: tile.next.page, allowedTiles: tile.next.tiles };
      setPages((p) => p.push(page));

      const tiles = getPage(page.page, page.allowedTiles)?.tiles;
      if (tiles?.length === 1 && tiles[0].next) handleNext(tiles[0]);
    }
  }

  function restartWallet() {
    setWalletStart((count) => count + 1);
  }

  function handleBack() {
    if (walletOnly) return restartWallet();
    // The way back of the passkey sign-in, from each of its views, is the choice of the login.
    if (passkeyLogin) return navigate('/login', { replace: true });
    // The key pair login is a page of its own below the login choices.
    if (onKeyPairLogin) return navigate('/login', { replace: true });
    const actualConnectTo = connectTo || connectToRef.current;

    if (actualConnectTo && actualConnectTo.type !== WalletType.ADDRESS) {
      setConnectTo(undefined);
      connectToRef.current = undefined;
    } else if (specialMode === SpecialMode.CONNECT && isLoggedIn) {
      connectTo || !CustodyAssets.includes(appParams.assetOut ?? '')
        ? goBack()
        : setConnectTo({ type: WalletType.ADDRESS });
    } else if (specialMode && pages.size === 1) {
      // Framed or with a redirect-uri too, the way back of /login/passkey is the choice of the login.
      if (specialMode === SpecialMode.LOGIN_PASSKEY) return navigate('/login', { replace: true });
      // Leaving the sign-in cancels the return to the page that asked for it (LOGIN_RETURN_PATHS).
      if (loginReturnPath(redirectPath)) setRedirectPath(undefined);
      // The state keeps the home screen at / while a bare / otherwise redirects to the login.
      navigate('/', { replace: true, state: HOME_SCREEN_STATE });
    } else if (currentPageId) {
      setPages((p) => p.pop((i) => getPage(i.page, i.allowedTiles)?.tiles.length === 1));
    }
  }

  // The page of LOGIN_RETURN_PATHS the passkey sign-in returns to: the waiting target of this screen, while this tab
  // still keeps it fresh (pendingLoginReturn: at most 30 minutes, not consumed or replaced).
  function passkeyLoginReturn(): string | undefined {
    const target = loginReturnPath(redirectPath);
    return target !== undefined && target === pendingLoginReturn() ? target : undefined;
  }

  // Where /login/passkey leads after its sign-in: the page that asked for one, else the page of every other login
  // (loginTarget). An expired target of LOGIN_RETURN_PATHS counts as none, as in start(); the page reads it after its
  // sign-in, so also one that expired meanwhile.
  function passkeyLoginTarget(): string {
    const waiting = loginReturnPath(redirectPath) === undefined ? redirectPath : undefined;
    return (passkeyLoginReturn() ?? waiting) || LOGIN_DEFAULT_TARGET;
  }

  // What /login/passkey reads once, right before it goes on (PasskeyLoginAccount): the target of passkeyLoginTarget. A
  // section of LOGIN_RETURN_ANCHORS is consumed at that read, as in start(), so no later reader of the target (a mail
  // change, goBack) opens the section again. A wallet file may not touch the target itself (passkey-wallet-api-only).
  function passkeyLoginGoesOn(): string {
    const target = passkeyLoginTarget();
    if (isLoginReturnAnchor(target)) setRedirectPath(undefined);
    return target;
  }

  function start() {
    // The page of LOGIN_RETURN_PATHS that sent the visitor to sign in opens directly, in place of the sign-in in the
    // history and without the start page in between, while the target is fresh (passkeyLoginReturn: at most 30
    // minutes); its target is consumed here. A stale target is dropped, and the sign-in continues as a plain one.
    // Freshness is read before the target is cleared: clearing it also removes the stored target.
    const waiting = loginReturnPath(redirectPath);
    const fresh = passkeyLoginReturn();
    const target = waiting === undefined ? redirectPath : undefined;
    if (waiting !== undefined) {
      setRedirectPath(undefined);
      if (waiting === fresh) {
        navigate(waiting, { replace: true });
        return;
      }
    }
    // A section of LOGIN_RETURN_ANCHORS is opened once: its target is consumed, so no later reader of the target (a mail
    // change, goBack) opens the section and scrolls to it again.
    if (isLoginReturnAnchor(target)) setRedirectPath(undefined);

    switch (specialMode) {
      case SpecialMode.LOGIN:
      case SpecialMode.LOGIN_MAIL:
      case SpecialMode.LOGIN_PASSKEY:
      case SpecialMode.LOGIN_KEY_PAIR:
      // @ts-expect-error fall through to default option
      case SpecialMode.LOGIN_WALLET:
        navigate('/');

      default:
        const path = loginTarget(target, pathname) ?? (session?.address ? '/account' : undefined);
        path && navigate(path);
        break;
    }
  }

  function close() {
    setConnectTo(undefined);
    closeServices({ type: CloseType.CANCEL, isComplete: true }, true);
  }

  const title = translate('screens/home', currentPage?.header ?? (currentPage?.dfxStyle ? 'DFX' : ' '));
  const image =
    currentPage?.bottomImage ?? (currentPage?.dfxStyle ? 'https://dfx.swiss/images/app/berge.jpg' : undefined);

  const hasBackButton =
    (canClose && !isEmbedded) || connectTo != null || (currentPageId != null && currentPageId !== appParams.mode);

  // The wallet choice of the login: the page `wallets` on /login (stacked by Crypto wallet) or on /login/wallet, and on
  // /login/key-pair, which shows the login choices where the key pair login is not allowed.
  const loginWalletChoice =
    currentPageId === 'wallets' &&
    (specialMode === SpecialMode.LOGIN ||
      specialMode === SpecialMode.LOGIN_WALLET ||
      specialMode === SpecialMode.LOGIN_KEY_PAIR);

  // The key pair tile is not offered where the integrator names a blockchain or its wallets: a key pair is neither.
  const offersKeyPairLogin =
    allowKeyPairLogin &&
    (specialMode === SpecialMode.LOGIN || !specialMode) &&
    !appParams.blockchain &&
    !appParams.wallets;
  const visibleTiles = (currentPage?.tiles ?? [])
    .filter((tile) => tile.id !== KEY_PAIR_LOGIN_TILE || offersKeyPairLogin)
    // A tile that links to the open route would only reload it (e.g. Wallet on /wallet).
    .filter((tile) => tile.link !== pathname)
    // In a frame of another site the passkey entries (Wallet, DFX Wallet, passkey login) are hidden.
    .filter((tile) => !framed || tile.feature !== PASSKEY_FLAG)
    // The passkey wallet never returns to an integrator's redirect-uri: with one, no entry into it is offered (Wallet,
    // DFX Wallet of the wallet selection, passkey login).
    .filter((tile) => !canClose || tile.feature !== PASSKEY_FLAG)
    // The wallet choice of the login (/login -> Crypto wallet, /login/wallet) offers no DFX Bitcoin Wallet; the passkey
    // keeps its own tile on /login. Every other wallet choice whose tile list holds it keeps it.
    .filter((tile) => !(loginWalletChoice && tile.id === PASSKEY_WALLET_TILE))
    .filter(
      (tile) =>
        !isWallet(tile) ||
        !(
          (appParams.mode &&
            appParams.blockchain &&
            !supportsBlockchain(getWallet(tile, appParams).type, appParams.blockchain as Blockchain)) ||
          (appParams.wallets && !appParams.wallets.split(',').includes(getWallet(tile, appParams).type))
        ),
    )
    // A link tile that stands for a wallet obeys the integrator's wallets allowlist too.
    .filter((tile) => !tile.walletType || !appParams.wallets || appParams.wallets.split(',').includes(tile.walletType))
    // ...and the selected blockchain: a wallet that does not serve it is not offered.
    .filter(
      (tile) =>
        !tile.blockchains || !appParams.blockchain || tile.blockchains.includes(appParams.blockchain as Blockchain),
    );

  const isLoginTitle =
    connectTo?.type === WalletType.MAIL ||
    currentPage?.id === 'login' ||
    specialMode === SpecialMode.LOGIN ||
    specialMode === SpecialMode.LOGIN_MAIL ||
    specialMode === SpecialMode.LOGIN_PASSKEY ||
    specialMode === SpecialMode.LOGIN_KEY_PAIR;
  // The page of the key pair login carries the name of its tile.
  const authTitle = translate(
    'screens/home',
    onKeyPairLogin
      ? AuthTileLabelOverrides[KEY_PAIR_LOGIN_TILE]
      : isLoginTitle
        ? 'Log in to DFX'
        : 'Connect your wallet',
  );
  const authDescription = translate(
    'screens/home',
    currentPage?.id === 'login' && connectTo == null ? 'Choose how to continue' : 'Choose a wallet to continue',
  );

  // walletLoginResilience: the browser wallet screen counts its attempt as a success only once the session applies, and
  // shows "Loading your account …" while the user loads after its sign-in. The spinner of the user load must not
  // unmount it then: its clean-up would count the attempt as cancelled, and the screen mounted again would start the
  // login over and count a second attempt (#2225, login metrics).
  const keepsWalletLogin = FeatureFlags.walletLoginResilience && connectTo?.type === WalletType.META_MASK;

  const connectContent =
    connectTo || onKeyPairLogin ? (
      <Suspense fallback={<StyledLoadingSpinner size={SpinnerSize.LG} />}>
        {connectTo ? (
          <ConnectWrapper
            // On a wallet page and on /login/passkey Cancel remounts the sign-in at its start; elsewhere the key stays the
            // same.
            key={walletOnly || passkeyLogin ? `wallet-${walletStart}-${newEntryRef.current.arrivals}` : undefined}
            rootRef={rootRef}
            wallet={connectTo.type}
            blockchain={selectedBlockchain}
            isConnect={specialMode === SpecialMode.CONNECT}
            loginReturn={passkeyLogin ? passkeyLoginGoesOn : undefined}
            onLogin={() => setLoginSuccessful(true)}
            onCancel={() => (walletOnly || passkeyLogin ? restartWallet() : setConnectTo(undefined))}
            // A wallet page keeps the passkey wallet: it never switches to a sign-in of the main app.
            onSwitch={(type) => {
              if (!walletOnly) setConnectTo((current) => ({ ...current, type }));
            }}
          />
        ) : (
          <ConnectKeyPair onLogin={() => setLoginSuccessful(true)} />
        )}
      </Suspense>
    ) : undefined;

  useLayoutOptions({
    noHeader: openWallet,
    title: isEmbedded ? title : undefined,
    // Every route of this screen but the start page has its way back (CONTRIBUTING.md, "Navigation: the way back").
    backButton: hasBackButton || pathname !== '/',
    onBack: connectTo || (specialMode === SpecialMode.CONNECT && isLoggedIn) || currentPageId ? handleBack : undefined,
  });

  return (
    <>
      {!isInitialized ||
      (isUserLoading && !loginSuccessful && !keepsWalletLogin) ||
      !currentPage ||
      waitingForSession ? (
        <div className="mt-4">
          <StyledLoadingSpinner size={SpinnerSize.LG} />
        </div>
      ) : (
        <div className="z-1 flex flex-grow flex-col items-center w-full">
          {usesAuthSurface ? (
            <AuthSurface title={authTitle} description={connectContent ? undefined : authDescription} bare={openWallet}>
              {connectContent ?? <AuthChoices tiles={visibleTiles} onSelect={handleNext} />}
            </AuthSurface>
          ) : connectContent ? (
            connectContent
          ) : framedWallet ? (
            <PasskeyFrameNote invite={appParams.invite} login={specialMode === SpecialMode.LOGIN_PASSKEY} />
          ) : (
            <>
              <div className="flex self-start mb-6">
                {currentPage.description ? (
                  <div className="text-xl text-dfxBlue-800 font-extrabold text-left">
                    {translate('screens/home', currentPage.description)}
                  </div>
                ) : (
                  currentPage.dfxStyle && (
                    <>
                      <div className="bg-dfxRed-100 w-[11px] mr-[12px]"></div>
                      <div className="text-xl text-dfxBlue-800 font-extrabold text-left">
                        <Trans i18nKey={'screens/home.title'}>
                          Access <span className="text-dfxRed-100 uppercase">DFX</span>
                          <br />
                          with this easy <span className="text-dfxRed-100 uppercase">toolbox</span>
                        </Trans>
                      </div>
                    </>
                  )
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5 w-full mb-3">
                {visibleTiles.map((t) => (
                  <TileComponent key={t.id} tile={t} onClick={handleNext} />
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {!connectContent && image && !usesAuthSurface && (
        <div className="absolute bottom-0 w-full">
          <img src={image} className="w-full" />
        </div>
      )}
    </>
  );
}

function AuthSurface({
  children,
  title,
  description,
  bare,
}: PropsWithChildren<{ title: string; description?: string; bare: boolean }>): JSX.Element {
  // The way back of the sign-in step shown in this card (PasskeyFlowFrame hands it over): the first element of the
  // card's header, at its very top left, with the title beside it on the right (CONTRIBUTING.md, "Navigation: the way
  // back"). A bare surface draws no header, so it offers no slot and the step keeps its own control.
  const [back, setBack] = useState<PasskeyFlowBackAction>();
  const shownBack = bare ? undefined : back;

  // A bare surface keeps the same elements, so its content is not remounted, but draws no frame.
  return (
    <section
      className={bare ? 'contents' : 'dfx-wallet-auth'}
      aria-labelledby={bare ? undefined : 'dfx-wallet-auth-title'}
    >
      {!bare && (
        <header className="dfx-wallet-auth-header" data-back={shownBack ? 'true' : undefined}>
          {shownBack && <PasskeyFlowBack back={shownBack} className="dfx-wallet-auth-back" />}
          <div className="dfx-wallet-auth-heading">
            <h1 id="dfx-wallet-auth-title">{title}</h1>
            {description && <p>{description}</p>}
          </div>
        </header>
      )}
      <div className={bare ? 'contents' : 'dfx-wallet-auth-content'}>
        <PasskeyFlowBackSlot.Provider value={bare ? undefined : setBack}>{children}</PasskeyFlowBackSlot.Provider>
      </div>
    </section>
  );
}

function AuthChoices({ tiles, onSelect }: { tiles: Tile[]; onSelect: (tile: Tile) => void }): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <div className="dfx-wallet-auth-choices">
      {tiles.map((tile) => (
        <WalletChoice
          key={tile.id}
          data-dfx-tile={tile.id}
          disabled={tile.disabled}
          onClick={() => onSelect(tile)}
          icon={<AuthChoiceIcon key={tile.img} tile={tile} />}
          label={translate('screens/home', authTileLabel(tile))}
          note={tile.disabled ? translate('screens/home', 'Coming Soon') : undefined}
        />
      ))}
    </div>
  );
}

function AuthChoiceIcon({ tile }: { tile: Tile }): JSX.Element {
  const [imageFailed, setImageFailed] = useState(false);
  const logos = WalletChoiceLogos[tile.id];

  if (tile.id === 'login-with-mail') return <span className="dfx-wallet-auth-choice-fallback">@</span>;
  if (tile.id === PASSKEY_LOGIN_TILE) return <PasskeyGlyph className="dfx-wallet-auth-choice-glyph" strokeWidth={2} />;
  if (tile.id === 'cli') return <span className="dfx-wallet-auth-choice-terminal">&gt;_</span>;
  if (logos != null && !imageFailed) {
    if (logos.length > 1) {
      return (
        <span className="dfx-wallet-auth-choice-combined-logo">
          {logos.map((logo, index) => (
            <img
              key={logo}
              className={`dfx-wallet-auth-choice-logo ${index === 0 ? 'is-primary' : 'is-secondary'}`}
              src={logo}
              alt=""
              onError={() => setImageFailed(true)}
            />
          ))}
        </span>
      );
    }
    return <img className="dfx-wallet-auth-choice-logo" src={logos[0]} alt="" onError={() => setImageFailed(true)} />;
  }
  if (isWallet(tile) && !imageFailed) {
    return <img src={tile.img} alt="" onError={() => setImageFailed(true)} />;
  }
  return (
    <span className="dfx-wallet-auth-choice-fallback-icon">
      <DfxIcon icon={IconVariant.WALLET} />
    </span>
  );
}

function TileComponent({ tile, onClick }: { tile: Tile; onClick: (t: Tile) => void }): JSX.Element {
  const { translate } = useSettingsContext();
  const tileRef = useResizeObserver<HTMLDivElement>((el) => setSize(el.offsetHeight));

  const [size, setSize] = useState<number>();

  return (
    <div
      ref={tileRef}
      className="dfx-wallet-tile relative aspect-square overflow-hidden"
      style={{ borderRadius: '4%', boxShadow: '0px 0px 5px 3px rgba(0, 0, 0, 0.25)' }}
    >
      <img
        src={tile.img}
        alt={tile.title && translate('screens/home', tile.title)}
        data-dfx-tile={tile.id}
        className={tile.disabled ? 'opacity-60' : 'cursor-pointer'}
        onClick={() => onClick(tile)}
      />
      {tile.disabled && (
        <div
          className="absolute right-2 bottom-3 text-dfxBlue-800 font-extrabold rotate-180 uppercase"
          style={{ writingMode: 'vertical-rl', fontSize: `${(size ?? 0) / 20}px` }}
        >
          {translate('screens/home', 'Coming Soon')}
        </div>
      )}
    </div>
  );
}
