import dev from './features/dev.json';
import loc from './features/loc.json';
import prd from './features/prd.json';
import stg from './features/stg.json';
import test from './features/test.json';

// Feature switches, one versioned file per environment in src/config/features/. The values live only in
// those files: no env var or remote setting sets a switch, so changing one needs a reviewed PR and a
// redeploy. The build only chooses the file (REACT_APP_FEATURE_ENV, set by scripts/build.sh and
// scripts/build-widget.sh; the visual gate and the full-stack harness images set `test`, the tests' own switch
// set). Without it only a development run or Jest
// (NODE_ENV development or test: npm start, Jest) uses loc; every other build, for example an app that
// bundles this package, uses prd, so no build ships a feature that is only on locally. Every file defines
// every switch as true or false and nothing else: a missing, unknown or non-boolean switch fails the type
// check of the build and the Jest suite, and the app refuses to load such a file. Code reads a switch only
// through FeatureFlags below, never a file directly. Where the switch of a feature that spans the DFX API and
// the app lives says the A38 method (https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches);
// for example, the invitation flow reads GET auth/invite/config (src/util/invite-switches.ts).
export const FEATURE_FLAG_NAMES = [
  'serviceNotice', // service notice banner (on /sell and /swap only) — remove when the old deposit addresses need no warning
  'passwordWallet', // passkey wallet: a passkey without PRF opens the wallet with a personal password (wallet-api passwordWallet)
  'walletManagement', // passkey wallet: wallet list and import of addresses, xpubs and private keys (wallet-api walletManagement)
  'walletBusinessHistory', // passkey wallet: merged business history of wallet-api, its detail page, receipts and CoinTracking
  'debugQuery', // staff page /support/debug: structured queries to POST /v1/support/debug; off means no route and no sitemap entry
  'pwaAppShell', // installable app: service worker for the static app shell, no input zoom on iOS (src/pwa/)
  'ultra', // DFX Ultra in the passkey wallet: the route /wallet/ultra and its Settings entry
  'walletExit', // passkey wallet settings: "Open your wallet outside DFX" (M-04); off means no row, no sheet and no page
  'hardwareWallets', // Ledger, Trezor and BitBox02 accounts in the wallet (/wallet/hardware): route, menu entry and requests
  'walletCreateOnError', // passkey login: "Create a new wallet" on the error card of a failed login; off means only Try again
  'walletReload', // passkey wallet: a page reload keeps the open wallet while its session is valid (wallet-api sessionReloadSecret)
  'walletPasskeyOnOpen', // passkey wallet: every opening of the app or website asks for the passkey; only a reload of the same tab keeps it open
  'realunitCustomerExport', // RealUnit dashboard: the customer export for HubSpot on /realunit/compliance; off means no panel
  'internalPages', // the staff pages, every route behind HardwareKeyGate but /hardware-key/approve (src/config/internal-pages.ts); off means 404 and no link or redirect to them
  'walletTradePages', // passkey wallet: Bank purchase and To bank open /wallet/buy and /wallet/sell; off means the hand-off to /buy and /sell
  'walletBuyFlow', // with walletTradePages: /wallet/buy is the wallet's own two-step bank purchase; off means the app's buy form in the page
  'walletSellFlow', // with walletTradePages: /wallet/sell is the wallet's own two-step bank sale; off means the app's sell form in the page
  'walletFiatValues', // passkey wallet send flow: values in the display currency from wallet-api (its feature fiatValues)
  'walletCustomFee', // passkey wallet "Check the payment": a fourth fee option Custom with a sat/vB field (wallet-api customFeeRate)
  'walletUltraFee', // passkey wallet "Check the payment": Ultra (wallet-api nextBlock), Fast preselected, no Slow, a warning for a high custom fee
  'walletBtcAmount', // passkey wallet send: the amount in BTC (default) or sats with a unit switch; off means sats only
  'walletFiatAmount', // with walletBtcAmount and walletFiatValues: the unit switch also offers CHF, EUR and USD; off means BTC and sats only
  'languageFromAccount', // app language: the visit's lang, else the signed-in DFX account's, else the browser's; nothing stored on the device
  'walletBitcoinCancel', // passkey wallet: Cancel payment of an unconfirmed outgoing payment (wallet-api bitcoinCancel); off means no entry and no request
  'walletDataCentral', // passkey wallet: wallet names and display currency on wallet-api (walletNames, walletSettings), none on the device
  'walletSeedImport', // passkey wallet: imported BIP39 seeds (M-03 part B, wallet-api imported-seeds); off means no Settings row, no sheet and no request
  'walletOfflineView', // passkey wallet: offline, the last synced state read-only with "Last synchronized on"; off keeps nothing
  'walletOpaqueTxIds', // passkey wallet: a transaction opens as /wallet/tx/<opaque history id>, never with its txid (wallet-api opaqueHistoryIds)
  'lastPasskeyWarning', // passkey wallet: the block sheet warns for the last passkey and sends confirmLast (M-05)
  'optionalMails', // Emails section of /settings (GET/PUT /v1/mailPreference) — needs the backend endpoint deployed
  'complianceCustomerBankData', // compliance BankData Review: approve or reject a customer-entered bank data row without status
  'walletEntryPoints', // passkey wallet entry points (menu Wallet, home Wallet tile, DFX Wallet and passkey login tiles) without ?feature=Passkey
  'walletLiveUpdates', // passkey wallet: new events show at once (wallet-api event stream liveUpdates), refresh on focus; off means no stream and no refresh
  'buyPriceEstimate', // buy page: a quote refused until verification still shows amount, rate and fees (standard fee, PUT /v1/buy/quote)
  'walletPullToRefresh', // passkey wallet home of the installed app: a reload button and pull down to reload; off means neither
  'walletAssetIcons', // passkey wallet "Your assets": the asset's icon in its row and in place of the label over its address, no subtitle that repeats the name
  'walletOnchainIcon', // passkey wallet: a small chain icon marks on-chain addresses and transactions; off means no icon
  'walletSettingsGroups', // passkey wallet settings: Security and Help collapsed like Export and the danger zone, and the FAQ row of Support unless walletSupport shows Contact support; off means open groups and no FAQ row
  'walletPasskeyTilePrompt', // no effect any more: the Passkey tile of /login opens /login/passkey (order of 2026-12-26); taking the switch out needs an order
  'rootLoginRedirect', // app root: bare / opens /login signed out or /account signed in; home remains for embedded/frame, a query, a launch begun with a query, Back from /login, /login/wallet or /connect, or a redirect target
  'walletLoginResilience', // wallet login: the browser wallet screen (EIP-6963 choice, the chosen wallet kept for the tab, bounded phases, cancel, retry) and the bounded, cancel-safe connect path of every other wallet; off means the earlier screens and path
  'walletLoginMetrics', // with walletLoginResilience: one privacy-safe outcome record per login attempt to POST /v1/telemetry/wallet-login; off means no request
  'walletNewEntry', // passkey wallet: /wallet/new (optionally ?invite=) opens the welcome step of a new wallet without a login first; off means no route
  'agentWalletLogin', // Standalone DFX login with an Ed25519 key pair (/login/key-pair), DEV only (agent-environment.ts)
  'walletExpertMode', // passkey wallet settings: Expert mode with a Mainnet/Testnet choice (wallet-api settings; offered only while wallet-api offers a network of Testnet), one receive flow for every network; off means the wallet as before
  'walletReferral', // passkey wallet: the DFX referral link and invitations on /wallet/referral with its Settings row; off means no row, no route and no request
  'complianceBankDataReReview', // compliance BankData Review: "Erneut prüfen" sends a rejected bank data row back to ManualReview; off means no list of rejected rows and no request
  'walletSupport', // passkey wallet: support tickets on /wallet/support (list, new ticket, chat) from Settings; off means 404, no entry and no request
  'walletGlassDesign', // standalone passkey wallet: the glass design of /wallet with its own pages (selections, wallets, recovery words, other app, block passkey); off keeps the existing design, 404 for those pages
  'walletKyc', // passkey wallet: identity verification on the wallet's own page /wallet/kyc (the app's KYC flow); off means no route
  'sparPlaceDetails', // SPAR map on /pl: places by shopType with address and description; off means places by shopName with name and category only
  'paymentPageQrByDevice', // payment page /pl: large QR code on a desktop, wallet choice on a phone or tablet, displayQr forces the QR code; off means displayQr alone decides
  'invoicePayerMode', // /invoice with `pay`: the page for the person who pays an invoice; off means `pay` is ignored and the page stays the merchant's
] as const;

