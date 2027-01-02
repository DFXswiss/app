import type { Feature } from '../../../config/feature-flags';

// The passkey wallet lives under /wallet. Each Receive and Send entry is its own page with its own
// route, so browser back/forward and a reload land on the same page. Further wallet pages join
// WALLET_ROUTES below and App.tsx the same way.
export type WalletPage =
  | 'home'
  | 'receive'
  | 'receive-address'
  | 'receive-choice'
  | 'buy'
  | 'send'
  | 'send-address'
  | 'send-choice'
  | 'sell'
  | 'contacts'
  | 'swap'
  | 'ultra'
  | 'wallets'
  | 'words'
  | 'exit'
  | 'revoke'
  | 'referral'
  | 'support'
  | 'support-new'
  | 'support-ticket'
  | 'kyc';

export type WalletSubpage = Exclude<WalletPage, 'home'>;

export const WALLET_ROOT = '/wallet';

export const WALLET_PATHS: Record<WalletPage, string> = {
  home: WALLET_ROOT,
  receive: `${WALLET_ROOT}/receive`,
  'receive-address': `${WALLET_ROOT}/receive/address`,
  // The selections behind Receive and Send of the glass design, behind the switch `walletGlassDesign`: App.tsx answers
  // 404 for them when the switch is off.
  'receive-choice': `${WALLET_ROOT}/receive/choice`,
  'send-choice': `${WALLET_ROOT}/send/choice`,
  buy: `${WALLET_ROOT}/buy`,
  send: `${WALLET_ROOT}/send`,
  'send-address': `${WALLET_ROOT}/send/address`,
  sell: `${WALLET_ROOT}/sell`,
  // The contact book, in both designs. The app has no switch for it: the desk follows wallet-api's
  // `features.contactEvents` and leads to the wallet home while wallet-api does not offer it. The path never names a
  // contact.
  contacts: `${WALLET_ROOT}/contacts`,
  // The swap through DFX. Whether the page exists says wallet-api alone (feature `dfxSwap` of its config and the pairs
  // it names, passkey-swap.ts): without a pair the desk leads to /wallet.
  swap: `${WALLET_ROOT}/swap`,
  // DFX Ultra, behind the switch `ultra` (src/config/features/): App.tsx answers 404 for it when the switch is off.
  ultra: `${WALLET_ROOT}/ultra`,
  // The entries of the settings that are pages of their own in the glass design (switch `walletGlassDesign`, App.tsx
  // answers 404 for them when it is off): the wallets, the recovery words, the wallet in another app, blocking the
  // passkey. Without the glass design they are sheets over /wallet.
  wallets: `${WALLET_ROOT}/wallets`,
  words: `${WALLET_ROOT}/words`,
  exit: `${WALLET_ROOT}/other-app`,
  revoke: `${WALLET_ROOT}/block-passkey`,
  // The DFX referral link and invitations (the referral and recommendation system of /account), behind the switch
  // `walletReferral`: App.tsx answers 404 for it when the switch is off.
  referral: `${WALLET_ROOT}/referral`,
  // Support tickets, behind the switch `walletSupport` (src/config/features/): App.tsx answers 404 for them when the
  // switch is off. The chat names no ticket: the chosen ticket lives only in the memory of the page.
  support: `${WALLET_ROOT}/support`,
  'support-new': `${WALLET_ROOT}/support/new`,
  'support-ticket': `${WALLET_ROOT}/support/ticket`,
  // Identity verification (the app's KYC flow framed by the wallet), behind the switch `walletKyc`: App.tsx answers
  // 404 for it when the switch is off. The page that opened it is its return target (walletKycPath).
  kyc: `${WALLET_ROOT}/kyc`,
};

