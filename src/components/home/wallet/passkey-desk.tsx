import {
  isWalletNetworkEnabled,
  walletNetworkAvailability,
  type WalletBitcoinOutgoing,
  type WalletEvmNetworkId,
  type WalletNetworkAvailability,
  type WalletNetworkId,
} from '@dfx.swiss/core';
import { useWalletApi } from '@dfx.swiss/react';
import type { WalletAssetRegistry, WalletPortfolio, WalletPortfolioHistory } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner, StyledVerticalStack } from '@dfx.swiss/react-components';
import { checkPasskeyPlatform, passkeyDiagnostic, type KeyRing, type PlatformReport } from '@dfx.swiss/wallet';
import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
  type JSX,
} from 'react';
import { useLocation } from 'react-router-dom';
import { FEATURE_ENVIRONMENT, FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useNavigation } from '../../../hooks/navigation.hook';
import PasskeyActionChoice, { type ActionChoice } from './passkey-action-choice';
import PasskeyAssetList, { type AssetAddresses } from './passkey-asset-list';
import PasskeyBalanceChart from './passkey-balance-chart';
import {
  answeredReceiveIndex,
  bitcoinBlockchain,
  bitcoinLabel,
  historyItems,
  opaqueTxLinks,
  txPageId,
  walletTxPath,
  type PasskeyBitcoinBlockchain,
  type PasskeyBitcoinNetwork,
} from './passkey-bitcoin';
import {
  DISPLAY_VERSION,
  LAST_SYNCED,
  OFFLINE_HINT,
  displayHoldings,
  displayHistoryRows,
  formatSyncedTime,
  isOnline,
  showWalletDisplay,
  shownDisplay,
  unreachableError,
  useOnline,
  useWalletDisplay,
  type ShownHistoryList,
  type WalletDisplay,
  type WalletDisplayHistory,
} from './passkey-offline';
import { historyWithPayments, outgoingOfHistoryRow, pendingBitcoinRow, shownOutgoing } from './passkey-outgoing';
import {
  accountNews,
  liveReadRefused,
  liveRetryDelay,
  liveVersionPolled,
  noteNews,
  useLiveVersion,
} from './passkey-live';
import { followWalletConfig } from './passkey-speed-up-state';
import {
  DEFAULT_PERIOD,
  chartCacheKey,
  clearChartCache,
  loadWalletChart,
  readChartCache,
  writeChartCache,
  type WalletChart,
  type WalletPeriod,
} from './passkey-chart';
import { chooseContact, forgetChosenContact, type ChosenContact } from './passkey-contact-choice';
import { PasskeyContactSaving } from './passkey-contact-save';
import PasskeySaveSparkContact from './passkey-contact-spark';
import PasskeyContacts from './passkey-contacts';
import { contactBookOffered } from './passkey-contacts-api';
import { useShownContact } from './passkey-contacts-reading';
import { accountQuestion, needsAccountQuestion, type AccountQuestion } from './passkey-account-question';
import PasskeyAccountQuestionSheet from './passkey-account-question-sheet';
import {
  DfxAddRefused,
  DfxReplaceNotConfirmed,
  evmLogin,
  usePasskeyDfxAccount,
  type EvmLogin,
} from './passkey-dfx-account';
import { walletEmpty } from './passkey-empty-wallet';
import { lastUnshownErrorCode, resetUnshownErrorCode } from './passkey-error-text';
import { evmNetworksOf, evmSimulated, PasskeyEvmReceive, PasskeyEvmWarning } from './passkey-evm-receive';
import { confirmEvmAddress, noteSignInSync, useEvmRegistration } from './passkey-evm-registration';
import { exitDetails, type ExitDetails } from './passkey-exit';
import PasskeyExitSheet from './passkey-exit-sheet';
import PasskeyFiatBalances, {
  fiatOrderSearch,
  loadFiatBalances,
  type FiatPendingAction,
  type ShownFiatBalances,
} from './passkey-fiat-balances';
import { GlassDesignContext } from './passkey-glass/context';
import { renderBehind } from './passkey-glass/shown-choice';
import { isWalletFeatureEnabled } from './passkey-wallet-features';
import { passkeyExitGuideUrl } from './passkey-help-links';
import { PASSKEY_NOW_ONLY_ONE, passkeyLastCredential, passkeyMessage, walletEnvForHost } from './passkey-host';
import { PAYMENT_NOT_FINAL, prepareEnded, sendFailureText, sentNotFinal, walletAnswerText } from './passkey-submit';
import { PASSKEY_LOCKED, PASSKEY_PAYMENT_IN_FLIGHT, passkeyResubmit, passkeySend } from './passkey-payment';
import {
  FEATURE_DISABLED,
  clearPortfolioCache,
  holdingRows,
  portfolioErrorCode,
  historyKey,
  loadPortfolio,
  loadPortfolioHistory,
  readHistoryCache,
  readPortfolioCache,
  writeHistoryCache,
  writePortfolioCache,
  testHoldingRows,
  writeRegistryCache,
} from './passkey-portfolio';
import PasskeyPortfolioChart from './passkey-portfolio-chart';
import PasskeyPullIndicator from './passkey-pull-indicator';
import { usePullToRefresh, useStandaloneDisplay } from './passkey-pull-refresh';
import {
  fiatKey,
  formatWalletAmount,
  isWalletCurrency,
  readWalletCurrency,
  storeWalletCurrency,
  type WalletCurrency,
} from './passkey-price';
import { sendReview } from './passkey-send-review';
import { preloadSendGlass } from './passkey-send-views';
import { rememberWalletConfig } from './passkey-transaction-gate';
import { withPrepareFiat } from './passkey-fiat-value';
import { lockWallet } from './passkey-guard';
import { markWalletClosed } from './passkey-lock';
import { forgetWalletDisplay, keepWalletDisplay } from './passkey-reload';
import PasskeyRevokeSheet from './passkey-revoke-sheet';
import type { PasskeySale } from './passkey-sale';
import {
  clearDeskSendProgress,
  deskOutcomeBehindSale,
  getDeskSend,
  getOpenPasskey,
  keptSellPayment,
  keptSwapPayment,
  reserveDeskSend,
  sameSession,
  setOpenPasskey,
  settleDeskSend,
  submittedPayment,
  subscribeDeskSend,
  subscribeOpenPasskey,
  updateOpenPasskey,
  wipeImports,
  withDeskRevocation,
  type OpenPasskey,
} from './passkey-session';
import { PasskeyPasswordSheet, passkeyPasswordError } from './passkey-password';
import PasskeySettingsSheet from './passkey-settings-sheet';
import { spendableSats } from './passkey-spendable';
import {
  PasskeySparkIncoming,
  PasskeySparkNotice,
  PasskeySparkScope,
  sparkNetworkFor,
  sparkOn,
  type SparkCompare,
  type SparkDestinationCheck,
} from './passkey-spark';
import PasskeySparkHistory from './passkey-spark-history';
import { askSparkOpenSends, PasskeySparkOpenHint, sparkOpenSendsAsked } from './passkey-spark-open';
import PasskeySparkReceive, { sparkReceiveMethods } from './passkey-spark-receive';
import { SPARK_COMPARING, sparkRefreshText } from './passkey-spark-refresh';
import PasskeyOpenCryptoPay, { OPEN_CRYPTO_PAY_FEATURE } from './passkey-open-crypto-pay';
import { openCryptoPayClient } from './passkey-open-crypto-pay-send';
import PasskeySparkSend from './passkey-spark-send';
import { SWAP_FEATURES, useSwapPairs, type SwapOrder, type SwapOrderRequest, type SwapPair } from './passkey-swap';
import {
  DangerNotice,
  keepsPayment,
  keptFailure,
  PasskeyReceivePanel,
  PasskeySendPanel,
  paymentErrorText,
  RECEIVE_FAMILIES,
  receiveAddress,
  type DerivedReceiveFamily,
  type ReceiveFamily,
  type ResubmitPayment,
  type SendPayment,
  type SendProgress,
  type SendResult,
  type SendReview,
} from './passkey-transfer';
import { knownBitcoinTx } from './passkey-tx-detail';
import type { KnownTransaction } from './passkey-tx-pending';
import PasskeyWalletActions, { WalletAction } from './passkey-wallet-actions';
import PasskeyWalletCard from './passkey-wallet-card';
import {
  GLASS_BANK_ICON,
  GLASS_BUY_ICON,
  GLASS_CONTACT_ICON,
  GLASS_RECEIVE_ICON,
  GLASS_SCAN_ICON,
  GLASS_SEND_ICON,
  SWAP_ICON,
} from './passkey-wallet-icons';
import { businessPending, knownEntry, type BusinessEntry } from './passkey-business';
import PasskeyBusinessHistory, { type HistoryPayments, useBusinessClient } from './passkey-business-history';
import {
  fiatAfterLinkSnapshot,
  linkAfterDfxLogin,
  subscribeFiatAfterLink,
  takeFiatAfterLink,
} from './passkey-login-link';
import type { HistoryFold } from './passkey-history-fold';
import PasskeyWalletHistory, { PasskeyHistory } from './passkey-wallet-history';
import { walletSupportEntryOn } from './passkey-support-switch';
import PasskeyUltra from './passkey-ultra';
import PasskeyWalletPage from './passkey-wallet-page';
import {
  openedFromParent,
  walletKycReturn,
  walletPage,
  walletParent,
  WALLET_FIAT_BALANCE,
  WALLET_KYC_RETURN,
  WALLET_PATHS,
  type WalletNavigationState,
  type WalletPage,
  type WalletSubpage,
  type WalletSwitchOn,
  walletTitle,
  isSettingsPage,
  opensFromSettings,
  type SettingsPage,
} from './passkey-wallet-routes';
import { SheetPageContext } from './passkey-sheet';
import { takeSettingsAsk } from './passkey-settings-return';
import PasskeyWalletsSheet from './passkey-wallets-sheet';
import PasskeyWordsSheet from './passkey-words-sheet';
import PasskeyImportsSheet, {
  attachImports,
  importPaymentInFlight,
  importPaymentsVersion,
  importsOnlyThisPasskeyOpens,
  subscribeImportPayments,
} from './passkey-imports-sheet';
import type { LightningAddressState } from './passkey-lightning-address';
import { createWalletClient, forgetSparkPayments, type MutinynetAccount, type WalletClient } from './wallet-client';
import {
  expertModeOn,
  hostedTestChain,
  MODE_LOADING,
  modeLoaded,
  modeReadFailed,
  modeReading,
  modeStateOf,
  knownNetwork,
  networksOf,
  NO_NETWORK,
  offeredMode,
  offersMode,
  sharesTestAsset,
  saveMode,
  shownMode,
  useModeState,
  type NetworkMode,
  type WalletNetwork,
} from './passkey-network-mode';
import {
  NETWORK_UNAVAILABLE,
  PasskeyNetworkReceive,
  PasskeyNetworkSend,
  TRADE_MAINNET_ONLY,
  type NetworkSources,
} from './passkey-network-receive';
import PasskeyTestnetAssets from './passkey-testnet-assets';

// The switches of the wallet pages as this build has them: the KYC page never returns to a page that is switched off.
const walletSwitchOn: WalletSwitchOn = (name) => FeatureFlags[name] === true;

// The desk action each page belongs to; coming back to /wallet focuses that action again.
const PAGE_ACTION: Partial<Record<WalletPage, WalletAction>> = {
  receive: 'Receive',
  'receive-address': 'Receive',
  'receive-choice': 'Receive',
  buy: 'Receive',
  send: 'Send',
  'send-address': 'Send',
  'send-choice': 'Send',
  sell: 'Send',
};

// Buy and sell are wallet pages of their own (/wallet/buy, /wallet/sell). Their DFX form comes from outside the wallet
// folder (`trade`), because it runs on the DFX API; the wallet signs in to DFX with its own login address first, so
// the form never shows or asks for a blockchain address.
export type TradePage = 'buy' | 'sell';
// blockchain: the DFX chain of the open wallet's network (BitcoinRegtest on a regtest wallet), so the form offers that
// chain's assets and quotes that chain's deposit address. onDone: the order is complete, back to the wallet. onBusy:
// the form runs a payment; the page holds its Back. onHolding: the form holds a transfer the customer may have paid
// already (the wallet's own bank purchase, from step 2 on); the page then stays in place of the offline view, and holds
// nothing else.
export interface WalletTradeActions {
  blockchain: PasskeyBitcoinBlockchain;
  onDone: () => void;
  onBusy: (busy: boolean) => void;
  onHolding: (holding: boolean) => void;
  // The wallet's EVM side, only while wallet-api enables the family `evm`; without it the forms offer Bitcoin alone.
  evm?: WalletTradeEvm;
}

// What a trade page needs of the wallet's EVM side: its own address, to which DFX delivers and with which it signs in
// to DFX (evmLogin of passkey-dfx-account.ts), and the networks wallet-api offers, by their DFX blockchain names.
export interface WalletTradeEvm extends EvmLogin {
  networks: string[];
  // DFX refused this session of the wallet as ended, or its account as merged, when the address was to be added: the
  // wallet signs in to DFX again at its next use of it, never while this page is still open.
  sessionEnded: (session: string) => void;
  // The wallet's own EVM payments. Without them the wallet can receive but not pay: the sale offers no EVM asset.
  payments?: WalletEvmPayments;
}

// An EVM asset as a payment names it: its network and its contract, null for the network's coin.
export interface WalletEvmAsset {
  network: string;
  contract: string | null;
}

export interface WalletEvmPayment extends WalletEvmAsset {
  to: string;
  // A decimal number in units of the asset.
  amount: string;
  sale?: PasskeySale;
}

// The wallet's EVM payments through wallet-api, which prepares and submits them; the device checks and signs.
export interface WalletEvmPayments {
  // What the wallet can spend of the asset, and whether the network's coin for the fee is missing. Undefined while the
  // wallet gives no answer.
  spendable: (asset: WalletEvmAsset) => Promise<{ amount: string; feeCoinMissing: boolean } | undefined>;
  // Both answer the transaction's id. A payment that failed after signing is submitted again as the same payment.
  send: (payment: WalletEvmPayment) => Promise<string>;
  resubmit: (failure: unknown) => Promise<string>;
  status: (txId: string) => Promise<WalletBitcoinOutgoing['status'] | undefined>;
}
export type WalletTradeSlot = (page: TradePage, actions: WalletTradeActions) => JSX.Element;

// The frame of the sign-in states of a trade page (waiting, failed with Try again, locked), handed in from outside the
// wallet folder like the form (`tradeFrame`, wallet-trade.tsx): the wallet's own bank purchase (switch walletBuyFlow)
// frames them like its own screen, the content on top and Try again pinned as the main button at the bottom. It answers
// undefined for a page it does not frame; the wallet then shows the states as they are.
// `testId` names the framed state as a whole.
// `waiting`: the page only waits (its text for a screen reader). The frame then shows the page's own form with
// placeholders for the values instead of `content`, which stays for a page whose frame could not be loaded.
export interface WalletTradeFrame {
  content: JSX.Element;
  waiting?: string;
  action?: { label: string; disabled: boolean; onClick: () => void };
  testId?: string;
}
export type WalletTradeFrameSlot = (
  page: TradePage | 'referral' | 'swap',
  frame: WalletTradeFrame,
) => JSX.Element | undefined;

// Whether a wallet page is the wallet's own bank purchase that fills the screen and never scrolls (passkey-fit-main),
// handed in from outside the wallet folder with the frame (`fitsTrade`, walletTradeFits of wallet-trade.tsx), so the
// page and the frame of its sign-in states follow one predicate. Without it no page is fitted.
export type WalletTradeFitSlot = (page: string) => boolean;

// The support pages (/wallet/support, /new, /ticket, switch walletSupport) come from outside the wallet folder as well
// (`support`), because they run on the DFX API; like a trade page each signs in with the wallet's own login address on
// arrival and shows its content only over that session.
export type SupportPage = 'support' | 'support-new' | 'support-ticket';
export interface WalletSupportActions {
  // The open wallet account: what the support pages keep in the page's memory belongs to it.
  account: string;
  // Opens a support page one step deeper; Back returns.
  open: (page: SupportPage) => void;
  // Puts a support page in the place of this one; `keepParent` keeps the way back of this one (the chat after the form
  // returns to the list).
  replace: (page: SupportPage, keepParent: boolean) => void;
  // Signs in to DFX again with the wallet's login address, also over its own session (after the merge of its account).
  // Over the DFX session of another account stored on this device it asks first; Cancel rejects and signs nothing in.
  renewSignIn: () => Promise<void>;
}
export type WalletSupportSlot = (page: SupportPage, actions: WalletSupportActions) => JSX.Element;

// /wallet/referral (switch walletReferral): the DFX referral link and invitations of the account page, framed like the
// trade forms and handed in from outside the wallet folder (`referral`), because they are data of the DFX account on
// the DFX API. It shows once the DFX session is the wallet's own, like a trade page, so it never shows another account.
export type WalletReferralSlot = () => JSX.Element;

// /wallet/kyc (switch walletKyc): the app's KYC flow, framed like the trade forms and handed in from outside the wallet
// folder (`kyc`), because it runs on the DFX API. It shows once the DFX session is the wallet's own, like a trade page.
// returnTo: the wallet page that opened it (walletKycReturn), which the confirmation mail returns to as well. onDone:
// the verification is complete, back to that page. The way back of the flow's own inner view (a step, the mail hint,
// the consent) goes to the page's Back through SendPageStep.setBack, as the support pages do.
export interface WalletKycActions {
  returnTo: WalletPage;
  onDone: () => void;
}
export type WalletKycSlot = (actions: WalletKycActions) => JSX.Element;

// /wallet/swap: the swap through DFX, handed in from outside the wallet folder like the trade forms (`swap`). It exists
// only while wallet-api names a pair (feature `dfxSwap`, passkey-swap.ts) and shows once the DFX session is the wallet's
// own, so DFX pays out to this wallet.
export interface WalletSwapActions {
  pairs: readonly SwapPair[];
  // The one call to the DFX API: an order over a DFX sign-in of this wallet's own address (passkey-dfx-account.ts).
  order: (request: SwapOrderRequest) => Promise<SwapOrder>;
  onDone: () => void;
  // As onBusy of WalletTradeActions.
  onBusy: (busy: boolean) => void;
  // Opens /wallet/kyc with this page as its return target; absent while that page is switched off.
  onVerify?: () => void;
}
export type WalletSwapSlot = (actions: WalletSwapActions) => JSX.Element;

// The wallet pages whose content runs on the wallet's own DFX session: the trade pages, the swap page, the referral
// page, the support pages and the KYC page.
type DfxPage = TradePage | 'swap' | 'referral' | SupportPage | 'kyc';

// Where a sign-in for a trade page started: the bank tile pushes the page after it; the page itself (a reload, a deep
// link, browser history) stays where it is.
type DfxOrigin = 'tile' | 'page';

// What a DFX sign-in of the desk opens: a trade or support page, the referral or the KYC page (only on the page itself),
// or the order page of a fiat balance action, which is a wallet page (WALLET_FIAT_BALANCE) opened from the desk like a tile.
type DfxTarget = DfxPage | FiatPendingAction;

// The app's own buy and sell screens: the tiles' target only while the switch walletTradePages is off.
const LEGACY_TRADE_PATHS: Record<TradePage, '/buy' | '/sell'> = { buy: '/buy', sell: '/sell' };

function isTradePage(page: WalletPage): page is TradePage {
  return page === 'buy' || page === 'sell';
}

function isSupportPage(page: WalletPage): page is SupportPage {
  return page === 'support' || page === 'support-new' || page === 'support-ticket';
}

// A page that shows its content only over the wallet's own DFX session and signs in on arrival.
function isDfxPage(page: WalletPage): page is DfxPage {
  return isTradePage(page) || page === 'swap' || page === 'referral' || isSupportPage(page) || page === 'kyc';
}

export const DFX_CONNECTING = 'Connecting to your DFX account…';

const TOAST_DURATION_MS = 4000;
// While wallet-api says the account is still syncing (`complete: false`), the desk asks again, a bounded number of
// times; the answer it has stays on screen as the last known state.
export const ACCOUNT_RETRY_MS = 5000;
export const ACCOUNT_RETRIES = 12;
// Thrown when another payment holds the send slot: a sentence of its own, which the send panel shows as it is
// (PASSKEY_APP_ERROR_TEXTS), not a button label.
const SEND_IN_FLIGHT = PASSKEY_PAYMENT_IN_FLIGHT;
export const ADDRESS_REUSE_HINT =
  'All Bitcoin addresses of this wallet are used. This address is shown again; payments to a reused address are easier to link to you.';

// One address registration per key ring, shared by every desk in this tab. A new sign-in replaces the ring.
const addressSyncStarted = new WeakSet<object>();
// One toast per accepted outcome. A remount of the same outcome does not announce it again.
const toastedSendProgress = new WeakSet<SendProgress>();

function claimSendToast(progress: SendProgress): boolean {
  if (toastedSendProgress.has(progress)) return false;
  toastedSendProgress.add(progress);
  return true;
}

type WalletApiHook = ReturnType<typeof useWalletApi>;
type BitcoinAccount = Awaited<ReturnType<ReturnType<WalletClient['bitcoinSend']>['receiveAccount']>>;
type WalletConfig = Awaited<ReturnType<WalletApiHook['getConfig']>>;
type DiagnosticPayload = Parameters<WalletClient['diagnostics']>[1];
type NoteKind = 'message' | 'refresh' | 'status' | 'diagnostics' | 'receive' | 'dfx';

// The answer to the question about the DFX account of the wallet's sign-in: the account shown, one of the wallet's own,
// or the customer's own Cancel.
type AccountAnswer = 'add' | 'own' | 'cancel';

// A row of the handbook's values (`assets`); wallet-api's assets show in the asset list alone.
interface ShownAsset {
  name: string;
  amount: string;
  chf?: number;
  eur?: number;
  usd?: number;
  network?: string;
}

// The addresses the last discovery asked wallet-api about, and the session it ran in; each discovery
// is a new source, so a reload or a send also reloads the chart without its cached answers.
interface ChartSource {
  blockchain: PasskeyBitcoinBlockchain;
  addresses: string[];
  session: OpenPasskey;
}

// A source of the same open session and wallet as the one before (a background load of a live event or the poll while
// wallet-api syncs): its chart is read again, but total and chart keep what they show until the new answer is in.
function renewedChartSource(previous: ChartSource | undefined, next: ChartSource): boolean {
  return (
    previous !== undefined &&
    previous !== next &&
    previous.blockchain === next.blockchain &&
    previous.addresses[0] === next.addresses[0] &&
    sameSession(previous.session, next.session)
  );
}

// The chart answer for one cache key. A key of undefined belongs to a wallet that failed to load.
interface ChartState {
  key?: string;
  data?: WalletChart;
  failed?: boolean;
}

// A portfolio answer for one key (currency, or currency and period) of the open session.
interface PortfolioState<T> {
  key: string;
  data?: T;
  failed?: boolean;
}

// The asset registry, or `disabled` while wallet-api answers 403 WalletFeatureDisabled (switch `assetList`).
interface RegistryState {
  data?: WalletAssetRegistry;
  failed?: boolean;
  disabled?: boolean;
}

