import { useContext, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useNavigation } from '../../../hooks/navigation.hook';
import type { BusinessHistoryClient } from './passkey-business';
import { PasskeyCoinTrackingExport } from './passkey-business-history';
import { GlassChoiceContext } from './passkey-glass/choice';
import { GlassIcon } from './passkey-glass/page-parts';
import { GlassReveal } from './passkey-glass/reveal';
import GlassSwitch from './passkey-glass/switch';
import { useShownChoice } from './passkey-glass/shown-choice';
import { passkeySupportUrl } from './passkey-help-links';
import {
  MODE_LABELS,
  MODE_LOADING,
  MODE_READ_FAILED,
  MODE_UNAVAILABLE,
  NETWORK_MODES,
  type ModeState,
  type NetworkMode,
} from './passkey-network-mode';
import { WALLET_CURRENCIES, type WalletCurrency } from './passkey-price';
import PasskeySheet from './passkey-sheet';
import { GLASS_CONTACT_ICON } from './passkey-wallet-icons';

interface PasskeySettingsSheetProps {
  busy: boolean;
  currency: WalletCurrency;
  onCurrencyChange: (currency: WalletCurrency) => void;
  note?: string;
  noteKind?: 'message' | 'refresh' | 'status' | 'diagnostics';
  onWords: () => void;
  onImports: () => void;
  // Only while the switch walletExit is on: opens "Open your wallet outside DFX" (M-04), an entry of Export.
  onExit?: () => void;
  // Further wallets (switch walletManagement); without it the row is not shown.
  onWallets?: () => void;
  // The contact book (/wallet/contacts); without it (wallet-api does not offer it) the row is not shown.
  onContacts?: () => void;
  // Only for a password wallet (a passkey without PRF): opens the password change.
  onPassword?: () => void;
  onRefresh: () => void;
  onStatus: () => void;
  onDiagnostics: () => void;
  onAnotherPasskey: () => void;
  onSignOut: () => void;
  // DFX Ultra; without it (switch `ultra` off) the entry is not shown.
  onUltra?: () => void;
  // The referral link and invitations (/wallet/referral); without it (switch `walletReferral` off) the entry is not
  // shown.
  onReferral?: () => void;
  // The wallet's support pages (switch walletSupport); without it the entry is not shown, and the group Support keeps
  // the FAQ row of the switch walletSettingsGroups.
  onSupport?: () => void;
  // The CoinTracking exports in the Export group, only while the home page shows the merged history (switch
  // walletBusinessHistory).
  exportClient?: BusinessHistoryClient;
  onRevoke: () => void;
  // The way back: the X at the top left, Escape and a click beside the sheet (CONTRIBUTING.md, "Navigation: the way
  // back"); the sheet has no Close at its bottom.
  onClose: () => void;
  // An account of an e-mail address and a password (wallet-api feature emailPasswordLogin): it has no passkey, so the sheet names its
  // factor and offers no passkey status, no "Use another passkey" and no Block passkey; Change password and Sign out stay.
  emailAccount?: boolean;
  // The KYC level of this wallet's own DFX session, only shown (glass design); undefined while the app holds none.
  kycLevel?: number;
  // Switch walletExpertMode: Expert mode and, while it is on, the choice of Mainnet or Testnet (passkey-network-mode.ts).
  // Without it (switch off) the Display group has neither.
  expert?: ExpertSettings;
}

export interface ExpertSettings {
  // The mode of the open session, undefined before its read started.
  state: ModeState | undefined;
  onExpertMode: (on: boolean) => void;
  onNetworkMode: (mode: NetworkMode) => void;
  // Reads the mode again after a failed read.
  onRetry: () => void;
}