// Back on a page returns to this one: the QR or camera page for an address page and for Buy (opened from Receive) and
// Sell (opened from Send), /wallet for those pages. The KYC page returns to the page named in its URL (walletKycReturn)
// and only without one to /wallet. The glass design puts a selection
// in between (GLASS_CHOICE).
export const WALLET_PARENT: Record<WalletSubpage, WalletPage> = {
  receive: 'home',
  'receive-address': 'receive',
  'receive-choice': 'home',
  buy: 'receive',
  send: 'home',
  'send-address': 'send',
  'send-choice': 'home',
  sell: 'send',
  contacts: 'home',
  swap: 'home',
  ultra: 'home',
  wallets: 'home',
  words: 'home',
  exit: 'home',
  revoke: 'home',
  referral: 'home',
  support: 'home',
  'support-new': 'support',
  'support-ticket': 'support',
  kyc: 'home',
};

// The visible heading and the document title of each page (English source, translated on screen).
export const WALLET_TITLES: Record<WalletSubpage, string> = {
  receive: 'Receive',
  'receive-address': 'Receive Bitcoin to my address',
  'receive-choice': 'Receive',
  buy: 'Buy',
  send: 'Send',
  'send-address': 'Send Bitcoin to an address',
  'send-choice': 'Send',
  sell: 'Sell',
  contacts: 'Contacts',
  swap: 'Swap',
  ultra: 'DFX Ultra',
  wallets: 'Wallets',
  words: 'Recovery words',
  exit: 'Open in another app',
  revoke: 'Block passkey',
  referral: 'Recommendations',
  support: 'Support',
  'support-new': 'Create ticket',
  // The chat names its ticket's type in the bar once it is loaded (the page reports it); until then this.
  'support-ticket': 'Support ticket',
  kyc: 'Verify identity',
};

// The glass design calls the address pages by their action alone, as the selection that opens them does.
export function walletTitle(page: WalletSubpage, glass: boolean): string {
  if (glass && page === 'receive-address') return WALLET_TITLES.receive;
  if (glass && page === 'send-address') return WALLET_TITLES.send;
  return WALLET_TITLES[page];
}

// The query parameter of /wallet/kyc that names the wallet page to return to (`?return=buy`). It is part of the URL,
// so a reload, the link of the confirmation mail (the contact step sends this URL as its return page) and browser
// history keep it.
export const WALLET_KYC_RETURN = 'return';

// /wallet/kyc with the page that opens it as its return target. The KYC page itself is no return target.
export function walletKycPath(from: WalletPage): string {
  const target = from === 'kyc' ? 'home' : from;
  return `${WALLET_PATHS.kyc}?${new URLSearchParams({ [WALLET_KYC_RETURN]: target })}`;
}

// The switch of each wallet page that has one (src/config/features/): App.tsx answers 404 for the page while it is off.
// This file names the switches only and reads no configuration, so scripts can load it without the app's build (the
// import of the switch names is a type only, which Node and the build drop). The names are typed against the switch
// list (Feature of feature-flags.ts), so a renamed or removed switch fails the type check instead of counting as off.
export const WALLET_PAGE_SWITCHES: Partial<Record<WalletPage, Feature>> = {
  'receive-choice': 'walletGlassDesign',
  'send-choice': 'walletGlassDesign',
  wallets: 'walletGlassDesign',
  words: 'walletGlassDesign',
  exit: 'walletGlassDesign',
  revoke: 'walletGlassDesign',
  ultra: 'ultra',
  referral: 'walletReferral',
  support: 'walletSupport',
  'support-new': 'walletSupport',
  'support-ticket': 'walletSupport',
  kyc: 'walletKyc',
};

// Whether a switch is on; the app passes its feature configuration (passkey-desk.tsx), the default counts every one on.
export type WalletSwitchOn = (name: Feature) => boolean;
const everySwitchOn: WalletSwitchOn = () => true;

// The return target of /wallet/kyc from its search: a wallet page other than the KYC page itself whose switch is on,
// else /wallet. Only the names of WALLET_PATHS count, so the parameter can never lead outside the wallet, and a page
// whose switch is off (which answers like an unknown path) is never the way back.
export function walletKycReturn(search: string, isOn: WalletSwitchOn = everySwitchOn): WalletPage {
  const value = new URLSearchParams(search).get(WALLET_KYC_RETURN);
  const page = (Object.keys(WALLET_PATHS) as WalletPage[]).find((name) => name === value);
  if (page === undefined || page === 'kyc') return 'home';
  const name = WALLET_PAGE_SWITCHES[page];
  return name === undefined || isOn(name) ? page : 'home';
}