declare global {
  interface Window {
    // Handbook and visual gate only (never in a production build): shows the balance chart of a wallet-api with its
    // feature portfolioHistory off. It can only switch the portfolio off, never on.
    __dfxHandbookPortfolioOff?: boolean;
  }
}

// Hands one portfolio answer to the screen while its effect is current, and to the cache while its session is
// still the open one. Returns the cleanup of the effect.
export function followPortfolio<T>(
  load: Promise<T>,
  token: string,
  show: (data: T) => void,
  fail: (error: unknown) => void,
  cache: (data: T) => void = () => undefined,
): () => void {
  let current = true;
  load.then(
    (data) => {
      if (getOpenPasskey()?.token === token) cache(data);
      if (current) show(data);
    },
    (error: unknown) => {
      if (current) fail(error);
    },
  );
  return () => {
    current = false;
  };
}

type ShownReceive =
  { family: ReceiveFamily; label: string; address: string } | { family: ReceiveFamily; label: string; error: string };

export interface PasskeyDeskProps {
  balance?: { chf: number; eur: number; usd?: number };
  assets?: ShownAsset[];
  history?: PasskeyHistory;
  receiveError?: ReceiveFamily;
  send?: SendPayment;
  scrollRef?: RefObject<HTMLDivElement | null>;
  // The page came through an invitation link: the wallet signs in to DFX as soon as it is open.
  invitation?: boolean;
  // The DFX buy or sell form of /wallet/buy and /wallet/sell (connect-wrapper.tsx). Without it those pages stay empty.
  trade?: WalletTradeSlot;
  // The frame of the sign-in states of /wallet/buy and /wallet/sell (connect-wrapper.tsx). Without it they show as they are.
  tradeFrame?: WalletTradeFrameSlot;
  // Which page is the fitted bank purchase (connect-wrapper.tsx). Without it no page is fitted.
  fitsTrade?: WalletTradeFitSlot;
  // The swap of /wallet/swap (connect-wrapper.tsx). Without it that page stays empty.
  swap?: WalletSwapSlot;
  // Requests the code of the swap page (connect-wrapper.tsx). The desk calls it as soon as the page is shown and the
  // wallet asks wallet-api for the pairs, beside those requests and before the page's DFX sign-in, so the code is
  // requested neither after the pairs nor after the sign-in (docs/100-ms-rule.md).
  swapCode?: () => void;
  // The referral link and invitations of /wallet/referral (connect-wrapper.tsx). Without it that page stays empty.
  referral?: WalletReferralSlot;
  // The support pages of /wallet/support (connect-wrapper.tsx). Without it those pages stay empty.
  support?: WalletSupportSlot;
  // Requests the code of the support pages (connect-wrapper.tsx). The desk calls it as soon as a support page is shown,
  // beside the page's DFX sign-in, so the code is not requested only after the sign-in (docs/response-time-rule.md).
  supportCode?: () => void;
  // The KYC flow of /wallet/kyc (connect-wrapper.tsx). Without it that page stays empty.
  kyc?: WalletKycSlot;
  // Requests the code of the KYC flow (connect-wrapper.tsx). The desk calls it as soon as the KYC page is shown, beside
  // the page's DFX sign-in, so the code is not requested only after the sign-in (docs/response-time-rule.md).
  kycCode?: () => void;
  // The KYC level of the DFX account the app holds at this moment (connect-wrapper.tsx), only to show it in the
  // settings. Nothing is requested for it, and the desk shows it only while that session is this wallet's own.
  kycLevel?: number;
  // A history row opens the page of `id`: what the row shows of it (none where the page may show other figures).
  onOpenTransaction?: (id: string, known?: KnownTransaction) => void;
  onCancel: () => void;
  onHome?: () => void;
  onRevoked: () => void;
}

function canUseKeys(open: OpenPasskey): open is OpenPasskey & { keys: KeyRing } {
  return open.keys !== undefined;
}

// The networks a family serves on this session: Bitcoin on the chain the session runs on, the EVM address with Ethereum
// (it is the same on every EVM network; the app offers it only while Ethereum is on, and the Receive page then names
// every EVM network that is on, evmNetworksOf), and the Spark family (one wallet-api session and
// balance) both Spark and Lightning.
export function familyNetworks(family: ReceiveFamily, bitcoinNetwork: PasskeyBitcoinNetwork): WalletNetworkId[] {
  if (family === 'bitcoin') return [bitcoinBlockchain(bitcoinNetwork)];
  return family === 'spark' ? ['Spark', 'Lightning'] : ['Ethereum'];
}

// The app offers exactly the families GET /v1/wallet/config enables and of which it offers a network (`networks`,
// `isWalletNetworkEnabled` of @dfx.swiss/core); none is assumed. A family off, or none of its networks offered, means no
// address, account read, balance, chart, history or receive view of it. Within the Spark family a Lightning invoice
// needs the network Lightning and a Spark address the network Spark (sparkReceiveMethods, the send's destination).
export function enabledFamilies(config: WalletConfig, bitcoinNetwork: PasskeyBitcoinNetwork): ReceiveFamily[] {
  return RECEIVE_FAMILIES.filter(
    (family) =>
      config.families[family] === true &&
      familyNetworks(family, bitcoinNetwork).some((network) => isWalletNetworkEnabled(config, network)),
  );
}

const isRecord = (value: unknown): boolean => typeof value === 'object' && value !== null && !Array.isArray(value);

// What a config answer offers. An answer without the record `families`, or whose `networks` is no record, says nothing
// about the offer: it throws and counts like a failed request, so nothing of an earlier answer is taken as confirmed. An
// answer without `networks` is a valid one that offers no network.
export function walletOffer(
  config: WalletConfig,
  bitcoinNetwork: PasskeyBitcoinNetwork,
): { enabled: ReceiveFamily[]; policy: WalletNetworkAvailability } {
  const { families, networks }: { families?: unknown; networks?: unknown } = config ?? {};
  if (!isRecord(families) || (networks !== undefined && !isRecord(networks))) {
    throw new Error('wallet-api answered a malformed config');
  }
  return { enabled: enabledFamilies(config, bitcoinNetwork), policy: walletNetworkAvailability(config) };
}

// The EVM networks an offer has on, none while it does not offer the family (enabledFamilies).
function offeredEvmNetworks({ enabled, policy }: ReturnType<typeof walletOffer>): readonly WalletEvmNetworkId[] {
  return enabled.includes('evm') ? evmNetworksOf(policy) : [];
}

// The Lightning address: wallet-api's feature lightningAddress and its own network Lightning (independent of the network
// Spark). wallet-api refuses it itself where the Spark family it is made with is off (passkey-lightning-address.tsx).
export function lightningOffered(config: WalletConfig): boolean {
  return isWalletFeatureEnabled(config, 'lightningAddress') && isWalletNetworkEnabled(config, 'Lightning');
}

// Spark has no address of this device: wallet-api answers it (see passkey-spark-receive.tsx).
function derivedFamily(family: ReceiveFamily): family is DerivedReceiveFamily {
  return family !== 'spark';
}

function diagnosticPrf(prf: PlatformReport['prf']): boolean | undefined {
  if (prf === 'yes') return true;
  if (prf === 'no') return false;
  return undefined;
}

async function readClientCapabilities(): Promise<Record<string, boolean> | undefined> {
  const credential = window.PublicKeyCredential as
    { getClientCapabilities?: () => Promise<Record<string, boolean>> } | undefined;
  if (credential === undefined) return undefined;
  if (typeof credential.getClientCapabilities !== 'function') return undefined;
  return credential.getClientCapabilities();
}

function diagnosticRecord(
  report: PlatformReport,
  capabilities: Record<string, boolean> | undefined,
): DiagnosticPayload {
  const prf = diagnosticPrf(report.prf);
  return passkeyDiagnostic({
    stage: 'Capability',
    outcome: 'completed',
    ...(prf === undefined ? {} : { prf }),
    ...(report.os === undefined ? {} : { os: report.os }),
    ...(capabilities === undefined ? {} : { clientCapabilities: capabilities }),
  }) as DiagnosticPayload;
}

function failureRecord(errorCode: string): DiagnosticPayload {
  return passkeyDiagnostic({ stage: 'Error', outcome: 'failed', errorName: errorCode }) as DiagnosticPayload;
}

// The wallet session (its wallet-api token) whose support pages or contact book were opened from the settings, in page
// memory only: Back from the support list and from the contact book opens the settings again. It lives outside the desk:
// the DFX sign-in of the support page remounts the desk.
let supportFromSettings: string | undefined;

// The wallet session whose history row opened a transaction page, in page memory only: the desk leaves the page for it,
// and the next one, on the way back, finds the history unfolded. Every other arrival at the home page finds it closed.
let historyLeftOpen: string | undefined;