const icons = {
  key: 'M8 11a4 4 0 100 8 4 4 0 000-8zM11 12l8-8M16 7l2 2M14 9l2 2',
  words: 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3',
  imports: 'M4 7h16v12H4zM8 7V5h8v2M12 10v6M9 13h6',
  exit: 'M14 4h6v6M20 4l-9 9M10 5H5v14h14v-5',
  wallets: 'M3 7h18v12H3zM3 7l3-3h12l3 3M16 13h2',
  refresh: 'M20 12a8 8 0 11-2.3-5.6M20 4v4h-4',
  status: 'M12 3a9 9 0 110 18 9 9 0 010-18zM12 8h.01M11 12h1v4h1',
  diagnostic: 'M4 12h3l2-6 4 12 2-6h5',
  another: 'M16 17l5-5-5-5M21 12H9M12 21H5a2 2 0 01-2-2V5a2 2 0 012-2h7',
  signOut: 'M7 11V8a5 5 0 0110 0v3M5 11h14v10H5zM12 15v2',
  revoke: 'M12 3a9 9 0 110 18 9 9 0 010-18zM5.6 5.6l12.8 12.8',
  ultra: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4',
  hardware: 'M7 3h10v18H7zM10 7h4M12 17h.01',
  support: 'M12 3a9 9 0 110 18 9 9 0 010-18zM9.5 9.5a2.5 2.5 0 114 2c-1 .6-1.5 1.2-1.5 2.5M12 17h.01',
  referral: 'M9 11a4 4 0 100-8 4 4 0 000 8zM3 21v-1a6 6 0 0112 0v1M16 3.13a4 4 0 010 7.75M21 21v-1a6 6 0 00-4-5.65',
  chat: 'M4 5h16v11H10l-5 4v-4H4zM8 9h8M8 12h5',
  contacts: GLASS_CONTACT_ICON,
  expert: 'M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16',
  danger: 'M12 3a9 9 0 110 18 9 9 0 010-18zM12 7.5v5M12 16h.01',
  account:
    'M3 6h18v12H3zM8.5 10a1.5 1.5 0 110 3 1.5 1.5 0 010-3zM6 16c.5-1.2 1.4-1.8 2.5-1.8s2 .6 2.5 1.8M14 10h4M14 13.5h4',
  display: 'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6zM15 12a3 3 0 11-6 0 3 3 0 016 0z',
  share: 'M12 3v12M8 7l4-4 4 4M5 12v7a1 1 0 001 1h12a1 1 0 001-1v-7',
};