export type Feature = (typeof FEATURE_FLAG_NAMES)[number];

export type FeatureFlagSet = Record<Feature, boolean>;

// `test` is no environment that ships: it is the switch set of the end-to-end, visual and full-stack builds
// (features/test.json, every switch on), owned by those tests, so a change of dev.json, stg.json, prd.json or
// loc.json changes none of them. scripts/build.sh and scripts/build-widget.sh never select it.
export type FeatureEnvironment = 'dev' | 'stg' | 'prd' | 'loc' | 'test';

// A file with a switch that is not in FEATURE_FLAG_NAMES fails the type check here, like one that lacks a switch.
export function exactFeatureFlags<T extends FeatureFlagSet>(
  config: T & Record<Exclude<keyof T, Feature>, never>,
): FeatureFlagSet {
  return config;
}

export const FEATURE_CONFIG: Readonly<Record<FeatureEnvironment, FeatureFlagSet>> = {
  dev: exactFeatureFlags(dev),
  stg: exactFeatureFlags(stg),
  prd: exactFeatureFlags(prd),
  loc: exactFeatureFlags(loc),
  test: exactFeatureFlags(test),
};

export function featureEnvironment(
  value: string | undefined,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): FeatureEnvironment {
  if (value === undefined || value === '') return nodeEnv === 'development' || nodeEnv === 'test' ? 'loc' : 'prd';
  if (Object.prototype.hasOwnProperty.call(FEATURE_CONFIG, value)) return value as FeatureEnvironment;
  throw new Error(`Unknown feature environment "${value}"`);
}

