import { useAuthContext, useSessionContext, useUserContext } from '@dfx.swiss/react';
import {
  DfxIcon,
  IconColor,
  IconSize,
  IconVariant,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledLink,
} from '@dfx.swiss/react-components';
import {
  forwardRef,
  MouseEventHandler,
  PropsWithChildren,
  SetStateAction,
  useLayoutEffect,
  useRef,
  type JSX,
} from 'react';
import { useLocation } from 'react-router-dom';
import { REACT_APP_BUILD_ID } from 'src/version';
import { Urls } from '../config/urls';
import { CloseType, useAppHandlingContext } from '../contexts/app-handling.context';
import { useLayoutContext } from '../contexts/layout.context';
import { useSessionUser } from '../contexts/session-user.context';
import { useSettingsContext } from '../contexts/settings.context';
import { useBackNavigation } from '../hooks/back-navigation.hook';
import { PASSKEY_FLAG, useFeatureFlags } from '../hooks/feature-flag.hook';
import { useSelfApprovalOffered } from '../hooks/hardware-key.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { useTradeNavigation } from '../hooks/trade-navigation.hook';
import { readHardwareKeySession } from '../util/hardware-key-session';
import { onboardingFeeCapabilities } from '../util/onboarding-fee-capability.util';
import { isRealunitAreaVisible, realunitCapabilities } from '../util/realunit-capability.util';
import { staffSessionCapabilities } from '../util/staff-action-capability.util';
import dfxLogo from '../static/assets/logo-dark.svg';
import { isWebComponent } from '../util/web-component-mode';
import { NavigationLink } from './navigation-link';

// a staff session: the first factor of a staff account (pending token) or a token of a staff role
function isStaffSession(token?: string): boolean {
  const session = readHardwareKeySession(token);
  return session != null && (session.pending || session.coveredRole);
}

interface BackButtonProps extends PropsWithChildren {
  onBack?: () => void;
}

interface NavigationIframeProps extends BackButtonProps {
  title?: string;
  backButton?: boolean;
  isOpen: boolean;
  small?: boolean;
  setIsOpen: (value: SetStateAction<boolean>) => void;
  walletDesign?: boolean;
}

interface IconContentProps {
  icon: IconVariant;
  isOpen: boolean;
  label: string;
  setIsNavigationOpen: (value: SetStateAction<boolean>) => void;
  walletDesign: boolean;
}

interface NavigationMenuContentProps {
  setIsNavigationOpen: (value: SetStateAction<boolean>) => void;
  small?: boolean;
  walletDesign: boolean;
}

interface TradeNavigationLinkProps {
  icon: IconVariant;
  label: string;
  path: string;
  onClose: () => void;
}

export const Navigation = forwardRef<HTMLDivElement, NavigationIframeProps>(
  (
    { title, backButton = true, onBack, isOpen, setIsOpen, small = false, walletDesign = false }: NavigationIframeProps,
    ref,
  ): JSX.Element => {
    const { params, isEmbedded, canClose } = useAppHandlingContext();
    const { translate } = useSettingsContext();
    const webComponent = isWebComponent();
    // headless leaves the navigation to the partner that frames or opens the app; in a tab of its own, with no partner
    // to return to, the page keeps its way back (CONTRIBUTING.md, "Navigation: the way back")
    const headless = params.headless === 'true' && (isEmbedded || canClose === true);

    return title || !isEmbedded ? (
      <div
        className={`dfx-wallet-navigation flex w-full h-14 shrink-0 px-4 items-center justify-center ${
          !headless ? 'relative bg-dfxGray-300' : webComponent ? 'relative' : ''
        }`}
        ref={ref}
      >
        {!headless && (
          <>
            {backButton && <BackButton onBack={onBack} />}
            {title && !walletDesign ? (
              <div className="text-dfxBlue-800 font-bold text-lg mx-8 line-clamp-1 select-none">{title}</div>
            ) : (
              <DfxLogo walletDesign={walletDesign} />
            )}
          </>
        )}

        <div className="absolute right-4 z-10">
          <MenuIcon
            icon={isOpen ? IconVariant.CLOSE : IconVariant.MENU}
            isOpen={isOpen}
            label={translate('general/actions', isOpen ? 'Close menu' : 'Open menu')}
            setIsNavigationOpen={setIsOpen}
            walletDesign={walletDesign}
          />
        </div>

        {isOpen && (
          <>
            {/* On a host page, fixed elements cover the host's viewport; the layout renders a widget-scoped backdrop */}
            {!webComponent && <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />}
            <NavigationMenu setIsNavigationOpen={setIsOpen} small={small} walletDesign={walletDesign} />
          </>
        )}
      </div>
    ) : (
      <></>
    );
  },
);