function Glyph({ path }: { path: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

function Icon({ path, danger = false }: { path: string; danger?: boolean }): JSX.Element {
  return (
    <span
      className={`grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-white ${danger ? 'text-dfxRedBlue-400' : 'text-dfxBlue-800'}`}
    >
      <Glyph path={path} />
    </span>
  );
}

function Chevron(): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-[18px] w-[18px] shrink-0 text-dfxBlue-400"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

// The arrow of a group that opens and closes in place: down while closed, up while open.
function Disclosure({ open }: { open: boolean }): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`h-[18px] w-[18px] shrink-0 text-dfxBlue-400 ${open ? 'rotate-180' : ''}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

const groupHeading = 'mb-2 mt-6 text-sm font-semibold leading-[1.43] text-dfxGray-800';
const glassHeading = 'mb-2 mt-7 text-sm font-semibold leading-[1.43] text-dfxBlue-800';
// The heading of a group that opens in place: the whole line is the button.
const groupToggle =
  'flex min-h-11 w-full items-center justify-between gap-3 border-0 bg-transparent p-0 text-left text-sm font-semibold leading-[1.43] text-dfxGray-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';

const card = 'overflow-hidden rounded-[16px] bg-dfxGray-300';
const rowBase = 'flex min-h-[60px] w-full items-center gap-3 border-0 border-dfxGray-400 px-4 text-left';
const row = `${rowBase} py-3 [&+button]:border-t focus-visible:outline focus-visible:outline-2`;
// In the glass design the line above a row starts at its text (wallet-glass.css).
const glassRow = `${rowBase} passkey-settings-row relative py-2 focus-visible:outline focus-visible:outline-2`;
const text = 'min-w-0 flex-1 text-base font-medium';
const sub = 'block text-sm font-normal leading-[1.43] text-dfxBlue-400';

type SettingsGroupName = 'display' | 'expert' | 'security' | 'export' | 'help' | 'danger';

export const EXPERT_FUNCTIONS = 'Additional features';
export const EXPERT_HINT = 'For experienced users';
export const REAL_BITCOIN = 'Real bitcoin';
export const TEST_COINS = 'Test coins have no value';
export const YOUR_ACCOUNT = 'Your account';
export const NOT_VERIFIED_YET = 'Not verified yet';

// The account at the top of the glass design: the KYC level the app already holds of this wallet's own DFX session and
// the state of the passkey. Without such a session the level is not known, and the card says nothing about it.
function AccountCard({
  kycLevel,
  emailAccount,
  t,
}: {
  kycLevel: number | undefined;
  emailAccount: boolean;
  t: (key: string) => string;
}): JSX.Element {
  return (
    <div className="passkey-settings-account" data-testid="passkey-settings-account">
      <span className="passkey-settings-avatar" aria-hidden="true">
        <Glyph path={icons.account} />
      </span>
      <b>{t(YOUR_ACCOUNT)}</b>
      <span className="passkey-settings-badge">
        <Glyph path={icons.key} />
        <span className="sr-only">{t(emailAccount ? 'E-mail and password' : 'Passkey on this device')}: </span>
        <span>{t('Unlocked')}</span>
      </span>
      {kycLevel === undefined ? null : (
        <small data-testid="passkey-settings-kyc">
          {kycLevel ? `${t('KYC level')} ${kycLevel}` : t(NOT_VERIFIED_YET)}
        </small>
      )}
    </div>
  );
}

interface SettingsGroupProps {
  id: string;
  title: string;
  // An object (collapsible): the heading is a button that opens and closes the group in place (aria-expanded,
  // aria-controls). The sheet keeps the state, so a group stays open while the same sheet is shown, also when it
  // leaves and comes back with its entry, and every group is closed again when the sheet opens anew.
  // Undefined: a plain heading over the open group.
  toggle?: { open: boolean; onToggle: () => void };
  // The glass design: the heading is a row of a card, with an icon and a line on what is inside.
  fold?: { icon: string; sub: string; danger?: boolean };
  // The class of the element that holds the entries (the card); without it the entries bring their own. Every plain
  // group (no toggle) passes one.
  className?: string;
  children: ReactNode;
}

function SettingsGroup({ id, title, toggle, fold, className, children }: SettingsGroupProps): JSX.Element {
  if (!toggle) {
    return (
      <>
        <h3 className={groupHeading}>{title}</h3>
        {/* Only Security and Help are ever open groups, and both hold their entries in a card. */}
        <div className={className}>{children}</div>
      </>
    );
  }
  if (fold) {
    return (
      <>
        <button
          className={glassRow}
          aria-label={title}
          aria-describedby={`${id}-inside`}
          aria-expanded={toggle.open}
          aria-controls={id}
          onClick={toggle.onToggle}
        >
          <Icon path={fold.icon} danger={fold.danger} />
          <span className={text}>
            {title}
            <small id={`${id}-inside`} className={sub}>
              {fold.sub}
            </small>
          </span>
          <GlassIcon path="M6 9l6 6 6-6" className="passkey-turn h-[18px] w-[18px] shrink-0 text-dfxBlue-400" />
        </button>
        <GlassReveal id={id} open={toggle.open} className="passkey-settings-panel">
          {children}
        </GlassReveal>
      </>
    );
  }
  return (
    <>
      <h3 className={groupHeading}>
        <button className={groupToggle} aria-expanded={toggle.open} aria-controls={id} onClick={toggle.onToggle}>
          {title}
          <Disclosure open={toggle.open} />
        </button>
      </h3>
      <div id={id} className={className} hidden={!toggle.open}>
        {children}
      </div>
    </>
  );
}

// The groups that open in place: rows of one card in the glass design, else each under a heading of its own.
// `next`: the card belongs to the one above it and stands close to it.
function Folds({
  glass,
  title,
  next = false,
  children,
}: {
  glass: boolean;
  title?: string;
  next?: boolean;
  children: ReactNode;
}): JSX.Element {
  if (!glass) return <>{children}</>;
  return (
    <>
      {title && <h3 className={glassHeading}>{title}</h3>}
      <div className={`${card} ${title ? '' : next ? 'mt-2' : 'mt-7'}`}>{children}</div>
    </>
  );
}

// Display: an open card under its heading, and in the glass design (`toggle`) a row that opens in place like the others.
function DisplayGroup({
  title,
  sub: inside,
  toggle,
  children,
}: {
  title: string;
  sub: string;
  toggle: SettingsGroupProps['toggle'];
  children: ReactNode;
}): JSX.Element {
  if (!toggle) {
    return (
      <>
        <h3 className={groupHeading}>{title}</h3>
        <div className={card}>{children}</div>
      </>
    );
  }
  return (
    <Folds glass next>
      <SettingsGroup
        id="passkey-settings-display"
        title={title}
        toggle={toggle}
        fold={{ icon: icons.display, sub: inside }}
      >
        {children}
      </SettingsGroup>
    </Folds>
  );
}

// Expert mode in the Display group, with the same choice buttons as the currency and the language: Off and On, and while
// it is on, Mainnet and Testnet. A choice shows as made only once wallet-api stored it; until then, while the mode is
// read and where it cannot be stored, the buttons wait and a line says why. There is no Expert mode of this tab alone.
// The glass design (`fold`) has a group of its own for it (Advanced): a row that names what applies and unfolds the
// choice, and while Expert mode is on one block per function below it. A further function is one more SettingsBlock.
function ExpertModeChoice({
  expert,
  busy,
  t,
  choices,
  choice,
  onLabel,
  fold,
}: {
  expert: ExpertSettings;
  busy: boolean;
  t: (key: string) => string;
  choices: string;
  choice: (selected: boolean) => string;
  onLabel: string;
  fold?: SettingsGroupProps['toggle'];
}): JSX.Element {
  const { state } = expert;
  const ready = state?.status === 'ready' ? state : undefined;
  const on = ready?.settings.expertMode === true;
  const disabled = busy || ready === undefined || ready.saving !== undefined;
  // Where Expert mode cannot be stored it is off: Off shows as the choice, disabled, with the reason as its description.
  const unavailable = state?.status === 'unavailable';
  const pressed = (value: boolean) => (ready !== undefined ? on === value : unavailable && !value);
  const line = 'px-4 pb-3 text-sm leading-[1.43]';
  const reasons = (
    <>
      {(state === undefined || state.status === 'loading') && (
        <p role="status" className={`${line} text-dfxBlue-400`}>
          {t(MODE_LOADING)}
        </p>
      )}
      {unavailable && (
        <p
          id="passkey-settings-expert-unavailable"
          data-testid="passkey-settings-expert-unavailable"
          className={`${line} text-dfxBlue-400`}
        >
          {t(MODE_UNAVAILABLE)}
        </p>
      )}
      {state?.status === 'failed' && (
        <div className="flex items-center justify-between gap-3 px-4 pb-3">
          <p role="alert" className="text-sm leading-[1.43] text-dfxRedBlue-400">
            {t(MODE_READ_FAILED)}
          </p>
          <button
            type="button"
            disabled={busy}
            className="min-h-11 shrink-0 rounded-[12px] border-0 bg-white px-3 text-sm font-semibold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
            onClick={expert.onRetry}
          >
            {t('Try again')}
          </button>
        </div>
      )}
      {ready?.error && (
        <p role="alert" className={`${line} text-dfxRedBlue-400`}>
          {t(ready.error)}
        </p>
      )}
    </>
  );
  const networkMode = ready?.settings.networkMode ?? 'mainnet';
  const offOn = (describedBy: string | undefined) => (
    <div role="group" aria-labelledby="passkey-settings-expert-mode" aria-describedby={describedBy} className={choices}>
      {[false, true].map((value) => (
        <button
          key={String(value)}
          aria-pressed={pressed(value)}
          disabled={disabled}
          className={`${choice(pressed(value))} disabled:opacity-60`}
          onClick={() => {
            if (on !== value) expert.onExpertMode(value);
          }}
        >
          {value ? onLabel : t('Off')}
        </button>
      ))}
    </div>
  );
  const network = (
    <div role="group" aria-labelledby="passkey-settings-network-mode" className={choices}>
      {NETWORK_MODES.map((mode) => (
        <button
          key={mode}
          aria-pressed={networkMode === mode}
          disabled={disabled}
          className={`${choice(networkMode === mode)} disabled:opacity-60`}
          onClick={() => {
            if (networkMode !== mode) expert.onNetworkMode(mode);
          }}
        >
          {t(MODE_LABELS[mode])}
        </button>
      ))}
    </div>
  );
  if (fold) {
    // What applies now. While the mode is not known the row says so, also closed.
    const applies = on
      ? `${onLabel} · ${t(MODE_LABELS[networkMode])}`
      : t(ready || unavailable ? 'Off' : state?.status === 'failed' ? MODE_READ_FAILED : MODE_LOADING);
    return (
      <div data-testid="passkey-settings-expert">
        <SettingsGroup
          id="passkey-settings-expert"
          title={t('Expert mode')}
          toggle={fold}
          fold={{ icon: icons.expert, sub: applies }}
        >
          <div className="passkey-settings-blocks">
            <SettingsBlock id="passkey-settings-expert-mode" label={t(EXPERT_FUNCTIONS)} hint={t(EXPERT_HINT)}>
              {offOn(
                unavailable
                  ? 'passkey-settings-expert-mode-hint passkey-settings-expert-unavailable'
                  : 'passkey-settings-expert-mode-hint',
              )}
            </SettingsBlock>
            {reasons}
            {/* Off, the functions are hidden: out of sight and of the tab order. */}
            <GlassReveal id="passkey-settings-expert-functions" open={on}>
              <SettingsBlock
                id="passkey-settings-network-mode"
                label={t('Network')}
                hint={t(networkMode === 'testnet' ? TEST_COINS : REAL_BITCOIN)}
              >
                {network}
              </SettingsBlock>
            </GlassReveal>
          </div>
        </SettingsGroup>
      </div>
    );
  }
  return (
    <div data-testid="passkey-settings-expert">
      <p id="passkey-settings-expert-mode" className="px-4 pb-2 pt-1 text-base font-medium">
        {t('Expert mode')}
      </p>
      {offOn(unavailable ? 'passkey-settings-expert-unavailable' : undefined)}
      {reasons}
      {on && (
        <>
          <p id="passkey-settings-network-mode" className="px-4 pb-2 pt-1 text-base font-medium">
            {t('Network')}
          </p>
          {network}
        </>
      )}
    </div>
  );
}

// One function of an unfolded group in the glass design: its name, its control and one short line, which is announced
// when the choice changes it.
function SettingsBlock({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="passkey-settings-block">
      <p id={id} className="text-base font-medium">
        {label}
      </p>
      {children}
      <p id={`${id}-hint`} aria-live="polite" className={sub}>
        {hint}
      </p>
    </div>
  );
}

export default function PasskeySettingsSheet(props: PasskeySettingsSheetProps): JSX.Element {
  const { translate, availableLanguages, language, changeLanguage } = useSettingsContext();
  const { navigate } = useNavigation();
  const glass = useContext(GlassChoiceContext);
  const [shownCurrency, chooseCurrency] = useShownChoice(props.currency, props.onCurrencyChange);
  const t = (key: string) => translate('screens/home', key);
  const choices = 'flex flex-wrap px-4 pb-3';
  const choice = (selected: boolean) =>
    `min-h-11 flex-1 rounded-[12px] border-0 px-2 text-sm font-semibold leading-[1.43] focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 ${
      selected ? 'bg-dfxBlue-800 text-white' : 'text-dfxBlue-400'
    }`;
  const line = glass ? glassRow : row;
  const group = glass ? glassHeading : groupHeading;
  // Switch walletSettingsGroups: Security and Help open in place like Export and the danger zone; without it they are
  // open groups. The group Support follows walletSupport (onSupport: Contact support, in both positions) and, without
  // it, this switch alone (the FAQ row).
  const grouped = FeatureFlags.walletSettingsGroups;
  const supportUrl = passkeySupportUrl(language?.symbol);
  const hasSecurityEntry =
    props.onPassword !== undefined ||
    props.onUltra !== undefined ||
    FeatureFlags.walletSeedImport ||
    FeatureFlags.hardwareWallets;
  // Every group starts closed; the sheet mounts anew each time it opens, so they are closed again on every opening.
  const [openGroups, setOpenGroups] = useState<ReadonlySet<SettingsGroupName>>(new Set());
  const toggleOf = (name: SettingsGroupName) => ({
    open: openGroups.has(name),
    onToggle: () =>
      setOpenGroups((current) => {
        const next = new Set(current);
        if (!next.delete(name)) next.add(name);
        return next;
      }),
  });
  const refreshResult = props.noteKind === 'refresh';
  const diagnosticsResult = props.noteKind === 'diagnostics';
  const statusResult = props.noteKind === 'status';
  const alertText = props.note && !refreshResult && !diagnosticsResult && !statusResult ? props.note : undefined;
  // The error of a failed action sits at the top of the sheet while its button may be far below (Reload data on a
  // phone), so a new sentence is scrolled into view, as in the words sheet; scroll-mt keeps it clear of the sticky
  // title (84px, see passkey-words-sheet.tsx).
  const alertRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (alertText) alertRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [alertText]);
  const walletsRow = props.onWallets && (
    <button className={line} disabled={props.busy} onClick={props.onWallets}>
      <Icon path={icons.wallets} />
      <span className={text}>
        {t('Manage wallets')}
        <small className={sub}>
          {t(glass ? 'Add addresses and keys' : 'Add addresses, extended public keys and private keys')}
        </small>
      </span>
      <Chevron />
    </button>
  );
  const contactsRow = props.onContacts && (
    <button className={line} disabled={props.busy} onClick={props.onContacts}>
      <Icon path={icons.contacts} />
      <span className={text}>
        {t('Contacts')}
        <small className={sub}>{t('Addresses you pay often')}</small>
      </span>
      <Chevron />
    </button>
  );
  // Switch walletSupport: the support of the wallet's own pages (/wallet/support), with the tickets of its DFX account
  // and the FAQ, in both positions of walletSettingsGroups. Without it the way to the support stays visible above the
  // groups that open in place: the DFX FAQ on docs.dfx.swiss in a new tab, another site, since the wallet links nothing
  // of the main app (passkeySupportUrl).
  const supportRow = props.onSupport ? (
    <button className={line} disabled={props.busy} onClick={props.onSupport}>
      <Icon path={icons.chat} />
      <span className={text}>
        {t('Contact support')}
        <small className={sub}>{t('Write us a ticket')}</small>
      </span>
      <Chevron />
    </button>
  ) : (
    grouped && (
      <a className={line} href={supportUrl} target="_blank" rel="noopener noreferrer">
        <Icon path={icons.support} />
        <span className={text}>
          {t('Support for your questions')}
          <small className={sub}>{t('FAQ on docs.dfx.swiss, opens in a new tab')}</small>
        </span>
        <Chevron />
      </a>
    )
  );
  // The line of Security in the glass design names what this wallet has in it.
  const securityEntries = [
    props.onPassword && t('Change password'),
    FeatureFlags.walletSeedImport && t('Imported wallets'),
    props.onUltra && t('DFX Ultra'),
    FeatureFlags.hardwareWallets && t('Hardware wallets'),
  ].filter((entry) => typeof entry === 'string');
  const tileSpace = props.onReferral ? 'mb-3' : 'mb-5';
  return (
    <PasskeySheet
      title={t('Settings')}
      onClose={props.onClose}
      busy={props.busy}
      mark={glass ? 'passkey-settings-sheet' : undefined}
    >
      {glass ? (
        <AccountCard kycLevel={props.kycLevel} emailAccount={props.emailAccount === true} t={t} />
      ) : (
        <div className={`${tileSpace} flex items-center gap-3 rounded-[16px] bg-dfxBlue-100 p-4`}>
          <Icon path={icons.key} />
          <div>
            <b className="block text-base font-semibold">
              {t(props.emailAccount ? 'E-mail and password' : 'Passkey on this device')}
            </b>
            <span className="mt-1 inline-flex rounded-[6px] bg-dfxGreen-50 px-2 py-1 text-xs font-semibold leading-[1.33] text-dfxGreen-300">
              {t('Unlocked')}
            </span>
          </div>
        </div>
      )}
      {/* Switch walletReferral: the DFX referral link and invitations, a box of its own right below the tile, without a
          group heading, for every kind of account. Without it there is no entry, as there is no route. */}
      {props.onReferral && (
        <div className={`${card} ${glass ? 'mb-2' : 'mb-5'}`}>
          <button className={line} disabled={props.busy} onClick={props.onReferral}>
            <Icon path={icons.referral} />
            <span className={text}>
              {t('Recommendations')}
              <small className={sub}>{t('Referral link and invitations')}</small>
            </span>
            <Chevron />
          </button>
        </div>
      )}
      {alertText && (
        <p ref={alertRef} role="alert" className="my-3 scroll-mt-[84px] break-words text-dfxRedBlue-400">
          {t(alertText)}
        </p>
      )}
      <DisplayGroup
        title={t('Display')}
        sub={[t('Currency'), t('Language'), t('Glass effect')].join(', ')}
        toggle={glass ? toggleOf('display') : undefined}
      >
        <p id="passkey-settings-currency" className="px-4 pb-2 pt-3 text-base font-medium">
          {t('Currency')}
        </p>
        <div role="group" aria-labelledby="passkey-settings-currency" className={choices}>
          {WALLET_CURRENCIES.map((symbol) => (
            <button
              key={symbol}
              aria-pressed={shownCurrency === symbol}
              className={choice(shownCurrency === symbol)}
              onClick={() => chooseCurrency(symbol)}
            >
              {symbol}
            </button>
          ))}
        </div>
        <p id="passkey-settings-language" className="px-4 pb-2 pt-1 text-base font-medium">
          {t('Language')}
        </p>
        <div role="group" aria-labelledby="passkey-settings-language" className={choices}>
          {availableLanguages.map((item) => (
            <button
              key={item.id}
              lang={item.symbol.toLowerCase()}
              aria-pressed={language?.id === item.id}
              className={choice(language?.id === item.id)}
              onClick={() => changeLanguage(item)}
            >
              {item.foreignName || item.name}
            </button>
          ))}
        </div>
        {props.expert && !glass && (
          <ExpertModeChoice
            expert={props.expert}
            busy={props.busy}
            t={t}
            choices={choices}
            choice={choice}
            onLabel={t('On')}
          />
        )}
        {glass && (
          <>
            <p id="passkey-settings-glass" className="px-4 pb-2 pt-1 text-base font-medium">
              {t('Glass effect')}
            </p>
            <GlassSwitch
              labelledBy="passkey-settings-glass"
              className={choices}
              choiceClass={(selected) => `${choice(selected)} disabled:opacity-60`}
              labels={[t('Off'), translate('screens/settings', 'On')]}
              checked={glass.checked}
              disabled={props.busy || !glass.available}
              onToggle={glass.toggle}
              onSettled={glass.settle}
            />
          </>
        )}
      </DisplayGroup>
      {glass && props.expert && (
        <>
          <h3 className={group}>{t('Advanced')}</h3>
          <div className={card}>
            <ExpertModeChoice
              expert={props.expert}
              busy={props.busy}
              t={t}
              choices={choices}
              choice={choice}
              onLabel={translate('screens/settings', 'On')}
              fold={toggleOf('expert')}
            />
          </div>
        </>
      )}
      {glass && (walletsRow || contactsRow || supportRow) && (
        <>
          <h3 className={group}>{t('Wallet and support')}</h3>
          <div className={card}>
            {walletsRow}
            {contactsRow}
            {supportRow}
          </div>
        </>
      )}
      {!glass && contactsRow && (
        <>
          <h3 className={group}>{t('Contacts')}</h3>
          <div className={card}>{contactsRow}</div>
        </>
      )}
      {!glass && walletsRow && (
        <>
          <h3 className={group}>{t('Wallets')}</h3>
          <div className={card}>{walletsRow}</div>
        </>
      )}
      {!glass && supportRow && (
        <>
          <h3 className={group}>{t('Support')}</h3>
          <div className={card}>{supportRow}</div>
        </>
      )}
      <Folds glass={glass !== null} title={t('Security and help')}>
        {/* Security exists only while it holds an entry: each of them depends on the wallet or on a switch. */}
        {hasSecurityEntry && (
          <SettingsGroup
            id="passkey-settings-security"
            title={t('Security')}
            toggle={grouped || glass ? toggleOf('security') : undefined}
            fold={glass ? { icon: icons.ultra, sub: securityEntries.join(', ') } : undefined}
            className={card}
          >
            {props.onPassword && (
              <button className={line} disabled={props.busy} onClick={props.onPassword}>
                <Icon path={icons.key} />
                <span className={text}>{t('Change password')}</span>
                <Chevron />
              </button>
            )}
            {/* Switch walletSeedImport: without it there is no entry, and the sheet cannot open. */}
            {FeatureFlags.walletSeedImport && (
              <button className={line} disabled={props.busy} onClick={props.onImports}>
                <Icon path={icons.imports} />
                <span className={text}>
                  {t('Imported wallets')}
                  <small className={sub}>{t('Add an existing wallet with its recovery words')}</small>
                </span>
                <Chevron />
              </button>
            )}
            {props.onUltra && (
              <button className={line} aria-label={t('DFX Ultra')} disabled={props.busy} onClick={props.onUltra}>
                <Icon path={icons.ultra} />
                <span className={text}>
                  {t('DFX Ultra')}
                  <small className={sub}>{t('High-security wallet with 2 of 3 keys')}</small>
                </span>
                <Chevron />
              </button>
            )}
            {/* Switch hardwareWallets: without it there is no entry, as there is no route. */}
            {FeatureFlags.hardwareWallets && (
              <button className={line} disabled={props.busy} onClick={() => navigate('/wallet/hardware')}>
                <Icon path={icons.hardware} />
                <span className={text}>
                  {t('Hardware wallets')}
                  <small className={sub}>{t('Ledger, Trezor and BitBox02')}</small>
                </span>
                <Chevron />
              </button>
            )}
          </SettingsGroup>
        )}
        {/* Owner order of 2026-12-15: everything that takes the wallet's data out sits under Export, which starts closed
          each time the sheet opens, in both positions of walletSettingsGroups: the recovery phrase, the way out of DFX
          (switch walletExit) and the CoinTracking exports (merged history, switch walletBusinessHistory). */}
        <SettingsGroup
          id="passkey-settings-export"
          title={t('Export')}
          toggle={toggleOf('export')}
          fold={
            glass
              ? { icon: icons.share, sub: t(props.onExit ? 'Recovery words and exit' : 'Recovery words') }
              : undefined
          }
        >
          <div className={glass ? undefined : card}>
            <button className={line} disabled={props.busy} onClick={props.onWords}>
              <Icon path={icons.words} />
              <span className={text}>{t(glass ? 'Recovery words' : 'Export recovery phrase')}</span>
              <Chevron />
            </button>
            {props.onExit && (
              <button className={line} disabled={props.busy} onClick={props.onExit}>
                <Icon path={icons.exit} />
                <span className={text}>
                  {t(glass ? 'Open in another app' : 'Open your wallet outside DFX')}
                  <small className={sub}>
                    {t(glass ? 'With your 12 words, also without DFX' : 'Standard wallets and watch-only')}
                  </small>
                </span>
                <Chevron />
              </button>
            )}
          </div>
          {props.exportClient && (
            <div className={glass ? 'px-4 pb-3 pt-2' : 'mt-3'}>
              <PasskeyCoinTrackingExport client={props.exportClient} />
            </div>
          )}
        </SettingsGroup>
        <SettingsGroup
          id="passkey-settings-help"
          title={t('Help')}
          toggle={grouped || glass ? toggleOf('help') : undefined}
          fold={
            glass
              ? {
                  icon: icons.support,
                  sub: props.emailAccount
                    ? `${t('Reload data')}, ${t('Record a diagnostic')}`
                    : t('Reload, check the passkey, diagnostic'),
                }
              : undefined
          }
          className={card}
        >
          <button className={line} aria-label={t('Reload data')} disabled={props.busy} onClick={props.onRefresh}>
            <Icon path={icons.refresh} />
            <span className={text}>
              {t('Reload data')}
              {refreshResult && (
                <small role="status" className="mt-1 block text-sm font-semibold leading-[1.43] text-dfxGreen-300">
                  {props.note}
                </small>
              )}
            </span>
            <Chevron />
          </button>
          {!props.emailAccount && (
            <button
              className={line}
              aria-label={t('Check passkey status')}
              disabled={props.busy}
              onClick={props.onStatus}
            >
              <Icon path={icons.status} />
              <span className={text}>
                {t('Check passkey status')}
                {statusResult && (
                  <small role="status" className="mt-1 block text-sm font-semibold leading-[1.43] text-dfxGreen-300">
                    {props.note}
                  </small>
                )}
              </span>
              <Chevron />
            </button>
          )}
          <button
            className={line}
            aria-label={t('Record a diagnostic')}
            disabled={props.busy}
            onClick={props.onDiagnostics}
          >
            <Icon path={icons.diagnostic} />
            <span className={text}>
              {t('Record a diagnostic')}
              {diagnosticsResult && (
                <small role="status" className="mt-1 block text-sm font-semibold leading-[1.43] text-dfxGreen-300">
                  {t('Diagnostic recorded.')}
                </small>
              )}
            </span>
            <Chevron />
          </button>
          {!props.emailAccount && (
            <button
              className={line}
              aria-label={t('Use another passkey')}
              disabled={props.busy}
              onClick={props.onAnotherPasskey}
            >
              <Icon path={icons.another} />
              <span className={text}>
                {t('Use another passkey')}
                <small className={sub}>{t('You will sign in again')}</small>
              </span>
              <Chevron />
            </button>
          )}
        </SettingsGroup>
      </Folds>
      {/* The danger zone stays the last group and is closed each time the sheet opens: blocking needs a second step.
          An e-mail account has no passkey to block, and the group then holds no entry and is not shown. */}
      {!props.emailAccount && (
        <Folds glass={glass !== null}>
          <SettingsGroup
            id="passkey-settings-danger"
            title={t('Danger zone')}
            toggle={toggleOf('danger')}
            fold={glass ? { icon: icons.danger, sub: t('Block passkey'), danger: true } : undefined}
            className={card}
          >
            <button className={`${line} text-dfxRedBlue-400`} disabled={props.busy} onClick={props.onRevoke}>
              <Icon path={icons.revoke} danger />
              <span className={text}>
                {t('Block passkey')}
                {glass && <small className={sub}>{t('This passkey then no longer opens your wallet')}</small>}
              </span>
              <Chevron />
            </button>
          </SettingsGroup>
        </Folds>
      )}
      {/* Owner order of 2026-12-15: Sign out is a tile of its own at the very bottom, outside every group. */}
      {glass ? (
        <button
          className="passkey-settings-signout mt-7 flex min-h-[52px] w-full items-center justify-center gap-2 border-0 px-4 text-base font-semibold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2"
          disabled={props.busy}
          onClick={props.onSignOut}
        >
          <Glyph path={icons.signOut} />
          {t('Sign out')}
        </button>
      ) : (
        <div className={`${card} mt-6`}>
          <button className={row} aria-label={t('Sign out')} disabled={props.busy} onClick={props.onSignOut}>
            <Icon path={icons.signOut} />
            <span className={text}>
              {t('Sign out')}
              <small className={sub}>
                {t(
                  props.emailAccount
                    ? 'Locks the wallet. Your e-mail address and password open it again.'
                    : 'Locks the wallet. Your passkey opens it again.',
                )}
              </small>
            </span>
            <Chevron />
          </button>
        </div>
      )}
    </PasskeySheet>
  );
}