export function checkedFeatureFlags(environment: string, config: unknown): FeatureFlagSet {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Error(`Feature configuration of ${environment} is not an object`);
  }
  const entries = config as Record<string, unknown>;
  for (const name of Object.keys(entries)) {
    if (!(FEATURE_FLAG_NAMES as readonly string[]).includes(name)) {
      throw new Error(`Feature configuration of ${environment} has the unknown switch ${name}`);
    }
  }
  for (const name of FEATURE_FLAG_NAMES) {
    if (typeof entries[name] !== 'boolean') {
      throw new Error(`Feature configuration of ${environment} does not set ${name} to true or false`);
    }
  }
  return { ...(entries as FeatureFlagSet) };
}

export const FEATURE_ENVIRONMENT: FeatureEnvironment = featureEnvironment(process.env.REACT_APP_FEATURE_ENV);

// A copy, so a test that switches a flag never changes the configuration of an environment.
export const FeatureFlags: FeatureFlagSet = checkedFeatureFlags(
  FEATURE_ENVIRONMENT,
  FEATURE_CONFIG[FEATURE_ENVIRONMENT],
);

// /wallet/buy is the wallet's own two-step bank purchase: walletBuyFlow counts only with walletTradePages, without
// which the wallet hands the purchase off to /buy. The one predicate for the fitted page (passkey-desk.tsx), the frame
// of its sign-in states and its form (wallet-trade.tsx).
//
// `window.__dfxWalletBuyFlowOff` switches `walletBuyFlow` off at runtime, never on: it is read only in a development
// build and in a build of the test switch set (test.json), which no deploy builds, so the visual gate and the
// full-stack harness can show /wallet/buy as it is with the switch off (the app's buy form in the wallet's page), as
// `window.__dfxWalletEntryPointsOff` does for `walletEntryPoints` (src/hooks/feature-flag.hook.ts). A shipped build
// (dev, stg, prd) ignores it.
declare global {
  interface Window {
    __dfxWalletBuyFlowOff?: boolean;
  }
}

export function walletBuyFlowOn(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  environment: string = FEATURE_ENVIRONMENT,
): boolean {
  if (!FeatureFlags.walletTradePages || !FeatureFlags.walletBuyFlow) return false;
  const overridable = nodeEnv !== 'production' || environment === 'test';
  return !(overridable && typeof window !== 'undefined' && window.__dfxWalletBuyFlowOff === true);
}