// The way back of every page of the app (CONTRIBUTING.md, "Navigation: the way back"): a screen's own onBack, else the
// page before, else, opened directly or reloaded, the parent page (useBackNavigation).
function BackButton({ onBack }: BackButtonProps): JSX.Element {
  const { closeServices } = useAppHandlingContext();
  const { translate } = useSettingsContext();
  const { pathname } = useLocation();
  const back = useBackNavigation();

  function onClick() {
    if (pathname === '/') {
      closeServices({ type: CloseType.CANCEL }, false);
    } else {
      back();
    }
  }

  return (
    <button
      type="button"
      className="absolute left-4 pl-2"
      aria-label={translate('general/actions', 'Back')}
      onClick={onBack ?? onClick}
    >
      <DfxIcon icon={IconVariant.BACK} color={IconColor.BLUE} size={IconSize.LG} />
    </button>
  );
}

function DfxLogo({ walletDesign }: { walletDesign: boolean }): JSX.Element {
  return (
    <a href="/" className={walletDesign ? 'dfx-wallet-logo' : undefined}>
      <img
        height={23}
        width={walletDesign ? 74 : 73.6}
        src={walletDesign ? dfxLogo : 'https://dfx.swiss/images/app/logo-dark.svg'}
        alt={walletDesign ? 'DFX' : 'logo'}
      />
    </a>
  );
}

function MenuIcon({ icon, isOpen, label, setIsNavigationOpen, walletDesign }: IconContentProps): JSX.Element {
  return (
    <button
      type="button"
      className={`${walletDesign ? '' : 'block '}cursor-pointer`}
      aria-label={label}
      aria-expanded={isOpen}
      aria-controls="dfx-navigation-menu"
      onClick={() => setIsNavigationOpen((prev) => !prev)}
    >
      <DfxIcon icon={icon} size={IconSize.LG} color={IconColor.BLUE} />
    </button>
  );
}

function TradeNavigationLink({ icon, label, path, onClose }: TradeNavigationLinkProps): JSX.Element {
  const { href, onClick } = useTradeNavigation();
  const handleClick: MouseEventHandler<HTMLDivElement> = (event) => {
    onClick(event, path);
    onClose();
  };

  return (
    <div className="flex flex-row items-center space-x-2" onClickCapture={handleClick} onAuxClickCapture={handleClick}>
      <DfxIcon icon={icon} color={IconColor.RED} />
      <StyledLink label={label} url={href(path)} target="_self" dark />
    </div>
  );
}

