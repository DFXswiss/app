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
import { CustodyAssets } from 'src/components/home/wallet/connect-address';
import PasskeyFrameNote from 'src/components/home/passkey-frame-note';
import { getOpenPasskey, subscribeOpenPasskey } from 'src/components/home/wallet/passkey-session';
import { WalletChoice } from 'src/components/home/wallet/passkey-wallet-choice';
import { isWalletPath } from 'src/components/home/wallet/passkey-wallet-routes';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { Service } from '../App';
import { ConnectWrapper } from '../components/home/connect-wrapper';
import { CloseType, useAppHandlingContext } from '../contexts/app-handling.context';
import { useSettingsContext } from '../contexts/settings.context';
import { supportsBlockchain, useWalletContext, WalletType } from '../contexts/wallet.context';
import { useWalletDesign } from '../contexts/wallet-design.context';
import { useAppParams } from '../hooks/app-params.hook';
import { PASSKEY_FLAG } from '../hooks/feature-flag.hook';
import { isWallet, Tile, useFeatureTree, Wallet } from '../hooks/feature-tree.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { useResizeObserver } from '../hooks/resize-observer.hook';
import { loginTarget } from '../util/login-redirect';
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
  CONNECT = 'Connect',
  WALLET = 'Wallet',
}

const SpecialModes: { [m in SpecialMode]: string } = {
  [SpecialMode.LOGIN]: 'login',
  [SpecialMode.LOGIN_MAIL]: 'login',
  [SpecialMode.LOGIN_WALLET]: 'wallets',
  [SpecialMode.CONNECT]: 'wallets',
  // Empty so the page under the passkey form is the home service grid.
  [SpecialMode.WALLET]: '',
};

