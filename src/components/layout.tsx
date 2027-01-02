import { PropsWithChildren, type JSX, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAppHandlingContext } from 'src/contexts/app-handling.context';
import { useLayoutConfigContext } from 'src/contexts/layout-config.context';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { WalletDesignProvider } from 'src/contexts/wallet-design.context';
import { Routes } from '../App';
import { FeatureFlags } from '../config/feature-flags';
import { FeatureTree } from '../config/feature-tree';
import { useGlassMotion } from './home/wallet/passkey-glass-motion';
import { GlassChoiceContext, useGlassChoice } from './home/wallet/passkey-glass/choice';
import { GlassDesignContext } from './home/wallet/passkey-glass/context';
import PasskeyGlassFilter from './home/wallet/passkey-glass/filter';
import { isWalletArea } from './home/wallet/passkey-wallet-routes';
import { useAppParams } from '../hooks/app-params.hook';
import { useTrackAppHistory } from '../hooks/back-navigation.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { useTradeNavigation } from '../hooks/trade-navigation.hook';
import { normalizeRoute } from '../util/deleted-address';
import { isNode } from '../util/utils';
import { isWebComponent } from '../util/web-component-mode';
import { InfoBannerComponent } from './info-banner';
import { Navigation } from './navigation';
import { ServiceNoticeBanner } from './service-notice-banner';
import { SpecialCodeConfirmation } from './special-code-confirmation';
import '../wallet-design.css';
import '../wallet-glass.css';