function NavigationMenu({ setIsNavigationOpen, small, walletDesign }: NavigationMenuContentProps): JSX.Element {
  const { navigate } = useNavigation();
  const { translate } = useSettingsContext();
  const { hasCustody } = useUserContext();
  const { user } = useSessionUser();
  const staffAreas = staffSessionCapabilities(user);
  const { isLoggedIn, logout: apiLogout } = useSessionContext();
  const { session, getAuthToken } = useAuthContext();
  // The API's status decides whether the menu names /hardware-key/approve. Only a session the API marked with a hardware
  // key (the claims of its token: proven, or waiting for the proof) asks for it, so a customer's menu sends no request
  const token = session && getAuthToken();
  const keySession = readHardwareKeySession(token);
  const isSelfApprovalOffered = useSelfApprovalOffered(
    !small && (keySession?.proven || keySession?.pending) ? token : undefined,
  );
  const { rootRef } = useLayoutContext();
  const { isEnabled } = useFeatureFlags();
  const { isEmbedded, canClose } = useAppHandlingContext();
  const menuRef = useRef<HTMLDivElement>(null);
  const webComponent = isWebComponent();

  // Keep the menu inside the widget, so neighbouring host elements can neither cover nor clip it
  useLayoutEffect(() => {
    const root = rootRef.current;
    const menu = menuRef.current;
    if (!webComponent || !root || !menu) return;

    const available = root.getBoundingClientRect().bottom - menu.getBoundingClientRect().top - 8;
    if (available > 0) menu.style.maxHeight = `${available}px`;
  }, []);

  async function login() {
    navigate('/login');
    setIsNavigationOpen(false);
  }

  async function logout() {
    await apiLogout();
    setIsNavigationOpen(false);
  }

  return (
    <nav id="dfx-navigation-menu" onClick={(e) => e.stopPropagation()}>
      <div
        ref={menuRef}
        className={`dfx-wallet-menu ${
          webComponent || walletDesign ? 'absolute top-full mt-1 overflow-y-auto' : 'fixed top-14'
        } right-2 border border-dfxGray-400 shadow-lg w-64 z-50 flex flex-col bg-dfxGray-300 rounded-lg`}
      >
        <div className="mx-4 py-4 text-dfxGray-800">
          {!small && (
            <>
              <TradeNavigationLink
                icon={IconVariant.BANK}
                label={translate('navigation/links', 'Buy')}
                path="/buy"
                onClose={() => setIsNavigationOpen(false)}
              />
              <TradeNavigationLink
                icon={IconVariant.SELL}
                label={translate('navigation/links', 'Sell')}
                path="/sell"
                onClose={() => setIsNavigationOpen(false)}
              />
              <TradeNavigationLink
                icon={IconVariant.SWAP}
                label={translate('navigation/links', 'Swap')}
                path="/swap"
                onClose={() => setIsNavigationOpen(false)}
              />
              {/* Same gate as the home Wallet tile (feature-tree.ts): with the switch walletEntryPoints, otherwise
                  with ?feature=Passkey, never embedded and never with an integrator's return (redirect-uri), since the
                  wallet never returns there */}
              {isEnabled(PASSKEY_FLAG) && !isEmbedded && !canClose && (
                <NavigationLink
                  icon={IconVariant.WALLET}
                  label={translate('screens/home', 'Wallet')}
                  url="/wallet"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}

              <NavigationLink
                icon={IconVariant.ACCOUNT}
                label={translate('screens/home', 'Account')}
                url="/account"
                target="_self"
                onClose={() => setIsNavigationOpen(false)}
              />

              {hasCustody && (
                <NavigationLink
                  icon={IconVariant.SAFE}
                  label={translate('navigation/links', 'Safe')}
                  url="/safe"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}
              <NavigationLink
                icon={IconVariant.TRANSACTIONS}
                label={translate('screens/payment', 'Transactions')}
                url="/tx"
                target="_self"
                onClose={() => setIsNavigationOpen(false)}
              />
              <NavigationLink
                icon={IconVariant.KYC}
                label={translate('navigation/links', 'KYC')}
                url="/kyc"
                target="_self"
                onClose={() => setIsNavigationOpen(false)}
              />
              <NavigationLink
                icon={IconVariant.SETTINGS}
                label={translate('screens/settings', 'Settings')}
                url="/settings"
                target="_self"
                onClose={() => setIsNavigationOpen(false)}
              />
              {staffAreas.canOpenComplianceArea && (
                <NavigationLink
                  icon={IconVariant.COMPLIANCE}
                  label={translate('screens/compliance', 'Compliance')}
                  url="/compliance"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}
              {staffAreas.canOpenSupportDashboard && (
                <NavigationLink
                  icon={IconVariant.SUPPORT}
                  label={translate('screens/support', 'Support Dashboard')}
                  url="/support/dashboard"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}
              {/* the API's capability: also shown while only the staff KYC clearance is missing, the page leads there */}
              {isRealunitAreaVisible(realunitCapabilities(user).dashboard) && (
                <NavigationLink
                  icon={IconVariant.WALLET}
                  label={translate('screens/realunit', 'RealUnit')}
                  url="/realunit"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}
              {onboardingFeeCapabilities(user).canManagePartnerOnboardingFee && (
                <NavigationLink
                  icon={IconVariant.WALLET}
                  label={translate('screens/partner', 'Onboarding fee')}
                  url="/partner/onboarding-fee"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}
              {staffAreas.canOpenAdminArea && (
                <NavigationLink
                  icon={IconVariant.FILE}
                  label={translate('screens/dashboard-financial', 'Financial')}
                  url="/dashboard/financial/overview"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}
              {/* The hardware-key routes of the API work whatever its switch hardwareKeyLogin says; it only decides
                  whether the proof is required, and only then does the API mint a pending session. */}
              {staffAreas.canOpenAdminArea && (
                <NavigationLink
                  icon={IconVariant.SETTINGS}
                  label={translate('screens/hardware-key', 'Hardware keys')}
                  url="/admin/hardware-keys"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}
              {readHardwareKeySession(session && getAuthToken())?.pending && (
                <NavigationLink
                  icon={IconVariant.ACCOUNT}
                  label={translate('screens/hardware-key', 'Staff sign-in')}
                  url="/hardware-key"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}
              {/* a further YubiKey, also for a staff session that lost its key and still waits for the proof */}
              {isStaffSession(session && getAuthToken()) && (
                <NavigationLink
                  icon={IconVariant.SETTINGS}
                  label={translate('screens/hardware-key', 'Add a further YubiKey')}
                  url="/hardware-key/add"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}
              {isSelfApprovalOffered && (
                <NavigationLink
                  icon={IconVariant.SETTINGS}
                  label={translate('screens/hardware-key', 'Approve your YubiKey for the dashboard')}
                  url="/hardware-key/approve"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}
              {staffAreas.canOpenAdminArea && (
                <NavigationLink
                  icon={IconVariant.MENU}
                  label={translate('screens/sitemap', 'Sitemap')}
                  url="/sitemap"
                  target="_self"
                  onClose={() => setIsNavigationOpen(false)}
                />
              )}
            </>
          )}

          <NavigationLink
            icon={IconVariant.HOME}
            label={translate('navigation/links', 'DFX.swiss')}
            url={Urls.dfx}
            onClose={() => setIsNavigationOpen(false)}
          />
          <NavigationLink
            icon={IconVariant.SUPPORT}
            label={translate('navigation/links', 'Support')}
            url="/support"
            target="_self"
            onClose={() => setIsNavigationOpen(false)}
          />
          <NavigationLink
            icon={IconVariant.OPEN_CRYPTOPAY}
            label={translate('navigation/links', 'Open CryptoPay')}
            url="https://opencryptopay.io/"
            target="_blank"
            onClose={() => setIsNavigationOpen(false)}
          />
          <NavigationLink
            icon={IconVariant.FILE}
            label={translate('navigation/links', 'Terms and conditions')}
            url={Urls.termsAndConditions}
            onClose={() => setIsNavigationOpen(false)}
          />
          <NavigationLink
            icon={IconVariant.OPEN_IN_NEW}
            label={translate('navigation/links', 'Privacy policy')}
            url={Urls.privacyPolicy}
            onClose={() => setIsNavigationOpen(false)}
          />
          <NavigationLink
            icon={IconVariant.OPEN_IN_NEW}
            label={translate('navigation/links', 'Imprint')}
            url={Urls.imprint}
            onClose={() => setIsNavigationOpen(false)}
          />

          <StyledButton
            className={`mt-4 dfx-wallet-primary-action${isLoggedIn ? ' dfx-wallet-danger' : ''}`}
            label={translate('general/actions', isLoggedIn ? 'Logout' : 'Login')}
            onClick={isLoggedIn ? logout : login}
            color={StyledButtonColor.STURDY_WHITE}
            width={StyledButtonWidth.FULL}
            hidden={small && !isLoggedIn}
          />

          <div className="flex mt-4 text-xs text-dfxGray-700 w-full justify-center">
            <p>{REACT_APP_BUILD_ID}</p>
          </div>
        </div>
      </div>
    </nav>
  );
}
