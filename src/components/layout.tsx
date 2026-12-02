import { PropsWithChildren, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { type AppParams, useAppHandlingContext } from 'src/contexts/app-handling.context';
import { useLayoutConfigContext } from 'src/contexts/layout-config.context';
import { useLayoutContext } from 'src/contexts/layout.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { WalletDesignProvider } from 'src/contexts/wallet-design.context';
import { Routes } from '../App';
import { FeatureTree } from '../config/feature-tree';
import { useAppParams } from '../hooks/app-params.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { isNode } from '../util/utils';
import { isWebComponent } from '../util/web-component-mode';
import { InfoBannerComponent } from './info-banner';
import { Navigation } from './navigation';
import { ServiceNoticeBanner } from './service-notice-banner';
import '../wallet-design.css';

export function Layout({ children }: PropsWithChildren): JSX.Element {
  const {
    config: { title, hasPageHeading, backButton, onBack, textStart, noPadding, noMaxWidth, smallMenu, noHeader },
  } = useLayoutConfigContext();

  const navRef = useRef<HTMLDivElement>(null);
  const { modalRootRef, scrollRef, rootRef } = useLayoutContext();

  const [isNavigationOpen, setIsNavigationOpen] = useState(false);
  const { pathname, search } = useLocation();
  const isRealunitWorkspace = /^\/realunit(?:\/|$)/i.test(pathname);
  const { clearParams } = useNavigation();
  const { borderless, headless, mode, wallet } = useAppParams();
  const { isEmbedded } = useAppHandlingContext();
  const webComponent = isWebComponent();
  const modeUsesDfxStyle = mode == null || FeatureTree.find((page) => page.id === mode)?.dfxStyle === true;
  const isPartnerWorkspace = /^\/partner(?:\/|$)/i.test(pathname) || wallet === 'RealUnit';
  const usesWalletDesign =
    !isEmbedded &&
    !webComponent &&
    !isRealunitWorkspace &&
    !isPartnerWorkspace &&
    modeUsesDfxStyle &&
    !borderless &&
    headless !== 'true';
  const isTradeStart = pathname === '/buy' || pathname === '/sell' || pathname === '/swap';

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
      className={`h-full flex flex-col ${webComponent ? 'relative' : ''} ${usesWalletDesign ? 'dfx-wallet-shell' : ''}`}
      data-dfx-wallet={usesWalletDesign ? 'standalone' : undefined}
      ref={rootRef}
      onClick={onClick}
    >
      {!noHeader && (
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
            className={`dfx-wallet-content relative w-full ${
              !noMaxWidth && !isRealunitWorkspace && 'max-w-screen-md'
            } flex flex-grow flex-col items-center ${
              textStart || isRealunitWorkspace ? 'text-start' : 'text-center'
            } ${!(noPadding || borderless) && 'p-5'} gap-2`}
            data-dfx-width={noMaxWidth ? 'wide' : 'default'}
            data-dfx-padding={noPadding || borderless ? 'none' : 'default'}
          >
            <ServiceNoticeBanner />
            {usesWalletDesign && title && !hasPageHeading && <h1 className="dfx-wallet-page-heading">{title}</h1>}
            {usesWalletDesign && isTradeStart && (
              <TradeNavigation pathname={pathname} search={search} title={title} />
            )}
            {pathname.startsWith('/support') && <InfoBannerComponent />}
            <WalletDesignProvider enabled={usesWalletDesign}>{children}</WalletDesignProvider>
          </div>
        </div>
      </div>
    </div>
  );
}

const TRADE_APP_PARAMS: Partial<AppParams> = {
  blockchain: undefined,
  amountIn: undefined,
  amountOut: undefined,
  assets: undefined,
  assetIn: undefined,
  assetOut: undefined,
  paymentMethod: undefined,
  bankAccount: undefined,
  externalTransactionId: undefined,
  personalIban: undefined,
};

const TRADE_URL_PARAMS = [
  'amount',
  'amount-in',
  'amount-out',
  'asset',
  'assets',
  'asset-in',
  'asset-out',
  'currency',
  'blockchain',
  'payment-method',
  'bank-account',
  'external-transaction-id',
  'personal-iban',
  'lightning',
  'key',
];

function TradeNavigation({
  pathname,
  search,
  title,
}: {
  pathname: string;
  search: string;
  title?: string;
}): JSX.Element | null {
  const { navigate } = useNavigation();
  const { setParams } = useAppParams();
  const { translate } = useSettingsContext();
  const links = [
    { path: '/buy', label: translate('navigation/links', 'Buy') },
    { path: '/sell', label: translate('navigation/links', 'Sell') },
    { path: '/swap', label: translate('navigation/links', 'Swap') },
  ];
  const activeLink = links.find(({ path }) => path === pathname);

  if (!activeLink || activeLink.label !== title) return null;

  function href(path: string): string {
    if (path === pathname) return `${pathname}${search}`;

    const params = new URLSearchParams(search);
    TRADE_URL_PARAMS.forEach((param) => params.delete(param));
    const query = params.toString();
    return `${path}${query ? `?${query}` : ''}`;
  }

  function onClick(event: React.MouseEvent<HTMLAnchorElement>, path: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    event.preventDefault();
    if (path === pathname) return;

    setParams(TRADE_APP_PARAMS);
    navigate({ pathname: path }, { clearParams: TRADE_URL_PARAMS });
  }

  return (
    <nav className="dfx-wallet-trade-navigation" aria-label={links.map(({ label }) => label).join(', ')}>
      {links.map(({ path, label }) => (
        <a
          key={path}
          href={href(path)}
          aria-current={pathname === path ? 'page' : undefined}
          onClick={(event) => onClick(event, path)}
        >
          {label}
        </a>
      ))}
    </nav>
  );
}