export function Layout({ children }: PropsWithChildren): JSX.Element {
  const {
    config: {
      title,
      hasPageHeading,
      backButton,
      onBack,
      textStart,
      noPadding,
      noMaxWidth,
      smallMenu,
      noHeader,
      noWalletDesign,
    },
  } = useLayoutConfigContext();

  const navRef = useRef<HTMLDivElement>(null);
  const scanOrigin = useRef(new Set<string>());
  const { modalRootRef, scrollRef, rootRef } = useLayoutContext();
  // the way back of every page knows from the first page of the tab on which pages of the app lie before it
  useTrackAppHistory();

  const [isNavigationOpen, setIsNavigationOpen] = useState(false);
  const { pathname, search } = useLocation();
  const isRealunitWorkspace = /^\/realunit(?:\/|$)/i.test(pathname);
  const { clearParams } = useNavigation();
  const { borderless, headless, mode, wallet } = useAppParams();
  const { isEmbedded, canClose } = useAppHandlingContext();
  const webComponent = isWebComponent();
  const currentPath = normalizeRoute(pathname);
  const modeUsesDfxStyle = mode == null || FeatureTree.find((page) => page.id === mode)?.dfxStyle === true;
  // /partner-dashboard is not matched by its path: without the API's signal it must look exactly like an unknown path,
  // so the WalletPartner dashboard leaves out the wallet design itself (noWalletDesign) only while it shows
  const isVipPartnerPageOrRealunitWallet = /^\/partner(?:\/|$)/i.test(pathname) || wallet === 'RealUnit';
  const isMerchantPaymentLink = /^\/pl(?:\/|$)/i.test(pathname) && Boolean(new URLSearchParams(search).get('merchant'));
  const usesWalletDesign =
    !isEmbedded &&
    !canClose &&
    !webComponent &&
    !isRealunitWorkspace &&
    !isVipPartnerPageOrRealunitWallet &&
    !noWalletDesign &&
    !isMerchantPaymentLink &&
    modeUsesDfxStyle &&
    !borderless &&
    headless !== 'true';
  const usesGlassDesign = usesWalletDesign && isWalletArea(pathname) && FeatureFlags.walletGlassDesign;
  const glass = useGlassChoice(usesGlassDesign);
  const opaque = usesGlassDesign && !glass?.effect;
  useGlassMotion(!glass ? null : glass.effect ? 'lens' : 'slide');
  const isTradeStart = currentPath === '/buy' || currentPath === '/sell' || currentPath === '/swap';

  useLayoutEffect(() => {
    if (!usesGlassDesign) return;
    const body = document.body;
    body.classList.add('dfx-wallet-glass');
    body.classList.toggle('dfx-wallet-opaque', opaque);
    return () => {
      body.classList.remove('dfx-wallet-glass', 'dfx-wallet-opaque');
    };
  }, [usesGlassDesign, opaque]);

  useLayoutEffect(() => {
    if (!usesGlassDesign) return;
    return () => {
      scanOrigin.current.clear();
    };
  }, [usesGlassDesign]);

  useEffect(() => {
    if (noHeader) setIsNavigationOpen(false);
  }, [noHeader]);

  // Only navigate when there is a code to drop. This effect runs after the effects of the screen
  // mounted in the same commit (e.g. when the whole tree mounts at once after the deleted-address
  // gate releases it), and clearParams replaces the URL with this render's pathname — an
  // unconditional call would undo a redirect that screen just made.
  useEffect(() => {
    const kycRoutes = Routes[0].children?.filter((r) => r.isKycScreen) || [];
    const hasCode = new URLSearchParams(search).has('code');
    if (hasCode && !kycRoutes.some((r) => pathname === `/${r.path}`)) clearParams(['code']);
  }, [pathname]);

  function onClick(e: React.MouseEvent<HTMLDivElement, MouseEvent>) {
    if (isNavigationOpen && isNode(e.target) && navRef.current && !navRef.current.contains(e.target)) {
      setIsNavigationOpen(false);
    }
  }

  return (
    <div
      id="app-root"
      data-standalone-layout={!webComponent && !borderless ? '' : undefined}
      className={`h-full flex flex-col ${webComponent ? 'relative' : ''} ${usesWalletDesign ? 'dfx-wallet-shell' : ''}${
        usesGlassDesign ? ' dfx-wallet-glass' : ''
      }${opaque ? ' dfx-wallet-opaque' : ''}`}
      data-dfx-wallet={usesWalletDesign ? 'standalone' : undefined}
      // the wallet has a design of its own and stays light in dark mode (src/styles/dark-mode.css)
      data-dfx-theme={isWalletArea(pathname) ? 'light' : undefined}
      ref={rootRef}
      onClick={onClick}
    >
      {/* The wallet is a product of its own: its pages show no header, logo link or menu of the main app. */}
      {!noHeader && !isWalletArea(pathname) && (
        <Navigation
          ref={navRef}
          title={title}
          backButton={backButton}
          onBack={onBack}
          isOpen={isNavigationOpen}
          setIsOpen={setIsNavigationOpen}
          small={smallMenu}
          walletDesign={usesWalletDesign}
        />
      )}

      {/* Widget-scoped stand-in for the navigation's page-wide backdrop */}
      {webComponent && isNavigationOpen && (
        <div className="absolute inset-0 z-40" onClick={() => setIsNavigationOpen(false)} />
      )}

      <div
        className="dfx-wallet-scroll relative flex flex-col flex-grow overflow-auto"
        ref={(el) => {
          if (el) {
            modalRootRef.current = el;
            scrollRef.current = el;
          }
        }}
      >
        <div className="flex flex-grow justify-center">
          <div
            className={`dfx-wallet-content dfx-layout-content relative w-full ${
              !noMaxWidth && !isRealunitWorkspace && 'max-w-screen-md'
            } flex flex-grow flex-col items-center ${
              textStart || isRealunitWorkspace ? 'text-start' : 'text-center'
            } ${!(noPadding || borderless) && 'p-5'} gap-2`}
            data-dfx-width={noMaxWidth ? 'wide' : 'default'}
            data-dfx-padding={noPadding || borderless ? 'none' : 'default'}
          >
            <ServiceNoticeBanner />
            <SpecialCodeConfirmation />
            {usesWalletDesign && title && !hasPageHeading && <h1 className="dfx-wallet-page-heading">{title}</h1>}
            {usesWalletDesign && isTradeStart && !hasPageHeading && (
              <TradeNavigation currentPath={currentPath} title={title} />
            )}
            {pathname.startsWith('/support') && <InfoBannerComponent />}
            <WalletDesignProvider enabled={usesWalletDesign}>
              <GlassDesignContext.Provider value={usesGlassDesign ? scanOrigin : null}>
                <GlassChoiceContext.Provider value={glass}>{children}</GlassChoiceContext.Provider>
              </GlassDesignContext.Provider>
            </WalletDesignProvider>
          </div>
        </div>
      </div>
      {glass?.effect && <PasskeyGlassFilter />}
    </div>
  );
}

function TradeNavigation({ currentPath, title }: { currentPath: string; title?: string }): JSX.Element | null {
  const { href, onClick } = useTradeNavigation();
  const { translate } = useSettingsContext();
  const links = [
    { path: '/buy', label: translate('navigation/links', 'Buy') },
    { path: '/sell', label: translate('navigation/links', 'Sell') },
    { path: '/swap', label: translate('navigation/links', 'Swap') },
  ];
  const activeLink = links.find(({ path }) => path === currentPath);

  if (!activeLink || activeLink.label !== title) return null;

  return (
    <nav className="dfx-wallet-trade-navigation" aria-label={links.map(({ label }) => label).join(', ')}>
      {links.map(({ path, label }) => (
        <a
          key={path}
          href={href(path)}
          aria-current={currentPath === path ? 'page' : undefined}
          onClick={(event) => onClick(event, path)}
        >
          {label}
        </a>
      ))}
    </nav>
  );
}