// Keys stay in tab memory. Account data, fees and the prepared payment come from wallet-api.
export default function PasskeyDesk({
  onCancel,
  onHome = onCancel,
  onRevoked,
  balance,
  assets,
  history,
  scrollRef,
  invitation,
  receiveError,
  send: handbookSend,
  trade,
  tradeFrame,
  fitsTrade,
  swap,
  swapCode,
  referral,
  support,
  supportCode,
  kyc,
  kycCode,
  kycLevel,
  onOpenTransaction,
}: PasskeyDeskProps): JSX.Element {
  const { translate, locale, language } = useSettingsContext();
  const { navigate } = useNavigation();
  const location = useLocation();
  const glass = useContext(GlassDesignContext);
  const page = walletPage(location.pathname);
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const deskSend = useSyncExternalStore(subscribeDeskSend, getDeskSend, getDeskSend);
  const walletApi = useWalletApi(open?.token);
  const dfxAccount = usePasskeyDfxAccount(invitation);
  // The merged history's client (none while walletBusinessHistory is off), for the history grant at the DFX login.
  const businessClient = useBusinessClient().client;
  // The display currency. Switch walletDataCentral off: the choice this device kept (passkey-price.ts). On: CHF until
  // wallet-api answers the account's settings (the effect after the session's load below), never from the device.
  const [currentSymbol, setCurrentSymbol] = useState<WalletCurrency>(() =>
    FeatureFlags.walletDataCentral ? 'CHF' : readWalletCurrency(),
  );
  // Counts the currency choices of this desk: a settings answer that arrives after a newer choice is dropped.
  const currencyChoice = useRef(0);
  // wallet-api answered that its feature walletSettings is off: choices stay in this tab's memory and are not sent.
  const settingsOff = useRef(false);
  // Raised by Try again of a failed read of the account's mode (switch walletExpertMode): the settings are read again.
  const [settingsRead, setSettingsRead] = useState(0);
  // The session and the Try again count of the desk's last settings read: a new count for the same session is Try again.
  const settingsReadFor = useRef<{ token: string; read: number } | undefined>(undefined);
  // Switch walletExpertMode: the mode of the open session (passkey-network-mode.ts); Mainnet while the switch is off.
  const modeState = useModeState();
  const [period, setPeriod] = useState<WalletPeriod>(DEFAULT_PERIOD);
  const [chartSource, setChartSource] = useState<ChartSource>();
  const [chart, setChart] = useState<ChartState>();
  // Raised by every reload of the wallet, so the merged history (walletBusinessHistory) loads its first page again too.
  const [historyReload, setHistoryReload] = useState(0);
  // The source whose answers the chart cache holds; a newer source starts without them.
  const cachedSource = useRef<ChartSource | undefined>(undefined);
  // The pre-computed portfolio replaces the balance chart and the account's asset row while wallet-api has its feature
  // portfolioHistory on: its config says so (the account load below reads it, so nothing is read before that answer),
  // and it has not answered a portfolio read with 403 WalletFeatureDisabled. The app has no switch of its own for it.
  const [portfolioFeature, setPortfolioFeature] = useState(false);
  const [portfolioDisabled, setPortfolioDisabled] = useState(false);
  // The Receive screen reads the wallet's Lightning address only while wallet-api's config has its feature
  // lightningAddress on (off before that answer); the app has no switch of its own for it.
  const [lightningFeature, setLightningFeature] = useState(false);
  const handbookOff = process.env.NODE_ENV !== 'production' && window.__dfxHandbookPortfolioOff === true;
  const portfolioOn = portfolioFeature && !handbookOff && !portfolioDisabled;
  const [portfolio, setPortfolio] = useState<PortfolioState<WalletPortfolio>>();
  const [portfolioHistory, setPortfolioHistory] = useState<PortfolioState<WalletPortfolioHistory>>();
  const [registry, setRegistry] = useState<RegistryState>();
  // Switch walletOfflineView: when the browser is offline or wallet-api could not be reached on the last load, the desk
  // shows the last synced state read-only (PasskeyOfflineDesk) with the time of that sync. `syncedAt` is the time of
  // the last successful load of the open session.
  const online = useOnline();
  const [unreachable, setUnreachable] = useState(false);
  const [syncedAt, setSyncedAt] = useState<number>();
  // From the start of a reload (reloadWallet), which clears what the desk shows, until its load succeeds: the display
  // copy keeps the last good state meanwhile. A failed reload leaves it set, so that copy stays until the next sync.
  const [reloading, setReloading] = useState(false);
  // Switch walletPullToRefresh: the reload of the home's reload button or of a pull runs (refreshHome).
  const [refreshing, setRefreshing] = useState(false);
  // How many comparisons of the Spark wallet with the Spark network the visitor waits for (compareSpark): the reload
  // shows as running until each has ended, while the rest of the desk stays usable.
  const [comparisons, setComparisons] = useState(0);
  // The reload button and pull to reload only where the browser has no reload of its own: the installed app.
  const standalone = useStandaloneDisplay();
  const homeReload = FeatureFlags.walletPullToRefresh && standalone;
  const shownDisplay = useWalletDisplay();
  // The history list the home page showed last, as PasskeyBusinessHistory reports it; the display copy keeps that list.
  const [historyShown, setHistoryShown] = useState<ShownHistoryList>();
  const wasOnline = useRef(online);
  // A reload (Reload data, also after a send) reads portfolio, history and registry again, and so does a live event
  // (switch walletLiveUpdates, below). Without live updates the desk never asks again by itself: a `syncing` or `stale`
  // answer and a failed read stay on the screen until the visitor reloads.
  const [portfolioReload, setPortfolioReload] = useState(0);
  const [expanded, setExpanded] = useState(false);
  // Settings, recovery words, the exit data, the wallet list, the imported wallets, the password change and revoke stay
  // sheets over /wallet; Receive and Send are pages with routes. In the glass design the words, the exit data, the
  // wallet list and revoke are pages too (isSettingsPage): the page opens the sheet of its name, whose content it shows.
  const [sheet, setSheet] = useState<'settings' | 'words' | 'exit' | 'revoke' | 'wallets' | 'imports' | 'password'>();
  const [toast, setToast] = useState<string>();
  const [revokeAcknowledged, setRevokeAcknowledged] = useState(false);
  // Names of the imported wallets only this passkey can open; the revoke sheet warns about them (M-03 part B).
  const [revokeImports, setRevokeImports] = useState<string[] | 'checking' | 'unknown'>([]);
  // Whether the passkey to block is the last active one. It starts as true, so the warning is shown until
  // wallet-api lists another active passkey; wallet-api itself refuses the last one without the confirmation.
  const [revokeLast, setRevokeLast] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dfxPending, setDfxPending] = useState(false);
  const [note, setNoteValue] = useState<string>();
  const [noteKind, setNoteKind] = useState<NoteKind>('message');
  const [words, setWords] = useState<string[]>();
  // The public exit data, derived once when its sheet opens.
  const [exit, setExit] = useState<ExitDetails>();
  const [families, setFamilies] = useState<ReceiveFamily[]>();
  // The EVM networks of wallet-api's newest config answer, none once the newest request for one failed or answered a
  // malformed one: an address that takes payments shows only while wallet-api confirms its networks. Unknown before the
  // first answer. Bitcoin, Spark and Lightning keep the last answer (`families`, `networkPolicy`). Two reads ask for it,
  // the load of the wallet and the registration of the EVM address (readEvmOffer), so the requests are numbered: an
  // answer never replaces the one of a later request.
  const [evmNetworksOn, setEvmNetworksOn] = useState<readonly WalletEvmNetworkId[]>();
  const configRequests = useRef(0);
  const evmAnswered = useRef(0);
  // The session (token) whose last config read failed, until a read answers: its network and bank pages offer Try again.
  const [configFailed, setConfigFailed] = useState<string>();
  // Whether the read of the Bitcoin account (which names the receive index) has not yet ended for this session: until
  // it ends, Receive loads the Bitcoin address; after a refused or failed read it says the address is not known yet.
  const [accountReading, setAccountReading] = useState(true);
  // The networks wallet-api offers (`networks` of the same config answer), and whether its Bitcoin family is on (the
  // capability Mutinynet's addresses need); unknown until that answer.
  const [networkPolicy, setNetworkPolicy] = useState<WalletNetworkAvailability>();
  const [bitcoinFamily, setBitcoinFamily] = useState(false);
  // Whether transaction pages open with wallet-api's opaque history id (opaqueTxLinks), from the same config answer as
  // the families; the account rows it applies to come only after it.
  const [opaqueIds, setOpaqueIds] = useState(false);
  // wallet-api's config of the open session: the Spark scope reads its spark family and its Spark network.
  const [walletConfig, setWalletConfig] = useState<WalletConfig>();
  // The contact book exists only where every change of a contact reaches the open wallets as an event: wallet-api
  // names `features.contactEvents` and offers the stream the event travels on (contactBookOffered); the app has no
  // switch of its own for it. The routes alone (`features.contacts`) are not enough: without the event another device
  // would show an old list, and without the version a change could write over one it has not seen. Without that answer
  // the entries stay the disabled ones and its page leads to the wallet home.
  const contactsOn = walletConfig !== undefined && contactBookOffered(walletConfig);
  useEffect(() => {
    if (page === 'contacts' && walletConfig !== undefined && !contactsOn) {
      navigate(WALLET_PATHS.home, { replace: true });
    }
  }, [page, walletConfig, contactsOn]);
  // The hint of the wallet home ("a Lightning payment is unfinished") was followed: the send page opens on the list
  // of wallet-api's unfinished payments. Only the memory of the running page (the desk mounts anew with the send
  // page, so it is not a state of this component); it ends when the wallet is back on its home.
  useEffect(() => {
    if (page === 'home') askSparkOpenSends(false);
  }, [page]);
  // Glass design: the history folds behind one line (historyLeftOpen).
  const [historyOpen, setHistoryOpen] = useState(() => open !== undefined && historyLeftOpen === open.token);
  const historyFold: HistoryFold = { open: historyOpen, onToggle: () => setHistoryOpen(!historyOpen) };
  useEffect(() => {
    historyLeftOpen = undefined;
    if (page !== 'home') setHistoryOpen(false);
  }, [page]);
  // The destination check of the Spark wallet, set by the Spark scope while Lightning is on.
  const sparkCheckRef = useRef<SparkDestinationCheck | undefined>(undefined);
  // The comparison with the Spark network, set by the Spark scope while Lightning is on and wallet-api offers it.
  const sparkCompareRef = useRef<SparkCompare | undefined>(undefined);
  const [account, setAccount] = useState<BitcoinAccount>();
  // Whether wallet-api offers the EUR and CHF balances (its switch fiatBalances in GET /v1/wallet/config), from the same
  // config answer as the families; the app has no switch of its own for them.
  const [fiatOffered, setFiatOffered] = useState(false);
  const [fiat, setFiat] = useState<ShownFiatBalances>();
  // The cash-balance action of the last DFX sign-in; undefined once a bank tile started the last one.
  const [fiatTarget, setFiatTarget] = useState<FiatPendingAction>();
  // Only the newest fiat load may set the section; an older answer that arrives later is dropped.
  const fiatGeneration = useRef(0);
  const fiatLinkMark = useSyncExternalStore(subscribeFiatAfterLink, fiatAfterLinkSnapshot, fiatAfterLinkSnapshot);
  const busyRef = useRef(false);
  const mounted = useRef(false);
  const sheetRef = useRef<typeof sheet | undefined>(undefined);
  const sheetSession = useRef<OpenPasskey | undefined>(undefined);
  const sheetOrigin = useRef<HTMLElement | null>(null);
  const sheetGeneration = useRef(0);
  // The sheet generation whose passkey list may still change the last-passkey warning; cleared by a refusal.
  const revokeList = useRef<number | undefined>(undefined);
  const wordsGeneration = useRef(0);
  const wordsKeys = useRef<KeyRing | undefined>(undefined);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const accountTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Counts the account loads of this desk; see loadWallet.
  const accountLoad = useRef(0);
  // The foreground loads still running (the first load of a session, a reload) and whether a live event arrived
  // meanwhile; see foregroundLoad.
  const foregroundLoads = useRef(0);
  const livePending = useRef(false);
  // Whether the running background load was asked for by the safety poll, and what the last account answer said.
  const livePolled = useRef(false);
  // The failed loads since the last live event, until a load succeeds (undefined: every event is delivered).
  const undelivered = useRef<number | undefined>(undefined);
  const accountSeen = useRef<string | undefined>(undefined);
  const noteKindRef = useRef(noteKind);
  const shownPage = useRef(page);
  const currentPage = useRef(page);
  // The sign-in a trade page started on its own for this page and passkey; a tile click is not recorded.
  const pageAttempt = useRef<string | undefined>(undefined);
  // The buy or sell form of a trade page runs a payment (reported by the form through onBusy), or a support page holds
  // its way back (SendPageStep.setBusy: a ticket or an e-mail step on its way, a chat message on its way).
  const [tradeBusy, setTradeBusy] = useState(false);
  // The trade form holds a transfer (onHolding of WalletTradeActions): its page stays in place of the offline view.
  const [tradeHolding, setTradeHolding] = useState(false);
  // The DFX Ultra page sends a payment of an own-key wallet, or shows its outcome: only that page says how the payment
  // ended and submits it again, so it stays in place of the offline view.
  const [ultraHeld, setUltraHeld] = useState(false);
  // The trade or support page that held during this visit of it: it shows that result until it is left.
  const [tradeRun, setTradeRun] = useState<WalletPage>();
  // The page that was open when DFX refused the wallet's session as ended (WalletTradeEvm.sessionEnded): it keeps its
  // form with that message, or with a transfer already shown, until it is left.
  const [endedOn, setEndedOn] = useState<WalletPage>();
  // Back from the support list opened from the settings (supportFromSettings) carries that to the wallet home.
  const reopenSettings = useRef(false);
  // A settings page this wallet does not have left for the wallet home: the settings stay closed.
  const settingsRefused = useRef(false);
  // the open passkey whose DFX sign-in carried a pending invitation (every DFX sign-in sends it)
  const invitationAttempt = useRef<string | undefined>(undefined);
  // The question before the wallet's DFX sign-in replaces the live DFX session of another account (connectDfx,
  // renewDfx): shown while it waits for its answer, which is asked again for every action (nothing remembers a yes).
  const [accountAsked, setAccountAsked] = useState<AccountQuestion>();
  const accountAnswer = useRef<((answer?: AccountAnswer) => void) | undefined>(undefined);
  const accountFor = useRef<OpenPasskey | undefined>(undefined);
  // The newest DFX session, for a question asked again after its answer could not be carried out.
  const dfxAccountRef = useRef(dfxAccount);
  dfxAccountRef.current = dfxAccount;
  const walletApiRef = useRef(walletApi);
  walletApiRef.current = walletApi;
  currentPage.current = page;
  // The page this render leaves, read before the page effect below records the new one.
  const leftPage = shownPage.current === page ? undefined : shownPage.current;
  const receiveStage = page === 'receive' || page === 'receive-address';

  function clearToastTimer(): void {
    if (toastTimer.current !== undefined) {
      clearTimeout(toastTimer.current);
      toastTimer.current = undefined;
    }
  }

  function clearAccountTimer(): void {
    if (accountTimer.current !== undefined) {
      clearTimeout(accountTimer.current);
      accountTimer.current = undefined;
    }
  }

  function displayToast(message: string): void {
    clearToastTimer();
    setToast(message);
    toastTimer.current = setTimeout(() => {
      toastTimer.current = undefined;
      setToast(undefined);
    }, TOAST_DURATION_MS);
  }

  function displayPaymentToast(message: string): void {
    // The send panel shows its own result. The same screen now lives on Send as well as the address route.
    const current = currentPage.current;
    if (current === 'send' || current === 'send-address') return;
    displayToast(message);
  }

  function dismissToast(): void {
    clearToastTimer();
    setToast(undefined);
  }

  function setNote(message?: string, kind: NoteKind = 'message'): void {
    noteKindRef.current = kind;
    setNoteValue(message);
    setNoteKind(kind);
  }

  function closeSheet(): void {
    sheetGeneration.current += 1;
    sheetRef.current = undefined;
    sheetSession.current = undefined;
    wordsGeneration.current += 1;
    wordsKeys.current = undefined;
    setSheet(undefined);
    setWords(undefined);
    setExit(undefined);
    setRevokeAcknowledged(false);
    setRevokeLast(true);
    revokeList.current = undefined;
    setNote(undefined);
  }

  // Asks before the wallet's DFX sign-in replaces the live DFX session of another account or opens a separate one after
  // a failed add; resolves with the answer, none when the question was left without one.
  function askAccount(session: OpenPasskey, question: AccountQuestion): Promise<AccountAnswer | undefined> {
    return new Promise((resolve) => {
      accountAnswer.current = resolve;
      accountFor.current = session;
      setAccountAsked(question);
    });
  }

  // The answer to that question. Leaving the page and another passkey leave it without one: the action they left signs
  // nothing in and opens nothing, as after Cancel. An unmounted desk takes its question with it: nothing can answer it any more, so its
  // action never signs in.
  function answerAccount(answer?: AccountAnswer): void {
    const resolve = accountAnswer.current;
    accountAnswer.current = undefined;
    accountFor.current = undefined;
    setAccountAsked(undefined);
    resolve?.(answer);
  }

  // The wallet's DFX sign-in, the only one of the desk besides the support's renewal (renewDfx, which asks the same
  // way). Over the live DFX session of another account it asks first and signs in only after Continue (SEC-275: that
  // sign-in replaces the session and carries only this page load's own link). Cancel resolves false: no logout, no
  // sign-in, no invitation or partner value consumed, and the other account stays signed in as before.
  // A wallet DFX does not know yet may join that account instead, where DFX allows it: the question is then the choice
  // between the two. A choice that could not be carried out is asked again as things stand now, with the reason; it
  // never turns into the other one, also not at a later action (passkey-account-question.ts). `isCurrent`: the page and
  // the passkey that asked are still there.
  async function connectDfx(session: OpenPasskey & { keys: KeyRing }, isCurrent: () => boolean): Promise<boolean> {
    let replaces = false;
    if (needsAccountQuestion(dfxAccountRef.current, session.keys)) {
      const { question, notice } = await accountQuestion(() => dfxAccountRef.current, session.keys);
      if (!isCurrent()) return false;
      if (question) {
        const answer = await askAccount(session, question);
        if (answer === 'cancel') dfxAccountRef.current.forgetFailedAdd(session.keys);
        if (!answer || answer === 'cancel') return false;
        if (question.account && answer === 'add') {
          try {
            await dfxAccountRef.current.addToAccount(session.keys, question.account);
            return true;
          } catch (caught) {
            if (!(caught instanceof DfxAddRefused)) throw caught;
            return isCurrent() && connectDfx(session, isCurrent);
          }
        }
        replaces = question.replaces;
      } else if (notice) {
        displayToast(translate('screens/home', notice));
        return false;
      }
    }
    try {
      await dfxAccountRef.current.connect(session.keys, replaces);
    } catch (caught) {
      // connect found another account's session it was not allowed to replace (one signed in after the check above):
      // it signed nothing in, so nothing opens, as after Cancel, and nothing is shown.
      if (caught instanceof DfxReplaceNotConfirmed) return false;
      throw caught;
    }
    return true;
  }

  // The support's new sign-in after the merge mail (renewSignIn, "I have confirmed"): also over the wallet's own
  // session, and like connectDfx it asks first when it would replace the DFX session of another account (one another
  // tab stored meanwhile, SEC-275). Cancel signs nothing in and rejects, so the step shows its failure; Continue signs
  // in.
  async function renewDfx(session: OpenPasskey & { keys: KeyRing }): Promise<void> {
    const replaces = dfxAccount.replacesSession(session.keys, true);
    if (replaces && (await askAccount(session, { replaces })) !== 'own') throw new DfxReplaceNotConfirmed();
    await dfxAccount.connect(session.keys, replaces, true);
  }

  useEffect(() => {
    mounted.current = true;
    const unsubscribe = subscribeOpenPasskey(() => {
      if (accountFor.current && !sameSession(getOpenPasskey(), accountFor.current)) answerAccount();
      if (sheetRef.current && sheetSession.current && !sameSession(getOpenPasskey(), sheetSession.current)) {
        closeSheet();
        return;
      }
      if (!wordsKeys.current) return;
      const current = getOpenPasskey();
      if (!current || current.keys !== wordsKeys.current) {
        wordsGeneration.current += 1;
        wordsKeys.current = undefined;
        setWords(undefined);
        if (sheetRef.current === 'words') {
          sheetGeneration.current += 1;
          sheetRef.current = undefined;
        }
        setSheet((currentSheet) => (currentSheet === 'words' ? undefined : currentSheet));
      }
    });
    return () => {
      mounted.current = false;
      sheetGeneration.current += 1;
      wordsGeneration.current += 1;
      wordsKeys.current = undefined;
      clearToastTimer();
      clearAccountTimer();
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (shownPage.current === page) return;
    const left = shownPage.current;
    shownPage.current = page;
    // Leaving a page ends what it was doing: an open sheet, its note, the question it asked and the result of a run it
    // started.
    answerAccount();
    closeSheet();
    setTradeRun(undefined);
    setEndedOn(undefined);
    if (!isSupportPage(page) && page !== 'contacts') supportFromSettings = undefined;
    if (glass && opensFromSettings(left)) reopenSettings.current = !settingsRefused.current;
    settingsRefused.current = false;
    // Only a render past the early return without a passkey (below) has declared openSheet.
    if (page === 'home' && reopenSettings.current && open) openSheet('settings');
    reopenSettings.current = false;
  }, [page]);

  // Back from the hardware wallets, a screen of its own, leads to the settings (passkey-settings-return.ts).
  useEffect(() => {
    if (takeSettingsAsk() && glass && open && page === 'home') openSheet('settings');
  }, []);

  // A settings page of the glass design opens its content once the wallet is there, and again for another session. What
  // this wallet does not have leads to the wallet home.
  useEffect(() => {
    if (!open || !isSettingsPage(page) || sheet === page || openSettingsPage(page)) return;
    settingsRefused.current = true;
    navigate(WALLET_PATHS.home, { replace: true });
  }, [page, open?.token, sheet]);

  function isLive(session: OpenPasskey): boolean {
    return mounted.current && sameSession(getOpenPasskey(), session);
  }

  function offerEvm(request: number, networks: readonly WalletEvmNetworkId[] | undefined): void {
    if (request < evmAnswered.current) return;
    evmAnswered.current = request;
    setEvmNetworksOn(networks);
  }

  // Who waits for an offer to be on screen: answered once the render that holds it is committed, or the desk is gone.
  const [evmOfferReads, setEvmOfferReads] = useState(0);
  const evmOfferShown = useRef<(() => void)[]>([]);
  useEffect(() => {
    const shown = () => evmOfferShown.current.splice(0).forEach((resolve) => resolve());
    shown();
    return shown;
  }, [evmOfferReads]);

  // The offer as the registration of the EVM address needs it (passkey-evm-registration.ts): read anew and on screen when
  // this resolves. The result of the registration is a store of its own and could otherwise render before it.
  const readEvmOffer = useCallback(async (session: OpenPasskey): Promise<void> => {
    const request = ++configRequests.current;
    let networks: readonly WalletEvmNetworkId[] = [];
    try {
      networks = offeredEvmNetworks(walletOffer(await walletApiRef.current.getConfig(), session.bitcoinNetwork));
    } catch {
      // No answer, or a malformed one: EVM is off until a later one offers it.
    }
    if (!isLive(session)) return;
    await new Promise<void>((resolve) => {
      evmOfferShown.current.push(resolve);
      offerEvm(request, networks);
      setEvmOfferReads((reads) => reads + 1);
    });
  }, []);

  async function run(
    action: (client: WalletClient, session: OpenPasskey, isCurrent: () => boolean) => Promise<void>,
    kind: NoteKind = 'message',
  ): Promise<void> {
    const session = getOpenPasskey();
    if (!session || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNote(undefined);
    let generation = sheetGeneration.current;
    const isCurrent = () => generation === sheetGeneration.current && sameSession(getOpenPasskey(), session);
    try {
      const result = action(createWalletClient(), session, isCurrent);
      generation = sheetGeneration.current;
      await result;
    } catch (caught) {
      // A run starts from an open sheet or a bank sign-in. Closing the sheet or leaving the page makes
      // the run stale, so a failure that is still current has the sheet or the open page to show it.
      if (!isCurrent()) return;
      // wallet-api's sentence for the user where it sent one, else the text of the code (M-14), never the code.
      setNote(walletAnswerText(caught), kind);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  // Families, then the Bitcoin account of the wallet's receive addresses (BitcoinSend.receiveAccount): wallet-api runs
  // the gap-limit scan, answers balance, history, the unresolved and outgoing payments, and chooses the receive index;
  // this device checks that index and derives the address itself. The watched addresses then feed the balance
  // history (total and chart, see the effect below). While wallet-api is still syncing, the desk asks again.
  // Only the newest load may paint or schedule: the poll while wallet-api syncs and the reload after a failed payment
  // can overlap, and an older answer arriving last would show a state from before the newer one. A load that a newer
  // one replaced ends quietly, also when it fails.
  // `withFiat`: a foreground load (a new session, a reload) also loads the EUR and CHF balances once its config answer
  // says whether wallet-api offers them; a live refresh and the retry while wallet-api syncs do not.
  // A foreground load whose config answer never came shows the balances as failed: a reload keeps the section of a
  // session whose wallet-api offered them, and it must not wait for a load that never starts.
  // `background`: the load of a live event (liveRefresh) and the retries it starts while wallet-api syncs show no
  // failure (CONTRIBUTING.md, `walletLiveUpdates`): a failed one leaves `unreachable` as it is, so wallet-api going away
  // never swaps the desk, or a sheet the visitor opened on it, for the offline view by itself; a load the visitor asked
  // for (the first load, Reload data, Try again, the reload after a send or back online) decides it. A successful one
  // still ends the offline view.
  async function loadWallet(
    session: OpenPasskey,
    attempt: number,
    withFiat: boolean,
    background: boolean,
  ): Promise<void> {
    clearAccountTimer();
    const load = ++accountLoad.current;
    const newest = () => load === accountLoad.current;
    const fiat = { pending: withFiat };
    try {
      await loadAccount(session, attempt, newest, fiat, background);
    } catch (caught) {
      if (!newest()) return;
      if (isLive(session) && !background) {
        setUnreachable(unreachableError(caught));
        if (fiat.pending) {
          fiatGeneration.current += 1;
          setFiat('failed');
        }
      }
      repeatLiveLoad(session, caught);
      throw caught;
    }
    if (newest() && isLive(session)) {
      undelivered.current = undefined;
      setUnreachable(false);
      setReloading(false);
      setSyncedAt(Date.now());
    }
  }

  // The change a live event announced is still to be shown: the failed load is repeated in the background until one
  // succeeds. A newer load replaces the repetition (clearAccountTimer), and offline nothing is sent: the live updates
  // load again when the browser is online.
  function repeatLiveLoad(session: OpenPasskey, error: unknown): void {
    const failures = undelivered.current;
    if (failures === undefined || !isLive(session)) return;
    // A refusal that no repetition changes ends the delivery of what was announced: nothing is owed any more, so a
    // change only the safety poll finds later is named as one (noteNews), as in passkey-payment-status.ts.
    if (liveReadRefused(error)) {
      undelivered.current = undefined;
      return;
    }
    undelivered.current = failures + 1;
    accountTimer.current = setTimeout(() => {
      accountTimer.current = undefined;
      if (isLive(session) && isOnline()) liveRefresh();
    }, liveRetryDelay(failures));
  }

  async function loadAccount(
    session: OpenPasskey,
    attempt: number,
    newest: () => boolean,
    fiat: { pending: boolean },
    background: boolean,
  ): Promise<void> {
    const api = walletApiRef.current;
    // wallet-api's switch bitcoinSpeedUp decides what is offered: a failed read of the newest load switches the offer
    // off, as without the feature; an older load answering late leaves it as it is. No read changes how shown rows are
    // read (passkey-speed-up-state.ts).
    let config: WalletConfig;
    let offer: ReturnType<typeof walletOffer>;
    const request = ++configRequests.current;
    try {
      config = await api.getConfig();
      offer = walletOffer(config, session.bitcoinNetwork);
    } catch (caught) {
      // No config answer, or a malformed one: the network and bank pages say so with Try again instead of loading without end.
      if (newest() && isLive(session)) {
        followWalletConfig(undefined);
        setConfigFailed(session.token);
        offerEvm(request, []);
        setAccountReading(false);
      }
      throw caught;
    }
    // The passkey gate of the next payment follows wallet-api's transactionPasskeyConfirmation of this answer, without a
    // request of its own (passkey-transaction-gate.ts).
    rememberWalletConfig(session.token, config);
    if (!newest() || !isLive(session)) return;
    setConfigFailed(undefined);
    followWalletConfig(config);
    const { enabled, policy } = offer;
    setFamilies(enabled);
    setNetworkPolicy(policy);
    offerEvm(request, offeredEvmNetworks(offer));
    setBitcoinFamily(config.families.bitcoin === true);
    setOpaqueIds(opaqueTxLinks(config));
    setWalletConfig(config);
    setPortfolioFeature(isWalletFeatureEnabled(config, 'portfolioHistory'));
    setLightningFeature(lightningOffered(config));
    if (fiat.pending) {
      fiat.pending = false;
      void loadFiat(session, isWalletFeatureEnabled(config, 'fiatBalances'));
    }
    if (!enabled.includes('bitcoin')) {
      // Bitcoin Onchain not (or no longer) offered: nothing of an earlier load stays - no account, payments, balance or
      // chart of it, also when a reload or a live event finds it switched off.
      setAccount(undefined);
      setChartSource(undefined);
      setChart(undefined);
      setAccountReading(false);
      return;
    }
    if (!canUseKeys(session)) {
      setAccountReading(false);
      return;
    }
    const blockchain = bitcoinBlockchain(session.bitcoinNetwork);
    setAccountReading(true);
    const answer = await Promise.resolve(
      createWalletClient().bitcoinSend(session, session.keys).receiveAccount(),
    ).finally(() => {
      // The read ended, answered or refused (AccountRateLimited, ...): Receive stops loading the address.
      if (newest() && isLive(session)) setAccountReading(false);
    });
    if (!newest()) return;
    const receiveIndex = answeredReceiveIndex(session.keys, answer);
    // Stored on the session even when this desk is gone, so a later payment still uses this receive index. An answer
    // without an index keeps the last one.
    if (receiveIndex !== undefined) {
      updateOpenPasskey(session, {
        receiveIndex,
        receiveAddressReused: answer.receiveAddressReused === true || undefined,
      });
    }
    if (!isLive(session)) return;
    noteNews(accountSeen, accountNews(answer), background && livePolled.current);
    setAccount(answer);
    setChartSource({ blockchain, addresses: answer.addresses.map((row) => row.address), session });
    if (answer.complete === false && attempt < ACCOUNT_RETRIES) {
      accountTimer.current = setTimeout(() => {
        accountTimer.current = undefined;
        if (isLive(session)) loadWallet(session, attempt + 1, false, background).catch(() => undefined);
      }, ACCOUNT_RETRY_MS);
    }
  }

  // A new session or a reload drops the balances shown before; an older fiat load that answers later is dropped too.
  function resetFiat(): void {
    fiatGeneration.current += 1;
    setFiat(undefined);
  }

  // EUR and CHF balances from wallet-api, only while wallet-api offers them (`offered`, its switch fiatBalances in GET
  // /v1/wallet/config; an absent switch counts as off). Off: no section and no request. A failure stays in this section
  // and does not touch the Bitcoin balance or the chart.
  async function loadFiat(session: OpenPasskey, offered: boolean): Promise<void> {
    const generation = ++fiatGeneration.current;
    const isNewest = () => generation === fiatGeneration.current && isLive(session);
    setFiatOffered(offered);
    if (!offered) return;
    setFiat(undefined);
    try {
      const loaded = await loadFiatBalances(walletApiRef.current);
      if (isNewest()) setFiat(loaded);
    } catch {
      if (isNewest()) setFiat('failed');
    }
  }

  // A live refresh never replaces a foreground load (the first load of a session, a reload): a replaced load ends
  // quietly, so its failure would show nothing and the chart would wait forever. A live event during a foreground load
  // only marks itself pending; once the last foreground load has ended, failed or not, one background load follows.
  async function foregroundLoad(load: () => Promise<void>): Promise<void> {
    foregroundLoads.current += 1;
    try {
      await load();
    } finally {
      foregroundLoads.current -= 1;
      if (foregroundLoads.current === 0 && livePending.current) {
        livePending.current = false;
        // The foreground load may have started before the event: only the load that follows delivers it.
        if (!livePolled.current) undelivered.current = 0;
        liveRefresh();
      }
    }
  }

  // The background load of a live event: account, portfolio and registry again, nothing cleared, a failure not shown.
  function liveRefresh(): void {
    if (!mounted.current) return;
    const session = getOpenPasskey();
    if (!session) return;
    if (foregroundLoads.current > 0) {
      livePending.current = true;
      return;
    }
    setPortfolioReload((round) => round + 1);
    loadWallet(session, 0, false, true).catch(() => undefined);
  }

  // A wallet that could not load has no balance history: the chart says so instead of loading forever.
  // Only for the session that is still open; a later one shows its own state.
  function markChartFailed(session: OpenPasskey): boolean {
    if (!isLive(session)) return false;
    setChart({ failed: true });
    return true;
  }

  // «Reload data» and the reload after a send start a new source at once: total, fiat row and chart
  // drop the value from before (and its cache) and wait for the fresh answer, not only once discovery
  // has finished. A failed reload shows the chart as not available instead of the old total. The display copy is not
  // rewritten from the cleared values: it waits for the reload's successful load (`reloading`).
  async function reloadWallet(session: OpenPasskey): Promise<void> {
    setReloading(true);
    // A reload also asks wallet-api again whether the portfolio is on.
    clearPortfolioCache();
    setRegistry(undefined);
    setPortfolioDisabled(false);
    setPortfolioReload((round) => round + 1);
    clearChartCache();
    cachedSource.current = undefined;
    setChartSource(undefined);
    setChart(undefined);
    resetFiat();
    setHistoryReload((count) => count + 1);
    await foregroundLoad(async () => {
      try {
        await loadWallet(session, 0, true, false);
      } catch (caught) {
        markChartFailed(session);
        throw caught;
      }
    });
  }

  // After a payment request ends, sent or not: the account answer of the open session shows wallet-api's state.
  function reloadOpenWallet(): void {
    const session = getOpenPasskey();
    if (session) reloadWallet(session).catch(() => undefined);
  }

  // A reload of the visitor also compares the Spark wallet with the Spark network (passkey-spark-refresh.ts), beside the
  // reload of what wallet-api stores: wallet-api takes the request at once, and its end arrives as a live event. Resolves
  // with the sentence for the visitor, undefined for a comparison that is done; undefined at once where there is none to
  // ask for (Lightning off, or a wallet-api without it). It does not hold the desk (`busy`).
  function compareSpark(): Promise<string | undefined> | undefined {
    const compared = sparkCompareRef.current?.();
    if (!compared) return undefined;
    setComparisons((count) => count + 1);
    return compared.then((outcome) => {
      if (mounted.current) setComparisons((count) => count - 1);
      const said = sparkRefreshText(outcome);
      return said && translate('screens/home', said.text, said.values);
    });
  }

  // «Reload data» in the settings: its note says that the comparison runs until that has ended, then how it ended.
  function reloadData(): void {
    const compared = busyRef.current ? undefined : compareSpark();
    void run(async (_client, session, isCurrent) => {
      // A refused account answer reaches the note of run(): wallet-api's sentence, never its code.
      await reloadWallet(session);
      if (!isCurrent()) return;
      const done = translate('screens/home', 'Data reloaded.');
      setNote(compared ? translate('screens/home', SPARK_COMPARING) : done, 'refresh');
      void compared?.then((failure) => {
        // Another action of the sheet has taken the note since.
        if (!isCurrent() || noteKindRef.current !== 'refresh') return;
        setNote(failure ?? done, failure === undefined ? 'refresh' : 'message');
      });
    });
  }

  // Switch walletPullToRefresh: the reload button and a pull on the home of the installed app run the reload of
  // «Reload data» (run and reloadWallet). No sheet is open to hold a note, so a failure shows as a toast, as the first
  // load's does; a reload the visitor left (another page or session) shows nothing. While the desk is busy nothing
  // reloads, so nothing is compared either.
  function refreshHome(): void {
    if (busyRef.current) return;
    const asked = getOpenPasskey();
    void compareSpark()?.then((failure) => {
      if (failure !== undefined && asked && isLive(asked) && currentPage.current === 'home') displayToast(failure);
    });
    void run(async (_client, session, isCurrent) => {
      setRefreshing(true);
      try {
        await reloadWallet(session);
      } catch (caught) {
        if (isCurrent()) displayToast(translate('screens/home', walletAnswerText(caught)));
      } finally {
        if (mounted.current) setRefreshing(false);
      }
    });
  }

  // Buy and sell stay on the DFX API, on the wallet's own pages. The bank tile signs in with the passkey login address
  // and then pushes /wallet/buy or /wallet/sell with the path that opened it, so Back returns to that page. A
  // trade page reached otherwise (reload, deep link, browser history) signs in on its own and stays where it is. A
  // sign-in that outlives its page or its passkey opens nothing. A wallet payment confirmed while sign-in is waiting,
  // including one queued before busy paints, still holds the passkey: no trade page opens. The session guard has
  // already kept this passkey, so only a page sign-in clears its attempt, and the page tries again once that payment
  // settles. A fiat balance action signs in the same way and then opens its order page.
  async function openDfx(target: DfxTarget, origin: DfxOrigin): Promise<void> {
    const parent = location.pathname;
    setDfxPending(true);
    try {
      await run(async (_client, session, isCurrent) => {
        if (!canUseKeys(session)) return;
        // this sign-in carries a pending invitation too: a failed one is not followed by a second for the invitation
        invitationAttempt.current = session.token;
        if (!(await connectDfx(session, isCurrent))) {
          // Cancel opens nothing. A DFX page that signs in on its own (only a trade, support, the referral or the KYC
          // page has the origin page) leads back to its parent instead of waiting for a sign-in that does not come; a support
          // page leads to the wallet home, since every support page would ask again. A page left meanwhile is not left
          // twice.
          if (origin === 'page' && isCurrent()) {
            const page = target as DfxPage;
            if (isSupportPage(page)) navigate(WALLET_PATHS.home, { replace: true });
            else leavePage(page);
          }
          return;
        }
        if (!isCurrent()) return;
        // The history grant at this same DFX login; it does not hold up buy or sell.
        linkAfterDfxLogin(dfxAccount, businessClient, session.token);
        if (getDeskSend()?.operation) {
          if (origin === 'page') pageAttempt.current = undefined;
          return;
        }
        // The fiat order page goes as path and search: the router hook keeps the current query (session and app
        // parameters) and lets the order's parameters win, so an action and currency left in the URL by an earlier
        // order never replace the ones chosen now.
        if (typeof target === 'object') {
          navigate({ pathname: WALLET_FIAT_BALANCE, search: fiatOrderSearch(target.action, target.currency) });
          return;
        }
        // The referral, the KYC and the swap page sign in only on the page itself, which then shows its content; they
        // have no hand-off.
        if (target === 'referral' || target === 'kyc' || target === 'swap') return;
        // A support page signs in only on arrival and stays where it is.
        if (isSupportPage(target)) return;
        // A cancelled or failed bank sign-in leaves Scan as the opener of the home entry's Send page.
        if (origin === 'tile') glass?.current.delete(location.key);
        // Switch walletTradePages off (src/config/features/): the earlier hand-off to the app's /buy and /sell; a tile
        // pushes it, a wallet page replaces itself with it.
        if (!FeatureFlags.walletTradePages) {
          if (origin === 'tile') navigate(LEGACY_TRADE_PATHS[target]);
          else navigate(LEGACY_TRADE_PATHS[target], { replace: true });
          return;
        }
        if (origin === 'tile') {
          const state: WalletNavigationState = { walletParent: parent };
          navigate(WALLET_PATHS[target], { state });
        }
      }, 'dfx');
    } finally {
      setDfxPending(false);
    }
  }

  function startDfx(target: DfxTarget, origin: DfxOrigin): void {
    const session = getOpenPasskey();
    if (!session || busyRef.current) return;
    // A confirmed wallet send still holds this passkey. Refusing here leaves the tile and the page free to try again.
    if (getDeskSend()?.operation) return;
    // A trade sign-in is no fiat action: the fiat section shows no pending action or failure for it.
    if (typeof target === 'string') setFiatTarget(undefined);
    if (origin === 'page' && typeof target === 'string') pageAttempt.current = `${target}:${session.token}`;
    void openDfx(target, origin);
  }

  const token = open?.token;
  const keys = open?.keys;

  useEffect(() => {
    const session = getOpenPasskey();
    if (!session) return;
    setFamilies(undefined);
    // No answer to a request from before counts for this session.
    offerEvm(++configRequests.current, undefined);
    setConfigFailed(undefined);
    setAccountReading(true);
    undelivered.current = undefined;
    setNetworkPolicy(undefined);
    setBitcoinFamily(false);
    setWalletConfig(undefined);
    setAccount(undefined);
    setChartSource(undefined);
    setChart(undefined);
    setUnreachable(false);
    setSyncedAt(undefined);
    // Another session never sees the portfolio of the one before, and asks wallet-api again whether it is on.
    clearPortfolioCache();
    setRegistry(undefined);
    setPortfolioDisabled(false);
    // Another session never sees the balances of the one before; its config answer says again whether they are offered.
    setFiatOffered(false);
    resetFiat();
    foregroundLoad(() => loadWallet(session, 0, true, false)).catch((caught) => {
      if (markChartFailed(session)) displayToast(translate('screens/home', walletAnswerText(caught)));
    });
    if (session.keys && !addressSyncStarted.has(session.keys)) {
      addressSyncStarted.add(session.keys);
      const signIn = createWalletClient().syncAddresses(session, session.keys);
      noteSignInSync(session.keys, signIn);
      signIn.catch((caught: unknown) => {
        if (isLive(session)) displayToast(translate('screens/home', passkeyMessage(caught)));
      });
    }
  }, [token, keys]);

  const evmOffered = evmNetworksOn && evmNetworksOn.length > 0;
  const evmRegistration = useEvmRegistration(keys, evmOffered, readEvmOffer);

  // #2149: after the DFX link of this session, its balances read wallet-api once more while they say the account is not
  // linked (fiatAfterLink), also in a desk the sign-in mounted anew. No poll: one read, whatever it answers.
  // The families come from the same config answer as fiatOffered: with them known, the balances are offered or not.
  useEffect(() => {
    const session = takeFiatAfterLink(getOpenPasskey(), fiat, families !== undefined && !fiatOffered);
    if (session) void loadFiat(session, true);
  }, [fiat, fiatOffered, families, fiatLinkMark, token]);

  // A live event of wallet-api (switch walletLiveUpdates, passkey-live.ts) loads the wallet again in the background:
  // account with its outgoing payments and Bitcoin history, portfolio and registry (the merged history follows the
  // events itself). Unlike a reload it clears nothing, so the desk keeps what it shows until the answers are in;
  // loadWallet's newest-load rule keeps a slow older answer away, and a failure is not shown: the load is repeated until
  // it succeeds (repeatLiveLoad). A failed load of the safety poll is not, since it announced nothing, unless an event is
  // still to be delivered. During the first load of a session or a reload it waits for that load to end (liveRefresh), so
  // that load still shows its own failure.
  const live = useLiveVersion();
  // wallet-api's bitcoinSpeedUp changes nothing the desk renders: the hand-off of a pending entry reads it on the click
  // (pendingBitcoinRow), and the history reads every row by its own fields.
  const liveSeen = useRef(live);
  useEffect(() => {
    if (liveSeen.current === live) return;
    liveSeen.current = live;
    livePolled.current = liveVersionPolled() && undelivered.current === undefined;
    if (!livePolled.current) undelivered.current = 0;
    liveRefresh();
  }, [live]);

  // Switch walletDataCentral: the display currency of the account as wallet-api stores it (GET /v1/wallet/settings, its
  // feature walletSettings), read once per session. Until it answers, and when it cannot (403 WalletFeatureDisabled
  // while wallet-api has the feature off, or any other failure), the desk shows CHF; a choice made meanwhile wins over a
  // later answer. Another session (another account, the desk is not remounted) starts from CHF again, never with the
  // currency of the account before, and a choice or a save answer of that account no longer counts. Off, nothing is
  // asked.
  // Switch walletExpertMode: the same read also answers the account's Expert mode and network mode
  // (passkey-network-mode.ts); until it answers the wallet shows neither mode. Try again of the settings (a new
  // settingsRead for the same session) reads only the mode again: the currency stays as shown, a choice made meanwhile
  // included.
  useEffect(() => {
    const session = getOpenPasskey();
    const expert = expertModeOn();
    if ((!FeatureFlags.walletDataCentral && !expert) || !session) return;
    const before = settingsReadFor.current;
    const retry = before?.token === session.token && before.read !== settingsRead;
    settingsReadFor.current = { token: session.token, read: settingsRead };
    const currency = FeatureFlags.walletDataCentral && !retry;
    if (currency) {
      settingsOff.current = false;
      setCurrentSymbol('CHF');
    }
    if (expert) modeReading(session.token);
    const choice = currency ? ++currencyChoice.current : 0;
    let current = true;
    createWalletClient()
      .walletSettings(session)
      .then(
        (settings) => {
          if (expert && current) modeLoaded(session.token, settings);
          if (currency && current && choice === currencyChoice.current && isWalletCurrency(settings.currency)) {
            setCurrentSymbol(settings.currency);
          }
        },
        (error: unknown) => {
          if (expert && current) modeReadFailed(session.token, error);
          if (currency && current && portfolioErrorCode(error) === FEATURE_DISABLED) settingsOff.current = true;
        },
      );
    return () => {
      current = false;
    };
  }, [token, settingsRead]);

  // A new display currency. Switch walletDataCentral off: kept on this device as before. On: shown at once and saved on
  // wallet-api (POST /v1/wallet/settings), whose answer is shown if no newer choice came meanwhile. A save that fails
  // keeps the choice for this tab only, as does every choice while wallet-api has walletSettings off: it is display
  // only, and the next session shows what wallet-api stored. An answer that arrives after its session was replaced or
  // the desk closed changes nothing.
  function chooseCurrency(symbol: WalletCurrency, session: OpenPasskey): void {
    setCurrentSymbol(symbol);
    if (!FeatureFlags.walletDataCentral) {
      storeWalletCurrency(symbol);
      return;
    }
    const choice = ++currencyChoice.current;
    if (settingsOff.current) return;
    createWalletClient()
      .saveWalletSettings(session, symbol)
      .then(
        (settings) => {
          if (isLive(session) && choice === currencyChoice.current && isWalletCurrency(settings.currency)) {
            setCurrentSymbol(settings.currency);
          }
        },
        (error: unknown) => {
          if (isLive(session) && portfolioErrorCode(error) === FEATURE_DISABLED) settingsOff.current = true;
        },
      );
  }

  // The DFX session is this wallet's own (signed in with its DFX login address): only then does a trade page show its
  // form, so a buy always pays out to this wallet and a sell is always paid by it. One that DFX refused as ended is no
  // longer enough for any page opened after that: such a page signs in again.
  const ownDfx = keys !== undefined && dfxAccount.isOwnSession(keys, endedOn === page);

  // The pairs of the swap through DFX: undefined while they are not known, none while wallet-api's feature is off
  // (nothing is asked then) or the wallet shows no Mainnet. The networks are those of the last config answer, which a
  // reload keeps.
  const swapServes = {
    bitcoin: open && families?.includes('bitcoin') ? bitcoinBlockchain(open.bitcoinNetwork) : undefined,
    spark: sparkOn(walletConfig) && networkPolicy?.Spark === true,
  };
  const swapPairs = useSwapPairs(swapFeature(), token, swapServes, portfolioReload);
  const swapOffered = swapPairs !== undefined && swapPairs.length > 0;

  // Whether the open wallet asks for the pairs, undefined while wallet-api's config or the mode is read. Without the
  // asset registry (`assetList`) no asset of a pair can be named, so there is no swap then.
  function swapFeature(): boolean | undefined {
    if (!open || walletConfig === undefined) return undefined;
    if (!SWAP_FEATURES.every((name) => isWalletFeatureEnabled(walletConfig, name))) return false;
    const shown = deskMode(open);
    return shown && shown === 'mainnet' && !hostedTestChain(open.bitcoinNetwork);
  }

  // The swap page requests its code like the pages below: as soon as the open wallet asks for the pairs (wallet-api has
  // the feature on), beside those requests and not after their answers, so a direct visit loads code and data side by
  // side (docs/100-ms-rule.md). The sign-in and the page itself still wait for a pair. While the feature is off or
  // unknown, and once wallet-api named no pair, no code is requested.
  const swapAsked = swapFeature() === true;
  const swapCodeWanted = page === 'swap' && (swapOffered || (swapAsked && swapPairs === undefined));
  useEffect(() => {
    if (swapCodeWanted) swapCode?.();
  }, [swapCodeWanted]);

  // A support page requests its code on arrival, before the sign-in below starts, so code and sign-in run side by side
  // (the code is requested once; a later support page finds it). The KYC page does the same with the code of its flow.
  useEffect(() => {
    if (isSupportPage(page)) supportCode?.();
    if (page === 'kyc') kycCode?.();
  }, [page]);

  // Glass design: the code of the send pages comes beside the desk's requests, so Send opens without waiting for it.
  useEffect(() => {
    if (glass) void preloadSendGlass();
  }, []);

  // A trade page without the wallet's own DFX session signs in on arrival, again when another passkey takes over that
  // page, and again when the DFX session stops being the wallet's own. A tile click is not repeated for the new
  // passkey; its own run drops the stale answer. busy is a dependency so a page sign-in that ends while the passkey
  // has changed gets another turn, deskSend so a page waits out a confirmed wallet payment. busyRef, not busy, is what
  // startDfx reads: the replacement renders before busy=true does. An own session ends the attempt, so a session that
  // later stops being the wallet's own on the same page (expired, another account signed in) gets a new sign-in.
  // The referral page, the support pages and the KYC page sign in the same way; they show their content over the
  // wallet's own session whatever walletTradePages is. They pay nothing to or from the wallet's chain, so the network gate of the
  // trade pages does not apply to them.
  useEffect(() => {
    // A linked trade page may start sign-in only for a network the page can actually use. A held payment can still
    // show its result while the config loads, without starting another sign-in.
    const session = getOpenPasskey();
    if (
      !isDfxPage(page) ||
      // The swap page signs in only for a pair, or for a payment of this session it still has to submit.
      (page === 'swap' && !swapOffered && keptSwapPayment(session) === undefined) ||
      (isTradePage(page) &&
        (!session ||
          session.token !== token ||
          !families?.includes('bitcoin') ||
          deskMode(session) !== 'mainnet' ||
          hostedTestChain(session.bitcoinNetwork)))
    ) {
      pageAttempt.current = undefined;
      return;
    }
    // With the switch off a trade page always hands off, also over the wallet's own session.
    if (ownDfx && (!isTradePage(page) || FeatureFlags.walletTradePages)) {
      pageAttempt.current = undefined;
      return;
    }
    if (pageAttempt.current === `${page}:${getOpenPasskey()?.token}`) return;
    startDfx(page, 'page');
  }, [page, token, busy, deskSend, ownDfx, modeState, families, networkPolicy, swapOffered]);

  // An invitation link signs in to DFX as soon as the passkey is open, until a sign-in of the passkey wallet has
  // carried the invitation: it then belongs to the DFX account on the server, also when the customer buys only days
  // later. A failure shows as a toast, since the wallet home has no note; the next buy or sell, or a passkey
  // opened later, signs in again with the same invitation. The attempt counts only once its run has started: while
  // another run is busy, the effect tries again after it while the invitation is still due, unless that run was a DFX
  // sign-in of the same passkey. The run signs in the passkey open when it starts, as the bank sign-in does.
  useEffect(() => {
    if (!dfxAccount.invitationPending || !token || !keys || busy || invitationAttempt.current === token) return;
    // On a trade page the page's own sign-in carries the invitation, and it waits for the config answer (the network
    // gate above): wait for that answer too, so the page signs in once.
    if (isTradePage(page) && families === undefined) return;
    // The swap page the same way, once its pairs are known.
    if (page === 'swap' && swapPairs === undefined) return;
    void run(async (_client, session, isCurrent) => {
      invitationAttempt.current = session.token;
      if (!canUseKeys(session)) return;
      try {
        // Over another account's live DFX session this asks too; Cancel leaves the invitation due for the next
        // sign-in of this wallet and does not ask again for this passkey.
        await connectDfx(session, isCurrent);
      } catch (caught) {
        // A passkey closed or replaced meanwhile has nothing left to tell about its sign-in.
        if (isLive(session)) displayToast(translate('screens/home', passkeyMessage(caught)));
      }
    });
  }, [dfxAccount.invitationPending, token, keys, busy, page, families, swapPairs]);

  // Total and chart for the chosen currency and period, from the wallet-api balance history (or the
  // BTC price history for an empty wallet). On a currency or period change a cached answer of the same
  // source paints at once and is replaced by the fresh one. A new source (sign-in, reload, after a send)
  // drops the cache, so total and fiat row wait for the fresh answer instead of showing the value from
  // before. An answer for a key that is no longer shown is only cached, and only while its source is
  // the current one and its session is still open. While the portfolio is on, the card shows its total and chart, and
  // no row of the home shows the account's value, so it is not read. Nor is it while Lightning is on, or the session's
  // test chain shares its asset with another chain wallet-api offers: the card then does not show it (accountPartial).
  // The whole wallet renders again for each of these answers and those of the portfolio below: they render in the
  // background (renderBehind), so the selection that was just tapped keeps its frames.
  const balanceChartRead = !portfolioOn && (!(open && partOfAsset(open.bitcoinNetwork)) || balance !== undefined);
  useEffect(() => {
    if (!chartSource || !balanceChartRead) return;
    // Every account load sets a new source; one of the same session and wallet (a live event, the poll while wallet-api
    // syncs) keeps the cache and the shown chart until its answer is in, and a failed read of it keeps them too. A reload
    // clears the source first (reloadWallet), so it still starts empty.
    const renewed = renewedChartSource(cachedSource.current, chartSource);
    if (cachedSource.current !== chartSource) {
      cachedSource.current = chartSource;
      if (!renewed) clearChartCache();
    }
    const key = chartCacheKey(chartSource.blockchain, chartSource.addresses, currentSymbol, period);
    const keep = (shown: ChartState | undefined) => renewed && shown?.key === key && shown.data !== undefined;
    renderBehind(() => setChart((shown) => (keep(shown) ? shown : { key, data: readChartCache(key) })));
    let current = true;
    loadWalletChart(walletApiRef.current, chartSource.blockchain, chartSource.addresses, currentSymbol, period)
      .then((data) => {
        if (cachedSource.current === chartSource && isLive(chartSource.session)) writeChartCache(key, data);
        if (current) renderBehind(() => setChart({ key, data }));
      })
      .catch(() => {
        if (current) renderBehind(() => setChart((shown) => (keep(shown) ? shown : { key, failed: true })));
      });
    return () => {
      current = false;
    };
  }, [chartSource, currentSymbol, period, balanceChartRead]);

  // The portfolio of the session in the chosen currency, its history for the chosen period and the registry,
  // each read from wallet-api as soon as its config has the feature portfolioHistory on: none waits for the discovery
  // above, and the screen never waits for them. A cached answer of the same session paints at once and is replaced by the
  // fresh one; an answer of a session that is no longer open is dropped.
  // 403 WalletFeatureDisabled: wallet-api has the portfolio off, so the screen shows the balance chart instead.
  function portfolioFailed(error: unknown): void {
    if (portfolioErrorCode(error) === FEATURE_DISABLED) setPortfolioDisabled(true);
  }

  useEffect(() => {
    if (!portfolioOn || token === undefined) return;
    return followPortfolio(
      walletApiRef.current.getAssets(),
      token,
      (data) => setRegistry({ data }),
      // A failed read keeps a shown registry (a live event reads it again in the background); a reload and a new session
      // clear it first, so their failure still shows. wallet-api switching it off (403) always counts.
      (error) =>
        setRegistry((shown) => {
          if (portfolioErrorCode(error) === FEATURE_DISABLED) return { disabled: true };
          return shown?.data ? shown : { failed: true };
        }),
      writeRegistryCache,
    );
  }, [token, portfolioOn, portfolioReload]);

  // A failed read keeps the last answer of the same key.
  useEffect(() => {
    if (!portfolioOn || token === undefined) return;
    const key = currentSymbol;
    const cached = readPortfolioCache(key);
    renderBehind(() => setPortfolio({ key, data: cached }));
    return followPortfolio(
      loadPortfolio(walletApiRef.current, key),
      token,
      (data) => renderBehind(() => setPortfolio({ key, data })),
      (error) => {
        portfolioFailed(error);
        renderBehind(() => setPortfolio({ key, data: cached, failed: true }));
      },
      (data) => writePortfolioCache(key, data),
    );
  }, [token, portfolioOn, currentSymbol, portfolioReload]);

  useEffect(() => {
    if (!portfolioOn || token === undefined) return;
    const key = historyKey(currentSymbol, period);
    const cached = readHistoryCache(key);
    renderBehind(() => setPortfolioHistory({ key, data: cached }));
    return followPortfolio(
      loadPortfolioHistory(walletApiRef.current, currentSymbol, period),
      token,
      (data) => renderBehind(() => setPortfolioHistory({ key, data })),
      (error) => {
        portfolioFailed(error);
        renderBehind(() => setPortfolioHistory({ key, data: cached, failed: true }));
      },
      (data) => writeHistoryCache(key, data),
    );
  }, [token, portfolioOn, currentSymbol, period, portfolioReload]);

  // The history list the home page shows: the Bitcoin history without the merged one's client or while the merged
  // history shows it as its fallback, else the merged rows it shows; none while its first page loads or failed.
  function deskHistory(session: OpenPasskey): WalletDisplayHistory | undefined {
    const shown = historyShown?.token === session.token ? historyShown : undefined;
    if (businessClient && shown?.list !== 'bitcoin') {
      return shown?.list === 'merged' ? { list: 'merged', rows: shown.rows, truncated: shown.truncated } : undefined;
    }
    return (
      account && {
        list: 'bitcoin',
        rows: displayHistoryRows(account.history),
        truncated: 'historyComplete' in account && account.historyComplete === false,
      }
    );
  }

  // Whether wallet-api offers the Bitcoin chain `session` runs on (`networks` of a config answer of this session): what
  // holds that chain's coins or rows (its history, also in the display copy) needs it.
  function bitcoinNetworkOffered(session: OpenPasskey): boolean {
    return networkPolicy !== undefined && networkPolicy[bitcoinBlockchain(session.bitcoinNetwork)];
  }

  // Whether the last successful config answer offered EVM. The display copy reads it: the copy holds the state of the last
  // sync, so a config request that fails afterwards neither removes nor hides it. So does the choice of the Receive page
  // (receivePages), which keeps an open address. Whether the desk shows EVM follows evmOffered.
  const evmSynced = families?.includes('evm') === true;

  // Whether Mainnet offers anything on `session`: a network of its choice, or the EVM address (network Ethereum).
  function mainnetOffered(session: OpenPasskey, evm = evmOffered === true): boolean {
    return offersMode('mainnet', networkPolicy, session.bitcoinNetwork, evm);
  }

  // The mode the wallet shows for `session`, undefined while the account's mode is read: the account's mode (switch
  // walletExpertMode; Mainnet without it), or, once wallet-api named its networks, the other mode where only that one
  // offers any (offeredMode), also with the switch off, which only decides whether the account can choose a mode in the
  // settings. The account's stored mode itself never changes by it.
  function deskMode(session: OpenPasskey, evm = evmOffered === true): NetworkMode | undefined {
    const chosen = shownMode(modeState, session.token);
    if (networkPolicy === undefined) return chosen;
    return offeredMode(chosen, (shown) => offersMode(shown, networkPolicy, session.bitcoinNetwork, evm));
  }

  // Whether the Bitcoin account of a session on `bitcoinNetwork` is only a part of its asset: Lightning (Spark) is a
  // second network of the asset Bitcoin, and wallet-api lists every test network under one test asset. Only wallet-api's
  // `holdings` answer an asset over its networks, so the account's value is then no total of the home either.
  function partOfAsset(bitcoinNetwork: PasskeyBitcoinNetwork): boolean {
    return sparkOn(walletConfig) || sharesTestAsset(networkPolicy, bitcoinNetwork);
  }

  // What the home page shows of wallet-api's answers, as the display copy of the offline view: the total and the rows of
  // the shown currency, and the rows of the shown history list. The chart is left out. Only what the desk itself shows:
  // wallet-api's portfolio (which answers only the holdings of its effective networks, one per asset, with their total),
  // and Bitcoin's history only while Bitcoin Onchain is offered. No amount of the Bitcoin account is kept.
  function deskDisplay(session: OpenPasskey, at: number): WalletDisplay {
    const portfolioData = portfolio?.key === currentSymbol ? portfolio.data : undefined;
    const holdings = portfolioData?.holdings;
    const chartData =
      chartSource && chart?.key === chartCacheKey(chartSource.blockchain, chartSource.addresses, currentSymbol, period)
        ? chart.data
        : undefined;
    const listShown = portfolioOn && !registry?.disabled;
    // The Bitcoin account alone is not the whole asset while Lightning is on or another chain shares its test asset
    // (accountPartial below).
    const partial = partOfAsset(session.bitcoinNetwork);
    return {
      v: DISPLAY_VERSION,
      accountId: session.accountId as string,
      syncedAt: at,
      currency: currentSymbol,
      network: session.bitcoinNetwork,
      total: (portfolioOn ? portfolioData?.total : partial ? undefined : chartData?.total) ?? undefined,
      testValue: portfolioOn ? portfolioData?.testValue : partial ? undefined : chartData?.testValue,
      holdings: listShown && holdings && registry?.data ? displayHoldings(holdings) : undefined,
      // The home then says that the assets are not available, offline as well: wallet-api's list is off, or its portfolio
      // named no holdings.
      ...((!listShown || (portfolioData && !holdings)) && { holdingsMissing: true }),
      history: bitcoinNetworkOffered(session) ? deskHistory(session) : undefined,
    };
  }

  // After every successful sync, and as its later answers (portfolio, registry, chart) arrive, the display copy is
  // replaced with what the desk shows: in this tab's memory and, beside the reload entry, on the device
  // (keepWalletDisplay). Nothing is written while the desk is offline, between the start of a reload and its successful
  // load (also not a merged history that failed meanwhile), nor while handbook values (balance, assets, history) stand
  // in for wallet-api's answers.
  const handbookValues = balance !== undefined || assets !== undefined || history !== undefined;
  useEffect(() => {
    const session = getOpenPasskey();
    if (!FeatureFlags.walletOfflineView || handbookValues || reloading) return;
    if (!session || syncedAt === undefined || !online || unreachable || networkPolicy === undefined) return;
    // The copy holds Mainnet's state: where the wallet does not show Mainnet, or Mainnet offers nothing, by wallet-api's
    // networks of this sync, no copy stays (also none of an earlier state, on the device either). While the account's
    // mode is still read, the copy is neither written nor removed.
    const shown = deskMode(session, evmSynced);
    if (shown === undefined) return;
    if (shown !== 'mainnet' || !mainnetOffered(session, evmSynced)) {
      void forgetWalletDisplay(session);
      return;
    }
    const display = deskDisplay(session, syncedAt);
    showWalletDisplay({ token: session.token, display });
    void keepWalletDisplay(session, display);
  }, [
    networkPolicy,
    families,
    modeState,
    syncedAt,
    online,
    unreachable,
    reloading,
    account,
    portfolio,
    registry,
    chart,
    currentSymbol,
    portfolioOn,
    historyShown,
    businessClient !== undefined,
  ]);

  // Back online: the desk loads the wallet again; a successful sync ends the offline view.
  useEffect(() => {
    const back = online && !wasOnline.current;
    wasOnline.current = online;
    if (back && FeatureFlags.walletOfflineView) reloadOpenWallet();
  }, [online]);

  // A trade page's form holds the wallet (its payment from the click on, a kept sell payment), or a support page holds
  // its way back: the page keeps showing it (tradeRun). When the hold ends - the payment went through, failed, or the page was left - while wallet-api counted
  // as unreachable, the desk loads the wallet again, as after its own send: only a successful load ends the offline
  // view, and nothing else asks wallet-api again once it answers while the switch walletLiveUpdates is off (its value
  // per environment is in `src/config/features/`). The effect runs on a change of the hold, and on mount, where
  // `unreachable` is still false.
  useEffect(() => {
    if (tradeBusy) setTradeRun(currentPage.current);
    else if (online && unreachable && FeatureFlags.walletOfflineView) reloadOpenWallet();
  }, [tradeBusy]);
  useEffect(() => {
    if (!ultraHeld && online && unreachable && FeatureFlags.walletOfflineView) reloadOpenWallet();
  }, [ultraHeld]);

  const submissionPending = deskSend?.operation !== undefined;
  // A payment of an imported wallet that is still being sent after a page change closed its sheet; the desk renders
  // again when one starts or ends.
  useSyncExternalStore(subscribeImportPayments, importPaymentsVersion, importPaymentsVersion);
  const importSending = importPaymentInFlight(open);
  const sendProgress =
    open && deskSend?.kind === 'desk' && sameSession(deskSend.session, open)
      ? (deskSend.progress as SendProgress | undefined)
      : // While a sale holds the payment slot, the outcome the desk showed before it stays the outcome of Send.
        (deskOutcomeBehindSale(open) as SendProgress | undefined);

  // The outcome lives outside this instance, so a desk that mounts after the send settles still announces it
  // once. The send pages show the result themselves; every other page uses the toast.
  useEffect(() => {
    if (!sendProgress || sendProgress.status === 'submitting') return;
    if (!claimSendToast(sendProgress)) return;
    // A payment wallet-api took and the network refused is known by its row (checkedSubmit): it may still be confirmed
    // and is announced with its open outcome, as the Send page shows it, never as sent.
    const refused = sendProgress.status === 'done' && sentNotFinal(submittedPayment(sendProgress.result.txid));
    displayPaymentToast(
      sendProgress.status === 'done'
        ? refused
          ? translate('screens/home', PAYMENT_NOT_FINAL)
          : `${translate('screens/home', 'Sent')}: ${sendProgress.result.txid}`
        : translate('screens/home', sendProgress.error),
    );
  }, [sendProgress]);

  // Offline (the browser, or wallet-api on the last load): the last synced state of this session, read-only, on every
  // wallet page. A payment in flight keeps its page, and so does a send page that shows the outcome of a payment of
  // this session: after a submission without an answer it is the only place that says the payment may have been sent
  // and submits the same signed payment again (Try again); the reload after that submission fails while wallet-api is
  // away. The same holds for a sell payment of this session whose submission got no answer (kept by the sell page in
  // the session, also after that page was left): while the browser is online the send pages lead to it (To bank, which
  // needs the network), and the sell page submits it again, until it is sent or refused for good. A trade page whose
  // form held the wallet during this visit keeps showing that payment's result, and a support page that held keeps its
  // outcome (a ticket sent or refused, an e-mail step's answer, a chat message marked Not sent). The wallet's own bank
  // purchase that holds a transfer (tradeHolding: its bank details are open, the customer may have paid already) keeps
  // its page too, so the transfer stays in sight and can be copied, and back online the same quote is confirmed.
  // Without a synced state the desk shows as before.
  // A step of the glass send that fills the screen like Buy and Sell (PasskeySendPanel reports it).
  const [sendFit, setSendFit] = useState(false);
  const sendPage = page === 'send' || page === 'send-address';
  const keptSell = open !== undefined && keptSellPayment(open) !== undefined;
  // In the glass design the way to it is the selection behind Send.
  const sendOutcomeShown =
    (sendPage && sendProgress !== undefined) || ((sendPage || page === 'send-choice') && keptSell && online);
  // The payment of a swap the tab keeps for the session (passkey-session.ts). One a reload of the tab left behind is
  // found again by the page of the swap, in wallet-api's list, and kept there from then on.
  const keptSwap = open !== undefined && keptSwapPayment(open) !== undefined;
  const tradeOutcomeShown =
    tradeRun === page ||
    (page === 'sell' && keptSell) ||
    (page === 'swap' && keptSwap) ||
    (page === 'buy' && tradeHolding);
  const offlineDisplay =
    open &&
    FeatureFlags.walletOfflineView &&
    (!online || unreachable) &&
    !submissionPending &&
    !tradeBusy &&
    !sendOutcomeShown &&
    !tradeOutcomeShown &&
    !(page === 'ultra' && ultraHeld) &&
    // The display copy holds Mainnet's state: it never shows while the wallet shows Testnet (also where only Testnet is
    // offered, deskMode) or reads its mode.
    deskMode(open, evmSynced) === 'mainnet' &&
    !hostedTestChain(open.bitcoinNetwork)
      ? shownDisplay?.token === open.token && shownDisplay.display
      : undefined;

  // Pull to reload on the home of the installed app, while no sheet lies over it, the browser is online and the desk
  // does not show its offline view (offlineDisplay); a pull while any run of the desk or a payment holds it is ignored.
  // Without a display copy an unreachable wallet-api keeps the normal home, and a pull there reloads like its button.
  // The scroll box of the page is the layout's (`.dfx-wallet-scroll`).
  const pull = usePullToRefresh(
    homeReload && open !== undefined && page === 'home' && !sheet && online && !offlineDisplay,
    busy || submissionPending,
    refreshHome,
    scrollRef,
  );

  // The mode the wallet shows (deskMode).
  const mode = open && deskMode(open);
  // The send page a contact is chosen for: the form of Bitcoin on Mainnet, the one Send page of Testnet. The chosen
  // contact belongs to that page only.
  const contactSendPage = mode === 'testnet' ? 'send' : 'send-address';
  useEffect(() => {
    if (mode !== undefined && page !== contactSendPage) forgetChosenContact();
  }, [page, mode, contactSendPage]);
  const contactShown = useShownContact(contactsOn && page === contactSendPage ? open?.token : undefined);

  // Without a pair there is no swap page: a link to it leads to the wallet home. A payment of this session that the page
  // holds, kept or just made stays in sight, as on a trade page.
  const swapHeld = tradeBusy || tradeOutcomeShown;
  const swapRefused = page === 'swap' && swapPairs !== undefined && !swapOffered && !swapHeld;
  useEffect(() => {
    if (swapRefused) navigate(WALLET_PATHS.home, { replace: true });
  }, [swapRefused]);

  if (!open) return <StyledVerticalStack gap={2} center />;

  const t = (key: string) => translate('screens/home', key);
  const network = open.bitcoinNetwork;
  const receiveIndex = open.receiveIndex;
  // The networks wallet-api offers in a mode on this session (none before its config answered).
  const modeNetworks = (shown: NetworkMode) => networksOf(shown, networkPolicy, network);
  // EVM by the newest answer (evmNetworksOn), the other families by the last one.
  const shownFamilies = RECEIVE_FAMILIES.filter((family) =>
    family === 'evm' ? evmOffered : families?.includes(family),
  );
  const evmNetworks = evmNetworksOn ?? [];
  const mainnetShown = mode === 'mainnet';
  // Receive and Send as the pages of the networks wallet-api offers (networkPage): always in Expert mode; without it
  // wherever wallet-api's networks decide the page - Testnet, or a Mainnet with one network or none and no EVM address
  // (one opens at once, none says so). A Mainnet with several networks keeps the receive panel of the families and the
  // Bitcoin send panel; one that also offers the EVM address keeps that send panel and receives on the network page
  // (receivePages).
  const mainnetOptions = modeNetworks('mainnet').length + (shownFamilies.includes('evm') ? 1 : 0);
  const networkPages =
    expertModeOn() ||
    (networkPolicy !== undefined && (mode === 'testnet' || (mainnetOptions < 2 && !shownFamilies.includes('evm'))));
  const openSheet = (next: typeof sheet) => {
    if (sheetRef.current === undefined) sheetOrigin.current = document.activeElement as HTMLElement | null;
    sheetGeneration.current += 1;
    sheetRef.current = next;
    sheetSession.current = getOpenPasskey();
    setNote(undefined);
    setSheet(next);
  };
  const requestCloseSheet = () => {
    if (!busyRef.current) closeSheet();
  };
  // The block sheet opens with the warning for the last passkey and drops it only when wallet-api's credential list
  // marks no passkey of this account as the last active one (`lastActive`); the app never counts the list itself. A
  // failed list keeps the warning: it is the safe side. While the feature lastPasskeyWarning is off, the sheet is the
  // one of develop: no warning, no list request, no confirmLast.
  // The confirmation itself can revoke the session. Do not open it over an outstanding send, also not over a payment
  // of an imported wallet.
  const revokeHeld = () =>
    busyRef.current || getDeskSend()?.operation !== undefined || importPaymentInFlight(getOpenPasskey());
  // False where it may not open now.
  const openRevoke = (): boolean => {
    if (revokeHeld()) return false;
    setRevokeAcknowledged(false);
    const warn = FeatureFlags.lastPasskeyWarning;
    setRevokeLast(warn);
    // Imported wallets only this passkey opens (M-03 part B); without the switch walletSeedImport no check.
    setRevokeImports(FeatureFlags.walletSeedImport ? 'checking' : []);
    openSheet('revoke');
    if (FeatureFlags.walletSeedImport) {
      // An answer for a sheet that was closed or replaced in the meantime is dropped.
      const importGeneration = sheetGeneration.current;
      void importsOnlyThisPasskeyOpens(getOpenPasskey()).then((names) => {
        if (importGeneration === sheetGeneration.current) setRevokeImports(names ?? 'unknown');
      });
    }
    if (!warn) {
      revokeList.current = undefined;
      return true;
    }
    const generation = sheetGeneration.current;
    revokeList.current = generation;
    createWalletClient()
      .credentials(open)
      .then((rows) => {
        // A refusal of wallet-api (409 LastCredential) is newer than this list and keeps the warning.
        if (revokeList.current !== generation || !sameSession(getOpenPasskey(), open)) return;
        setRevokeLast(rows.some((row) => row.lastActive === true));
      })
      .catch(() => undefined);
    return true;
  };
  // Opens the content of a settings page (glass design); false for what this wallet does not have.
  const openSettingsPage = (target: SettingsPage): boolean => {
    if (target === 'wallets') {
      if (!open.wallets) return false;
      openSheet('wallets');
      return true;
    }
    if (target === 'revoke') {
      return open.email === undefined && openRevoke();
    }
    if (!canUseKeys(open)) return false;
    if (target === 'words') {
      openSheet('words');
      return true;
    }
    if (!FeatureFlags.walletExit) return false;
    try {
      const details = exitDetails(open.keys);
      openSheet('exit');
      setExit(details);
      return true;
    } catch {
      return false;
    }
  };
  const revoke = () => {
    // A payment of an imported wallet runs on this session: no revoke until it ended.
    if (importPaymentInFlight(getOpenPasskey())) return;
    void run(async (client, session, isCurrent) => {
      await withDeskRevocation(async () => {
        try {
          await client.revoke(session, { confirmLast: revokeLast });
        } catch (caught) {
          // Another passkey of the account was blocked since the sheet opened: show the warning and ask again.
          if (!passkeyLastCredential(caught) || !isCurrent()) throw caught;
          revokeList.current = undefined;
          setRevokeLast(true);
          setRevokeAcknowledged(false);
          setNote(PASSKEY_NOW_ONLY_ONE);
          return;
        }
        // A revoked passkey's wallet does not stay unlocked on this device.
        await client.forgetOnDevice(session).catch(() => undefined);
        // Nor do the device's records of its Lightning payments (security review A3).
        await forgetSparkPayments();
        setWords(undefined);
        setSheet(undefined);
        if (sameSession(getOpenPasskey(), session)) {
          endSession();
          onRevoked();
          // The page of a blocked passkey is no place to sign in again.
          if (page !== 'home') navigate(WALLET_PATHS.home, { replace: true });
        }
      });
    });
  };
  const copyText = async (text: string, done: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is not available.');
      await navigator.clipboard.writeText(text);
      displayToast(t(done));
    } catch {
      // A missing clipboard and a refused write (a NotAllowedError, also the name of a dismissed passkey prompt)
      // both mean the text was not copied.
      displayToast(t('Clipboard is not available.'));
    }
  };
  const copyAddress = (address: string) => copyText(address, 'Address copied');
  const endSession = () => {
    getOpenPasskey()?.keys?.wipe();
    getOpenPasskey()?.wallets?.wipe();
    getOpenPasskey()?.password?.lock();
    wipeImports(getOpenPasskey()?.imports);
    resetUnshownErrorCode();
    clearChartCache();
    clearPortfolioCache();
    setOpenPasskey(undefined);
    markWalletClosed();
    dfxAccount.disconnect().catch(() => undefined);
  };
  // Sign out: locks the wallet, ends its wallet-api session and the DFX account session the passkey opened.
  // The device's records of the Lightning payments go with it (security review A3).
  const signOut = () => {
    closeSheet();
    lockWallet('signed-out');
    dfxAccount.disconnect().catch(() => undefined);
    void forgetSparkPayments();
  };
  const startAnother = () => {
    // A confirmed send still holds this passkey. Wiping the ring now would drop it before submission. The same holds for
    // a payment of an imported wallet.
    if (getDeskSend()?.operation || importPaymentInFlight(getOpenPasskey())) return;
    wordsGeneration.current += 1;
    wordsKeys.current = undefined;
    setWords(undefined);
    setSheet(undefined);
    endSession();
    // Another passkey on this device: the records of the Lightning payments of this wallet go (security review A3).
    void forgetSparkPayments();
  };
  const readReceive = (family: DerivedReceiveFamily): string => {
    const session = getOpenPasskey();
    if (!session?.keys) throw new Error('locked');
    return receiveAddress(session.keys, family, session.receiveIndex);
  };
  // The wallet's Lightning address on the Receive screen, from wallet-api through the wallet client.
  const readLightningAddress = (): Promise<LightningAddressState> => {
    const session = getOpenPasskey();
    if (!session?.keys) return Promise.reject(new Error('locked'));
    return createWalletClient().lightningAddress(session, session.keys);
  };
  // develop's sendReview requires the own change address passkeySend names. #1725's desk called
  // sendReview with the form input alone; that no longer typechecks.
  const sendPayment: SendPayment = async (input, confirm) => {
    const paymentSession = getOpenPasskey();
    const pending = getDeskSend();
    if (pending?.operation) {
      if (pending.kind === 'desk' && paymentSession && sameSession(pending.session, paymentSession)) {
        return pending.operation as Promise<SendResult>;
      }
      throw new Error(SEND_IN_FLIGHT);
    }
    if (!paymentSession) throw new Error(PASSKEY_LOCKED);
    clearDeskSendProgress(paymentSession);
    let held: { review: SendReview } | undefined;
    const slot: { operation?: Promise<SendResult> } = {};
    const operation = passkeySend(input, async (prepared, changeAddress) => {
      const checked = sendReview(prepared, { ...input, changeAddress });
      // Switch walletFiatValues: wallet-api's values of the amount and the fee ride along for display only.
      const review = FeatureFlags.walletFiatValues ? withPrepareFiat(checked, prepared.prepare) : checked;
      const accepted = await confirm(review);
      if (!accepted) return false;
      // Reserve synchronously once this session is still the open one. A second confirmation sees the
      // promise and does not submit another payment. Review always yields, so the assignment below
      // has stored this promise before the reservation reads it.
      const reserved = slot.operation as Promise<SendResult>;
      if (!reserveDeskSend(paymentSession, reserved, { status: 'submitting', input, review })) return false;
      held = { review };
      return true;
    });
    slot.operation = operation;
    try {
      const sent = await operation;
      if (held) {
        settleDeskSend(paymentSession, operation, { status: 'done', input, review: held.review, result: sent });
      }
      reloadOpenWallet();
      return sent;
    } catch (caught) {
      if (held) {
        settleDeskSend(paymentSession, operation, {
          status: 'failed',
          input,
          review: held.review,
          error: sendFailureText(caught),
          // The panel that confirmed it prepares the payment again (PasskeySendPanel).
          ...(prepareEnded(caught) ? { ended: true } : {}),
          ...keptFailure(caught),
        });
        // wallet-api may hold the payment although the answer was lost: its account answer says so at once.
        reloadOpenWallet();
      }
      throw caught;
    }
  };
  // Try again after a payment failed with its signed transaction kept: passkeyResubmit submits that transaction
  // again and prepares nothing. It holds the send slot and settles the same progress as the first attempt.
  const resubmitPayment: ResubmitPayment = async (failure, input, review) => {
    const paymentSession = getOpenPasskey();
    if (!paymentSession) throw new Error(PASSKEY_LOCKED);
    const slot: { operation?: Promise<SendResult> } = {};
    let held = false;
    const operation = Promise.resolve().then(() => {
      const reserved = slot.operation as Promise<SendResult>;
      if (!reserveDeskSend(paymentSession, reserved, { status: 'submitting', input, review })) {
        throw new Error(SEND_IN_FLIGHT);
      }
      held = true;
      return passkeyResubmit(failure);
    });
    slot.operation = operation;
    try {
      const sent = await operation;
      settleDeskSend(paymentSession, operation, { status: 'done', input, review, result: sent });
      reloadOpenWallet();
      return sent;
    } catch (caught) {
      settleDeskSend(paymentSession, operation, {
        status: 'failed',
        input,
        review,
        error: paymentErrorText(caught),
        ...(prepareEnded(caught) ? { ended: true } : {}),
        ...keptFailure(caught, failure),
      });
      // As after the first attempt: wallet-api may hold the resubmitted payment although the answer was lost.
      if (held) reloadOpenWallet();
      throw caught;
    }
  };

  // Runs only from the words sheet once every warning there is confirmed: the passkey is asked for
  // the words after the confirmations, never before. The words stay in this tab's memory. A password wallet (no PRF)
  // opens its words with the password entered on the sheet instead; a failure there names the password's message.
  async function showWords(password?: string): Promise<void> {
    await run(async (client, session) => {
      if (!canUseKeys(session)) return;
      const generation = ++wordsGeneration.current;
      wordsKeys.current = session.keys;
      setWords(undefined);
      const exported = session.password
        ? // The sheet hands the password over for a password wallet (askPassword).
          await client.passwordWords(session, password as string).catch((caught: unknown) => {
            // A password refusal shows its own sentence; any other failure keeps its code for the table text.
            const text = passkeyPasswordError(caught);
            throw text === undefined ? caught : new Error(text);
          })
        : await client.exportMnemonic(session);
      const current = getOpenPasskey();
      if (generation === wordsGeneration.current && current?.keys === session.keys) setWords(exported);
    });
  }

  // Each page records where it was opened from. Opened from its parent, Back walks history back instead
  // of adding an entry. Reached otherwise (reload, deep link, or the desk shown on /login), Back replaces
  // the page with its parent, so it never returns to a screen outside the wallet.
  const openPage = (next: WalletSubpage, fromChoice?: boolean): void => {
    const state: WalletNavigationState = { walletParent: location.pathname };
    if (fromChoice && next === 'receive') {
      navigate({ pathname: WALLET_PATHS[next], search: '?network=bitcoin' }, { state });
    } else if (fromChoice) navigate({ pathname: WALLET_PATHS[next] }, { state, clearParams: ['network'] });
    else navigate(WALLET_PATHS[next], { state });
  };
  const leavePage = (current: WalletSubpage) => {
    // The support list and the contact book opened from the settings lead back to the settings, open again over the
    // wallet home.
    if (
      (current === 'support' || current === 'contacts') &&
      supportFromSettings !== undefined &&
      supportFromSettings === getOpenPasskey()?.token
    ) {
      reopenSettings.current = true;
    }
    // The KYC page returns to the page named in its URL (walletKycReturn) the same way; its return parameter stays behind.
    if (openedFromParent(location.state, current, location.search, walletSwitchOn, Boolean(glass))) navigate(-1);
    else if (current === 'kyc') {
      navigate(
        { pathname: WALLET_PATHS[walletKycReturn(location.search, walletSwitchOn)] },
        { replace: true, clearParams: [WALLET_KYC_RETURN] },
      );
    } else {
      navigate(WALLET_PATHS[walletParent(current, location.search, walletSwitchOn, Boolean(glass))], { replace: true });
    }
  };
  // An entry of the settings: its page in the glass design, else its sheet.
  const openSettingsEntry = (target: SettingsPage): void => {
    if (glass) {
      closeSheet();
      openPage(target);
    } else if (target === 'revoke') openRevoke();
    else openSheet(target);
  };
  // Support of the settings (switch walletSupport): the list of the support tickets, a page of the wallet. The settings
  // show only on the wallet home, and leaving the home closes them (the page change above).
  const openSupport = () => {
    openPage('support');
    supportFromSettings = getOpenPasskey()?.token;
  };
  // The contact book. `fromSettings`: it was opened from the settings, which Back opens again (supportFromSettings).
  // Opened from the selection behind Send or from the send page, nothing is remembered: Back leads to the page
  // walletParent names, and a memory of the settings left by an earlier opening is dropped.
  const openContacts = (fromSettings: boolean) => {
    openPage('contacts');
    supportFromSettings = fromSettings ? getOpenPasskey()?.token : undefined;
  };
  // A payment to an address of a contact: the send page takes the place of the contact book, so its Back leads where the
  // contact book was opened. The address goes through the send page's own check like a pasted one.
  const sendToContact = (session: OpenPasskey, contact: ChosenContact): void => {
    clearDeskSendProgress(session);
    chooseContact(session.token, contact);
    navigate(
      { pathname: WALLET_PATHS[contactSendPage] },
      { state: location.state, replace: true, clearParams: ['network'] },
    );
  };

  // `fromChoice`: from a selection or the welcome view of the glass design, whose Send opens the form with the amount and
  // the address and whose Receive names Bitcoin. Testnet has its own networks: its pages open as from the dock.
  function onAction(action: WalletAction, fromChoice?: boolean): void {
    if (getDeskSend()?.operation) return;
    const openNow = getOpenPasskey();
    if (!openNow || !canUseKeys(openNow)) return;
    const bitcoin = fromChoice && mainnetShown;
    // A payment that may have been sent stays: the send page shows it with Try again, never a form for a new payment.
    if (action === 'Send' && !keepsPayment(sendProgress)) clearDeskSendProgress(openNow);
    // The camera of the glass design leaves the linked network of the desk behind as well.
    if (action === 'Send') openPage(bitcoin ? 'send-address' : 'send', glass !== null && mainnetShown);
    else openPage('receive', bitcoin);
  }

  // Saves one field of the account's mode (passkey-network-mode.ts) for the open session. The settings disable the
  // choice while a payment of the wallet is being submitted (busy), so no submitted payment changes its network or its
  // page.
  function chooseMode(session: OpenPasskey, patch: { expertMode: boolean } | { networkMode: NetworkMode }): void {
    void saveMode(session.token, patch, (body) => createWalletClient().saveWalletMode(session, body));
  }

  // The dock and the QR and camera pages open the same trade pages.
  function onBank(target: TradePage): void {
    startDfx(target, 'tile');
  }

  const receiveLabel: Record<DerivedReceiveFamily, string> = {
    evm: t('Ethereum & EVM'),
    bitcoin: t(bitcoinLabel(network)),
  };
  const sessionKeys = canUseKeys(open) ? open.keys : undefined;
  const readAddress = (keys: KeyRing, family: DerivedReceiveFamily): ShownReceive => {
    const label = receiveLabel[family];
    try {
      if (receiveError === family) throw new Error();
      return { family, label, address: receiveAddress(keys, family, open.receiveIndex) };
    } catch (caught) {
      return { family, label, error: t(passkeyMessage(caught)) };
    }
  };
  // The EVM address shows nowhere before wallet-api has stored it (passkey-evm-registration.ts), and wherever it shows
  // on simulated networks, the warning stands with it.
  const addressUsable = (family: string) => family !== 'evm' || evmRegistration === 'confirmed';
  const evmTestNote = evmSimulated() ? (
    <div className="px-4 pb-3">
      <PasskeyEvmWarning networks={evmNetworks} />
    </div>
  ) : null;
  // The details of a home without the asset list list every address; the asset list shows each in the rows of its family.
  const receiveRows: ShownReceive[] =
    expanded && sessionKeys !== undefined
      ? shownFamilies
          .filter(derivedFamily)
          .filter(addressUsable)
          .map((family) => readAddress(sessionKeys, family))
      : [];
  // The total is the fiat value of the last wallet-api balance point for the shown currency and
  // period; wallet-api marks a test network's value. The state of an older key is not shown.
  const shownKey = chartSource && chartCacheKey(chartSource.blockchain, chartSource.addresses, currentSymbol, period);
  const shownChart = chart?.key === shownKey ? chart : undefined;
  const accountTotal = shownChart?.data?.total;
  // The portfolio answers of the shown currency and period; the state of an older key is not shown. wallet-api answers
  // only the holdings of its effective networks with their total, and no history point while one is left out
  // (DFXswiss/wallet-api#233): the desk shows its answers as they come.
  const shownPortfolio = portfolio?.key === currentSymbol ? portfolio : undefined;
  const shownPortfolioHistory =
    portfolioHistory?.key === historyKey(currentSymbol, period) ? portfolioHistory : undefined;
  const portfolioTotal = shownPortfolio?.data?.total ?? undefined;
  // The Bitcoin account holds only what is on chain. While Lightning (Spark) is on, the asset Bitcoin has a second
  // network, and only wallet-api's `holdings` answers the asset over both (owner's rule: a balance is listed by asset,
  // never by blockchain; the app adds nothing itself). Without the portfolio the card then shows neither its total nor
  // its chart: each would look like the whole balance. The amounts stay in Receive, Send and the transactions. The same
  // holds for a test chain whose test asset another network wallet-api offers shares (every test network carries
  // test:BTC): its account is one chain of that asset.
  const accountPartial = partOfAsset(network);
  // The card shows the portfolio's total while the portfolio is on.
  let total = portfolioOn ? portfolioTotal : accountPartial ? undefined : accountTotal;
  if (balance) total = balance[fiatKey(currentSymbol)];
  const chartShown =
    families === undefined ||
    (families.includes('bitcoin') && canUseKeys(open) && (!accountPartial || Boolean(balance)));
  // wallet-api's `holdings` are the only source of an amount per asset on the home. Without the list (portfolio or registry
  // off) the home says that the assets are not available; the amount of the Bitcoin account never stands in for them.
  const assetListShown = portfolioOn && !registry?.disabled;
  const shownHistory: PasskeyHistory | undefined =
    history ??
    (account && {
      items: historyItems(account.history, t, locale),
      hasMore: false,
      // wallet-api caps the history and says so with historyComplete: false.
      truncated: 'historyComplete' in account && account.historyComplete === false,
    });
  const bitcoinEnabled = shownFamilies.includes('bitcoin');
  // Every address discovery may query is used: the last one is shown again instead of an address
  // the app could neither see in the balance nor spend.
  const reuseHint = (testId: string) =>
    open.receiveAddressReused === true && bitcoinEnabled ? (
      <p data-testid={testId} className="px-4 pb-3 text-sm text-dfxGray-800">
        {t(ADDRESS_REUSE_HINT)}
      </p>
    ) : null;
  // The row of an asset expands to the receive address of every family it has a network of and the wallet offers (a
  // Bitcoin address only for the wallet's own Bitcoin network, the EVM address only for a network of the newest offer: a
  // holding read earlier stays in the list when its network goes off). There is no address section beside the list.
  const assetAddresses: AssetAddresses | undefined = sessionKeys && {
    // Spark has no derived address: the row offers none (Receive shows wallet-api's invoice or Spark address).
    keyOf: (assetNetwork, family) =>
      family !== undefined &&
      (shownFamilies as string[]).includes(family) &&
      derivedFamily(family as ReceiveFamily) &&
      addressUsable(family) &&
      (family === 'evm' ? evmNetworks.some((id) => id === assetNetwork) : assetNetwork === bitcoinBlockchain(network))
        ? family
        : undefined,
    read: (family) => readAddress(sessionKeys, family as DerivedReceiveFamily),
    note: (family) => (family === 'bitcoin' ? reuseHint('passkey-address-reuse') : evmTestNote),
    onCopy: (address) => void copyAddress(address),
    // Only Bitcoin has a Receive page of this very address. It opens like every other way to Receive: not while a payment
    // is being submitted.
    onShowCode: (family) =>
      glass && family === 'bitcoin' && networkSources.bitcoin && !busy && !submissionPending
        ? () => onAction('Receive', true)
        : undefined,
  };
  const toastView = toast && (
    <div
      role="status"
      className="fixed bottom-5 left-1/2 z-[60] -translate-x-1/2 rounded-md bg-dfxBlue-800 px-4 py-3 text-white"
      onClick={dismissToast}
    >
      {toast}
    </div>
  );
  // On every view of the open wallet (home, a page, the offline view): the action that asked waits for the answer.
  const accountView = accountAsked && (
    <PasskeyAccountQuestionSheet
      question={accountAsked}
      onAdd={() => answerAccount('add')}
      onOwn={() => answerAccount('own')}
      onCancel={() => answerAccount('cancel')}
    />
  );

  function pageAlert(): JSX.Element | null {
    if (!note || noteKind === 'dfx') return null;
    return (
      <p role="alert" className="my-3 shrink-0 break-words px-4 text-dfxRed-150">
        {t(note)}
      </p>
    );
  }

  // The content of a support page from outside the wallet folder (`support`), with what it may do in the wallet.
  function supportContent(current: SupportPage, session: OpenPasskey & { keys: KeyRing }): JSX.Element {
    if (!support) return <></>;
    return support(current, {
      // A session that does not name its account (kept by an earlier version of the app) is one of its own.
      account: session.accountId ?? session.token,
      open: openPage,
      replace: (next, keepParent) =>
        navigate(WALLET_PATHS[next], { replace: true, state: keepParent ? location.state : undefined }),
      renewSignIn: () => renewDfx(session),
    });
  }

  // The swap from outside the wallet folder (`swap`), with the one DFX call it may make and the way to the verification.
  function swapContent(ring: KeyRing): JSX.Element {
    if (!swap) return <></>;
    return swap({
      pairs: swapPairs ?? [],
      order: (request) => dfxAccount.swapOrder(ring, request),
      onDone: () => navigate(WALLET_PATHS.home),
      onBusy: setTradeBusy,
      onVerify: FeatureFlags.walletKyc
        ? () => {
            const state: WalletNavigationState = { walletParent: location.pathname };
            navigate({ pathname: WALLET_PATHS.kyc, search: `?${WALLET_KYC_RETURN}=swap` }, { state });
          }
        : undefined,
    });
  }

  // The EVM side of the trade pages (WalletTradeEvm): none while wallet-api does not enable the family. Its networks are
  // main networks, so a wallet that shows Testnet, or whose Bitcoin is a test network, trades no EVM asset.
  function tradeEvm(session: OpenPasskey & { keys: KeyRing }): WalletTradeEvm | undefined {
    if (!shownFamilies.includes('evm') || !mainnetShown || session.bitcoinNetwork !== 'mainnet') return undefined;
    const networks = familyNetworks('evm', session.bitcoinNetwork).filter((id) =>
      evmNetworks.some((network) => network === id),
    );
    return {
      ...evmLogin(session.keys),
      networks,
      sessionEnded: (token) => {
        dfxAccount.sessionEnded(token);
        setEndedOn(currentPage.current);
      },
    };
  }

  // /wallet/buy and /wallet/sell, and the support pages: the DFX form or the support once the DFX session is the
  // wallet's own, until then the sign-in. No blockchain address is shown here; the form gets none to show either (see
  // WalletTradeSlot). /wallet/referral: the referral link and invitations in the same way (see WalletReferralSlot).
  // /wallet/kyc: the KYC flow in the same way (see WalletKycSlot). /wallet/swap: the swap (see WalletSwapSlot).
  function dfxPage(current: DfxPage): JSX.Element {
    if (current === 'referral' && ownDfx && open) return referral ? referral() : <></>;
    if (current === 'kyc' && ownDfx && open) {
      return kyc ? (
        kyc({ returnTo: walletKycReturn(location.search, walletSwitchOn), onDone: () => leavePage('kyc') })
      ) : (
        <></>
      );
    }
    if (current === 'swap' && ownDfx && open && canUseKeys(open)) return swapContent(open.keys);
    // ownDfx needs the open wallet's keys; `open` is checked again because this hoisted function is not narrowed.
    if (ownDfx && open && canUseKeys(open) && isSupportPage(current)) return supportContent(current, open);
    // A support page reaches the screen edges (wallet-transfer.css) and keeps its content 20px from them, as the design;
    // buy and sell stay inside the page padding with 16px.
    // In the glass design the column of the referral page and of the KYC page has the gutter itself.
    const ownGutter = glass && (current === 'referral' || current === 'kyc');
    const inset = ownGutter ? '' : !glass && isSupportPage(current) ? 'px-5' : 'px-4';
    // With the switch walletTradePages off the page shows no form: it hands off to /buy or /sell after its sign-in.
    if (ownDfx && open && canUseKeys(open) && isTradePage(current) && FeatureFlags.walletTradePages) {
      return trade ? (
        trade(current, {
          blockchain: bitcoinBlockchain(open.bitcoinNetwork),
          onDone: () => navigate(WALLET_PATHS.home),
          onBusy: setTradeBusy,
          onHolding: setTradeHolding,
          evm: tradeEvm(open),
        })
      ) : (
        <></>
      );
    }
    // The sign-in states of a trade page in the frame of the page (tradeFrame, see WalletTradeFrameSlot): the wallet's
    // own bank purchase frames them like its screen; any other page, or no frame, shows them as they are. A support
    // page and the KYC page are no trade page: the frame is not asked for them.
    const framed = (frame: WalletTradeFrame) =>
      isSupportPage(current) || current === 'kyc' ? undefined : tradeFrame?.(current, frame);
    // A passkey without keys cannot sign in to DFX: the page says so instead of waiting.
    if (!open || !canUseKeys(open)) {
      const locked = (
        <p role="alert" className={`${inset} pt-4 text-dfxRed-150`} data-testid="passkey-trade-locked">
          {t(PASSKEY_LOCKED)}
        </p>
      );
      return framed({ content: locked }) ?? locked;
    }
    const failed = !dfxPending && noteKind === 'dfx' && note !== undefined;
    if (!failed) {
      const pending = (
        <div
          role="status"
          className="grid justify-items-center gap-3 pt-8 text-center"
          data-testid="passkey-trade-pending"
        >
          <StyledLoadingSpinner size={SpinnerSize.LG} />
          <p className="text-base leading-[1.5] text-dfxGray-800">{t(DFX_CONNECTING)}</p>
        </div>
      );
      return framed({ content: pending, waiting: t(DFX_CONNECTING), testId: 'passkey-trade-pending-fit' }) ?? pending;
    }
    const notice = (
      <div role="alert" className="rounded-[16px] bg-[#f7ecef] p-3 text-left text-[#ae445f]">
        <strong className="mb-1 block text-base font-semibold leading-[24px]">{t('DFX could not be reached')}</strong>
        <p className="text-sm font-normal leading-[20px] text-dfxBlue-800">
          {t('Your wallet is fine. Try again in a moment.')}
        </p>
      </div>
    );
    const retry = framed({
      content: notice,
      action: { label: t('Try again'), disabled: busy || submissionPending, onClick: () => startDfx(current, 'page') },
      testId: 'passkey-trade-dfx',
    });
    if (retry) return retry;
    return (
      <div className={`grid gap-4 ${inset} pt-4`} data-testid="passkey-trade-dfx">
        {notice}
        <button
          type="button"
          disabled={busy || submissionPending}
          onClick={() => startDfx(current, 'page')}
          className="min-h-[52px] w-full rounded-[12px] bg-dfxBlue-800 px-4 text-base font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:bg-dfxGray-500 disabled:text-dfxGray-800"
        >
          {t('Try again')}
        </button>
      </div>
    );
  }

  // Switch walletExpertMode: the networks of the account's mode on Receive and Send (passkey-network-receive.tsx). Bitcoin
  // Onchain of Mainnet only on Bitcoin itself, or on the regtest chain of a build that never deploys (local development
  // and Jest `loc`, the end-to-end, visual and full-stack builds `test`), which names it so; a test chain of a hosted
  // build (DEV, STG, PRD) never shows under the name of Mainnet.
  const build: string = FEATURE_ENVIRONMENT;
  const localChain = build === 'loc' || build === 'test';
  // What the Spark session receives: a Lightning invoice where wallet-api offers the network Lightning, the Spark
  // address where it offers the network Spark.
  // The glass design shows no invoice form here: its Lightning page has the wallet's Lightning address.
  const sparkMethods = sparkReceiveMethods(!glass && networkPolicy?.Lightning === true, networkPolicy?.Spark === true);
  // The glass design names the kinds On-Chain, Spark and Lightning only on Receive.
  const bitcoinName = glass && page !== 'receive' && page !== 'receive-address' ? 'Bitcoin' : 'Bitcoin Onchain';
  // Values in the display currency for the send flows and an asked amount (switch walletFiatValues), from wallet-api's
  // value route.
  const sendFiat = FeatureFlags.walletFiatValues
    ? {
        currency: currentSymbol,
        load: walletApi.getBtcValue,
        // The blockchain the page names to wallet-api for fees and prepare; wallet-api answers testValue.
        blockchain: bitcoinBlockchain(network),
      }
    : undefined;
  const networkSources: NetworkSources = {
    fiat: sendFiat,
    bitcoinLabel: network === 'mainnet' || !localChain ? bitcoinName : bitcoinLabel(network),
    bitcoin:
      bitcoinEnabled && (network === 'mainnet' || localChain)
        ? {
            read: () => readReceive('bitcoin'),
            receiveIndex,
            reading: accountReading,
            history: account?.history,
            complete: account?.complete,
            historyComplete: account && 'historyComplete' in account ? account.historyComplete : undefined,
            historyIndex: account?.receiveIndex,
          }
        : undefined,
    // The device derives no Spark address (DerivedReceiveFamily): the page of the network Spark shows wallet-api's
    // receive of the Spark session, its Spark address and, where the network Lightning is offered too, its invoice.
    spark:
      shownFamilies.includes('spark') && networkPolicy?.Spark === true
        ? { view: <PasskeySparkReceive currency={currentSymbol} methods={sparkMethods} /> }
        : undefined,
    // Lightning by its own network entry (lightningOffered), also where wallet-api does not offer the network Spark.
    lightning: lightningFeature && shownFamilies.includes('spark') ? readLightningAddress : undefined,
    // Without the network Spark (no Spark page), the Lightning page offers the Spark session's invoice itself.
    invoice:
      shownFamilies.includes('spark') && networkPolicy?.Lightning === true && networkPolicy.Spark !== true ? (
        <PasskeySparkReceive currency={currentSymbol} methods={['bolt11']} />
      ) : undefined,
    // Bitcoin Testnet (Mutinynet) of the open wallet's seed (wallet-client.ts mutinynetAccount), only while it is unlocked:
    // the reader holds the session and the ring it was built with (a lock builds the page again, without it). Only while
    // wallet-api offers BitcoinMutinynet and its Bitcoin family: otherwise nothing reads it.
    mutinynet:
      bitcoinFamily && keys && networkPolicy?.BitcoinMutinynet === true
        ? (): Promise<MutinynetAccount | undefined> => createWalletClient().mutinynetAccount(open, keys)
        : undefined,
    // The one EVM address of the wallet with the choice of its network, for the networks wallet-api reports as on.
    evm:
      evmNetworks.length > 0 ? (
        <PasskeyEvmReceive
          key={evmNetworks.join(',')}
          networks={evmNetworks}
          registration={evmRegistration}
          onRegister={confirmEvmAddress}
          read={() => readReceive('evm')}
          dfxUnreachable={noteKind === 'dfx'}
        />
      ) : undefined,
    waystone: { open, walletApi },
  };
  // The network a link names (`?network=`), whatever the mode or the policy; the Bitcoin address pages
  // (/wallet/receive/address, /wallet/send/address) name Bitcoin Onchain. Receive opens it only where it is offered and
  // never another network in its place (pageStart); Send shows the mode's sending network for an offered link and says
  // that a network not offered is not available (PasskeyNetworkSend).
  const linkedNetwork = (current: WalletSubpage): WalletNetwork | undefined =>
    current === 'receive-address' || current === 'send-address'
      ? 'bitcoin'
      : knownNetwork(new URLSearchParams(location.search).get('network'));
  const modeLoadingView = (
    <div role="status" data-testid="passkey-mode-loading" className="grid justify-items-center gap-3 pt-8 text-center">
      <StyledLoadingSpinner size={SpinnerSize.LG} />
      <span className="sr-only">{t(MODE_LOADING)}</span>
    </div>
  );
  // The config read of this session failed: nothing loads by itself any more, so the page says so and offers Try again
  // (the reload of Reload data), instead of the loading state without end. Nothing of a network opens on a guess.
  const configFailedNow = configFailed !== undefined && configFailed === open?.token && families === undefined;
  // Set while this render frames the failed config read in the fitted bank purchase (subpage, framedFailure): the frame
  // is then the message, and no toast of the desk shows over it (the first load's, or that of a Try again that fails
  // again), which would cover its main button on a small window.
  let configFailureFramed = false;
  const configFailedView = (
    <div
      role="status"
      data-testid="passkey-config-failed"
      className="grid justify-items-center gap-3 px-4 pt-8 text-center"
    >
      <p className="text-base text-dfxGray-800">{t('This wallet could not be loaded. Please try again.')}</p>
      <button
        type="button"
        disabled={busy || refreshing}
        onClick={refreshHome}
        className="min-h-[44px] rounded-[12px] bg-dfxBlue-800 px-4 text-base font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:bg-dfxGray-500 disabled:text-dfxGray-800"
      >
        {t('Try again')}
      </button>
    </div>
  );
  const waitingView = configFailedNow ? configFailedView : modeLoadingView;
  // A test chain of a hosted build under Mainnet (passkey-network-mode.ts): its coins, chart, assets and history never
  // show under the name of Mainnet; the home page says that Bitcoin Onchain is not available.
  const hostedChain = hostedTestChain(network);
  // Whether Bitcoin Onchain is offered: its family and the session chain's entry of `networks` in a config answer of this
  // session. Not before that answer, and not when it failed: nothing of a chain opens on a guess.
  const bitcoinOn = families?.includes('bitcoin') === true;
  // Mainnet's home page: its card, chart, assets and history.
  const bitcoinHome = mainnetShown && !hostedChain;
  // Mainnet's home where wallet-api offers it no network (its config answered): the page says so (passkey-no-network).
  const mainnetNoNetwork = mainnetShown && networkPolicy !== undefined && !mainnetOffered(open);
  // The card's balance (total, its test-value line and chart) only where Mainnet offers a network: without one nothing
  // is held on an offered network, so the card shows no value of wallet-api's portfolio or of the account.
  const balanceShown = bitcoinHome && !mainnetNoNetwork;
  // The asset list: one row per asset over all its networks, as wallet-api answers them. It includes the Lightning
  // balance; Lightning has no balance of its own on the home page, with the list or without it (PasskeySparkNotice).
  const assetOverview = bitcoinHome && assetListShown;
  // The rows need wallet-api's holdings; without them in its answer the list says that it is not available.
  const holdingsMissing = shownPortfolio?.data !== undefined && shownPortfolio.data.holdings === undefined;
  const assetsFailed = shownPortfolio?.failed === true || registry?.failed === true || holdingsMissing;
  // The history (the wallet's Bitcoin rows and the business rows of its Bitcoin) needs the session chain's network
  // offered by a config answer of this session (`networks`); the Bitcoin family off alone keeps it, as before.
  const bitcoinValues = bitcoinHome && bitcoinNetworkOffered(open);
  // The bank purchase of Receive pays out to Bitcoin Onchain: offered only where the trade page could open (Mainnet
  // shown, Bitcoin Onchain offered by a config answer, no hosted test chain), so it never starts a DFX sign-in for a
  // trade the page then refuses.
  const bankBuy = mode === 'mainnet' && bitcoinOn && !hostedChain ? () => onBank('buy') : undefined;
  // With no network link, Mainnet Send shows its bank tile only on the Bitcoin panel.
  const sellFromBitcoin = () => onBank('sell');
  const bankSell =
    mainnetShown && bitcoinEnabled && (!networkPages || Boolean(networkSources.bitcoin)) ? sellFromBitcoin : undefined;
  // The failed DFX sign-in of a bank row, on the page of that row.
  const dfxNotice = glass && noteKind === 'dfx' && note !== undefined && fiatTarget === undefined && (
    <div className="mt-4">
      <DangerNotice title={t('DFX could not be reached')} hint={t('Your wallet is fine. Try again in a moment.')} />
    </div>
  );
  // The selection behind Receive or Send, a page of its own in the glass design.
  function choicePage(current: 'receive-choice' | 'send-choice'): JSX.Element {
    if (mode === undefined || networkPolicy === undefined) return waitingView;
    const free = !busy && !submissionPending;
    const bank = (label: string, icon: string, subtitle: string, open?: () => void): ActionChoice[] =>
      open ? [{ icon, label, subtitle, onChoose: free ? open : undefined }] : [];
    const choices: ActionChoice[] =
      current === 'receive-choice'
        ? [
            {
              icon: GLASS_RECEIVE_ICON,
              label: 'Receive',
              subtitle: 'Show address and QR code',
              onChoose: free ? () => onAction('Receive', true) : undefined,
            },
            ...bank('Buy', GLASS_BUY_ICON, 'By bank transfer', bankBuy),
          ]
        : [
            {
              icon: GLASS_SEND_ICON,
              label: 'Send',
              subtitle: 'Enter amount and address',
              onChoose: free ? () => onAction('Send', true) : undefined,
            },
            ...bank('Sell', GLASS_BANK_ICON, 'To your bank account', bankSell),
            {
              icon: GLASS_SCAN_ICON,
              label: 'Scan QR code',
              subtitle: 'With the camera',
              onChoose: free ? () => onAction('Send') : undefined,
            },
            {
              icon: GLASS_CONTACT_ICON,
              label: 'Send to a contact',
              subtitle: contactsOn ? 'Choose from your contacts' : 'Available soon',
              onChoose: contactsOn && free ? () => openContacts(false) : undefined,
            },
          ];
    return (
      <>
        <PasskeyActionChoice choices={choices} />
        {dfxNotice}
      </>
    );
  }
  // Expert mode's network page (Receive or Send), new for each mode, so nothing of a form or an address of the other mode
  // stays; while the mode is read, the loading state.
  function networkPage(current: WalletSubpage, sendPanel: JSX.Element): JSX.Element {
    // Nothing of a network before wallet-api named the networks it offers.
    if (mode === undefined || networkPolicy === undefined) return waitingView;
    // Without Expert mode's pages the glass design and a wallet with an EVM address show Receive here too (receivePages):
    // its choice then names Spark and Lightning only where this wallet has them, as the receive panel of the families
    // does. Without the glass design the Lightning page also has the invoice of the Spark session (`invoice`).
    const receiving = current === 'receive' || current === 'receive-address';
    const linked = linkedNetwork(current);
    const networks = modeNetworks(mode).filter(
      (item) =>
        networkPages ||
        !receiving ||
        (item !== 'spark' && item !== 'lightning') ||
        item === linked ||
        networkSources[item] !== undefined ||
        (item === 'lightning' && !glass && networkSources.invoice !== undefined),
    );
    // A new page for each mode, each set of offered networks and each linked network: nothing of another mode or network
    // stays (the EVM view starts anew by itself, so EVM going off leaves an open view of another network alone), and a link that changes on the same page (`?network=`) starts the page again: Receive
    // never shows another network than the one its link names, and Send shows the mode's sending network for an offered
    // link and the unavailable note for one that is not offered (PasskeyNetworkSend).
    const pageKey = `${open?.token}:${mode}:${networks.join(',')}:${linked ?? ''}`;
    return receiving ? (
      <PasskeyNetworkReceive
        key={pageKey}
        mode={mode}
        networks={networks}
        linked={linked}
        sources={networkSources}
        scrollRef={scrollRef}
        onBuy={bankBuy}
        buyDisabled={busy || submissionPending}
        dfxUnreachable={noteKind === 'dfx'}
        bitcoinNote={reuseHint('passkey-receive-reuse')}
        onDone={() => navigate(WALLET_PATHS.home)}
      />
    ) : (
      <PasskeyNetworkSend
        key={pageKey}
        mode={mode}
        networks={networks}
        linked={linked}
        sources={networkSources}
        bitcoin={sendPanel}
        contact={contactShown}
        onDone={() => navigate(WALLET_PATHS.home)}
      />
    );
  }

  // The recovery words, the exit data, the wallets and blocking the passkey: a sheet over the wallet home, or the content
  // of the page of that name (`current`), which Back and Cancel leave.
  function settingsContent(shown: SettingsPage, session: OpenPasskey, current?: SettingsPage): JSX.Element {
    const leave = () => {
      if (current === undefined) requestCloseSheet();
      else if (!busyRef.current) leavePage(current);
    };
    if (shown === 'words') {
      return (
        <PasskeyWordsSheet
          words={words}
          note={note}
          busy={busy}
          returnFocus={sheetOrigin.current}
          askPassword={session.password !== undefined}
          accountId={session.accountId}
          onReveal={(password) => void showWords(password)}
          onClose={leave}
          onDone={current === undefined ? closeSheet : leave}
        />
      );
    }
    if (shown === 'exit') {
      return (
        <PasskeyExitSheet
          details={exit as ExitDetails}
          showEvm={shownFamilies.includes('evm')}
          guideUrl={passkeyExitGuideUrl(language?.symbol)}
          returnFocus={sheetOrigin.current}
          onCopy={(value) => void copyText(value, 'Copied')}
          onWords={() => !busyRef.current && openPage('words')}
          onClose={leave}
        />
      );
    }
    if (shown === 'wallets') {
      return (
        <PasskeyWalletsSheet
          session={session}
          wallets={session.wallets as NonNullable<OpenPasskey['wallets']>}
          returnFocus={sheetOrigin.current}
          onClose={leave}
        />
      );
    }
    return (
      <PasskeyRevokeSheet
        importNames={revokeImports}
        note={note}
        acknowledged={revokeAcknowledged}
        busy={busy || submissionPending || importSending}
        last={revokeLast}
        returnFocus={sheetOrigin.current}
        onAcknowledged={setRevokeAcknowledged}
        onClose={leave}
        onRevoke={revoke}
        // The words open on their own sheet; blocking stays possible without looking at them.
        onWords={
          canUseKeys(session)
            ? () => {
                if (busyRef.current) return;
                setRevokeAcknowledged(false);
                revokeList.current = undefined;
                if (current === undefined) openSheet('words');
                else openPage('words');
              }
            : undefined
        }
      />
    );
  }

  function contactsPage(session: OpenPasskey): JSX.Element {
    if (!contactsOn || mode === undefined) return waitingView;
    // Which address can be chosen is wallet-api's answer (`usable`); the send page of the mode then checks it like a
    // pasted one.
    const canSend = !busy && !submissionPending && canUseKeys(session);
    return (
      <SheetPageContext.Provider value>
        <PasskeyContacts
          key={session.token}
          token={session.token}
          onChoose={canSend ? (contact) => sendToContact(session, contact) : undefined}
        />
      </SheetPageContext.Provider>
    );
  }

  function subpage(current: WalletSubpage): JSX.Element {
    if (isSettingsPage(current)) {
      return (
        <SheetPageContext.Provider value>
          {sheet === current && settingsContent(current, open as OpenPasskey, current)}
        </SheetPageContext.Provider>
      );
    }
    if (current === 'contacts') return contactsPage(open as OpenPasskey);
    if (current === 'ultra') {
      const session = open as OpenPasskey;
      return <PasskeyUltra key={session.token} session={session} onHeld={setUltraHeld} />;
    }
    if (current === 'receive-choice' || current === 'send-choice') return choicePage(current);
    // The referral, support and KYC pages hold DFX account data, not the wallet's chain: they show in every mode.
    if (current === 'referral' || current === 'kyc') return dfxPage(current);
    if (isSupportPage(current)) return dfxPage(current);
    // Nothing of a swap, and no DFX sign-in, before wallet-api named a pair (swapRefused leaves the page without one).
    if (current === 'swap') return swapOffered || swapHeld ? dfxPage(current) : waitingView;
    if (isTradePage(current)) {
      // While the mode or the config is read, a framed page of the glass design shows its form with placeholders, as during
      // its sign-in below.
      const tradeWaiting = () =>
        (glass &&
          tradeFrame?.(current, {
            content: modeLoadingView,
            waiting: t(MODE_LOADING),
            testId: 'passkey-trade-pending-fit',
          })) ||
        modeLoadingView;
      // Bank trades are available only on the effective Mainnet, after resolving the account preference.
      if (mode === undefined) return tradeWaiting();
      if (mode === 'testnet') {
        return (
          <p role="status" data-testid="passkey-trade-testnet" className="px-4 pt-4 text-base text-dfxGray-800">
            {t(TRADE_MAINNET_ONLY)}
          </p>
        );
      }
      // A bank purchase pays out to the wallet's chain and a sale is paid from it: nothing before wallet-api's config said
      // whether it offers Bitcoin Onchain, and never on a hosted test chain or where it does not offer it (a link to the
      // page then says so; it opens nothing else).
      // Before a config answer (also after a failed read), a payment of this session that a trade page holds or kept
      // keeps its page (as offline): it was started on an offered chain, and its result or its resubmission must stay
      // reachable. Once a config answer says that Bitcoin Onchain is not offered, the page says so, held payment or not.
      if (families === undefined && !tradeBusy && !tradeOutcomeShown) {
        if (!configFailedNow) return tradeWaiting();
        // A failed config read of the fitted bank purchase stands in its frame like its failed sign-in (tradeFrame, see
        // WalletTradeFrameSlot): the same notice box and text class as "DFX could not be reached" on top, without a
        // padding of its own, and Try again as the main button at the bottom.
        const framedFailure = tradeFrame?.(current, {
          content: (
            <div role="alert" className="rounded-[16px] bg-[#f7ecef] p-3 text-left text-[#ae445f]">
              <p className="text-sm font-normal leading-[20px] text-dfxBlue-800">
                {t('This wallet could not be loaded. Please try again.')}
              </p>
            </div>
          ),
          action: { label: t('Try again'), disabled: busy || refreshing, onClick: refreshHome },
          testId: 'passkey-config-failed',
        });
        if (framedFailure) configFailureFramed = true;
        return framedFailure ?? configFailedView;
      }
      if (hostedChain || (families !== undefined && !bitcoinOn)) {
        return (
          <p role="status" data-testid="passkey-trade-unavailable" className="px-4 pt-4 text-base text-dfxGray-800">
            {translate('screens/home', NETWORK_UNAVAILABLE, { network: t(bitcoinName) })}
          </p>
        );
      }
      return dfxPage(current);
    }
    // A link to a disabled network must never fall through to the family panel's automatic choice (for example an
    // Ethereum address for /wallet/receive/address). Use the same unavailable view as the network pages.
    const linked = linkedNetwork(current);
    const unavailableLink = linked && (!mode || !modeNetworks(mode).includes(linked));
    // The glass design and a wallet with an EVM address always receive on the network page: only there does the EVM
    // address come with the choice of its network and its warning. A failed config request only takes EVM off that page.
    const receivePages = networkPages || glass || evmSynced;
    if ((receivePages || unavailableLink) && (current === 'receive' || current === 'receive-address')) {
      return (
        <>
          {pageAlert()}
          {networkPage(current, <></>)}
          {/* The page shows an address and no balance in the glass design: a payment that arrives still shows at once. */}
          {glass ? <PasskeySparkIncoming className="shrink-0 pb-6 text-center" /> : null}
        </>
      );
    }
    if (current === 'receive' || current === 'receive-address') {
      return (
        <>
          {pageAlert()}
          <PasskeyReceivePanel
            scrollRef={scrollRef}
            families={shownFamilies.filter((family): family is Exclude<ReceiveFamily, 'evm'> => family !== 'evm')}
            bitcoinLabel={bitcoinLabel(network)}
            receiveIndex={receiveIndex}
            readReceive={readReceive}
            readLightningAddress={lightningFeature ? readLightningAddress : undefined}
            onReceiveError={(message) => {
              if (message !== undefined) setNote(message, 'receive');
              else if (noteKindRef.current === 'receive') setNote(undefined);
            }}
            onBuy={bankBuy}
            buyDisabled={busy || submissionPending}
            dfxUnreachable={noteKind === 'dfx'}
            spark={<PasskeySparkReceive currency={currentSymbol} methods={sparkMethods} />}
            sparkLabel={networkPolicy?.Lightning === true ? 'Lightning' : 'Spark'}
          />
          <div className="shrink-0">{reuseHint('passkey-receive-reuse')}</div>
        </>
      );
    }
    // Sending starts with the camera and keeps preparation, review and signing on the existing wallet-api path.
    const notSending = (
      <p data-testid="passkey-send-none" className="pt-4 text-dfxGray-700">
        {t('Sending is not available for this wallet yet.')}
      </p>
    );
    // On Send every link that names a network (`?network=`, offered or not) is the network page: the family path takes
    // no network links. On the network page a link to a network the mode does not offer wins: NoChoice says that the
    // linked network is not available. Otherwise the page opens the mode's one Send field (on Testnet Waystone's panel)
    // while the mode's sending network is offered, on Mainnet only with Bitcoin Onchain's source; otherwise, while the
    // mode offers any network, it says the sending network is not available; if it offers none, NoChoice says no network
    // is available.
    if (networkPages || linked !== undefined) {
      return (
        <>
          {pageAlert()}
          {networkPage(current, bitcoinEnabled ? sendPanel() : notSending)}
        </>
      );
    }
    if (!bitcoinEnabled) {
      return (
        <>
          {pageAlert()}
          {notSending}
        </>
      );
    }
    return (
      <>
        {pageAlert()}
        {sendPanel()}
      </>
    );
  }

  // The send panel with "Save as contact" after a payment, while wallet-api offers the contact book. A config read again
  // may switch the contact book on or off under an open payment: the panel stays the same one.
  function sendPanel(): JSX.Element {
    return (
      <PasskeyContactSaving token={contactsOn ? open?.token : undefined}>{bitcoinSendPanel()}</PasskeyContactSaving>
    );
  }

  function bitcoinSendPanel(): JSX.Element {
    return (
      <PasskeySendPanel
        form={page === 'send-address'}
        contact={contactShown}
        onContacts={contactsOn ? () => openContacts(false) : undefined}
        onFit={setSendFit}
        scrollRef={scrollRef}
        loadFees={() => walletApiRef.current.getBitcoinFees(bitcoinBlockchain(network))}
        send={handbookSend ?? sendPayment}
        resubmit={resubmitPayment}
        progress={handbookSend ? undefined : sendProgress}
        onSell={sellFromBitcoin}
        sellDisabled={busy || submissionPending}
        sellBusy={dfxPending}
        network={network}
        availableSats={account ? String(spendableSats(account)) : undefined}
        // Only a wallet that is known to hold nothing: the Bitcoin account says nothing of Spark, nor while it syncs.
        onReceive={
          account?.balance.total === 0 && account.complete !== false && !sparkOn(walletConfig)
            ? () => openPage('receive-choice')
            : undefined
        }
        dfxUnreachable={noteKind === 'dfx'}
        fiat={sendFiat}
        // The destination check runs only while wallet-api's config reports it (features.destinationCheck); off,
        // the panel takes the text as the Bitcoin destination and asks nothing.
        // While Lightning is on, the check runs through the Spark wallet of the scope (the same route), so that
        // wallet pays exactly the answer it holds (`sendDestination`).
        checkDestination={
          walletConfig?.features?.destinationCheck === true
            ? (input) =>
                sparkCheckRef.current?.(input) ??
                walletApiRef.current.checkDestination({ input, blockchain: bitcoinBlockchain(network) })
            : undefined
        }
        // Lightning needs wallet-api's spark family with the network Spark or Lightning; without it a Spark answer is
        // unsupported. A destination pays only on its own network (sparkNetworkFor): a Spark address needs Spark, an
        // invoice or LNURL needs Lightning; otherwise the page says that network is not available and pays nothing.
        lightning={
          sparkOn(walletConfig)
            ? (target, back) =>
                target === undefined || networkPolicy?.[sparkNetworkFor(target)] === true ? (
                  <>
                    <PasskeySparkSend
                      destination={target}
                      currency={currentSymbol}
                      fiat={sendFiat}
                      networks={{ Spark: networkPolicy?.Spark === true, Lightning: networkPolicy?.Lightning === true }}
                      onBack={back}
                      onDone={() => navigate(WALLET_PATHS.home)}
                    />
                    {/* It follows the payment from its start, so it stands here also while there is no contact book:
                        PasskeyContactSaving then offers nothing. */}
                    {target ? <PasskeySaveSparkContact destination={target} /> : null}
                  </>
                ) : (
                  <div className="grid gap-3 px-4 pt-4" data-testid="passkey-spark-destination-unavailable">
                    <p role="status" className="text-base text-dfxGray-800">
                      {translate('screens/home', NETWORK_UNAVAILABLE, { network: t(sparkNetworkFor(target)) })}
                    </p>
                    <button
                      type="button"
                      onClick={back}
                      className="min-h-[44px] rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base font-semibold text-dfxBlue-800"
                    >
                      {t('Back')}
                    </button>
                  </div>
                )
            : undefined
        }
        // An OpenCryptoPay link with every way to pay it, only while wallet-api's config has its feature on. Its Lightning
        // method is the Lightning send above on the lookup wallet-api made, so it needs the network Lightning.
        openCryptoPay={
          isWalletFeatureEnabled(walletConfig, OPEN_CRYPTO_PAY_FEATURE)
            ? ({ input, receiver, destination }, back) => (
                <PasskeyOpenCryptoPay
                  input={input}
                  receiver={receiver}
                  client={openCryptoPayClient}
                  lightning={
                    sparkOn(walletConfig) && networkPolicy?.Lightning === true
                      ? (lookup, leave) => (
                          <PasskeySparkSend
                            destination={destination}
                            currency={currentSymbol}
                            fiat={sendFiat}
                            networks={{ Spark: networkPolicy.Spark === true, Lightning: true }}
                            lookup={lookup}
                            onBack={leave}
                            onDone={() => navigate(WALLET_PATHS.home)}
                          />
                        )
                      : undefined
                  }
                  onSent={reloadOpenWallet}
                  onBack={back}
                  onDone={() => navigate(WALLET_PATHS.home)}
                />
              )
            : undefined
        }
        // An unfinished Lightning payment is what wallet-api lists (the hint reads the list of the Spark session);
        // the page opens on that list when the hint of the wallet home led here.
        lightningResume={sparkOn(walletConfig) && sparkOpenSendsAsked()}
        lightningOpen={(show) => <PasskeySparkOpenHint onShow={show} />}
        onLeave={() => leavePage(page as WalletSubpage)}
        onDone={() => {
          clearDeskSendProgress(getOpenPasskey());
          navigate(WALLET_PATHS.home);
        }}
      />
    );
  }

  if (offlineDisplay) {
    return (
      <>
        <PasskeyOfflineDesk
          display={offlineDisplay}
          busy={busy}
          onHome={onHome}
          onRetry={() =>
            void run(async (_client, session) => {
              await reloadWallet(session);
            })
          }
          onSignOut={signOut}
        />
        {toastView}
        {accountView}
      </>
    );
  }
  // The Spark session of the open wallet lives around both views, so it survives a change of page; with wallet-api's
  // spark family off the scope only renders the view.
  const withSpark = (view: JSX.Element): JSX.Element => (
    <PasskeySparkScope open={open} config={walletConfig} checkRef={sparkCheckRef} compareRef={sparkCompareRef}>
      {view}
    </PasskeySparkScope>
  );

  if (page !== 'home') {
    const current = page;
    // A payment in flight keeps its page: the desk send on the send pages, any wallet payment (also the sell's own) on a
    // trade page or the swap page, whose form would lose its result, and there also the form's own run from the click on
    // (fees, preparation), before the payment holds the wallet.
    const sendBusy =
      isTradePage(current) || current === 'swap'
        ? submissionPending || tradeBusy
        : (current === 'send' || current === 'send-address') && sendProgress?.status === 'submitting';
    // The wallet's own bank purchase fills the screen and never scrolls: whether a page is that one is the predicate of
    // the trade slot (fitsTrade, see WalletTradeFitSlot), the same the frame of its sign-in states follows.
    const tradeFit = fitsTrade?.(current) === true;
    // A support page fills the screen like Receive: its content scrolls, its main button or input line stays visible.
    const supportStage = isSupportPage(current);
    // The referral page is in the wallet font like the desk itself, its sheet and its sign-in states included, and on a
    // phone its title bar keeps the distance from the top edge of passkey-page-top (wallet-transfer.css) in every state.
    const choice = current === 'receive-choice' || current === 'send-choice';
    const step =
      isSettingsPage(current) ||
      current === 'contacts' ||
      (glass !== null && (current === 'referral' || current === 'kyc'));
    const pageFont = `${current === 'referral' && !glass ? ' passkey-page-top' : ''}${choice ? ' passkey-choice-main' : ''}${
      step ? ' passkey-step-main' : ''
    }${current === 'referral' || choice || step ? ' [font-family:var(--passkey-font)]' : ''}`;
    // Rendered before the toast below, so it knows whether the failed config read stands in the frame.
    const content = subpage(current);
    return withSpark(
      <main
        className={`relative text-left text-dfxBlue-800 max-sm:-mt-[var(--dfx-page-padding-top,1.25rem)] ${
          receiveStage
            ? 'passkey-receive-main'
            : supportStage
              ? 'passkey-support-main'
              : tradeFit || sendFit
                ? 'passkey-fit-main'
                : 'passkey-page-main mx-auto w-full max-w-[560px] pb-10'
        }${pageFont}`}
      >
        <PasskeyWalletPage
          key={current}
          title={t(walletTitle(current, glass !== null))}
          heading={receiveStage ? t('Receive') : undefined}
          busy={busy || sendBusy}
          fit={receiveStage || supportStage || tradeFit || sendFit}
          ringBack={tradeFit}
          onBack={() => leavePage(current)}
          onBusy={supportStage ? setTradeBusy : undefined}
        >
          {content}
        </PasskeyWalletPage>
        {configFailureFramed ? null : toastView}
        {accountView}
      </main>,
    );
  }

  // A payment of this wallet that wallet-api still sends opens its Bitcoin transaction page by its page id: sending
  // status and, while wallet-api allows it, Cancel payment. The hand-off keeps the merged history's page away from it.
  const openPayment = (id: string) => navigate(walletTxPath(id), { state: { payment: true } });
  // wallet-api's payments that it still sends or could not send (queued, sent and waiting for a block, being
  // cancelled, refused by the network, not sent): each is a row of the history, there is no list of its own. The
  // handbook's history holds its own rows.
  const paymentsShown: HistoryPayments = {
    rows: account && !history ? shownOutgoing(account.unresolvedPayment ?? undefined, account.outgoing ?? []) : [],
    pageId: (row) => txPageId(row, opaqueIds),
    // Every outbox row of the answer: the faster versions of a payment name its chain transactions too.
    versions:
      account && !history
        ? [...(account.unresolvedPayment ? [account.unresolvedPayment] : []), ...(account.outgoing ?? [])]
        : [],
  };
  // Glass design: a wallet that is known to be empty and unused opens on the welcome view. A payment on its way is a
  // row of the history, so there is none of them either. The handbook's own balance and history never greet.
  const welcome =
    glass !== null &&
    balanceShown &&
    bitcoinValues &&
    !balance &&
    !history &&
    paymentsShown.rows.length === 0 &&
    walletEmpty({
      account,
      portfolio: portfolioOn ? shownPortfolio : 'off',
      fiat: fiatOffered ? fiat : 'off',
      history: historyShown?.token === open.token ? historyShown : undefined,
      spark: sparkOn(walletConfig),
    });
  const free = !busy && !submissionPending;
  const starts: ActionChoice[] = [
    ...(bankBuy
      ? [
          {
            icon: GLASS_BUY_ICON,
            label: 'Buy Bitcoin',
            subtitle: 'With CHF or EUR by bank',
            primary: true,
            focused: leftPage === 'buy',
            onChoose: free ? bankBuy : undefined,
          },
        ]
      : []),
    {
      icon: GLASS_RECEIVE_ICON,
      label: 'Transfer to your wallet',
      subtitle: 'From another wallet or an exchange',
      focused: leftPage === 'receive',
      onChoose: free ? () => onAction('Receive', true) : undefined,
    },
  ];
  // A row of the history that is such a payment (its own row, a row of the Bitcoin history, or a pending entry of the
  // merged history) opens that payment's Bitcoin page; every other row opens its own page.
  const translateHome = (key: string, values?: Record<string, string | number>) =>
    translate('screens/home', key, values);
  const openHistoryRow = (id: string, entry?: BusinessEntry) => {
    const payment =
      entry === undefined || businessPending(entry.state)
        ? outgoingOfHistoryRow(
            account?.unresolvedPayment ?? undefined,
            account?.outgoing ?? [],
            (row) => txPageId(row, opaqueIds),
            id,
            entry?.chainTxIds?.map((chain) => chain.txId),
          )
        : undefined;
    // wallet-api's bitcoinSpeedUp: a pending incoming or self entry opens its Bitcoin page too (Speed up is there).
    const pending =
      !payment && entry !== undefined && businessPending(entry.state)
        ? pendingBitcoinRow(
            account?.history,
            entry.chainTxIds?.map((chain) => chain.txId),
          )
        : undefined;
    const handed = payment ?? pending;
    const page = handed ? txPageId(handed, opaqueIds) : undefined;
    const target = page ?? id;
    // In the glass design the page shows what this row knows of the entry until its own answer is in.
    const known = () =>
      entry && !page
        ? knownEntry(entry, translateHome, locale)
        : account && knownBitcoinTx(account, target, opaqueIds, translateHome, locale);
    historyLeftOpen = token;
    onOpenTransaction?.(target, glass ? known() : undefined);
    if (page) openPayment(page);
    else navigate(walletTxPath(id));
  };

  return withSpark(
    <main className="mx-auto mt-2 w-full max-w-[520px] pb-10 text-left text-dfxBlue-800 [.p-5_&]:mt-[calc(8px_-_var(--dfx-page-padding-top,20px))] sm:mt-8 sm:[.p-5_&]:mt-[calc(32px_-_var(--dfx-page-padding-top,20px))] [font-family:var(--passkey-font)] [will-change:opacity]">
      {homeReload && <PasskeyPullIndicator pull={pull} reloading={refreshing || comparisons > 0} />}
      <PasskeyWalletCard
        onHome={onHome}
        // Mainnet's total and chart only while the wallet shows Mainnet (switch walletExpertMode): not on Testnet, and not
        // while the mode is read.
        // The portfolio's total is wallet-api's, of the holdings of its effective networks; the account's own total is
        // Bitcoin's and is gone once Bitcoin Onchain is not offered (loadAccount). Without any network offered on Mainnet
        // the card shows no balance at all (balanceShown).
        total={balanceShown ? total : undefined}
        busy={busy || submissionPending}
        currency={currentSymbol}
        testValue={
          balanceShown ? (portfolioOn ? shownPortfolio?.data?.testValue : shownChart?.data?.testValue) : undefined
        }
        syncing={balanceShown && portfolioOn && shownPortfolio?.data?.state === 'syncing'}
        chartAlways={portfolioOn}
        chart={
          !balanceShown ? undefined : portfolioOn ? (
            <PasskeyPortfolioChart
              history={shownPortfolioHistory?.data}
              failed={shownPortfolioHistory?.failed}
              currency={currentSymbol}
              period={period}
              onPeriodChange={setPeriod}
            />
          ) : chartShown ? (
            <PasskeyBalanceChart
              chart={shownChart?.data}
              failed={shownChart?.failed}
              currency={currentSymbol}
              period={period}
              onPeriodChange={setPeriod}
            />
          ) : undefined
        }
        welcome={welcome}
        expanded={expanded}
        onExpandedChange={setExpanded}
        // With the asset list there are no details to show: its rows hold the addresses, the chart shows anyway.
        collapsible={bitcoinHome && !assetListShown}
        onSettings={() => openSheet('settings')}
        // DFX Ultra and the referral page open from the settings; coming back from them focuses Settings again.
        focusSettings={leftPage !== undefined && opensFromSettings(leftPage)}
        onReload={homeReload ? refreshHome : undefined}
        reloading={refreshing || comparisons > 0}
      />
      {welcome ? (
        <section aria-labelledby="passkey-welcome-start">
          <h2 id="passkey-welcome-start" className="mb-2 text-[20px] font-bold leading-[1.3]">
            {t('How would you like to start?')}
          </h2>
          <PasskeyActionChoice choices={starts} />
        </section>
      ) : (
        <PasskeyWalletActions
          busy={busy || submissionPending}
          entryKey={location.key}
          onBuy={bankBuy}
          onSell={bankSell}
          focused={leftPage && PAGE_ACTION[leftPage]}
          onAction={onAction}
          onChoose={(action) => openPage(action === 'Receive' ? 'receive-choice' : 'send-choice')}
        />
      )}
      {!welcome && swapOffered && (
        <section className="mt-4" data-testid="passkey-swap-entry">
          <PasskeyActionChoice
            choices={[
              {
                icon: SWAP_ICON,
                label: 'Swap',
                subtitle: 'Exchange one asset for another',
                focused: leftPage === 'swap',
                onChoose: free ? () => openPage('swap') : undefined,
              },
            ]}
          />
        </section>
      )}
      {dfxNotice}
      {(mode === undefined || (mode === 'testnet' && networkPolicy === undefined)) && waitingView}
      {mode === 'testnet' && networkPolicy !== undefined && (
        <PasskeyTestnetAssets
          open={open}
          walletApi={walletApi}
          online={online}
          networks={modeNetworks('testnet')}
          rows={
            assetListShown && shownPortfolio?.data && registry?.data
              ? testHoldingRows(shownPortfolio.data, registry.data)
              : undefined
          }
          failed={!assetListShown || assetsFailed}
          mutinynet={networkSources.mutinynet}
          onCopyAddress={(address) => void copyAddress(address)}
        />
      )}
      {mainnetNoNetwork && (
        <p role="status" data-testid="passkey-no-network" className="mt-6 px-4 text-center text-base text-dfxGray-800">
          {t(NO_NETWORK)}
        </p>
      )}
      {mainnetShown && hostedChain && (
        <section data-testid="passkey-mainnet-unavailable" className="mt-6">
          <div className="flex min-h-[60px] items-center justify-between gap-3 rounded-[16px] bg-dfxGray-300 px-4 py-3">
            <b className="font-semibold">{t(bitcoinName)}</b>
            <span className="text-right text-sm leading-[1.43] text-dfxBlue-400">
              {translate('screens/home', NETWORK_UNAVAILABLE, { network: t(bitcoinName) })}
            </span>
          </div>
        </section>
      )}
      {mainnetShown && (
        <>
          {/* Where Mainnet offers no network, the list is left out as a whole, as the card leaves out its total. */}
          {!welcome && assetOverview && !mainnetNoNetwork && (
            <PasskeyAssetList
              rows={
                shownPortfolio?.data && registry?.data && networkPolicy
                  ? holdingRows(shownPortfolio.data, registry.data)
                  : undefined
              }
              failed={assetsFailed}
              currency={currentSymbol}
              addresses={assetAddresses}
            />
          )}
          {fiatOffered && (
            <PasskeyFiatBalances
              balances={fiat}
              busy={busy || submissionPending}
              pending={dfxPending ? fiatTarget : undefined}
              dfxUnreachable={noteKind === 'dfx' && note !== undefined && fiatTarget !== undefined}
              onAction={(action, currency) => {
                setFiatTarget({ action, currency });
                startDfx({ action, currency }, 'tile');
              }}
            />
          )}
          {/* Lightning (wallet-api's spark family, with the network Spark or Lightning) belongs to Mainnet. */}
          {/* No home has a Lightning row with a balance of its own (balances go by asset), but a payment that arrives
              shows on each at once, also on the welcome view. Without the asset list the notice also says that a
              comparison with the Spark network runs. */}
          {!welcome && <PasskeySparkNotice comparing={!assetOverview} />}
          <PasskeySparkIncoming />
          <PasskeySparkOpenHint
            onShow={() => {
              askSparkOpenSends(true);
              navigate(WALLET_PATHS.send);
            }}
          />
          {/* Waystone is only a network of Testnet (passkey-testnet-assets.tsx): Mainnet reads nothing of it. */}
          {!welcome && bitcoinHome && expanded && !assetListShown && (
            <section id="passkey-wallet-details" className="mt-6">
              <h2 className="mb-2 text-[20px] font-bold leading-[1.3]">{t('Your wallet')}</h2>
              <div className="overflow-hidden rounded-[16px] bg-dfxGray-300">
                {/* Not before wallet-api's config answered: until then the list may still come. */}
                {!assets && families !== undefined && (
                  <p
                    data-testid="passkey-assets-error"
                    className="border-b border-dfxGray-400 px-4 py-4 text-dfxGray-800"
                  >
                    {t('Assets not available')}
                  </p>
                )}
                {assets?.map((asset, index) => {
                  const fiat = asset[fiatKey(currentSymbol)];
                  return (
                    <div
                      key={`${asset.name}:${index}`}
                      className="flex min-h-[60px] items-center justify-between gap-2 border-b border-dfxGray-400 px-4 py-3"
                    >
                      <div>
                        <b className="font-semibold">{asset.name}</b>
                        {asset.network && <p className="text-sm leading-[1.43] text-dfxBlue-400">{asset.network}</p>}
                      </div>
                      <div className="text-right">
                        <div>{asset.amount}</div>
                        {fiat !== undefined && (
                          <div className="text-sm leading-[1.43] text-dfxBlue-400">
                            {currentSymbol} {formatWalletAmount(fiat, locale)}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <h3 className="px-4 pt-4 text-sm font-semibold leading-[1.43] text-dfxGray-800">{t('Addresses')}</h3>
                <ul>
                  {receiveRows.map((row) => (
                    <li
                      key={`${row.family}:${'address' in row ? row.address : row.error}`}
                      className="flex min-h-[60px] items-center justify-between gap-3 px-4 py-2"
                    >
                      <div className="min-w-0">
                        <b className="font-medium">{row.label}</b>
                        {'address' in row ? (
                          <p
                            className="truncate font-mono text-sm leading-[1.43] text-dfxBlue-400 [font-feature-settings:'calt'_0]"
                            title={row.address}
                          >
                            {row.address.slice(0, 10)}…{row.address.slice(-8)}
                          </p>
                        ) : (
                          <p className="text-sm leading-[1.43] text-dfxRedBlue-400">{row.error}</p>
                        )}
                      </div>
                      {'address' in row && (
                        <button
                          className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                          aria-label={`${t('Copy address')} ${row.label}`}
                          onClick={() => void copyAddress(row.address)}
                        >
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
                            <path d="M9 9h10v10H9zM5 15V5h10" />
                          </svg>
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {receiveRows.some((row) => row.family === 'evm' && 'address' in row) && evmTestNote}
                {reuseHint('passkey-address-reuse')}
              </div>
            </section>
          )}
          {bitcoinValues && (
            <PasskeyBusinessHistory
              onOpen={openHistoryRow}
              reload={historyReload}
              onShown={setHistoryShown}
              payments={paymentsShown}
              hidden={welcome}
              fold={historyFold}
              fallback={
                <PasskeyWalletHistory
                  fold={historyFold}
                  history={
                    shownHistory && {
                      ...shownHistory,
                      items: historyWithPayments(
                        shownHistory.items,
                        shownHistory.items.map((tx) => ({
                          id: txPageId(tx, opaqueIds),
                          txids: tx.txid ? [tx.txid] : [],
                        })),
                        paymentsShown.rows,
                        paymentsShown.pageId,
                        t,
                        paymentsShown.versions,
                      ),
                    }
                  }
                  pageId={(tx) => txPageId(tx, opaqueIds)}
                  onOpen={(id) => openHistoryRow(id)}
                />
              }
            />
          )}
          {/* The Lightning payments wallet-api lists (spark family of wallet-api), a section of their own only while the
              History view shows no merged history: wallet-api's merged history lists them itself, in the one list. */}
          {welcome || historyShown?.list === 'merged' ? null : <PasskeySparkHistory />}
        </>
      )}
      {toastView}
      {accountView}
      {sheet === 'settings' && (
        <PasskeySettingsSheet
          busy={busy || submissionPending || importSending}
          emailAccount={open.email !== undefined}
          kycLevel={ownDfx ? kycLevel : undefined}
          expert={
            expertModeOn()
              ? {
                  state: modeStateOf(modeState, open.token),
                  onExpertMode: (on) => chooseMode(open, { expertMode: on }),
                  onNetworkMode: (next) => chooseMode(open, { networkMode: next }),
                  onRetry: () => setSettingsRead((count) => count + 1),
                }
              : undefined
          }
          onSignOut={signOut}
          currency={currentSymbol}
          onCurrencyChange={(symbol) => chooseCurrency(symbol, open)}
          note={note}
          noteKind={
            noteKind === 'refresh' || noteKind === 'status' || noteKind === 'diagnostics' ? noteKind : 'message'
          }
          onWords={() => {
            if (canUseKeys(open)) openSettingsEntry('words');
          }}
          onImports={() => openSheet('imports')}
          // The CoinTracking exports belong to the merged history: only while the home page shows it for this session.
          exportClient={
            historyShown?.list === 'merged' && historyShown.token === open.token ? businessClient : undefined
          }
          // The switch walletExit decides whether the row exists at all; off, the sheet cannot open.
          onExit={
            FeatureFlags.walletExit
              ? () => {
                  if (!canUseKeys(open)) return;
                  // Derived once here: a failure stays a note on the settings instead of breaking the wallet screen.
                  let details: ExitDetails;
                  try {
                    details = exitDetails(open.keys);
                  } catch (caught) {
                    setNote(passkeyMessage(caught));
                    return;
                  }
                  openSettingsEntry('exit');
                  if (!glass) setExit(details);
                }
              : undefined
          }
          onWallets={open.wallets ? () => openSettingsEntry('wallets') : undefined}
          onContacts={contactsOn ? () => openContacts(true) : undefined}
          onPassword={open.password ? () => openSheet('password') : undefined}
          onRefresh={reloadData}
          onStatus={() =>
            void run(async (client, session, isCurrent) => {
              const rows = await client.credentials(session);
              if (isCurrent()) {
                setNote(
                  translate('screens/home', 'Passkeys on this account: {{count}}.', { count: rows.length }),
                  'status',
                );
              }
            })
          }
          onDiagnostics={() =>
            void run(async (client, session, isCurrent) => {
              const report = await checkPasskeyPlatform(walletEnvForHost(window.location.hostname));
              const capabilities = await readClientCapabilities();
              await client.diagnostics(session, diagnosticRecord(report, capabilities));
              // The code of the last failure that showed the general sentence: the screen never names it, a
              // failure record of its own does, once.
              const errorCode = lastUnshownErrorCode();
              if (errorCode !== undefined) {
                await client.diagnostics(session, failureRecord(errorCode));
                resetUnshownErrorCode();
              }
              if (isCurrent()) setNote('Diagnostic recorded.', 'diagnostics');
            })
          }
          onAnotherPasskey={startAnother}
          onUltra={
            FeatureFlags.ultra
              ? () => {
                  closeSheet();
                  openPage('ultra');
                }
              : undefined
          }
          // The switch walletReferral decides whether the row exists at all; off, the page has no route either.
          onReferral={
            FeatureFlags.walletReferral
              ? () => {
                  closeSheet();
                  openPage('referral');
                }
              : undefined
          }
          // The switch walletSupport decides whether the row exists at all; off, the support pages answer 404.
          onSupport={walletSupportEntryOn() ? openSupport : undefined}
          onRevoke={() => {
            if (!revokeHeld()) openSettingsEntry('revoke');
          }}
          // The X at the top left, Escape and a click beside the sheet close the sheet; they do not leave the wallet.
          onClose={requestCloseSheet}
        />
      )}
      {sheet === 'imports' && <PasskeyImportsSheet session={open} onClose={requestCloseSheet} />}
      {sheet !== undefined && isSettingsPage(sheet) && settingsContent(sheet, open)}
      {sheet === 'password' && (
        <PasskeyPasswordSheet
          returnFocus={sheetOrigin.current}
          accountId={open.accountId}
          email={open.email}
          onChange={async (currentPassword, newPassword, address) => {
            const client = createWalletClient();
            // An e-mail account confirms the change with its current password (wallet-api's e-mail password route);
            // a password wallet of a passkey with its passkey.
            if (open.email && address !== undefined) {
              await client.changeEmailPassword(open, address, currentPassword, newPassword);
            } else {
              await client.changePassword(open, currentPassword, newPassword);
            }
            // The imported seeds are re-wrapped under the new password: the session opens them with the new key.
            attachImports(open, client.renewImports(open));
          }}
          loadDeviceUntil={() => createWalletClient().deviceUnlockUntil(open)}
          onForgetDevice={() => createWalletClient().forgetOnDevice(open)}
          onClose={closeSheet}
        />
      )}
    </main>,
  );
}

export interface PasskeyOfflineDeskProps {
  display: WalletDisplay;
  busy?: boolean;
  onHome: () => void;
  // Loads the wallet from wallet-api again.
  onRetry: () => void;
  onSignOut: () => void;
}

// The last synced state of the wallet, read-only, while the browser is offline or wallet-api cannot be reached: the
// time of that sync, the total, the asset rows and the history as wallet-api answered them then. Nothing here changes
// or sends anything: Receive, Send and Settings only point to the notice, which offers Try again and Sign out.
export function PasskeyOfflineDesk({
  display: copy,
  busy,
  onHome,
  onRetry,
  onSignOut,
}: PasskeyOfflineDeskProps): JSX.Element {
  // Without the amounts of an earlier app's copy that are, or may be, those of one network.
  const display = shownDisplay(copy);
  const { translate, locale } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const notice = useRef<HTMLDivElement>(null);
  const showNotice = () => (notice.current as HTMLDivElement).focus();
  // The list the desk showed: the merged rows as they were shown, or the Bitcoin rows; no row opens a page.
  const history: PasskeyHistory | undefined = display.history && {
    items:
      display.history.list === 'merged'
        ? display.history.rows.map((row) => ({ ...row, ownTitle: row.ownTitle !== false }))
        : historyItems(display.history.rows, t, locale),
    hasMore: false,
    truncated: display.history.truncated,
  };
  return (
    <main
      data-testid="passkey-offline-desk"
      className="mx-auto mt-2 w-full max-w-[520px] pb-10 text-left text-dfxBlue-800 sm:mt-8 [font-family:var(--passkey-font)]"
    >
      <PasskeyWalletCard
        onHome={onHome}
        total={display.total}
        currency={display.currency}
        testValue={display.testValue}
        // The copy has neither a chart nor addresses, so there are no details to open.
        expanded={false}
        collapsible={false}
        onExpandedChange={showNotice}
        onSettings={showNotice}
      />
      <div
        ref={notice}
        tabIndex={-1}
        role="status"
        data-testid="passkey-offline"
        className="mt-4 rounded-[16px] bg-dfxGray-300 p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <p className="text-base font-semibold leading-[1.5]">
          {translate('screens/home', LAST_SYNCED, { date: formatSyncedTime(display.syncedAt, locale) })}
        </p>
        <p className="mt-1 text-sm leading-[1.43] text-dfxGray-800">{t(OFFLINE_HINT)}</p>
        <div className="mt-3 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onRetry}
            className="min-h-[44px] rounded-[12px] bg-dfxBlue-800 px-4 text-base font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:bg-dfxGray-500 disabled:text-dfxGray-800"
          >
            {t('Try again')}
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[44px] rounded-[12px] bg-white px-4 text-base font-semibold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {t('Sign out')}
          </button>
        </div>
      </div>
      <PasskeyWalletActions onAction={showNotice} />
      {/* Without holdings the list says that it is not available: wallet-api named none or has its list off
          (`holdingsMissing`), or the copy is of an earlier app and has only amounts per network, which never show. */}
      {(display.holdings ?? display.holdingsMissing ?? display.assets) && (
        <PasskeyAssetList
          rows={display.holdings?.map((holding) => ({ holding }))}
          failed={display.holdings === undefined}
          currency={display.currency}
        />
      )}
      <PasskeyWalletHistory history={history} />
    </main>
  );
}