// The passkey wallet routes (WALLET_ROUTES in passkey-wallet-routes.ts, including /wallet/tx/:txid) run
// the wallet unlock flow; any other /wallet/... path is no special mode.
export function getMode(pathName: string): SpecialMode | undefined {
  switch (pathName) {
    case '/login':
      return SpecialMode.LOGIN;
    case '/login/mail':
      return SpecialMode.LOGIN_MAIL;
    case '/login/wallet':
      return SpecialMode.LOGIN_WALLET;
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

// The passkey login tile of /login: a link to /wallet that keeps the picture it had as a wallet tile.
const PASSKEY_LOGIN_TILE = 'login-with-passkey';

const AuthTileLabelOverrides: Record<string, string> = {
  'login-with-crypto-wallet': 'Crypto wallet',
  'login-with-mail': 'Email',
  'login-with-passkey': 'DFX Wallet',
  'dfx-wallet': 'DFX Bitcoin Wallet',
  'dfx-passkey-wallet': 'DFX Bitcoin Wallet',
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
  const { hasSession, canClose, service, isEmbedded, redirectPath, closeServices, entryMode, endEntryMode } =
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
  const walletDesign = useWalletDesign();

  const [connectTo, setConnectTo] = useState<Wallet>();
  const [loginSuccessful, setLoginSuccessful] = useState(false);
  // Starts on the route's page already in the first render: an empty stack would show the fallback page
  // of the feature tree (the home service grid) for that render.
  const [pages, setPages] = useState(() => startPages(getMode(pathname), appParams.mode));
  const connectToRef = useRef<Wallet | undefined>(undefined);
  // Counts the restarts of the wallet on a wallet page: Cancel and Back start the passkey wallet over
  // instead of leaving it.
  const [walletStart, setWalletStart] = useState(0);

  const currentPageId = pages.current?.page;
  const allowedTiles = pages.current?.allowedTiles;
  const currentPage = getPage(currentPageId, allowedTiles);
  const unfilteredCurrentPage = getPage(currentPageId);

  const selectedBlockchain = (connectTo?.blockchain ?? appParams.blockchain) as Blockchain | undefined;
  const specialMode = getMode(pathname);
  // A page that names its service (a partner page with wallet tiles of its own) continues there after a sign-in.
  const pageTarget = currentPage?.service ? `/${currentPage.service}` : undefined;
  const framedWallet = specialMode === SpecialMode.WALLET && framed;
  // A wallet page of the standalone app: it shows only the passkey wallet, never a way into the main app.
  const walletOnly = specialMode === SpecialMode.WALLET && !framed;
  const waitingForSession = specialMode === SpecialMode.WALLET && !isSessionInitialized;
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
  // closes (a revoked wallet keeps its notice on the login card).
  const openWallet = openPasskey != null && connectTo?.type === WalletType.PASSKEY;
  const usesAuthSurface =
    walletDesign &&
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

  // A page that names its service does not show its wallet tiles to a customer who is signed in and came through
  // its link: this page load brought the mode itself (a mode an earlier visit stored shows the page), and a
  // requested blockchain has to be one of the session, without one the session needs an address. A link that names
  // the asset to receive without its blockchain shows the tiles, because the wallet of the session may not hold
  // that asset. A link that limits the assets or the blockchains (`assets`, `blockchains`) always shows the tiles:
  // the buy screen may have nothing left to offer the wallet of the session, and no way to switch it. It replaces
  // the page, so Back leaves the app instead of returning here, and it goes to the service itself, never to an
  // older return path. It happens at most once per page load (below). A sign-in that is under way continues through
  // start().
  const sessionFitsLink =
    pageTarget != null &&
    entryMode != null &&
    entryMode === appParams.mode &&
    appParams.assets == null &&
    appParams.blockchains == null &&
    (appParams.blockchain
      ? session?.blockchains.includes(appParams.blockchain as Blockchain)
      : session?.address != null && appParams.assetOut == null);
  const skipTarget =
    !specialMode &&
    isInitialized &&
    isLoggedIn &&
    connectTo == null &&
    !loginSuccessful &&
    service !== Service.CONNECT &&
    sessionFitsLink
      ? pageTarget
      : undefined;

  // The page skips at most once per page load: once the customer has left it, by the skip or after a sign-in on it or
  // on a sign-in route such as /login (start), the entry mode ends, so a later visit of the page in this page load
  // (the way back of the service, which replaces it with `/` when the tab holds no page before it, or Back to the `/`
  // a sign-in on /login pushed) shows the wallet tiles instead of sending the customer forward. It ends when the page
  // unmounts, so the tiles do not show on the way to the service.
  const left = useRef(false);

  useEffect(() => {
    if (skipTarget) {
      left.current = true;
      navigate(skipTarget, { replace: true });
    }
  }, [skipTarget]);

  useEffect(
    () => () => {
      if (left.current) endEntryMode();
    },
    [],
  );

  // tile handling
  function handleNext(tile: Tile) {
    if (isWallet(tile)) {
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
    const actualConnectTo = connectTo || connectToRef.current;

    if (actualConnectTo && actualConnectTo.type !== WalletType.ADDRESS) {
      setConnectTo(undefined);
      connectToRef.current = undefined;
    } else if (specialMode === SpecialMode.CONNECT && isLoggedIn) {
      connectTo || !CustodyAssets.includes(appParams.assetOut ?? '')
        ? goBack()
        : setConnectTo({ type: WalletType.ADDRESS });
    } else if (specialMode && pages.size === 1) {
      // Back on the first page of a sign-in route (/login, /login/wallet, /connect) leaves the route for /.
      // Emptying the stack here would show the home service grid (Buy, Sell, Swap) inside the sign-in card,
      // titled by the route, and every page tapped from there as well.
      navigate('/', { replace: true });
    } else if (currentPageId) {
      setPages((p) => p.pop((i) => getPage(i.page, i.allowedTiles)?.tiles.length === 1));
    }
  }

  function start() {
    switch (specialMode) {
      case SpecialMode.LOGIN:
      case SpecialMode.LOGIN_MAIL:
      // @ts-expect-error fall through to default option
      case SpecialMode.LOGIN_WALLET:
        navigate('/');

      default:
        // A sign-in leaves the page or the sign-in route for its target: like the skip, it ends the entry mode (above).
        left.current = true;
        // A screen that asked to be returned to (for example the guard of /sell) wins over the page's service. The
        // service replaces its page, so Back does not return to the wallet tiles of a customer who is signed in.
        const target = loginTarget(redirectPath, pathname);
        if (!target && pageTarget) {
          navigate(pageTarget, { replace: true });
          break;
        }

        const path = target ?? (session?.address ? '/account' : undefined);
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

  const visibleTiles = (currentPage?.tiles ?? [])
    // A tile that links to the open route would only reload it (e.g. Wallet on /wallet).
    .filter((tile) => tile.link !== pathname)
    // In a frame of another site the passkey entries (Wallet, DFX Wallet, passkey login) are hidden.
    .filter((tile) => !framed || tile.feature !== PASSKEY_FLAG)
    // The passkey wallet never returns to an integrator's redirect-uri: with one, no entry into it is offered (Wallet,
    // DFX Wallet of the wallet selection, passkey login).
    .filter((tile) => !canClose || tile.feature !== PASSKEY_FLAG)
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

  const authTitle = translate(
    'screens/home',
    connectTo?.type === WalletType.MAIL ||
      currentPage?.id === 'login' ||
      specialMode === SpecialMode.LOGIN ||
      specialMode === SpecialMode.LOGIN_MAIL
      ? 'Log in to DFX'
      : 'Connect your wallet',
  );
  const authDescription = translate(
    'screens/home',
    currentPage?.id === 'login' && connectTo == null ? 'Choose how to continue' : 'Choose a wallet to continue',
  );

  const connectContent = connectTo ? (
    <Suspense fallback={<StyledLoadingSpinner size={SpinnerSize.LG} />}>
      <ConnectWrapper
        // On a wallet page Cancel remounts the wallet at its start; elsewhere the key stays the same.
        key={walletOnly ? `wallet-${walletStart}` : undefined}
        rootRef={rootRef}
        wallet={connectTo.type}
        blockchain={selectedBlockchain}
        isConnect={specialMode === SpecialMode.CONNECT}
        onLogin={() => setLoginSuccessful(true)}
        onCancel={() => (walletOnly ? restartWallet() : setConnectTo(undefined))}
        // A wallet page keeps the passkey wallet: it never switches to a sign-in of the main app.
        onSwitch={(type) => {
          if (!walletOnly) setConnectTo((current) => ({ ...current, type }));
        }}
      />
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
      {!isInitialized || (isUserLoading && !loginSuccessful) || !currentPage || waitingForSession || skipTarget ? (
        <div className="mt-4">
          <StyledLoadingSpinner size={SpinnerSize.LG} />
        </div>
      ) : (
        <div className="z-1 flex flex-grow flex-col items-center w-full">
          {usesAuthSurface ? (
            <AuthSurface title={authTitle} description={connectTo ? undefined : authDescription} bare={openWallet}>
              {connectContent ?? <AuthChoices tiles={visibleTiles} onSelect={handleNext} />}
            </AuthSurface>
          ) : connectContent ? (
            connectContent
          ) : framedWallet ? (
            <PasskeyFrameNote invite={appParams.invite} />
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
      {!connectTo && image && !usesAuthSurface && (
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
  // A bare surface keeps the same elements, so its content is not remounted, but draws no frame.
  return (
    <section
      className={bare ? 'contents' : 'dfx-wallet-auth'}
      aria-labelledby={bare ? undefined : 'dfx-wallet-auth-title'}
    >
      {!bare && (
        <header className="dfx-wallet-auth-header">
          <h1 id="dfx-wallet-auth-title">{title}</h1>
          {description && <p>{description}</p>}
        </header>
      )}
      <div className={bare ? 'contents' : 'dfx-wallet-auth-content'}>{children}</div>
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
  if ((isWallet(tile) || tile.id === PASSKEY_LOGIN_TILE) && !imageFailed) {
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