// The pages the settings open in the glass design. Back leads from each to the settings, open again over the wallet home.
// Support joins them only when the settings opened it (passkey-desk.tsx).
export type SettingsPage = 'wallets' | 'words' | 'exit' | 'revoke';
const SETTINGS_PAGES: readonly string[] = ['wallets', 'words', 'exit', 'revoke'];
const FROM_SETTINGS: readonly string[] = [...SETTINGS_PAGES, 'referral', 'ultra'];

export function isSettingsPage(page: string): page is SettingsPage {
  return SETTINGS_PAGES.includes(page);
}

export function opensFromSettings(page: WalletPage): boolean {
  return FROM_SETTINGS.includes(page);
}

// The pages the selections of the glass design open.
const GLASS_CHOICE: Partial<Record<WalletSubpage, 'receive-choice' | 'send-choice'>> = {
  receive: 'receive-choice',
  buy: 'receive-choice',
  send: 'send-choice',
  'send-address': 'send-choice',
  sell: 'send-choice',
};

// The page Back of a subpage returns to: the return target of the KYC page, the fixed parent of every other page. In the
// glass design (`glass`) Buy, Sell and the send form belong to the selection that opens them.
export function walletParent(
  page: WalletSubpage,
  search: string,
  isOn: WalletSwitchOn = everySwitchOn,
  glass = false,
): WalletPage {
  if (page === 'kyc') return walletKycReturn(search, isOn);
  const choice = glass && page !== 'receive' && page !== 'send' ? GLASS_CHOICE[page] : undefined;
  return choice ?? WALLET_PARENT[page];
}

// One passkey history entry. HomeScreen keeps the wallet unlock flow on this URL.
const WALLET_TX_PREFIX = `${WALLET_ROOT}/tx/`;
export const WALLET_TX_ROUTE = `${WALLET_TX_PREFIX}:txid`;

// The details page of one asset: its price, chart and position (passkey-asset-details.tsx). HomeScreen keeps the wallet
// unlock flow on this URL. The parameter is wallet-api's asset key (`BTC`, `test:BTC`, `USDC.e`): opaque, upper and lower
// case included.
const WALLET_ASSET_PREFIX = `${WALLET_ROOT}/asset/`;
export const WALLET_ASSET_ROUTE = `${WALLET_ASSET_PREFIX}:asset`;

export function walletAssetPath(asset: string): string {
  return `${WALLET_ASSET_PREFIX}${encodeURIComponent(asset)}`;
}

// The direct entry for a new wallet (switch walletNewEntry, App.tsx answers 404 for it while the switch is off): it
// opens the welcome step of a new wallet at once, with or without ?invite=, and asks for no passkey before the
// customer creates the wallet. It is no page of the desk: walletPage() gives the wallet home for it.
export const WALLET_NEW = `${WALLET_ROOT}/new`;

// Every route of the passkey wallet. App.tsx declares each of these paths literally (the full-stack
// route-coverage gate reads it statically); app-routes.test.tsx checks that both lists stay equal, and
// isWalletPath (and with it getMode) accepts exactly these routes.
export const WALLET_ROUTES: string[] = [
  ...Object.values(WALLET_PATHS),
  WALLET_NEW,
  WALLET_TX_ROUTE,
  WALLET_ASSET_ROUTE,
];

// The order page of the EUR and CHF balances (fiat-balance.screen.tsx, no app switch): a wallet page with a
// screen of its own, so the wallet's orders never leave /wallet. It is no page of the desk: App.tsx declares it with
// its own element, and isWalletPath does not count it.
export const WALLET_FIAT_BALANCE = `${WALLET_ROOT}/fiat-balance`;

// Wallet routes with a screen of their own instead of HomeScreen; App.tsx declares each literally, like WALLET_ROUTES.
export const WALLET_SCREEN_ROUTES: string[] = [WALLET_FIAT_BALANCE];

function trimSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

// The router matches paths case-insensitively (/Wallet opens the wallet route), so the wallet does too.
function findPage(path: string): WalletPage | undefined {
  const lower = path.toLowerCase();
  return (Object.keys(WALLET_PATHS) as WalletPage[]).find((page) => WALLET_PATHS[page] === lower);
}

// A path below `prefix` with one non-empty segment and an optional trailing slash. The prefix matches in any case, like
// the router; the segment keeps its own.
function hasOneSegment(pathname: string, prefix: string): boolean {
  const path = trimSlash(pathname);
  if (!path.toLowerCase().startsWith(prefix)) return false;
  const segment = path.slice(prefix.length);
  return segment.length > 0 && !segment.includes('/');
}

// /wallet/tx/:txid
export function isWalletTxPath(pathname: string): boolean {
  return hasOneSegment(pathname, WALLET_TX_PREFIX);
}

// /wallet/asset/:asset
export function isWalletAssetPath(pathname: string): boolean {
  return hasOneSegment(pathname, WALLET_ASSET_PREFIX);
}

// /wallet/new, with or without a trailing slash and in any letter case, like the router.
export function isWalletNewPath(pathname: string): boolean {
  return trimSlash(pathname).toLowerCase() === WALLET_NEW;
}

// /wallet itself, with or without a trailing slash and in any letter case, like the router.
export function isWalletRootPath(pathname: string): boolean {
  return trimSlash(pathname).toLowerCase() === WALLET_ROOT;
}

// True exactly for the routes in WALLET_ROUTES (each with or without a trailing slash).
export function isWalletPath(pathname: string): boolean {
  return (
    findPage(trimSlash(pathname)) !== undefined ||
    isWalletNewPath(pathname) ||
    isWalletTxPath(pathname) ||
    isWalletAssetPath(pathname)
  );
}

// Every path at or below /wallet, known route or not, matched like the router (case-insensitive). The wallet is a
// product of its own: on these paths the app shows no way into the main app (header, menu, home grid, Support).
export function isWalletArea(pathname: string): boolean {
  const path = trimSlash(pathname.toLowerCase());
  return path === WALLET_ROOT || path.startsWith(`${WALLET_ROOT}/`);
}

// The page a wallet path shows; a path this table does not know (a transaction or asset page) is the wallet home.
export function walletPage(pathname: string): WalletPage {
  return findPage(trimSlash(pathname)) ?? 'home';
}

// Navigation state: the path of the page that opened this one. Back walks history only when that path
// is the parent, so it can never land on a screen outside the wallet.
export interface WalletNavigationState {
  walletParent?: string;
}

const CONTACTS_OPENERS: readonly WalletPage[] = ['home', 'send', 'send-address', 'send-choice'];

// `search`: the search of the page, for the return target of the KYC page (walletParent). `glass`: the glass design
// reads the parent like the router (trailing slash, letter case) and takes the wallet home and the selection as a parent
// of every page the selection opens.
export function openedFromParent(
  state: unknown,
  page: WalletSubpage,
  search = '',
  isOn: WalletSwitchOn = everySwitchOn,
  glass = false,
): boolean {
  if (typeof state !== 'object' || state === null) return false;
  const parent = (state as WalletNavigationState).walletParent;
  // The contact book opens from the settings of the wallet home, the selection behind Send and the send page: Back
  // returns to each of them.
  if (page === 'contacts') return CONTACTS_OPENERS.some((opener) => WALLET_PATHS[opener] === parent);
  const target = walletParent(page, search, isOn, glass);
  if (!glass) return parent === WALLET_PATHS[target];
  if (typeof parent !== 'string') return false;
  const from = findPage(trimSlash(parent));
  // Two pages of the settings lead to the recovery words, before a block and for another app: Back returns to them.
  if (page === 'words' && (from === 'revoke' || from === 'exit')) return true;
  const choice = GLASS_CHOICE[page];
  return from === target || (choice !== undefined && (from === 'home' || from === choice));
}
