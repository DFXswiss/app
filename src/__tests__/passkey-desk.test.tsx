const mockNavigate = jest.fn();
const mockGetConfig = jest.fn();
const mockGetAccount = jest.fn();
const mockGetFees = jest.fn();
const mockGetBalanceHistory = jest.fn();
const mockGetPriceHistory = jest.fn();
const mockGetFiatBalances = jest.fn();
const mockUseWalletApi = jest.fn();
const mockConnect = jest.fn();
const mockDisconnect = jest.fn();
const mockGrantHistory = jest.fn();
let mockNoDfxSession = false;
let mockInvitationPending = false;
const mockPasskeySend = jest.fn();
const mockPasskeyResubmit = jest.fn();
// BitcoinSend.receiveAccount() derives the wallet's 50 receive addresses and posts them as receiveAddresses; the test
// hands them to mockGetAccount, whose answers emulate wallet-api's receive scan (see account()).
const mockReceiveAddresses = Array.from({ length: 50 }, (_, index) => `bcrt1qreceiveaddress${index}`);
const mockChains: Record<string, string> = {
  mainnet: 'Bitcoin',
  testnet4: 'BitcoinTestnet4',
  regtest: 'BitcoinRegtest',
};
const mockClient = {
  bitcoinSend: jest.fn((_session: unknown, _keys?: unknown) => ({ receiveAccount: () => Promise.resolve({}) })),
  syncAddresses: jest.fn(),
  storedAddresses: jest.fn(),
  revoke: jest.fn(),
  credentials: jest.fn(),
  exportMnemonic: jest.fn(),
  diagnostics: jest.fn(),
  changePassword: jest.fn(),
  changeEmailPassword: jest.fn(),
  renewImports: jest.fn(),
  deviceUnlockUntil: jest.fn(),
  forgetOnDevice: jest.fn(),
  passwordWords: jest.fn(),
  walletSettings: jest.fn(),
  saveWalletSettings: jest.fn(),
  saveWalletMode: jest.fn(),
  lightningAddress: jest.fn(),
  evmSend: jest.fn(),
  mutinynetAccount: jest.fn(),
};
const mockCheckPasskeyPlatform = jest.fn();
const mockEvmPage = jest.fn();
const mockSendPanel = jest.fn();
const mockReceivePanel = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: (token?: string) => mockUseWalletApi(token),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: () => <div data-testid="empty-desk" />,
  StyledLoadingSpinner: ({ size, variant }: { size: string; variant: string }) => (
    <div data-testid="dfx-spinner" data-size={size} data-variant={variant} />
  ),
  SpinnerSize: { LG: 'LG' },
  SpinnerVariant: { LIGHT_MODE: 'LIGHT_MODE' },
  // The asset icons of the asset list (switch walletAssetIcons).
  AssetIconVariant: { BTC: 'BTC', ETH: 'ETH', EUR: 'EUR', CHF: 'CHF' },
  AssetIconSize: { MD: 'MEDIUM' },
  DfxAssetIcon: ({ asset }: { asset: string }) => <svg data-asset={asset} />,
}));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
  checkPasskeyPlatform: (...args: unknown[]) => mockCheckPasskeyPlatform(...args),
  passkeyDiagnostic: (input: Record<string, unknown>) => ({ ...input, recorded: true }),
  bitcoinAccountDescriptor: (keys: { bitcoinAccount: () => { fingerprint: string; xpub: string } }) => {
    const { fingerprint, xpub } = keys.bitcoinAccount();
    const key = `[${fingerprint}/84h/1h/0h]${xpub}`;
    return { multipath: `wpkh(${key}/<0;1>/*)`, receive: `wpkh(${key}/0/*)`, change: `wpkh(${key}/1/*)` };
  },
  bitcoinSegwitAccountKey: (keys: { bitcoinAccount: () => { xpub: string } }) =>
    keys.bitcoinAccount().xpub.replace('tpub', 'vpub'),
  PASSWORD_MIN_LENGTH: 10,
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
  checkNewPassword: (password: string) => {
    if (password.length < 10) throw Object.assign(new Error('weak'), { code: 'weak-password' });
  },
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
    availableLanguages: [],
    language: undefined,
    changeLanguage: jest.fn(),
  }),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
const mockDfxAccountInvitation = jest.fn();
// The open DFX session is the wallet's own: a successful sign-in of the mock makes it so for the next render.
let mockOwnSession = false;
const mockIsOwnSession = jest.fn();
const mockSessionEnded = jest.fn();
// Whether the sign-in would replace the DFX session of another account (keys, renew). Unset it answers false: no DFX
// session of another account is live, and only the cases of the support's renewal set it (passkey-replace-session.test.tsx
// covers the question of the other sign-ins with the real hook).
const mockReplacesSession = jest.fn();
// The order of a swap, the one swap route of the DFX API (passkey-dfx-account.test.tsx covers the call).
const mockSwapOrder = jest.fn();
jest.mock('../components/home/wallet/passkey-dfx-account', () => ({
  DfxReplaceNotConfirmed: class DfxReplaceNotConfirmed extends Error {},
  DfxAddRefused: class DfxAddRefused extends Error {},
  evmLogin: () => ({ address: 'evm login of the ring' }),
  usePasskeyDfxAccount: (invitation?: boolean) => {
    mockDfxAccountInvitation(invitation);
    return {
      connect: mockConnect,
      replacesSession: (keys: unknown, renew?: boolean) => mockReplacesSession(keys, renew) === true,
      swapOrder: (keys: unknown, request: unknown) => mockSwapOrder(keys, request),
      // passkey-replace-session.test.tsx covers the choice of the account with the real hook
      accountToAddTo: () => undefined,
      accountLoaded: () => Promise.resolve(),
      failedAdd: () => undefined,
      forgetFailedAdd: () => undefined,
      disconnect: mockDisconnect,
      // Named only where the desk asks for the page that shows its session as ended.
      isOwnSession: (keys: unknown, endedToo?: boolean) =>
        endedToo ? mockIsOwnSession(keys, endedToo) : mockIsOwnSession(keys),
      sessionEnded: (token: string) => mockSessionEnded(token),
      invitationPending: mockInvitationPending,
      // The grant bound to the DFX session of the login; none while the test has no DFX session token.
      sessionHistoryGrant: () => (mockNoDfxSession ? undefined : mockGrantHistory),
    };
  },
}));
jest.mock('../components/home/wallet/passkey-payment', () => ({
  PASSKEY_LOCKED: 'Open your DFX Web Wallet first.',
  PASSKEY_PAYMENT_IN_FLIGHT: 'Another payment from this wallet is still being sent.',
  passkeySend: (...args: unknown[]) => mockPasskeySend(...args),
  passkeyResubmit: (...args: unknown[]) => mockPasskeyResubmit(...args),
}));
// The parts that draw a new answer. A test can let one of them take time (useRenderTime), as a whole wallet does.
let mockUseRenderTime: ((part: 'history' | 'balance' | 'assets', drawn: boolean) => void) | undefined;
jest.mock('../components/home/wallet/passkey-portfolio-chart', () => {
  const actual = jest.requireActual('../components/home/wallet/passkey-portfolio-chart');
  function PortfolioChart(props: { history?: unknown; period: string }) {
    mockUseRenderTime?.('history', props.history !== undefined && props.period === '1m');
    return <actual.default {...props} />;
  }
  return { ...actual, __esModule: true, default: PortfolioChart };
});
jest.mock('../components/home/wallet/passkey-balance-chart', () => {
  const actual = jest.requireActual('../components/home/wallet/passkey-balance-chart');
  function BalanceChart(props: { chart?: unknown; period: string }) {
    mockUseRenderTime?.('balance', props.chart !== undefined && props.period === '1m');
    return <actual.default {...props} />;
  }
  return { ...actual, __esModule: true, default: BalanceChart };
});
jest.mock('../components/home/wallet/passkey-asset-list', () => {
  const actual = jest.requireActual('../components/home/wallet/passkey-asset-list');
  function AssetList(props: { rows?: unknown; currency: string }) {
    mockUseRenderTime?.('assets', props.rows !== undefined && props.currency === 'EUR');
    return <actual.default {...props} />;
  }
  return { ...actual, __esModule: true, default: AssetList };
});
const mockForgetSparkPayments = jest.fn(async () => undefined);
const mockReadEvmRecord = jest.fn(async (): Promise<unknown> => undefined);
const mockSettleEvmRecord = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('../components/home/wallet/passkey-evm-records', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-evm-records'),
  settleEvmRecord: async (...args: unknown[]) => mockSettleEvmRecord(...args),
  // The device's records of the EVM payments have their own tests (passkey-evm-payment.test.ts); here they are empty.
  readEvmRecord: async () => mockReadEvmRecord(),
  readEvmCancelled: async () => [],
  keepEvmRecord: async () => undefined,
}));
// wallet-api's list of what DFX can swap, and its asset registry, as the swap reads them.
const mockSwapRoutes = jest.fn();
const mockSwapAssets = jest.fn();
const mockSwapRegistry = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => mockClient,
  createWalletApi: () => {
    mockSwapRoutes();
    return { swapAssets: () => mockSwapAssets(), assets: () => mockSwapRegistry() };
  },
  forgetSparkPayments: () => mockForgetSparkPayments(),
}));
// The Spark scope, balance and receive view have their own tests (passkey-spark.test.tsx,
// passkey-spark-receive.test.tsx); here they only show where the desk puts them and what it hands them.
const mockSparkScope = jest.fn();
let mockSparkCheck: ((input: string) => Promise<unknown>) | undefined;
let mockSparkCompare: (() => Promise<unknown> | undefined) | undefined;
let mockOpenSendsAsked = false;
jest.mock('../components/home/wallet/passkey-spark', () => ({
  PasskeySparkScope: (props: {
    open: unknown;
    config?: unknown;
    checkRef?: { current: unknown };
    compareRef?: { current: unknown };
    children: React.ReactNode;
  }) => {
    mockSparkScope({ open: props.open, config: props.config });
    // The comparison with the Spark network, while wallet-api offers it.
    if (props.compareRef) props.compareRef.current = mockSparkCompare;
    // As the scope does while Lightning is on: it hands the destination check of its Spark wallet to the desk.
    if (props.checkRef) props.checkRef.current = mockSparkCheck;
    return <>{props.children}</>;
  },
  PasskeySparkBalance: (props: { currency: string }) => (
    <div data-testid="spark-balance" data-currency={props.currency} />
  ),
  PasskeySparkIncoming: () => <div data-testid="spark-incoming" />,
  PasskeySparkNotice: (props: { comparing?: boolean }) => (
    <div data-testid="spark-notice" data-comparing={String(props.comparing)} />
  ),
  // The module's own decisions: the spark family with the network Spark or Lightning, and a destination's network.
  sparkOn: jest.requireActual('../components/home/wallet/passkey-spark').sparkOn,
  sparkNetworkFor: jest.requireActual('../components/home/wallet/passkey-spark').sparkNetworkFor,
}));
// The list reads the Spark wallet of the scope (passkey-spark-history.test.tsx); here it only is there.
jest.mock('../components/home/wallet/passkey-spark-history', () => ({
  __esModule: true,
  default: () => <div data-testid="spark-history" />,
}));
jest.mock('../components/home/wallet/passkey-spark-receive', () => ({
  __esModule: true,
  default: (props: { currency: string; methods?: string[] }) => (
    <div data-testid="spark-receive" data-currency={props.currency} data-methods={(props.methods ?? []).join(',')} />
  ),
  sparkReceiveMethods: jest.requireActual('../components/home/wallet/passkey-spark-receive').sparkReceiveMethods,
}));
// The hint reads wallet-api's list through the Spark session (passkey-spark-open.test.tsx); here it only is there.
jest.mock('../components/home/wallet/passkey-spark-open', () => ({
  // The memory of the running page, as the module keeps it.
  askSparkOpenSends: (asked: boolean) => {
    mockOpenSendsAsked = asked;
  },
  sparkOpenSendsAsked: () => mockOpenSendsAsked,
  PasskeySparkOpenHint: (props: { onShow: () => void }) => (
    <button type="button" data-testid="spark-open-hint" onClick={props.onShow}>
      Unfinished Lightning payment
    </button>
  ),
}));
const mockSparkSend = jest.fn();
jest.mock('../components/home/wallet/passkey-spark-send', () => ({
  __esModule: true,
  default: (props: { onBack: () => void; onDone: () => void }) => {
    mockSparkSend(props);
    return (
      <div data-testid="spark-send">
        <button type="button" onClick={props.onBack}>
          Lightning back
        </button>
        <button type="button" onClick={props.onDone}>
          Lightning done
        </button>
      </div>
    );
  },
}));
// The Waystone network of the wallet has its own tests (passkey-waystone.test.tsx); here only where the desk puts it.
const mockWaystoneDeposit = jest.fn();
const mockWaystoneNetwork = jest.fn();
const mockWaystoneSend = jest.fn();
jest.mock('../components/home/wallet/passkey-waystone', () => ({
  __esModule: true,
  // Expert mode, Testnet: Waystone's asset row and history rows (its adapter), and its steps on the Send page.
  WaystoneNetworkSource: ({ children }: { children: (network: unknown) => JSX.Element }) =>
    children(mockWaystoneNetwork()),
  WaystoneSendPanel: (props: { onDone: () => void }) => {
    mockWaystoneSend(props);
    return (
      <div data-testid="waystone-send-panel-stub">
        <button type="button" onClick={props.onDone}>
          Waystone done
        </button>
      </div>
    );
  },
  // Expert mode: the Waystone deposit of the one receive flow and the Waystone send sheet of the Send page.
  WaystoneDepositSource: ({ children }: { children: (deposit: unknown) => JSX.Element }) =>
    children(mockWaystoneDeposit()),
}));
// Sending on the EVM networks has its own tests (passkey-evm-send.test.tsx); here only where the desk offers it.
jest.mock('../components/home/wallet/passkey-evm-send', () => ({
  __esModule: true,
  default: (props: { networks: string[] }) => {
    mockEvmPage(props);
    return <div data-testid="evm-page">{props.networks.join(',')}</div>;
  },
}));
jest.mock('../components/home/wallet/passkey-transfer', () => {
  const actual = jest.requireActual('../components/home/wallet/passkey-transfer');
  return {
    ...actual,
    PasskeySendPanel: (props: {
      onSell?: () => void;
      sellDisabled?: boolean;
      sellBusy?: boolean;
      dfxUnreachable?: boolean;
    }) => {
      mockSendPanel(props);
      return (
        <div data-testid="send-panel">
          {props.dfxUnreachable ? (
            <div role="alert">DFX could not be reached. Your wallet is fine. Try again in a moment.</div>
          ) : null}
          {props.onSell ? (
            <button
              type="button"
              disabled={props.sellDisabled || props.sellBusy}
              aria-busy={props.sellBusy || undefined}
              onClick={props.onSell}
            >
              Bank account
            </button>
          ) : null}
        </div>
      );
    },
    PasskeyReceivePanel: (props: {
      readReceive: (family: string) => string;
      onReceiveError: (m?: string) => void;
      onBuy?: () => void;
      buyDisabled?: boolean;
      dfxUnreachable?: boolean;
    }) => {
      mockReceivePanel(props);
      return (
        <div data-testid="receive-panel">
          {props.dfxUnreachable ? (
            <div role="alert">DFX could not be reached. Your wallet is fine. Try again in a moment.</div>
          ) : null}
          {props.onBuy ? (
            <button type="button" disabled={props.buyDisabled} onClick={props.onBuy}>
              Bank purchase
            </button>
          ) : null}
        </div>
      );
    },
  };
});

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Suspense, use, type JSX } from 'react';
import {
  MemoryRouter,
  useLocation,
  useNavigate,
  type Location,
  type NavigateFunction,
  type NavigateOptions,
} from 'react-router-dom';
import { FeatureFlags } from '../config/feature-flags';
import { MAX_ADDRESSES } from '../components/home/wallet/passkey-bitcoin';
import {
  CHART_CACHE_PREFIX,
  chartCacheKey,
  clearChartCache,
  readChartCache,
  type WalletPeriod,
} from '../components/home/wallet/passkey-chart';
import { clearPortfolioCache } from '../components/home/wallet/passkey-portfolio';
import PasskeyDesk, {
  ACCOUNT_RETRIES,
  ACCOUNT_RETRY_MS,
  ADDRESS_REUSE_HINT,
  enabledFamilies,
  followPortfolio,
  type SupportPage,
  type WalletKycActions,
  type WalletSupportActions,
  type WalletSwapActions,
  type WalletTradeFrameSlot,
} from '../components/home/wallet/passkey-desk';
import { EVM_REGISTRATION_FAILED } from '../components/home/wallet/passkey-evm-receive';
import { sendGlassCode } from '../components/home/wallet/passkey-send-views';
import { useSendPageStep } from '../components/home/wallet/passkey-wallet-page';
import { DfxReplaceNotConfirmed } from '../components/home/wallet/passkey-dfx-account';
import { GlassChoiceContext } from '../components/home/wallet/passkey-glass/choice';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { getEvmProgress, payEvm } from '../components/home/wallet/passkey-evm-payment';
import { importPaymentsChanged, paymentsOf } from '../components/home/wallet/passkey-imports-sheet';
import { getWalletLockReason, setWalletLockReason, walletClosedInTab } from '../components/home/wallet/passkey-lock';
import { LOST_LIVE_EVENT, publishLiveVersion } from '../components/home/wallet/passkey-live';
import { followWalletConfig, speedUpEnabled } from '../components/home/wallet/passkey-speed-up-state';
import { walletSupportEntryOn } from '../components/home/wallet/passkey-support-switch';
import {
  dropKeptSwapPayment,
  dropSubmittedPayment,
  getDeskSend,
  getOpenPasskey,
  keepSubmittedPayment,
  keepSwapPayment,
  reserveDeskSend,
  reserveSellPayment,
  setOpenPasskey,
  settleDeskSend,
  settleSellPayment,
  whenSessionMayEnd,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';
import { askSettings } from '../components/home/wallet/passkey-settings-return';
import {
  SPARK_COMPARE_FAILED,
  SPARK_COMPARE_LIMIT,
  SPARK_COMPARE_TIMEOUT,
  SPARK_COMPARING,
} from '../components/home/wallet/passkey-spark-refresh';
import {
  forgetTransactionConfirmationState,
  transactionConfirmationOn,
} from '../components/home/wallet/passkey-transaction-gate';
import * as walletActionsModule from '../components/home/wallet/passkey-wallet-actions';
import { HISTORY_TRUNCATED } from '../components/home/wallet/passkey-wallet-history';
import { lastUnshownErrorCode, resetUnshownErrorCode } from '../components/home/wallet/passkey-error-text';
import { dropWalletDisplay, getWalletDisplay } from '../components/home/wallet/passkey-offline';
import * as featureFlagsModule from '../config/feature-flags';
import { resetModeState } from '../components/home/wallet/passkey-network-mode';
import { retryKeptPayment, walletAnswerText } from '../components/home/wallet/passkey-submit';

const onCancel = jest.fn();
const onRevoked = jest.fn();

// The cases set every switch they depend on themselves, whatever src/config/features/ holds; a case or block that
// tests the other position switches it again. The wallet-outside-DFX cases run with the switch walletExit on; one case
// turns it off. The switch walletOfflineView is off: a failed load keeps the desk as it was; passkey-offline.test.tsx
// covers the switch on. The merged business history (walletBusinessHistory), the wallet's own trade pages
// (walletTradePages) and the imported wallets (walletSeedImport) are on. The display currency stays on the device
// (walletDataCentral off); the block "PasskeyDesk with the display currency on wallet-api" switches it on. The asset
// list shows its icons (walletAssetIcons); passkey-asset-list.test.tsx covers both positions. The settings groups are
// open (walletSettingsGroups off); the block "PasskeyDesk settings in groups that open in place" switches it on, and
// passkey-settings-sheet.test.tsx covers the sheet in both positions.
const configuredFlags = { ...FeatureFlags };
beforeEach(() => {
  // The switch of the glass design is on; its layout shows only in the cases that render with it (`renderDesk`, `glass`).
  FeatureFlags.walletGlassDesign = true;
  FeatureFlags.walletAssetIcons = true;
  FeatureFlags.walletSettingsGroups = false;
  mockForgetSparkPayments.mockClear();
  mockSettleEvmRecord.mockClear();
  FeatureFlags.walletExit = true;
  FeatureFlags.walletDataCentral = false;
  // Expert mode (switch walletExpertMode) is off: the block "PasskeyDesk in Expert mode" switches it on.
  FeatureFlags.walletExpertMode = false;
  FeatureFlags.walletOfflineView = false;
  FeatureFlags.walletBusinessHistory = true;
  FeatureFlags.walletTradePages = true;
  FeatureFlags.walletSeedImport = true;
  // The home's reload button and pull to reload: the block "the reload of the home" switches them on.
  FeatureFlags.walletPullToRefresh = false;
  // The referral row of the settings: the block "referral page (switch walletReferral)" switches it on.
  FeatureFlags.walletReferral = false;
  // The wallet's support pages: the block "support pages" switches them on; without them the settings keep the FAQ row.
  FeatureFlags.walletSupport = false;
});
afterAll(() => {
  Object.assign(FeatureFlags, configuredFlags);
});

// The desk reads its page from the router; the mocked navigation hook drives a real memory router.
let routerNavigate: NavigateFunction;
let routerLocation: Location;
function RouterProbe(): null {
  routerNavigate = useNavigate();
  routerLocation = useLocation();
  return null;
}

function pathname(): string {
  return routerLocation.pathname;
}

async function browse(to: string | number): Promise<void> {
  await act(async () => {
    if (typeof to === 'number') routerNavigate(to);
    else routerNavigate(to);
  });
}

const EVM_ADDRESS = '0x00000000000000000000000000000000000000e0';
// The addresses the registration returns and wallet-api then lists: the EVM address of `ring()` is among them.
const STORED = [
  { chain: 'bitcoin', address: 'bcrt1qreceiveaddress0' },
  { chain: 'ethereum', address: EVM_ADDRESS },
];

function ring() {
  return {
    wipe: jest.fn(),
    evm: () => ({ address: EVM_ADDRESS }),
    sparkIdentity: () => ({ address: 'spark1identityaddress000000' }),
    bitcoinAddress: (_account: number, index: number) => ({ address: `bcrt1qreceiveaddress${index}` }),
    bitcoinAccount: () => ({ path: "m/84'/1'/0'", xpub: 'tpubACCOUNT', fingerprint: '0badc0de' }),
  };
}

// develop's sendReview accepts only a bech32 payment output that matches the request, plus this change address.
const PAY = `bcrt1q${'d'.repeat(38)}`;
const CHANGE = `bcrt1q${'c'.repeat(38)}`;

function preparedPayment(amount = BigInt(1)) {
  const change = BigInt(500);
  const fee = BigInt(141);
  return {
    prepare: { destination: 'server-d', amount: 9, fee: 9, feeRate: 2, change: 9 },
    summary: {
      network: 'regtest',
      inputs: [{ txid: 'a', vout: 0, amount: amount + change + fee, path: "m/84'/1'/0'/0/0" }],
      outputs: [
        { address: PAY, amount },
        { address: CHANGE, amount: change },
      ],
      fee,
    },
  };
}

// The requested sats, so a second in-flight payment with another amount still matches its own PSBT.
function preparedFor(input: unknown) {
  const request = (input ?? {}) as { amount?: string };
  const amount = request.amount && /^\d+$/.test(request.amount) ? BigInt(request.amount) : BigInt(1);
  return preparedPayment(amount);
}

type SendPanelProps = {
  send: (input: unknown, confirm: (review: unknown) => Promise<boolean>) => Promise<{ txid: string }>;
  resubmit: (failure: unknown, input: unknown, review: unknown) => Promise<{ txid: string }>;
  progress?: { status: string; input?: unknown; result?: { txid: string }; error?: string };
};

// passkeySend's confirm is (prepared, changeAddress); the desk forwards that address into sendReview.
type ReviewCheck = (prepared: unknown, changeAddress: string) => Promise<boolean>;

// One passkeySend that waits on review, then on an explicit broadcast, matching the real sender's pauses.
function installPendingSend(): {
  confirmations: Array<(accepted: boolean) => void>;
  finish: (result: { txid: string }) => void;
} {
  const confirmations: Array<(accepted: boolean) => void> = [];
  let finishPay: (result: { txid: string }) => void = () => undefined;
  mockPasskeySend.mockImplementation(async (input: unknown, check: ReviewCheck) => {
    await Promise.resolve();
    const accepted = await check(preparedFor(input), CHANGE);
    if (!accepted) return { txid: 'declined' };
    return new Promise((resolve) => {
      finishPay = resolve;
    });
  });
  return { confirmations, finish: (result) => finishPay(result) };
}

function actionButton(name: 'Receive' | 'Send'): HTMLElement {
  return within(screen.getByRole('navigation', { name: 'Actions' })).getByRole('button', { name });
}

// The kind of account the sessions of a block open (CONTRIBUTING.md, "Password wallets are equal to PRF wallets"): a
// PRF wallet unless a block runs its cases for every kind (Expert mode below).
let accountKind: Partial<OpenPasskey> = {};

// The networks of `networks` a wallet-api with DFXswiss/wallet-api#233 answers where it offers all a Regtest session
// can use. Testnet4, Mutinynet and Waystone are off here and in the configs of the cases: they carry Regtest's test
// asset too, and while wallet-api offers one of them beside Regtest, the account of the session's chain shows no amount
// of its own (sharesTestAsset; the cases "while another chain shares the test asset" switch each of them on, and the
// block "PasskeyDesk in Expert mode" offers the networks of Testnet to its Mainnet sessions).
const NETWORKS_ALL = {
  Bitcoin: true,
  BitcoinMutinynet: false,
  BitcoinTestnet4: false,
  BitcoinRegtest: true,
  Spark: true,
  Lightning: true,
  Ethereum: true,
  Waystone: false,
};

function open(keys: ReturnType<typeof ring> | undefined = ring(), patch: Partial<OpenPasskey> = {}): OpenPasskey {
  const session = {
    token: 'wallet-token',
    credentialId: 'cred',
    keys: keys as unknown as OpenPasskey['keys'],
    bitcoinNetwork: 'regtest' as const,
    ...accountKind,
    ...patch,
  };
  setOpenPasskey(session);
  return session;
}

// wallet-api's answer to the receive addresses: it watches max(5, used + 5) of them (at most the 50 sent), names the
// receive index after the last used one (at most the last sent) and whether every address sent is used.
// The addresses of the last account answer: the ones wallet-api watches, which the chart then asks about.
let lastWatched: string[] = [];
function account(usedCount = 0) {
  return (body: { addresses?: string[]; receiveAddresses?: string[] }) => {
    const sent = body.receiveAddresses ?? body.addresses ?? [];
    const watched = sent.slice(0, Math.min(sent.length, Math.max(5, usedCount + 5)));
    lastWatched = watched;
    const receiveIndex = Math.min(usedCount, sent.length - 1);
    return Promise.resolve({
      balance: { confirmed: 15000, unconfirmed: 0, total: 15000 },
      addresses: watched.map((address, index) => ({ address, used: index < usedCount })),
      history: [{ txid: 't1', confirmed: true, time: 1764288000, netAmount: 15000, direction: 'incoming' }],
      historyComplete: true,
      ...(body.receiveAddresses
        ? { receiveIndex, receiveAddress: sent[receiveIndex], receiveAddressReused: usedCount >= sent.length }
        : {}),
    });
  };
}

// The fiat value wallet-api names for 15 000 sats per currency (the SDK takes the currency in lower
// case); the app only shows it.
const FIAT: Record<string, number> = { chf: 12, eur: 10.5, usd: 13.5 };

// A wallet-api balance history: two points, the last one holding the account's 15 000 sats. A test
// network is marked as a test value, as wallet-api does.
type HistoryQuery = { addresses: string[]; currency: string; period: string };

function balanceHistory(blockchain: string, query: HistoryQuery, sats = ['10000', '15000']) {
  return Promise.resolve({
    blockchain,
    currency: query.currency,
    period: query.period,
    points: sats.map((btc, time) => ({ time, btc, fiat: (FIAT[query.currency] * Number(btc)) / 15000 })),
    complete: true,
    testValue: blockchain !== 'Bitcoin',
  });
}
// The cached chart of the discovered wallet in CHF for one period.
function cachedChf(period: WalletPeriod) {
  const addresses = lastWatched;
  return readChartCache(chartCacheKey('BitcoinRegtest', addresses, 'CHF', period));
}

function totalButton(): HTMLElement {
  return screen.getByRole('button', { name: /^Total balance/ });
}

// The DFX buy or sell form the wallet frames on /wallet/buy and /wallet/sell (connect-wrapper.tsx in the app).
const mockTradeCalls = jest.fn();
function mockTrade(
  kind: 'buy' | 'sell',
  actions: { blockchain: string; onDone: () => void; onBusy: (busy: boolean) => void },
): JSX.Element {
  mockTradeCalls(kind, actions);
  return (
    <div data-testid={`trade-${kind}`}>
      <button type="button" onClick={actions.onDone}>
        Close order
      </button>
      <button type="button" onClick={() => actions.onBusy(true)}>
        Start payment
      </button>
      <button type="button" onClick={() => actions.onBusy(false)}>
        End payment
      </button>
    </div>
  );
}

// The navigation of a bank tile: the wallet's own trade page, opened from the QR or camera page.
function tradeOpened(target: '/wallet/buy' | '/wallet/sell', parent: string): [string, NavigateOptions] {
  return [target, { state: { walletParent: parent } }];
}

// The app gives both to every page of the wallet (layout.tsx).
const GLASS_CHOICE = { checked: true, effect: true, available: true, toggle: jest.fn(), settle: jest.fn() };
async function renderDesk(props: Partial<Parameters<typeof PasskeyDesk>[0]> = {}, path = '/wallet', glass = false) {
  const desk = <PasskeyDesk onCancel={onCancel} onRevoked={onRevoked} trade={mockTrade} {...props} />;
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <RouterProbe />
      {glass ? (
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <GlassChoiceContext.Provider value={GLASS_CHOICE}>{desk}</GlassChoiceContext.Provider>
        </GlassDesignContext.Provider>
      ) : (
        desk
      )}
    </MemoryRouter>,
    // The fallback stands for a page that is gone while an answer is drawn (slowPart). It is the wrapper, so that a
    // test that renders the desk again keeps the same one.
    { wrapper: ({ children }) => <Suspense fallback={<p>The page is gone</p>}>{children}</Suspense> },
  );
  await act(async () => undefined);
  return view;
}

// Lets the named part take time to draw its new answer, until the returned function is called. An answer drawn inside
// the press would take the page away until then.
afterEach(() => (mockUseRenderTime = undefined));
function slowPart(slow: 'history' | 'balance' | 'assets'): () => Promise<void> {
  let ready: () => void = () => undefined;
  const drawing = new Promise<void>((resolve) => (ready = resolve));
  mockUseRenderTime = function useRenderTime(part, drawn) {
    if (part === slow && drawn) use(drawing);
  };
  return () =>
    act(async () => {
      mockUseRenderTime = undefined;
      ready();
    });
}

async function click(name: string | RegExp, root: HTMLElement = document.body): Promise<void> {
  await act(async () => {
    fireEvent.click(within(root).getByRole('button', { name }));
  });
}

function page(name: string | RegExp): HTMLElement {
  return screen.getByRole('region', { name });
}

function wordsDialog(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Export recovery phrase' });
}

// Ticks every warning of the open words sheet, then asks for the words.
async function confirmWarningsAndReveal(): Promise<void> {
  const dialog = wordsDialog();
  within(dialog)
    .getAllByRole('checkbox')
    .forEach((box) => fireEvent.click(box));
  await click('Show recovery phrase', dialog);
}

describe('PasskeyDesk', () => {
  const lastPasskeyWarning = FeatureFlags.lastPasskeyWarning;

  afterAll(() => {
    FeatureFlags.lastPasskeyWarning = lastPasskeyWarning;
  });

  beforeEach(() => {
    // These cases cover the balance chart: their config answers no wallet-api feature portfolioHistory. The portfolio
    // cases below answer it on.
    jest.useRealTimers();
    resetUnshownErrorCode();
    setOpenPasskey(undefined);
    const pendingSend = getDeskSend();
    if (pendingSend?.operation) {
      if (pendingSend.kind === 'desk') settleDeskSend(pendingSend.session, pendingSend.operation, undefined);
      else settleSellPayment(pendingSend.session, pendingSend.operation);
    }
    localStorage.removeItem('dfx.wallet.currency');
    sessionStorage.clear();
    clearChartCache();
    mockUseWalletApi.mockImplementation(() => ({
      getConfig: mockGetConfig,
      getBitcoinAccount: (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) =>
        mockGetAccount(_blockchain, body),
      getBitcoinFees: mockGetFees,
      getBitcoinBalanceHistory: (...args: unknown[]) => mockGetBalanceHistory(...args),
      getBtcPriceHistory: (...args: unknown[]) => mockGetPriceHistory(...args),
      getFiatBalances: () => mockGetFiatBalances(),
      // The registry the sale of EVM assets reads; a case that needs its assets answers it.
      getAssets: () => new Promise(() => undefined),
    }));
    // wallet-api has the fiat balances switched off unless a case says otherwise, so the section stays away.
    mockGetFiatBalances.mockReset();
    mockGetFiatBalances.mockRejectedValue(
      Object.assign(new Error('WalletFeatureDisabled'), { statusCode: 403, code: 'WalletFeatureDisabled' }),
    );
    mockGetBalanceHistory.mockReset();
    mockGetBalanceHistory.mockImplementation(balanceHistory);
    mockGetPriceHistory.mockReset();
    mockGetPriceHistory.mockResolvedValue([{ time: 0, price: 80000 }]);
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: true, evm: false, spark: false },
    });
    mockGetAccount.mockImplementation(
      (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) => account(2)(body),
    );
    mockClient.bitcoinSend.mockImplementation((session: unknown) => ({
      receiveAccount: () =>
        mockGetAccount(mockChains[(session as OpenPasskey).bitcoinNetwork], { receiveAddresses: mockReceiveAddresses }),
    }));
    mockClient.syncAddresses.mockResolvedValue(STORED);
    mockClient.storedAddresses.mockResolvedValue(STORED);
    // The tests set the switch of the last-passkey warning themselves instead of reading loc.json; the default is on.
    FeatureFlags.lastPasskeyWarning = true;
    // The block sheet lists the account's passkeys when it opens. By default it gets wallet-api's answer for an
    // account with one active passkey: wallet-api marks that one as the last active passkey.
    mockClient.credentials.mockReset();
    // wallet-api's answer for an account with one active passkey: it marks that one as the last active passkey.
    mockClient.credentials.mockResolvedValue([{ id: 'cred', revokedAt: null, lastActive: true }]);
    mockClient.revoke.mockReset();
    mockClient.deviceUnlockUntil.mockResolvedValue(undefined);
    mockClient.forgetOnDevice.mockReset();
    mockClient.forgetOnDevice.mockResolvedValue(undefined);
    mockOwnSession = false;
    mockIsOwnSession.mockImplementation(() => mockOwnSession);
    mockConnect.mockImplementation(async () => {
      mockOwnSession = true;
    });
    mockDisconnect.mockResolvedValue(undefined);
    mockInvitationPending = false;
    mockNavigate.mockImplementation((to: string | number, options?: NavigateOptions) => {
      if (typeof to === 'number') routerNavigate(to);
      else routerNavigate(to, options);
    });
  });

  // Live updates (switch walletLiveUpdates, passkey-live.ts): an event of wallet-api loads the wallet again in the
  // background.
  it('loads nothing on a live event without an open passkey', async () => {
    await renderDesk();
    await act(async () => publishLiveVersion());
    expect(mockGetAccount).not.toHaveBeenCalled();
    expect(mockGetConfig).not.toHaveBeenCalled();
  });

  it('loads the account again on a live event, keeps what it shows until the answer and then shows it', async () => {
    open();
    await renderDesk();
    const total = (await screen.findByRole('button', { name: /^Total balance/ })).textContent;
    expect(mockGetAccount).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Sent, waiting for confirmation')).not.toBeInTheDocument();
    const sent = {
      txid: 'live1',
      prepareId: 'prep-live1',
      status: 'broadcast',
      amount: 5000,
      fee: 141,
      destination: PAY,
      createdAt: '2026-12-08T00:00:00.000Z',
      broadcastAt: '2026-12-08T00:00:01.000Z',
      confirmedAt: null,
      blockHeight: null,
      attempts: 1,
      reason: null,
    };
    let answer: (value: unknown) => void = () => undefined;
    mockGetAccount.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const charts = mockGetBalanceHistory.mock.calls.length;

    await act(async () => publishLiveVersion());
    expect(mockGetAccount).toHaveBeenCalledTimes(2);
    // Nothing is cleared while the answer is on its way: no spinner, the same total.
    expect(totalButton().textContent).toBe(total);

    await act(async () => {
      answer({ ...(await account(2)({ receiveAddresses: mockReceiveAddresses })), outgoing: [sent] });
    });
    // The payment is a row of the history with wallet-api's status; there is no list of its own.
    expect(await screen.findByText('Sent, waiting for confirmation')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-outgoing')).not.toBeInTheDocument();
    await waitFor(() => expect(mockGetBalanceHistory.mock.calls.length).toBeGreaterThan(charts));
    expect(totalButton().textContent).toBe(total);
  });

  // Point 6 of the hard rule on events (CONTRIBUTING.md): a change only the safety poll found is a lost event.
  it('logs a change of the account only the safety poll found, and none an event announced', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const lost = () => log.mock.calls.filter(([text]) => text === LOST_LIVE_EVENT).length;
    const sent = (status: string, cancellation: unknown) => ({
      txid: 'live1',
      prepareId: 'prep-live1',
      status,
      amount: 5000,
      fee: 141,
      destination: PAY,
      createdAt: '2026-12-08T00:00:00.000Z',
      broadcastAt: null,
      confirmedAt: null,
      blockHeight: null,
      attempts: 1,
      reason: null,
      cancellation,
    });
    const answers = async (status: string, cancellation: unknown = null) =>
      mockGetAccount.mockResolvedValueOnce({
        ...(await account(2)({ receiveAddresses: mockReceiveAddresses })),
        outgoing: [sent(status, cancellation)],
      });
    try {
      open();
      await renderDesk();
      await answers('queued');
      await act(async () => publishLiveVersion());
      await waitFor(() => expect(mockGetAccount).toHaveBeenCalledTimes(2));
      expect(lost()).toBe(0);
      await answers('broadcast');
      await act(async () => publishLiveVersion(true));
      await waitFor(() => expect(lost()).toBe(1));
      // The status stays; only the cancellation is new.
      await answers('broadcast', { txid: 'c', state: 'pending', fee: 282, refund: 4859, reason: null });
      await act(async () => publishLiveVersion(true));
      await waitFor(() => expect(lost()).toBe(2));
    } finally {
      log.mockRestore();
    }
  });

  it('keeps what it shows and says nothing when the load of a live event fails', async () => {
    open();
    await renderDesk();
    const total = (await screen.findByRole('button', { name: /^Total balance/ })).textContent;
    mockGetAccount.mockRejectedValueOnce(Object.assign(new Error('refused'), { statusCode: 500 }));
    await act(async () => publishLiveVersion());
    expect(mockGetAccount).toHaveBeenCalledTimes(2);
    expect(totalButton().textContent).toBe(total);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  describe('when the load of a live event fails', () => {
    const OPEN = 'Payment sent, outcome open';
    const down = () => Object.assign(new Error('down'), { statusCode: 502 });
    let log: jest.SpyInstance;
    let random: jest.SpyInstance;
    let onLine: jest.SpyInstance;
    beforeEach(() => {
      jest.useFakeTimers();
      log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      random = jest.spyOn(Math, 'random').mockReturnValue(0);
      onLine = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    });
    afterEach(() => {
      [log, random, onLine].forEach((spy) => spy.mockRestore());
      jest.useRealTimers();
    });

    const lost = () => log.mock.calls.filter(([text]) => text === LOST_LIVE_EVENT).length;
    const settle = async () => {
      for (let round = 0; round < 5; round += 1) await act(async () => undefined);
    };
    const wait = async (ms: number) => {
      await act(async () => {
        jest.advanceTimersByTime(ms);
      });
      await settle();
    };
    const event = async (polled = false) => {
      await act(async () => publishLiveVersion(polled));
      await settle();
    };
    // From now on wallet-api names a payment of the wallet the network refused.
    const refusePayment = async () => {
      const answer = {
        ...(await account(2)({ receiveAddresses: mockReceiveAddresses })),
        outgoing: [
          {
            txid: 'live1',
            prepareId: 'prep-live1',
            status: 'rejected',
            amount: 5000,
            fee: 141,
            destination: PAY,
            createdAt: '2026-12-08T00:00:00.000Z',
            broadcastAt: null,
            confirmedAt: null,
            blockHeight: null,
            attempts: 1,
            reason: null,
          },
        ],
      };
      mockGetAccount.mockImplementation(async () => answer);
    };
    // Opens the desk; the network then refuses a payment, and the load of its event fails with `error`.
    const failedLoad = async (error: unknown = down(), polled = false) => {
      open();
      const view = await renderDesk();
      await settle();
      expect(mockGetAccount).toHaveBeenCalledTimes(1);
      await refusePayment();
      mockGetAccount.mockRejectedValueOnce(error);
      await event(polled);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
      expect(screen.queryByText(OPEN)).not.toBeInTheDocument();
      return view;
    };

    it('repeats it with a growing delay until it succeeds, without another event', async () => {
      await failedLoad();
      mockGetAccount.mockRejectedValueOnce(down());
      await wait(499);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
      await wait(1);
      expect(mockGetAccount).toHaveBeenCalledTimes(3);
      await wait(999);
      expect(mockGetAccount).toHaveBeenCalledTimes(3);
      await wait(1);
      expect(mockGetAccount).toHaveBeenCalledTimes(4);
      expect(screen.getByText(OPEN)).toBeInTheDocument();
      await wait(60_000);
      expect(mockGetAccount).toHaveBeenCalledTimes(4);
      expect(lost()).toBe(0);
    });

    it('repeats it as well when wallet-api did not answer its config', async () => {
      open();
      await renderDesk();
      await settle();
      await refusePayment();
      mockGetConfig.mockRejectedValueOnce(down());
      await event();
      expect(mockGetAccount).toHaveBeenCalledTimes(1);
      await wait(500);
      expect(screen.getByText(OPEN)).toBeInTheDocument();
    });

    it('logs no lost event when the safety poll loads the announced change first', async () => {
      await failedLoad();
      await event(true);
      expect(screen.getByText(OPEN)).toBeInTheDocument();
      expect(lost()).toBe(0);
      await wait(60_000);
      expect(mockGetAccount).toHaveBeenCalledTimes(3);
    });

    it('does not repeat a failed load of the safety poll, which announced nothing', async () => {
      await failedLoad(down(), true);
      await wait(60_000);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
      await event(true);
      expect(lost()).toBe(1);
    });

    it.each([400, 401, 404])('does not repeat a load wallet-api refuses with %s', async (statusCode) => {
      await failedLoad(Object.assign(new Error('refused'), { statusCode }));
      await wait(60_000);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
    });

    // Review 2 at 13892493: the refusal ended the delivery, so nothing is owed that would hide a lost event.
    it('logs a change only the safety poll finds after a load wallet-api refused', async () => {
      await failedLoad(Object.assign(new Error('refused'), { statusCode: 403 }));
      expect(lost()).toBe(0);
      await event(true);
      expect(mockGetAccount).toHaveBeenCalledTimes(3);
      expect(screen.getByText(OPEN)).toBeInTheDocument();
      expect(lost()).toBe(1);
    });

    it('stops with a newer load, and after the desk is gone', async () => {
      const view = await failedLoad();
      mockGetAccount.mockRejectedValueOnce(down());
      await event();
      expect(mockGetAccount).toHaveBeenCalledTimes(3);
      // The newer event starts the delays over.
      await wait(500);
      expect(mockGetAccount).toHaveBeenCalledTimes(4);
      await wait(60_000);
      expect(mockGetAccount).toHaveBeenCalledTimes(4);

      mockGetAccount.mockRejectedValueOnce(down());
      await event();
      view.unmount();
      await wait(60_000);
      expect(mockGetAccount).toHaveBeenCalledTimes(5);
    });

    it('stops when the wallet is locked, and carries nothing over to another session', async () => {
      await failedLoad();
      await act(async () => setOpenPasskey(undefined));
      await wait(60_000);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
      mockGetAccount.mockRejectedValueOnce(down());
      await act(async () => void open(ring(), { token: 'another' }));
      await settle();
      expect(mockGetAccount).toHaveBeenCalledTimes(3);
      await wait(60_000);
      expect(mockGetAccount).toHaveBeenCalledTimes(3);
    });

    it('sends nothing while the browser is offline', async () => {
      await failedLoad();
      onLine.mockReturnValue(false);
      await wait(60_000);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
    });

    // A load that started before the event does not deliver it, also when it succeeds.
    it('repeats the load of an event that waited for a foreground load', async () => {
      let finishFirst: (value: unknown) => void = () => undefined;
      const before = await account(2)({ receiveAddresses: mockReceiveAddresses });
      mockGetAccount.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)));
      open();
      await renderDesk();
      await settle();
      await event();
      expect(mockGetAccount).toHaveBeenCalledTimes(1);
      await refusePayment();
      mockGetAccount.mockRejectedValueOnce(down());
      await act(async () => finishFirst(before));
      await settle();
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
      await wait(500);
      expect(mockGetAccount).toHaveBeenCalledTimes(3);
      expect(screen.getByText(OPEN)).toBeInTheDocument();
    });

    it('does not repeat the load of a safety poll that waited for a foreground load', async () => {
      let finishFirst: (value: unknown) => void = () => undefined;
      const before = await account(2)({ receiveAddresses: mockReceiveAddresses });
      mockGetAccount
        .mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)))
        .mockRejectedValueOnce(down());
      open();
      await renderDesk();
      await settle();
      await event(true);
      await act(async () => finishFirst(before));
      await settle();
      await wait(60_000);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
    });
  });

  // Waystone is only a network of Testnet in Expert mode (passkey-testnet-assets.tsx). With the switch walletExpertMode
  // off, or an account without Expert mode, no page of the wallet shows or reads anything of it: no section, card or
  // network choice of its own comes back.
  describe('Waystone outside Testnet', () => {
    it.each(['/wallet', '/wallet/receive', '/wallet/send', '/wallet/receive/address', '/wallet/send/address'])(
      'shows and reads nothing of Waystone on %s with the switch walletExpertMode off',
      async (path) => {
        mockWaystoneNetwork.mockClear();
        mockWaystoneDeposit.mockClear();
        mockWaystoneSend.mockClear();
        open();
        await renderDesk({}, path);
        await act(async () => undefined);
        expect(screen.queryByText(/Waystone/)).not.toBeInTheDocument();
        expect(screen.queryByTestId('waystone')).not.toBeInTheDocument();
        expect(screen.queryByTestId('passkey-testnet')).not.toBeInTheDocument();
        expect(mockWaystoneNetwork).not.toHaveBeenCalled();
        expect(mockWaystoneDeposit).not.toHaveBeenCalled();
        expect(mockWaystoneSend).not.toHaveBeenCalled();
      },
    );
  });

  // Switch walletPullToRefresh: in the installed app the reload button of the home and pull to reload run the reload of
  // «Reload data» (passkey-pull-refresh.ts, passkey-pull-indicator.tsx); a browser tab has neither.
  describe('the reload of the home', () => {
    const standaloneQuery = '(display-mode: standalone)';
    let standalone = true;
    const matchMedia = window.matchMedia;
    // The layout's scroll box (`.dfx-wallet-scroll`), which the wallet screens get as scrollRef.
    let scrollBox: HTMLDivElement;

    beforeEach(() => {
      FeatureFlags.walletPullToRefresh = true;
      standalone = true;
      scrollBox = document.createElement('div');
      document.documentElement.style.overscrollBehaviorY = '';
      window.matchMedia = ((query: string) => ({
        matches: standalone && query === standaloneQuery,
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: jest.fn(),
      })) as unknown as typeof window.matchMedia;
    });

    afterEach(() => {
      window.matchMedia = matchMedia;
      FeatureFlags.walletOfflineView = false;
      // A display copy a case with walletOfflineView wrote stays in this module's memory otherwise.
      dropWalletDisplay();
    });

    async function renderHome(glass = false) {
      const view = await renderDesk({ scrollRef: { current: scrollBox } }, '/wallet', glass);
      await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
      return view;
    }

    function overscroll(): string {
      // jsdom has no overscroll-behavior: an element never set reads undefined, as a browser's reads ''.
      return scrollBox.style.overscrollBehaviorY || '';
    }

    function reloadButton(): HTMLElement {
      return screen.getByRole('button', { name: 'Reload wallet' });
    }

    function touch(type: string, target: EventTarget, clientY?: number): void {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', { value: clientY === undefined ? [] : [{ clientX: 0, clientY }] });
      act(() => {
        target.dispatchEvent(event);
      });
    }

    function pull(target: EventTarget, to: number): void {
      touch('touchstart', target, 0);
      touch('touchmove', target, to);
    }

    async function release(target: EventTarget): Promise<void> {
      touch('touchend', target);
      await act(async () => undefined);
    }

    it('ignores a pull on the selection of Send, a page of its own', async () => {
      open();
      await renderHome(true);
      await browse('/wallet/send/choice');
      const choice = document.querySelector('.passkey-action-choice') as HTMLElement;
      expect(choice).toBeInTheDocument();
      expect(overscroll()).toBe('');
      const asked = mockGetAccount.mock.calls.length;
      pull(choice, 400);
      await release(choice);
      expect(mockGetAccount).toHaveBeenCalledTimes(asked);
    });

    it('has neither the reload button nor pull to reload in a browser tab', async () => {
      standalone = false;
      open();
      await renderHome();
      expect(screen.queryByRole('button', { name: 'Reload wallet' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Settings' })).toHaveClass('ml-auto');
      expect(overscroll()).toBe('');
      const card = totalButton();
      pull(card, 400);
      expect(screen.queryByTestId('passkey-pull-indicator')).not.toBeInTheDocument();
      await release(card);
      expect(mockGetAccount).toHaveBeenCalledTimes(1);
    });

    it('reloads balance and history from the reload button as Reload data does, and spins while it runs', async () => {
      open();
      await renderHome();
      expect(mockGetConfig).toHaveBeenCalledTimes(1);
      expect(mockGetAccount).toHaveBeenCalledTimes(1);
      expect(reloadButton()).toHaveAttribute('aria-busy', 'false');
      expect(screen.queryByTestId('passkey-pull-indicator')).not.toBeInTheDocument();
      // The scroll box keeps its overscroll to itself, not the document.
      expect(overscroll()).toBe('contain');
      expect(document.documentElement.style.overscrollBehaviorY || '').toBe('');

      let answer: (value: unknown) => void = () => undefined;
      mockGetAccount.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      await click('Reload wallet');
      // The reload of «Reload data»: the config and the account again, the total cleared until the answer.
      expect(mockGetConfig).toHaveBeenCalledTimes(2);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
      expect(totalButton()).not.toHaveTextContent('12.00 CHF');
      expect(reloadButton()).toHaveAttribute('aria-busy', 'true');
      expect(reloadButton()).toBeDisabled();
      expect(reloadButton().querySelector('svg')).toHaveClass('motion-safe:animate-spin');
      expect(screen.getByTestId('passkey-pull-indicator')).toHaveAttribute('data-state', 'reloading');
      // A second click while it runs starts nothing.
      fireEvent.click(reloadButton());
      expect(mockGetAccount).toHaveBeenCalledTimes(2);

      await act(async () => answer(await account(2)({ receiveAddresses: mockReceiveAddresses })));
      await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
      expect(reloadButton()).toHaveAttribute('aria-busy', 'false');
      expect(reloadButton()).toBeEnabled();
      expect(reloadButton().querySelector('svg')).not.toHaveClass('motion-safe:animate-spin');
      expect(screen.queryByRole('status')).not.toBeInTheDocument();

      // The settings' Reload data asks exactly the same.
      await click('Settings');
      await click('Reload data');
      expect(screen.getByText('Data reloaded.')).toBeInTheDocument();
      expect(mockGetConfig).toHaveBeenCalledTimes(3);
      expect(mockGetAccount).toHaveBeenCalledTimes(3);
    });

    const failure = Object.assign(new Error('busy'), {
      statusCode: 503,
      code: 'WalletApiBusy',
      userMessage: 'The wallet is busy. Try again in a moment.',
    });

    // A reload of the visitor also has wallet-api compare the Spark wallet with the Spark network, where it offers that.
    describe('with the comparison with the Spark network', () => {
      let ends: ((outcome: unknown) => void)[];
      const compare = jest.fn();

      beforeEach(() => {
        ends = [];
        compare.mockImplementation(() => new Promise((resolve) => ends.push(resolve)));
        mockSparkCompare = compare;
      });
      afterEach(() => {
        mockSparkCompare = undefined;
      });

      const finish = (outcome: unknown) => act(async () => ends.forEach((end) => end(outcome)));

      it('shows the reload as running until the comparison has ended, and leaves the wallet usable meanwhile', async () => {
        open();
        await renderHome();
        await click('Reload wallet');
        await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
        expect(compare).toHaveBeenCalledTimes(1);
        expect(mockGetAccount).toHaveBeenCalledTimes(2);
        expect(reloadButton()).toHaveAttribute('aria-busy', 'true');
        expect(actionButton('Send')).toBeEnabled();

        await finish({ kind: 'done' });
        expect(reloadButton()).toHaveAttribute('aria-busy', 'false');
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
      });

      it('compares nothing while the desk is busy, when the reload does not run either', async () => {
        open();
        await renderHome();
        const button = reloadButton();
        // The second click comes before the screen shows the first one's reload.
        await act(async () => {
          button.click();
          button.click();
        });
        expect(compare).toHaveBeenCalledTimes(1);
        expect(mockGetAccount).toHaveBeenCalledTimes(2);
        await finish({ kind: 'done' });
      });

      it.each([
        ['failed', { kind: 'failed', code: 'no-session' }, SPARK_COMPARE_FAILED],
        ['took too long', { kind: 'failed', code: 'timeout' }, SPARK_COMPARE_TIMEOUT],
        ['was refused by the limit', { kind: 'limit', seconds: 42 }, SPARK_COMPARE_LIMIT.replace('{{seconds}}', '42')],
      ])('says on the home that the comparison %s', async (_name, outcome, text) => {
        open();
        await renderHome();
        await click('Reload wallet');
        await finish(outcome);
        expect(await screen.findByText(text)).toBeInTheDocument();
        expect(reloadButton()).toHaveAttribute('aria-busy', 'false');
      });

      it('says nothing of a failed comparison after the visitor left the home', async () => {
        open();
        await renderHome();
        await click('Reload wallet');
        await browse('/wallet/receive');
        await finish({ kind: 'failed', code: null });
        expect(screen.queryByText(SPARK_COMPARE_FAILED)).not.toBeInTheDocument();
      });

      it('says nothing where wallet-api has no comparison after all', async () => {
        open();
        await renderHome();
        await click('Reload wallet');
        await finish({ kind: 'none' });
        expect(reloadButton()).toHaveAttribute('aria-busy', 'false');
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
      });

      it('names the running comparison in the settings, then how it ended', async () => {
        open();
        await renderHome();
        await click('Settings');
        await click('Reload data');
        expect(await screen.findByText(SPARK_COMPARING)).toBeInTheDocument();
        expect(screen.queryByText('Data reloaded.')).not.toBeInTheDocument();
        await finish({ kind: 'done' });
        expect(screen.getByText('Data reloaded.')).toBeInTheDocument();

        ends = [];
        await click('Reload data');
        await finish({ kind: 'limit', seconds: 7 });
        expect(screen.getByText(SPARK_COMPARE_LIMIT.replace('{{seconds}}', '7'))).toBeInTheDocument();
        expect(screen.queryByText('Data reloaded.')).not.toBeInTheDocument();
      });

      it('compares once for two clicks on Reload data before the screen shows the first', async () => {
        open();
        await renderHome();
        await click('Settings');
        const button = screen.getByRole('button', { name: 'Reload data' });
        await act(async () => {
          button.click();
          button.click();
        });
        expect(compare).toHaveBeenCalledTimes(1);
        expect(mockGetAccount).toHaveBeenCalledTimes(2);
        await finish({ kind: 'done' });
        expect(await screen.findByText('Data reloaded.')).toBeInTheDocument();
      });

      it('says nothing of a comparison that ends after the wallet was closed', async () => {
        open();
        const view = await renderHome();
        await click('Reload wallet');
        expect(compare).toHaveBeenCalledTimes(1);
        view.unmount();
        await finish({ kind: 'failed', code: null });
        expect(screen.queryByText(SPARK_COMPARE_FAILED)).not.toBeInTheDocument();
      });

      it('leaves the note of another action of the settings alone', async () => {
        open();
        await renderHome();
        await click('Settings');
        await click('Reload data');
        expect(await screen.findByText(SPARK_COMPARING)).toBeInTheDocument();
        mockClient.credentials.mockResolvedValueOnce([{}]);
        await click('Check passkey status');
        expect(await screen.findByText('Passkeys on this account: 1.')).toBeInTheDocument();
        await finish({ kind: 'failed', code: null });
        expect(screen.getByText('Passkeys on this account: 1.')).toBeInTheDocument();
        expect(screen.queryByText(SPARK_COMPARE_FAILED)).not.toBeInTheDocument();
      });
    });

    it('shows a failed reload of the reload button as a toast', async () => {
      open();
      await renderHome();
      mockGetAccount.mockRejectedValueOnce(failure);
      await click('Reload wallet');
      expect(await screen.findByText(walletAnswerText(failure))).toBeInTheDocument();
      expect(reloadButton()).toHaveAttribute('aria-busy', 'false');
      expect(reloadButton()).toBeEnabled();
    });

    it('shows nothing for a failed reload the visitor left for another page', async () => {
      open();
      await renderHome();
      let refuse: (error: unknown) => void = () => undefined;
      mockGetAccount.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
      await click('Reload wallet');
      await browse('/wallet/receive');
      await act(async () => refuse(failure));
      expect(screen.queryByText(walletAnswerText(failure))).not.toBeInTheDocument();
      await browse('/wallet');
      expect(reloadButton()).toHaveAttribute('aria-busy', 'false');
    });

    it('changes nothing on the screen when the desk is gone before its reload ends', async () => {
      open();
      const view = await renderHome();
      let answer: (value: unknown) => void = () => undefined;
      mockGetAccount.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      await click('Reload wallet');
      const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        view.unmount();
        await act(async () => answer(await account(2)({ receiveAddresses: mockReceiveAddresses })));
        expect(overscroll()).toBe('');
        expect(errors).not.toHaveBeenCalled();
      } finally {
        errors.mockRestore();
      }
    });

    it('follows no pull while the browser is offline', async () => {
      const onLine = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
      try {
        open();
        await renderHome();
        act(() => {
          window.dispatchEvent(new Event('offline'));
        });
        expect(overscroll()).toBe('');
        const card = totalButton();
        pull(card, 400);
        expect(screen.queryByTestId('passkey-pull-indicator')).not.toBeInTheDocument();
        await release(card);
        expect(mockGetAccount).toHaveBeenCalledTimes(1);

        onLine.mockReturnValue(true);
        act(() => {
          window.dispatchEvent(new Event('online'));
        });
        expect(overscroll()).toBe('contain');
      } finally {
        onLine.mockRestore();
      }
    });

    it('keeps the pull when wallet-api could not be reached and the desk has no copy to show offline', async () => {
      // walletOfflineView on, but no successful load wrote a display copy: the desk shows the normal home, and a pull
      // there reloads like its button. passkey-offline.test.tsx covers the offline view of a kept copy.
      FeatureFlags.walletOfflineView = true;
      mockGetConfig.mockRejectedValueOnce(Object.assign(new Error('no answer'), { statusCode: 504 }));
      open();
      await renderDesk({ scrollRef: { current: scrollBox } });
      await waitFor(() => expect(mockGetConfig).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
      expect(overscroll()).toBe('contain');
      const card = totalButton();
      pull(card, 400);
      await release(card);
      expect(mockGetConfig).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    });

    it('reloads on a pull past the threshold in the installed app and ignores pulls while the reload runs', async () => {
      open();
      await renderHome();
      expect(overscroll()).toBe('contain');
      const card = totalButton();

      // Too short a pull: the indicator follows and closes again, nothing is loaded.
      pull(card, 40);
      expect(screen.getByTestId('passkey-pull-indicator')).toHaveAttribute('data-state', 'pulling');
      expect(screen.getByText('Pull down to reload')).toBeInTheDocument();
      await release(card);
      expect(screen.queryByTestId('passkey-pull-indicator')).not.toBeInTheDocument();
      expect(mockGetAccount).toHaveBeenCalledTimes(1);

      let answer: (value: unknown) => void = () => undefined;
      mockGetAccount.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      pull(card, 400);
      expect(screen.getByTestId('passkey-pull-indicator')).toHaveAttribute('data-state', 'armed');
      expect(screen.getByText('Release to reload')).toBeInTheDocument();
      await release(card);
      expect(mockGetConfig).toHaveBeenCalledTimes(2);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('passkey-pull-indicator')).toHaveAttribute('data-state', 'reloading');
      expect(screen.getByText('Reloading…')).toBeInTheDocument();
      expect(reloadButton()).toHaveAttribute('aria-busy', 'true');

      // A pull while the reload runs is ignored.
      pull(card, 400);
      await release(card);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);

      await act(async () => answer(await account(2)({ receiveAddresses: mockReceiveAddresses })));
      await waitFor(() => expect(screen.queryByTestId('passkey-pull-indicator')).not.toBeInTheDocument());
      expect(reloadButton()).toHaveAttribute('aria-busy', 'false');

      // A sheet over the home ends pull to reload.
      await click('Settings');
      expect(overscroll()).toBe('');
      pull(document.body, 400);
      await release(document.body);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
    });

    it('has no reload button and follows no pull with the switch off', async () => {
      FeatureFlags.walletPullToRefresh = false;
      open();
      await renderHome();
      expect(screen.queryByRole('button', { name: 'Reload wallet' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Settings' })).toHaveClass('ml-auto');
      expect(overscroll()).toBe('');
      const card = totalButton();
      pull(card, 400);
      expect(screen.queryByTestId('passkey-pull-indicator')).not.toBeInTheDocument();
      await release(card);
      expect(mockGetAccount).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps total and chart while the balance chart of a live event loads, and when that read fails', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    const total = totalButton().textContent;
    await click('Show wallet');
    const chartBefore = screen.getByTestId('passkey-chart').getAttribute('aria-label');
    const charts = mockGetBalanceHistory.mock.calls.length;
    mockGetBalanceHistory.mockImplementationOnce(() => new Promise(() => undefined));

    await act(async () => publishLiveVersion());
    await waitFor(() => expect(mockGetBalanceHistory.mock.calls.length).toBe(charts + 1));
    // The new account answer set a new chart source: its chart is on the way, and the shown one stays.
    expect(totalButton().textContent).toBe(total);
    expect(screen.getByTestId('passkey-chart')).toHaveAttribute('aria-label', chartBefore);

    mockGetBalanceHistory.mockRejectedValueOnce(new Error('down'));
    await act(async () => publishLiveVersion());
    await waitFor(() => expect(mockGetBalanceHistory.mock.calls.length).toBe(charts + 2));
    await act(async () => undefined);
    expect(totalButton().textContent).toBe(total);
    expect(screen.getByTestId('passkey-chart')).toHaveAttribute('aria-label', chartBefore);
  });

  // A live event never replaces a foreground load (the first load of a session, a reload): it waits for that load to
  // end, so a failure of that load is still shown, and then loads once in the background.
  it('shows the failure of the first load when a live event arrives meanwhile, then loads once in the background', async () => {
    let failFirst: (reason: unknown) => void = () => undefined;
    mockGetConfig
      .mockReturnValueOnce(new Promise((_resolve, reject) => (failFirst = reject)))
      .mockReturnValueOnce(new Promise(() => undefined));
    open();
    await renderDesk();
    expect(mockGetConfig).toHaveBeenCalledTimes(1);

    await act(async () => publishLiveVersion());
    // The first load still runs: the live event waits.
    expect(mockGetConfig).toHaveBeenCalledTimes(1);

    await act(async () => failFirst({ statusCode: 502, message: 'config offline' }));
    expect(screen.getByRole('status')).toHaveTextContent('The wallet service cannot be reached right now.');
    // The background load of the live event follows the failed first load.
    expect(mockGetConfig).toHaveBeenCalledTimes(2);
    await click('Show wallet');
    expect(screen.getByTestId('passkey-chart-error')).toHaveTextContent('Chart not available');
    expect(screen.queryByTestId('passkey-chart-skeleton')).not.toBeInTheDocument();
  });

  it('loads nothing in the background when the desk is gone before the first load that a live event waited for ends', async () => {
    let finishFirst: (value: unknown) => void = () => undefined;
    mockGetConfig.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)));
    open();
    const view = await renderDesk();
    await act(async () => publishLiveVersion());
    view.unmount();
    await act(async () =>
      finishFirst({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true, evm: false, spark: false },
      }),
    );
    expect(mockGetConfig).toHaveBeenCalledTimes(1);
  });

  it('shows the failure of a reload when a live event arrives meanwhile, then loads once in the background', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await click('Show wallet');
    const configs = mockGetConfig.mock.calls.length;

    let failReload: (reason: unknown) => void = () => undefined;
    mockGetConfig
      .mockReturnValueOnce(new Promise((_resolve, reject) => (failReload = reject)))
      .mockReturnValueOnce(new Promise(() => undefined));
    await click('Settings');
    await click('Reload data');
    expect(mockGetConfig).toHaveBeenCalledTimes(configs + 1);
    await act(async () => publishLiveVersion());
    expect(mockGetConfig).toHaveBeenCalledTimes(configs + 1);

    await act(async () => failReload({ statusCode: 502, message: 'config offline' }));
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(dialog).toHaveTextContent('The wallet service cannot be reached right now.');
    expect(screen.queryByText('Data reloaded.')).not.toBeInTheDocument();
    expect(mockGetConfig).toHaveBeenCalledTimes(configs + 2);
    expect(screen.getByTestId('passkey-chart-error')).toHaveTextContent('Chart not available');
    expect(screen.queryByTestId('passkey-chart-skeleton')).not.toBeInTheDocument();
  });

  it('runs exactly one background load for the live events that arrived during a reload', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    const configs = mockGetConfig.mock.calls.length;
    const accounts = mockGetAccount.mock.calls.length;

    let finishReload: (value: unknown) => void = () => undefined;
    mockGetConfig.mockReturnValueOnce(new Promise((resolve) => (finishReload = resolve)));
    await click('Settings');
    await click('Reload data');
    await act(async () => publishLiveVersion());
    await act(async () => publishLiveVersion());
    await act(async () => publishLiveVersion());
    expect(mockGetConfig).toHaveBeenCalledTimes(configs + 1);

    await act(async () =>
      finishReload({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true, evm: false, spark: false },
      }),
    );
    await waitFor(() => expect(mockGetAccount).toHaveBeenCalledTimes(accounts + 2));
    expect(screen.getByText('Data reloaded.')).toBeInTheDocument();
    await act(async () => undefined);
    // The reload and one background load: two config reads, two account reads.
    expect(mockGetConfig).toHaveBeenCalledTimes(configs + 2);
    expect(mockGetAccount).toHaveBeenCalledTimes(accounts + 2);
  });

  it('renders an empty stack without an open passkey', async () => {
    await renderDesk();
    expect(screen.getByTestId('empty-desk')).toBeInTheDocument();
  });

  it('reads families from wallet-api config only, each by the network of its address', () => {
    const all = Object.fromEntries(
      [
        'Bitcoin',
        'BitcoinMutinynet',
        'BitcoinTestnet4',
        'BitcoinRegtest',
        'Spark',
        'Lightning',
        'Ethereum',
        'Waystone',
      ].map((id) => [id, true]),
    );
    const config = (families: object, networks: object = all) => ({ networks, families }) as never;
    expect(enabledFamilies(config({ bitcoin: true, evm: false, spark: false }), 'mainnet')).toEqual(['bitcoin']);
    expect(enabledFamilies(config({ bitcoin: true, evm: true, spark: true }), 'mainnet')).toEqual([
      'evm',
      'bitcoin',
      'spark',
    ]);
    expect(enabledFamilies(config({ bitcoin: false, evm: false, spark: false }), 'mainnet')).toEqual([]);
    // A family whose network wallet-api does not offer is off.
    const on = { bitcoin: true, evm: true, spark: true };
    expect(enabledFamilies(config(on, { ...all, Bitcoin: false }), 'mainnet')).toEqual(['evm', 'spark']);
    // The Spark family serves the networks Spark and Lightning: it stays while either is offered.
    expect(enabledFamilies(config(on, { ...all, Spark: false }), 'mainnet')).toEqual(['evm', 'bitcoin', 'spark']);
    expect(enabledFamilies(config(on, { ...all, Lightning: false }), 'mainnet')).toEqual(['evm', 'bitcoin', 'spark']);
    expect(enabledFamilies(config(on, { ...all, Spark: false, Lightning: false }), 'mainnet')).toEqual([
      'evm',
      'bitcoin',
    ]);
    expect(enabledFamilies(config(on, { ...all, Ethereum: false }), 'mainnet')).toEqual(['bitcoin', 'spark']);
    // The EVM address is offered for Ethereum only: the other EVM networks of the packages do not turn the family on.
    const others = { BinanceSmartChain: true, Polygon: true, Arbitrum: true, Optimism: true, Base: true };
    expect(enabledFamilies(config(on, { ...all, ...others, Ethereum: false }), 'mainnet')).toEqual([
      'bitcoin',
      'spark',
    ]);
    // Bitcoin by the chain the session runs on: a regtest session needs BitcoinRegtest, not Bitcoin.
    expect(enabledFamilies(config(on, { ...all, BitcoinRegtest: false }), 'regtest')).toEqual(['evm', 'spark']);
    expect(enabledFamilies(config(on, { ...all, Bitcoin: false }), 'regtest')).toEqual(['evm', 'bitcoin', 'spark']);
    // A wallet-api without `networks` offers no network, so no family.
    expect(enabledFamilies({ families: on } as never, 'mainnet')).toEqual([]);
  });

  it('offers the Spark family exactly when wallet-api enables it (no switch of the app)', () => {
    expect(
      enabledFamilies(
        { networks: NETWORKS_ALL, families: { bitcoin: false, evm: false, spark: true } } as never,
        'regtest',
      ),
    ).toEqual(['spark']);
    expect(
      enabledFamilies(
        { networks: NETWORKS_ALL, families: { bitcoin: true, evm: false, spark: false } } as never,
        'regtest',
      ),
    ).toEqual(['bitcoin']);
  });

  it("hands wallet-api's config of the open session to the Spark scope and shows no Lightning balance on the home", async () => {
    const config = {
      networks: NETWORKS_ALL,
      families: { bitcoin: true, evm: false, spark: true },
      sparkNetwork: 'regtest',
    };
    let releaseConfig: (value: unknown) => void = () => undefined;
    mockGetConfig.mockReturnValue(
      new Promise((resolve) => {
        releaseConfig = resolve;
      }),
    );
    const session = open();
    await renderDesk();

    // Before wallet-api answered, the scope knows no config: nothing of Spark can start.
    expect(mockSparkScope).toHaveBeenLastCalledWith({ open: session, config: undefined });
    await act(async () => releaseConfig(config));
    await waitFor(() => expect(mockSparkScope).toHaveBeenLastCalledWith({ open: getOpenPasskey(), config }));
    const notice = screen.getByTestId('spark-notice');
    expect(
      screen.getByRole('navigation', { name: 'Actions' }).compareDocumentPosition(notice) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // wallet-api's portfolio is off here: the notice alone stands there, never a balance of Lightning beside Bitcoin's.
    expect(screen.queryByTestId('spark-balance')).not.toBeInTheDocument();
    // The Lightning payments are a section of the History view: inside the scope, after the history list.
    const lightning = screen.getByTestId('spark-history');
    expect(
      screen.getByRole('region', { name: 'History' }).compareDocumentPosition(lightning) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    // The scope stays around the pages, so the session survives a change of page.
    await browse('/wallet/receive');
    expect(mockSparkScope).toHaveBeenLastCalledWith({ open: getOpenPasskey(), config });
    const props = mockReceivePanel.mock.calls.at(-1)?.[0] as { families: string[]; spark: React.ReactElement };
    expect(props.families).toEqual(['bitcoin', 'spark']);
    render(props.spark);
    expect(screen.getByTestId('spark-receive')).toHaveAttribute('data-currency', 'CHF');

    // Another session starts without the config of the one before.
    mockGetConfig.mockReturnValue(new Promise(() => undefined));
    let next: OpenPasskey | undefined;
    await act(async () => {
      next = open(ring(), { token: 'other-token' });
    });
    expect(mockSparkScope).toHaveBeenLastCalledWith({ open: next, config: undefined });
  });

  describe('destination check of the send page', () => {
    type SendProps = {
      checkDestination?: (input: string) => Promise<unknown>;
      lightning?: (destination: unknown, back: () => void) => React.ReactElement;
      lightningResume?: boolean;
      lightningOpen?: (show: () => void) => React.ReactElement;
      onDone?: () => void;
    };
    const sendProps = () => mockSendPanel.mock.calls.at(-1)?.[0] as SendProps;
    const mockCheckDestination = jest.fn();

    beforeEach(() => {
      sessionStorage.clear();
      mockSparkCheck = undefined;
      mockOpenSendsAsked = false;
      mockUseWalletApi.mockImplementation(() => ({
        getConfig: mockGetConfig,
        getBitcoinFees: mockGetFees,
        getBitcoinBalanceHistory: (...args: unknown[]) => mockGetBalanceHistory(...args),
        getBtcPriceHistory: (...args: unknown[]) => mockGetPriceHistory(...args),
        checkDestination: (request: unknown) => mockCheckDestination(request),
      }));
    });

    it.each([
      ['reports no features', { networks: NETWORKS_ALL, families: { bitcoin: true, evm: false, spark: false } }],
      [
        'has the feature off',
        { networks: NETWORKS_ALL, families: { bitcoin: true, evm: false, spark: false }, features: {} },
      ],
      [
        'has the feature off explicitly',
        {
          networks: NETWORKS_ALL,
          families: { bitcoin: true, evm: false, spark: false },
          features: { destinationCheck: false },
        },
      ],
    ])('gives the send page no destination check while wallet-api %s', async (_name, config) => {
      mockGetConfig.mockResolvedValue(config);
      open();
      await renderDesk({}, '/wallet/send');

      expect(sendProps().checkDestination).toBeUndefined();
      expect(sendProps().lightning).toBeUndefined();
      expect(sendProps().lightningResume).toBe(false);
      expect(mockCheckDestination).not.toHaveBeenCalled();
    });

    it("asks wallet-api's destination route with the text and the wallet's blockchain while the feature is on", async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true, evm: false, spark: false },
        features: { destinationCheck: true },
      });
      const answer = { kind: 'bitcoinAddress', family: 'bitcoin', normalized: 'bcrt1qnormal' };
      mockCheckDestination.mockResolvedValue(answer);
      open();
      await renderDesk({}, '/wallet/send');

      await expect(sendProps().checkDestination?.('BITCOIN:bcrt1qnormal')).resolves.toBe(answer);
      expect(mockCheckDestination).toHaveBeenCalledWith({
        input: 'BITCOIN:bcrt1qnormal',
        blockchain: 'BitcoinRegtest',
      });
      // Bitcoin only: a Spark answer would be shown as unsupported.
      expect(sendProps().lightning).toBeUndefined();
    });

    it('checks a destination through the Spark wallet while the scope hands its check over, so that wallet pays its own answer', async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true, evm: false, spark: true },
        features: { destinationCheck: true },
      });
      const answer = { kind: 'bolt11', family: 'spark', normalized: 'lnbcrt1invoice' };
      mockSparkCheck = jest.fn(() => Promise.resolve(answer));
      open(ring(), { accountId: 'account-1' });
      await renderDesk({}, '/wallet/send');

      await expect(sendProps().checkDestination?.('lightning:lnbcrt1invoice')).resolves.toBe(answer);
      expect(mockSparkCheck).toHaveBeenCalledWith('lightning:lnbcrt1invoice');
      // One request, made by the Spark wallet: the desk asks wallet-api no second time.
      expect(mockCheckDestination).not.toHaveBeenCalled();
    });

    it('gives the send page the Lightning view only with the spark family of wallet-api', async () => {
      const config = {
        networks: NETWORKS_ALL,
        families: { bitcoin: true, evm: false, spark: true },
        features: { destinationCheck: true },
      };
      mockGetConfig.mockResolvedValue({ ...config, families: { ...config.families, spark: false } });
      open(ring(), { accountId: 'account-1' });
      const off = await renderDesk({}, '/wallet/send');
      expect(sendProps().checkDestination).toBeDefined();
      expect(sendProps().lightning).toBeUndefined();
      off.unmount();

      mockGetConfig.mockResolvedValue(config);
      open(ring(), { accountId: 'account-1' });
      await renderDesk({}, '/wallet/send');
      const destination = { kind: 'bolt11', family: 'spark', normalized: 'lnbcrt1invoice' };
      const back = jest.fn();
      render(sendProps().lightning?.(destination, back) as React.ReactElement);

      expect(mockSparkSend).toHaveBeenLastCalledWith(expect.objectContaining({ destination, currency: 'CHF' }));
      // Nothing of the wallet account goes to the view: no payment is kept for it in the browser.
      expect(mockSparkSend.mock.calls.at(-1)?.[0]).not.toHaveProperty('account');
      fireEvent.click(screen.getByRole('button', { name: 'Lightning back' }));
      expect(back).toHaveBeenCalledTimes(1);
      await click('Lightning done');
      expect(pathname()).toBe('/wallet');
    });

    // OpenCryptoPay: wallet-api's feature openCryptoPay decides alone; the app has no switch of its own.
    describe('OpenCryptoPay', () => {
      const LINK = 'https://api.dfx.swiss/v1/lnurlp/pl_1';
      const destination = { kind: 'lnurlPay', family: 'spark', normalized: LINK, openCryptoPay: true };
      type Ocp = (link: object, back: () => void) => React.ReactElement;
      const view = () => (sendProps() as { openCryptoPay?: Ocp }).openCryptoPay;
      const config = (features: object, spark = true, networks: object = NETWORKS_ALL) => ({
        networks,
        families: { bitcoin: true, evm: false, spark },
        features: { destinationCheck: true, ...features },
      });

      it.each([
        ['absent', {}],
        ['off', { openCryptoPay: false }],
      ])('shows nothing of it while the feature is %s', async (_name, features) => {
        mockGetConfig.mockResolvedValue(config(features));
        open(ring(), { accountId: 'account-1' });
        await renderDesk({}, '/wallet/send');
        expect(sendProps().checkDestination).toBeDefined();
        expect(view()).toBeUndefined();
      });

      it('gives the send page its view while the feature is on, with the Lightning send for its Lightning method', async () => {
        mockGetConfig.mockResolvedValue(config({ openCryptoPay: true }));
        open(ring(), { accountId: 'account-1' });
        await renderDesk({}, '/wallet/send');
        const back = jest.fn();
        const element = view()?.({ input: 'scanned', receiver: LINK, destination }, back) as React.ReactElement<{
          input: string;
          receiver: string;
          onBack: () => void;
          onDone: () => void;
          lightning: (lookup: object, leave: () => void) => React.ReactElement;
        }>;
        expect(element.props).toMatchObject({ input: 'scanned', receiver: LINK, onBack: back });
        const lookup = { id: 'lookup-1', onRenew: jest.fn() };
        render(element.props.lightning(lookup, back));
        expect(mockSparkSend).toHaveBeenLastCalledWith(
          expect.objectContaining({ destination, lookup, networks: { Spark: true, Lightning: true } }),
        );
        fireEvent.click(screen.getByRole('button', { name: 'Lightning back' }));
        expect(back).toHaveBeenCalledTimes(1);
        await click('Lightning done');
        expect(pathname()).toBe('/wallet');
      });

      it.each([
        ['the spark family', false, NETWORKS_ALL],
        ['the network Lightning', true, { ...NETWORKS_ALL, Lightning: false }],
      ])('gives the view no Lightning send without %s, and leads home at its end', async (_name, spark, networks) => {
        mockGetConfig.mockResolvedValue(config({ openCryptoPay: true }, spark, networks));
        open(ring(), { accountId: 'account-1' });
        await renderDesk({}, '/wallet/send');
        const element = view()?.({ input: 'scanned', receiver: LINK, destination }, jest.fn()) as React.ReactElement<{
          onDone: () => void;
          lightning?: unknown;
        }>;
        expect(element.props.lightning).toBeUndefined();
        await act(async () => element.props.onDone());
        expect(pathname()).toBe('/wallet');
      });
    });

    // The value of a leaf swap in the display currency comes from wallet-api's value route, as the Bitcoin send's
    // values do (switch walletFiatValues): the Lightning view gets the same fiat as the send page, or none.
    it('gives the Lightning view the fiat values of the send page, and none while walletFiatValues is off', async () => {
      mockGetConfig.mockResolvedValue({ networks: NETWORKS_ALL, families: { bitcoin: true, evm: false, spark: true } });
      const destination = { kind: 'bolt11', family: 'spark', normalized: 'lnbcrt1invoice' };
      const fiatDefault = FeatureFlags.walletFiatValues;
      try {
        FeatureFlags.walletFiatValues = true;
        open(ring(), { accountId: 'account-1' });
        const on = await renderDesk({}, '/wallet/send');
        render(sendProps().lightning?.(destination, jest.fn()) as React.ReactElement);
        const given = mockSparkSend.mock.calls.at(-1)?.[0] as { fiat?: { currency: string; load: unknown } };
        expect(given.fiat).toBeDefined();
        expect(given.fiat).toBe(sendProps().fiat);
        expect(given.fiat?.currency).toBe('CHF');
        on.unmount();

        FeatureFlags.walletFiatValues = false;
        open(ring(), { accountId: 'account-1' });
        await renderDesk({}, '/wallet/send');
        render(sendProps().lightning?.(destination, jest.fn()) as React.ReactElement);
        expect((mockSparkSend.mock.calls.at(-1)?.[0] as { fiat?: unknown }).fiat).toBeUndefined();
        expect(sendProps().fiat).toBeUndefined();
      } finally {
        FeatureFlags.walletFiatValues = fiatDefault;
      }
    });

    it('opens the send page on the camera, whatever a browser storage holds: no payment is read from it', async () => {
      mockGetConfig.mockResolvedValue({ networks: NETWORKS_ALL, families: { bitcoin: true, evm: false, spark: true } });
      const kept = {
        account: 'account-1',
        request: { destination: 'lnbcrt1invoice' },
        clientRequestId: 'request-1',
        sendId: 'send-1',
        signed: true,
      };
      // What the earlier version of this page kept in the tab: it is no source of truth any more.
      sessionStorage.setItem('dfx.wallet.spark.send.v1', JSON.stringify(kept));
      localStorage.setItem('dfx.wallet.spark.send.v1', JSON.stringify(kept));
      open(ring(), { accountId: 'account-1' });
      await renderDesk({}, '/wallet/send');

      expect(sendProps().lightningResume).toBe(false);
      localStorage.removeItem('dfx.wallet.spark.send.v1');
    });

    it('opens the send page on the unfinished payments after the hint of the wallet home, until the wallet is home again', async () => {
      mockGetConfig.mockResolvedValue({ networks: NETWORKS_ALL, families: { bitcoin: true, evm: false, spark: true } });
      open(ring(), { accountId: 'account-1' });
      await renderDesk();

      await click('Unfinished Lightning payment');
      expect(pathname()).toBe('/wallet/send');
      expect(sendProps().lightningResume).toBe(true);

      // The send page shows the same hint on its camera page; its click opens the view inside the page.
      const show = jest.fn();
      const hint = render(sendProps().lightningOpen?.(show) as React.ReactElement);
      fireEvent.click(within(hint.container).getByTestId('spark-open-hint'));
      expect(show).toHaveBeenCalledTimes(1);
      hint.unmount();

      await act(async () => sendProps().onDone?.());
      await waitFor(() => expect(pathname()).toBe('/wallet'));
      await click('Send');
      expect(pathname()).toBe('/wallet/send');
      expect(sendProps().lightningResume).toBe(false);
    });

    it('never opens the send page on unfinished Lightning payments while Lightning is off', async () => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true, evm: false, spark: false },
      });
      open(ring(), { accountId: 'account-1' });
      await renderDesk();

      await click('Unfinished Lightning payment');
      expect(pathname()).toBe('/wallet/send');
      expect(sendProps().lightningResume).toBe(false);
    });
  });

  it('shows no device-derived Spark address, also while wallet-api has the spark family on', async () => {
    mockGetConfig.mockResolvedValue({ networks: NETWORKS_ALL, families: { bitcoin: true, evm: true, spark: true } });
    const keys = ring();
    const sparkIdentity = jest.fn(() => ({ address: 'spark1identityaddress000000' }));
    keys.sparkIdentity = sparkIdentity;
    open(keys);
    await renderDesk();
    await click('Show wallet');

    expect(screen.getByTitle('bcrt1qreceiveaddress2')).toBeInTheDocument();
    expect(screen.queryByText('Lightning (Spark)')).not.toBeInTheDocument();
    expect(screen.queryByTitle('spark1identityaddress000000')).not.toBeInTheDocument();

    await browse('/wallet/receive?network=bitcoin');
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1qreceiveaddress2');
    await browse('/wallet/receive?network=spark');
    expect(screen.getByTestId('spark-receive')).toBeInTheDocument();
    expect(sparkIdentity).not.toHaveBeenCalled();
  });

  it('loads balance and history from wallet-api with the wallet token and moves the receive index', async () => {
    const session = open();
    await renderDesk();

    expect(mockUseWalletApi).toHaveBeenCalledWith('wallet-token');
    expect(mockGetAccount.mock.calls[0][0]).toBe('BitcoinRegtest');
    expect(mockGetAccount.mock.calls[0][1].receiveAddresses).toHaveLength(50);
    // wallet-api watches max(5, used + 5) of them: two used addresses, seven watched.
    expect(lastWatched).toHaveLength(7);
    expect(getOpenPasskey()?.receiveIndex).toBe(2);
    expect(mockClient.syncAddresses).toHaveBeenCalledWith(session, session.keys);
    expect(screen.getByText('Received Bitcoin')).toBeInTheDocument();
    expect(screen.getByText('+0.00015 BTC')).toBeInTheDocument();

    await click('Show wallet');
    // Without the asset list no amount of the Bitcoin account stands in for it.
    expect(screen.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(screen.queryByText('0.00015 BTC')).not.toBeInTheDocument();
    expect(screen.getAllByText('Bitcoin Regtest')).toHaveLength(1);
    expect(screen.getByTitle('bcrt1qreceiveaddress2')).toBeInTheDocument();
    expect(screen.queryByText('Ethereum & EVM')).not.toBeInTheDocument();
    expect(screen.queryByText('Lightning (Spark)')).not.toBeInTheDocument();
  });

  it("stores wallet-api's receive index when the desk unmounts while the account answer is still pending", async () => {
    const pending: Array<() => void> = [];
    mockGetAccount.mockImplementation(
      (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) => {
        return new Promise((resolve) => {
          pending.push(() => resolve(account(2)(body)));
        });
      },
    );
    open();
    const view = await renderDesk();
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(getOpenPasskey()?.receiveIndex).toBeUndefined();
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      view.unmount();
      await act(async () => {
        pending[0]();
      });
      // wallet-api runs the scan: one answer names index 2.
      expect(getOpenPasskey()).toMatchObject({ receiveIndex: 2 });
      expect(mockGetBalanceHistory).not.toHaveBeenCalled();
      expect(screen.queryByText('0.00015 BTC')).not.toBeInTheDocument();
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it('opens a history entry on its own transaction page', async () => {
    open();
    await renderDesk();
    mockNavigate.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Received Bitcoin/ }));
    expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/t1');
  });

  // The history calls of useWalletApi next to the wallet calls of beforeEach.
  function withBusinessHistory(getHistory: jest.Mock, calls: Record<string, jest.Mock> = {}): void {
    const wallet = mockUseWalletApi.getMockImplementation() as (token?: string) => object;
    mockUseWalletApi.mockImplementation((token?: string) => ({
      ...wallet(token),
      getHistory,
      getHistoryEntry: jest.fn(),
      getHistoryReceipt: jest.fn(),
      getCoinTrackingExport: jest.fn(),
      ...calls,
    }));
  }

  // The CoinTracking exports moved from the home page into the wallet settings: there while the merged history shows.
  describe('CoinTracking export in the settings', () => {
    it('offers both exports in the settings while the merged history shows, and none on the home page', async () => {
      const getCoinTrackingExport = jest.fn().mockRejectedValue(new Error('down'));
      withBusinessHistory(jest.fn().mockResolvedValue({ entries: [], nextCursor: null }), { getCoinTrackingExport });
      open();
      await renderDesk();
      expect(await screen.findByText('No transactions yet.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /CSV/ })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      const settings = screen.getByRole('dialog', { name: 'Settings' });
      expect(within(settings).getByRole('heading', { name: 'Export' })).toBeInTheDocument();
      // Export starts closed (owner order of 2026-12-15).
      expect(within(settings).queryByRole('button', { name: /CSV/ })).not.toBeInTheDocument();
      fireEvent.click(within(settings).getByRole('button', { name: 'Export' }));
      expect(within(settings).getByRole('button', { name: 'Export for CoinTracking (CSV)' })).toBeEnabled();
      await act(async () =>
        fireEvent.click(within(settings).getByRole('button', { name: 'Export without the DFX account (CSV)' })),
      );
      expect(getCoinTrackingExport).toHaveBeenCalledWith({ scope: 'withoutDfxExport' });
      expect(within(settings).getByText('The export could not be downloaded. Try again.')).toBeInTheDocument();
    });

    it('offers no export in the settings while the Bitcoin history shows (wallet-api has the history off)', async () => {
      const refusal = Object.assign(new Error('WalletFeatureDisabled'), {
        statusCode: 403,
        code: 'WalletFeatureDisabled',
      });
      withBusinessHistory(jest.fn().mockRejectedValue(refusal));
      open();
      await renderDesk();
      expect(await screen.findByRole('button', { name: /Received Bitcoin/ })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      const settings = screen.getByRole('dialog', { name: 'Settings' });
      // Export holds the recovery phrase in every case, but no CoinTracking export without the merged history.
      fireEvent.click(within(settings).getByRole('button', { name: 'Export' }));
      expect(within(settings).getByRole('button', { name: 'Export recovery phrase' })).toBeInTheDocument();
      expect(within(settings).queryByRole('button', { name: /CSV/ })).not.toBeInTheDocument();
    });
  });

  describe('history grant at the DFX login', () => {
    const CREDENTIAL = `dfxh_${'C'.repeat(43)}`;

    afterEach(() => {
      mockNoDfxSession = false;
    });

    function withLink(state: string) {
      const getDfxLink = jest.fn().mockResolvedValue({ state });
      const saveDfxLink = jest.fn().mockResolvedValue({ state: 'active' });
      const getHistory = jest.fn().mockResolvedValue({ entries: [], nextCursor: null });
      withBusinessHistory(getHistory, { getDfxLink, saveDfxLink });
      return { getDfxLink, saveDfxLink, getHistory };
    }

    it('grants the history once at the DFX login of buy and hands only the credential to wallet-api', async () => {
      const order: string[] = [];
      // As the default login: the DFX session is the wallet's own afterwards, so the buy page does not sign in again.
      mockConnect.mockImplementationOnce(async () => {
        mockOwnSession = true;
        order.push('login');
      });
      mockGrantHistory.mockImplementationOnce(async () => {
        order.push('grant');
        return { credential: CREDENTIAL, revoke: jest.fn() };
      });
      const { saveDfxLink } = withLink('none');
      open();
      await renderDesk();

      await click('Receive');
      await click('Bank purchase', page('Receive'));
      await waitFor(() => expect(saveDfxLink).toHaveBeenCalledTimes(1));

      expect(order).toEqual(['login', 'grant']);
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(mockGrantHistory).toHaveBeenCalledWith();
      expect(saveDfxLink).toHaveBeenCalledWith({ credential: CREDENTIAL });
      expect(pathname()).toBe('/wallet/buy');
    });

    // CONTRIBUTING.md, "Password wallets are equal to PRF wallets": the grant rides on the DFX login of the open key
    // ring, which a password wallet opens as a PRF wallet does; it needs no password and no PRF.
    it('grants the history at the DFX login of a password wallet as of a PRF wallet', async () => {
      mockGrantHistory.mockResolvedValueOnce({ credential: CREDENTIAL, revoke: jest.fn() });
      const { saveDfxLink, getHistory } = withLink('none');
      const session = open(ring(), {
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      });
      await renderDesk();
      expect(getHistory).toHaveBeenCalled();

      await click('Receive');
      await click('Bank purchase', page('Receive'));
      await waitFor(() => expect(saveDfxLink).toHaveBeenCalledTimes(1));

      expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
      expect(mockGrantHistory).toHaveBeenCalledTimes(1);
      expect(saveDfxLink).toHaveBeenCalledWith({ credential: CREDENTIAL });
      expect(pathname()).toBe('/wallet/buy');
    });

    it('asks for no credential while the link is active, removed or refused', async () => {
      const { saveDfxLink, getDfxLink } = withLink('revoked');
      open();
      await renderDesk();

      await click('Send');
      await click('Bank account', page('Send'));
      // The history never reads the link; the one read is the read of the grant at the login.
      await waitFor(() => expect(getDfxLink).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(pathname()).toBe('/wallet/sell'));

      expect(mockGrantHistory).not.toHaveBeenCalled();
      expect(saveDfxLink).not.toHaveBeenCalled();
      expect(pathname()).toBe('/wallet/sell');
    });

    it('opens buy and says nothing when the grant fails', async () => {
      mockGrantHistory.mockRejectedValueOnce(new Error('DFX did not issue the read-only access to your history.'));
      const { saveDfxLink } = withLink('none');
      open();
      await renderDesk();

      await click('Receive');
      await click('Bank purchase', page('Receive'));
      await waitFor(() => expect(mockGrantHistory).toHaveBeenCalledTimes(1));

      expect(saveDfxLink).not.toHaveBeenCalled();
      expect(pathname()).toBe('/wallet/buy');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('asks for no grant and reads no link for it when the login leaves no DFX session token', async () => {
      mockNoDfxSession = true;
      const { saveDfxLink, getDfxLink } = withLink('none');
      open();
      await renderDesk();

      await click('Receive');
      await click('Bank purchase', page('Receive'));
      await waitFor(() => expect(pathname()).toBe('/wallet/buy'));

      // No link of the grant runs, and the history never reads the link.
      expect(getDfxLink).not.toHaveBeenCalled();
      expect(mockGrantHistory).not.toHaveBeenCalled();
      expect(saveDfxLink).not.toHaveBeenCalled();
    });

    it('asks for no credential when the DFX login fails', async () => {
      mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
      const { getDfxLink } = withLink('none');
      open();
      await renderDesk();

      await click('Receive');
      await click('Bank purchase', page('Receive'));

      expect(getDfxLink).not.toHaveBeenCalled();
      expect(mockGrantHistory).not.toHaveBeenCalled();
      expect(pathname()).toBe('/wallet/receive');
    });
  });

  it('shows the merged business history when it is available and opens an entry by its history id', async () => {
    withBusinessHistory(
      jest.fn().mockResolvedValue({
        entries: [{ id: 'h7', kind: 'buy', state: 'completed', time: '2026-12-01T10:30:00.000Z', legs: [] }],
        nextCursor: null,
      }),
    );
    open();
    await renderDesk();
    mockNavigate.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Bought/ }));
    expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/h7');
    expect(screen.queryByRole('button', { name: /Received Bitcoin/ })).not.toBeInTheDocument();
    // The merged history lists the Lightning payments itself: no section of their own beside it.
    expect(screen.queryByTestId('spark-history')).not.toBeInTheDocument();
  });

  it('shows the Lightning payments as a section of their own while the History view shows no merged history', async () => {
    open();
    await renderDesk();
    expect(screen.getByTestId('spark-history')).toBeInTheDocument();
  });

  it('shows the merged business history of a password wallet and opens an entry as for a PRF wallet', async () => {
    const getHistory = jest.fn().mockResolvedValue({
      entries: [{ id: 'h7', kind: 'buy', state: 'completed', time: '2026-12-01T10:30:00.000Z', legs: [] }],
      nextCursor: null,
    });
    withBusinessHistory(getHistory);
    open(ring(), {
      token: 'password-token',
      password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
    });
    await renderDesk();
    expect(mockUseWalletApi).toHaveBeenCalledWith('password-token');
    expect(getHistory).toHaveBeenCalled();
    mockNavigate.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Bought/ }));
    expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/h7');
    expect(screen.queryByRole('button', { name: /Received Bitcoin/ })).not.toBeInTheDocument();
  });

  it('loads the merged business history again with «Reload data»', async () => {
    const getHistory = jest
      .fn()
      .mockResolvedValueOnce({
        entries: [{ id: 'h7', kind: 'buy', state: 'completed', time: '2026-12-01T10:30:00.000Z', legs: [] }],
        nextCursor: null,
      })
      .mockResolvedValue({
        entries: [{ id: 'h8', kind: 'sell', state: 'completed', time: '2026-12-02T10:30:00.000Z', legs: [] }],
        nextCursor: null,
      });
    withBusinessHistory(getHistory);
    open();
    await renderDesk();
    expect(screen.getByRole('button', { name: /Bought/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reload data' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Sold/ })).toBeInTheDocument());
    expect(getHistory).toHaveBeenCalledTimes(2);
  });

  it('shows the payments wallet-api still sends from its account answer as history rows and opens one', async () => {
    const queued = {
      txid: 'q1',
      prepareId: 'prep-q1',
      status: 'queued',
      amount: 5000,
      fee: 141,
      destination: PAY,
      createdAt: '2026-12-08T00:00:00.000Z',
      broadcastAt: null,
      confirmedAt: null,
      blockHeight: null,
      attempts: 0,
      reason: null,
    };
    mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
      ...(await account(2)(body)),
      unresolvedPayment: queued,
      outgoing: [queued],
    }));
    open();
    await renderDesk();
    // Queued by wallet-api and not yet seen by the chain sync: a pending row of the history, no list of its own.
    const row = await screen.findByRole('button', { name: /Sent Bitcoin.*Being sent/ });
    expect(row).toHaveTextContent('-0.00005 BTC');
    expect(screen.queryByTestId('passkey-outgoing')).not.toBeInTheDocument();
    mockNavigate.mockClear();
    fireEvent.click(row);
    expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/q1', { state: { payment: true } });
  });

  // The page a row opens shows at once what the row knows (passkey-tx-pending.tsx); the values never go through the
  // navigation.
  it('hands the page of a row what the row knows of it: a merged entry, and a Bitcoin payment', async () => {
    const onOpenTransaction = jest.fn();
    open(ring(), { token: 'known-row-token' });
    const plain = await renderDesk({ onOpenTransaction }, '/wallet', true);
    await click('History');
    mockNavigate.mockClear();
    fireEvent.click(screen.getAllByRole('button', { name: /Received Bitcoin/ })[0]);
    expect(onOpenTransaction).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ title: 'Received Bitcoin', tone: 'in', amount: expect.stringMatching(/^\+.* BTC$/) }),
    );
    expect(mockNavigate).toHaveBeenCalledWith(`/wallet/tx/${onOpenTransaction.mock.calls[0][0]}`);
    plain.unmount();

    withBusinessHistory(
      jest.fn().mockResolvedValue({
        entries: [
          {
            id: 'h7',
            kind: 'buy',
            state: 'completed',
            time: '2026-12-01T10:30:00.000Z',
            legs: [{ assetId: 'bitcoin:BTC', amount: '0.1', direction: 'in' }],
            dfxReference: 'DFX-7',
          },
        ],
        nextCursor: null,
      }),
    );
    const merged = await renderDesk({ onOpenTransaction }, '/wallet', true);
    fireEvent.click(await screen.findByRole('button', { name: /Bought/ }));
    expect(onOpenTransaction).toHaveBeenLastCalledWith(
      'h7',
      expect.objectContaining({ title: 'Bought', status: 'Completed', dfxStatus: true, date: expect.any(String) }),
    );
    merged.unmount();

    // Without the glass design the page shows nothing before its own answer.
    await renderDesk({ onOpenTransaction });
    fireEvent.click(await screen.findByRole('button', { name: /Bought/ }));
    expect(onOpenTransaction).toHaveBeenLastCalledWith('h7', undefined);
  });

  // The home page is gone while the transaction page shows (connect-passkey.tsx): each return mounts it anew.
  it('folds the history on arrival and has it open only on the way back from a transaction of the same wallet', async () => {
    const fold = () => screen.getByRole('button', { name: 'History' });
    const openRow = () => fireEvent.click(screen.getAllByRole('button', { name: /Received Bitcoin/ })[0]);
    const arrive = () => renderDesk({}, '/wallet', true);
    mockNavigate.mockImplementation(() => undefined);
    open(ring(), { token: 'fold-token' });
    const arrival = await arrive();
    expect(fold()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: /Received Bitcoin/ })).not.toBeInTheDocument();
    await click('History');
    expect(fold()).toHaveAttribute('aria-expanded', 'true');
    await click('History');
    expect(fold()).toHaveAttribute('aria-expanded', 'false');
    await click('History');
    openRow();
    arrival.unmount();

    const back = await arrive();
    expect(fold()).toHaveAttribute('aria-expanded', 'true');
    back.unmount();
    // Any other arrival, also right after it, starts folded.
    const later = await arrive();
    expect(fold()).toHaveAttribute('aria-expanded', 'false');
    await click('History');
    openRow();
    later.unmount();

    open(ring(), { token: 'another-fold-token' });
    await arrive();
    expect(fold()).toHaveAttribute('aria-expanded', 'false');
  });

  it.each([
    ['names the KYC level of its own DFX session', true],
    ['says nothing of the KYC level without a DFX session of its own', false],
  ])('the settings of the glass design: %s', async (_case, own) => {
    mockOwnSession = own;
    open();
    await renderDesk({ kycLevel: 30 }, '/wallet', true);
    await click('Settings');
    expect(screen.getByTestId('passkey-settings-account')).toHaveTextContent('Your account');
    expect(screen.queryAllByText('KYC level 30')).toHaveLength(own ? 1 : 0);
    expect(screen.queryAllByTestId('passkey-settings-kyc')).toHaveLength(own ? 1 : 0);
  });

  // The passkey gate follows wallet-api's transactionPasskeyConfirmation of the config the desk loads anyway, so a
  // payment from the desk asks wallet-api for no config of its own (passkey-transaction-gate.ts).
  it.each([true, false])('hands the gate the transaction confirmation of its config (%s)', async (on) => {
    forgetTransactionConfirmationState('wallet-token');
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: true, evm: false, spark: false },
      features: { transactionPasskeyConfirmation: on },
    });
    open();
    await renderDesk();
    const load = jest.fn(async () => {
      throw new Error('the gate asked for a config of its own');
    });
    await expect(transactionConfirmationOn('wallet-token', load)).resolves.toBe(on);
    expect(load).not.toHaveBeenCalled();
    forgetTransactionConfirmationState('wallet-token');
  });

  it('shows every state of a payment wallet-api names in the history, and each row opens its transaction page', async () => {
    const base = {
      prepareId: 'prep',
      amount: 5000,
      fee: 141,
      destination: PAY,
      createdAt: '2026-12-08T00:00:00.000Z',
      broadcastAt: null,
      confirmedAt: null,
      blockHeight: null,
      attempts: 1,
      reason: null,
      replacesTxid: null,
      cancellation: null,
    };
    const cancellation = { txid: 'x1', state: 'pending', fee: 392, refund: 4_608, reason: null };
    mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
      ...(await account(2)(body)),
      // The broadcast payment is seen by the chain sync already: its unconfirmed row names wallet-api's status.
      history: [
        { txid: 'b1', confirmed: false, time: null, netAmount: -5141, direction: 'outgoing' },
        { txid: 't1', confirmed: true, time: 1764288000, netAmount: 15000, direction: 'incoming' },
      ],
      outgoing: [
        { ...base, txid: 'q1', status: 'queued' },
        { ...base, txid: 'n1', status: 'broadcast' },
        { ...base, txid: 'b1', status: 'broadcast' },
        { ...base, txid: 'c1', status: 'broadcast', cancellation },
        { ...base, txid: 'r1', status: 'rejected' },
        { ...base, txid: 'f1', status: 'failed', prepareId: null },
        { ...base, txid: 'x1', status: 'broadcast', replacesTxid: 'c1' },
        { ...base, txid: 'd1', status: 'confirmed' },
      ],
    }));
    open();
    await renderDesk();
    await click('Show more');
    const states: [string, string][] = [
      ['q1', 'Being sent'],
      ['n1', 'Sent, waiting for confirmation'],
      ['c1', 'Cancelling…'],
      ['r1', 'Payment sent, outcome open'],
      ['f1', 'Payment sent, outcome open'],
      ['b1', 'Sent, waiting for confirmation'],
    ];
    const rows = await screen.findAllByRole('button', { name: /Sent Bitcoin/ });
    expect(rows).toHaveLength(states.length);
    // Neither the replacement of a cancellation nor a confirmed payment of wallet-api is a row of its own.
    expect(screen.queryByText('Unconfirmed')).not.toBeInTheDocument();
    for (const [index, [txid, state]] of states.entries()) {
      expect(rows[index]).toHaveTextContent(state);
      mockNavigate.mockClear();
      fireEvent.click(rows[index]);
      expect(mockNavigate).toHaveBeenCalledWith(`/wallet/tx/${txid}`, { state: { payment: true } });
    }
    expect(screen.queryByTestId('passkey-outgoing')).not.toBeInTheDocument();
  });

  // Opaque links: the app's walletOpaqueTxIds and wallet-api's opaqueHistoryIds both on. A transaction opens with
  // wallet-api's historyId; a row without one opens no page, so no URL of this browser holds a txid.
  describe('with opaque transaction links', () => {
    const ROW_ID = `h-${'R'.repeat(22)}`;
    const SENDING_ID = `h-${'P'.repeat(22)}`;
    const original = FeatureFlags.walletOpaqueTxIds;
    const sending = (txid: string, historyId?: string) => ({
      txid,
      ...(historyId ? { historyId } : {}),
      prepareId: `prep-${txid}`,
      status: 'broadcast',
      amount: 5000,
      fee: 141,
      destination: PAY,
      createdAt: '2026-12-08T00:00:00.000Z',
      broadcastAt: '2026-12-08T00:01:00.000Z',
      confirmedAt: null,
      blockHeight: null,
      attempts: 1,
      reason: null,
    });

    function withRows(history: unknown[], outgoing: unknown[]): void {
      mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
        ...(await account(2)(body)),
        history,
        outgoing,
      }));
    }

    beforeEach(() => {
      FeatureFlags.walletOpaqueTxIds = true;
      mockGetConfig.mockResolvedValue({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true, evm: false, spark: false },
        features: { opaqueHistoryIds: true },
      });
    });

    afterEach(() => {
      FeatureFlags.walletOpaqueTxIds = original;
    });

    it("opens a history row and a payment being sent by wallet-api's historyId, never by the txid", async () => {
      withRows(
        [{ txid: 't1', historyId: ROW_ID, confirmed: true, time: 1764288000, netAmount: 15000, direction: 'incoming' }],
        [sending('p1', SENDING_ID)],
      );
      open();
      await renderDesk();
      mockNavigate.mockClear();
      fireEvent.click(screen.getByRole('button', { name: /Received Bitcoin/ }));
      expect(mockNavigate).toHaveBeenCalledWith(`/wallet/tx/${ROW_ID}`);
      fireEvent.click(await screen.findByRole('button', { name: /Sent, waiting for confirmation/ }));
      // The payment hands over its Bitcoin page, so the merged history never shows its entry of the same opaque id.
      expect(mockNavigate).toHaveBeenCalledWith(`/wallet/tx/${SENDING_ID}`, { state: { payment: true } });
      expect(mockNavigate.mock.calls.map(([to]) => to).join(' ')).not.toMatch(/t1|p1/);
    });

    it('shows a row and a payment without a historyId without a page link', async () => {
      withRows(
        [{ txid: 't1', confirmed: true, time: 1764288000, netAmount: 15000, direction: 'incoming' }],
        [sending('p1')],
      );
      open();
      await renderDesk();
      expect(screen.getByText('Received Bitcoin')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Received Bitcoin/ })).not.toBeInTheDocument();
      expect(await screen.findByText('Sent, waiting for confirmation')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Sent, waiting for confirmation/ })).not.toBeInTheDocument();
    });

    it('opens by txid as before while either switch is off', async () => {
      withRows(
        [{ txid: 't1', historyId: ROW_ID, confirmed: true, time: 1764288000, netAmount: 15000, direction: 'incoming' }],
        [sending('p1', SENDING_ID)],
      );
      FeatureFlags.walletOpaqueTxIds = false;
      open();
      const first = await renderDesk();
      mockNavigate.mockClear();
      fireEvent.click(screen.getByRole('button', { name: /Received Bitcoin/ }));
      expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/t1');
      first.unmount();

      FeatureFlags.walletOpaqueTxIds = true;
      mockGetConfig.mockResolvedValue({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true, evm: false, spark: false },
      });
      await renderDesk();
      mockNavigate.mockClear();
      fireEvent.click(await screen.findByRole('button', { name: /Sent, waiting for confirmation/ }));
      expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/p1', { state: { payment: true } });
    });

    it('opens a cancellable payment by the historyId from its pending history row', async () => {
      const cancelDefault = FeatureFlags.walletBitcoinCancel;
      (FeatureFlags as { walletBitcoinCancel: boolean }).walletBitcoinCancel = true;
      try {
        // The payment's unconfirmed row of the Bitcoin history carries the same historyId as wallet-api's payment.
        withRows(
          [
            {
              txid: 'p1',
              historyId: SENDING_ID,
              confirmed: false,
              time: null,
              netAmount: -5141,
              direction: 'outgoing',
            },
          ],
          [{ ...sending('p1', SENDING_ID), cancellable: true }],
        );
        open();
        const first = await renderDesk();
        // One row: the history's own row names wallet-api's status, no second row of the payment.
        const rows = await screen.findAllByRole('button', { name: /Sent Bitcoin/ });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toHaveTextContent('Sent, waiting for confirmation');
        // The home page offers no Cancel payment: it is on the payment's transaction page only.
        expect(screen.queryByRole('button', { name: 'Cancel payment' })).not.toBeInTheDocument();
        mockNavigate.mockClear();
        fireEvent.click(rows[0]);
        expect(mockNavigate).toHaveBeenCalledWith(`/wallet/tx/${SENDING_ID}`, { state: { payment: true } });
        expect(mockNavigate.mock.calls.map(([to]) => to).join(' ')).not.toMatch(/p1/);
        first.unmount();

        withRows([], [{ ...sending('p1'), cancellable: true }]);
        await renderDesk();
        expect(await screen.findByText('Sent, waiting for confirmation')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Sent Bitcoin/ })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Cancel payment' })).not.toBeInTheDocument();
      } finally {
        (FeatureFlags as { walletBitcoinCancel: boolean }).walletBitcoinCancel = cancelDefault;
      }
    });
  });

  it("counts a cancelled payment once: only its replacement in the history, wallet-api's balance", async () => {
    const original = {
      txid: 'o1',
      prepareId: 'prep-o1',
      status: 'replaced',
      amount: 2000,
      fee: 141,
      destination: PAY,
      createdAt: '2026-12-08T00:00:00.000Z',
      broadcastAt: '2026-12-08T00:00:01.000Z',
      confirmedAt: null,
      blockHeight: null,
      attempts: 1,
      reason: null,
      replacesTxid: null,
      cancellable: false,
      cancellation: { txid: 'r1', state: 'cancelled', fee: 251, refund: 38_181, reason: null },
    };
    const replacement = {
      ...original,
      txid: 'r1',
      prepareId: 'prep-r1',
      status: 'confirmed',
      amount: 38_181,
      fee: 251,
      confirmedAt: '2026-12-08T00:10:00.000Z',
      blockHeight: 980_199,
      replacesTxid: 'o1',
      cancellation: null,
    };
    // wallet-api's chain view lists only the replacement (paid to this wallet, its fee the only cost); the evicted
    // payment is in no block and no mempool.
    mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
      ...(await account(2)(body)),
      history: [
        { txid: 'r1', confirmed: true, time: 1764300000, netAmount: -251, fee: 251, direction: 'self' },
        { txid: 't1', confirmed: true, time: 1764288000, netAmount: 15000, direction: 'incoming' },
      ],
      outgoing: [original, replacement],
    }));
    open();
    await renderDesk();
    expect(screen.getByText('Sent to yourself')).toBeInTheDocument();
    expect(screen.getByText('-0.00000251 BTC')).toBeInTheDocument();
    expect(screen.queryByText('Sent Bitcoin')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-outgoing')).not.toBeInTheDocument();
    expect(screen.queryByText('Cancelled')).not.toBeInTheDocument();
  });

  it('opens a pending payment of the merged history on its Bitcoin page, and every other entry on its own', async () => {
    const original = FeatureFlags.walletBitcoinCancel;
    (FeatureFlags as { walletBitcoinCancel: boolean }).walletBitcoinCancel = true;
    try {
      const sent = {
        txid: 'c1',
        prepareId: 'prep-c1',
        status: 'broadcast',
        amount: 5000,
        fee: 141,
        destination: PAY,
        createdAt: '2026-12-08T00:00:00.000Z',
        broadcastAt: '2026-12-08T00:00:01.000Z',
        confirmedAt: null,
        blockHeight: null,
        attempts: 1,
        reason: null,
        replacesTxid: null,
        cancellable: true,
        cancellation: null,
      };
      mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
        ...(await account(2)(body)),
        outgoing: [sent],
      }));
      const entry = (id: string, state: string, txId: string) => ({
        id,
        kind: 'send',
        state,
        time: '2026-12-08T00:00:01.000Z',
        legs: [{ assetId: 'bitcoin:BTC', amount: '0.00005', direction: 'out' }],
        chainTxIds: [{ networkId: 'bitcoin', txId }],
      });
      withBusinessHistory(
        jest.fn().mockResolvedValue({
          entries: [entry('c-bitcoin-c1', 'pending', 'c1'), entry('c-bitcoin-old', 'completed', 'old')],
          nextCursor: null,
        }),
      );
      open();
      await renderDesk();
      // The pending entry is the payment: it names wallet-api's status, and no second row of the payment is added.
      const rows = await screen.findAllByRole('button', { name: /^Sent/ });
      expect(rows).toHaveLength(2);
      expect(rows[0]).toHaveTextContent('Sent, waiting for confirmation');
      expect(rows[0]).not.toHaveTextContent('Pending');
      expect(screen.queryByTestId('passkey-outgoing')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Cancel payment' })).not.toBeInTheDocument();
      mockNavigate.mockClear();
      // The pending entry opens the payment's Bitcoin page, the only place of Cancel payment.
      fireEvent.click(rows[0]);
      expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/c1', { state: { payment: true } });
      mockNavigate.mockClear();
      fireEvent.click(rows[1]);
      expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/c-bitcoin-old');
    } finally {
      (FeatureFlags as { walletBitcoinCancel: boolean }).walletBitcoinCancel = original;
    }
  });

  // Only a pending entry (or a row without one) is handed to a payment: an entry DFX already ended opens its own page,
  // also when its chain transaction is a payment wallet-api still sends.
  it.each(['completed', 'failed', 'returned'] as const)(
    'opens a %s entry on its own page although it names a payment wallet-api still sends',
    async (state) => {
      const original = FeatureFlags.walletBitcoinCancel;
      (FeatureFlags as { walletBitcoinCancel: boolean }).walletBitcoinCancel = true;
      try {
        const sent = {
          txid: 'c1',
          prepareId: 'prep-c1',
          status: 'broadcast',
          amount: 5000,
          fee: 141,
          destination: PAY,
          createdAt: '2026-12-08T00:00:00.000Z',
          broadcastAt: '2026-12-08T00:00:01.000Z',
          confirmedAt: null,
          blockHeight: null,
          attempts: 1,
          reason: null,
          replacesTxid: null,
          cancellable: true,
          cancellation: null,
        };
        mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
          ...(await account(2)(body)),
          outgoing: [sent],
        }));
        withBusinessHistory(
          jest.fn().mockResolvedValue({
            entries: [
              {
                id: 'c-bitcoin-c1',
                kind: 'send',
                state,
                time: '2026-12-08T00:00:01.000Z',
                legs: [{ assetId: 'bitcoin:BTC', amount: '0.00005', direction: 'out' }],
                chainTxIds: [{ networkId: 'bitcoin', txId: 'c1' }],
              },
            ],
            nextCursor: null,
          }),
        );
        open();
        await renderDesk();
        const rows = await screen.findAllByRole('button', { name: /^Sent/ });
        const ended = rows.find((row) => !/waiting for confirmation/.test(row.textContent ?? ''));
        expect(ended).toBeDefined();
        mockNavigate.mockClear();
        fireEvent.click(ended as HTMLElement);
        expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/c-bitcoin-c1');
        expect(mockNavigate).not.toHaveBeenCalledWith('/wallet/tx/c1', expect.anything());
      } finally {
        (FeatureFlags as { walletBitcoinCancel: boolean }).walletBitcoinCancel = original;
      }
    },
  );

  it.each([
    ['on', { bitcoinSpeedUp: true }, true],
    ['off', { bitcoinSpeedUp: false }, false],
    ['absent', { liveUpdates: true }, false],
    ['without features', undefined, false],
  ] as const)(
    "opens a pending incoming entry of the merged history on its Bitcoin page only with wallet-api's bitcoinSpeedUp (%s)",
    async (_name, features, on) => {
      // wallet-api's config decides; the app has no switch of its own.
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true, evm: false, spark: false },
        ...(features ? { features } : {}),
      });
      try {
        mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
          ...(await account(2)(body)),
          history: [
            { txid: 'in1', confirmed: false, netAmount: 20000, direction: 'incoming' },
            { txid: 't1', confirmed: true, time: 1764288000, netAmount: 15000, direction: 'incoming' },
          ],
          outgoing: [],
        }));
        const entry = (id: string, state: string, txId: string) => ({
          id,
          kind: 'receive',
          state,
          time: '2026-12-08T00:00:01.000Z',
          legs: [{ assetId: 'bitcoin:BTC', amount: '0.0002', direction: 'in' }],
          chainTxIds: [{ networkId: 'bitcoin', txId }],
        });
        withBusinessHistory(
          jest.fn().mockResolvedValue({
            // The pending entry of `in1`, a pending entry the Bitcoin history does not know, and a completed one.
            entries: [
              entry('c-bitcoin-in1', 'pending', 'in1'),
              entry('c-bitcoin-x', 'pending', 'x'),
              entry('c-bitcoin-t1', 'completed', 't1'),
            ],
            nextCursor: null,
          }),
        );
        open();
        await renderDesk();
        await waitFor(() => expect(screen.getAllByText('Pending')).toHaveLength(2));
        const [pending, unknown] = screen.getAllByText('Pending').map((text) => text.closest('button') as HTMLElement);
        mockNavigate.mockClear();
        fireEvent.click(pending);
        // With the switch on the Bitcoin page of the incoming transaction is the one place of Speed up.
        if (on) expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/in1', { state: { payment: true } });
        else expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/c-bitcoin-in1');
        mockNavigate.mockClear();
        fireEvent.click(unknown);
        expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/c-bitcoin-x');
      } finally {
        // The desk is still mounted: its re-render is an act.
        act(() => followWalletConfig(undefined));
      }
    },
  );

  // With opaque transaction links (the app's walletOpaqueTxIds and wallet-api's opaqueHistoryIds both on) the hand-off of
  // a pending incoming entry opens the Bitcoin page by wallet-api's historyId, never by the txid.
  it('hands a pending incoming entry of the merged history to its Bitcoin page by its historyId with opaque links', async () => {
    const original = FeatureFlags.walletOpaqueTxIds;
    const ROW_ID = `h-${'I'.repeat(22)}`;
    FeatureFlags.walletOpaqueTxIds = true;
    mockGetConfig.mockResolvedValue({
      networks: NETWORKS_ALL,
      families: { bitcoin: true, evm: false, spark: false },
      features: { bitcoinSpeedUp: true, opaqueHistoryIds: true },
    });
    try {
      mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
        ...(await account(2)(body)),
        history: [{ txid: 'in1', historyId: ROW_ID, confirmed: false, netAmount: 20000, direction: 'incoming' }],
        outgoing: [],
      }));
      withBusinessHistory(
        jest.fn().mockResolvedValue({
          entries: [
            {
              id: 'c-bitcoin-in1',
              kind: 'receive',
              state: 'pending',
              time: '2026-12-08T00:00:01.000Z',
              legs: [{ assetId: 'bitcoin:BTC', amount: '0.0002', direction: 'in' }],
              chainTxIds: [{ networkId: 'bitcoin', txId: 'in1' }],
            },
          ],
          nextCursor: null,
        }),
      );
      open();
      await renderDesk();
      await waitFor(() => expect(screen.getAllByText('Pending')).toHaveLength(1));
      mockNavigate.mockClear();
      fireEvent.click(screen.getByText('Pending').closest('button') as HTMLElement);
      expect(mockNavigate).toHaveBeenCalledWith(`/wallet/tx/${ROW_ID}`, { state: { payment: true } });
      expect(mockNavigate.mock.calls.map(([to]) => to).join(' ')).not.toMatch(/in1/);
    } finally {
      FeatureFlags.walletOpaqueTxIds = original;
      act(() => followWalletConfig(undefined));
    }
  });

  // Only a pending entry is handed over: one DFX already completed, failed or returned opens its own page, also while
  // its Bitcoin transaction is still unconfirmed and wallet-api's bitcoinSpeedUp is on (that page has no Speed up).
  it.each(['completed', 'failed', 'returned'] as const)(
    'opens a %s entry of the merged history on its own page although its Bitcoin transaction is unconfirmed',
    async (state) => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true, evm: false, spark: false },
        features: { bitcoinSpeedUp: true },
      });
      try {
        mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
          ...(await account(2)(body)),
          history: [{ txid: 'in1', confirmed: false, netAmount: 20000, direction: 'incoming' }],
          outgoing: [],
        }));
        withBusinessHistory(
          jest.fn().mockResolvedValue({
            entries: [
              {
                id: 'c-bitcoin-in1',
                kind: 'receive',
                state,
                time: '2026-12-08T00:00:01.000Z',
                legs: [{ assetId: 'bitcoin:BTC', amount: '0.0002', direction: 'in' }],
                chainTxIds: [{ networkId: 'bitcoin', txId: 'in1' }],
              },
            ],
            nextCursor: null,
          }),
        );
        open();
        await renderDesk();
        const row = await waitFor(() => {
          const found = screen.getAllByRole('button').find((button) => /0[.,]0002/.test(button.textContent ?? ''));
          expect(found).toBeDefined();
          return found as HTMLElement;
        });
        mockNavigate.mockClear();
        fireEvent.click(row);
        expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/c-bitcoin-in1');
        expect(mockNavigate).not.toHaveBeenCalledWith('/wallet/tx/in1', expect.anything());
      } finally {
        act(() => followWalletConfig(undefined));
      }
    },
  );

  it.each([
    ['an entry without chain transactions', 'answered'],
    ['an entry before the account answer is in', 'pending'],
  ] as const)(
    "opens %s on the merged history's own page, also with wallet-api's bitcoinSpeedUp",
    async (_name, accountAnswer) => {
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true, evm: false, spark: false },
        features: { bitcoinSpeedUp: true },
      });
      try {
        if (accountAnswer === 'pending') mockGetAccount.mockReturnValue(new Promise(() => undefined));
        const entry = {
          id: 'c-bitcoin-in1',
          kind: 'receive',
          state: 'pending',
          time: '2026-12-08T00:00:01.000Z',
          legs: [{ assetId: 'bitcoin:BTC', amount: '0.0002', direction: 'in' }],
          ...(accountAnswer === 'pending' ? { chainTxIds: [{ networkId: 'bitcoin', txId: 'in1' }] } : {}),
        };
        withBusinessHistory(jest.fn().mockResolvedValue({ entries: [entry], nextCursor: null }));
        open();
        await renderDesk();
        await waitFor(() => expect(screen.getAllByText('Pending')).toHaveLength(1));
        mockNavigate.mockClear();
        fireEvent.click(screen.getByText('Pending').closest('button') as HTMLElement);
        expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/c-bitcoin-in1');
      } finally {
        act(() => followWalletConfig(undefined));
      }
    },
  );

  it("switches wallet-api's bitcoinSpeedUp off when the wallet screen cannot read wallet-api's config", async () => {
    // An earlier read (for example of the transaction page) switched the speed-up on.
    followWalletConfig({
      networks: NETWORKS_ALL,
      families: { bitcoin: true, evm: false, spark: false },
      features: { bitcoinSpeedUp: true },
    } as Parameters<typeof followWalletConfig>[0]);
    expect(speedUpEnabled()).toBe(true);
    // Every read of this screen fails: a failed read counts as off, as without the feature.
    mockGetConfig.mockRejectedValue(new Error('config offline'));
    try {
      open();
      await renderDesk();
      await waitFor(() => expect(mockGetConfig).toHaveBeenCalled());
      await waitFor(() => expect(speedUpEnabled()).toBe(false));
    } finally {
      act(() => followWalletConfig(undefined));
    }
  });

  // A config read, failed or answering for a load that is no longer the newest, never changes how the shown rows are
  // read: they say what they are by their own fields. The read only switches what is offered.
  it('keeps a sped-up payment one «Speeding up…» row after a failed refresh of the config', async () => {
    mockGetConfig.mockResolvedValue({
      networks: NETWORKS_ALL,
      families: { bitcoin: true, evm: false, spark: false },
      features: { bitcoinSpeedUp: true },
    });
    const original = {
      txid: 'b1',
      prepareId: 'prep-b1',
      status: 'broadcast',
      amount: 5000,
      fee: 141,
      destination: PAY,
      createdAt: '2026-12-08T00:00:00.000Z',
      broadcastAt: '2026-12-08T00:00:01.000Z',
      confirmedAt: null,
      blockHeight: null,
      attempts: 1,
      reason: null,
      replacesTxid: null,
      cancellable: false,
      cancellation: null,
      speedUp: { possible: true },
      replacementKind: null,
      currentTxid: 's1',
      parentTxid: null,
    };
    const faster = { ...original, txid: 's1', fee: 1410, replacesTxid: 'b1', replacementKind: 'speedUp' };
    mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
      ...(await account(2)(body)),
      outgoing: [original, faster],
    }));
    try {
      open();
      await renderDesk();
      expect(await screen.findAllByText('Speeding up…')).toHaveLength(1);
      mockGetConfig.mockRejectedValueOnce(new Error('offline'));
      await act(async () => publishLiveVersion());
      await waitFor(() => expect(speedUpEnabled()).toBe(false));
      expect(screen.getAllByText('Speeding up…')).toHaveLength(1);
      expect(screen.queryByText('Sent, waiting for confirmation')).not.toBeInTheDocument();
    } finally {
      act(() => followWalletConfig(undefined));
    }
  });

  it('lets a failed config read of a load that a newer one replaced leave the switch as the newer one read it', async () => {
    mockGetConfig.mockResolvedValue({
      networks: NETWORKS_ALL,
      families: { bitcoin: true, evm: false, spark: false },
      features: { bitcoinSpeedUp: true },
    });
    try {
      open();
      await renderDesk();
      await waitFor(() => expect(speedUpEnabled()).toBe(true));
      // A live load whose config read is still on its way, then a newer live load that reads the switch on.
      let reject: (error: unknown) => void = () => undefined;
      mockGetConfig.mockReturnValueOnce(new Promise((_resolve, rej) => (reject = rej)));
      const reads = mockGetConfig.mock.calls.length;
      await act(async () => publishLiveVersion());
      await act(async () => publishLiveVersion());
      await waitFor(() => expect(mockGetConfig.mock.calls.length).toBe(reads + 2));
      await waitFor(() => expect(speedUpEnabled()).toBe(true));
      // The older read fails last: the newer load's answer stands.
      await act(async () => reject(new Error('late failure')));
      expect(speedUpEnabled()).toBe(true);
    } finally {
      act(() => followWalletConfig(undefined));
    }
  });

  it.each(['resolve', 'reject'] as const)(
    'lets a config read of a session that is gone set nothing (%s)',
    async (end) => {
      followWalletConfig({
        networks: NETWORKS_ALL,
        families: { bitcoin: true, evm: false, spark: false },
        features: { bitcoinSpeedUp: true },
      } as Parameters<typeof followWalletConfig>[0]);
      let resolve: (value: unknown) => void = () => undefined;
      let reject: (error: unknown) => void = () => undefined;
      mockGetConfig.mockReturnValueOnce(
        new Promise((res, rej) => {
          resolve = res;
          reject = rej;
        }),
      );
      try {
        open();
        await renderDesk();
        await waitFor(() => expect(mockGetConfig).toHaveBeenCalled());
        // The wallet is locked while the read is on its way: its answer belongs to no shown wallet.
        await act(async () => setOpenPasskey(undefined));
        await act(async () => {
          if (end === 'resolve')
            resolve({ networks: NETWORKS_ALL, families: { bitcoin: true }, features: { bitcoinSpeedUp: false } });
          else reject(new Error('late failure'));
        });
        expect(speedUpEnabled()).toBe(true);
      } finally {
        act(() => followWalletConfig(undefined));
      }
    },
  );

  it('opens a payment wallet-api calls cancellable on its transaction page, with no Cancel payment at home', async () => {
    const original = FeatureFlags.walletBitcoinCancel;
    (FeatureFlags as { walletBitcoinCancel: boolean }).walletBitcoinCancel = true;
    try {
      const sent = {
        txid: 'c1',
        prepareId: 'prep-c1',
        status: 'broadcast',
        amount: 5000,
        fee: 141,
        destination: PAY,
        createdAt: '2026-12-08T00:00:00.000Z',
        broadcastAt: '2026-12-08T00:00:01.000Z',
        confirmedAt: null,
        blockHeight: null,
        attempts: 1,
        reason: null,
        replacesTxid: null,
        cancellable: true,
        cancellation: null,
      };
      mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
        ...(await account(2)(body)),
        outgoing: [sent],
      }));
      open();
      await renderDesk();
      const row = await screen.findByRole('button', { name: /Sent, waiting for confirmation/ });
      expect(screen.queryByRole('button', { name: 'Cancel payment' })).not.toBeInTheDocument();
      mockNavigate.mockClear();
      fireEvent.click(row);
      expect(mockNavigate).toHaveBeenCalledWith('/wallet/tx/c1', { state: { payment: true } });
    } finally {
      (FeatureFlags as { walletBitcoinCancel: boolean }).walletBitcoinCancel = original;
    }
  });

  it('asks wallet-api again while it is still syncing, a bounded number of times, and stops on unmount', async () => {
    jest.useFakeTimers();
    try {
      mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
        ...(await account(2)(body)),
        complete: false,
      }));
      open();
      // An unmount drops the pending question.
      const first = await renderDesk();
      await waitFor(() => expect(mockGetAccount).toHaveBeenCalledTimes(1));
      first.unmount();
      await act(async () => {
        jest.advanceTimersByTime(ACCOUNT_RETRY_MS * 3);
      });
      expect(mockGetAccount).toHaveBeenCalledTimes(1);

      mockGetAccount.mockClear();
      await renderDesk();
      await waitFor(() => expect(mockGetAccount).toHaveBeenCalledTimes(1));
      for (let attempt = 1; attempt <= ACCOUNT_RETRIES + 2; attempt += 1) {
        await act(async () => {
          jest.advanceTimersByTime(ACCOUNT_RETRY_MS);
        });
      }
      // The first answer and twelve more questions, then the desk keeps the last known state.
      expect(mockGetAccount).toHaveBeenCalledTimes(ACCOUNT_RETRIES + 1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the last receive index when wallet-api names none, and asks nothing more for an ended session', async () => {
    jest.useFakeTimers();
    try {
      mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => {
        const answer: Record<string, unknown> = { ...(await account(2)(body)), complete: false };
        delete answer.receiveIndex;
        delete answer.receiveAddress;
        delete answer.receiveAddressReused;
        return answer;
      });
      open(ring(), { receiveIndex: 4 });
      await renderDesk();
      await waitFor(() => expect(mockGetAccount).toHaveBeenCalledTimes(1));
      expect(getOpenPasskey()?.receiveIndex).toBe(4);

      // The next question fails: the answer on screen stays, nothing is reported.
      mockGetAccount.mockRejectedValueOnce(new Error('offline'));
      await act(async () => {
        jest.advanceTimersByTime(ACCOUNT_RETRY_MS);
      });
      expect(mockGetAccount).toHaveBeenCalledTimes(2);

      // A session that ended before the next question asks nothing more.
      mockGetAccount.mockClear();
      mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
        ...(await account(2)(body)),
        complete: false,
      }));
      await act(async () => {
        setOpenPasskey({ ...(getOpenPasskey() as OpenPasskey), token: 'reloaded' });
      });
      await waitFor(() => expect(mockGetAccount).toHaveBeenCalledTimes(1));
      act(() => setOpenPasskey(undefined));
      await act(async () => {
        jest.advanceTimersByTime(ACCOUNT_RETRY_MS * 2);
      });
      expect(mockGetAccount).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the keyless handbook history static', async () => {
    open();
    await renderDesk({
      history: {
        items: [
          { type: 'buy', title: 'Bought Bitcoin', date: 'today', amount: '1 BTC', direction: 'in', fiatValue: '' },
        ],
        hasMore: false,
      },
    });
    expect(screen.getByText('Bought Bitcoin')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bought Bitcoin/ })).not.toBeInTheDocument();
  });

  it("shows wallet-api's last receive index and hints at reuse once every address it scans is used", async () => {
    mockGetAccount.mockImplementation(
      async (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) => ({
        ...(await account(MAX_ADDRESSES)(body)),
        historyComplete: false,
      }),
    );
    open();
    await renderDesk();
    await waitFor(() =>
      expect(getOpenPasskey()).toMatchObject({ receiveIndex: MAX_ADDRESSES - 1, receiveAddressReused: true }),
    );
    expect(lastWatched).toHaveLength(MAX_ADDRESSES);

    await click('Show wallet');
    expect(screen.getByTitle(`bcrt1qreceiveaddress${MAX_ADDRESSES - 1}`)).toBeInTheDocument();
    expect(screen.getByTestId('passkey-address-reuse')).toHaveTextContent(ADDRESS_REUSE_HINT);

    await click('Receive');
    expect(pathname()).toBe('/wallet/receive');
    const props = mockReceivePanel.mock.calls.at(-1)?.[0] as { readReceive: (family: string) => string };
    expect(props.readReceive('bitcoin')).toBe(`bcrt1qreceiveaddress${MAX_ADDRESSES - 1}`);
    expect(screen.getByTestId('passkey-receive-reuse')).toHaveTextContent(ADDRESS_REUSE_HINT);
  });

  it('shows no reuse hint without Bitcoin and passes a capped history on as truncated', async () => {
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: false, evm: true, spark: false },
    });
    open(ring(), { receiveAddressReused: true });
    const first = await renderDesk();
    await click('Show wallet');
    expect(screen.queryByTestId('passkey-address-reuse')).not.toBeInTheDocument();
    first.unmount();

    // Six capped rows, so the list can expand to its end sentence.
    const rows = Array.from({ length: 6 }, (_, index) => ({
      txid: `t${index}`,
      confirmed: true,
      time: 1764288000,
      netAmount: 1000,
      direction: 'incoming',
    }));
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: true },
    });
    mockGetAccount.mockImplementation(
      async (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) => ({
        ...(await account(2)(body)),
        history: rows,
        historyComplete: false,
      }),
    );
    open();
    const second = await renderDesk();
    expect(getOpenPasskey()?.receiveAddressReused).toBeUndefined();
    await click('Show more');
    expect(screen.getByText(HISTORY_TRUNCATED)).toBeInTheDocument();
    second.unmount();

    // An answer without historyComplete is not called truncated.
    mockGetAccount.mockImplementation(
      async (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) => {
        const answer: { historyComplete?: boolean } = await account(2)(body);
        delete answer.historyComplete;
        return { ...answer, history: rows };
      },
    );
    open();
    await renderDesk();
    await click('Show more');
    expect(screen.getByText('That is all your transactions.')).toBeInTheDocument();
  });

  it('registers the addresses of one key ring once', async () => {
    const keys = ring();
    open(keys);
    const first = await renderDesk();
    first.unmount();
    open(keys, { token: 'refreshed' });
    await renderDesk();
    expect(mockClient.syncAddresses).toHaveBeenCalledTimes(1);
  });

  it('shows every family the config enables and a failed derivation', async () => {
    mockGetConfig.mockResolvedValue({ networks: NETWORKS_ALL, families: { bitcoin: true, evm: true, spark: true } });
    open();
    await renderDesk({ receiveError: 'evm' });
    await click('Show wallet');
    expect(screen.getByTitle('bcrt1qreceiveaddress2')).toBeInTheDocument();
    expect(screen.getByText('Ethereum & EVM').parentElement).toHaveTextContent(
      'Something went wrong. Your bitcoin is safe. Please try again.',
    );
  });

  it('warns of the simulated networks at the EVM address of the home page, and not in Production', async () => {
    const configuredApi = process.env.REACT_APP_API_URL;
    mockGetConfig.mockResolvedValue({ networks: NETWORKS_ALL, families: { bitcoin: true, evm: true, spark: false } });
    try {
      delete process.env.REACT_APP_API_URL;
      open();
      const local = await renderDesk();
      await click('Show wallet');
      expect(screen.getByTitle(EVM_ADDRESS)).toBeInTheDocument();
      expect(screen.getByTestId('passkey-evm-warning')).toHaveTextContent('simulated networks: Ethereum.');
      local.unmount();

      process.env.REACT_APP_API_URL = 'https://api.dfx.swiss';
      open();
      await renderDesk();
      await click('Show wallet');
      expect(screen.getByTitle(EVM_ADDRESS)).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-evm-warning')).toBeNull();
    } finally {
      if (configuredApi === undefined) delete process.env.REACT_APP_API_URL;
      else process.env.REACT_APP_API_URL = configuredApi;
    }
  });

  it('does not load an account when Bitcoin is off or the ring is locked', async () => {
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: false, evm: true, spark: false },
    });
    open();
    const first = await renderDesk();
    expect(mockGetAccount).not.toHaveBeenCalled();
    await click('Send');
    expect(pathname()).toBe('/wallet/send');
    expect(screen.getByText('Sending is not available for this wallet yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bank account' })).not.toBeInTheDocument();
    first.unmount();
    // Send and its choice are routes now, so the first desk navigated; only the locked desk must not.
    mockNavigate.mockClear();

    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: true },
    });
    open(undefined, { keys: undefined });
    await renderDesk();
    expect(mockGetAccount).not.toHaveBeenCalled();
    expect(mockClient.syncAddresses).toHaveBeenCalledTimes(1);
    await click('Send');
    await click('Receive');
    expect(pathname()).toBe('/wallet');
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('send-panel')).not.toBeInTheDocument();
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it('reports load and address registration failures as a toast', async () => {
    mockGetConfig.mockRejectedValueOnce({ statusCode: 0, message: 'Network error: config offline' });
    mockClient.syncAddresses.mockRejectedValueOnce({ statusCode: 0, message: 'Network error: sync offline' });
    open();
    await renderDesk();
    expect(screen.getByRole('status')).toHaveTextContent('The wallet service cannot be reached right now.');
    expect(screen.queryByText(/offline/)).not.toBeInTheDocument();
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(mockGetBalanceHistory).not.toHaveBeenCalled();
    // Without a wallet there is no balance history: Show wallet says so instead of loading forever.
    await click('Show wallet');
    expect(screen.getByTestId('passkey-chart-error')).toHaveTextContent('Chart not available');
  });

  it('drops a wallet failure that arrives after the session changed', async () => {
    let fail: (reason: unknown) => void = () => undefined;
    mockGetConfig.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)));
    open();
    await renderDesk();
    await act(async () => {
      open(ring(), { token: 'newer' });
    });
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await click('Show wallet');
    await act(async () => fail(new Error('late offline')));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-chart-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-chart')).toBeInTheDocument();
    expect(totalButton()).toHaveTextContent('12.00 CHF');
  });

  it('drops a wallet failure that arrives after the wallet was closed', async () => {
    let fail: (reason: unknown) => void = () => undefined;
    mockGetConfig.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)));
    open();
    await renderDesk();
    // Closed with no newer session: the failing load is still the newest one, but its session is gone.
    await act(async () => setOpenPasskey(undefined));
    await act(async () => fail(new Error('late offline')));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-chart-error')).not.toBeInTheDocument();
  });

  it('drops wallet data that arrives after the session changed', async () => {
    let finish: (value: unknown) => void = () => undefined;
    mockGetConfig.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    open();
    await renderDesk();
    await act(async () => {
      open(ring(), { token: 'newer' });
    });
    mockGetConfig.mockClear();
    await act(async () =>
      finish({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true },
      }),
    );
    expect(getOpenPasskey()?.token).toBe('newer');
  });

  it('prefers handbook fixtures over wallet-api data', async () => {
    open();
    await renderDesk({
      balance: { chf: 1234.5, eur: 1000 },
      assets: [{ name: 'Ether', amount: '1 ETH', chf: 3000, eur: 2900, network: 'Ethereum' }],
      history: { items: [], hasMore: false },
    });
    expect(screen.getByText('No transactions yet.')).toBeInTheDocument();
    const total = screen.getByRole('button', { name: /^Total balance/ });
    expect(total).toHaveTextContent('1,234.50 CHF');
    await click('Show wallet');
    expect(screen.getByText('1 ETH')).toBeInTheDocument();
    expect(screen.getByText('Ether').nextElementSibling).toHaveTextContent('Ethereum');
    expect(screen.getByText('CHF 3,000.00')).toBeInTheDocument();
    await click('Settings');
    await click('EUR');
    expect(screen.getByText('EUR 2,900.00')).toBeInTheDocument();
    expect(total).toHaveTextContent('1,000.00 €');
    expect(localStorage.getItem('dfx.wallet.currency')).toBe('EUR');
    // The fixture carries no USD value.
    await click('USD');
    expect(total).toHaveTextContent('Not available yet');
  });

  it('keeps the currency in memory when storage throws', async () => {
    const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      open();
      await renderDesk();
      await click('Settings');
      await click('EUR');
      expect(screen.getByRole('button', { name: 'EUR' })).toHaveAttribute('aria-pressed', 'true');
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });

  it('opens Receive on the QR page and Send on the camera page', async () => {
    open();
    await renderDesk();
    const nav = screen.getByRole('navigation', { name: 'Actions' });
    expect(
      within(nav)
        .getAllByRole('button')
        .map((action) => action.textContent),
    ).toEqual(['Receive', 'Send']);

    await click('Receive');
    expect(pathname()).toBe('/wallet/receive');
    expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/receive', { state: { walletParent: '/wallet' } });
    const receive = page('Receive');
    expect(screen.getByRole('heading', { level: 1, name: 'Receive' })).toHaveFocus();
    expect(screen.queryByRole('navigation', { name: 'Actions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('receive-panel')).toBeInTheDocument();
    expect(within(receive).getByRole('button', { name: 'Bank purchase' })).toBeEnabled();
    expect(within(receive).queryByRole('button', { name: /Receive Bitcoin to my address/ })).not.toBeInTheDocument();
    expect(within(receive).getAllByRole('button')).toHaveLength(2);
    // Opened from /wallet, so Back walks history back to it and the Receive action has the focus again.
    await click('Back', receive);
    expect(mockNavigate).toHaveBeenLastCalledWith(-1);
    expect(pathname()).toBe('/wallet');
    expect(screen.getByRole('button', { name: 'Receive' })).toHaveFocus();

    await click('Send');
    expect(pathname()).toBe('/wallet/send');
    const send = page('Send');
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    expect(within(send).getByRole('button', { name: 'Bank account' })).toBeEnabled();
    expect(within(send).queryByRole('button', { name: /Send Bitcoin to an address/ })).not.toBeInTheDocument();
    expect(within(send).getAllByRole('button')).toHaveLength(2);
    // Browser back and forward move between the wallet home and the camera, not through an address page.
    await browse(-1);
    expect(pathname()).toBe('/wallet');
    expect(screen.getByRole('button', { name: 'Send' })).toHaveFocus();
    await browse(1);
    expect(page('Send')).toBeInTheDocument();
    expect(pathname()).toBe('/wallet/send');
    expect(mockConnect).not.toHaveBeenCalled();
  });

  describe('switch walletFiatValues', () => {
    const original = FeatureFlags.walletFiatValues;
    const getBtcValue = jest.fn();
    const fiat = { chf: { amount: '0.08', fee: '0.11' }, eur: { amount: '0.09', fee: '0.12' }, stale: false };
    type FiatPanelProps = SendPanelProps & {
      fiat?: {
        currency: string;
        blockchain?: string;
        load: (sats: string, currency: string, blockchain?: string) => Promise<{ value: string }>;
      };
    };

    // One payment whose prepare answer carries `fiat`; resolves with the review the panel was asked to confirm.
    async function reviewOfPayment(answered: Record<string, unknown> = fiat): Promise<Record<string, unknown>> {
      mockPasskeySend.mockImplementationOnce(async (input: unknown, check: ReviewCheck) => {
        const prepared = preparedFor(input);
        await check({ ...prepared, prepare: { ...prepared.prepare, fiat: answered } }, CHANGE);
        return { txid: 'declined' };
      });
      const { send } = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
      let shown: Record<string, unknown> = {};
      await act(async () => {
        await send({ destination: PAY, amount: '100', feeRate: 'normal' }, async (review) => {
          shown = review as Record<string, unknown>;
          return false;
        });
      });
      return shown;
    }

    beforeEach(() => {
      getBtcValue.mockReset().mockResolvedValue({ value: '12.34' });
      const base = mockUseWalletApi.getMockImplementation() as (token?: string) => Record<string, unknown>;
      mockUseWalletApi.mockImplementation((token?: string) => ({ ...base(token), getBtcValue }));
    });

    afterEach(() => {
      FeatureFlags.walletFiatValues = original;
    });

    it('on: gives the send page the display currency and the value route, and the review the values of prepare', async () => {
      FeatureFlags.walletFiatValues = true;
      localStorage.setItem('dfx.wallet.currency', 'EUR');
      open();
      await renderDesk({}, '/wallet/send');
      const props = mockSendPanel.mock.calls.at(-1)?.[0] as FiatPanelProps;
      expect(props.fiat?.currency).toBe('EUR');
      // The blockchain the page names to wallet-api for its other calls (a regtest wallet here).
      expect(props.fiat?.blockchain).toBe('BitcoinRegtest');
      await expect(props.fiat?.load('150000', 'eur', 'BitcoinRegtest')).resolves.toEqual({ value: '12.34' });
      expect(getBtcValue).toHaveBeenCalledWith('150000', 'eur', 'BitcoinRegtest');
      expect(await reviewOfPayment()).toMatchObject({ amount: '100', fee: '141', fiat });
    });

    it('on: a password wallet gets the display currency, the value route and the values of prepare as a PRF wallet', async () => {
      FeatureFlags.walletFiatValues = true;
      localStorage.setItem('dfx.wallet.currency', 'CHF');
      open(ring(), {
        token: 'password-token',
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      });
      await renderDesk({}, '/wallet/send');
      expect(mockUseWalletApi).toHaveBeenCalledWith('password-token');
      const props = mockSendPanel.mock.calls.at(-1)?.[0] as FiatPanelProps;
      expect(props.fiat?.currency).toBe('CHF');
      expect(props.fiat?.blockchain).toBe('BitcoinRegtest');
      await expect(props.fiat?.load('150000', 'chf', 'BitcoinRegtest')).resolves.toEqual({ value: '12.34' });
      expect(getBtcValue).toHaveBeenCalledWith('150000', 'chf', 'BitcoinRegtest');
      expect(await reviewOfPayment()).toMatchObject({ amount: '100', fee: '141', fiat });
    });

    // SEC-277: the review keeps only the values that are the verified sats (100 sent, 141 fee) at one price.
    it.each<[string, () => void]>([
      ['a PRF wallet', () => open()],
      [
        'a password wallet',
        () =>
          open(ring(), {
            token: 'password-token',
            password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
          }),
      ],
    ])('on: %s gets no value of prepare that does not fit the verified sats', async (_wallet, openWallet) => {
      FeatureFlags.walletFiatValues = true;
      localStorage.setItem('dfx.wallet.currency', 'CHF');
      openWallet();
      await renderDesk({}, '/wallet/send');
      // CHF 0.08 for 100 sats prices 141 sats at about CHF 0.11, not 0.01; EUR fits.
      const review = await reviewOfPayment({ ...fiat, chf: { amount: '0.08', fee: '0.01' } });
      expect(review).toMatchObject({ amount: '100', fee: '141', fiat: { eur: fiat.eur, stale: false } });
      expect(review.fiat).not.toHaveProperty('chf');
    });

    it('off: no fiat for the send page, no request, and the review without the values of prepare', async () => {
      FeatureFlags.walletFiatValues = false;
      open();
      await renderDesk({}, '/wallet/send');
      const props = mockSendPanel.mock.calls.at(-1)?.[0] as FiatPanelProps;
      expect(props.fiat).toBeUndefined();
      const review = await reviewOfPayment();
      expect(review).toMatchObject({ amount: '100', fee: '141' });
      expect(review).not.toHaveProperty('fiat');
      expect(getBtcValue).not.toHaveBeenCalled();
    });
  });

  describe('switch walletTradePages off', () => {
    const original = FeatureFlags.walletTradePages;

    beforeEach(() => {
      FeatureFlags.walletTradePages = false;
    });

    afterEach(() => {
      FeatureFlags.walletTradePages = original;
    });

    it('hands the tiles off to the app pages /buy and /sell after the sign-in', async () => {
      const session = open();
      await renderDesk();
      await click('Receive');
      await click('Bank purchase', page('Receive'));
      expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
      expect(mockNavigate).toHaveBeenLastCalledWith('/buy');
      expect(pathname()).toBe('/buy');
      expect(mockTradeCalls).not.toHaveBeenCalled();
      await browse(-1);
      expect(pathname()).toBe('/wallet/receive');

      await browse('/wallet');
      await click('Send');
      await click('Bank account', page('Send'));
      expect(mockNavigate).toHaveBeenLastCalledWith('/sell');
      expect(pathname()).toBe('/sell');
      expect(mockTradeCalls).not.toHaveBeenCalled();
    });

    it('replaces /wallet/buy and /wallet/sell with the app pages, also over the wallet own session', async () => {
      mockOwnSession = true;
      open();
      await renderDesk({}, '/wallet/buy');
      expect(mockNavigate).toHaveBeenLastCalledWith('/buy', { replace: true });
      expect(pathname()).toBe('/buy');
      expect(mockTradeCalls).not.toHaveBeenCalled();

      await browse('/wallet/sell');
      expect(mockNavigate).toHaveBeenLastCalledWith('/sell', { replace: true });
      expect(pathname()).toBe('/sell');
      expect(mockTradeCalls).not.toHaveBeenCalled();
    });

    it('shows no form on a wallet page whose sign-in failed, only the retry', async () => {
      mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
      open();
      await renderDesk({}, '/wallet/sell');
      expect(within(page('Sell')).getByRole('alert')).toHaveTextContent('DFX could not be reached');
      // Buy and sell keep the 16px inset inside the page padding.
      expect(screen.getByTestId('passkey-trade-dfx')).toHaveClass('px-4');
      expect(mockTradeCalls).not.toHaveBeenCalled();
      await click('Try again', page('Sell'));
      expect(mockNavigate).toHaveBeenLastCalledWith('/sell', { replace: true });
      expect(pathname()).toBe('/sell');
    });
  });

  describe('DFX Ultra', () => {
    const original = FeatureFlags.ultra;

    afterEach(() => {
      FeatureFlags.ultra = original;
    });

    it('opens DFX Ultra from the settings while the switch is on, and Back returns to the wallet', async () => {
      FeatureFlags.ultra = true;
      open();
      await renderDesk();
      await click('Settings');
      await click('DFX Ultra', screen.getByRole('dialog', { name: 'Settings' }));

      expect(pathname()).toBe('/wallet/ultra');
      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/ultra', { state: { walletParent: '/wallet' } });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      const ultra = page('DFX Ultra');
      expect(screen.getByRole('heading', { level: 1, name: 'DFX Ultra' })).toHaveFocus();
      expect(document.title).toBe('DFX Ultra · DFX Web Wallet');
      expect(within(ultra).getByTestId('passkey-ultra-intro')).toBeInTheDocument();
      expect(screen.queryByRole('navigation', { name: 'Actions' })).not.toBeInTheDocument();

      await click('Back', ultra);
      expect(mockNavigate).toHaveBeenLastCalledWith(-1);
      expect(pathname()).toBe('/wallet');
      // Settings opened DFX Ultra, so it takes the focus again.
      expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus();
    });

    it('opens DFX Ultra reached by a deep link and returns it to the wallet in place', async () => {
      FeatureFlags.ultra = true;
      open();
      await renderDesk({}, '/wallet/ultra');
      expect(screen.getByTestId('passkey-ultra-intro')).toBeInTheDocument();

      await click('Back', page('DFX Ultra'));
      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet', { replace: true });
      expect(pathname()).toBe('/wallet');
      expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus();
    });

    it('starts DFX Ultra anew for another session: no step of the one before stays', async () => {
      FeatureFlags.ultra = true;
      open();
      await renderDesk({}, '/wallet/ultra');
      await click('Choose your setup');
      expect(screen.getByTestId('passkey-ultra-setup')).toBeInTheDocument();

      await act(async () => {
        open(ring(), { token: 'other-token' });
      });
      expect(screen.queryByTestId('passkey-ultra-setup')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-ultra-intro')).toBeInTheDocument();
    });

    it('shows no DFX Ultra entry in the settings while the switch is off', async () => {
      FeatureFlags.ultra = false;
      open();
      await renderDesk();
      await click('Settings');

      const settings = screen.getByRole('dialog', { name: 'Settings' });
      expect(within(settings).queryByRole('button', { name: 'DFX Ultra' })).not.toBeInTheDocument();
      await click('Export', settings);
      expect(within(settings).getByRole('button', { name: 'Export recovery phrase' })).toBeInTheDocument();
    });
  });

  // The support pages (switch walletSupport): their content comes from outside the wallet folder (connect-wrapper.tsx in
  // the app); the desk frames it, signs in on arrival like a trade page and gives it its actions.
  describe('support pages', () => {
    const original = FeatureFlags.walletSupport;
    const mockSupportCalls = jest.fn();
    function mockSupport(current: SupportPage, actions: WalletSupportActions): JSX.Element {
      mockSupportCalls(current, actions);
      return (
        <div data-testid={`support-${current}`}>
          <button type="button" onClick={() => actions.open('support-new')}>
            New ticket
          </button>
          <button type="button" onClick={() => actions.replace('support-ticket', true)}>
            Sent
          </button>
          <button type="button" onClick={() => actions.replace('support', false)}>
            No ticket
          </button>
          <button type="button" onClick={() => void actions.renewSignIn()}>
            Renew
          </button>
        </div>
      );
    }
    function lastActions() {
      return mockSupportCalls.mock.calls[mockSupportCalls.mock.calls.length - 1][1];
    }

    beforeEach(() => {
      FeatureFlags.walletSupport = true;
      mockSupportCalls.mockReset();
    });

    afterEach(() => {
      FeatureFlags.walletSupport = original;
    });

    it('opens the support from the settings, signs in, and Back opens the settings again', async () => {
      const session = open(ring(), { accountId: 'account-1' });
      await renderDesk({ support: mockSupport });
      await click('Settings');
      await click(/Contact support/, screen.getByRole('dialog', { name: 'Settings' }));

      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/support', { state: { walletParent: '/wallet' } });
      expect(pathname()).toBe('/wallet/support');
      expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
      // The page signs in with the wallet's login address on arrival, like a trade page, before it shows anything.
      expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
      const support = page('Support');
      expect(within(support).getByTestId('support-support')).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'Support' })).toHaveFocus();
      expect(document.title).toBe('Support · DFX Web Wallet');
      expect(lastActions().account).toBe('account-1');
      expect(screen.queryByRole('navigation', { name: 'Actions' })).not.toBeInTheDocument();

      await click('Back', support);
      expect(mockNavigate).toHaveBeenLastCalledWith(-1);
      expect(pathname()).toBe('/wallet');
      expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    });

    it('opens the settings again after the DFX sign-in remounted the desk', async () => {
      open(ring(), { accountId: 'account-1' });
      const view = await renderDesk({ support: mockSupport });
      await click('Settings');
      await click(/Contact support/, screen.getByRole('dialog', { name: 'Settings' }));
      expect(pathname()).toBe('/wallet/support');
      // The sign-in shows the app's spinner in place of the desk, so a new desk mounts on the same route.
      mockOwnSession = true;
      view.rerender(
        <MemoryRouter initialEntries={['/wallet']}>
          <RouterProbe />
          <PasskeyDesk
            key="after-sign-in"
            onCancel={onCancel}
            onRevoked={onRevoked}
            trade={mockTrade}
            support={mockSupport}
          />
        </MemoryRouter>,
      );
      await act(async () => undefined);
      expect(pathname()).toBe('/wallet/support');
      await click('Back', page('Support'));
      expect(pathname()).toBe('/wallet');
      expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    });

    it('does not open the settings of another wallet session after Back', async () => {
      open(ring(), { accountId: 'account-1' });
      await renderDesk({ support: mockSupport });
      await click('Settings');
      await click(/Contact support/, screen.getByRole('dialog', { name: 'Settings' }));
      open(ring(), { token: 'another-wallet-token' });
      mockOwnSession = true;
      await click('Back', page('Support'));
      expect(pathname()).toBe('/wallet');
      expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
    });

    it('returns the list reached by a link to the wallet home in place, without the settings', async () => {
      mockOwnSession = true;
      open();
      await renderDesk({ support: mockSupport }, '/wallet/support');
      expect(mockConnect).not.toHaveBeenCalled();
      expect(screen.getByTestId('support-support')).toBeInTheDocument();

      await click('Back', page('Support'));
      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet', { replace: true });
      expect(pathname()).toBe('/wallet');
      expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
    });

    // The settings open again once, on that one Back: a later return to the wallet home never opens them.
    it('opens the settings again only once: closed, another page and Back keep them closed', async () => {
      open();
      await renderDesk({ support: mockSupport });
      await click('Settings');
      await click(/Contact support/, screen.getByRole('dialog', { name: 'Settings' }));
      await click('Back', page('Support'));
      expect(pathname()).toBe('/wallet');
      const settings = screen.getByRole('dialog', { name: 'Settings' });
      await act(async () => {
        fireEvent.click(within(settings).getAllByRole('button', { name: 'Close' })[0]);
      });
      expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
      await browse('/wallet/receive');
      expect(pathname()).toBe('/wallet/receive');
      await click('Back', page('Receive'));
      expect(pathname()).toBe('/wallet');
      expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
    });

    // The wallet home reached while no passkey is open renders before the settings sheet exists: it opens nothing.
    it('opens no settings on a return to the wallet home while no passkey is open', async () => {
      open();
      await renderDesk({ support: mockSupport });
      await click('Settings');
      await click(/Contact support/, screen.getByRole('dialog', { name: 'Settings' }));
      // Back asks to open the settings again, but its navigation does not take place yet.
      mockNavigate.mockImplementationOnce(() => undefined);
      await click('Back', page('Support'));
      expect(pathname()).toBe('/wallet/support');
      await act(async () => setOpenPasskey(undefined));
      await browse('/wallet');
      expect(pathname()).toBe('/wallet');
      await act(async () => {
        open();
      });
      expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
    });

    // The response time rule (docs/response-time-rule.md): the code of a support page is requested beside its DFX
    // sign-in, not after it.
    it('requests the code of the support pages on arrival, before the sign-in has answered', async () => {
      const supportCode = jest.fn();
      let signedIn: () => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            signedIn = () => {
              mockOwnSession = true;
              resolve();
            };
          }),
      );
      open();
      await renderDesk({ support: mockSupport, supportCode }, '/wallet/support/new');
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(supportCode).toHaveBeenCalledTimes(1);
      expect(mockSupportCalls).not.toHaveBeenCalled();
      await act(async () => signedIn());
      expect(screen.getByTestId('support-support-new')).toBeInTheDocument();
      // Another page of the wallet requests nothing.
      await browse('/wallet/receive');
      expect(supportCode).toHaveBeenCalledTimes(1);
    });

    // The send pages of the glass design bring wallet-trade-kit with them: without the design nothing asks for it.
    it.each([true, false])('requests the code of the glass send pages with the desk only (glass %s)', async (glass) => {
      const load = jest.spyOn(sendGlassCode, 'load');
      open();
      await renderDesk({}, '/wallet', glass);
      expect(load).toHaveBeenCalledTimes(glass ? 1 : 0);
      load.mockRestore();
    });

    // As a trade page: once the support page showed over the wallet's own DFX session, a session that stops being the
    // wallet's own (expired, another account signed in) gets a new sign-in on the same page.
    it('signs in again on the same support page when the DFX session stops being the wallet own', async () => {
      open();
      const view = await renderDesk({ support: mockSupport }, '/wallet/support');
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('support-support')).toBeInTheDocument();
      mockOwnSession = false;
      mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
      view.rerender(
        <MemoryRouter initialEntries={['/wallet/support']}>
          <RouterProbe />
          <PasskeyDesk onCancel={onCancel} onRevoked={onRevoked} trade={mockTrade} support={mockSupport} />
        </MemoryRouter>,
      );
      await act(async () => undefined);
      expect(mockConnect).toHaveBeenCalledTimes(2);
      expect(screen.queryByTestId('support-support')).not.toBeInTheDocument();
      expect(within(page('Support')).getByRole('alert')).toHaveTextContent('DFX could not be reached');
      await click('Try again', page('Support'));
      expect(mockConnect).toHaveBeenCalledTimes(3);
      expect(screen.getByTestId('support-support')).toBeInTheDocument();
    });

    it('forgets that the settings opened the support once the visitor leaves it another way', async () => {
      open();
      await renderDesk({ support: mockSupport });
      await click('Settings');
      await click(/Contact support/, screen.getByRole('dialog', { name: 'Settings' }));
      await browse('/wallet/receive');
      await browse('/wallet');
      await browse('/wallet/support');
      await click('Back', page('Support'));
      expect(pathname()).toBe('/wallet');
      expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
    });

    it('opens a support page one step deeper, puts the chat in the place of the form and the list in the place of the chat', async () => {
      mockOwnSession = true;
      open();
      await renderDesk({ support: mockSupport }, '/wallet/support');
      await click('New ticket', page('Support'));
      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/support/new', {
        state: { walletParent: '/wallet/support' },
      });
      expect(page('Create ticket')).toBeInTheDocument();
      expect(screen.getByTestId('support-support-new')).toBeInTheDocument();

      await click('Sent', page('Create ticket'));
      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/support/ticket', {
        replace: true,
        state: { walletParent: '/wallet/support' },
      });
      expect(page('Support ticket')).toBeInTheDocument();
      // The chat took the place of the form: Back returns to the list.
      await click('Back', page('Support ticket'));
      expect(mockNavigate).toHaveBeenLastCalledWith(-1);
      expect(pathname()).toBe('/wallet/support');

      await browse('/wallet/support/ticket');
      await click('No ticket', page('Support ticket'));
      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/support', { replace: true, state: undefined });
      expect(pathname()).toBe('/wallet/support');
    });

    it('signs in once over the wallet own session for all support pages, and again on the renewal the support asks for', async () => {
      const session = open();
      await renderDesk({ support: mockSupport }, '/wallet/support/new');
      expect(mockConnect).toHaveBeenCalledTimes(1);
      await browse('/wallet/support');
      await browse('/wallet/support/ticket');
      expect(mockConnect).toHaveBeenCalledTimes(1);

      await click('Renew', page('Support ticket'));
      // The renewal reads the stored session like every sign-in; over none of another account it asks nothing.
      expect(mockReplacesSession).toHaveBeenLastCalledWith(session.keys, true);
      expect(screen.queryByRole('dialog', { name: 'Switch your DFX login?' })).not.toBeInTheDocument();
      expect(mockConnect).toHaveBeenLastCalledWith(session.keys, false, true);
    });

    // SEC-275: another tab stored the DFX session of another account while the support page waits for I have confirmed.
    // The renewal asks as every sign-in of the desk does: Cancel signs nothing in and rejects (the step shows its
    // failure), Continue signs in and replaces that session.
    it('asks before the renewal replaces the DFX session of another account', async () => {
      const { DfxReplaceNotConfirmed } = jest.requireMock('../components/home/wallet/passkey-dfx-account');
      mockOwnSession = true;
      mockReplacesSession.mockImplementation((_keys: unknown, renew?: boolean) => renew === true);
      const session = open();
      await renderDesk({ support: mockSupport }, '/wallet/support/new');
      expect(mockConnect).not.toHaveBeenCalled();
      const question = () => screen.queryByRole('dialog', { name: 'Switch your DFX login?' });

      // The answer is read as soon as it comes, so the refusal of Cancel is never left unhandled.
      let cancelled: Promise<unknown> = Promise.resolve();
      await act(async () => {
        cancelled = lastActions()
          .renewSignIn()
          .then(
            () => 'signed in',
            (error: unknown) => error,
          );
      });
      expect(question()).toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();
      await click('Cancel', question() as HTMLElement);
      expect(await cancelled).toBeInstanceOf(DfxReplaceNotConfirmed);
      expect(question()).not.toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();
      expect(pathname()).toBe('/wallet/support/new');

      let continued: Promise<void> = Promise.resolve();
      await act(async () => {
        continued = lastActions().renewSignIn();
      });
      await click('Continue', question() as HTMLElement);
      await expect(continued).resolves.toBeUndefined();
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(mockConnect).toHaveBeenLastCalledWith(session.keys, true, true);
      expect(question()).not.toBeInTheDocument();
    });

    // The support stage of the desk: the support pages fill the height of the screen (fit) inside the frame of their
    // stage (passkey-support-main, wallet-transfer.css), in every state of the page, and only they.
    it('frames the support pages in their own stage that fills the screen, and only them', async () => {
      let finish: () => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = () => {
              mockOwnSession = true;
              resolve();
            };
          }),
      );
      open();
      await renderDesk({ support: mockSupport }, '/wallet/support');
      const pending = within(page('Support')).getByTestId('passkey-trade-pending');
      expect(pending.closest('main')).toHaveClass('passkey-support-main');
      expect(page('Support')).toHaveClass('flex-1', 'overflow-x-hidden');
      await act(async () => finish());
      expect(screen.getByTestId('support-support').closest('main')).toHaveClass('passkey-support-main');
      expect(page('Support')).toHaveClass('flex-1', 'overflow-x-hidden');
      await browse('/wallet/support/new');
      expect(screen.getByTestId('support-support-new').closest('main')).toHaveClass('passkey-support-main');
      expect(page('Create ticket')).toHaveClass('flex-1', 'overflow-x-hidden');
      await browse('/wallet/support/ticket');
      expect(screen.getByTestId('support-support-ticket').closest('main')).toHaveClass('passkey-support-main');
      expect(page('Support ticket')).toHaveClass('flex-1', 'overflow-x-hidden');

      // Another page keeps its own frame.
      await browse('/wallet/send');
      expect(page('Send').closest('main')).not.toHaveClass('passkey-support-main');
      expect(page('Send')).not.toHaveClass('flex-1');
    });

    it('shows the retry after a failed sign-in, and the next support page signs in on arrival', async () => {
      mockConnect.mockRejectedValueOnce(new Error('Signature rejected')).mockRejectedValueOnce(new Error('again'));
      open();
      await renderDesk({ support: mockSupport }, '/wallet/support');
      expect(within(page('Support')).getByRole('alert')).toHaveTextContent('DFX could not be reached');
      // A support page reaches the screen edges and keeps the design's 20px.
      expect(screen.getByTestId('passkey-trade-dfx')).toHaveClass('px-5');
      expect(mockSupportCalls).not.toHaveBeenCalled();
      await browse('/wallet/support/new');
      expect(mockConnect).toHaveBeenCalledTimes(2);
      expect(within(page('Create ticket')).getByRole('alert')).toHaveTextContent('DFX could not be reached');

      await click('Try again', page('Create ticket'));
      expect(mockConnect).toHaveBeenCalledTimes(3);
      expect(screen.getByTestId('support-support-new')).toBeInTheDocument();
      // A support page stays where it is after its sign-in.
      expect(pathname()).toBe('/wallet/support/new');
    });

    it('leads to the wallet home when the visitor keeps the DFX session of another account', async () => {
      const { DfxReplaceNotConfirmed } = jest.requireMock('../components/home/wallet/passkey-dfx-account');
      mockConnect.mockRejectedValueOnce(new DfxReplaceNotConfirmed());
      open();
      await renderDesk({ support: mockSupport }, '/wallet/support/new');
      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet', { replace: true });
      expect(pathname()).toBe('/wallet');
      expect(mockSupportCalls).not.toHaveBeenCalled();
    });

    // A page the visitor left while the question waited is not left a second time.
    it('changes no page when the kept session of another account is answered after the support page was left', async () => {
      const { DfxReplaceNotConfirmed } = jest.requireMock('../components/home/wallet/passkey-dfx-account');
      let refuse: () => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () => new Promise<void>((_resolve, reject) => (refuse = () => reject(new DfxReplaceNotConfirmed()))),
      );
      open();
      await renderDesk({ support: mockSupport }, '/wallet/support/new');
      await browse('/wallet/receive');
      const navigations = mockNavigate.mock.calls.length;
      await act(async () => refuse());
      expect(mockNavigate).toHaveBeenCalledTimes(navigations);
      expect(pathname()).toBe('/wallet/receive');
    });

    it('says that a passkey without keys cannot open the support', async () => {
      open(ring(), { keys: undefined });
      await renderDesk({ support: mockSupport }, '/wallet/support');
      expect(screen.getByTestId('passkey-trade-locked')).toHaveClass('px-5');
      expect(mockConnect).not.toHaveBeenCalled();
    });

    // The hand-off of the switch walletTradePages belongs to buy and sell only: the support pages show their content in
    // both positions and stay where they are after their sign-in.
    it('shows the support with the switch walletTradePages off, after one sign-in and without a hand-off', async () => {
      FeatureFlags.walletTradePages = false;
      open();
      await renderDesk({ support: mockSupport }, '/wallet/support');
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(pathname()).toBe('/wallet/support');
      expect(screen.getByTestId('support-support')).toBeInTheDocument();
      expect(mockNavigate).not.toHaveBeenCalled();
      // Over the wallet's own session no page signs in again.
      await browse('/wallet/support/new');
      expect(screen.getByTestId('support-support-new')).toBeInTheDocument();
      expect(mockConnect).toHaveBeenCalledTimes(1);
    });

    // The feature needs no key and no factor: a password wallet and an e-mail account get it like a PRF wallet.
    it.each([
      ['a password wallet', { password: {} }],
      ['an e-mail account', { password: {}, email: 'name@example.com' }],
    ])('opens the support of %s from its settings', async (_kind, patch) => {
      const session = open(ring(), { accountId: 'account-2', ...(patch as Partial<OpenPasskey>) });
      await renderDesk({ support: mockSupport });
      await click('Settings');
      await click(/Contact support/, screen.getByRole('dialog', { name: 'Settings' }));
      expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
      expect(screen.getByTestId('support-support')).toBeInTheDocument();
      expect(lastActions().account).toBe('account-2');
    });

    it('frames nothing when the app hands no support pages', async () => {
      mockOwnSession = true;
      open();
      await renderDesk({}, '/wallet/support');
      expect(page('Support')).toBeInTheDocument();
      expect(mockSupportCalls).not.toHaveBeenCalled();
    });

    // The runtime switch-off of a development or test build (passkey-support-switch.ts), with which the visual gate shows
    // the settings of a build with the switch off: the FAQ row of the group Support instead of Contact support.
    it('shows the FAQ row instead of Contact support while a test build switches the support off at runtime', async () => {
      const groups = FeatureFlags.walletSettingsGroups;
      FeatureFlags.walletSettingsGroups = true;
      window.__dfxWalletSupportOff = true;
      try {
        open();
        await renderDesk({ support: mockSupport });
        await click('Settings');
        const settings = screen.getByRole('dialog', { name: 'Settings' });
        expect(within(settings).queryByRole('button', { name: /Contact support/ })).not.toBeInTheDocument();
        expect(within(settings).getByRole('link', { name: /Support for your questions/ })).toHaveTextContent(
          'FAQ on docs.dfx.swiss, opens in a new tab',
        );
      } finally {
        delete window.__dfxWalletSupportOff;
        FeatureFlags.walletSettingsGroups = groups;
      }
    });

    it('reads the runtime switch-off only in a development or test build', () => {
      window.__dfxWalletSupportOff = true;
      try {
        expect(walletSupportEntryOn('development', 'loc')).toBe(false);
        expect(walletSupportEntryOn('production', 'test')).toBe(false);
        expect(walletSupportEntryOn('production', 'prd')).toBe(true);
        window.__dfxWalletSupportOff = false;
        expect(walletSupportEntryOn('development', 'loc')).toBe(true);
      } finally {
        delete window.__dfxWalletSupportOff;
      }
      expect(walletSupportEntryOn('development', 'loc')).toBe(true);
      FeatureFlags.walletSupport = false;
      expect(walletSupportEntryOn('development', 'loc')).toBe(false);
    });

    it('has no support entry in the settings while the switch is off', async () => {
      FeatureFlags.walletSupport = false;
      open();
      await renderDesk({ support: mockSupport });
      await click('Settings');
      const settings = screen.getByRole('dialog', { name: 'Settings' });
      expect(within(settings).queryByRole('button', { name: /Contact support/ })).not.toBeInTheDocument();
    });
  });

  describe('referral page (switch walletReferral)', () => {
    const passwordSession = { password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']> };
    function referralSlot(): JSX.Element {
      return <div data-testid="referral-content">referral of the wallet's own DFX account</div>;
    }
    const referralRow = /^Recommendations/;

    beforeEach(() => {
      FeatureFlags.walletReferral = true;
    });

    it.each([
      ['a PRF session', {}],
      ['a password session', passwordSession],
    ])(
      'opens the referral page from the settings of %s, signs in to DFX there and Back returns to the wallet',
      async (_kind, patch) => {
        const session = open(ring(), patch);
        await renderDesk({ referral: referralSlot });
        await click('Settings');
        const settings = screen.getByRole('dialog', { name: 'Settings' });
        // The row sits right below the passkey tile, before every group.
        const row = within(settings).getByRole('button', { name: referralRow });
        expect(row).toHaveTextContent('Referral link and invitations');
        expect(within(settings).getAllByRole('button')[1]).toBe(row);
        await click(referralRow, settings);

        expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/referral', { state: { walletParent: '/wallet' } });
        expect(pathname()).toBe('/wallet/referral');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: 'Recommendations' })).toHaveFocus();
        expect(document.title).toBe('Recommendations · DFX Web Wallet');
        // The page signs in with the wallet's own login, the existing way of buy and sell, and only then shows its content.
        expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
        expect(within(page('Recommendations')).getByTestId('referral-content')).toBeInTheDocument();
        expect(mockIsOwnSession).toHaveBeenLastCalledWith(session.keys);
        expect(screen.queryByRole('navigation', { name: 'Actions' })).not.toBeInTheDocument();

        await click('Back', page('Recommendations'));
        expect(mockNavigate).toHaveBeenLastCalledWith(-1);
        expect(pathname()).toBe('/wallet');
        // Settings opened the page, so it takes the focus again, as after DFX Ultra.
        expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus();
      },
    );

    it('shows nothing of the page over another account DFX session until the wallet own sign-in', async () => {
      let finish: () => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = () => {
              mockOwnSession = true;
              resolve();
            };
          }),
      );
      open();
      await renderDesk({ referral: referralSlot }, '/wallet/referral');
      const referral = page('Recommendations');
      expect(within(referral).getByRole('status')).toHaveTextContent('Connecting to your DFX account…');
      expect(screen.queryByTestId('referral-content')).not.toBeInTheDocument();
      await act(async () => finish());
      expect(within(page('Recommendations')).getByTestId('referral-content')).toBeInTheDocument();
    });

    it('opens by a deep link, shows a failed sign-in with Try again and Back returns to the wallet in place', async () => {
      mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
      open();
      await renderDesk({ referral: referralSlot }, '/wallet/referral');
      const referral = page('Recommendations');
      expect(within(referral).getByRole('alert')).toHaveTextContent('DFX could not be reached');
      expect(screen.queryByTestId('referral-content')).not.toBeInTheDocument();
      // No hand-off: a sign-in of this page never leaves the wallet.
      expect(mockNavigate).not.toHaveBeenCalled();

      await click('Try again', referral);
      expect(mockConnect).toHaveBeenCalledTimes(2);
      expect(within(page('Recommendations')).getByTestId('referral-content')).toBeInTheDocument();

      await click('Back', page('Recommendations'));
      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet', { replace: true });
      expect(pathname()).toBe('/wallet');
      expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus();
    });

    it('leaves the page when the sign-in is not confirmed over another account', async () => {
      mockConnect.mockRejectedValueOnce(new DfxReplaceNotConfirmed());
      open();
      await renderDesk({ referral: referralSlot }, '/wallet/referral');
      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet', { replace: true });
      expect(pathname()).toBe('/wallet');
      expect(screen.queryByTestId('referral-content')).not.toBeInTheDocument();
    });

    // Unlike a support page, which leads to the wallet home in place, the referral page returns to the page it was
    // opened from.
    it('returns to its parent when the sign-in is not confirmed over another account', async () => {
      mockConnect.mockRejectedValueOnce(new DfxReplaceNotConfirmed());
      open();
      await renderDesk({ referral: referralSlot });
      await click('Settings');
      await click(referralRow, screen.getByRole('dialog', { name: 'Settings' }));
      expect(mockNavigate).toHaveBeenLastCalledWith(-1);
      expect(mockNavigate).not.toHaveBeenCalledWith('/wallet', { replace: true });
      expect(pathname()).toBe('/wallet');
      expect(screen.queryByTestId('referral-content')).not.toBeInTheDocument();
    });

    it('shows its content over the wallet own session also while walletTradePages is off', async () => {
      FeatureFlags.walletTradePages = false;
      open();
      await renderDesk({ referral: referralSlot }, '/wallet/referral');
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(within(page('Recommendations')).getByTestId('referral-content')).toBeInTheDocument();
      // The hand-off of buy and sell never applies to this page.
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('signs in no second time over the wallet own session while walletTradePages is off', async () => {
      FeatureFlags.walletTradePages = false;
      mockOwnSession = true;
      open();
      await renderDesk({ referral: referralSlot }, '/wallet/referral');
      expect(within(page('Recommendations')).getByTestId('referral-content')).toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('sets the wallet font on the referral page, its content and its sign-in states, and only there', async () => {
      let finish: () => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = () => {
              mockOwnSession = true;
              resolve();
            };
          }),
      );
      open();
      await renderDesk({ referral: referralSlot }, '/wallet/referral');
      const pending = within(page('Recommendations')).getByRole('status');
      expect(pending.closest('main')).toHaveClass('[font-family:var(--passkey-font)]');
      await act(async () => finish());
      expect(screen.getByTestId('referral-content').closest('main')).toHaveClass('[font-family:var(--passkey-font)]');

      // DFX Ultra keeps its frame as it is (this change sets the font of the referral page only).
      const ultra = FeatureFlags.ultra;
      FeatureFlags.ultra = true;
      try {
        await browse('/wallet/ultra');
        expect(page('DFX Ultra').closest('main')).not.toHaveClass('[font-family:var(--passkey-font)]');
      } finally {
        FeatureFlags.ultra = ultra;
      }
    });

    it('keeps the title bar of the referral page away from the top edge in every state, and only there', async () => {
      let finish: () => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = () => {
              mockOwnSession = true;
              resolve();
            };
          }),
      );
      open();
      await renderDesk({ referral: referralSlot }, '/wallet/referral');
      expect(within(page('Recommendations')).getByRole('status').closest('main')).toHaveClass('passkey-page-top');
      await act(async () => finish());
      expect(screen.getByTestId('referral-content').closest('main')).toHaveClass('passkey-page-top');
      // The rule behind the class is pinned in css-layer-order.test.ts, which reads the CSS.

      // The other pages keep their frame in this change.
      await browse('/wallet/receive');
      expect(page('Receive').closest('main')).not.toHaveClass('passkey-page-top');
      await browse('/wallet/send');
      expect(page('Send').closest('main')).not.toHaveClass('passkey-page-top');
      const ultra = FeatureFlags.ultra;
      FeatureFlags.ultra = true;
      try {
        await browse('/wallet/ultra');
        expect(page('DFX Ultra').closest('main')).not.toHaveClass('passkey-page-top');
        // The frame wallet-glass.css gives its distance from the edges.
        expect(page('DFX Ultra').closest('main')).toHaveClass('passkey-page-main');
      } finally {
        FeatureFlags.ultra = ultra;
      }
    });

    it('gives the referral page the frame of the other glass pages in the glass design', async () => {
      mockOwnSession = true;
      open();
      await renderDesk({ referral: referralSlot }, '/wallet/referral', true);
      const main = screen.getByTestId('referral-content').closest('main');
      expect(main).toHaveClass('passkey-step-main');
      expect(main).not.toHaveClass('passkey-page-top');
    });

    it('frames nothing on the page without its content', async () => {
      mockOwnSession = true;
      open();
      await renderDesk({ referral: undefined }, '/wallet/referral');
      expect(page('Recommendations')).toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();
    });

    it('shows no referral row in the settings while the switch is off', async () => {
      FeatureFlags.walletReferral = false;
      open();
      await renderDesk({ referral: referralSlot });
      await click('Settings');
      const settings = screen.getByRole('dialog', { name: 'Settings' });
      expect(within(settings).queryByRole('button', { name: referralRow })).not.toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();
    });
  });

  it('returns a page reached without its parent (reload, deep link) to the parent in place', async () => {
    open();
    await renderDesk({}, '/wallet/send/address');
    expect(page('Send Bitcoin to an address')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Send Bitcoin to an address' })).toHaveFocus();
    expect(document.title).toBe('Send Bitcoin to an address · DFX Web Wallet');
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();

    await click('Back');
    expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/send', { replace: true });
    expect(pathname()).toBe('/wallet/send');
    expect(page('Send')).toBeInTheDocument();
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    await click('Back');
    expect(mockNavigate).toHaveBeenLastCalledWith('/wallet', { replace: true });
    expect(pathname()).toBe('/wallet');
    expect(screen.getByRole('button', { name: 'Send' })).toHaveFocus();
  });

  it('returns to /wallet, not to the login screen, when the desk was opened on /login', async () => {
    open();
    await renderDesk({}, '/login');
    await click('Receive');
    expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/receive', { state: { walletParent: '/login' } });
    await click('Back');
    expect(mockNavigate).toHaveBeenLastCalledWith('/wallet', { replace: true });
    expect(pathname()).toBe('/wallet');
  });

  it('shows the wallet home for a wallet path it does not know', async () => {
    open();
    await renderDesk({}, '/wallet/unknown');
    expect(screen.getByRole('navigation', { name: 'Actions' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  });

  it('takes the total from the last wallet-api balance point and marks a test value', async () => {
    open();
    await renderDesk();
    expect(screen.getByRole('main')).toHaveClass(
      'max-w-[520px]',
      'mt-2',
      'sm:mt-8',
      '[.p-5_&]:mt-[calc(8px_-_var(--dfx-page-padding-top,20px))]',
      'sm:[.p-5_&]:mt-[calc(32px_-_var(--dfx-page-padding-top,20px))]',
    );
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    const discovered = lastWatched;
    expect(mockGetBalanceHistory).toHaveBeenCalledWith('BitcoinRegtest', {
      addresses: discovered,
      currency: 'chf',
      period: '1w',
    });
    expect(mockGetPriceHistory).not.toHaveBeenCalled();
    expect(screen.getByTestId('passkey-test-value')).toHaveTextContent('Test value at the Bitcoin price');
    expect(screen.queryByRole('img', { name: /Balance over 1W/ })).not.toBeInTheDocument();
    // The history rows carry no fiat value: wallet-api names none per transaction.
    expect(screen.queryAllByText('CHF 12.00')).toHaveLength(0);
    await click('Show wallet');
    expect(screen.getByRole('img', { name: 'Balance over 1W: from CHF 8.00 to CHF 12.00.' })).toHaveAttribute(
      'data-kind',
      'balance',
    );
    expect(screen.getAllByText('CHF 12.00')).toHaveLength(1);

    await click('Settings');
    await click('USD', screen.getByRole('dialog', { name: 'Settings' }));
    expect(localStorage.getItem('dfx.wallet.currency')).toBe('USD');
    await waitFor(() => expect(totalButton()).toHaveTextContent('13.50 $'));
    expect(mockGetBalanceHistory).toHaveBeenLastCalledWith(
      'BitcoinRegtest',
      expect.objectContaining({ currency: 'usd', period: '1w' }),
    );
    expect(screen.getByRole('img', { name: 'Balance over 1W: from $ 9.00 to $ 13.50.' })).toBeInTheDocument();
  });

  it('shows no test-value hint on mainnet and starts with a stored USD choice', async () => {
    localStorage.setItem('dfx.wallet.currency', 'USD');
    open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('13.50 $'));
    expect(mockGetAccount.mock.calls.at(-1)?.[0]).toBe('Bitcoin');
    expect(mockGetBalanceHistory.mock.calls.at(-1)?.[0]).toBe('Bitcoin');
    expect(screen.queryByTestId('passkey-test-value')).not.toBeInTheDocument();
  });

  it('shows the BTC price history while the wallet holds nothing', async () => {
    mockGetBalanceHistory.mockImplementation((blockchain: string, query: HistoryQuery) =>
      balanceHistory(blockchain, query, ['0', '0']),
    );
    mockGetPriceHistory.mockResolvedValue([
      { time: 0, price: 80000 },
      { time: 1, price: 88000 },
    ]);
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('0.00 CHF'));
    expect(mockGetPriceHistory).toHaveBeenCalledWith('chf', '1w');
    await click('Show wallet');
    expect(
      screen.getByRole('img', { name: 'Bitcoin price over 1W: from CHF 80,000.00 to CHF 88,000.00.' }),
    ).toHaveAttribute('data-kind', 'price');
  });

  it('keeps the total of an empty wallet when the BTC price history fails', async () => {
    mockGetBalanceHistory.mockImplementation((blockchain: string, query: HistoryQuery) =>
      balanceHistory(blockchain, query, ['0', '0']),
    );
    mockGetPriceHistory.mockRejectedValue(new Error('price offline'));
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('0.00 CHF'));
    expect(mockGetPriceHistory).toHaveBeenCalledWith('chf', '1w');
    // The regtest balance history still marks the test value on the collapsed card.
    expect(screen.getByTestId('passkey-test-value')).toBeInTheDocument();
    await click('Show wallet');
    expect(screen.getByTestId('passkey-chart-error')).toHaveTextContent('Chart not available');
    expect(screen.queryByTestId('passkey-chart')).not.toBeInTheDocument();
  });

  it('says not available yet while the history loads and after it failed, and repaints from the cache', async () => {
    let finish: (value: unknown) => void = () => undefined;
    mockGetBalanceHistory.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    open();
    await renderDesk();
    await waitFor(() => expect(mockGetBalanceHistory).toHaveBeenCalledTimes(1));
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(screen.queryByTestId('passkey-chart-skeleton')).not.toBeInTheDocument();
    await click('Show wallet');
    expect(screen.getByTestId('passkey-chart-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-test-value')).not.toBeInTheDocument();

    const answer = await balanceHistory('BitcoinRegtest', { addresses: [], currency: 'chf', period: '1w' });
    await act(async () => finish(answer));
    expect(totalButton()).toHaveTextContent('12.00 CHF');

    mockGetBalanceHistory.mockRejectedValueOnce(new Error('history offline'));
    await click('Settings');
    await click('EUR');
    await waitFor(() => expect(screen.getByTestId('passkey-chart-error')).toBeInTheDocument());
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(screen.queryByText(/history offline/)).not.toBeInTheDocument();

    // Back to CHF, the cached answer paints at once while the fresh request is still open.
    mockGetBalanceHistory.mockImplementationOnce(() => new Promise(() => undefined));
    await click('CHF');
    expect(totalButton()).toHaveTextContent('12.00 CHF');

    // A reload asks again; its failure drops the total, the wallet itself keeps working.
    mockGetBalanceHistory.mockRejectedValueOnce(new Error('history offline'));
    await click('Reload data');
    expect(screen.getByText('Data reloaded.')).toBeInTheDocument();
    await waitFor(() => expect(totalButton()).toHaveTextContent('Not available yet'));
    expect(screen.queryByText(/history offline/)).not.toBeInTheDocument();
  });

  it('keeps the page and shows the chosen period while the balance of that period is drawn', async () => {
    open();
    await renderDesk();
    await click('Show wallet');
    const drawn = slowPart('balance');
    await click('1M');
    expect(screen.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('The page is gone')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-chart-skeleton')).toBeInTheDocument();

    await drawn();
    expect(screen.getByTestId('passkey-chart')).toBeInTheDocument();
  });

  it('draws the balance of another period with the press, as before, without the glass', async () => {
    FeatureFlags.walletGlassDesign = false;
    open();
    await renderDesk();
    await click('Show wallet');
    const drawn = slowPart('balance');
    await click('1M');
    expect(screen.getByText('The page is gone')).toBeInTheDocument();

    await drawn();
    expect(screen.queryByText('The page is gone')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-chart')).toBeInTheDocument();
  });

  it('caches an answer for a period no longer shown and drops a late failure', async () => {
    let finishWeek: (value: unknown) => void = () => undefined;
    let failMonth: (reason: unknown) => void = () => undefined;
    mockGetBalanceHistory
      .mockImplementationOnce(() => new Promise((resolve) => (finishWeek = resolve)))
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (failMonth = reject)));
    open();
    await renderDesk();
    await waitFor(() => expect(mockGetBalanceHistory).toHaveBeenCalledTimes(1));
    await click('Show wallet');
    await click('1M');
    await waitFor(() => expect(mockGetBalanceHistory).toHaveBeenCalledTimes(2));
    expect(mockGetBalanceHistory).toHaveBeenLastCalledWith('BitcoinRegtest', expect.objectContaining({ period: '1m' }));
    await click('1Y');
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));

    const week = await balanceHistory('BitcoinRegtest', { addresses: [], currency: 'chf', period: '1w' }, [
      '0',
      '30000',
    ]);
    await act(async () => finishWeek(week));
    await act(async () => failMonth(new Error('late failure')));
    expect(totalButton()).toHaveTextContent('12.00 CHF');
    expect(screen.queryByTestId('passkey-chart-error')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1Y' })).toHaveAttribute('aria-pressed', 'true');

    // The late week answer was cached: going back to 1W paints it before the fresh one arrives.
    mockGetBalanceHistory.mockImplementationOnce(() => new Promise(() => undefined));
    await click('1W');
    expect(totalButton()).toHaveTextContent('24.00 CHF');
  });

  it('shows no total from before a reload until the fresh answer arrives and caches no older answer', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await click('Show wallet');
    expect(screen.getAllByText('CHF 12.00')).toHaveLength(1);
    expect(cachedChf('1w')?.total).toBe(12);

    // A month request is still open when the reload starts a new source.
    let finishMonth: (value: unknown) => void = () => undefined;
    let finishReload: (value: unknown) => void = () => undefined;
    mockGetBalanceHistory
      .mockImplementationOnce(() => new Promise((resolve) => (finishMonth = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (finishReload = resolve)));
    await click('1M');
    await click('Settings');
    await click('Reload data');
    expect(screen.getByText('Data reloaded.')).toBeInTheDocument();
    await waitFor(() => expect(mockGetBalanceHistory).toHaveBeenCalledTimes(3));

    // Neither the total nor the chart shows the value from before the reload.
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(screen.queryAllByText('CHF 12.00')).toHaveLength(0);
    expect(cachedChf('1w')).toBeUndefined();

    // The month answer of the older source arrives late: it is neither shown nor cached.
    const older = await balanceHistory('BitcoinRegtest', { addresses: [], currency: 'chf', period: '1m' }, [
      '0',
      '30000',
    ]);
    await act(async () => finishMonth(older));
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(cachedChf('1m')).toBeUndefined();

    const fresh = await balanceHistory('BitcoinRegtest', { addresses: [], currency: 'chf', period: '1m' }, [
      '10000',
      '20000',
    ]);
    await act(async () => finishReload(fresh));
    expect(totalButton()).toHaveTextContent('16.00 CHF');
    expect(screen.getAllByText('CHF 16.00')).toHaveLength(1);
    expect(cachedChf('1m')?.total).toBe(16);
  });

  // The send panel of the open send page; its send runs the desk's payment and the reload after it.
  type SendProps = { send: (input: unknown, confirm: (review: unknown) => Promise<boolean>) => Promise<unknown> };
  async function sendFromPanel(): Promise<void> {
    await browse('/wallet/send/address');
    const props = mockSendPanel.mock.calls.at(-1)?.[0] as SendProps;
    mockPasskeySend.mockImplementation(async () => ({ txid: 'tx' }));
    await act(async () => {
      await props.send({ destination: 'd', amount: '1', feeRate: 'normal' }, async () => true);
    });
    await browse('/wallet');
  }

  it('paints only the newest account answer when an older load answers or fails after it', async () => {
    const queued = {
      txid: 'q'.repeat(64),
      prepareId: 'prep-q',
      status: 'queued',
      amount: 5000,
      fee: 141,
      destination: PAY,
      createdAt: '2026-12-08T00:00:00.000Z',
      broadcastAt: null,
      confirmedAt: null,
      blockHeight: null,
      attempts: 0,
      reason: null,
    };
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));

    // The reload after the first send waits for its answer; the reload after the second send answers first.
    const older: Array<{ resolve: (value: unknown) => void; reject: (reason: unknown) => void }> = [];
    const holdOnce = () =>
      mockGetAccount.mockImplementationOnce(() => new Promise((resolve, reject) => older.push({ resolve, reject })));
    holdOnce();
    await sendFromPanel();
    mockGetAccount.mockImplementationOnce(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
      ...(await account(2)(body)),
      unresolvedPayment: queued,
      outgoing: [queued],
    }));
    await sendFromPanel();
    expect(await screen.findByText('Being sent')).toBeInTheDocument();

    // The older answer arrives last, without the payment: the desk keeps the newer one.
    await act(async () => older[0].resolve(await account(2)({ receiveAddresses: mockReceiveAddresses })));
    expect(screen.getByText('Being sent')).toBeInTheDocument();

    // An older load that fails after a newer one reports nothing either.
    holdOnce();
    await sendFromPanel();
    mockGetAccount.mockImplementationOnce(async (_blockchain: string, body: { receiveAddresses?: string[] }) => ({
      ...(await account(2)(body)),
      outgoing: [queued],
    }));
    await sendFromPanel();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await act(async () => older[1].reject(new Error('late failure')));
    expect(screen.queryByTestId('passkey-chart-error')).not.toBeInTheDocument();
    expect(totalButton()).toHaveTextContent('12.00 CHF');
    expect(screen.getByText('Being sent')).toBeInTheDocument();
  });

  it('asks wallet-api nothing more for a load whose config answers after a newer load started', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    // The reload after the first send waits for its config; the reload after the second send runs through.
    let releaseConfig: (value: unknown) => void = () => undefined;
    mockGetConfig.mockReturnValueOnce(new Promise((resolve) => (releaseConfig = resolve)));
    await sendFromPanel();
    await sendFromPanel();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    const accountCalls = mockGetAccount.mock.calls.length;
    // The older config arrives last and names other families: it neither changes them nor asks for the account.
    await act(async () =>
      releaseConfig({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true, evm: true, spark: false },
      }),
    );
    expect(mockGetAccount.mock.calls.length).toBe(accountCalls);
    await browse('/wallet/receive');
    const props = mockReceivePanel.mock.calls.at(-1)?.[0] as { families: string[] };
    expect(props.families).toEqual(['bitcoin']);
  });

  it('drops the total and the chart as soon as a reload or a send starts, while discovery still runs', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await click('Show wallet');
    expect(screen.getAllByText('CHF 12.00')).toHaveLength(1);

    // «Reload data»: the config request is still open, so discovery has not even started.
    let finishReload: (value: unknown) => void = () => undefined;
    mockGetConfig.mockReturnValueOnce(new Promise((resolve) => (finishReload = resolve)));
    await click('Settings');
    await click('Reload data');
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(screen.queryAllByText('CHF 12.00')).toHaveLength(0);
    expect(screen.getByTestId('passkey-chart-skeleton')).toBeInTheDocument();
    expect(cachedChf('1w')).toBeUndefined();
    await act(async () =>
      finishReload({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true },
      }),
    );
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    expect(screen.getByText('Data reloaded.')).toBeInTheDocument();
    expect(screen.getAllByText('CHF 12.00')).toHaveLength(1);

    // After a send: the same while the reload's config request is open.
    let finishSend: (value: unknown) => void = () => undefined;
    mockGetConfig.mockReturnValueOnce(new Promise((resolve) => (finishSend = resolve)));
    await sendFromPanel();
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(screen.queryAllByText('CHF 12.00')).toHaveLength(0);
    expect(screen.getByTestId('passkey-chart-skeleton')).toBeInTheDocument();
    await act(async () =>
      finishSend({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true },
      }),
    );
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    expect(screen.getAllByText('CHF 12.00')).toHaveLength(1);
  });

  it('shows the chart as not available and no older total when a reload or the reload after a send fails', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await click('Show wallet');
    expect(screen.getAllByText('CHF 12.00')).toHaveLength(1);

    mockGetConfig.mockRejectedValueOnce(new Error('config offline'));
    await click('Settings');
    await click('Reload data');
    expect(screen.queryByText('Data reloaded.')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-chart-error')).toHaveTextContent('Chart not available');
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(screen.queryAllByText('CHF 12.00')).toHaveLength(0);
    expect(cachedChf('1w')).toBeUndefined();

    // A working reload brings the total back.
    await click('Reload data');
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    expect(screen.queryByTestId('passkey-chart-error')).not.toBeInTheDocument();

    // The reload after a send fails in discovery: the pre-send total is not shown either.
    mockGetAccount.mockRejectedValueOnce(new Error('account offline'));
    await sendFromPanel();
    await waitFor(() => expect(screen.getByTestId('passkey-chart-error')).toBeInTheDocument());
    expect(screen.getByTestId('passkey-chart-error')).toHaveTextContent('Chart not available');
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(screen.queryAllByText('CHF 12.00')).toHaveLength(0);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps no chart of an ended session, not even from a late answer, and never uses browser storage', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    expect(cachedChf('1w')?.total).toBe(12);

    let finishMonth: (value: unknown) => void = () => undefined;
    mockGetBalanceHistory.mockImplementationOnce(() => new Promise((resolve) => (finishMonth = resolve)));
    await click('Show wallet');
    await click('1M');
    await waitFor(() => expect(mockGetBalanceHistory).toHaveBeenCalledTimes(2));
    await click('Settings');
    await click('Use another passkey');
    expect(getOpenPasskey()).toBeUndefined();
    expect(cachedChf('1w')).toBeUndefined();

    const late = await balanceHistory('BitcoinRegtest', { addresses: [], currency: 'chf', period: '1m' });
    await act(async () => finishMonth(late));
    expect(cachedChf('1m')).toBeUndefined();
    const stored = [...Object.keys(sessionStorage), ...Object.keys(localStorage)];
    expect(stored.filter((key) => key.startsWith(CHART_CACHE_PREFIX))).toEqual([]);
  });

  it('offers the wallet list only with further wallets and wipes them when the session ends', async () => {
    open();
    const plain = await renderDesk();
    await click('Settings');
    expect(screen.queryByRole('button', { name: /Manage wallets/ })).not.toBeInTheDocument();
    plain.unmount();

    const wallets = { list: jest.fn().mockResolvedValue([]), wipe: jest.fn() };
    open(ring(), { wallets: wallets as unknown as OpenPasskey['wallets'] });
    await renderDesk();
    await click('Settings');
    await click(/Manage wallets/);
    const sheet = screen.getByRole('dialog', { name: 'Wallets' });
    await waitFor(() => expect(within(sheet).getByRole('list', { name: 'Wallets' })).toBeInTheDocument());
    expect(wallets.list).toHaveBeenCalledTimes(1);
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Close' })[0]);
    expect(screen.queryByRole('dialog', { name: 'Wallets' })).not.toBeInTheDocument();

    await click('Settings');
    await click('Use another passkey');
    expect(wallets.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('keeps the chart space while the config loads and drops the chart without a Bitcoin wallet', async () => {
    mockGetConfig.mockReturnValueOnce(new Promise(() => undefined));
    open();
    const loading = await renderDesk();
    expect(screen.queryByTestId('passkey-chart-skeleton')).not.toBeInTheDocument();
    await click('Show wallet');
    expect(screen.getByTestId('passkey-chart-skeleton')).toBeInTheDocument();
    // Before the config answers, wallet-api's asset list may still come: nothing says that it is missing.
    expect(screen.queryByTestId('passkey-assets-error')).not.toBeInTheDocument();
    loading.unmount();

    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: false, evm: true, spark: false },
    });
    open();
    const first = await renderDesk();
    await click('Show wallet');
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Period' })).not.toBeInTheDocument());
    expect(totalButton()).toHaveTextContent('Not available yet');
    first.unmount();

    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: true },
    });
    open(undefined, { keys: undefined });
    await renderDesk();
    expect(mockGetBalanceHistory).not.toHaveBeenCalled();
    await click('Show wallet');
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Period' })).not.toBeInTheDocument());
    expect(mockGetBalanceHistory).not.toHaveBeenCalled();
  });

  it('opens the wallet pages Buy from Receive and Sell from Send and retries a rejected sign-in', async () => {
    const session = open();
    await renderDesk();
    await click('Receive');
    await click('Bank purchase', page('Receive'));
    expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
    // Pushed from the QR page as the wallet's own page, so its Back returns there; the app's /buy never opens.
    expect(mockNavigate).toHaveBeenLastCalledWith(...tradeOpened('/wallet/buy', '/wallet/receive'));
    expect(mockNavigate).not.toHaveBeenCalledWith('/buy');
    expect(mockNavigate).not.toHaveBeenCalledWith('/buy', expect.anything());
    expect(pathname()).toBe('/wallet/buy');
    const buy = page('Buy');
    expect(screen.getByRole('heading', { level: 1, name: 'Buy' })).toBeInTheDocument();
    expect(within(buy).getByTestId('trade-buy')).toBeInTheDocument();
    // The form is asked for with the wallet's own DFX session only, never with an address.
    expect(mockIsOwnSession).toHaveBeenLastCalledWith(session.keys);
    // The form gets the DFX chain of the wallet's network (regtest here), never mainnet Bitcoin by default.
    expect(mockTradeCalls).toHaveBeenLastCalledWith('buy', {
      blockchain: 'BitcoinRegtest',
      onDone: expect.any(Function),
      onBusy: expect.any(Function),
      onHolding: expect.any(Function),
    });
    expect(screen.queryByTestId('receive-panel')).not.toBeInTheDocument();
    // Opened from Receive: Back walks history back to the QR page.
    await click('Back', buy);
    expect(mockNavigate).toHaveBeenLastCalledWith(-1);
    expect(pathname()).toBe('/wallet/receive');

    await browse('/wallet');
    await click('Send');
    await click('Bank account', page('Send'));
    expect(mockNavigate).toHaveBeenLastCalledWith(...tradeOpened('/wallet/sell', '/wallet/send'));
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell');
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell', expect.anything());
    expect(pathname()).toBe('/wallet/sell');
    expect(within(page('Sell')).getByTestId('trade-sell')).toBeInTheDocument();
    expect(mockConnect).toHaveBeenCalledTimes(2);
    // The completion of the order returns to the wallet home.
    await click('Close order', page('Sell'));
    expect(mockNavigate).toHaveBeenLastCalledWith('/wallet');
    expect(pathname()).toBe('/wallet');

    mockOwnSession = false;
    mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
    await click('Receive');
    await click('Bank purchase', page('Receive'));
    const receive = page('Receive');
    expect(pathname()).toBe('/wallet/receive');
    expect(screen.getByTestId('receive-panel')).toBeInTheDocument();
    expect(within(receive).getByRole('alert')).toHaveTextContent('DFX could not be reached');
    expect(within(receive).getByRole('button', { name: 'Bank purchase' })).toBeEnabled();
    // A failure is not retried on its own. The same tile signs in again.
    expect(mockConnect).toHaveBeenCalledTimes(3);
    await click('Bank purchase', page('Receive'));
    expect(mockConnect).toHaveBeenCalledTimes(4);
    expect(mockNavigate).toHaveBeenLastCalledWith(...tradeOpened('/wallet/buy', '/wallet/receive'));
    expect(pathname()).toBe('/wallet/buy');
    expect(screen.getByTestId('trade-buy')).toBeInTheDocument();
  });

  it('shows no form and no address on a trade page until the DFX session is the wallet own', async () => {
    let finish: () => void = () => undefined;
    mockConnect.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            mockOwnSession = true;
            resolve();
          };
        }),
    );
    open();
    await renderDesk({}, '/wallet/sell');
    const sell = page('Sell');
    // Signing in: a status, Back held, no form and nothing of the receive or send flow.
    expect(within(sell).getByRole('status')).toHaveTextContent('Connecting to your DFX account…');
    expect(within(sell).getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.queryByTestId('trade-sell')).not.toBeInTheDocument();
    expect(screen.queryByTestId('send-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('receive-panel')).not.toBeInTheDocument();
    expect(sell).not.toHaveTextContent(/bcrt1|bc1|0x0/);
    expect(mockTradeCalls).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(within(page('Sell')).getByTestId('trade-sell')).toBeInTheDocument();
    expect(page('Sell')).not.toHaveTextContent(/bcrt1|bc1|0x0/);
    expect(mockConnect).toHaveBeenCalledTimes(1);

    // Another account's DFX session (a mail login in another tab) hides the form at once.
    mockOwnSession = false;
    mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
    await browse('/wallet');
    await browse('/wallet/sell');
    expect(screen.queryByTestId('trade-sell')).not.toBeInTheDocument();
    expect(mockConnect).toHaveBeenCalledTimes(2);
    expect(within(page('Sell')).getByRole('alert')).toHaveTextContent('DFX could not be reached');
    // The page's own Try again signs in once more and then shows the form.
    await click('Try again', page('Sell'));
    expect(mockConnect).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('trade-sell')).toBeInTheDocument();
  });

  it('signs in again on the same page when the DFX session stops being the wallet own', async () => {
    open();
    const view = await renderDesk({}, '/wallet/sell');
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('trade-sell')).toBeInTheDocument();
    // An expired session or another account's sign-in, while the page stays open.
    mockOwnSession = false;
    mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
    view.rerender(
      <MemoryRouter initialEntries={['/wallet/sell']}>
        <RouterProbe />
        <PasskeyDesk onCancel={onCancel} onRevoked={onRevoked} trade={mockTrade} />
      </MemoryRouter>,
    );
    await act(async () => undefined);
    expect(mockConnect).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('trade-sell')).not.toBeInTheDocument();
    expect(within(page('Sell')).getByRole('alert')).toHaveTextContent('DFX could not be reached');
    await click('Try again', page('Sell'));
    expect(mockConnect).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('trade-sell')).toBeInTheDocument();
  });

  it('holds Back while the form runs a payment from the click on', async () => {
    mockOwnSession = true;
    open();
    await renderDesk({}, '/wallet/sell');
    const back = within(page('Sell')).getByRole('button', { name: 'Back' });
    expect(back).toBeEnabled();
    await click('Start payment', page('Sell'));
    expect(within(page('Sell')).getByRole('button', { name: 'Back' })).toBeDisabled();
    await click('End payment', page('Sell'));
    expect(within(page('Sell')).getByRole('button', { name: 'Back' })).toBeEnabled();
  });

  it('hands a mainnet wallet the Bitcoin chain', async () => {
    mockOwnSession = true;
    open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk({}, '/wallet/sell');
    expect(mockTradeCalls).toHaveBeenLastCalledWith('sell', expect.objectContaining({ blockchain: 'Bitcoin' }));
  });

  // The EVM networks are main networks: a wallet whose Bitcoin is a test network trades none of their assets.
  it.each(['regtest', 'testnet4'] as const)('hands a %s wallet no EVM side', async (bitcoinNetwork) => {
    mockGetConfig.mockResolvedValue({
      // The chain of the session is offered, Testnet4 too.
      networks: { ...NETWORKS_ALL, BitcoinTestnet4: true },
      families: { bitcoin: true, evm: true, spark: false },
    });
    mockOwnSession = true;
    open(ring(), { bitcoinNetwork });
    await renderDesk({}, '/wallet/buy');
    await waitFor(() => expect(mockTradeCalls).toHaveBeenCalled());
    expect(mockTradeCalls.mock.calls.every(([, actions]) => actions.evm === undefined)).toBe(true);
  });

  // wallet-api's family `evm` decides alone whether the trade pages get the EVM side; the app has no switch for it.
  it.each([
    [true, true, ['Ethereum']],
    [true, false, undefined],
    [false, true, undefined],
  ])(
    'hands the forms the EVM side only while wallet-api enables it (family %p, network %p)',
    async (evm, on, networks) => {
      mockGetConfig.mockResolvedValue({
        networks: { ...NETWORKS_ALL, Ethereum: on },
        families: { bitcoin: true, evm, spark: false },
      });
      mockOwnSession = true;
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet/buy');
      // `sessionEnded` is a new function with every render; the next case pins what it does.
      const side = networks && { address: 'evm login of the ring', networks, sessionEnded: expect.any(Function) };
      await waitFor(() =>
        expect(mockTradeCalls).toHaveBeenLastCalledWith(
          'buy',
          expect.objectContaining({ blockchain: 'Bitcoin', evm: side }),
        ),
      );
    },
  );

  it('offers a trade every EVM network wallet-api offers', async () => {
    mockGetConfig.mockResolvedValue({
      networks: { ...NETWORKS_ALL, Ethereum: true, Base: true },
      families: { bitcoin: true, evm: true, spark: false },
    });
    mockOwnSession = true;
    open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk({}, '/wallet/sell');
    const evmSide = () => mockTradeCalls.mock.calls[mockTradeCalls.mock.calls.length - 1][1].evm;
    await waitFor(() => expect(evmSide()?.networks).toEqual(expect.arrayContaining(['Ethereum', 'Base'])));
  });

  it('marks exactly the session a form reports as ended, and keeps only that page open with it', async () => {
    mockGetConfig.mockResolvedValue({ networks: NETWORKS_ALL, families: { bitcoin: true, evm: true, spark: false } });
    mockOwnSession = true;
    const session = open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk({}, '/wallet/buy');
    const evmSide = () => mockTradeCalls.mock.calls[mockTradeCalls.mock.calls.length - 1][1].evm;
    await waitFor(() => expect(evmSide()).toBeDefined());
    expect(mockSessionEnded).not.toHaveBeenCalled();
    expect(mockIsOwnSession).toHaveBeenLastCalledWith(session.keys);

    await act(async () => evmSide().sessionEnded('refused session'));
    expect(mockSessionEnded.mock.calls).toEqual([['refused session']]);
    expect(mockIsOwnSession).toHaveBeenLastCalledWith(session.keys, true);
    expect(screen.getByTestId('trade-buy')).toBeInTheDocument();
    expect(mockConnect).not.toHaveBeenCalled();

    await browse('/wallet/sell');
    expect(mockIsOwnSession).toHaveBeenLastCalledWith(session.keys);
  });

  it('frames nothing on a trade page that got no form', async () => {
    mockOwnSession = true;
    open();
    await renderDesk({ trade: undefined }, '/wallet/buy');
    expect(page('Buy')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trade-buy')).not.toBeInTheDocument();
    expect(mockConnect).not.toHaveBeenCalled();
  });

  // /wallet/kyc (switch walletKyc): the app's KYC flow, framed by the wallet like the trade forms.
  describe('the KYC page', () => {
    const mockKycCalls = jest.fn();
    const mockInnerBack = jest.fn();
    // The flow names the way back of its inner view to the frame of the page (SendPageStep.setBack), as wallet-kyc.tsx
    // does; a component of its own, so its hook is not one of the desk's.
    function KycProbe({ actions }: { actions: WalletKycActions }): JSX.Element {
      const step = useSendPageStep();
      return (
        <div data-testid="wallet-kyc">
          <button type="button" onClick={actions.onDone}>
            Verification done
          </button>
          <button type="button" onClick={() => step?.setBack(mockInnerBack)}>
            Open a step
          </button>
          <button type="button" onClick={() => step?.setBack(undefined)}>
            Show the overview
          </button>
        </div>
      );
    }
    function mockKycSlot(actions: WalletKycActions): JSX.Element {
      mockKycCalls(actions);
      return <KycProbe actions={actions} />;
    }
    const tradePages = FeatureFlags.walletTradePages;

    beforeEach(() => {
      mockKycCalls.mockReset();
      mockInnerBack.mockReset();
    });

    it('takes the inner way back of the flow before it leaves the page', async () => {
      mockOwnSession = true;
      open();
      await renderDesk({ kyc: mockKycSlot }, '/wallet/kyc?return=buy');
      const kyc = page('Verify identity');
      await click('Open a step', kyc);
      await click('Back', page('Verify identity'));
      expect(mockInnerBack).toHaveBeenCalledTimes(1);
      expect(pathname()).toBe('/wallet/kyc');
      expect(mockNavigate).not.toHaveBeenCalled();

      await click('Show the overview', page('Verify identity'));
      await click('Back', page('Verify identity'));
      expect(mockInnerBack).toHaveBeenCalledTimes(1);
      expect(pathname()).toBe('/wallet/buy');
    });
    afterEach(() => {
      FeatureFlags.walletTradePages = tradePages;
    });

    it('signs in on arrival and frames the flow under its own title with the return target of its URL', async () => {
      open();
      await renderDesk({ kyc: mockKycSlot }, '/wallet/kyc?return=buy');
      await act(async () => undefined);
      expect(mockConnect).toHaveBeenCalledTimes(1);
      const kyc = page('Verify identity');
      expect(within(kyc).getByTestId('wallet-kyc')).toBeInTheDocument();
      expect(within(kyc).getByRole('heading', { level: 1, name: 'Verify identity' })).toBeInTheDocument();
      expect(mockKycCalls).toHaveBeenLastCalledWith(expect.objectContaining({ returnTo: 'buy' }));
      // a reload or the link of the confirmation mail stays on the page; nothing hands off into the app
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(pathname()).toBe('/wallet/kyc');
    });

    it.each([
      { design: 'the glass design', glass: true },
      { design: 'the design before it', glass: false },
    ])('has the frame of the other glass pages only in the glass design: $design', async ({ glass }) => {
      mockOwnSession = true;
      open();
      await renderDesk({ kyc: mockKycSlot }, '/wallet/kyc?return=buy', glass);
      const main = page('Verify identity').closest('main') as HTMLElement;
      expect(main.classList.contains('passkey-step-main')).toBe(glass);
    });

    it('returns with Back to the page of its URL when it was not opened from there', async () => {
      mockOwnSession = true;
      open();
      await renderDesk({ kyc: mockKycSlot }, '/wallet/kyc?return=sell');
      await click('Back', page('Verify identity'));
      expect(mockNavigate).toHaveBeenLastCalledWith(
        { pathname: '/wallet/sell' },
        { replace: true, clearParams: ['return'] },
      );
      expect(pathname()).toBe('/wallet/sell');
      expect(mockConnect).not.toHaveBeenCalled();
    });

    it('walks history back when the page that opened it is its return target', async () => {
      mockOwnSession = true;
      open();
      const view = render(
        <MemoryRouter
          initialEntries={[
            '/wallet/buy',
            { pathname: '/wallet/kyc', search: '?return=buy', state: { walletParent: '/wallet/buy' } },
          ]}
        >
          <RouterProbe />
          <PasskeyDesk onCancel={onCancel} onRevoked={onRevoked} trade={mockTrade} kyc={mockKycSlot} />
        </MemoryRouter>,
      );
      await act(async () => undefined);
      await click('Verification done', page('Verify identity'));
      expect(mockNavigate).toHaveBeenLastCalledWith(-1);
      expect(pathname()).toBe('/wallet/buy');
      view.unmount();
    });

    it('returns to the wallet home without a return target and after its completion', async () => {
      mockOwnSession = true;
      open();
      await renderDesk({ kyc: mockKycSlot }, '/wallet/kyc');
      expect(mockKycCalls).toHaveBeenLastCalledWith(expect.objectContaining({ returnTo: 'home' }));
      await click('Verification done', page('Verify identity'));
      expect(mockNavigate).toHaveBeenLastCalledWith(
        { pathname: '/wallet' },
        { replace: true, clearParams: ['return'] },
      );
      expect(pathname()).toBe('/wallet');
    });

    it('frames the flow also while the trade pages hand off to the app', async () => {
      FeatureFlags.walletTradePages = false;
      open();
      await renderDesk({ kyc: mockKycSlot }, '/wallet/kyc?return=buy');
      await act(async () => undefined);
      expect(within(page('Verify identity')).getByTestId('wallet-kyc')).toBeInTheDocument();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('shows the sign-in and its failure in place, and frames nothing without a flow', async () => {
      mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
      open();
      await renderDesk({ kyc: mockKycSlot }, '/wallet/kyc?return=buy');
      await act(async () => undefined);
      const kyc = page('Verify identity');
      expect(within(kyc).getByRole('alert')).toHaveTextContent('DFX could not be reached');
      expect(screen.queryByTestId('wallet-kyc')).not.toBeInTheDocument();
      await click('Try again', kyc);
      expect(mockConnect).toHaveBeenCalledTimes(2);
      expect(within(page('Verify identity')).getByTestId('wallet-kyc')).toBeInTheDocument();
    });

    it('frames nothing on the KYC page that got no flow', async () => {
      mockOwnSession = true;
      open();
      await renderDesk({ kyc: undefined }, '/wallet/kyc?return=buy');
      expect(page('Verify identity')).toBeInTheDocument();
      expect(screen.queryByTestId('wallet-kyc')).not.toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });

    it('says what is missing for a passkey without keys', async () => {
      open();
      act(() => setOpenPasskey({ ...(getOpenPasskey() as OpenPasskey), keys: undefined }));
      await renderDesk({ kyc: mockKycSlot }, '/wallet/kyc?return=buy');
      expect(within(page('Verify identity')).getByRole('alert')).toHaveTextContent('Open your DFX Web Wallet first.');
      expect(mockConnect).not.toHaveBeenCalled();
    });

    // docs/response-time-rule.md: the code a page needs is requested beside its data, so the flow's code is requested
    // on arrival, before the sign-in's answer, and not on another page.
    it('requests the code of the flow on arrival, beside its sign-in', async () => {
      const kycCode = jest.fn();
      let signedIn: () => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            signedIn = () => {
              mockOwnSession = true;
              resolve();
            };
          }),
      );
      open();
      await renderDesk({ kyc: mockKycSlot, kycCode }, '/wallet/kyc?return=buy');
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(kycCode).toHaveBeenCalledTimes(1);
      expect(mockKycCalls).not.toHaveBeenCalled();
      await act(async () => signedIn());
      expect(within(page('Verify identity')).getByTestId('wallet-kyc')).toBeInTheDocument();
      expect(kycCode).toHaveBeenCalledTimes(1);
    });

    it('requests no code of the flow on another page', async () => {
      const kycCode = jest.fn();
      mockOwnSession = true;
      open();
      await renderDesk({ kyc: mockKycSlot, kycCode }, '/wallet/receive');
      expect(kycCode).not.toHaveBeenCalled();
    });

    // The desk's own switch adapter (walletSwitchOn of passkey-desk.tsx), with the switch of the return page set by the
    // case in both positions: a return page whose switch is off is never the way back, Back and Done go to /wallet.
    describe('a return page behind a switch (DFX Ultra, switch ultra)', () => {
      const ultra = FeatureFlags.ultra;
      afterEach(() => {
        FeatureFlags.ultra = ultra;
      });

      // The page opened from DFX Ultra: the parent entry of its history names /wallet/ultra.
      async function renderFromUltra(): Promise<() => void> {
        const view = render(
          <MemoryRouter
            initialEntries={[
              '/wallet/ultra',
              { pathname: '/wallet/kyc', search: '?return=ultra', state: { walletParent: '/wallet/ultra' } },
            ]}
            initialIndex={1}
          >
            <RouterProbe />
            <PasskeyDesk onCancel={onCancel} onRevoked={onRevoked} trade={mockTrade} kyc={mockKycSlot} />
          </MemoryRouter>,
        );
        await act(async () => undefined);
        return () => view.unmount();
      }

      for (const action of ['Back', 'Verification done'] as const) {
        it(`returns with ${action} to /wallet while the switch is off`, async () => {
          FeatureFlags.ultra = false;
          mockOwnSession = true;
          open();
          await renderDesk({ kyc: mockKycSlot }, '/wallet/kyc?return=ultra');
          expect(mockKycCalls).toHaveBeenLastCalledWith(expect.objectContaining({ returnTo: 'home' }));
          await click(action, page('Verify identity'));
          expect(mockNavigate).toHaveBeenLastCalledWith(
            { pathname: '/wallet' },
            { replace: true, clearParams: ['return'] },
          );
          expect(pathname()).toBe('/wallet');
        });

        it(`returns with ${action} to the page while the switch is on`, async () => {
          FeatureFlags.ultra = true;
          mockOwnSession = true;
          open();
          await renderDesk({ kyc: mockKycSlot }, '/wallet/kyc?return=ultra');
          expect(mockKycCalls).toHaveBeenLastCalledWith(expect.objectContaining({ returnTo: 'ultra' }));
          await click(action, page('Verify identity'));
          expect(mockNavigate).toHaveBeenLastCalledWith(
            { pathname: '/wallet/ultra' },
            { replace: true, clearParams: ['return'] },
          );
          expect(pathname()).toBe('/wallet/ultra');
        });

        it(`does not walk back with ${action} into a stale parent entry whose switch is off`, async () => {
          FeatureFlags.ultra = false;
          mockOwnSession = true;
          open();
          const unmount = await renderFromUltra();
          expect(mockKycCalls).toHaveBeenLastCalledWith(expect.objectContaining({ returnTo: 'home' }));
          await click(action, page('Verify identity'));
          expect(mockNavigate).not.toHaveBeenCalledWith(-1);
          expect(mockNavigate).toHaveBeenLastCalledWith(
            { pathname: '/wallet' },
            { replace: true, clearParams: ['return'] },
          );
          expect(pathname()).toBe('/wallet');
          unmount();
        });

        it(`walks back with ${action} into the parent entry while its switch is on`, async () => {
          FeatureFlags.ultra = true;
          mockOwnSession = true;
          open();
          const unmount = await renderFromUltra();
          await click(action, page('Verify identity'));
          expect(mockNavigate).toHaveBeenLastCalledWith(-1);
          expect(pathname()).toBe('/wallet/ultra');
          unmount();
        });
      }
    });
  });

  // /wallet/swap: the swap through DFX. It has no switch of the app: only wallet-api's feature `dfxSwap` and its pairs
  // decide whether the entry and the page exist; without them nothing is asked, neither of wallet-api nor of the DFX API.
  describe('the swap page (feature dfxSwap of wallet-api)', () => {
    const REGISTRY = {
      networks: [
        { id: 'Bitcoin', name: 'Bitcoin' },
        { id: 'Spark', name: 'Spark' },
      ],
      assets: [
        { id: 'Bitcoin:BTC', symbol: 'BTC', decimals: 8 },
        { id: 'Spark:BTC', symbol: 'BTC', decimals: 8 },
      ],
    };
    // The wallet pays a swap from its Bitcoin; DFX pays out to its Spark address (the Lightning balance).
    const PAIRS = {
      sources: [{ assetId: 'Bitcoin:BTC', networkId: 'Bitcoin', dfxAssetId: 1, payment: 'bitcoin' }],
      targets: [{ assetId: 'Spark:BTC', networkId: 'Spark', dfxAssetId: 3, login: 'spark' }],
    };
    const PAIR = {
      source: { id: 'Bitcoin:BTC@Bitcoin', symbol: 'BTC', network: 'Bitcoin', decimals: 8, dfxAssetId: 1 },
      target: { id: 'Spark:BTC@Spark', symbol: 'BTC', network: 'Spark', decimals: 8, dfxAssetId: 3 },
      payment: 'bitcoin',
      login: 'spark',
    };
    const REQUEST = { sourceAssetId: 2, targetAssetId: 1, amount: 0.01, login: 'bitcoin' as const };
    const PASSWORD_LOCK = { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>;
    const KINDS: [string, Partial<OpenPasskey>][] = [
      ['a PRF wallet', {}],
      ['a password wallet', { password: PASSWORD_LOCK }],
      [
        'an e-mail and password account',
        { credentialId: undefined, password: PASSWORD_LOCK, email: { address: 'person@example.com' } },
      ],
    ];
    const swapCode = jest.fn();
    const mockSwapCalls = jest.fn();
    function mockSwap(actions: WalletSwapActions): JSX.Element {
      mockSwapCalls(actions);
      return (
        <div data-testid="wallet-swap">
          <button type="button" onClick={() => void actions.order(REQUEST)}>
            Place order
          </button>
          <button type="button" onClick={actions.onDone}>
            Swap done
          </button>
          <button type="button" disabled={!actions.onVerify} onClick={actions.onVerify}>
            Verify
          </button>
          <button type="button" onClick={() => actions.onBusy(true)}>
            Start payment
          </button>
          <button type="button" onClick={() => actions.onBusy(false)}>
            End payment
          </button>
        </div>
      );
    }
    const offer = (features: unknown) =>
      mockGetConfig.mockResolvedValue({
        networks: NETWORKS_ALL,
        families: { bitcoin: true, evm: false, spark: true },
        ...(features === undefined ? {} : { features }),
      });
    const mainnet = (patch: Partial<OpenPasskey> = {}) => open(ring(), { bitcoinNetwork: 'mainnet', ...patch });
    const show = async (path = '/wallet/swap') => {
      const view = await renderDesk({ swap: mockSwap, swapCode }, path);
      await act(async () => undefined);
      return view;
    };
    const entry = () => screen.queryByTestId('passkey-swap-entry');
    const kycPage = FeatureFlags.walletKyc;

    beforeEach(() => {
      FeatureFlags.walletKyc = true;
      swapCode.mockReset();
      mockSwapCalls.mockReset();
      mockSwapOrder.mockReset().mockResolvedValue({ id: 5 });
      mockSwapRoutes.mockReset();
      mockSwapAssets.mockReset().mockResolvedValue(PAIRS);
      mockSwapRegistry.mockReset().mockResolvedValue(REGISTRY);
      offer({ dfxSwap: true, assetList: true });
    });
    afterEach(() => {
      FeatureFlags.walletKyc = kycPage;
    });

    // No entry, the route leads to the wallet home, and the DFX API hears nothing. `code`: how often the code of the page
    // was requested: once where the wallet asked wallet-api for the pairs (the code loads beside that request), never
    // where it did not ask.
    async function expectNoSwap(code = 0): Promise<void> {
      const home = await show('/wallet');
      expect(totalButton()).toBeInTheDocument();
      expect(entry()).not.toBeInTheDocument();
      home.unmount();
      await show();
      expect(pathname()).toBe('/wallet');
      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet', { replace: true });
      expect(entry()).not.toBeInTheDocument();
      expect(mockSwapCalls).not.toHaveBeenCalled();
      expect(swapCode).toHaveBeenCalledTimes(code);
      expect(mockConnect).not.toHaveBeenCalled();
      expect(mockSwapOrder).not.toHaveBeenCalled();
    }

    it.each([
      ['the feature is off', { dfxSwap: false, assetList: true }],
      ['the feature is absent', { history: true, assetList: true }],
      ['the feature is no switch', { dfxSwap: 'true', assetList: true }],
      ['wallet-api names no feature', undefined],
      // The swap does not depend on `assetList` silently: without the asset registry no pair has a name, so there is none.
      ['the feature is on and assetList is off', { dfxSwap: true, assetList: false }],
      ['the feature is on and assetList is absent', { dfxSwap: true }],
    ])('does not exist and asks nothing while %s', async (_, features) => {
      offer(features);
      mainnet();
      await expectNoSwap();
      expect(mockSwapRoutes).not.toHaveBeenCalled();
    });

    it.each([
      ['names no pair', () => mockSwapAssets.mockResolvedValue({ sources: [], targets: [] })],
      [
        'names only a way this wallet cannot pay',
        () => mockSwapAssets.mockResolvedValue({ ...PAIRS, sources: [{ ...PAIRS.sources[0], payment: 'evm' }] }),
      ],
      ['gives no answer', () => mockSwapAssets.mockRejectedValue(new Error('offline'))],
      ['has no asset registry', () => mockSwapRegistry.mockRejectedValue(new Error('WalletFeatureDisabled'))],
    ])('does not exist while the feature is on and wallet-api %s', async (_, answer) => {
      answer();
      mainnet();
      await expectNoSwap(1);
    });

    // The one pair the wallet pays goes from Bitcoin into the Lightning balance, which the wallet receives over Spark.
    it('does not exist while Spark is not offered', async () => {
      mockGetConfig.mockResolvedValue({
        networks: { ...NETWORKS_ALL, Spark: false },
        families: { bitcoin: true, evm: false, spark: true },
        features: { dfxSwap: true, assetList: true },
      });
      mainnet();
      await expectNoSwap(1);
    });

    it.each(KINDS)('opens from the home and shows the swap over the own DFX sign-in with %s', async (_, patch) => {
      const session = mainnet(patch);
      await show('/wallet');
      expect(entry()).toHaveTextContent('Exchange one asset for another');
      // The home alone signs in nowhere and requests no code of the page.
      expect(mockConnect).not.toHaveBeenCalled();
      expect(swapCode).not.toHaveBeenCalled();
      expect(mockSwapAssets).toHaveBeenCalledTimes(1);

      await click(/^Swap/, entry() as HTMLElement);
      expect(pathname()).toBe('/wallet/swap');
      await act(async () => undefined);
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(swapCode).toHaveBeenCalledTimes(1);
      expect(within(page('Swap')).getByTestId('wallet-swap')).toBeInTheDocument();
      expect(mockSwapCalls).toHaveBeenLastCalledWith(expect.objectContaining({ pairs: [PAIR] }));

      // The one call to the DFX API goes over the keys of this wallet.
      expect(mockSwapOrder).not.toHaveBeenCalled();
      await click('Place order');
      expect(mockSwapOrder.mock.calls).toEqual([[session.keys, REQUEST]]);
      await click('Swap done');
      expect(pathname()).toBe('/wallet');
    });

    it('requests its code beside the request for the pairs on a direct visit, and signs in only for a pair', async () => {
      let answer: (value: unknown) => void = () => undefined;
      mockSwapAssets.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      let signedIn: () => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            signedIn = () => {
              mockOwnSession = true;
              resolve();
            };
          }),
      );
      mainnet();
      await show();
      expect(pathname()).toBe('/wallet/swap');
      expect(page('Swap')).toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();
      // The pairs are not answered yet: the code is on its way beside them, the sign-in and the page are not.
      expect(mockSwapAssets).toHaveBeenCalledTimes(1);
      expect(swapCode).toHaveBeenCalledTimes(1);
      expect(mockSwapCalls).not.toHaveBeenCalled();

      await act(async () => answer(PAIRS));
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(swapCode).toHaveBeenCalledTimes(1);
      expect(mockSwapCalls).not.toHaveBeenCalled();
      await act(async () => signedIn());
      expect(within(page('Swap')).getByTestId('wallet-swap')).toBeInTheDocument();
    });

    it('shows a failed sign-in in place, with Try again', async () => {
      mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
      mainnet();
      await show();
      expect(within(page('Swap')).getByRole('alert')).toHaveTextContent('DFX could not be reached');
      expect(pathname()).toBe('/wallet/swap');
      await click('Try again', page('Swap'));
      expect(mockConnect).toHaveBeenCalledTimes(2);
      expect(within(page('Swap')).getByTestId('wallet-swap')).toBeInTheDocument();
    });

    it('opens the verification with the swap as its return target, unless the KYC page is switched off', async () => {
      mockOwnSession = true;
      mainnet();
      const view = await show();
      await click('Verify');
      expect(mockNavigate).toHaveBeenLastCalledWith(
        { pathname: '/wallet/kyc', search: '?return=swap' },
        { state: { walletParent: '/wallet/swap' } },
      );
      view.unmount();

      FeatureFlags.walletKyc = false;
      await show();
      expect(screen.getByRole('button', { name: 'Verify' })).toBeDisabled();
    });

    it('holds Back while the swap runs a payment, and keeps the page when its pairs go away meanwhile', async () => {
      mockOwnSession = true;
      mainnet();
      await show();
      await click('Start payment');
      expect(within(page('Swap')).getByRole('button', { name: 'Back' })).toBeDisabled();
      await click('End payment');
      expect(within(page('Swap')).getByRole('button', { name: 'Back' })).toBeEnabled();
      expect(pathname()).toBe('/wallet/swap');
    });

    it('shows a signed payment that still has to be submitted also without a pair', async () => {
      offer({ dfxSwap: false });
      const session = mainnet({ token: 'kept-swap' });
      keepSwapPayment(session, { failure: new Error('submit') });
      try {
        await show();
        expect(pathname()).toBe('/wallet/swap');
        expect(mockConnect).toHaveBeenCalledTimes(1);
        expect(mockSwapCalls).toHaveBeenLastCalledWith(expect.objectContaining({ pairs: [] }));
        expect(mockSwapRoutes).not.toHaveBeenCalled();
      } finally {
        dropKeptSwapPayment(session);
      }
    });

    it('frames nothing on a page that got no swap', async () => {
      mockOwnSession = true;
      mainnet();
      await renderDesk({}, '/wallet/swap');
      await act(async () => undefined);
      expect(page('Swap')).toBeInTheDocument();
      expect(screen.queryByTestId('wallet-swap')).not.toBeInTheDocument();
    });
  });

  it('omits the send balance until the Bitcoin account has loaded', async () => {
    let release: () => void = () => undefined;
    mockGetAccount.mockImplementation(
      (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) =>
        new Promise((resolve) => {
          release = () => resolve(account(0)(body));
        }),
    );
    open();
    await renderDesk({}, '/wallet/send');
    await waitFor(() => expect(screen.getByTestId('send-panel')).toBeInTheDocument());
    const pending = mockSendPanel.mock.calls.at(-1)?.[0] as { availableSats?: string };
    expect(pending.availableSats).toBeUndefined();
    await act(async () => {
      release();
    });
    await waitFor(() => {
      const loaded = mockSendPanel.mock.calls.at(-1)?.[0] as { availableSats?: string };
      expect(loaded.availableSats).toBe('15000');
    });
  });

  it('keeps the QR page on screen while sign-in waits and drops a late answer after Back', async () => {
    let finish: () => void = () => undefined;
    let fail: (error: Error) => void = () => undefined;
    mockConnect.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    open();
    await renderDesk();
    await click('Receive');
    const receive = page('Receive');
    const buy = within(receive).getByRole('button', { name: 'Bank purchase' });
    await act(async () => {
      fireEvent.click(buy);
      fireEvent.click(buy);
    });
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(pathname()).toBe('/wallet/receive');
    expect(screen.getByTestId('receive-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('dfx-spinner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-handoff-spinner')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Receive' })).toBeInTheDocument();
    expect(screen.queryByText('Connecting to your DFX account…')).not.toBeInTheDocument();
    expect(buy).toBeDisabled();

    await browse(-1);
    expect(pathname()).toBe('/wallet');
    await act(async () => finish());
    expect(pathname()).toBe('/wallet');
    expect(mockNavigate).not.toHaveBeenCalledWith('/buy');
    expect(mockNavigate).not.toHaveBeenCalledWith('/buy', expect.anything());
    expect(mockNavigate).not.toHaveBeenCalledWith('/wallet/buy', expect.anything());

    mockConnect.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    await click('Send');
    await click('Bank account', page('Send'));
    expect(pathname()).toBe('/wallet/send');
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Send' })).toBeInTheDocument();
    expect(screen.queryByTestId('dfx-spinner')).not.toBeInTheDocument();
    await browse(-1);
    await act(async () => fail(new Error('Signature rejected')));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(pathname()).toBe('/wallet');
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell');
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell', expect.anything());
  });

  describe('switch walletBuyFlow', () => {
    const original = FeatureFlags.walletBuyFlow;

    afterEach(() => {
      FeatureFlags.walletBuyFlow = original;
    });

    // Which page is fitted is the predicate the slot hands in (fitsTrade, walletTradeFits of wallet-trade.tsx, which
    // checks walletTradePages and walletBuyFlow); the desk asks it for the page it shows.
    it('fits the page the trade slot names, and only that one', async () => {
      const fitsTrade = jest.fn((page: string) => page === 'buy');
      open();
      await renderDesk({ fitsTrade }, '/wallet/buy');
      expect(fitsTrade).toHaveBeenLastCalledWith('buy');
      expect(page('Buy').closest('main')).toHaveClass('passkey-fit-main');
      expect(page('Buy').closest('main')).not.toHaveClass('pb-10');
      // Back of the buy page is the round button with its ring.
      expect(page('Buy').querySelector('button[data-ring]')).toHaveClass('rounded-full', 'h-10', 'w-10');
      await browse('/wallet/sell');
      expect(fitsTrade).toHaveBeenLastCalledWith('sell');
      expect(page('Sell').closest('main')).not.toHaveClass('passkey-fit-main');
    });

    // Both switches of the predicate on (walletTradePages by the file's beforeEach): without the slot nothing is fitted.
    it('fits no page without the predicate of the slot', async () => {
      FeatureFlags.walletTradePages = true;
      FeatureFlags.walletBuyFlow = true;
      open();
      await renderDesk({ fitsTrade: undefined }, '/wallet/buy');
      expect(page('Buy').closest('main')).not.toHaveClass('passkey-fit-main');
    });

    // The DFX sign-in states of a trade page (waiting, failed with Try again, locked) go through the frame slot
    // (tradeFrame, WalletTradeFrameSlot), which comes from outside the wallet folder (walletTradeFrame of
    // wallet-trade.tsx, whose own test checks that it is the FitScreen of the buy). A page the slot does not frame shows
    // them as they are.
    it('hands the sign-in states of a trade page to the frame slot, and shows them as they are where it frames none', async () => {
      const tradeFrame = jest.fn<ReturnType<WalletTradeFrameSlot>, Parameters<WalletTradeFrameSlot>>((kind, frame) =>
        kind === 'buy' ? (
          <div data-testid="trade-frame" data-frame-id={frame.testId}>
            {frame.content}
            {frame.action ? (
              <button type="button" disabled={frame.action.disabled} onClick={frame.action.onClick}>
                {frame.action.label}
              </button>
            ) : null}
          </div>
        ) : undefined,
      );
      mockOwnSession = false;
      let fail: (error: Error) => void = () => undefined;
      mockConnect.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
      open();
      await renderDesk({ tradeFrame }, '/wallet/buy');
      await act(async () => undefined);

      // Waiting: the status inside the frame.
      expect(tradeFrame).toHaveBeenLastCalledWith('buy', {
        content: expect.anything(),
        waiting: 'Connecting to your DFX account…',
        testId: 'passkey-trade-pending-fit',
      });
      const framed = () => within(page('Buy')).getByTestId('trade-frame');
      expect(framed()).toHaveAttribute('data-frame-id', 'passkey-trade-pending-fit');
      expect(within(framed()).getByTestId('passkey-trade-pending')).toHaveTextContent(
        'Connecting to your DFX account…',
      );

      // Failed: the notice inside the frame and Try again as its action, which signs in once more.
      await act(async () => fail(new Error('Signature rejected')));
      expect(tradeFrame).toHaveBeenLastCalledWith('buy', {
        content: expect.anything(),
        action: { label: 'Try again', disabled: false, onClick: expect.any(Function) },
        testId: 'passkey-trade-dfx',
      });
      expect(framed()).toHaveAttribute('data-frame-id', 'passkey-trade-dfx');
      expect(within(framed()).getByRole('alert')).toHaveTextContent('DFX could not be reached');
      expect(screen.queryByTestId('passkey-trade-dfx')).not.toBeInTheDocument();
      expect(mockConnect).toHaveBeenCalledTimes(1);
      mockConnect.mockImplementationOnce(() => new Promise<void>(() => undefined));
      await click('Try again', framed());
      expect(mockConnect).toHaveBeenCalledTimes(2);

      // Locked: the note inside the frame, without an action.
      act(() => setOpenPasskey({ ...(getOpenPasskey() as OpenPasskey), keys: undefined }));
      // The locked ring reads the config again; the note shows once its answer is there.
      expect(await within(page('Buy')).findByRole('alert')).toHaveTextContent('Open your DFX Web Wallet first.');
      expect(tradeFrame).toHaveBeenLastCalledWith('buy', { content: expect.anything() });
      expect(within(framed()).getByRole('alert')).toHaveTextContent('Open your DFX Web Wallet first.');

      // Sell: the slot frames nothing, the note shows as it is.
      await browse('/wallet/sell');
      expect(tradeFrame).toHaveBeenLastCalledWith('sell', { content: expect.anything() });
      expect(screen.queryByTestId('trade-frame')).not.toBeInTheDocument();
      expect(within(page('Sell')).getByTestId('passkey-trade-locked')).toHaveTextContent(
        'Open your DFX Web Wallet first.',
      );
    });

    it('frames the bank purchase as before when the predicate names no page', async () => {
      open();
      await renderDesk({ fitsTrade: () => false }, '/wallet/buy');
      expect(page('Buy').closest('main')).not.toHaveClass('passkey-fit-main');
      expect(page('Buy').closest('main')).toHaveClass('pb-10');
      expect(page('Buy').querySelector('button[data-ring]')).toBeNull();
    });
  });

  it('signs a trade page reached directly in on unlock and keeps it in place', async () => {
    await renderDesk({}, '/wallet/buy');
    expect(screen.getByTestId('empty-desk')).toBeInTheDocument();
    expect(mockConnect).not.toHaveBeenCalled();

    const unlocked: { session?: OpenPasskey } = {};
    await act(async () => {
      unlocked.session = open();
    });
    await act(async () => undefined);
    expect(mockConnect).toHaveBeenCalledWith(unlocked.session?.keys, false);
    // A reload or deep link stays on the wallet's own page; nothing replaces it with the app's /buy.
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(pathname()).toBe('/wallet/buy');
    expect(within(page('Buy')).getByTestId('trade-buy')).toBeInTheDocument();

    // A page that is the wallet's own already signs in no second time.
    await browse('/wallet');
    await browse('/wallet/sell');
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(within(page('Sell')).getByTestId('trade-sell')).toBeInTheDocument();

    mockOwnSession = false;
    mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
    await browse('/wallet');
    await browse('/wallet/buy');
    const buy = page('Buy');
    expect(pathname()).toBe('/wallet/buy');
    expect(mockConnect).toHaveBeenCalledTimes(2);
    expect(within(buy).getByRole('alert')).toHaveTextContent('DFX could not be reached');
    expect(within(buy).getByRole('alert')).toHaveTextContent('Your wallet is fine. Try again in a moment.');
    expect(screen.queryByTestId('trade-buy')).not.toBeInTheDocument();
    // A failure is not retried on its own, only by the page's Try again.
    await act(async () => undefined);
    expect(mockConnect).toHaveBeenCalledTimes(2);
    mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
    await click('Try again', buy);
    expect(mockConnect).toHaveBeenCalledTimes(3);
    expect(within(page('Buy')).getByRole('alert')).toHaveTextContent('DFX could not be reached');
    await click('Back', page('Buy'));
    // The page was not opened from its parent, so Back replaces it with that parent.
    expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/receive', { replace: true });
    expect(pathname()).toBe('/wallet/receive');
  });

  it('does not open buy or sell for a locked ring or a passkey replaced during the click', async () => {
    open();
    await renderDesk();
    await click('Receive');
    act(() => setOpenPasskey({ ...(getOpenPasskey() as OpenPasskey), keys: undefined }));
    // The locked ring reads the config again; Bank purchase returns once it says that Bitcoin Onchain is offered.
    await within(page('Receive')).findByRole('button', { name: 'Bank purchase' });
    await click('Bank purchase', page('Receive'));
    expect(mockConnect).not.toHaveBeenCalled();
    expect(pathname()).toBe('/wallet/receive');
    expect(page('Receive')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Receive' })).toBeInTheDocument();

    // The same session unlocked again does not repeat a click that could not sign in.
    await act(async () => {
      open();
    });
    expect(mockConnect).not.toHaveBeenCalled();

    act(() => setOpenPasskey({ ...(getOpenPasskey() as OpenPasskey), keys: undefined }));
    await browse('/wallet/buy');
    expect(mockConnect).not.toHaveBeenCalled();
    expect(pathname()).toBe('/wallet/buy');
    // A ring without keys has nothing to sign in with: no form, no status to wait for, but a note what is missing.
    expect(within(page('Buy')).getByRole('alert')).toHaveTextContent('Open your DFX Web Wallet first.');
    expect(screen.queryByTestId('dfx-spinner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trade-buy')).not.toBeInTheDocument();
    expect(mockIsOwnSession).not.toHaveBeenCalledWith(undefined);

    await browse('/wallet');
    await act(async () => {
      open();
    });
    expect(mockConnect).not.toHaveBeenCalled();

    const replacement = ring();
    mockConnect.mockImplementationOnce(async () => {
      open(replacement, { token: 'replaced' });
    });
    await click('Send');
    await click('Bank account', page('Send'));
    await act(async () => undefined);
    // The answer belongs to the passkey that was replaced. The camera stays until a new click.
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(pathname()).toBe('/wallet/send');
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell');
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell', expect.anything());

    await click('Bank account', page('Send'));
    expect(mockConnect).toHaveBeenCalledTimes(2);
    expect(mockConnect).toHaveBeenLastCalledWith(replacement, false);
    expect(mockNavigate).toHaveBeenLastCalledWith(...tradeOpened('/wallet/sell', '/wallet/send'));
    expect(pathname()).toBe('/wallet/sell');
    expect(mockIsOwnSession).toHaveBeenLastCalledWith(replacement);
  });

  it('closes an open settings sheet when browser navigation leaves /wallet', async () => {
    open();
    await renderDesk();
    await click('Settings');
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    await browse('/wallet/receive');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(page('Receive')).toBeInTheDocument();
  });

  it("shows wallet-api's sentence for a refused account answer, never its code, on login and on Reload data", async () => {
    // The ApiException of @dfx.swiss/core for a wallet-api refusal: its message is the code.
    const refusal = (code: string, userMessage?: string) =>
      Object.assign(new Error(code), {
        statusCode: 429,
        code,
        ...(userMessage ? { userMessage, retryable: true } : {}),
      });
    const sentence = 'Your wallet was refreshed too often. Please try again in a minute.';
    mockGetAccount.mockRejectedValueOnce(refusal('AccountRateLimited', sentence));
    open();
    await renderDesk();
    expect(screen.getByRole('status')).toHaveTextContent(sentence);
    expect(screen.getByRole('status')).not.toHaveTextContent('AccountRateLimited');

    // Reload data: the same sentence in the settings note; an answer outside wallet-api's catalog gets the generic text.
    await click('Settings');
    mockGetAccount.mockRejectedValueOnce(refusal('AccountRateLimited', sentence));
    await click('Reload data');
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    await waitFor(() => expect(dialog).toHaveTextContent(sentence));
    expect(dialog).not.toHaveTextContent('AccountRateLimited');
    mockGetAccount.mockRejectedValueOnce(refusal('BadRequest'));
    await click('Reload data');
    await waitFor(() =>
      expect(dialog).toHaveTextContent('Something went wrong. Your bitcoin is safe. Please try again.'),
    );
    expect(dialog).not.toHaveTextContent('BadRequest');
  });

  it('shows a load failure as a toast on a subpage too', async () => {
    mockGetConfig.mockRejectedValueOnce({ statusCode: 502, message: 'config offline' });
    open();
    await renderDesk({}, '/wallet/receive');
    expect(screen.getByRole('status')).toHaveTextContent('The wallet service cannot be reached right now.');
  });

  it('wires the send panel to wallet-api fees and the SDK send, then reloads the account', async () => {
    open();
    await renderDesk();
    await click('Send');
    expect(pathname()).toBe('/wallet/send');
    expect(page('Send')).toBeInTheDocument();
    const props = mockSendPanel.mock.calls.at(-1)?.[0] as {
      loadFees: () => Promise<unknown>;
      send: (input: unknown, confirm: (review: unknown) => Promise<boolean>) => Promise<unknown>;
      onDone: () => void;
    };
    mockGetFees.mockResolvedValue({ rates: { fast: 3, normal: 2, slow: 1 } });
    await expect(props.loadFees()).resolves.toEqual({ rates: { fast: 3, normal: 2, slow: 1 } });
    expect(mockGetFees).toHaveBeenCalledWith('BitcoinRegtest');

    const confirm = jest.fn(async () => true);
    mockPasskeySend.mockImplementation(async (_input: unknown, check: ReviewCheck) => {
      await check(
        {
          prepare: { destination: 'server-d', amount: 9, fee: 9, feeRate: 2, change: 9 },
          // BitcoinPsbtSummary: inputs 642 sats, fee 141 sats; 1 sat to the destination leaves 500 change.
          summary: {
            network: 'regtest',
            inputs: [
              { txid: 'a', vout: 0, amount: BigInt(400), path: "m/84'/1'/0'/0/0" },
              { txid: 'b', vout: 1, amount: BigInt(242), path: "m/84'/1'/0'/0/1" },
            ],
            // Two P2WPKH outputs; the review sizes them by address type only.
            outputs: [
              { address: PAY, amount: BigInt(1) },
              { address: CHANGE, amount: BigInt(500) },
            ],
            fee: BigInt(141),
          },
        },
        CHANGE,
      );
      return { txid: 'tx' };
    });
    mockGetAccount.mockClear();
    let sent: unknown;
    await act(async () => {
      sent = await props.send({ destination: PAY, amount: '1', feeRate: 'normal' }, confirm);
    });
    expect(sent).toEqual({ txid: 'tx' });
    // The confirm screen gets the verified request and PSBT. The fee rate is the PSBT's own, not the
    // prepare response's 2 sat/vB: 141 sats over the 209 vB of two P2WPKH inputs and two P2WPKH outputs.
    expect(confirm).toHaveBeenCalledWith({
      destination: PAY,
      amount: '1',
      fee: '141',
      feeRate: '0.7',
      change: '500',
    });
    expect(mockGetAccount).toHaveBeenCalled();

    // A reload that fails after the payment neither turns the sent payment into an error nor shows a toast.
    mockGetConfig.mockRejectedValueOnce(new Error('config offline'));
    mockPasskeySend.mockImplementation(async () => ({ txid: 'tx1' }));
    let resent: unknown;
    await act(async () => {
      resent = await props.send({ destination: 'd', amount: '1', feeRate: 'normal' }, confirm);
    });
    await act(async () => undefined);
    expect(resent).toEqual({ txid: 'tx1' });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    mockGetAccount.mockClear();
    mockPasskeySend.mockImplementation(async () => {
      setOpenPasskey(undefined);
      return { txid: 'tx2' };
    });
    await act(async () => {
      await props.send({ destination: 'd', amount: '1', feeRate: 'normal' }, confirm);
    });
    expect(mockGetAccount).not.toHaveBeenCalled();
    await act(async () => props.onDone());
    expect(pathname()).toBe('/wallet');
  });

  // The row a submit read after a refusal by the network (checkedSubmit) is known when the send settles.
  it('announces a payment the network refused after its submit with its open outcome, never as sent', async () => {
    let finish: (result: { txid: string }) => void = () => undefined;
    mockPasskeySend.mockImplementation(async (_input: unknown, check: ReviewCheck) => {
      await Promise.resolve();
      await check(preparedPayment(), CHANGE);
      return new Promise((resolve) => (finish = resolve));
    });
    open(ring());
    await renderDesk({}, '/wallet/send/address');
    const initial = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    let first!: Promise<{ txid: string }>;
    await act(async () => {
      first = initial.send({ destination: PAY, amount: '1', feeRate: 'fast' }, async () => true);
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(within(page('Send Bitcoin to an address')).getByRole('button', { name: 'Back' })).toBeDisabled(),
    );
    await browse('/wallet');

    keepSubmittedPayment(getOpenPasskey(), { txid: 'open-tx', status: 'rejected', broadcastAt: null } as never);
    try {
      await act(async () => finish({ txid: 'open-tx' }));
      await expect(first).resolves.toEqual({ txid: 'open-tx' });
      expect(screen.getByRole('status')).toHaveTextContent('Payment sent, outcome open');
      expect(screen.queryByText(/Sent: open-tx/)).not.toBeInTheDocument();
    } finally {
      dropSubmittedPayment('open-tx');
    }
  });

  it('keeps a confirmed payment across navigation, blocks another send and restores its result', async () => {
    let finish: (result: { txid: string }) => void = () => undefined;
    const secondConfirm = jest.fn(async () => true);
    mockPasskeySend.mockImplementation(async (_input: unknown, check: ReviewCheck) => {
      // Match the real sender's asynchronous preparation before it requests review.
      await Promise.resolve();
      await check(preparedPayment(), CHANGE);
      return new Promise((resolve) => (finish = resolve));
    });
    const keys = ring();
    open(keys);
    await renderDesk({}, '/wallet/send/address');
    const initial = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    const confirmedInput = { destination: PAY, amount: '1', feeRate: 'fast' };
    let first!: Promise<{ txid: string }>;
    await act(async () => {
      first = initial.send(confirmedInput, async () => true);
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(within(page('Send Bitcoin to an address')).getByRole('button', { name: 'Back' })).toBeDisabled(),
    );
    const running = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    expect(running.progress?.status).toBe('submitting');
    expect(running.progress?.input).toEqual(confirmedInput);
    const duplicate = running.send({ destination: 'second', amount: '2', feeRate: 'fast' }, secondConfirm);
    expect(mockPasskeySend).toHaveBeenCalledTimes(1);
    expect(secondConfirm).not.toHaveBeenCalled();
    expect(within(page('Send Bitcoin to an address')).getByRole('button', { name: 'Bank account' })).toBeDisabled();

    await browse('/wallet/send');
    expect(within(page('Send')).getByRole('button', { name: 'Back' })).toBeDisabled();
    await browse('/wallet/sell');
    expect(pathname()).toBe('/wallet/sell');
    // The confirmed send holds the passkey: the sell page keeps its Back held and does not sign in yet.
    expect(within(page('Sell')).getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.queryByTestId('trade-sell')).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell');
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell', expect.anything());
    expect(mockConnect).not.toHaveBeenCalled();

    await browse('/wallet');
    // Browser Back lands on the wallet while the confirmed send is still outstanding.
    // A disabled Settings control does not open, so it cannot wipe the ring or revoke the session.
    expect(screen.getByRole('button', { name: 'Settings' })).toBeDisabled();
    await click('Settings');
    expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
    expect(keys.wipe).not.toHaveBeenCalled();
    expect(mockClient.revoke).not.toHaveBeenCalled();
    expect(getOpenPasskey()).toMatchObject({ token: 'wallet-token' });

    await act(async () => finish({ txid: 'kept-tx' }));
    await expect(first).resolves.toEqual({ txid: 'kept-tx' });
    await expect(duplicate).resolves.toEqual({ txid: 'kept-tx' });
    expect(screen.getByRole('status')).toHaveTextContent('Sent: kept-tx');
    expect(screen.getByRole('button', { name: 'Settings' })).toBeEnabled();
    await click('Settings');
    const settingsAfterSend = screen.getByRole('dialog', { name: 'Settings' });
    await click('Danger zone', settingsAfterSend);
    expect(within(settingsAfterSend).getByRole('button', { name: 'Use another passkey' })).toBeEnabled();
    expect(within(settingsAfterSend).getByRole('button', { name: 'Block passkey' })).toBeEnabled();

    await browse('/wallet/send/address');
    const restored = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    expect(restored.progress?.status).toBe('done');
    expect(restored.progress?.input).toEqual(confirmedInput);
    expect(restored.progress?.result).toEqual({ txid: 'kept-tx' });

    await browse('/wallet/sell');
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(pathname()).toBe('/wallet/sell');
    expect(within(page('Sell')).getByTestId('trade-sell')).toBeInTheDocument();
  });

  it.each([
    ['sell', '/wallet/sell', 'Sell'],
    ['buy', '/wallet/buy', 'Buy'],
  ] as const)(
    'holds connect, confirms a wallet send on the same desk, and signs %s in once the payment settles',
    async (kind, path, region) => {
      const { confirmations, finish } = installPendingSend();
      let finishConnect: () => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishConnect = resolve;
          }),
      );
      open();
      await renderDesk({}, '/wallet/send');
      const { send } = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
      // Paste/entry is waiting on review while the bank control is still enabled, so the confirmation
      // began before sign-in paints busy.
      expect(within(page('Send')).getByRole('button', { name: 'Bank account' })).toBeEnabled();
      const payment = send(
        { destination: PAY, amount: '1', feeRate: 'fast' },
        () => new Promise((resolve) => confirmations.push(resolve)),
      );
      await waitFor(() => expect(confirmations).toHaveLength(1));
      expect(within(page('Send')).getByRole('button', { name: 'Bank account' })).toBeEnabled();

      await browse(path);
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(pathname()).toBe(path);
      expect(within(page(region)).getByRole('status')).toHaveTextContent('Connecting to your DFX account…');
      expect(screen.queryByTestId(`trade-${kind}`)).not.toBeInTheDocument();

      await act(async () => {
        confirmations[0](true);
        await Promise.resolve();
      });
      await act(async () => finishConnect());
      // The sign-in ended while the confirmed payment holds the passkey: no form, Back held, no second sign-in.
      expect(pathname()).toBe(path);
      expect(screen.queryByTestId(`trade-${kind}`)).not.toBeInTheDocument();
      expect(within(page(region)).getByRole('button', { name: 'Back' })).toBeDisabled();
      expect(mockConnect).toHaveBeenCalledTimes(1);

      await act(async () => {
        finish({ txid: 'settled-tx' });
        await payment;
      });
      // Settling lets the page sign in again on its own, in place.
      await waitFor(() => expect(mockConnect).toHaveBeenCalledTimes(2));
      expect(pathname()).toBe(path);
      expect(within(page(region)).getByTestId(`trade-${kind}`)).toBeInTheDocument();
      expect(within(page(region)).getByRole('button', { name: 'Back' })).toBeEnabled();
      expect(mockNavigate).not.toHaveBeenCalled();
    },
  );

  it('holds connect from the bank tile, queues a wallet send, and opens sell only after it settles', async () => {
    const confirmations: Array<(accepted: boolean) => void> = [];
    let finishConnect: () => void = () => undefined;
    let finishPay: (result: { txid: string }) => void = () => undefined;
    mockPasskeySend.mockImplementation(async (_input: unknown, check: ReviewCheck) => {
      await Promise.resolve();
      const accepted = await check(preparedPayment(), CHANGE);
      if (!accepted) return { txid: 'declined' };
      return new Promise((resolve) => {
        finishPay = resolve;
      });
    });
    mockConnect.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishConnect = resolve;
        }),
    );
    open();
    await renderDesk({}, '/wallet/send');
    const camera = page('Send');
    expect(within(camera).getByRole('button', { name: 'Bank account' })).toBeEnabled();

    await click('Bank account', camera);
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(pathname()).toBe('/wallet/send');
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell');
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell', expect.anything());

    const { send } = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    const payment = send(
      { destination: PAY, amount: '1', feeRate: 'fast' },
      () => new Promise((resolve) => confirmations.push(resolve)),
    );
    await waitFor(() => expect(confirmations).toHaveLength(1));
    await act(async () => {
      confirmations[0](true);
      await Promise.resolve();
    });
    await act(async () => finishConnect());
    expect(pathname()).toBe('/wallet/send');
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell');
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell', expect.anything());
    expect(mockConnect).toHaveBeenCalledTimes(1);

    await act(async () => {
      finishPay({ txid: 'settled-tx' });
      await payment;
    });
    expect(within(page('Send')).getByRole('button', { name: 'Bank account' })).toBeEnabled();
    await click('Bank account', page('Send'));
    expect(mockConnect).toHaveBeenCalledTimes(2);
    expect(mockNavigate).toHaveBeenLastCalledWith(...tradeOpened('/wallet/sell', '/wallet/send'));
    expect(pathname()).toBe('/wallet/sell');
  });

  it('holds connect from the bank tile, queues a wallet send, and opens buy only after it settles', async () => {
    const { confirmations, finish } = installPendingSend();
    let finishConnect: () => void = () => undefined;
    mockConnect.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishConnect = resolve;
        }),
    );
    open();
    await renderDesk({}, '/wallet/send');
    const { send } = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    const payment = send(
      { destination: PAY, amount: '1', feeRate: 'fast' },
      () => new Promise((resolve) => confirmations.push(resolve)),
    );
    await waitFor(() => expect(confirmations).toHaveLength(1));

    await browse('/wallet/receive');
    await click('Bank purchase', page('Receive'));
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(pathname()).toBe('/wallet/receive');
    expect(screen.getByTestId('receive-panel')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith('/buy');
    expect(mockNavigate).not.toHaveBeenCalledWith('/buy', expect.anything());

    await act(async () => {
      confirmations[0](true);
      await Promise.resolve();
    });
    expect(within(page('Receive')).getByRole('button', { name: 'Bank purchase' })).toBeDisabled();
    await click('Bank purchase', page('Receive'));
    expect(mockConnect).toHaveBeenCalledTimes(1);
    await act(async () => finishConnect());
    expect(pathname()).toBe('/wallet/receive');
    expect(screen.getByTestId('receive-panel')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith('/buy');
    expect(mockNavigate).not.toHaveBeenCalledWith('/buy', expect.anything());
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(within(page('Receive')).getByRole('button', { name: 'Bank purchase' })).toBeDisabled();

    await act(async () => {
      finish({ txid: 'settled-tx' });
      await payment;
    });
    expect(within(page('Receive')).getByRole('button', { name: 'Bank purchase' })).toBeEnabled();
    await click('Bank purchase', page('Receive'));
    expect(mockConnect).toHaveBeenCalledTimes(2);
    expect(mockNavigate).toHaveBeenLastCalledWith(...tradeOpened('/wallet/buy', '/wallet/receive'));
    expect(pathname()).toBe('/wallet/buy');
  });

  it('prepares again after a declined review and confirms the new fee choice', async () => {
    const confirmations: Array<(accepted: boolean) => void> = [];
    let finishDeclined: () => void = () => undefined;
    let finishConfirmed: () => void = () => undefined;
    const declinedResult = new Promise<{ txid: string }>((resolve) => {
      finishDeclined = () => resolve({ txid: 'declined' });
    });
    const confirmedResult = new Promise<{ txid: string }>((resolve) => {
      finishConfirmed = () => resolve({ txid: 'sent' });
    });
    mockPasskeySend
      .mockImplementationOnce(async (_input: unknown, check: ReviewCheck) => {
        // Match the real sender's asynchronous preparation before it requests review.
        await Promise.resolve();
        await check(preparedPayment(), CHANGE);
        return declinedResult;
      })
      .mockImplementationOnce(async (_input: unknown, check: ReviewCheck) => {
        // Match the real sender's asynchronous preparation before it requests review.
        await Promise.resolve();
        await check(preparedPayment(), CHANGE);
        return confirmedResult;
      });
    open();
    await renderDesk({}, '/wallet/send/address');
    const { send } = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    const first = send(
      { destination: PAY, amount: '1', feeRate: 'normal' },
      () => new Promise((resolve) => confirmations.push(resolve)),
    );
    await waitFor(() => expect(confirmations).toHaveLength(1));
    confirmations[0](false);

    const secondConfirm = jest.fn(async () => true);
    const second = send({ destination: PAY, amount: '1', feeRate: 'fast' }, secondConfirm);
    await waitFor(() => expect(secondConfirm).toHaveBeenCalledTimes(1));
    expect(mockPasskeySend).toHaveBeenNthCalledWith(
      1,
      { destination: PAY, amount: '1', feeRate: 'normal' },
      expect.any(Function),
    );
    expect(mockPasskeySend).toHaveBeenNthCalledWith(
      2,
      { destination: PAY, amount: '1', feeRate: 'fast' },
      expect.any(Function),
    );

    await act(async () => finishDeclined());
    await expect(first).resolves.toEqual({ txid: 'declined' });
    const duplicateConfirm = jest.fn(async () => true);
    const duplicate = send({ destination: 'second', amount: '2', feeRate: 'slow' }, duplicateConfirm);
    expect(mockPasskeySend).toHaveBeenCalledTimes(2);
    expect(duplicateConfirm).not.toHaveBeenCalled();

    await act(async () => finishConfirmed());
    await expect(second).resolves.toEqual({ txid: 'sent' });
    await expect(duplicate).resolves.toEqual({ txid: 'sent' });
  });

  it('restores a confirmed payment error after the send page was left', async () => {
    let fail: (error: Error) => void = () => undefined;
    mockPasskeySend.mockImplementation(async (_input: unknown, check: ReviewCheck) => {
      await check(preparedPayment(), CHANGE);
      return new Promise((_resolve, reject) => (fail = reject));
    });
    open();
    await renderDesk({}, '/wallet/send/address');
    const initial = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    let payment!: Promise<unknown>;
    await act(async () => {
      payment = initial.send({ destination: PAY, amount: '1', feeRate: 'normal' }, async () => true);
      await Promise.resolve();
    });
    await browse('/wallet');
    const rejection = expect(payment).rejects.toThrow('BroadcastFailed');
    await act(async () =>
      fail(Object.assign(new Error('BroadcastFailed'), { statusCode: 502, code: 'BroadcastFailed' })),
    );
    await rejection;
    expect(screen.getByRole('status')).toHaveTextContent('The payment was not sent. Please start it again.');

    await browse('/wallet/send/address');
    const restored = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    expect(restored.progress).toMatchObject({
      status: 'failed',
      input: { destination: PAY, amount: '1', feeRate: 'normal' },
      error: 'The payment was not sent. Please start it again.',
    });
  });

  it('tells the send page that a confirmed payment ended before it was sent, so the page prepares it again', async () => {
    const ended = Object.assign(new Error('PrepareExpired'), { statusCode: 410, code: 'PrepareExpired' });
    mockPasskeySend.mockImplementation(async (_input: unknown, check: ReviewCheck) => {
      await check(preparedPayment(), CHANGE);
      throw ended;
    });
    open();
    await renderDesk({}, '/wallet/send/address');
    const props = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    await act(async () => {
      await expect(props.send({ destination: PAY, amount: '1', feeRate: 'normal' }, async () => true)).rejects.toBe(
        ended,
      );
    });
    expect(getDeskSend()).toMatchObject({ progress: { status: 'failed', ended: true } });
  });

  it('submits a kept signed payment again through the send slot and never prepares a second one', async () => {
    const failure = Object.assign(new Error('submit failed'), { code: 'submit-unknown', prepared: {}, signed: {} });
    mockPasskeySend.mockImplementation(async (_input: unknown, check: ReviewCheck) => {
      await check(preparedPayment(), CHANGE);
      throw failure;
    });
    open();
    await renderDesk({}, '/wallet/send/address');
    const props = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    const input = { destination: PAY, amount: '1', feeRate: 'normal' };
    await act(async () => {
      await expect(props.send(input, async () => true)).rejects.toBe(failure);
    });
    expect(getDeskSend()).toMatchObject({
      progress: { status: 'failed', input, error: 'The payment may have been sent.', failure },
    });
    const review = (getDeskSend()?.progress as { review: unknown }).review;

    // Back of the page leaves it. Send opens the kept payment again, never an empty or a filled form.
    await act(async () => (mockSendPanel.mock.calls.at(-1)?.[0] as unknown as { onLeave: () => void }).onLeave());
    expect(pathname()).toBe('/wallet/send');
    await browse('/wallet');
    await click('Send');
    expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress).toMatchObject({
      status: 'failed',
      failure,
    });

    // An attempt that fails on this device says nothing of the payment: it stays kept.
    mockPasskeyResubmit.mockRejectedValueOnce(new Error('Open your DFX Web Wallet first.'));
    await act(async () => {
      await expect(props.resubmit(failure, input, review)).rejects.toThrow('Open your DFX Web Wallet first.');
    });
    expect(getDeskSend()).toMatchObject({ progress: { status: 'failed', failure } });
    mockPasskeyResubmit.mockClear();

    let finish: (result: { txid: string }) => void = () => undefined;
    mockPasskeyResubmit.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const accountCalls = mockGetAccount.mock.calls.length;
    let retried!: Promise<unknown>;
    await act(async () => {
      retried = props.resubmit(failure, input, review);
      await Promise.resolve();
    });
    expect(mockPasskeyResubmit).toHaveBeenCalledWith(failure);
    expect(getDeskSend()).toMatchObject({
      operation: expect.any(Promise),
      progress: { status: 'submitting', input, review },
    });

    // While the resubmit holds the slot, another resubmit is refused and submits nothing.
    await act(async () => {
      await expect(props.resubmit(failure, input, review)).rejects.toThrow(
        'Another payment from this wallet is still being sent.',
      );
    });
    expect(mockPasskeyResubmit).toHaveBeenCalledTimes(1);

    // A failed wallet reload after the resubmit does not turn the sent payment into an error.
    mockGetAccount.mockRejectedValueOnce(new Error('wallet-api offline'));
    await act(async () => finish({ txid: 'resubmitted' }));
    await expect(retried).resolves.toEqual({ txid: 'resubmitted' });
    expect(getDeskSend()?.operation).toBeUndefined();
    expect(getDeskSend()).toMatchObject({
      progress: { status: 'done', input, review, result: { txid: 'resubmitted' } },
    });
    await waitFor(() => expect(mockGetAccount.mock.calls.length).toBeGreaterThan(accountCalls));
    expect(mockPasskeySend).toHaveBeenCalledTimes(1);
  });

  it('keeps a signed payment that may have been sent on Send during a sale and after it', async () => {
    const failure = Object.assign(new Error('submit failed'), { code: 'submit-unknown', prepared: {}, signed: {} });
    mockPasskeySend.mockImplementation(async (_input: unknown, check: ReviewCheck) => {
      await check(preparedPayment(), CHANGE);
      throw failure;
    });
    open();
    await renderDesk({}, '/wallet/send/address');
    const props = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    await act(async () => {
      await expect(props.send({ destination: PAY, amount: '1', feeRate: 'normal' }, async () => true)).rejects.toBe(
        failure,
      );
    });

    const session = getOpenPasskey() as OpenPasskey;
    const sale = Promise.resolve({ txid: 'sale' });
    act(() => void expect(reserveSellPayment(session, sale)).toBe(true));
    const shown = () => (mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress;
    expect(shown()).toMatchObject({ status: 'failed', failure });
    act(() => settleSellPayment(session, sale));

    // Send opens the kept payment with Try again, never an empty form.
    await browse('/wallet');
    await click('Send');
    expect(shown()).toMatchObject({ status: 'failed', failure });
  });

  it('settles a failed resubmit with its text, skips the reload once the wallet closed and needs an open wallet', async () => {
    open();
    await renderDesk({}, '/wallet/send/address');
    const props = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    const input = { destination: PAY, amount: '1', feeRate: 'normal' };
    const review = { destination: PAY, amount: 1, fee: 1, feeRate: 1, change: 0 };
    const refused = Object.assign(new Error('refused'), { code: 'submit-refused' });

    mockPasskeyResubmit.mockRejectedValueOnce(refused);
    const callsBeforeFailure = mockGetAccount.mock.calls.length;
    await act(async () => {
      await expect(props.resubmit(refused, input, review)).rejects.toBe(refused);
    });
    expect(getDeskSend()).toMatchObject({
      progress: { status: 'failed', input, review, error: 'The payment was refused.' },
    });
    // A refused payment is over: nothing of it is kept, and Send starts a new one.
    expect(getDeskSend()?.progress).not.toHaveProperty('failure');
    // wallet-api may hold the resubmitted payment although its answer was lost: the failure reloads the account answer.
    await waitFor(() => expect(mockGetAccount.mock.calls.length).toBeGreaterThan(callsBeforeFailure));

    let finish: (result: { txid: string }) => void = () => undefined;
    mockPasskeyResubmit.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    let late!: Promise<unknown>;
    await act(async () => {
      late = props.resubmit(refused, input, review);
      await Promise.resolve();
    });
    act(() => setOpenPasskey(undefined));
    const accountCalls = mockGetAccount.mock.calls.length;
    await act(async () => finish({ txid: 'late' }));
    await expect(late).resolves.toEqual({ txid: 'late' });
    expect(mockGetAccount.mock.calls.length).toBe(accountCalls);
    expect(getDeskSend()).toBeUndefined();

    await expect(props.resubmit(refused, input, review)).rejects.toThrow('Open your DFX Web Wallet first.');
    expect(mockPasskeyResubmit).toHaveBeenCalledTimes(2);
  });

  // A confirmation wallet-api refused after a lost answer (packages#358): the desk's Try again asks for the outcome of
  // the payment (retryKeptPayment, as passkeyResubmit runs it), never for a second submit. The resubmit runs the real
  // retry against a sender whose outcome answers as wallet-api#176 does.
  describe('Try again after a confirmation refused after a lost answer', () => {
    const input = { destination: PAY, amount: '1', feeRate: 'normal' };
    const review = { destination: PAY, amount: 1, fee: 1, feeRate: 1, change: 0 };
    const lostThenRefused = Object.assign(new Error('may have been sent'), {
      code: 'submit-unknown',
      prepared: { prepare: { prepareId: 'p-1' } },
      signed: {},
      confirmation: { challengeId: 'c' },
      refusal: { code: 'TransactionConfirmationInvalid', userMessage: 'Not valid.', retryable: false },
    });
    const retryWith = (outcome: () => Promise<{ txid: string }>) => {
      const sender = { outcome: jest.fn(outcome), submit: jest.fn(async () => Promise.reject(lostThenRefused)) };
      mockPasskeyResubmit.mockImplementationOnce((failure: never) => retryKeptPayment(sender, failure));
      return sender;
    };
    const desk = async () => {
      open();
      await renderDesk({}, '/wallet/send/address');
      return mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    };

    it('ends as sent when wallet-api queued the payment', async () => {
      const props = await desk();
      const sender = retryWith(async () => ({ txid: 'queued' }));
      await act(async () => {
        await expect(props.resubmit(lostThenRefused, input, review)).resolves.toEqual({
          txid: 'queued',
          alreadySubmitted: true,
        });
      });
      expect(sender.outcome).toHaveBeenCalledWith('p-1');
      expect(sender.submit).not.toHaveBeenCalled();
      expect(getDeskSend()).toMatchObject({ progress: { status: 'done', result: { txid: 'queued' } } });
    });

    it.each([
      [409, 'PaymentNotSubmitted', 'This payment was not sent. Nothing left your wallet.'],
      [
        410,
        'PrepareExpired',
        'This payment expired before it was sent. Nothing left your wallet. Please start a new payment.',
      ],
      [404, 'PrepareNotFound', 'This payment is not known. Nothing left your wallet. Please start a new payment.'],
    ])('ends as not sent, with wallet-api sentence, when the outcome answers %s %s', async (statusCode, code, text) => {
      const props = await desk();
      const sender = retryWith(async () =>
        Promise.reject(Object.assign(new Error(code), { statusCode, code, userMessage: text, retryable: false })),
      );
      await act(async () => {
        await expect(props.resubmit(lostThenRefused, input, review)).rejects.toMatchObject({ code: 'submit-refused' });
      });
      expect(sender.submit).not.toHaveBeenCalled();
      expect(getDeskSend()).toMatchObject({ progress: { status: 'failed', error: text } });
    });

    it('keeps the payment as it may have been sent when the outcome cannot be read', async () => {
      const props = await desk();
      const sender = retryWith(async () => Promise.reject(new Error('offline')));
      await act(async () => {
        await expect(props.resubmit(lostThenRefused, input, review)).rejects.toBe(lostThenRefused);
      });
      expect(sender.submit).not.toHaveBeenCalled();
      expect(getDeskSend()).toMatchObject({ progress: { status: 'failed', error: 'The payment may have been sent.' } });
    });
  });

  it('stores no progress for a declined payment or preparation error and resolves a result after unmount', async () => {
    const input = { destination: PAY, amount: '1', feeRate: 'normal' };
    open();
    const view = await renderDesk({}, '/wallet/send/address');
    const props = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;

    mockPasskeySend.mockImplementationOnce(async (_input: unknown, check: ReviewCheck) => {
      await check(preparedPayment(), CHANGE);
      return { txid: 'declined' };
    });
    await expect(props.send(input, async () => false)).resolves.toEqual({ txid: 'declined' });
    expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress).toBeUndefined();

    mockPasskeySend.mockRejectedValueOnce(new Error('Preparation failed'));
    await expect(props.send(input, async () => true)).rejects.toThrow('Preparation failed');
    expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress).toBeUndefined();

    let confirm: (accepted: boolean) => void = () => undefined;
    mockPasskeySend.mockImplementationOnce(async (_input: unknown, check: ReviewCheck) => {
      await check(preparedPayment(), CHANGE);
      return { txid: 'after-unmount' };
    });
    const afterUnmount = props.send(input, () => new Promise((resolve) => (confirm = resolve)));
    view.unmount();
    confirm(true);
    await expect(afterUnmount).resolves.toEqual({ txid: 'after-unmount' });
  });

  it('keeps one confirmed send across a desk unmount and blocks both bank routes until it settles', async () => {
    const { confirmations, finish } = installPendingSend();
    open();
    let view = await renderDesk({}, '/wallet/send/address');
    const initial = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    const confirmedInput = { destination: PAY, amount: '1', feeRate: 'fast' };
    let first!: Promise<{ txid: string }>;
    await act(async () => {
      first = initial.send(confirmedInput, () => new Promise((resolve) => confirmations.push(resolve)));
      await Promise.resolve();
    });
    await waitFor(() => expect(confirmations).toHaveLength(1));
    await act(async () => {
      confirmations[0](true);
      await Promise.resolve();
    });
    const running = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    expect(running.progress).toMatchObject({ status: 'submitting', input: confirmedInput });
    const duplicateConfirm = jest.fn(async () => true);
    const duplicate = running.send({ destination: 'second', amount: '2', feeRate: 'fast' }, duplicateConfirm);
    expect(mockPasskeySend).toHaveBeenCalledTimes(1);
    expect(duplicateConfirm).not.toHaveBeenCalled();

    const token = getOpenPasskey()?.token;
    view.unmount();
    expect(getOpenPasskey()?.token).toBe(token);
    expect(getDeskSend()?.operation).toBeDefined();

    view = await renderDesk({}, '/wallet/send');
    const restored = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    expect(pathname()).toBe('/wallet/send');
    expect(restored.progress).toMatchObject({ status: 'submitting', input: confirmedInput });
    const againConfirm = jest.fn(async () => true);
    const again = restored.send({ destination: 'third', amount: '3', feeRate: 'slow' }, againConfirm);
    expect(mockPasskeySend).toHaveBeenCalledTimes(1);
    expect(againConfirm).not.toHaveBeenCalled();
    expect(within(page('Send')).getByRole('button', { name: 'Bank account' })).toBeDisabled();
    await click('Bank account', page('Send'));
    expect(mockConnect).not.toHaveBeenCalled();
    expect(pathname()).toBe('/wallet/send');

    const walletActions = jest.spyOn(walletActionsModule, 'default');
    try {
      await browse('/wallet');
      const actions = walletActions.mock.calls.at(-1)?.[0];
      expect(actions).toBeDefined();
      act(() => actions?.onAction('Receive'));
      expect(pathname()).toBe('/wallet');
    } finally {
      walletActions.mockRestore();
    }
    expect(actionButton('Receive')).toBeDisabled();
    expect(actionButton('Send')).toBeDisabled();
    await click('Receive');
    await click('Send');
    expect(pathname()).toBe('/wallet');

    // Both trade pages wait out the confirmed send: no sign-in, no form, Back held.
    await browse('/wallet/buy');
    expect(within(page('Buy')).getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.queryByTestId('trade-buy')).not.toBeInTheDocument();
    expect(mockConnect).not.toHaveBeenCalled();
    expect(pathname()).toBe('/wallet/buy');
    expect(mockNavigate).not.toHaveBeenCalledWith('/buy');
    expect(mockNavigate).not.toHaveBeenCalledWith('/buy', expect.anything());

    await browse('/wallet/sell');
    expect(within(page('Sell')).getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.queryByTestId('trade-sell')).not.toBeInTheDocument();
    expect(mockConnect).not.toHaveBeenCalled();
    expect(pathname()).toBe('/wallet/sell');
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell');
    expect(mockNavigate).not.toHaveBeenCalledWith('/sell', expect.anything());

    await browse('/wallet');
    await act(async () => {
      finish({ txid: 'kept-tx' });
      await expect(first).resolves.toEqual({ txid: 'kept-tx' });
      await expect(duplicate).resolves.toEqual({ txid: 'kept-tx' });
      await expect(again).resolves.toEqual({ txid: 'kept-tx' });
    });
    expect(screen.getByRole('status')).toHaveTextContent('Sent: kept-tx');
    expect(actionButton('Receive')).toBeEnabled();
    expect(actionButton('Send')).toBeEnabled();

    view.unmount();
    view = await renderDesk({}, '/wallet');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText('Sent: kept-tx')).not.toBeInTheDocument();
    await browse('/wallet/send/address');
    const done = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    expect(done.progress).toMatchObject({ status: 'done', input: confirmedInput, result: { txid: 'kept-tx' } });

    await browse('/wallet');
    await click('Receive');
    await click('Bank purchase', page('Receive'));
    expect(mockNavigate).toHaveBeenLastCalledWith(...tradeOpened('/wallet/buy', '/wallet/receive'));
    expect(pathname()).toBe('/wallet/buy');
    await browse('/wallet');
    await click('Send');
    await click('Bank account', page('Send'));
    expect(mockNavigate).toHaveBeenLastCalledWith(...tradeOpened('/wallet/sell', '/wallet/send'));
    expect(pathname()).toBe('/wallet/sell');

    view.unmount();
    open(ring(), { token: 'other-wallet' });
    await renderDesk({}, '/wallet/send/address');
    expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress).toBeUndefined();
    expect(screen.queryByText(/kept-tx/)).not.toBeInTheDocument();
    expect(getDeskSend()).toBeUndefined();
  });

  it('restores a failed payment after the desk unmounts and announces it once', async () => {
    let fail: (error: Error) => void = () => undefined;
    mockPasskeySend.mockImplementation(async (_input: unknown, check: ReviewCheck) => {
      await Promise.resolve();
      await check(preparedPayment(), CHANGE);
      return new Promise((_resolve, reject) => (fail = reject));
    });
    open();
    let view = await renderDesk({}, '/wallet/send/address');
    const initial = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    const input = { destination: PAY, amount: '1', feeRate: 'normal' };
    let payment!: Promise<unknown>;
    await act(async () => {
      payment = initial.send(input, async () => true);
      await Promise.resolve();
    });
    view.unmount();
    expect(getOpenPasskey()?.token).toBe('wallet-token');
    const rejection = expect(payment).rejects.toThrow('BroadcastFailed');
    await act(async () =>
      fail(Object.assign(new Error('BroadcastFailed'), { statusCode: 502, code: 'BroadcastFailed' })),
    );
    await rejection;

    view = await renderDesk({}, '/wallet');
    expect(screen.getByRole('status')).toHaveTextContent('The payment was not sent. Please start it again.');
    expect(actionButton('Receive')).toBeEnabled();
    expect(actionButton('Send')).toBeEnabled();
    view.unmount();
    view = await renderDesk({}, '/wallet');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText('The payment was not sent. Please start it again.')).not.toBeInTheDocument();

    await browse('/wallet/send/address');
    const restored = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    expect(restored.progress).toMatchObject({
      status: 'failed',
      input,
      error: 'The payment was not sent. Please start it again.',
    });
    await browse('/wallet');
    await click('Send');
    expect(pathname()).toBe('/wallet/send');
    expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress).toBeUndefined();
    await browse('/wallet');
    await click('Receive');
    await click('Bank purchase', page('Receive'));
    expect(pathname()).toBe('/wallet/buy');

    view.unmount();
    open(ring(), { token: 'other-wallet' });
    await renderDesk({}, '/wallet/send/address');
    expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress).toBeUndefined();
    expect(screen.queryByText('Broadcast failed')).not.toBeInTheDocument();
    expect(getDeskSend()).toBeUndefined();
  });

  it('reserves the first confirmation that lands and lets only that payment release the send', async () => {
    const { confirmations, finish } = installPendingSend();
    open();
    await renderDesk({}, '/wallet/send/address');
    const { send } = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    const loserInput = { destination: PAY, amount: '1', feeRate: 'fast' };
    const winnerInput = { destination: PAY, amount: '2', feeRate: 'normal' };
    const loser = send(loserInput, () => new Promise((resolve) => confirmations.push(resolve)));
    const winner = send(winnerInput, () => new Promise((resolve) => confirmations.push(resolve)));
    await waitFor(() => expect(confirmations).toHaveLength(2));
    expect(within(page('Send Bitcoin to an address')).getByRole('button', { name: 'Bank account' })).toBeEnabled();

    await act(async () => {
      confirmations[1](true);
      confirmations[0](true);
      await loser;
    });
    await expect(loser).resolves.toEqual({ txid: 'declined' });
    await waitFor(() =>
      expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress?.input).toEqual(winnerInput),
    );
    expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress?.status).toBe('submitting');
    expect(getDeskSend()?.operation).toBeDefined();
    expect(mockPasskeySend).toHaveBeenCalledTimes(2);

    const thirdConfirm = jest.fn(async () => true);
    const third = send({ destination: 'third', amount: '3', feeRate: 'slow' }, thirdConfirm);
    expect(mockPasskeySend).toHaveBeenCalledTimes(2);
    expect(thirdConfirm).not.toHaveBeenCalled();

    await act(async () => {
      finish({ txid: 'winner' });
      await expect(winner).resolves.toEqual({ txid: 'winner' });
      await expect(third).resolves.toEqual({ txid: 'winner' });
    });
    const done = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    expect(done.progress).toMatchObject({ status: 'done', input: winnerInput, result: { txid: 'winner' } });
    expect(getDeskSend()?.operation).toBeUndefined();
  });

  it('does not submit a payment confirmed after another passkey is open', async () => {
    const { confirmations } = installPendingSend();
    open();
    await renderDesk({}, '/wallet/send/address');
    const { send } = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    const payment = send(
      { destination: PAY, amount: '1', feeRate: 'fast' },
      () => new Promise((resolve) => confirmations.push(resolve)),
    );
    await waitFor(() => expect(confirmations).toHaveLength(1));
    await act(async () => {
      open(ring(), { token: 'newer' });
    });
    await act(async () => {
      confirmations[0](true);
      await payment;
    });
    await expect(payment).resolves.toEqual({ txid: 'declined' });
    expect(getDeskSend()).toBeUndefined();
    expect(mockPasskeySend).toHaveBeenCalledTimes(1);
    expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress).toBeUndefined();

    await browse('/wallet');
    await click('Receive');
    await click('Bank purchase', page('Receive'));
    expect(pathname()).toBe('/wallet/buy');
  });

  it('drops a finished payment when the passkey changed and does not show it on the new session', async () => {
    const { confirmations, finish } = installPendingSend();
    open();
    await renderDesk({}, '/wallet/send/address');
    const { send } = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    const payment = send(
      { destination: PAY, amount: '1', feeRate: 'fast' },
      () => new Promise((resolve) => confirmations.push(resolve)),
    );
    await waitFor(() => expect(confirmations).toHaveLength(1));
    await act(async () => {
      confirmations[0](true);
      await Promise.resolve();
    });
    expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress?.status).toBe('submitting');
    await act(async () => {
      open(ring(), { token: 'newer' });
    });
    expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress).toBeUndefined();
    expect(getDeskSend()?.operation).toBeDefined();
    expect(getDeskSend()?.session.token).toBe('wallet-token');
    expect(within(page('Send Bitcoin to an address')).getByRole('button', { name: 'Bank account' })).toBeDisabled();

    await browse('/wallet');
    expect(actionButton('Receive')).toBeDisabled();
    expect(actionButton('Send')).toBeDisabled();
    await click('Receive');
    await click('Send');
    expect(pathname()).toBe('/wallet');

    await act(async () => {
      finish({ txid: 'kept-tx' });
      await payment;
    });
    expect(getDeskSend()).toBeUndefined();
    expect(screen.queryByText(/Sent:/)).not.toBeInTheDocument();
    expect(actionButton('Receive')).toBeEnabled();
    expect(actionButton('Send')).toBeEnabled();

    mockPasskeySend.mockImplementation(async () => ({ txid: 'next' }));
    await click('Send');
    const next = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    let sent: unknown;
    await act(async () => {
      sent = await next.send({ destination: 'n', amount: '1', feeRate: 'fast' }, async () => true);
    });
    expect(sent).toEqual({ txid: 'next' });
    expect(mockPasskeySend).toHaveBeenCalledTimes(2);
  });

  it('rejects a send with no open passkey and a send for another session while one is pending', async () => {
    const { confirmations, finish } = installPendingSend();
    open();
    await renderDesk({}, '/wallet/send');
    const { send } = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    await act(async () => setOpenPasskey(undefined));
    await expect(send({ destination: 'd', amount: '1', feeRate: 'fast' }, async () => true)).rejects.toThrow(
      'Open your DFX Web Wallet first.',
    );
    expect(mockPasskeySend).not.toHaveBeenCalled();

    await act(async () => {
      open();
    });
    const payment = send(
      { destination: PAY, amount: '1', feeRate: 'fast' },
      () => new Promise((resolve) => confirmations.push(resolve)),
    );
    await waitFor(() => expect(confirmations).toHaveLength(1));
    await act(async () => {
      confirmations[0](true);
      await Promise.resolve();
    });
    expect(mockPasskeySend).toHaveBeenCalledTimes(1);

    await act(async () => setOpenPasskey(undefined));
    expect(screen.getByTestId('empty-desk')).toBeInTheDocument();
    await expect(send({ destination: 'other', amount: '2', feeRate: 'fast' }, async () => true)).rejects.toThrow(
      'Another payment from this wallet is still being sent.',
    );
    await act(async () => {
      open(ring(), { token: 'other' });
    });
    expect((mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps).progress).toBeUndefined();
    await expect(send({ destination: 'third', amount: '3', feeRate: 'slow' }, async () => true)).rejects.toThrow(
      'Another payment from this wallet is still being sent.',
    );
    expect(mockPasskeySend).toHaveBeenCalledTimes(1);
    expect(getDeskSend()?.session.token).toBe('wallet-token');
    expect(getDeskSend()?.operation).toBeDefined();
    await act(async () => {
      finish({ txid: 'previous-wallet' });
      await expect(payment).resolves.toEqual({ txid: 'previous-wallet' });
    });
    expect(getDeskSend()).toBeUndefined();
  });

  it('uses the non-production handbook send fixture when supplied', async () => {
    const send = jest.fn();
    const scrollRef = { current: document.createElement('div') };
    open();
    await renderDesk({ send, scrollRef }, '/wallet/send/address');
    expect(mockSendPanel.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({ send, scrollRef }));
  });

  it('passes the enabled families and the discovered receive address to the receive panel', async () => {
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: true, evm: false, spark: false },
      features: { lightningAddress: true },
    });
    const scrollRef = { current: document.createElement('div') };
    open();
    await renderDesk({ scrollRef });
    await click('Receive');
    expect(pathname()).toBe('/wallet/receive');
    expect(page('Receive')).toBeInTheDocument();
    expect(screen.getByTestId('receive-panel')).toBeInTheDocument();
    await browse('/wallet/receive/address');
    expect(page('Receive Bitcoin to my address')).toBeInTheDocument();
    expect(screen.getByTestId('receive-panel')).toBeInTheDocument();
    await click('Back');
    expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/receive', { replace: true });
    expect(pathname()).toBe('/wallet/receive');
    const props = mockReceivePanel.mock.calls.at(-1)?.[0] as {
      families: string[];
      bitcoinLabel: string;
      receiveIndex?: number;
      scrollRef?: { current: HTMLDivElement };
      readReceive: (family: string) => string;
      readLightningAddress: () => Promise<unknown>;
      onReceiveError: (message?: string) => void;
    };
    expect(props.families).toEqual(['bitcoin']);
    expect(props.bitcoinLabel).toBe('Bitcoin Regtest');
    expect(props.receiveIndex).toBe(2);
    expect(props.scrollRef).toBe(scrollRef);
    expect(props.readReceive('bitcoin')).toBe('bcrt1qreceiveaddress2');
    // The Lightning address comes from the wallet client, for the open session and its keys.
    mockClient.lightningAddress.mockResolvedValueOnce({ status: 'pending' });
    await expect(props.readLightningAddress()).resolves.toEqual({ status: 'pending' });
    const opened = getOpenPasskey() as OpenPasskey;
    expect(mockClient.lightningAddress).toHaveBeenCalledWith(opened, opened.keys);
    // Clearing a receive error leaves a note of another kind alone; here there is none to clear.
    await act(async () => props.onReceiveError(undefined));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await act(async () => props.onReceiveError('derivation failed'));
    expect(screen.getByRole('alert')).toHaveTextContent('derivation failed');
    await act(async () => props.onReceiveError(undefined));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    const current = getOpenPasskey() as OpenPasskey;
    // Before wallet-api named a receive index, no address is guessed.
    act(() => setOpenPasskey({ ...current, receiveIndex: undefined }));
    expect(() => props.readReceive('bitcoin')).toThrow('The receive address is not known yet.');
    act(() => setOpenPasskey({ ...current, keys: undefined }));
    expect(() => props.readReceive('bitcoin')).toThrow('locked');
    mockClient.lightningAddress.mockClear();
    await expect(props.readLightningAddress()).rejects.toThrow('locked');
    expect(mockClient.lightningAddress).not.toHaveBeenCalled();
  });

  // wallet-api's feature lightningAddress in GET /v1/wallet/config decides; the app has no switch of its own for it.
  it.each([
    ['off', { lightningAddress: false }],
    ['not reported', undefined],
  ])(
    'gives the receive panel no Lightning address reader while wallet-api reports its feature %s',
    async (_case, features) => {
      mockGetConfig.mockResolvedValue({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true, evm: false, spark: false },
        features,
      });
      open();
      await renderDesk();
      await click('Receive');
      const off = mockReceivePanel.mock.calls.at(-1)?.[0] as { readLightningAddress?: () => Promise<unknown> };
      expect(off.readLightningAddress).toBeUndefined();
      expect(mockClient.lightningAddress).not.toHaveBeenCalled();
    },
  );

  // A password account gets the address like a PRF account: the reader takes the key ring the password opened.
  it('reads the Lightning address of a password session with its own key ring', async () => {
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: true, evm: false, spark: false },
      features: { lightningAddress: true },
    });
    const passwordRing = ring();
    open(passwordRing, {
      token: 'password-token',
      password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
    });
    await renderDesk();
    await click('Receive');
    const props = mockReceivePanel.mock.calls.at(-1)?.[0] as { readLightningAddress: () => Promise<unknown> };
    mockClient.lightningAddress.mockResolvedValueOnce({ status: 'registered', address: 'own@example.org' });
    await expect(props.readLightningAddress()).resolves.toEqual({ status: 'registered', address: 'own@example.org' });
    expect(mockClient.lightningAddress).toHaveBeenCalledWith(getOpenPasskey(), passwordRing);
    expect((getOpenPasskey() as OpenPasskey).token).toBe('password-token');
  });

  it('reloads data, counts the passkeys, records a diagnostic and shows the words', async () => {
    // The desk works on the live session, which carries the discovered receive index after loading.
    const session = { ...open(), receiveIndex: 2 };
    mockClient.credentials.mockResolvedValue([{}, {}]);
    mockClient.diagnostics.mockResolvedValue(undefined);
    mockClient.exportMnemonic.mockResolvedValue(['alpha', 'beta']);
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes', os: 'iOS 18' });
    await renderDesk();
    await click('Settings');
    const dialog = screen.getByRole('dialog', { name: 'Settings' });

    await click('Reload data', dialog);
    expect(within(dialog).getByText('Data reloaded.')).toBeInTheDocument();

    await click('Check passkey status', dialog);
    expect(mockClient.credentials).toHaveBeenCalledWith(session);
    expect(within(dialog).getByText('Passkeys on this account: 2.')).toBeInTheDocument();

    await click('Record a diagnostic', dialog);
    expect(mockClient.diagnostics).toHaveBeenCalledWith(
      session,
      expect.objectContaining({ stage: 'Capability', prf: true, os: 'iOS 18', recorded: true }),
    );

    await click('Export', dialog);
    await click(/Export recovery phrase/, dialog);
    expect(mockClient.exportMnemonic).not.toHaveBeenCalled();
    await confirmWarningsAndReveal();
    expect(mockClient.exportMnemonic).toHaveBeenCalledWith(session);
    expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('alpha');
  });

  it('offers the password change only for a password wallet and runs it for the open session', async () => {
    open();
    const view = await renderDesk();
    await click('Settings');
    expect(screen.queryByRole('button', { name: 'Change password' })).not.toBeInTheDocument();
    view.unmount();

    const lock = jest.fn();
    const session = open(ring(), {
      accountId: 'account-1',
      password: { lock } as unknown as NonNullable<OpenPasskey['password']>,
    });
    mockClient.changePassword.mockResolvedValue(undefined);
    const renewed = { wipe: jest.fn() };
    mockClient.renewImports.mockReturnValue(renewed);
    const until = new Date('2026-12-15T10:00:00Z');
    mockClient.deviceUnlockUntil.mockResolvedValue(until);
    mockClient.forgetOnDevice.mockResolvedValue(undefined);
    await renderDesk();
    await click('Settings');
    await click('Change password');
    const dialog = screen.getByRole('dialog', { name: 'Change password' });
    // The sheet reads and ends the device unlock of the open session.
    expect(mockClient.deviceUnlockUntil).toHaveBeenCalledWith(
      expect.objectContaining({ token: session.token, password: session.password }),
    );
    expect(await within(dialog).findByTestId('passkey-password-device')).toBeInTheDocument();
    // The password manager saves the password under the account of this wallet, never under another login.
    expect(within(dialog).getByTestId('passkey-password-username')).toHaveValue('DFX Wallet account-1');
    await click('Ask for the password on this device', dialog);
    expect(mockClient.forgetOnDevice).toHaveBeenCalledWith(
      expect.objectContaining({ token: session.token, password: session.password }),
    );
    fireEvent.change(within(dialog).getByLabelText('Current password'), { target: { value: 'old password 1' } });
    fireEvent.change(within(dialog).getByLabelText('New password'), { target: { value: 'correct horse battery' } });
    fireEvent.change(within(dialog).getByLabelText('Confirm password'), { target: { value: 'correct horse battery' } });
    await click('Change password', dialog);
    // The open session as the desk keeps it (discovery adds its receive index), with its password wallet.
    expect(mockClient.changePassword).toHaveBeenCalledWith(
      expect.objectContaining({ token: session.token, accountId: 'account-1', password: session.password }),
      'old password 1',
      'correct horse battery',
    );
    expect(within(dialog).getByText('The password was changed.')).toBeInTheDocument();
    // The imported seeds are re-wrapped under the new password: the session opens them with the new key from now on.
    expect(mockClient.renewImports).toHaveBeenCalledWith(expect.objectContaining({ token: session.token }));
    expect(getOpenPasskey()?.imports).toBe(renewed);
    expect(renewed.wipe).not.toHaveBeenCalled();
    expect(within(dialog).getByText('This device now asks for the password at the next sign-in.')).toBeInTheDocument();

    // The X at the top left, the sheet's only Close.
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    });
    expect(screen.queryByRole('dialog', { name: 'Change password' })).not.toBeInTheDocument();

    // "Use another passkey" drops the data key of the password wallet with the ring.
    await click('Settings');
    await click('Use another passkey');
    expect(lock).toHaveBeenCalledTimes(1);
  });

  // wallet-api feature emailPasswordLogin: an account of an e-mail address and a password has no passkey. Its settings show Change
  // password (confirmed by the current password through wallet-api's e-mail route) and Sign out, no passkey entry.
  it('changes the password of an e-mail account with its address and offers no passkey entry', async () => {
    const session = open(ring(), {
      accountId: 'account-1',
      password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      email: { address: 'person@example.com' },
    });
    mockClient.changeEmailPassword.mockResolvedValue(undefined);
    mockClient.renewImports.mockReturnValue(undefined);
    mockClient.deviceUnlockUntil.mockResolvedValue(undefined);
    await renderDesk();
    await click('Settings');
    expect(screen.queryByRole('button', { name: 'Use another passkey' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check passkey status' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    await click('Change password');
    const dialog = screen.getByRole('dialog', { name: 'Change password' });
    expect(within(dialog).getByText('Your current password confirms the change.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Current password'), { target: { value: 'old password 1' } });
    fireEvent.change(within(dialog).getByLabelText('New password'), { target: { value: 'correct horse battery' } });
    fireEvent.change(within(dialog).getByLabelText('Confirm password'), { target: { value: 'correct horse battery' } });
    await click('Change password', dialog);
    expect(mockClient.changeEmailPassword).toHaveBeenCalledWith(
      expect.objectContaining({ token: session.token, email: { address: 'person@example.com' } }),
      'person@example.com',
      'old password 1',
      'correct horse battery',
    );
    expect(mockClient.changePassword).not.toHaveBeenCalled();
    expect(within(dialog).getByText('The password was changed.')).toBeInTheDocument();
  });

  it('opens the words of a password wallet with its password, and names a wrong one', async () => {
    const session = open(ring(), {
      accountId: 'account-1',
      password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
    });
    mockClient.passwordWords
      .mockRejectedValueOnce({ code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(['alpha', 'beta']);
    await renderDesk();
    await click('Settings');
    await click('Export');
    await click(/Export recovery phrase/);
    const dialog = wordsDialog();
    within(dialog)
      .getAllByRole('checkbox')
      .forEach((box) => fireEvent.click(box));
    // The password manager saves the password under the account of this wallet, never under another login.
    expect(within(dialog).getByTestId('passkey-password-username')).toHaveValue('DFX Wallet account-1');
    const reveal = async () => {
      fireEvent.change(within(dialog).getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      await click('Show recovery phrase', dialog);
    };

    await reveal();
    expect(mockClient.passwordWords).toHaveBeenCalledWith(
      expect.objectContaining({ token: session.token, password: session.password }),
      'correct horse battery',
    );
    expect(mockClient.exportMnemonic).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('This password is not correct.');

    await reveal();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Something went wrong. Your bitcoin is safe. Please try again.',
    );
    expect(within(dialog).queryByText('offline')).not.toBeInTheDocument();

    await reveal();
    expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('alpha');
  });

  it('asks the passkey for the words only after every warning is confirmed', async () => {
    mockClient.exportMnemonic.mockResolvedValue(['alpha', 'beta']);
    open();
    await renderDesk();
    await click('Settings');
    await click('Export');
    await click(/Export recovery phrase/);
    const dialog = wordsDialog();
    const boxes = within(dialog).getAllByRole('checkbox');
    expect(boxes).toHaveLength(6);
    boxes.slice(0, 5).forEach((box) => fireEvent.click(box));
    expect(within(dialog).getByRole('button', { name: 'Show recovery phrase' })).toBeDisabled();
    await click('Show recovery phrase', dialog);
    expect(mockClient.exportMnemonic).not.toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();

    fireEvent.click(boxes[5]);
    await click('Show recovery phrase', dialog);
    expect(mockClient.exportMnemonic).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('alpha');
    expect(screen.getByTestId('passkey-recovery-reminder')).toBeInTheDocument();
    await click('Done', wordsDialog());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('forgets confirmations and words when the sheet is cancelled or closed', async () => {
    mockClient.exportMnemonic.mockResolvedValue(['alpha']);
    open();
    await renderDesk();
    await click('Settings');
    await click('Export');
    await click(/Export recovery phrase/);
    within(wordsDialog())
      .getAllByRole('checkbox')
      .forEach((box) => fireEvent.click(box));
    await click('Cancel', wordsDialog());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await click('Settings');
    await click('Export');
    await click(/Export recovery phrase/);
    within(wordsDialog())
      .getAllByRole('checkbox')
      .forEach((box) => expect(box).not.toBeChecked());
    expect(within(wordsDialog()).getByRole('button', { name: 'Show recovery phrase' })).toBeDisabled();
    await confirmWarningsAndReveal();
    expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('alpha');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await click('Settings');
    await click('Export');
    await click(/Export recovery phrase/);
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
    within(wordsDialog())
      .getAllByRole('checkbox')
      .forEach((box) => expect(box).not.toBeChecked());
    expect(mockClient.exportMnemonic).toHaveBeenCalledTimes(1);
  });

  it('keeps the warnings with the error when the export fails and lets the customer retry', async () => {
    mockClient.exportMnemonic
      .mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'))
      .mockResolvedValueOnce(['alpha']);
    open();
    await renderDesk();
    await click('Settings');
    await click('Export');
    await click(/Export recovery phrase/);
    await confirmWarningsAndReveal();
    const dialog = wordsDialog();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('The passkey was not confirmed. Please try again.');
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
    within(dialog)
      .getAllByRole('checkbox')
      .forEach((box) => expect(box).toBeChecked());
    await click('Show recovery phrase', dialog);
    expect(mockClient.exportMnemonic).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('alpha');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens no words sheet for a locked ring and exports nothing once the keys are gone', async () => {
    open(undefined, { keys: undefined });
    const first = await renderDesk();
    await click('Settings');
    await click('Export');
    await click(/Export recovery phrase/);
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    first.unmount();

    open();
    await renderDesk();
    await click('Settings');
    await click('Export');
    await click(/Export recovery phrase/);
    await act(async () => {
      setOpenPasskey({ ...(getOpenPasskey() as OpenPasskey), keys: undefined });
    });
    await confirmWarningsAndReveal();
    expect(mockClient.exportMnemonic).not.toHaveBeenCalled();
    expect(wordsDialog()).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
  });

  it('records prf false, omits a missing os and reads client capabilities', async () => {
    const original = window.PublicKeyCredential;
    (window as { PublicKeyCredential?: unknown }).PublicKeyCredential = {
      getClientCapabilities: () => Promise.resolve({ 'extension:prf': true }),
    };
    try {
      open();
      mockClient.diagnostics.mockResolvedValue(undefined);
      mockCheckPasskeyPlatform.mockResolvedValueOnce({ available: true, prf: 'no' });
      await renderDesk();
      await click('Settings');
      await click('Record a diagnostic');
      expect(mockClient.diagnostics.mock.calls[0][1]).toEqual({
        stage: 'Capability',
        outcome: 'completed',
        prf: false,
        clientCapabilities: { 'extension:prf': true },
        recorded: true,
      });
      (window as { PublicKeyCredential?: unknown }).PublicKeyCredential = {};
      mockCheckPasskeyPlatform.mockResolvedValueOnce({ available: true, prf: 'unknown' });
      await click('Record a diagnostic');
      expect(mockClient.diagnostics.mock.calls[1][1]).toEqual({
        stage: 'Capability',
        outcome: 'completed',
        recorded: true,
      });
    } finally {
      (window as { PublicKeyCredential?: unknown }).PublicKeyCredential = original;
    }
  });

  it('shows a settings failure inside the open dialog', async () => {
    open();
    mockClient.credentials.mockRejectedValue({ statusCode: 401, code: 'SessionRequired', message: 'SessionRequired' });
    await renderDesk();
    await click('Settings');
    await click('Check passkey status');
    expect(screen.getByRole('alert')).toHaveTextContent('Your wallet session has ended. Please log in again.');
    expect(screen.queryByText('SessionRequired')).not.toBeInTheDocument();
  });

  it('records the code of the last failure that showed the general sentence, never on the screen', async () => {
    open();
    mockClient.credentials.mockRejectedValueOnce({ statusCode: 409, code: 'SomethingNew', message: 'SomethingNew' });
    mockClient.diagnostics.mockResolvedValue(undefined);
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'unknown' });
    await renderDesk();
    await click('Settings');
    await click('Check passkey status');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Something went wrong. Your bitcoin is safe. Please try again.',
    );
    expect(screen.queryByText('SomethingNew')).not.toBeInTheDocument();
    await click('Record a diagnostic');
    expect(mockClient.diagnostics.mock.calls.map((call) => call[1])).toEqual([
      { stage: 'Capability', outcome: 'completed', recorded: true },
      { stage: 'Error', outcome: 'failed', errorName: 'SomethingNew', recorded: true },
    ]);
    expect(screen.getByRole('button', { name: 'Record a diagnostic' })).toHaveTextContent('Diagnostic recorded.');
    // The code goes into one diagnostic only.
    await click('Record a diagnostic');
    expect(mockClient.diagnostics).toHaveBeenCalledTimes(3);
    expect(mockClient.diagnostics.mock.calls[2][1]).toEqual({
      stage: 'Capability',
      outcome: 'completed',
      recorded: true,
    });
  });

  it('forgets an unshown code when the wallet closes for another passkey', async () => {
    open();
    mockClient.credentials.mockRejectedValueOnce({ statusCode: 409, code: 'SomethingNew', message: 'SomethingNew' });
    await renderDesk();
    await click('Settings');
    await click('Check passkey status');
    expect(lastUnshownErrorCode()).toBe('SomethingNew');
    await click('Use another passkey');
    expect(lastUnshownErrorCode()).toBeUndefined();
  });

  it('says the address was not copied when the browser refuses the clipboard', async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = jest.fn().mockRejectedValue(new DOMException('Write permission denied.', 'NotAllowedError'));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      open();
      await renderDesk();
      await click('Show wallet');
      await click('Copy address Bitcoin Regtest');
      expect(writeText).toHaveBeenCalledWith('bcrt1qreceiveaddress2');
      expect(screen.getByRole('status')).toHaveTextContent('Clipboard is not available.');
      expect(screen.queryByText('The passkey was not confirmed. Please try again.')).not.toBeInTheDocument();
    } finally {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it('ends the wallet and the passkey DFX session for another passkey', async () => {
    const keys = ring();
    open(keys);
    await renderDesk();
    await click('Settings');
    expect(mockForgetSparkPayments).not.toHaveBeenCalled();
    await click('Use another passkey');
    expect(keys.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(walletClosedInTab()).toBe(true);
    expect(mockDisconnect).toHaveBeenCalledTimes(1);
    // The device's records of the Lightning payments go with it (A3).
    expect(mockForgetSparkPayments).toHaveBeenCalledTimes(1);
  });

  // What becomes of the record, and that the next sign-in finds the payment: passkey-evm-send.test.tsx.
  it.each([
    ['Sign out', ['Settings', 'Sign out']],
    ['Use another passkey', ['Settings', 'Use another passkey']],
    ['Block passkey', ['Settings', 'Danger zone', 'Block passkey', 'Block']],
  ])('%s asks for an EVM payment without a known outcome while the token is still valid', async (name, steps) => {
    const review = { network: 'Ethereum', prepareId: 'p-1', kind: 'payment', payment: {}, summary: {} };
    mockReadEvmRecord.mockResolvedValueOnce({ review, cancels: [] });
    let answer: (payment: unknown) => void = () => undefined;
    const outcome = jest.fn(() => new Promise((resolve) => (answer = resolve)));
    mockClient.evmSend.mockReturnValueOnce({ outcome });
    mockClient.revoke.mockClear().mockResolvedValue(undefined);
    const keys = ring();
    const session = open(keys, { accountId: 'account-1' });
    await renderDesk();
    for (const step of steps) {
      if (step === 'Block') fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click(step);
    }
    expect(outcome).toHaveBeenCalledWith({ network: 'Ethereum', prepareId: 'p-1', hash: undefined });
    // The wallet closes at once, its session on wallet-api ends after the answer; a blocked passkey takes the token
    // with it, so the answer comes first.
    const blocked = name === 'Block passkey';
    expect(keys.wipe).toHaveBeenCalledTimes(blocked ? 0 : 1);
    expect(mockClient.revoke).not.toHaveBeenCalled();
    const end = jest.fn(async () => undefined);
    const ending = whenSessionMayEnd(session.token, end);
    await act(async () => undefined);
    expect(end).not.toHaveBeenCalled();
    await act(async () => {
      answer({ prepareId: 'p-1', state: 'broadcast' });
      await ending;
    });
    expect(end).toHaveBeenCalledTimes(1);
    expect(mockSettleEvmRecord).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'account-1' }), 'p-1', []);
    if (blocked) await waitFor(() => expect(mockClient.revoke).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getOpenPasskey()).toBeUndefined());
    expect(keys.wipe).toHaveBeenCalledTimes(1);
    setWalletLockReason(undefined);
  });

  // The end of the wallet-api session follows the closed session (passkey-guard.test.ts).
  it('signs out: locks the wallet with the sign-out sentence and ends the passkey DFX session', async () => {
    const keys = ring();
    open(keys);
    mockDisconnect.mockRejectedValueOnce(new Error('offline'));
    await renderDesk();
    await click('Settings');
    expect(screen.getByRole('button', { name: 'Sign out' })).toHaveTextContent(
      'Locks the wallet. Your passkey opens it again.',
    );
    expect(mockForgetSparkPayments).not.toHaveBeenCalled();
    await click('Sign out');
    expect(keys.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(getWalletLockReason()).toBe('signed-out');
    expect(mockDisconnect).toHaveBeenCalledTimes(1);
    // The device's records of the Lightning payments go with it (A3).
    expect(mockForgetSparkPayments).toHaveBeenCalledTimes(1);
    setWalletLockReason(undefined);
  });

  describe('PasskeyDesk settings in groups that open in place (switch walletSettingsGroups on)', () => {
    beforeEach(() => {
      FeatureFlags.walletSettingsGroups = true;
    });

    it('signs out from its own tile at the bottom, without opening a group', async () => {
      const keys = ring();
      open(keys);
      await renderDesk();
      await click('Settings');
      expect(screen.getByRole('button', { name: 'Help' })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeVisible();
      await click('Sign out');
      expect(keys.wipe).toHaveBeenCalledTimes(1);
      expect(getWalletLockReason()).toBe('signed-out');
      setWalletLockReason(undefined);
    });

    it('links the DFX FAQ on docs.dfx.swiss from the Support row, never a page of the main app', async () => {
      open();
      await renderDesk();
      await click('Settings');
      const support = screen.getByRole('link', { name: /Support for your questions/ });
      expect(support.getAttribute('href')).toMatch(/^https:\/\/docs\.dfx\.swiss\/(de|en|fr|it)\/faq\.html$/);
      expect(support).toHaveAttribute('target', '_blank');
    });
  });

  it('revokes with the wallet token, closes the wallet and reports it', async () => {
    const keys = ring();
    // The desk works on the live session, which carries the discovered receive index after loading.
    const session = { ...open(keys), receiveIndex: 2 };
    mockClient.revoke.mockResolvedValue(undefined);
    await renderDesk();
    await click('Settings');
    await click('Danger zone');
    await click('Block passkey');
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    await click('Block');
    expect(mockClient.revoke).toHaveBeenCalledWith(session, { confirmLast: true });
    // A revoked passkey's wallet does not stay unlocked on this device, nor its records of Lightning payments (A3).
    expect(mockClient.forgetOnDevice).toHaveBeenCalledWith(session);
    expect(mockForgetSparkPayments).toHaveBeenCalledTimes(1);
    expect(keys.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(walletClosedInTab()).toBe(true);
    expect(onRevoked).toHaveBeenCalledTimes(1);
  });

  it('closes a revoked wallet also when this device cannot drop its key', async () => {
    const keys = ring();
    open(keys);
    onRevoked.mockClear();
    mockClient.revoke.mockResolvedValue(undefined);
    mockClient.forgetOnDevice.mockRejectedValueOnce(new Error('blocked'));
    await renderDesk();
    await click('Settings');
    await click('Danger zone');
    await click('Block passkey');
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    await click('Block');
    expect(mockClient.forgetOnDevice).toHaveBeenCalledTimes(1);
    expect(keys.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(onRevoked).toHaveBeenCalledTimes(1);
  });

  it('opens the imported wallets from the settings and warns before blocking the only passkey of an import', async () => {
    const imports = {
      available: true,
      list: jest.fn(async () => [{ id: 'one', createdAt: 'c', readable: true, name: 'Old wallet', wordCount: 12 }]),
      onlySlotOf: jest.fn(async () => ['one']),
      wipe: jest.fn(),
    };
    open(ring(), { imports: imports as unknown as OpenPasskey['imports'], slotCredentialId: 'slot-cred' });
    await renderDesk();
    await click('Settings');
    await click(/^Imported wallets/);
    const sheet = screen.getByRole('dialog', { name: 'Imported wallets' });
    expect(await within(sheet).findByText('Old wallet')).toBeInTheDocument();
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Close' }).at(-1) as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Imported wallets' })).not.toBeInTheDocument());

    await click('Settings');

    await click('Danger zone');
    await click('Block passkey');
    expect(await screen.findByRole('note')).toHaveTextContent(
      'After this, DFX can no longer open these imported wallets: Old wallet.',
    );
    expect(imports.onlySlotOf).toHaveBeenCalledWith('slot-cred');
  });

  it('waits for the check of the imports before blocking, warns when it fails, and drops a late answer', async () => {
    let answer: (ids: string[]) => void = () => undefined;
    const imports = {
      available: true,
      list: jest.fn(async () => []),
      onlySlotOf: jest.fn(() => new Promise<string[]>((resolve) => (answer = resolve))),
      wipe: jest.fn(),
    };
    open(ring(), { imports: imports as unknown as OpenPasskey['imports'], slotCredentialId: 'slot-cred' });
    await renderDesk();
    await click('Settings');
    await click('Danger zone');
    await click('Block passkey');
    expect(screen.getByText('Checking imported wallets…')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    expect(screen.getByRole('button', { name: 'Block' })).toBeDisabled();
    // The sheet closes before the answer: the answer belongs to no sheet any more.
    await click('Cancel');
    await act(async () => answer(['one']));
    expect(screen.queryByText('Checking imported wallets…')).not.toBeInTheDocument();

    imports.onlySlotOf.mockImplementation(() => Promise.reject(new Error('offline')));
    await click('Settings');
    await click('Danger zone');
    await click('Block passkey');
    expect(await screen.findByRole('note')).toHaveTextContent('DFX could not check your imported wallets.');
  });

  it('blocks Use another passkey and Block passkey while a payment of an imported wallet is being sent', async () => {
    const imports = {
      available: true,
      list: jest.fn(async () => []),
      onlySlotOf: jest.fn(async () => []),
      wipe: jest.fn(),
    };
    const keys = ring();
    open(keys, { imports: imports as unknown as OpenPasskey['imports'], slotCredentialId: 'slot-cred' });
    mockClient.revoke.mockResolvedValue(undefined);
    const payments = paymentsOf(imports);
    const sending = { kind: 'sending' as const, review: {} as never, settled: new Promise<void>(() => undefined) };
    // As the imports sheet records a payment: the desk follows every start and end.
    const start = () => act(async () => void (payments.set('one', sending), importPaymentsChanged()));
    const end = () => act(async () => void (payments.delete('one'), importPaymentsChanged()));
    await renderDesk();

    // Opened while the payment runs (its sheet closed by a page change): both rows are disabled until it ends.
    await start();
    await click('Settings');
    const settings = screen.getByRole('dialog', { name: 'Settings' });
    // The danger zone opens while the wallet is busy; its row stays disabled.
    await click('Danger zone', settings);
    expect(within(settings).getByRole('button', { name: 'Use another passkey' })).toBeDisabled();
    expect(within(settings).getByRole('button', { name: 'Block passkey' })).toBeDisabled();
    await end();
    expect(within(settings).getByRole('button', { name: 'Use another passkey' })).toBeEnabled();

    // A click that comes before the desk rendered the new payment does nothing either.
    payments.set('one', sending);
    fireEvent.click(within(settings).getByRole('button', { name: 'Use another passkey' }));
    fireEvent.click(within(settings).getByRole('button', { name: 'Block passkey' }));
    expect(getOpenPasskey()?.imports).toBe(imports);
    expect(imports.wipe).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Block passkey' })).not.toBeInTheDocument();

    // The block sheet opened before the payment: its Block waits as well.
    payments.delete('one');
    fireEvent.click(within(settings).getByRole('button', { name: 'Block passkey' }));
    fireEvent.click(await screen.findByLabelText('I understand that this cannot be undone.'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Block' })).toBeEnabled());
    payments.set('one', sending);
    await click('Block');
    expect(mockClient.revoke).not.toHaveBeenCalled();

    // Once the payment ended, the block goes through.
    payments.delete('one');
    await click('Block');
    expect(mockClient.revoke).toHaveBeenCalledTimes(1);
  });

  it('shows no imported wallets and checks none before a block while the switch walletSeedImport is off', async () => {
    const original = FeatureFlags.walletSeedImport;
    FeatureFlags.walletSeedImport = false;
    try {
      const imports = { available: true, list: jest.fn(), onlySlotOf: jest.fn(), wipe: jest.fn() };
      open(ring(), { imports: imports as unknown as OpenPasskey['imports'], slotCredentialId: 'slot-cred' });
      await renderDesk();
      await click('Settings');
      const settings = screen.getByRole('dialog', { name: 'Settings' });
      expect(within(settings).queryByRole('button', { name: /^Imported wallets/ })).not.toBeInTheDocument();
      await click('Export', settings);
      expect(within(settings).getByRole('button', { name: 'Export recovery phrase' })).toBeInTheDocument();

      // The block sheet is the one of before: no check, no note about imported wallets.
      await click('Danger zone');
      await click('Block passkey');
      expect(screen.queryByText('Checking imported wallets…')).not.toBeInTheDocument();
      expect(screen.queryByRole('note')).not.toBeInTheDocument();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      expect(screen.getByRole('button', { name: 'Block' })).toBeEnabled();
      expect(imports.onlySlotOf).not.toHaveBeenCalled();
      expect(imports.list).not.toHaveBeenCalled();
    } finally {
      FeatureFlags.walletSeedImport = original;
    }
  });

  it('wipes the opened imports when the session ends', async () => {
    const imports = { available: false, wipe: jest.fn() };
    open(ring(), { imports: imports as unknown as OpenPasskey['imports'] });
    await renderDesk();
    await click('Settings');
    await click('Use another passkey');
    expect(imports.wipe).toHaveBeenCalledTimes(1);
  });

  describe('the settings pages of the glass design', () => {
    const settings = () => screen.getByRole('dialog', { name: 'Settings' });
    const walletsOf = () =>
      ({ list: jest.fn().mockResolvedValue([]), wipe: jest.fn() }) as unknown as OpenPasskey['wallets'];
    const unconfirmed = 'I understand that this cannot be undone.';

    it.each([
      ['wallets', /Manage wallets/, undefined, '/wallet/wallets', 'Wallets'],
      ['recovery words', 'Recovery words', 'Export', '/wallet/words', 'Recovery words'],
      ['exit', /Open in another app/, 'Export', '/wallet/other-app', 'Open in another app'],
      ['block', /^Block passkey/, 'Danger zone', '/wallet/block-passkey', 'Block passkey'],
    ] as const)('opens the %s on a page of its own and returns to the settings', async (_, row, group, path, title) => {
      open(ring(), { wallets: walletsOf() });
      await renderDesk({}, '/wallet', true);
      await click('Settings');
      if (group) await click(group);
      await click(row);
      expect(pathname()).toBe(path);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(page(title)).toBeInTheDocument();
      await click('Back', page(title));
      expect(pathname()).toBe('/wallet');
      expect(settings()).toBeInTheDocument();
    });

    it('shows the words from the page for another app', async () => {
      open();
      await renderDesk({}, '/wallet/other-app', true);
      await click(/^Have your words ready/);
      expect(pathname()).toBe('/wallet/words');
      expect(page('Recovery words')).toBeInTheDocument();
      await click('Back', page('Recovery words'));
      expect(pathname()).toBe('/wallet/other-app');
      expect(page('Open in another app')).toBeInTheDocument();
    });

    it('leads the address of the block to the wallet home while a payment of an imported wallet is being sent', async () => {
      const imports = { available: true, list: jest.fn(async () => []), onlySlotOf: jest.fn(), wipe: jest.fn() };
      open(ring(), { imports: imports as unknown as OpenPasskey['imports'], slotCredentialId: 'slot-cred' });
      paymentsOf(imports).set('one', {
        kind: 'sending',
        review: {} as never,
        settled: new Promise<void>(() => undefined),
      });
      await renderDesk({}, '/wallet/block-passkey', true);
      expect(pathname()).toBe('/wallet');
      expect(screen.queryByRole('region', { name: 'Block passkey' })).not.toBeInTheDocument();
    });

    it('keeps the sheets without the glass design', async () => {
      open();
      await renderDesk();
      await click('Settings');
      await click('Danger zone');
      await click('Block passkey');
      expect(pathname()).toBe('/wallet');
      expect(screen.getByRole('dialog', { name: 'Block passkey' })).toBeInTheDocument();
    });

    it('Cancel leaves the block for the settings', async () => {
      open();
      await renderDesk({}, '/wallet/block-passkey', true);
      await click('Cancel', page('Block passkey'));
      expect(pathname()).toBe('/wallet');
      expect(settings()).toBeInTheDocument();
    });

    it('shows the words from the block of the last passkey and returns to it, unconfirmed', async () => {
      mockClient.exportMnemonic.mockResolvedValue(['alpha', 'beta']);
      open();
      await renderDesk({}, '/wallet/block-passkey', true);
      fireEvent.click(screen.getByLabelText(unconfirmed));
      await click('Show recovery words now');
      expect(pathname()).toBe('/wallet/words');
      const words = page('Recovery words');
      within(words)
        .getAllByRole('checkbox')
        .forEach((box) => fireEvent.click(box));
      await click('Show words', words);
      expect(document.body).not.toHaveTextContent('alpha');
      await click('Tap to show', words);
      expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('alpha');
      await click('Done');
      expect(pathname()).toBe('/wallet/block-passkey');
      expect(page('Block passkey')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
      expect(screen.getByLabelText(unconfirmed)).not.toBeChecked();
      expect(mockClient.revoke).not.toHaveBeenCalled();
    });

    it('holds the block page while it blocks and leaves it for the wallet afterwards', async () => {
      let finish: () => void = () => undefined;
      mockClient.revoke.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
      open();
      await renderDesk({}, '/wallet/block-passkey', true);
      fireEvent.click(screen.getByLabelText(unconfirmed));
      const cancel = screen.getByRole('button', { name: 'Cancel' });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Block passkey' }));
        fireEvent.click(cancel);
      });
      expect(pathname()).toBe('/wallet/block-passkey');
      expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
      await act(async () => finish());
      expect(onRevoked).toHaveBeenCalledTimes(1);
      expect(getOpenPasskey()).toBeUndefined();
      expect(pathname()).toBe('/wallet');
      expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
    });

    it('opens a page again for another session', async () => {
      const first = { list: jest.fn().mockResolvedValue([]), wipe: jest.fn() };
      const second = { list: jest.fn().mockResolvedValue([]), wipe: jest.fn() };
      open(ring(), { wallets: first as unknown as OpenPasskey['wallets'] });
      await renderDesk({}, '/wallet/wallets', true);
      expect(first.list).toHaveBeenCalledTimes(1);
      await act(async () => {
        open(ring(), { token: 'other', wallets: second as unknown as OpenPasskey['wallets'] });
      });
      expect(page('Wallets')).toBeInTheDocument();
      expect(second.list).toHaveBeenCalledTimes(1);
    });

    describe('what this wallet does not have', () => {
      const walletExit = FeatureFlags.walletExit;
      afterEach(() => {
        FeatureFlags.walletExit = walletExit;
      });

      const wiped = () => {
        const keys = ring();
        keys.bitcoinAccount = () => {
          throw new Error('The key ring has been wiped');
        };
        return keys;
      };
      it.each([
        ['no further wallets', '/wallet/wallets', () => void open()],
        ['the words of a locked wallet', '/wallet/words', () => void open(undefined, { keys: undefined })],
        ['the exit data of a locked wallet', '/wallet/other-app', () => void open(undefined, { keys: undefined })],
        ['the exit data of a wiped ring', '/wallet/other-app', () => void open(wiped())],
        [
          'the exit data with the switch off',
          '/wallet/other-app',
          () => {
            FeatureFlags.walletExit = false;
            open();
          },
        ],
        [
          'the block of an e-mail account',
          '/wallet/block-passkey',
          () => void open(ring(), { email: 'somebody@example.com' }),
        ],
      ])('leads to the wallet without the settings: %s', async (_, path, start) => {
        start();
        await renderDesk({}, path, true);
        expect(pathname()).toBe('/wallet');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        // The next page returns to the settings again.
        await browse('/wallet/referral');
        await browse('/wallet');
        expect(settings()).toBeInTheDocument();
      });
    });

    it('opens the settings for the way back from the hardware wallets, once and only in the glass design', async () => {
      open();
      askSettings();
      const first = await renderDesk({}, '/wallet', true);
      expect(settings()).toBeInTheDocument();
      first.unmount();
      const second = await renderDesk({}, '/wallet', true);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      second.unmount();
      askSettings();
      await renderDesk();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  describe('the last passkey', () => {
    const ONLY_ONE =
      'This is your only passkey. After this, nothing opens this wallet in the DFX app. You can then reach your Bitcoin only with your 12 recovery words in another app.';

    async function openBlockSheet(): Promise<HTMLElement> {
      await renderDesk();
      await click('Settings');
      await click('Danger zone');
      await click('Block passkey');
      return screen.getByRole('dialog', { name: 'Block passkey' });
    }

    it('warns when wallet-api marks the last active passkey and blocks it with the confirmation, without looking at the words', async () => {
      // The desk works on the live session, which carries the discovered receive index after loading.
      const session = { ...open(), receiveIndex: 2 };
      mockClient.credentials.mockResolvedValue([
        { id: 'old', revokedAt: '2026-11-01T00:00:00.000Z', lastActive: false },
        { id: 'cred', revokedAt: null, lastActive: true },
      ]);
      mockClient.revoke.mockResolvedValue(undefined);
      const dialog = await openBlockSheet();
      expect(mockClient.credentials).toHaveBeenCalledWith(session);
      expect(within(dialog).getByTestId('passkey-revoke-last')).toHaveTextContent(ONLY_ONE);
      expect(within(dialog).getByRole('button', { name: 'Show recovery words now' })).toBeEnabled();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block');
      expect(mockClient.revoke).toHaveBeenCalledWith(session, { confirmLast: true });
      expect(onRevoked).toHaveBeenCalledTimes(1);
    });

    // A password wallet (CONTRIBUTING.md, password wallets are equal to PRF wallets) gets the same sheet; its words
    // dialog asks for the password instead of the passkey.
    function openPasswordAccount() {
      return open(ring(), {
        accountId: 'account-1',
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      });
    }

    it('gives a password account the same warning and its words behind the password', async () => {
      const opened = openPasswordAccount();
      mockClient.credentials.mockResolvedValue([{ id: 'cred', revokedAt: null, lastActive: true }]);
      mockClient.passwordWords.mockResolvedValueOnce(['alpha', 'beta']);
      const dialog = await openBlockSheet();
      expect(within(dialog).getByTestId('passkey-revoke-last')).toHaveTextContent(ONLY_ONE);

      await click('Show recovery words now', dialog);
      const words = wordsDialog();
      within(words)
        .getAllByRole('checkbox')
        .forEach((box) => fireEvent.click(box));
      fireEvent.change(within(words).getByLabelText('Password'), { target: { value: 'correct horse battery' } });
      await click('Show recovery phrase', words);
      expect(mockClient.passwordWords).toHaveBeenCalledWith(
        expect.objectContaining({ token: opened.token, password: opened.password }),
        'correct horse battery',
      );
      expect(mockClient.exportMnemonic).not.toHaveBeenCalled();
    });

    it('blocks the last passkey of a password account with the confirmation and asks again on LastCredential', async () => {
      const session = { ...openPasswordAccount(), receiveIndex: 2 };
      mockClient.credentials.mockResolvedValue([{ id: 'cred', revokedAt: null, lastActive: true }]);
      mockClient.revoke.mockRejectedValueOnce(Object.assign(new Error('last'), { code: 'last-credential' }));
      const sheet = await openBlockSheet();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block', sheet);
      expect(mockClient.revoke).toHaveBeenLastCalledWith(session, { confirmLast: true });
      expect(within(sheet).getByRole('alert')).toHaveTextContent(
        'This is now your only passkey. Read the warning and confirm again.',
      );
      mockClient.revoke.mockResolvedValueOnce(undefined);
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block', sheet);
      expect(mockClient.revoke).toHaveBeenLastCalledWith(session, { confirmLast: true });
      expect(onRevoked).toHaveBeenCalledTimes(1);
    });

    it('drops the warning when another passkey stays active and blocks without the confirmation', async () => {
      // The desk works on the live session, which carries the discovered receive index after loading.
      const session = { ...open(), receiveIndex: 2 };
      mockClient.credentials.mockResolvedValue([
        { id: 'cred', revokedAt: null, lastActive: false },
        { id: 'other', revokedAt: null, lastActive: false },
      ]);
      mockClient.revoke.mockResolvedValue(undefined);
      const dialog = await openBlockSheet();
      expect(within(dialog).queryByTestId('passkey-revoke-last')).not.toBeInTheDocument();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block');
      expect(mockClient.revoke).toHaveBeenCalledWith(session, { confirmLast: false });
    });

    it('does not count the list itself: one active passkey without lastActive gets no warning', async () => {
      // The desk works on the live session, which carries the discovered receive index after loading.
      const session = { ...open(), receiveIndex: 2 };
      mockClient.credentials.mockResolvedValue([{ id: 'cred', revokedAt: null }]);
      mockClient.revoke.mockResolvedValue(undefined);
      const dialog = await openBlockSheet();
      expect(within(dialog).queryByTestId('passkey-revoke-last')).not.toBeInTheDocument();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block');
      expect(mockClient.revoke).toHaveBeenCalledWith(session, { confirmLast: false });
    });

    it('keeps the warning when the passkey list cannot be loaded', async () => {
      // The desk works on the live session, which carries the discovered receive index after loading.
      const session = { ...open(), receiveIndex: 2 };
      mockClient.credentials.mockRejectedValue(new Error('SessionInvalid'));
      mockClient.revoke.mockResolvedValue(undefined);
      const dialog = await openBlockSheet();
      expect(within(dialog).getByTestId('passkey-revoke-last')).toBeInTheDocument();
      expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block');
      expect(mockClient.revoke).toHaveBeenCalledWith(session, { confirmLast: true });
    });

    it('asks again when wallet-api answers that the passkey became the last one', async () => {
      // The desk works on the live session, which carries the discovered receive index after loading.
      const session = { ...open(), receiveIndex: 2 };
      mockClient.credentials.mockResolvedValue([
        { id: 'cred', revokedAt: null, lastActive: false },
        { id: 'other', revokedAt: null, lastActive: false },
      ]);
      mockClient.revoke.mockRejectedValueOnce(Object.assign(new Error('last'), { code: 'last-credential' }));
      const dialog = await openBlockSheet();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block');
      expect(mockClient.revoke).toHaveBeenLastCalledWith(session, { confirmLast: false });
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        'This is now your only passkey. Read the warning and confirm again.',
      );
      expect(within(dialog).getByTestId('passkey-revoke-last')).toHaveTextContent(ONLY_ONE);
      expect(screen.getByLabelText('I understand that this cannot be undone.')).not.toBeChecked();
      expect(within(dialog).getByRole('button', { name: 'Block', exact: true })).toBeDisabled();
      expect(getOpenPasskey()).toEqual(session);
      // The refused passkey stays active, so its wallet stays unlocked on this device.
      expect(mockClient.forgetOnDevice).not.toHaveBeenCalled();

      mockClient.revoke.mockResolvedValueOnce(undefined);
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block');
      expect(mockClient.revoke).toHaveBeenLastCalledWith(session, { confirmLast: true });
      expect(mockClient.forgetOnDevice).toHaveBeenCalledTimes(1);
      expect(mockClient.forgetOnDevice).toHaveBeenCalledWith(session);
      expect(onRevoked).toHaveBeenCalledTimes(1);
    });

    it('keeps the warning when the passkey list answers only after a refusal', async () => {
      open();
      let answer: (rows: unknown[]) => void = () => undefined;
      mockClient.credentials.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      mockClient.revoke.mockRejectedValueOnce(Object.assign(new Error('last'), { code: 'last-credential' }));
      const dialog = await openBlockSheet();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block');
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        'This is now your only passkey. Read the warning and confirm again.',
      );
      // The list was asked before the refusal and still names two active passkeys: it no longer counts.
      await act(async () =>
        answer([
          { id: 'cred', revokedAt: null, lastActive: false },
          { id: 'other', revokedAt: null, lastActive: false },
        ]),
      );
      expect(within(dialog).getByTestId('passkey-revoke-last')).toHaveTextContent(ONLY_ONE);
    });

    it('drops a last-passkey refusal for a session that was replaced meanwhile', async () => {
      open();
      mockClient.revoke.mockImplementationOnce(async () => {
        open(ring(), { token: 'replaced' });
        throw Object.assign(new Error('last'), { code: 'last-credential' });
      });
      await openBlockSheet();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block');
      expect(getOpenPasskey()?.token).toBe('replaced');
      expect(screen.queryByRole('dialog', { name: 'Block passkey' })).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(mockClient.forgetOnDevice).not.toHaveBeenCalled();
      expect(onRevoked).not.toHaveBeenCalled();
    });

    it('ignores a passkey list that answers after the sheet closed', async () => {
      open();
      let answer: (rows: unknown[]) => void = () => undefined;
      mockClient.credentials.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      await openBlockSheet();
      await click('Cancel');
      mockClient.credentials.mockReturnValueOnce(new Promise(() => undefined));
      await click('Settings');
      await click('Danger zone');
      await click('Block passkey');
      await act(async () =>
        answer([
          { id: 'cred', revokedAt: null, lastActive: false },
          { id: 'other', revokedAt: null, lastActive: false },
        ]),
      );
      expect(screen.getByTestId('passkey-revoke-last')).toBeInTheDocument();
    });

    it('opens the words from the warning and starts the next block sheet unconfirmed', async () => {
      open();
      mockClient.exportMnemonic.mockResolvedValue(['alpha']);
      const dialog = await openBlockSheet();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Show recovery words now', dialog);
      expect(screen.queryByRole('dialog', { name: 'Block passkey' })).not.toBeInTheDocument();
      await confirmWarningsAndReveal();
      expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('alpha');
      await click('Done');
      await click('Settings');
      await click('Danger zone');
      await click('Block passkey');
      expect(screen.getByLabelText('I understand that this cannot be undone.')).not.toBeChecked();
      expect(mockClient.revoke).not.toHaveBeenCalled();
    });

    it('opens no words while an action runs', async () => {
      open();
      let finish: () => void = () => undefined;
      mockClient.revoke.mockReturnValueOnce(new Promise<void>((resolve) => (finish = () => resolve())));
      const dialog = await openBlockSheet();
      const words = within(dialog).getByRole('button', { name: 'Show recovery words now' });
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await act(async () => {
        fireEvent.click(within(dialog).getByRole('button', { name: 'Block', exact: true }));
        fireEvent.click(words);
      });
      expect(screen.getByRole('dialog', { name: 'Block passkey' })).toBeInTheDocument();
      await act(async () => finish());
      expect(onRevoked).toHaveBeenCalledTimes(1);
    });

    it('blocks without warning, list or confirmation while lastPasskeyWarning is off', async () => {
      FeatureFlags.lastPasskeyWarning = false;
      const session = { ...open(), receiveIndex: 2 };
      mockClient.revoke.mockResolvedValue(undefined);
      const dialog = await openBlockSheet();
      expect(within(dialog).queryByTestId('passkey-revoke-last')).not.toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: 'Show recovery words now' })).not.toBeInTheDocument();
      expect(mockClient.credentials).not.toHaveBeenCalled();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block');
      expect(mockClient.revoke).toHaveBeenCalledWith(session, { confirmLast: false });
      expect(onRevoked).toHaveBeenCalledTimes(1);
    });

    it('asks again with the warning when wallet-api refuses the last passkey while lastPasskeyWarning is off', async () => {
      // wallet-api's lastPasskeyConfirmation can be on while the app's switch is off: its 409 still shows the warning.
      FeatureFlags.lastPasskeyWarning = false;
      const session = { ...open(), receiveIndex: 2 };
      mockClient.revoke.mockRejectedValueOnce(Object.assign(new Error('last'), { code: 'last-credential' }));
      const dialog = await openBlockSheet();
      expect(mockClient.credentials).not.toHaveBeenCalled();
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block');
      expect(mockClient.revoke).toHaveBeenLastCalledWith(session, { confirmLast: false });
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        'This is now your only passkey. Read the warning and confirm again.',
      );
      expect(within(dialog).getByTestId('passkey-revoke-last')).toHaveTextContent(ONLY_ONE);
      expect(within(dialog).getByRole('button', { name: 'Show recovery words now' })).toBeInTheDocument();
      expect(screen.getByLabelText('I understand that this cannot be undone.')).not.toBeChecked();
      expect(mockClient.forgetOnDevice).not.toHaveBeenCalled();

      mockClient.revoke.mockResolvedValueOnce(undefined);
      fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
      await click('Block');
      expect(mockClient.revoke).toHaveBeenLastCalledWith(session, { confirmLast: true });
      expect(mockClient.credentials).not.toHaveBeenCalled();
      expect(onRevoked).toHaveBeenCalledTimes(1);
    });

    it('keeps the warning without the words button for a session that cannot show them', async () => {
      open(undefined, { keys: undefined });
      const dialog = await openBlockSheet();
      expect(within(dialog).getByTestId('passkey-revoke-last')).toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: 'Show recovery words now' })).not.toBeInTheDocument();
    });
  });

  it('checks the status, exports the words and revokes a session wallet-api opened without a credential id', async () => {
    const keys = ring();
    // wallet-api's register/finish and authenticate/finish name no credential; the SDK pins it instead.
    const session = { ...open(keys, { credentialId: undefined }), receiveIndex: 2 };
    mockClient.credentials.mockResolvedValue([{}]);
    mockClient.exportMnemonic.mockResolvedValue(['alpha']);
    mockClient.revoke.mockResolvedValue(undefined);
    await renderDesk();
    await click('Settings');
    const dialog = screen.getByRole('dialog', { name: 'Settings' });

    expect(within(dialog).getByRole('button', { name: 'Check passkey status' })).toBeEnabled();
    await click('Check passkey status', dialog);
    expect(mockClient.credentials).toHaveBeenCalledWith(session);
    expect(within(dialog).getByText('Passkeys on this account: 1.')).toBeInTheDocument();

    await click('Export', dialog);
    await click(/Export recovery phrase/, dialog);
    await confirmWarningsAndReveal();
    expect(mockClient.exportMnemonic).toHaveBeenCalledWith(session);
    expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('alpha');
  });

  it('revokes a session without a credential id and closes the wallet', async () => {
    const keys = ring();
    const session = { ...open(keys, { credentialId: undefined }), receiveIndex: 2 };
    mockClient.revoke.mockResolvedValue(undefined);
    await renderDesk();
    await click('Settings');
    await click('Danger zone');
    await click('Block passkey');
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    await click('Block');
    expect(mockClient.revoke).toHaveBeenCalledWith(session, { confirmLast: true });
    expect(keys.wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(onRevoked).toHaveBeenCalledTimes(1);
  });

  it('keeps the revoke dialog with the error and does not end a replaced session', async () => {
    open();
    mockClient.revoke.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    await renderDesk();
    await click('Settings');
    await click('Danger zone');
    await click('Block passkey');
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    await click('Block');
    expect(screen.getByRole('alert')).toHaveTextContent('The passkey was not confirmed. Please try again.');

    mockClient.revoke.mockImplementationOnce(async () => {
      open(ring(), { token: 'replaced' });
    });
    await click('Block');
    expect(getOpenPasskey()?.token).toBe('replaced');
    expect(onRevoked).not.toHaveBeenCalled();
  });

  it('opens the wallet-outside-DFX sheet from the settings and copies its public data', async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: true, evm: true, spark: false },
    });
    try {
      open();
      await renderDesk();
      await click('Settings');
      await click('Export');
      await click(/Open your wallet outside DFX/);
      const dialog = screen.getByRole('dialog', { name: 'Open your wallet outside DFX' });
      expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
      // The first receive address is index 0 of the receive chain, derived on the device.
      expect(within(dialog).getByTestId('passkey-exit-address')).toHaveTextContent('bcrt1qreceiveaddress0');
      expect(within(dialog).getByTestId('passkey-exit-restore')).toHaveTextContent("m/84'/1'/0'");
      expect(within(dialog).getByTestId('passkey-exit-restore')).toHaveTextContent('Ethereum & EVM (MetaMask)');
      expect(within(dialog).getByTestId('passkey-exit-watch')).toHaveTextContent('0badc0de');
      expect(within(dialog).getByTestId('passkey-exit-multipath')).toHaveTextContent(
        'wpkh([0badc0de/84h/1h/0h]tpubACCOUNT/<0;1>/*)',
      );
      expect(within(dialog).getByTestId('passkey-exit-xpub')).toHaveTextContent('tpubACCOUNT');
      expect(within(dialog).getByTestId('passkey-exit-zpub')).toHaveTextContent('vpubACCOUNT');
      // Without an app language the guide opens in English.
      expect(within(dialog).getByRole('link', { name: 'Read the step-by-step guide' })).toHaveAttribute(
        'href',
        'https://docs.dfx.swiss/en/wallet-exit.html',
      );
      // Showing the data asks nothing of the passkey or wallet-api.
      expect(mockClient.exportMnemonic).not.toHaveBeenCalled();

      await click('Copy: Descriptor', dialog);
      expect(writeText).toHaveBeenCalledWith('wpkh([0badc0de/84h/1h/0h]tpubACCOUNT/<0;1>/*)');
      expect(screen.getByRole('status')).toHaveTextContent('Copied');

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    } finally {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it('keeps the settings with a note when the exit data cannot be derived', async () => {
    const keys = ring();
    keys.bitcoinAccount = () => {
      throw new Error('The key ring has been wiped');
    };
    open(keys);
    await renderDesk();
    await click('Settings');
    await click('Export');
    await click(/Open your wallet outside DFX/);
    const settings = screen.getByRole('dialog', { name: 'Settings' });
    // An error of this device shows the general sentence (M-14), never its raw message.
    expect(within(settings).getByRole('alert')).toHaveTextContent(
      'Something went wrong. Your bitcoin is safe. Please try again.',
    );
    expect(within(settings).getByRole('alert')).not.toHaveTextContent('The key ring has been wiped');
    expect(screen.queryByRole('dialog', { name: 'Open your wallet outside DFX' })).not.toBeInTheDocument();
  });

  it('hides the MetaMask path without EVM and opens no exit sheet for a locked ring', async () => {
    open();
    const first = await renderDesk();
    await click('Settings');
    await click('Export');
    await click(/Open your wallet outside DFX/);
    const dialog = screen.getByRole('dialog', { name: 'Open your wallet outside DFX' });
    expect(within(dialog).getByTestId('passkey-exit-restore')).not.toHaveTextContent('MetaMask');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    first.unmount();

    open(undefined, { keys: undefined });
    await renderDesk();
    await click('Settings');
    await click('Export');
    await click(/Open your wallet outside DFX/);
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Open your wallet outside DFX' })).not.toBeInTheDocument();
  });

  it('offers no way out of DFX while the switch walletExit is off', async () => {
    const original = FeatureFlags.walletExit;
    FeatureFlags.walletExit = false;
    try {
      open();
      await renderDesk();
      await click('Settings');
      const settings = screen.getByRole('dialog', { name: 'Settings' });
      await click('Export', settings);
      expect(within(settings).getByRole('button', { name: /Export recovery phrase/ })).toBeInTheDocument();
      expect(within(settings).queryByRole('button', { name: /Open your wallet outside DFX/ })).not.toBeInTheDocument();
      expect(within(settings).queryByRole('button', { name: 'Advanced' })).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: 'Open your wallet outside DFX' })).not.toBeInTheDocument();
    } finally {
      FeatureFlags.walletExit = original;
    }
  });

  it('closes Export and the danger zone again each time the settings open', async () => {
    open();
    await renderDesk();
    await click('Settings');
    let settings = screen.getByRole('dialog', { name: 'Settings' });
    expect(within(settings).queryByRole('button', { name: /Open your wallet outside DFX/ })).not.toBeInTheDocument();
    expect(within(settings).queryByRole('button', { name: 'Block passkey' })).not.toBeInTheDocument();
    await click('Export', settings);
    await click('Danger zone', settings);
    expect(within(settings).getByRole('button', { name: /Open your wallet outside DFX/ })).toBeInTheDocument();
    expect(within(settings).getByRole('button', { name: 'Block passkey' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();
    await click('Settings');
    settings = screen.getByRole('dialog', { name: 'Settings' });
    expect(within(settings).getByRole('button', { name: 'Export' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(settings).getByRole('button', { name: 'Danger zone' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(settings).queryByRole('button', { name: /Open your wallet outside DFX/ })).not.toBeInTheDocument();
    expect(within(settings).queryByRole('button', { name: 'Block passkey' })).not.toBeInTheDocument();
  });

  it('copies an address, reports a missing clipboard and hides the toast after four seconds', async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      open();
      await renderDesk();
      await click('Show wallet');
      jest.useFakeTimers();
      await click('Copy address Bitcoin Regtest');
      expect(writeText).toHaveBeenCalledWith('bcrt1qreceiveaddress2');
      expect(screen.getByRole('status')).toHaveTextContent('Address copied');
      act(() => jest.advanceTimersByTime(4000));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();

      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      await click('Copy address Bitcoin Regtest');
      await click('Copy address Bitcoin Regtest');
      expect(screen.getByRole('status')).toHaveTextContent('Clipboard is not available.');
      fireEvent.click(screen.getByRole('status'));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
      if (previous) Object.defineProperty(navigator, 'clipboard', previous);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it('closes an open sheet when another session replaces this one and on Escape', async () => {
    open();
    await renderDesk();
    await click('Settings');
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await click('Settings');
    await act(async () => {
      open(ring(), { token: 'other' });
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('drops recovery words when the ring changes during the export', async () => {
    let finish: (words: string[]) => void = () => undefined;
    mockClient.exportMnemonic.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const session = open();
    await renderDesk();
    await click('Settings');
    await click('Export');
    await click(/Export recovery phrase/);
    await confirmWarningsAndReveal();
    expect(mockClient.exportMnemonic).toHaveBeenCalledTimes(1);
    await act(async () => {
      setOpenPasskey({ ...session, keys: ring() as never });
    });
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();
    await act(async () => finish(['late']));
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
  });

  it('opens the home link, and the bottom Close of settings closes only the sheet', async () => {
    const onHome = jest.fn();
    const session = open();
    await renderDesk({ onHome });
    fireEvent.click(screen.getByRole('link', { name: 'Wallet home' }));
    expect(onHome).toHaveBeenCalledTimes(1);
    await click('Settings');
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    const closes = screen.getAllByRole('button', { name: 'Close' });
    fireEvent.click(closes[closes.length - 1]);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument());
    expect(onCancel).not.toHaveBeenCalled();
    expect(getOpenPasskey()).toMatchObject({ token: session.token, keys: session.keys });
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
  });

  it('starts with the currency stored on this device', async () => {
    localStorage.setItem('dfx.wallet.currency', 'EUR');
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('10.50 €'));
    expect(mockGetBalanceHistory).toHaveBeenCalledWith(
      'BitcoinRegtest',
      expect.objectContaining({ currency: 'eur', period: '1w' }),
    );
    expect(mockGetBalanceHistory).not.toHaveBeenCalledWith(
      'BitcoinRegtest',
      expect.objectContaining({ currency: 'chf' }),
    );
  });

  it('ends the wallet even when the DFX sign-out fails', async () => {
    mockDisconnect.mockRejectedValueOnce(new Error('offline'));
    const keys = ring();
    open(keys);
    await renderDesk();
    await click('Settings');
    await click('Use another passkey');
    await act(async () => undefined);
    expect(keys.wipe).toHaveBeenCalledTimes(1);
    expect(mockDisconnect).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(screen.getByTestId('empty-desk')).toBeInTheDocument();
  });

  it('keeps the words for an update of the same ring and leaves another sheet open when the ring changes', async () => {
    mockClient.exportMnemonic.mockResolvedValue(['alpha']);
    open();
    await renderDesk();
    await click('Settings');
    await click('Export');
    await click(/Export recovery phrase/);
    await confirmWarningsAndReveal();
    expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('alpha');

    // The same session with the same ring, only a new receive index: the words stay.
    await act(async () => {
      setOpenPasskey({ ...(getOpenPasskey() as OpenPasskey), receiveIndex: 7 });
    });
    expect(screen.getByTestId('passkey-recovery-words')).toHaveTextContent('alpha');

    // jsdom does not make the desk behind a sheet inert, so the card's Settings button still takes a
    // click and replaces the words sheet with the settings sheet while the words are held.
    await click('Settings');
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Export recovery phrase' })).not.toBeInTheDocument();

    // A ring change drops the held words but closes only a words sheet; the settings sheet stays.
    await act(async () => {
      setOpenPasskey({ ...(getOpenPasskey() as OpenPasskey), keys: ring() as never });
    });
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    await click('Export');
    await click(/Export recovery phrase/);
    expect(screen.queryByTestId('passkey-recovery-words')).not.toBeInTheDocument();
    expect(mockClient.exportMnemonic).toHaveBeenCalledTimes(1);
  });

  it('starts no second action while one runs and keeps the sheet open on Escape', async () => {
    let finish: (rows: unknown[]) => void = () => undefined;
    mockClient.credentials.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    mockClient.diagnostics.mockResolvedValue(undefined);
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    open();
    await renderDesk();
    await click('Settings');
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    await click('Danger zone', dialog);

    // All three clicks land before the busy state renders, so their buttons are still enabled; only
    // the first one starts.
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Check passkey status' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Record a diagnostic' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Block passkey' }));
    });
    expect(mockClient.credentials).toHaveBeenCalledTimes(1);
    expect(mockCheckPasskeyPlatform).not.toHaveBeenCalled();
    expect(mockClient.diagnostics).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('I understand that this cannot be undone.')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();

    // Escape does not close the sheet while its action runs.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();

    await act(async () => finish([{}]));
    const settings = screen.getByRole('dialog', { name: 'Settings' });
    expect(within(settings).getByText('Passkeys on this account: 1.')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('drops the result of a settings action whose sheet closed before it ended', async () => {
    mockCheckPasskeyPlatform.mockResolvedValue({ available: true, prf: 'yes' });
    const pending: { finish: () => void } = { finish: () => undefined };
    // Each action's wallet call stays open until pending.finish() answers it.
    const hold = (mock: jest.Mock, answer: unknown) =>
      mock.mockReturnValueOnce(new Promise((resolve) => (pending.finish = () => resolve(answer))));
    const actions: [string, () => void][] = [
      [
        'Reload data',
        () =>
          hold(mockGetConfig, {
            networks: {
              Bitcoin: true,
              BitcoinMutinynet: false,
              BitcoinTestnet4: false,
              BitcoinRegtest: true,
              Spark: true,
              Lightning: true,
              Ethereum: true,
              Waystone: false,
            },
            families: { bitcoin: true },
          }),
      ],
      ['Check passkey status', () => hold(mockClient.credentials, [{}])],
      ['Record a diagnostic', () => hold(mockClient.diagnostics, undefined)],
    ];
    open();
    await renderDesk();
    for (const [label, start] of actions) {
      start();
      await click('Settings');
      await click(label, screen.getByRole('dialog', { name: 'Settings' }));
      // Leaving /wallet closes the sheet while the action runs; its late answer writes no note.
      await browse('/wallet/receive');
      expect(within(page('Receive')).getByRole('button', { name: 'Back' })).toBeDisabled();
      await act(async () => pending.finish());
      await waitFor(() => expect(within(page('Receive')).getByRole('button', { name: 'Back' })).toBeEnabled());
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(screen.queryByText('Data reloaded.')).not.toBeInTheDocument();
      expect(screen.queryByText('Passkeys on this account: 1.')).not.toBeInTheDocument();
      expect(screen.queryByText('Diagnostic recorded.')).not.toBeInTheDocument();
      await browse('/wallet');
    }
    expect(mockClient.credentials).toHaveBeenCalledTimes(1);
    expect(mockClient.diagnostics).toHaveBeenCalledTimes(1);
  });

  it('drops a load failure, a registration failure and an account that arrive after the session changed', async () => {
    let failConfig: (error: Error) => void = () => undefined;
    let failSync: (error: Error) => void = () => undefined;
    mockGetConfig.mockReturnValueOnce(new Promise((_resolve, reject) => (failConfig = reject)));
    mockClient.syncAddresses.mockReturnValueOnce(new Promise((_resolve, reject) => (failSync = reject)));
    open();
    await renderDesk();
    await act(async () => {
      open(ring(), { token: 'newer' });
    });
    await waitFor(() => expect(getOpenPasskey()).toMatchObject({ token: 'newer', receiveIndex: 2 }));
    await act(async () => {
      failConfig(new Error('config offline'));
      failSync(new Error('sync offline'));
    });
    await act(async () => undefined);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    // An account answer for a replaced session is not shown either.
    const late: { finish?: () => void } = {};
    mockGetAccount.mockImplementationOnce(
      (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) =>
        new Promise((resolve) => {
          late.finish = () =>
            resolve(
              account(2)(body).then((answer) => ({
                ...answer,
                history: [{ txid: 'late', confirmed: true, time: 1764288000, netAmount: 99000, direction: 'incoming' }],
              })),
            );
        }),
    );
    await act(async () => {
      open(ring(), { token: 'newest' });
    });
    await waitFor(() => expect(late.finish).toBeDefined());
    await act(async () => {
      open(ring(), { token: 'last' });
    });
    await waitFor(() => expect(getOpenPasskey()).toMatchObject({ token: 'last', receiveIndex: 2 }));
    await act(async () => late.finish?.());
    await act(async () => undefined);
    expect(screen.getByText('+0.00015 BTC')).toBeInTheDocument();
    expect(screen.queryByText('+0.00099 BTC')).not.toBeInTheDocument();
    expect(getOpenPasskey()?.token).toBe('last');
  });

  it('does not revoke a passkey when a confirmed send is already reserved', async () => {
    const keys = ring();
    open(keys);
    await renderDesk();
    await click('Settings');
    const settings = screen.getByRole('dialog', { name: 'Settings' });
    await click('Danger zone', settings);
    const session = getOpenPasskey() as OpenPasskey;
    const operation = new Promise(() => undefined);
    // The clicks share this turn with the reservation, before the disabled state is painted.
    await act(async () => {
      expect(reserveDeskSend(session, operation, { status: 'submitting' })).toBe(true);
      fireEvent.click(within(settings).getByRole('button', { name: 'Use another passkey' }));
      fireEvent.click(within(settings).getByRole('button', { name: 'Block passkey' }));
    });
    expect(keys.wipe).not.toHaveBeenCalled();
    expect(mockClient.revoke).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Block passkey' })).not.toBeInTheDocument();
    expect(getOpenPasskey()).toMatchObject({ token: 'wallet-token' });
    expect(within(settings).getByRole('button', { name: 'Use another passkey' })).toBeDisabled();
    expect(within(settings).getByRole('button', { name: 'Block passkey' })).toBeDisabled();

    await act(async () => {
      settleDeskSend(session, operation, undefined);
    });
    await click('Block passkey', settings);
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    const blockButton = () =>
      within(screen.getByRole('dialog', { name: 'Block passkey' })).getByRole('button', { name: 'Block' });
    expect(blockButton()).toBeEnabled();
    const blocking = new Promise(() => undefined);
    await act(async () => {
      expect(reserveDeskSend(session, blocking, { status: 'submitting' })).toBe(true);
      fireEvent.click(blockButton());
    });
    expect(mockClient.revoke).not.toHaveBeenCalled();
    expect(keys.wipe).not.toHaveBeenCalled();
    expect(getOpenPasskey()).toMatchObject({ token: 'wallet-token' });
    expect(screen.getByRole('dialog', { name: 'Block passkey' })).toBeInTheDocument();
    expect(blockButton()).toBeDisabled();

    await act(async () => {
      settleDeskSend(session, blocking, undefined);
    });
    expect(blockButton()).toBeEnabled();
  });

  it('uses a sell payment as the desk lock and never joins its operation as a desk send', async () => {
    const keys = ring();
    const session = open(keys);
    await renderDesk();
    await click('Settings');
    const settings = screen.getByRole('dialog', { name: 'Settings' });
    await click('Danger zone', settings);
    const sellOperation = new Promise(() => undefined);

    await act(async () => {
      expect(reserveSellPayment(session, sellOperation)).toBe(true);
    });
    expect(getDeskSend()).toEqual({ kind: 'sell', session, operation: sellOperation });
    expect(screen.getByRole('button', { name: 'Settings' })).toBeDisabled();
    expect(within(settings).getByRole('button', { name: 'Use another passkey' })).toBeDisabled();
    expect(within(settings).getByRole('button', { name: 'Block passkey' })).toBeDisabled();
    fireEvent.click(within(settings).getByRole('button', { name: 'Use another passkey' }));
    fireEvent.click(within(settings).getByRole('button', { name: 'Block passkey' }));
    expect(keys.wipe).not.toHaveBeenCalled();
    expect(mockClient.revoke).not.toHaveBeenCalled();

    await browse('/wallet');
    expect(actionButton('Receive')).toBeDisabled();
    expect(actionButton('Send')).toBeDisabled();
    await browse('/wallet/receive');
    expect(within(page('Receive')).getByRole('button', { name: 'Bank purchase' })).toBeDisabled();
    await browse('/wallet/send/address');
    expect(within(page('Send Bitcoin to an address')).getByRole('button', { name: 'Bank account' })).toBeDisabled();
    const { send } = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    await expect(send({ destination: 'd', amount: '1', feeRate: 'fast' }, async () => true)).rejects.toThrow(
      'Another payment from this wallet is still being sent.',
    );
    expect(mockPasskeySend).not.toHaveBeenCalled();
    expect(getDeskSend()?.operation).toBe(sellOperation);

    await act(async () => settleSellPayment(session, sellOperation));
  });

  it('does not submit a payment while a revoke from an unmounted desk is still running', async () => {
    let finishRevoke: () => void = () => undefined;
    mockClient.revoke.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishRevoke = resolve;
        }),
    );
    mockPasskeySend.mockImplementation(async (_input: unknown, check: ReviewCheck) => {
      await Promise.resolve();
      const accepted = await check(preparedPayment(), CHANGE);
      if (!accepted) return { txid: 'declined' };
      return { txid: 'submitted' };
    });
    const keys = ring();
    open(keys);
    const view = await renderDesk();
    await click('Settings');
    await click('Danger zone');
    await click('Block passkey');
    fireEvent.click(screen.getByLabelText('I understand that this cannot be undone.'));
    await click('Block');
    expect(mockClient.revoke).toHaveBeenCalledTimes(1);
    view.unmount();

    await renderDesk({}, '/wallet/send/address');
    const { send } = mockSendPanel.mock.calls.at(-1)?.[0] as SendPanelProps;
    let sent: unknown;
    await act(async () => {
      sent = await send({ destination: PAY, amount: '1', feeRate: 'fast' }, async () => true);
    });
    expect(sent).toEqual({ txid: 'declined' });
    expect(getDeskSend()).toBeUndefined();
    expect(keys.wipe).not.toHaveBeenCalled();
    expect(onRevoked).not.toHaveBeenCalled();

    await act(async () => {
      finishRevoke();
    });
    await waitFor(() => expect(keys.wipe).toHaveBeenCalledTimes(1));
    expect(getOpenPasskey()).toBeUndefined();
    expect(onRevoked).toHaveBeenCalledTimes(1);
  });

  // A password wallet is a full passkey wallet: the section, its DFX sign-in and its actions are the same for a
  // session the password opened (CONTRIBUTING.md, "Password wallets are equal to PRF wallets").
  describe.each([
    ['a PRF session', () => open()],
    [
      'a password session',
      () =>
        open(ring(), {
          accountId: 'account-1',
          password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
        }),
    ],
  ])('fiat balances with %s', (_kind, openSession) => {
    // The app has no switch for the balances: wallet-api reports its own switch fiatBalances in GET /v1/wallet/config.
    const offerFiat = (fiatBalances: boolean) =>
      mockGetConfig.mockResolvedValue({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true, evm: false, spark: false },
        features: { fiatBalances },
      });
    const syncedAt = '2026-12-08T08:00:00.000Z';
    const fiat = {
      state: 'ok',
      syncedAt,
      balances: [
        {
          currency: 'EUR',
          available: '50.00',
          reserved: '10.00',
          pending: '0.00',
          total: '60.00',
          state: 'ok',
          syncedAt,
        },
        {
          currency: 'CHF',
          available: '0.00',
          reserved: '0.00',
          pending: '5.00',
          total: '0.00',
          state: 'ok',
          syncedAt,
        },
      ],
    };

    it('shows the EUR and CHF balances of wallet-api while the switch is on', async () => {
      offerFiat(true);
      mockGetFiatBalances.mockResolvedValue(fiat);
      openSession();
      await renderDesk();

      const section = screen.getByRole('region', { name: 'Cash balances' });
      expect(within(section).getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 50.00');
      expect(within(section).getByTestId('passkey-fiat-available-CHF')).toHaveTextContent('CHF 0.00');
    });

    it('signs in to DFX with the keys of the open wallet and then opens the order page of the action', async () => {
      offerFiat(true);
      mockGetFiatBalances.mockResolvedValue(fiat);
      const session = openSession();
      await renderDesk();

      await click('Pay out EUR');

      expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
      // As path and search, so the router hook lets this action and currency win over any left in the URL.
      expect(mockNavigate).toHaveBeenCalledWith({
        pathname: '/wallet/fiat-balance',
        search: '?action=payout&currency=EUR',
      });
      expect(routerLocation.pathname).toBe('/wallet/fiat-balance');
      expect(routerLocation.search).toBe('?action=payout&currency=EUR');
    });

    it('shows the action that waits for the DFX sign-in and a failed sign-in in the section', async () => {
      offerFiat(true);
      mockGetFiatBalances.mockResolvedValue(fiat);
      let fail: (error: Error) => void = () => undefined;
      mockConnect.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
      openSession();
      await renderDesk({}, '/wallet', true);
      const section = screen.getByRole('region', { name: 'Cash balances' });

      await click('Deposit CHF');
      const waiting = within(section).getByRole('button', { name: 'Deposit CHF' });
      expect(waiting).toHaveTextContent('Opening…');
      expect(waiting).toHaveAttribute('aria-busy', 'true');
      expect(within(section).getByRole('button', { name: 'Buy EUR' })).toBeDisabled();
      expect(within(section).getByRole('button', { name: 'Buy EUR' })).toHaveTextContent('Buy');

      await act(async () => fail(new Error('Signature rejected')));
      expect(mockNavigate).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: '/wallet/fiat-balance' }));
      expect(within(section).getByTestId('passkey-fiat-dfx')).toHaveTextContent('DFX could not be reached');
      expect(screen.getAllByText('DFX could not be reached')).toHaveLength(1);
      expect(within(section).getByRole('button', { name: 'Deposit CHF' })).toHaveTextContent('Deposit');
      expect(within(section).getByRole('button', { name: 'Deposit CHF' })).toBeEnabled();

      // A new attempt clears the failure; a bank tile's sign-in is not the section's.
      await click('Buy EUR');
      expect(within(section).queryByTestId('passkey-fiat-dfx')).not.toBeInTheDocument();
      expect(mockNavigate).toHaveBeenCalledWith({
        pathname: '/wallet/fiat-balance',
        search: '?action=buy&currency=EUR',
      });
    });

    it('does not show the failed sign-in of a bank tile in the section', async () => {
      offerFiat(true);
      mockGetFiatBalances.mockResolvedValue(fiat);
      openSession();
      await renderDesk();
      await click('Pay out EUR');
      expect(mockNavigate).toHaveBeenCalledWith({
        pathname: '/wallet/fiat-balance',
        search: '?action=payout&currency=EUR',
      });

      await browse('/wallet');
      // Another DFX session is open now, so the sell page signs in itself, and that sign-in fails.
      mockOwnSession = false;
      mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
      await browse('/wallet/sell');
      expect(within(page('Sell')).getByRole('alert')).toHaveTextContent('DFX could not be reached');
      await browse('/wallet');
      expect(screen.queryByTestId('passkey-fiat-dfx')).not.toBeInTheDocument();
    });

    it('keeps the newest load when an older one answers later', async () => {
      offerFiat(true);
      let late: (value: unknown) => void = () => undefined;
      let lateFail: (reason: unknown) => void = () => undefined;
      mockGetFiatBalances
        .mockImplementationOnce(() => new Promise((resolve) => (late = resolve)))
        .mockImplementationOnce(() => Promise.resolve(fiat))
        .mockImplementationOnce(() => new Promise((_resolve, reject) => (lateFail = reject)))
        .mockImplementationOnce(() => Promise.resolve(fiat));
      openSession();
      await renderDesk();
      expect(screen.getByText('Loading balances…')).toBeInTheDocument();

      await click('Settings');
      await click('Reload data');
      await waitFor(() => expect(screen.getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 50.00'));
      await act(async () => late({ ...fiat, balances: [], state: 'notLinked' }));
      expect(screen.getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 50.00');
      expect(screen.queryByTestId('passkey-fiat-state')).not.toBeInTheDocument();

      await click('Settings');
      await click('Reload data');
      await click('Settings');
      await click('Reload data');
      await waitFor(() => expect(mockGetFiatBalances).toHaveBeenCalledTimes(4));
      await act(async () => lateFail(new Error('late')));
      expect(screen.getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 50.00');
      expect(screen.queryByText('Balances are not available right now.')).not.toBeInTheDocument();
    });

    it('shows a failed load in the section only and loads again on Reload data', async () => {
      offerFiat(true);
      mockGetFiatBalances.mockRejectedValueOnce(new Error('wallet-api offline'));
      openSession();
      await renderDesk();

      const section = screen.getByRole('region', { name: 'Cash balances' });
      expect(within(section).getByRole('alert')).toHaveTextContent('Balances are not available right now.');
      expect(screen.getByText('Received Bitcoin')).toBeInTheDocument();

      mockGetFiatBalances.mockResolvedValueOnce(fiat);
      await click('Settings');
      await click('Reload data');
      await waitFor(() => expect(screen.getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 50.00'));
      expect(mockGetFiatBalances).toHaveBeenCalledTimes(2);
    });

    // A reload whose config answer fails starts no fiat load: the section shows the failure instead of loading forever.
    it('shows the balances as failed when the config of a reload does not answer', async () => {
      offerFiat(true);
      mockGetFiatBalances.mockResolvedValue(fiat);
      openSession();
      await renderDesk();
      await waitFor(() => expect(screen.getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 50.00'));

      mockGetConfig.mockRejectedValueOnce(new Error('config offline'));
      await click('Settings');
      await click('Reload data');

      const section = screen.getByRole('region', { name: 'Cash balances' });
      await waitFor(() =>
        expect(within(section).getByRole('alert')).toHaveTextContent('Balances are not available right now.'),
      );
      expect(screen.queryByText('Loading balances…')).not.toBeInTheDocument();
      expect(mockGetFiatBalances).toHaveBeenCalledTimes(1);
    });

    it('hides the section while wallet-api has the balances switched off', async () => {
      offerFiat(true);
      openSession();
      await renderDesk();

      expect(mockGetFiatBalances).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('region', { name: 'Cash balances' })).not.toBeInTheDocument();
    });

    it('drops an answer that arrives after the desk is gone', async () => {
      offerFiat(true);
      let answer: (value: unknown) => void = () => undefined;
      let fail: (reason: unknown) => void = () => undefined;
      mockGetFiatBalances
        .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
        .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
      openSession();
      const first = await renderDesk();
      expect(mockGetFiatBalances).toHaveBeenCalledTimes(1);
      first.unmount();
      await act(async () => answer(fiat));

      const second = await renderDesk();
      expect(mockGetFiatBalances).toHaveBeenCalledTimes(2);
      second.unmount();
      await act(async () => fail(new Error('late')));
      expect(screen.queryByRole('region', { name: 'Cash balances' })).not.toBeInTheDocument();
    });

    it('neither asks wallet-api nor shows the section while its config reports the switch off', async () => {
      offerFiat(false);
      openSession();
      await renderDesk();

      expect(mockGetFiatBalances).not.toHaveBeenCalled();
      expect(screen.queryByRole('region', { name: 'Cash balances' })).not.toBeInTheDocument();
      expect(screen.queryByText('Loading balances…')).not.toBeInTheDocument();
    });

    // An older wallet-api answers without `features`: an absent switch counts as off.
    it('neither asks wallet-api nor shows the section while its config does not report the switch', async () => {
      openSession();
      await renderDesk();

      expect(mockGetConfig).toHaveBeenCalled();
      expect(mockGetFiatBalances).not.toHaveBeenCalled();
      expect(screen.queryByRole('region', { name: 'Cash balances' })).not.toBeInTheDocument();
    });

    // #2149: the DFX link made at a DFX login of the desk marks its wallet session outside the desk (the sign-in mounts the
    // desk anew in the app, and the link answers to the desk that started it); the live desk of that session then reads
    // the balances once more, once, while its section says the account is not linked.
    describe('after the DFX link at a login of the desk', () => {
      const notLinked = { state: 'notLinked', syncedAt: null, balances: [] };
      const NOT_LINKED = 'Your DFX account is not linked to this wallet yet. An action below signs you in to DFX.';

      afterEach(() => {
        mockGrantHistory.mockReset();
      });

      function withLink(state: string, save: () => Promise<unknown> = async () => ({ state: 'active' })) {
        const getDfxLink = jest.fn().mockResolvedValue({ state });
        const saveDfxLink = jest.fn(save);
        withBusinessHistory(jest.fn().mockResolvedValue({ entries: [], nextCursor: null }), {
          getDfxLink,
          saveDfxLink,
        });
        mockGrantHistory.mockResolvedValue({ credential: `dfxh_${'C'.repeat(43)}`, revoke: jest.fn() });
        return { getDfxLink, saveDfxLink };
      }

      async function buy(): Promise<void> {
        await click('Receive');
        await click('Bank purchase', page('Receive'));
        await waitFor(() => expect(pathname()).toBe('/wallet/buy'));
      }

      it('reads the balances once more when the link is made and shows them without a reload', async () => {
        offerFiat(true);
        mockGetFiatBalances.mockResolvedValueOnce(notLinked).mockResolvedValue(fiat);
        const { saveDfxLink } = withLink('none');
        openSession();
        await renderDesk();
        expect(screen.getByTestId('passkey-fiat-state')).toHaveTextContent(NOT_LINKED);
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(1);

        await buy();
        await waitFor(() => expect(mockGetFiatBalances).toHaveBeenCalledTimes(2));
        expect(saveDfxLink).toHaveBeenCalledTimes(1);

        await browse('/wallet');
        const section = screen.getByRole('region', { name: 'Cash balances' });
        expect(within(section).getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 50.00');
        expect(within(section).queryByText(NOT_LINKED)).not.toBeInTheDocument();

        // Once: nothing follows by itself, and the next login of the linked wallet reads nothing, since the section shows
        // balances.
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(2);
        await buy();
        await browse('/wallet');
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(2);
      });

      it.each(['revoked', 'refused', 'revoking'])('reads nothing again while the link is %s', async (state) => {
        offerFiat(true);
        mockGetFiatBalances.mockResolvedValue(notLinked);
        const { getDfxLink } = withLink(state);
        openSession();
        await renderDesk();

        await buy();
        await waitFor(() => expect(getDfxLink).toHaveBeenCalledTimes(1));
        await browse('/wallet');

        expect(mockGetFiatBalances).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('passkey-fiat-state')).toHaveTextContent(NOT_LINKED);
      });

      it('reads nothing again when the link is stored but its answer is lost', async () => {
        offerFiat(true);
        mockGetFiatBalances.mockResolvedValue(notLinked);
        const { saveDfxLink } = withLink('none', () => Promise.reject(new Error('lost')));
        openSession();
        await renderDesk();

        await buy();
        await waitFor(() => expect(saveDfxLink).toHaveBeenCalledTimes(1));
        await browse('/wallet');

        expect(mockGetFiatBalances).toHaveBeenCalledTimes(1);
      });

      it('reads nothing while wallet-api has the balances switched off', async () => {
        offerFiat(false);
        const { saveDfxLink } = withLink('none');
        openSession();
        await renderDesk();

        await buy();
        await waitFor(() => expect(saveDfxLink).toHaveBeenCalledTimes(1));
        await browse('/wallet');

        expect(mockGetFiatBalances).not.toHaveBeenCalled();
        expect(screen.queryByRole('region', { name: 'Cash balances' })).not.toBeInTheDocument();

        // That link is done with: once wallet-api offers the balances, a reload reads them once and nothing follows.
        offerFiat(true);
        mockGetFiatBalances.mockResolvedValue(notLinked);
        await click('Settings');
        await click('Reload data');
        await waitFor(() => expect(screen.getByTestId('passkey-fiat-state')).toHaveTextContent(NOT_LINKED));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(1);
      });

      // In the app the DFX sign-in mounts the desk anew: the link answers to the desk that started it, which is gone, while
      // the first load of the new desk reads the balances before the link is stored.
      type Settle = (answer: { resolve: (value: unknown) => void; reject: (reason: unknown) => void }) => void;
      async function linkAcrossRemount(settleFirstLoad: Settle): Promise<void> {
        offerFiat(true);
        mockGetFiatBalances.mockResolvedValueOnce(notLinked);
        let save: (value: unknown) => void = () => undefined;
        const { saveDfxLink } = withLink('none', () => new Promise((resolve) => (save = resolve)));
        openSession();
        const desk = await renderDesk();
        await buy();
        await waitFor(() => expect(saveDfxLink).toHaveBeenCalledTimes(1));
        desk.unmount();

        let firstLoad = {
          resolve: (_value: unknown) => undefined as void,
          reject: (_reason: unknown) => undefined as void,
        };
        mockGetFiatBalances
          .mockImplementationOnce(() => new Promise((resolve, reject) => (firstLoad = { resolve, reject })))
          .mockResolvedValue(fiat);
        await renderDesk();
        await waitFor(() => expect(mockGetFiatBalances).toHaveBeenCalledTimes(2));
        // The link answers while the new desk's balances still load: nothing is read before their answer.
        await act(async () => save({ state: 'active' }));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(2);
        await act(async () => settleFirstLoad(firstLoad));
      }

      it('reads the balances once more in the desk the sign-in mounted anew', async () => {
        await linkAcrossRemount(({ resolve }) => resolve(notLinked));

        await waitFor(() => expect(mockGetFiatBalances).toHaveBeenCalledTimes(3));
        const section = screen.getByRole('region', { name: 'Cash balances' });
        await waitFor(() =>
          expect(within(section).getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 50.00'),
        );
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(3);
      });

      it.each([
        ['already show the link', (({ resolve }) => resolve(fiat)) as Settle],
        ['failed', (({ reject }) => reject(new Error('wallet-api offline'))) as Settle],
      ])('reads nothing more in the new desk when its balances %s', async (_case, settle) => {
        await linkAcrossRemount(settle);

        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(2);
        // The mark ended with that answer: a later reload reads once, as always, and nothing follows it.
        await click('Settings');
        await click('Reload data');
        await waitFor(() => expect(mockGetFiatBalances).toHaveBeenCalledTimes(3));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(3);
      });

      it('reads nothing for another wallet session opened before the link answered', async () => {
        offerFiat(true);
        mockGetFiatBalances.mockResolvedValue(notLinked);
        let save: (value: unknown) => void = () => undefined;
        const { saveDfxLink } = withLink('none', () => new Promise((resolve) => (save = resolve)));
        openSession();
        const desk = await renderDesk();
        await buy();
        await waitFor(() => expect(saveDfxLink).toHaveBeenCalledTimes(1));
        desk.unmount();
        await act(async () => save({ state: 'active' }));

        open(ring(), { token: 'other-wallet-token' });
        await renderDesk();
        expect(screen.getByTestId('passkey-fiat-state')).toHaveTextContent(NOT_LINKED);
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(2);
      });

      // The link answers while no desk is mounted, before the config answer of the desk mounted next: the mark waits for
      // that answer (the balances are neither known as offered nor as off yet) and then for its balances.
      it('reads the balances once more in a desk whose config answers after the link', async () => {
        offerFiat(true);
        mockGetFiatBalances.mockResolvedValueOnce(notLinked);
        let save: (value: unknown) => void = () => undefined;
        const { saveDfxLink } = withLink('none', () => new Promise((resolve) => (save = resolve)));
        openSession();
        const desk = await renderDesk();
        await buy();
        await waitFor(() => expect(saveDfxLink).toHaveBeenCalledTimes(1));
        desk.unmount();
        await act(async () => save({ state: 'active' }));

        let config: (value: unknown) => void = () => undefined;
        mockGetConfig.mockImplementationOnce(() => new Promise((resolve) => (config = resolve)));
        mockGetFiatBalances.mockResolvedValueOnce(notLinked).mockResolvedValue(fiat);
        await renderDesk();
        await waitFor(() => expect(mockGetConfig).toHaveBeenCalled());
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(1);

        await act(async () =>
          config({
            networks: {
              Bitcoin: true,
              BitcoinMutinynet: false,
              BitcoinTestnet4: false,
              BitcoinRegtest: true,
              Spark: true,
              Lightning: true,
              Ethereum: true,
              Waystone: false,
            },
            families: { bitcoin: true, evm: false, spark: false },
            features: { fiatBalances: true },
          }),
        );
        await waitFor(() => expect(mockGetFiatBalances).toHaveBeenCalledTimes(3));
        await waitFor(() => expect(screen.getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 50.00'));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(3);
      });

      // The order of the traced run in the app: the remounted desk already rests on notLinked, then the link answers
      // active, with no navigation and no other render: the mark's notification alone makes that desk read once more.
      async function remountedDeskAtRest(): Promise<(value: unknown) => void> {
        offerFiat(true);
        mockGetFiatBalances.mockResolvedValueOnce(notLinked);
        let save: (value: unknown) => void = () => undefined;
        const { saveDfxLink } = withLink('none', () => new Promise((resolve) => (save = resolve)));
        openSession();
        const desk = await renderDesk();
        await buy();
        await waitFor(() => expect(saveDfxLink).toHaveBeenCalledTimes(1));
        desk.unmount();

        mockGetFiatBalances.mockResolvedValueOnce(notLinked).mockResolvedValue(fiat);
        await renderDesk();
        await waitFor(() => expect(screen.getByTestId('passkey-fiat-state')).toHaveTextContent(NOT_LINKED));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(2);
        return save;
      }

      it('reads the balances once more in a desk that rests on not linked when the link answers', async () => {
        const save = await remountedDeskAtRest();

        await act(async () => save({ state: 'active' }));
        await waitFor(() => expect(mockGetFiatBalances).toHaveBeenCalledTimes(3));
        await waitFor(() => expect(screen.getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 50.00'));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(3);
      });

      // No session is open any more when the link answers (the wallet was locked): nothing is read with the token of the
      // session that ended, and the mark ends.
      it('reads nothing when the session was closed before the link answered', async () => {
        const save = await remountedDeskAtRest();

        act(() => setOpenPasskey(undefined));
        await act(async () => save({ state: 'active' }));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(2);

        // The mark ended: the same session opened again reads its balances once with its first load, and nothing more.
        act(() => {
          openSession();
        });
        await waitFor(() => expect(mockGetFiatBalances).toHaveBeenCalledTimes(3));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(3);
      });

      // As wallet-api answers right after a new link (its sync service has not read the DFX account yet): the one read
      // answers notSynced, the section says the balances are being loaded, and nothing asks again by itself; only a
      // reload or the next session reads them once synced.
      it('shows the loading text when the read after the link answers notSynced, and asks nothing more', async () => {
        offerFiat(true);
        mockGetFiatBalances
          .mockResolvedValueOnce(notLinked)
          .mockResolvedValue({ state: 'notSynced', syncedAt: null, balances: [] });
        withLink('none');
        openSession();
        await renderDesk();

        await buy();
        await waitFor(() => expect(mockGetFiatBalances).toHaveBeenCalledTimes(2));
        await browse('/wallet');
        const section = screen.getByRole('region', { name: 'Cash balances' });
        await waitFor(() =>
          expect(within(section).getByTestId('passkey-fiat-state')).toHaveTextContent(
            'Your balances are being loaded.',
          ),
        );
        expect(within(section).queryByText(NOT_LINKED)).not.toBeInTheDocument();

        // No poll: time passes and the next DFX login of the linked wallet reads nothing either.
        await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
        await buy();
        await browse('/wallet');
        expect(mockGetFiatBalances).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('passkey-fiat-state')).toHaveTextContent('Your balances are being loaded.');
      });
    });

    // The section waits for the config answer: before it, nothing of the balances shows and nothing is asked.
    it('shows nothing of the balances before the config answer', async () => {
      offerFiat(true);
      mockGetFiatBalances.mockResolvedValue(fiat);
      let answer: (value: unknown) => void = () => undefined;
      mockGetConfig.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      openSession();
      await renderDesk();

      expect(mockGetFiatBalances).not.toHaveBeenCalled();
      expect(screen.queryByRole('region', { name: 'Cash balances' })).not.toBeInTheDocument();

      await act(async () =>
        answer({
          networks: {
            Bitcoin: true,
            BitcoinMutinynet: false,
            BitcoinTestnet4: false,
            BitcoinRegtest: true,
            Spark: true,
            Lightning: true,
            Ethereum: true,
            Waystone: false,
          },
          families: { bitcoin: true, evm: false, spark: false },
          features: { fiatBalances: true },
        }),
      );
      await waitFor(() => expect(screen.getByTestId('passkey-fiat-available-EUR')).toHaveTextContent('€ 50.00'));
    });
  });

  describe('invitation link', () => {
    it('signs in to DFX once as soon as the passkey is open, without leaving the wallet', async () => {
      mockInvitationPending = true;
      const session = open();
      await renderDesk();
      await waitFor(() => expect(mockConnect).toHaveBeenCalledWith(session.keys, false));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Receive' })).toBeEnabled());
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(pathname()).toBe('/wallet');
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('does not sign in without an invitation or without unlocked keys', async () => {
      open();
      const first = await renderDesk();
      await waitFor(() => expect(mockGetConfig).toHaveBeenCalled());
      expect(mockConnect).not.toHaveBeenCalled();
      first.unmount();

      mockInvitationPending = true;
      open(undefined, { keys: undefined });
      await renderDesk();
      await waitFor(() => expect(mockGetConfig).toHaveBeenCalledTimes(2));
      expect(mockConnect).not.toHaveBeenCalled();
    });

    it('shows a failed invitation sign-in and leaves the next try to buy or sell', async () => {
      mockInvitationPending = true;
      mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
      const session = open();
      await renderDesk();
      // M-14: an error without a code of its own shows the general sentence, never its raw message.
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(
          'Something went wrong. Your bitcoin is safe. Please try again.',
        ),
      );
      expect(screen.queryByText(/Signature rejected/)).not.toBeInTheDocument();
      expect(mockConnect).toHaveBeenCalledTimes(1);

      await click('Receive');
      await click('Bank purchase', page('Receive'));
      expect(mockConnect).toHaveBeenCalledTimes(2);
      expect(mockConnect).toHaveBeenLastCalledWith(session.keys, false);
      expect(pathname()).toBe('/wallet/buy');
    });

    it('hands the invitation link it was given to the DFX account', async () => {
      await renderDesk({ invitation: true });
      expect(mockDfxAccountInvitation).toHaveBeenLastCalledWith(true);
    });

    it('signs another passkey in for the invitation after a busy run whose sign-in failed', async () => {
      mockInvitationPending = true;
      let fail: () => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () => new Promise<void>((_, reject) => (fail = () => reject(new Error('down')))),
      );
      open();
      await renderDesk();
      await waitFor(() => expect(mockConnect).toHaveBeenCalledTimes(1));

      // another passkey opens while the first one's sign-in is still running: its invitation waits for that run
      let next: OpenPasskey | undefined;
      act(() => {
        next = open(ring(), { token: 'next-token' });
      });
      expect(mockConnect).toHaveBeenCalledTimes(1);

      // the first sign-in failed: the invitation is still due, so the other passkey signs in for it
      await act(async () => fail());

      await waitFor(() => expect(mockConnect).toHaveBeenCalledTimes(2));
      expect(mockConnect).toHaveBeenLastCalledWith(next?.keys, false);
    });

    it('signs no other passkey in once a sign-in carried the invitation', async () => {
      mockInvitationPending = true;
      let finish: () => void = () => undefined;
      mockConnect.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = () => {
              // the hook reports the invitation carried once its sign-in succeeded
              mockInvitationPending = false;
              resolve();
            };
          }),
      );
      open();
      await renderDesk();
      await waitFor(() => expect(mockConnect).toHaveBeenCalledTimes(1));
      act(() => {
        open(ring(), { token: 'next-token' });
      });

      await act(async () => finish());

      expect(mockConnect).toHaveBeenCalledTimes(1);
    });

    // The wallet load runs in an effect before the invitation's: a passkey opened there replaces the one of the render.
    function replaceOpenPasskeyBeforeTheInvitationRun(next: () => OpenPasskey): void {
      mockGetConfig.mockImplementationOnce(() => {
        next();
        return new Promise(() => undefined);
      });
    }

    it('signs in the passkey open when the invitation run starts, once, not the one of the render', async () => {
      mockInvitationPending = true;
      const first = open();
      let replaced: OpenPasskey | undefined;
      replaceOpenPasskeyBeforeTheInvitationRun(() => (replaced = open(ring(), { token: 'replaced-token' })));

      await renderDesk();

      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(mockConnect).toHaveBeenCalledWith(replaced?.keys, false);
      expect(mockConnect).not.toHaveBeenCalledWith(first.keys, expect.anything());
    });

    it('signs in no passkey that the invitation run finds open without keys', async () => {
      mockInvitationPending = true;
      open();
      replaceOpenPasskeyBeforeTheInvitationRun(() => open(undefined, { keys: undefined, token: 'keyless-token' }));

      await renderDesk();

      expect(mockConnect).not.toHaveBeenCalled();
    });

    it('counts the sign-in of a trade page as the invitation sign-in', async () => {
      mockInvitationPending = true;
      let finish: () => void = () => undefined;
      mockConnect.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
      open();
      await renderDesk({}, '/wallet/buy');
      await waitFor(() => expect(mockConnect).toHaveBeenCalledTimes(1));

      await act(async () => finish());

      expect(mockConnect).toHaveBeenCalledTimes(1);
    });

    it('signs in only once and keeps the error note when the sign-in of a trade page fails', async () => {
      mockInvitationPending = true;
      mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
      open();
      await renderDesk({}, '/wallet/buy');

      await waitFor(() => expect(within(page('Buy')).getByRole('alert')).toHaveTextContent('DFX could not be reached'));
      expect(mockConnect).toHaveBeenCalledTimes(1);
    });

    it('does not report a failed invitation sign-in of a passkey that was closed meanwhile', async () => {
      mockInvitationPending = true;
      let fail: (error: Error) => void = () => undefined;
      mockConnect.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
      open();
      await renderDesk();
      await waitFor(() => expect(mockConnect).toHaveBeenCalledTimes(1));
      act(() => setOpenPasskey(undefined));
      await act(async () => fail(new Error('Signature rejected')));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
  });
});

// wallet-api's feature portfolioHistory on (its config): total, chart and asset list come from the pre-computed
// portfolio of wallet-api, read as soon as the config of the open session answers it on.
describe('PasskeyDesk with the portfolio', () => {
  const PORTFOLIO_ON = { portfolioHistory: true };
  const mockGetPortfolio = jest.fn();
  const mockGetPortfolioHistory = jest.fn();
  const mockGetAssets = jest.fn();

  const SYNCED_AT = '2026-12-07T12:00:00.000Z';
  const REGISTRY = {
    networks: [{ id: 'BitcoinRegtest', name: 'Bitcoin Regtest', family: 'bitcoin', testnet: true }],
    assets: [
      {
        id: 'BitcoinRegtest:BTC',
        asset: 'test:BTC',
        network: 'BitcoinRegtest',
        family: 'bitcoin',
        symbol: 'BTC',
        name: 'Bitcoin',
        decimals: 8,
        type: 'native',
        contractAddress: null,
        send: true,
        receive: true,
        sortOrder: 1,
      },
    ],
    updatedAt: SYNCED_AT,
  };

  function portfolioAnswer(currency: string, state = 'synced') {
    const syncing = state === 'syncing';
    const bitcoin = {
      assetId: 'BitcoinRegtest:BTC',
      source: 'chain',
      balance: syncing ? null : '1500000',
      value: syncing ? null : FIAT[currency] * 100,
      state,
      testValue: true,
    };
    return {
      currency,
      state,
      syncedAt: SYNCED_AT,
      pricesSyncedAt: SYNCED_AT,
      pricesStale: false,
      testValue: true,
      total: syncing ? null : FIAT[currency] * 100,
      assets: [
        bitcoin,
        // Only `holdings` makes rows: what wallet-api names in no holding is not shown.
        { assetId: 'Custom:TOKEN', source: 'chain', balance: '1', value: 0, state: 'synced', testValue: false },
      ],
      holdings: [holdingOf('test:BTC', 'Test Bitcoin', [bitcoin])],
    };
  }

  // One asset as wallet-api answers it; the balance and the value are its sums, here those of the first network unless
  // the case names others.
  function holdingOf(
    asset: string,
    name: string,
    parts: { balance: string | null; value: number | null; state: string; testValue: boolean }[],
    patch: Record<string, unknown> = {},
  ) {
    const { balance, value, state, testValue } = parts[0];
    return { asset, symbol: 'BTC', name, decimals: 8, balance, value, state, testValue, parts, ...patch };
  }

  function historyAnswer(currency: string, period: string, state = 'synced') {
    const value = (factor: number) => (state === 'syncing' ? null : FIAT[currency] * factor);
    return {
      currency,
      period,
      state,
      syncedAt: SYNCED_AT,
      pricesSyncedAt: SYNCED_AT,
      pricesStale: false,
      testValue: true,
      points: [
        { time: 1, value: value(50) },
        { time: 2, value: value(100) },
      ],
    };
  }

  function chart(): HTMLElement {
    return screen.getByTestId('passkey-portfolio-chart');
  }

  beforeEach(() => {
    jest.useRealTimers();
    setOpenPasskey(undefined);
    localStorage.removeItem('dfx.wallet.currency');
    clearChartCache();
    mockUseWalletApi.mockImplementation(() => ({
      getConfig: mockGetConfig,
      getBitcoinAccount: (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) =>
        mockGetAccount(_blockchain, body),
      getBitcoinFees: mockGetFees,
      getBitcoinBalanceHistory: (...args: unknown[]) => mockGetBalanceHistory(...args),
      getBtcPriceHistory: (...args: unknown[]) => mockGetPriceHistory(...args),
      getPortfolio: (...args: unknown[]) => mockGetPortfolio(...args),
      getPortfolioHistory: (...args: unknown[]) => mockGetPortfolioHistory(...args),
      getAssets: (...args: unknown[]) => mockGetAssets(...args),
    }));
    mockGetBalanceHistory.mockReset();
    mockGetPriceHistory.mockReset();
    mockGetPortfolio.mockReset();
    mockGetPortfolio.mockImplementation((currency: string) => Promise.resolve(portfolioAnswer(currency)));
    mockGetPortfolioHistory.mockReset();
    mockGetPortfolioHistory.mockImplementation((currency: string, period: string) =>
      Promise.resolve(historyAnswer(currency, period)),
    );
    mockGetAssets.mockReset();
    mockGetAssets.mockResolvedValue(REGISTRY);
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: true, evm: false, spark: false },
      features: PORTFOLIO_ON,
    });
    mockGetAccount.mockImplementation(
      (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) => account(2)(body),
    );
    // The receive index comes from wallet-api's account answer, as in the cases above.
    mockClient.bitcoinSend.mockImplementation((session: unknown) => ({
      receiveAccount: () =>
        mockGetAccount(mockChains[(session as OpenPasskey).bitcoinNetwork], { receiveAddresses: mockReceiveAddresses }),
    }));
    mockClient.syncAddresses.mockResolvedValue(STORED);
    mockClient.storedAddresses.mockResolvedValue(STORED);
    // no invitation of an earlier test may make these cases sign in to DFX
    mockConnect.mockResolvedValue(undefined);
    mockInvitationPending = false;
    mockNavigate.mockImplementation((to: string | number, options?: NavigateOptions) => {
      if (typeof to === 'number') routerNavigate(to);
      else routerNavigate(to, options);
    });
  });

  it.each([
    ['0', true],
    ['1500000', false],
  ])('greets only a wallet whose portfolio holds nothing (balance %s)', async (balance, greets) => {
    mockGetAccount.mockImplementation(async (_blockchain: string, body: { addresses?: string[] }) => ({
      ...(await account(0)(body)),
      balance: { confirmed: 0, unconfirmed: 0, total: 0 },
      history: [],
    }));
    mockGetPortfolio.mockImplementation(async (currency: string) => {
      const answer = portfolioAnswer(currency);
      const part = { ...answer.assets[0], balance };
      return { ...answer, assets: [part], holdings: [holdingOf('test:BTC', 'Test Bitcoin', [part])] };
    });
    open(ring());
    await renderDesk({}, '/wallet', true);
    await waitFor(() => expect(mockGetPortfolio).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByTestId('passkey-welcome') !== null).toBe(greets);
    expect(screen.queryByRole('navigation', { name: 'Actions' }) === null).toBe(greets);
  });

  it('asks nothing of the portfolio without an open session', async () => {
    await renderDesk();
    expect(screen.getByTestId('empty-desk')).toBeInTheDocument();
    expect(mockGetPortfolio).not.toHaveBeenCalled();
    expect(mockGetAssets).not.toHaveBeenCalled();
  });

  it.each([
    [
      'answers portfolioHistory off',
      {
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true },
        features: { portfolioHistory: false },
      },
    ],
    [
      'names no features (an older wallet-api)',
      {
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true },
      },
    ],
  ])('asks nothing of the portfolio and shows the balance chart while the config %s', async (_case, config) => {
    mockGetConfig.mockResolvedValue(config);
    mockGetBalanceHistory.mockImplementation(balanceHistory);
    mockGetPriceHistory.mockResolvedValue([{ time: 0, price: 80000 }]);
    open();
    await renderDesk();
    await waitFor(() => expect(mockGetBalanceHistory).toHaveBeenCalled());
    expect(mockGetPortfolio).not.toHaveBeenCalled();
    expect(mockGetPortfolioHistory).not.toHaveBeenCalled();
    expect(mockGetAssets).not.toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-portfolio-chart')).not.toBeInTheDocument();
  });

  it('asks nothing of the portfolio before the config answers', async () => {
    let answer: (config: unknown) => void = () => undefined;
    mockGetConfig.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    open();
    await renderDesk();
    expect(mockGetPortfolio).not.toHaveBeenCalled();
    expect(mockGetAssets).not.toHaveBeenCalled();
    await act(async () =>
      answer({
        networks: {
          Bitcoin: true,
          BitcoinMutinynet: false,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: false,
        },
        families: { bitcoin: true },
        features: PORTFOLIO_ON,
      }),
    );
    await waitFor(() => expect(mockGetPortfolio).toHaveBeenCalledWith('chf'));
    expect(mockGetAssets).toHaveBeenCalled();
  });

  it('shows no balance on Mainnet where wallet-api offers no network, though the portfolio names a total', async () => {
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: false,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: false,
        Spark: false,
        Lightning: false,
        Ethereum: false,
        Waystone: false,
      },
      families: { bitcoin: true, evm: false, spark: false },
      features: PORTFOLIO_ON,
    });
    open();
    await renderDesk();
    await waitFor(() => expect(screen.getByTestId('passkey-no-network')).toBeInTheDocument());
    await waitFor(() => expect(mockGetPortfolio).toHaveBeenCalledWith('chf'));
    await act(async () => undefined);
    // No total, no test-value line and no chart: the card says that no balance is available.
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(totalButton()).not.toHaveTextContent('CHF');
    expect(screen.queryByTestId('passkey-test-value')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-portfolio-chart')).not.toBeInTheDocument();
    // No asset list either, and no balance of Lightning in its place.
    expect(screen.queryByTestId('passkey-asset-row')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Your assets' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('spark-balance')).not.toBeInTheDocument();
  });

  it('keeps the balance on Mainnet where wallet-api offers a network', async () => {
    mockGetConfig.mockResolvedValue({
      networks: { BitcoinRegtest: true },
      families: { bitcoin: true, evm: false, spark: false },
      features: PORTFOLIO_ON,
    });
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/));
    expect(screen.queryByTestId('passkey-no-network')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-test-value')).toBeInTheDocument();
    expect(chart()).toBeInTheDocument();
  });

  it('shows the total, the chart and the registry assets at once, without the balance chart', async () => {
    open();
    await renderDesk();

    expect(mockGetPortfolio).toHaveBeenCalledWith('chf');
    expect(mockGetPortfolioHistory).toHaveBeenCalledWith('chf', '1w');
    // The balance chart of the discovered addresses is not asked for.
    expect(mockGetBalanceHistory).not.toHaveBeenCalled();
    expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/);
    expect(screen.getByTestId('passkey-test-value')).toBeInTheDocument();
    // The chart shows on the card; with the asset list there are no details below it to show.
    expect(screen.queryByRole('button', { name: 'Show wallet' })).not.toBeInTheDocument();
    expect(chart()).toHaveAccessibleName('Total balance over 1W: from CHF 600.00 to CHF 1,200.00.');
    const rows = within(screen.getByRole('region', { name: 'Your assets' })).getAllByTestId('passkey-asset-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('Test Bitcoin');
    expect(rows[0]).toHaveTextContent('0.015 BTC');
    expect(rows[0]).toHaveTextContent('CHF 1,200.00');
    // The overview names no network, and no balance per network stands beside it.
    expect(rows[0]).not.toHaveTextContent('Bitcoin Regtest');
    expect(screen.queryByTestId('spark-balance')).not.toBeInTheDocument();
    // Beside the list a running comparison with the Spark network needs no word.
    expect(screen.getByTestId('spark-notice')).toHaveAttribute('data-comparing', 'false');
    // A payment that arrived and is not in the row of Bitcoin yet shows beside the list.
    expect(screen.getByTestId('spark-incoming')).toBeInTheDocument();
    // The account's own asset row gives way to the asset list, and there is no address section of its own.
    expect(screen.queryByText('0.00015 BTC')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Your wallet' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Addresses' })).not.toBeInTheDocument();
    expect(screen.queryByTitle('bcrt1qreceiveaddress2')).not.toBeInTheDocument();
  });

  it('shows Bitcoin on Bitcoin and on Spark as one asset, with the networks only in its details', async () => {
    mockGetConfig.mockResolvedValue({
      networks: { BitcoinRegtest: true, Spark: true, Lightning: true },
      families: { bitcoin: true, evm: false, spark: true },
      features: PORTFOLIO_ON,
    });
    mockGetAssets.mockResolvedValue({
      ...REGISTRY,
      networks: [
        { id: 'Bitcoin', name: 'Bitcoin', family: 'bitcoin', testnet: false },
        { id: 'Spark', name: 'Spark', family: 'spark', testnet: false },
      ],
      assets: [
        { ...REGISTRY.assets[0], id: 'Bitcoin:BTC', asset: 'BTC', network: 'Bitcoin' },
        { ...REGISTRY.assets[0], id: 'Spark:BTC', asset: 'BTC', network: 'Spark', family: 'spark', sortOrder: 2 },
      ],
    });
    const chain = {
      assetId: 'Bitcoin:BTC',
      source: 'chain',
      balance: '150000',
      value: 120,
      state: 'synced',
      testValue: false,
    };
    const spark = { ...chain, assetId: 'Spark:BTC', source: 'spark', balance: '21000', value: 16.8 };
    // The balance of the holding is not the sum of its parts here: the row shows what wallet-api answers for the asset.
    mockGetPortfolio.mockImplementation((currency: string) =>
      Promise.resolve({
        ...portfolioAnswer(currency),
        total: 144,
        assets: [chain, spark],
        holdings: [holdingOf('BTC', 'Bitcoin', [chain, spark], { balance: '180000', value: 144 })],
      }),
    );
    open();
    await renderDesk();
    const row = await within(screen.getByRole('region', { name: 'Your assets' })).findByTestId('passkey-asset-row');
    expect(row).toHaveTextContent('0.0018 BTC');
    expect(row).toHaveTextContent('CHF 144.00');
    expect(row).not.toHaveTextContent('Spark');
    await click(/^Bitcoin/, row);
    const [onBitcoin, onSpark] = within(row).getAllByTestId('passkey-asset-network');
    expect(onBitcoin).toHaveTextContent(/^Bitcoin0\.0015 BTC/);
    expect(onSpark).toHaveTextContent(/^Spark0\.00021 BTC/);
  });

  it('says the assets are not available where wallet-api answers no holdings, and sums nothing itself', async () => {
    mockGetPortfolio.mockImplementation((currency: string) =>
      Promise.resolve({ ...portfolioAnswer(currency), holdings: undefined }),
    );
    open();
    await renderDesk();
    expect(await screen.findByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(screen.queryByTestId('passkey-asset-row')).not.toBeInTheDocument();
    // The total and the chart are wallet-api's own and stay.
    expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/);
    expect(chart()).toBeInTheDocument();
  });

  // The registry and the networks name Bitcoin as well; the rows come from the holdings alone, never from either of them.
  it("shows exactly wallet-api's holdings where Bitcoin Onchain is off: the one asset, on Spark alone", async () => {
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: false,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: false,
        Spark: true,
        Lightning: true,
        Ethereum: false,
        Waystone: false,
      },
      families: { bitcoin: true, evm: false, spark: true },
      features: PORTFOLIO_ON,
    });
    mockGetAssets.mockResolvedValue({
      ...REGISTRY,
      networks: [...REGISTRY.networks, { id: 'Spark', name: 'Spark', family: 'spark', testnet: false }],
      assets: [
        ...REGISTRY.assets,
        { ...REGISTRY.assets[0], id: 'Spark:BTC', asset: 'BTC', network: 'Spark', family: 'spark', sortOrder: 2 },
      ],
    });
    // wallet-api answers only the holdings of its effective networks with their total (DFXswiss/wallet-api#233).
    const spark = {
      assetId: 'Spark:BTC',
      source: 'spark',
      balance: '300000',
      value: 300,
      state: 'synced',
      testValue: false,
    };
    mockGetPortfolio.mockImplementation((currency: string) =>
      Promise.resolve({
        ...portfolioAnswer(currency),
        total: 300,
        assets: [spark],
        holdings: [holdingOf('BTC', 'Bitcoin', [spark], { balance: '310000', value: 310 })],
      }),
    );
    open();
    await renderDesk();
    // wallet-api's total, as it comes; nothing of Bitcoin is read or listed.
    await waitFor(() => expect(totalButton()).toHaveTextContent(/300.*\.00.*CHF/));
    expect(chart()).toBeInTheDocument();
    const rows = within(screen.getByRole('region', { name: 'Your assets' })).getAllByTestId('passkey-asset-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent(/^Bitcoin0\.0031 BTC/);
    expect(rows[0]).toHaveTextContent('CHF 310.00');
    await click(/^Bitcoin/, rows[0]);
    const networks = within(rows[0]).getAllByTestId('passkey-asset-network');
    expect(networks.map((item) => item.getAttribute('data-network'))).toEqual(['Spark']);
    expect(screen.queryByTestId('passkey-asset-address')).not.toBeInTheDocument();
    expect(screen.queryByText('Bitcoin Regtest')).not.toBeInTheDocument();
    expect(mockGetAccount).not.toHaveBeenCalled();
  });

  // Lightning on: the Bitcoin account is one network of the asset Bitcoin, and only wallet-api's holdings answer the
  // asset over both. Without the asset list the home shows no balance per network, neither Bitcoin's nor Lightning's.
  describe('without the asset list while Lightning is on', () => {
    const lightningOn = (features: Record<string, boolean>) => ({
      networks: { BitcoinRegtest: true, Spark: true, Lightning: true },
      families: { bitcoin: true, evm: false, spark: true },
      features,
    });

    async function expectNoAmountPerNetwork(): Promise<void> {
      expect(screen.queryByTestId('spark-balance')).not.toBeInTheDocument();
      // The notice says that a comparison with the Spark network runs, and what is incoming has its line once.
      expect(screen.getByTestId('spark-notice')).toHaveAttribute('data-comparing', 'true');
      expect(screen.getByTestId('spark-incoming')).toBeInTheDocument();
      await click('Show wallet');
      const details = document.getElementById('passkey-wallet-details') as HTMLElement;
      expect(within(details).getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
      expect(details).not.toHaveTextContent('BTC');
      expect(details).not.toHaveTextContent('CHF');
      // The addresses are no balance and stay.
      expect(within(details).getByTitle('bcrt1qreceiveaddress2')).toBeInTheDocument();
      expect(mockGetBalanceHistory).not.toHaveBeenCalled();
    }

    it('shows the total of the portfolio, and no amount of the Bitcoin account (switch assetList off)', async () => {
      mockGetConfig.mockResolvedValue(lightningOn(PORTFOLIO_ON));
      mockGetAssets.mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled' });
      open();
      await renderDesk();
      await waitFor(() => expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/));
      expect(chart()).toBeInTheDocument();
      await expectNoAmountPerNetwork();
    });

    it('shows no total and no chart of the Bitcoin account alone (switch portfolioHistory off)', async () => {
      mockGetConfig.mockResolvedValue(lightningOn({ portfolioHistory: false }));
      mockGetBalanceHistory.mockImplementation(balanceHistory);
      open();
      await renderDesk();
      await waitFor(() => expect(mockGetAccount).toHaveBeenCalled());
      await act(async () => undefined);
      expect(totalButton()).toHaveTextContent('Not available yet');
      expect(totalButton()).not.toHaveTextContent('CHF');
      expect(mockGetPortfolio).not.toHaveBeenCalled();
      await expectNoAmountPerNetwork();
      expect(screen.queryByRole('group', { name: 'Period' })).not.toBeInTheDocument();
    });
  });

  // wallet-api lists every test network under one test asset (test:BTC). While it offers another one beside the chain
  // of the session, the account of that chain is one chain of the asset: without the portfolio the home shows no total of
  // it, with Lightning off too. Where wallet-api offers the session's chain alone, the account is the whole asset and its
  // total stays. An amount of the account shows in neither case: only wallet-api's holdings name one. One case per test
  // network that exists today beside Regtest, the chain of these sessions.
  describe('without the asset list while another chain shares the test asset', () => {
    const OTHER_TEST_NETWORKS = ['BitcoinTestnet4', 'BitcoinMutinynet', 'Waystone'] as const;
    // The display copy of the case with walletOfflineView stays in its module's memory otherwise.
    afterEach(() => dropWalletDisplay());
    const chains = (other: string | undefined, features: Record<string, boolean>) => ({
      networks: { BitcoinRegtest: true, ...(other && { [other]: true }) },
      families: { bitcoin: true, evm: false, spark: false },
      features,
    });

    async function walletDetails(): Promise<HTMLElement> {
      await click('Show wallet');
      return document.getElementById('passkey-wallet-details') as HTMLElement;
    }

    async function expectNoAmountOfTheChain(): Promise<void> {
      const details = await walletDetails();
      expect(within(details).getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
      expect(details).not.toHaveTextContent('BTC');
      expect(details).not.toHaveTextContent('CHF');
      // The addresses are no balance and stay.
      expect(within(details).getByTitle('bcrt1qreceiveaddress2')).toBeInTheDocument();
      expect(mockGetBalanceHistory).not.toHaveBeenCalled();
    }

    it.each(OTHER_TEST_NETWORKS)(
      'shows the total of the portfolio, and no amount of the Regtest account, beside %s (switch assetList off)',
      async (other) => {
        mockGetConfig.mockResolvedValue(chains(other, PORTFOLIO_ON));
        mockGetAssets.mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled' });
        open();
        await renderDesk();
        await waitFor(() => expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/));
        await expectNoAmountOfTheChain();
      },
    );

    it.each(OTHER_TEST_NETWORKS)(
      'shows no total and no chart of the Regtest account alone beside %s',
      async (other) => {
        mockGetConfig.mockResolvedValue(chains(other, { portfolioHistory: false }));
        mockGetBalanceHistory.mockImplementation(balanceHistory);
        open();
        await renderDesk();
        await waitFor(() => expect(mockGetAccount).toHaveBeenCalled());
        await act(async () => undefined);
        expect(totalButton()).toHaveTextContent('Not available yet');
        expect(totalButton()).not.toHaveTextContent('CHF');
        expect(mockGetPortfolio).not.toHaveBeenCalled();
        await expectNoAmountOfTheChain();
        expect(screen.queryByRole('group', { name: 'Period' })).not.toBeInTheDocument();
      },
    );

    // wallet-api switches another chain on while the wallet is open: the account was the whole asset and is a part of it
    // from that answer on, so the total and the chart on the screen go, and so does the kept copy's total.
    it.each([
      ['Lightning off', false],
      ['Lightning on as well', true],
    ])('takes the total of the Regtest account away once wallet-api offers Testnet4, %s', async (_case, spark) => {
      FeatureFlags.walletOfflineView = true;
      mockGetConfig.mockResolvedValue(chains(undefined, { portfolioHistory: false }));
      mockGetBalanceHistory.mockImplementation(balanceHistory);
      open(undefined, { accountId: 'account-1' });
      await renderDesk();
      await waitFor(() => expect(totalButton()).toHaveTextContent('CHF'));
      const details = await walletDetails();
      expect(screen.getByRole('group', { name: 'Period' })).toBeInTheDocument();
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));

      const config = chains('BitcoinTestnet4', { portfolioHistory: false });
      mockGetConfig.mockResolvedValue({
        ...config,
        networks: { ...config.networks, Spark: spark },
        families: { ...config.families, spark },
      });
      await act(async () => publishLiveVersion());
      await waitFor(() => expect(totalButton()).toHaveTextContent('Not available yet'));
      expect(within(details).getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
      expect(details).not.toHaveTextContent('BTC');
      expect(details).not.toHaveTextContent('CHF');
      expect(screen.queryByRole('group', { name: 'Period' })).not.toBeInTheDocument();
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBeUndefined());
      expect(getWalletDisplay()?.display.holdingsMissing).toBe(true);
    });

    it('keeps the total and the chart, and shows no amount of the account, where no other chain shares the asset', async () => {
      FeatureFlags.walletOfflineView = true;
      mockGetConfig.mockResolvedValue(chains(undefined, { portfolioHistory: false }));
      mockGetBalanceHistory.mockImplementation(balanceHistory);
      open(undefined, { accountId: 'account-1' });
      await renderDesk();
      await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
      const details = await walletDetails();
      expect(screen.getByTestId('passkey-chart')).toBeInTheDocument();
      expect(within(details).getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
      expect(details).not.toHaveTextContent('BTC');
      expect(details).not.toHaveTextContent('CHF');
      expect(within(details).getByTitle('bcrt1qreceiveaddress2')).toBeInTheDocument();
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      expect(getWalletDisplay()?.display.holdingsMissing).toBe(true);
      expect(getWalletDisplay()?.display).not.toHaveProperty('bitcoin');
    });
  });

  it('keeps the shown asset list when the registry read of a live event fails', async () => {
    open();
    await renderDesk();
    const region = () => screen.getByRole('region', { name: 'Your assets' });
    expect(within(region()).getAllByTestId('passkey-asset-row')).toHaveLength(1);
    mockGetAssets.mockRejectedValueOnce(Object.assign(new Error('down'), { statusCode: 500 }));

    await act(async () => publishLiveVersion());
    await waitFor(() => expect(mockGetAssets).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    expect(screen.queryByText('Assets not available')).not.toBeInTheDocument();
    expect(within(region()).getAllByTestId('passkey-asset-row')).toHaveLength(1);
  });

  it('shows the address of an asset only inside its expanded row, with a copy button', async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      open();
      await renderDesk();
      const row = within(screen.getByRole('region', { name: 'Your assets' })).getByTestId('passkey-asset-row');
      const toggle = within(row).getByRole('button', { name: /^Test Bitcoin/ });
      // Collapsed at first: no address, no copy button.
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(within(row).queryByTitle('bcrt1qreceiveaddress2')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Copy address Bitcoin Regtest' })).not.toBeInTheDocument();

      await act(async () => {
        fireEvent.click(toggle);
      });
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const panel = within(row).getByTestId('passkey-asset-address');
      expect(toggle).toHaveAttribute('aria-controls', within(row).getByTestId('passkey-asset-details').id);
      expect(within(panel).getByTitle('bcrt1qreceiveaddress2')).toHaveTextContent('bcrt1qrece…address2');
      expect(within(panel).queryByTestId('passkey-address-reuse')).not.toBeInTheDocument();
      await click('Copy address Bitcoin Regtest', panel);
      expect(writeText).toHaveBeenCalledWith('bcrt1qreceiveaddress2');
      expect(screen.getByRole('status')).toHaveTextContent('Address copied');

      // Collapsed again, the address is gone.
      await act(async () => {
        fireEvent.click(toggle);
      });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle).not.toHaveAttribute('aria-controls');
      expect(within(row).queryByTestId('passkey-asset-address')).not.toBeInTheDocument();
    } finally {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it('shows the reuse hint under the Bitcoin address and the address of each family in the rows of that family', async () => {
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: true, evm: true, spark: false },
      features: PORTFOLIO_ON,
    });
    mockGetAssets.mockResolvedValue({
      ...REGISTRY,
      networks: [
        ...REGISTRY.networks,
        { id: 'BitcoinTestnet4', name: 'Bitcoin Testnet4', family: 'bitcoin', testnet: true },
        { id: 'Ethereum', name: 'Ethereum', family: 'evm', testnet: false },
      ],
      assets: [
        ...REGISTRY.assets,
        { ...REGISTRY.assets[0], id: 'BitcoinTestnet4:BTC', network: 'BitcoinTestnet4' },
        {
          ...REGISTRY.assets[0],
          id: 'Ethereum:ETH',
          asset: 'ETH',
          network: 'Ethereum',
          family: 'evm',
          symbol: 'ETH',
          name: 'Ether',
        },
      ],
    });
    mockGetPortfolio.mockImplementation((currency: string) => {
      const answer = portfolioAnswer(currency);
      const regtest = answer.assets[0];
      const testnet4 = { ...regtest, assetId: 'BitcoinTestnet4:BTC', balance: '0', value: 0 };
      const ether = { ...regtest, assetId: 'Ethereum:ETH', balance: '0', value: 0 };
      return Promise.resolve({
        ...answer,
        assets: [regtest, testnet4, ether],
        holdings: [
          holdingOf('test:BTC', 'Test Bitcoin', [regtest, testnet4]),
          holdingOf('ETH', 'Ether', [ether], { symbol: 'ETH' }),
        ],
      });
    });
    // Every address wallet-api scans is used, so the last one is shown again with the reuse hint.
    mockGetAccount.mockImplementation(
      (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) =>
        account(MAX_ADDRESSES)(body),
    );
    open();
    await renderDesk();
    await waitFor(() => expect(getOpenPasskey()).toMatchObject({ receiveAddressReused: true }));
    const [bitcoin, ether, ...others] = within(screen.getByRole('region', { name: 'Your assets' })).getAllByTestId(
      'passkey-asset-row',
    );
    expect(others).toEqual([]);

    await click(/^Test Bitcoin/, bitcoin);
    // Both Bitcoin networks are named; the wallet has one Bitcoin address, that of its own network.
    expect(within(bitcoin).getAllByTestId('passkey-asset-network')).toHaveLength(2);
    expect(within(bitcoin).getAllByTestId('passkey-asset-address')).toHaveLength(1);
    expect(within(bitcoin).getByTitle(`bcrt1qreceiveaddress${MAX_ADDRESSES - 1}`)).toBeInTheDocument();
    expect(within(bitcoin).getByTestId('passkey-address-reuse')).toHaveTextContent(ADDRESS_REUSE_HINT);
    await click(/^Ether/, ether);
    const panel = within(ether).getByTestId('passkey-asset-address');
    expect(within(panel).getByTitle('0x00000000000000000000000000000000000000e0')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Copy address Ethereum & EVM' })).toBeInTheDocument();
    expect(within(panel).queryByTestId('passkey-address-reuse')).not.toBeInTheDocument();
  });

  // A holding read earlier stays in the list when wallet-api takes its network off: its address must not.
  describe('the EVM address of an asset after a later config answer', () => {
    const COPY_EVM = 'Copy address Ethereum & EVM';
    const offerEvm = (evm: boolean, ...ids: string[]) => ({
      networks: { BitcoinRegtest: true, ...Object.fromEntries(ids.map((id) => [id, true])) },
      families: { bitcoin: true, evm, spark: false },
      features: PORTFOLIO_ON,
    });
    const row = (name: string) =>
      within(screen.getByRole('region', { name: 'Your assets' }))
        .getAllByTestId('passkey-asset-row')
        .find((item) => item.getAttribute('data-asset') === name) as HTMLElement;
    const refresh = async () => {
      const calls = mockGetConfig.mock.calls.length;
      await act(async () => publishLiveVersion());
      await waitFor(() => expect(mockGetConfig.mock.calls.length).toBeGreaterThan(calls));
      await act(async () => undefined);
    };
    const expectAddress = (name: string, networks: string) => {
      const panel = within(row(name)).getByTestId('passkey-asset-address');
      expect(within(panel).getByTitle(EVM_ADDRESS)).toBeInTheDocument();
      expect(within(panel).getByRole('button', { name: COPY_EVM })).toBeInTheDocument();
      expect(within(panel).getByTestId('passkey-evm-warning')).toHaveTextContent(`simulated networks: ${networks}.`);
    };
    // The row is still there and open, with its balance, but without an address, Copy or a warning.
    const expectNoAddress = (name: string) => {
      const item = row(name);
      expect(within(item).getByTestId('passkey-asset-network')).toBeInTheDocument();
      expect(within(item).queryByTestId('passkey-asset-address')).toBeNull();
      expect(within(item).queryByRole('button', { name: COPY_EVM })).toBeNull();
      expect(within(item).queryByTestId('passkey-evm-warning')).toBeNull();
      expect(item.innerHTML).not.toContain(EVM_ADDRESS);
    };

    // Ether on Ethereum and a token on Base alone, both open with the address of the wallet.
    beforeEach(async () => {
      const assetOf = (network: string, asset: string) => ({
        ...REGISTRY.assets[0],
        id: `${network}:${asset}`,
        asset,
        network,
        family: 'evm',
        symbol: asset,
        name: asset,
      });
      mockGetAssets.mockResolvedValue({
        ...REGISTRY,
        networks: ['Ethereum', 'Base'].map((id) => ({ id, name: id, family: 'evm', testnet: false })),
        assets: [assetOf('Ethereum', 'ETH'), assetOf('Base', 'TOKEN')],
      });
      mockGetPortfolio.mockImplementation(async (currency: string) => {
        const answer = portfolioAnswer(currency);
        const ether = { ...answer.assets[0], assetId: 'Ethereum:ETH' };
        const token = { ...answer.assets[0], assetId: 'Base:TOKEN' };
        return {
          ...answer,
          assets: [ether, token],
          holdings: [
            holdingOf('ETH', 'Ether', [ether], { symbol: 'ETH' }),
            holdingOf('TOKEN', 'Token', [token], { symbol: 'TOKEN' }),
          ],
        };
      });
      mockGetConfig.mockResolvedValue(offerEvm(true, 'Ethereum', 'Base'));
      open();
      await renderDesk();
      await click(/^Ether/, row('ETH'));
      await click(/^Token/, row('TOKEN'));
      expectAddress('ETH', 'Ethereum, Base');
      expectAddress('TOKEN', 'Ethereum, Base');
    });

    it('goes from the asset of a network that is off, and stays at that of a network still on', async () => {
      mockGetConfig.mockResolvedValue(offerEvm(true, 'Ethereum'));
      await refresh();
      expectNoAddress('TOKEN');
      expectAddress('ETH', 'Ethereum');

      mockGetConfig.mockResolvedValue(offerEvm(true, 'Ethereum', 'Base'));
      await refresh();
      expectAddress('TOKEN', 'Ethereum, Base');
    });

    it.each<[string, () => unknown]>([
      ['has the family off', () => mockGetConfig.mockResolvedValueOnce(offerEvm(false, 'Ethereum', 'Base'))],
      ['fails', () => mockGetConfig.mockRejectedValueOnce(new Error('server error'))],
      ['is malformed', () => mockGetConfig.mockResolvedValueOnce({ families: null, networks: { Ethereum: true } })],
    ])('goes from every asset when that answer %s, until a later one offers EVM', async (_name, answer) => {
      answer();
      await refresh();
      expectNoAddress('ETH');
      expectNoAddress('TOKEN');
      expect(document.body.innerHTML).not.toContain(EVM_ADDRESS);

      await refresh();
      expectAddress('ETH', 'Ethereum, Base');
      expectAddress('TOKEN', 'Ethereum, Base');
    });
  });

  it('leads from the address of Bitcoin in the glass list to its code on Receive', async () => {
    open();
    await renderDesk({}, '/wallet', true);
    const row = within(screen.getByRole('region', { name: 'Your assets' })).getByTestId('passkey-asset-row');
    await click(/^Test Bitcoin/, row);
    await click(/^Show QR code/, row);
    expect(pathname()).toBe('/wallet/receive');
  });

  it('leads to no code from the glass list while a payment is being submitted', async () => {
    const session = open();
    await renderDesk({}, '/wallet', true);
    const row = within(screen.getByRole('region', { name: 'Your assets' })).getByTestId('passkey-asset-row');
    await click(/^Test Bitcoin/, row);
    const operation = new Promise(() => undefined);
    await act(async () => {
      reserveDeskSend(session, operation, { status: 'submitting' });
      // Before the button is gone from the screen.
      fireEvent.click(within(row).getByRole('button', { name: /^Show QR code/ }));
    });
    expect(pathname()).toBe('/wallet');
    expect(within(row).queryByRole('button', { name: /^Show QR code/ })).toBeNull();
    await act(async () => settleDeskSend(session, operation, undefined));
    expect(within(row).getByRole('button', { name: /^Show QR code/ })).toBeInTheDocument();
  });

  it('says why the address of a family cannot be shown, without a copy button', async () => {
    open();
    await renderDesk({ receiveError: 'bitcoin' });
    const row = within(screen.getByRole('region', { name: 'Your assets' })).getByTestId('passkey-asset-row');
    await click(/^Test Bitcoin/, row);
    const panel = within(row).getByTestId('passkey-asset-address');
    // The icon of the asset stands in for the label (walletAssetIcons) and carries it as its name.
    expect(within(panel).getByRole('img', { name: 'Bitcoin Regtest' })).toBeInTheDocument();
    expect(panel).toHaveTextContent('Something went wrong');
    expect(within(panel).queryByRole('button')).not.toBeInTheDocument();
  });

  it('reads the chart of another period and the portfolio of another currency', async () => {
    open();
    await renderDesk();
    await click('1M', screen.getByRole('group', { name: 'Period' }));
    expect(mockGetPortfolioHistory).toHaveBeenLastCalledWith('chf', '1m');
    expect(screen.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
    expect(mockGetPortfolio).toHaveBeenCalledTimes(1);

    await click('Settings');
    await click('EUR', screen.getByRole('dialog', { name: 'Settings' }));
    expect(mockGetPortfolio).toHaveBeenLastCalledWith('eur');
    expect(mockGetPortfolioHistory).toHaveBeenLastCalledWith('eur', '1m');
    expect(totalButton()).toHaveTextContent(/1,050.*\.00.*€/);

    // Back to CHF: the cached answers paint at once while they are read again.
    mockGetPortfolio.mockImplementation(() => new Promise(() => undefined));
    mockGetPortfolioHistory.mockImplementation(() => new Promise(() => undefined));
    await click('CHF', screen.getByRole('dialog', { name: 'Settings' }));
    expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/);
    expect(chart()).toHaveAccessibleName('Total balance over 1M: from CHF 600.00 to CHF 1,200.00.');
  });

  it('keeps the page and shows the chosen period while the history of that period is drawn', async () => {
    open();
    await renderDesk();
    const drawn = slowPart('history');
    await click('1M', screen.getByRole('group', { name: 'Period' }));
    expect(screen.getByRole('button', { name: '1M' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('The page is gone')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-portfolio-skeleton')).toBeInTheDocument();
    expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/);

    await drawn();
    expect(chart()).toHaveAccessibleName(/^Total balance over 1M: /);
  });

  it('keeps the page and shows the chosen currency while the assets in that currency are drawn', async () => {
    open();
    await renderDesk();
    await click('Settings');
    const drawn = slowPart('assets');
    await click('EUR', screen.getByRole('dialog', { name: 'Settings' }));
    expect(screen.getByRole('button', { name: 'EUR' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('The page is gone')).not.toBeInTheDocument();
    expect(totalButton()).not.toHaveTextContent('€');

    await drawn();
    expect(totalButton()).toHaveTextContent(/1,050.*\.00.*€/);
  });

  it('draws the history of another period with the press, as before, without the glass', async () => {
    FeatureFlags.walletGlassDesign = false;
    open();
    await renderDesk();
    const drawn = slowPart('history');
    await click('1M', screen.getByRole('group', { name: 'Period' }));
    expect(screen.getByText('The page is gone')).toBeInTheDocument();

    await drawn();
    expect(screen.queryByText('The page is gone')).not.toBeInTheDocument();
    expect(chart()).toHaveAccessibleName(/^Total balance over 1M: /);
  });

  it('draws the assets in another currency with the press, as before, without the glass', async () => {
    FeatureFlags.walletGlassDesign = false;
    open();
    await renderDesk();
    await click('Settings');
    const drawn = slowPart('assets');
    await click('EUR', screen.getByRole('dialog', { name: 'Settings' }));
    expect(screen.getByText('The page is gone')).toBeInTheDocument();

    await drawn();
    expect(screen.queryByText('The page is gone')).not.toBeInTheDocument();
    expect(totalButton()).toHaveTextContent(/1,050.*\.00.*€/);
  });

  // Lets time pass on fake timers, then goes back to real ones: the desk asks nothing again by itself.
  async function waitMinutes(minutes: number): Promise<void> {
    await act(async () => {
      jest.advanceTimersByTime(minutes * 60_000);
    });
    jest.useRealTimers();
  }

  async function reloadData(): Promise<void> {
    await click('Settings');
    await click('Reload data');
    expect(screen.getByText('Data reloaded.')).toBeInTheDocument();
  }

  it('says syncing instead of a zero and reads the portfolio again only on Reload data', async () => {
    jest.useFakeTimers();
    mockGetPortfolio.mockImplementation((currency: string) => Promise.resolve(portfolioAnswer(currency, 'syncing')));
    mockGetPortfolioHistory.mockImplementation((currency: string, period: string) =>
      Promise.resolve(historyAnswer(currency, period, 'syncing')),
    );
    open();
    await renderDesk();

    expect(totalButton()).toHaveTextContent('Syncing…');
    expect(screen.getByTestId('passkey-portfolio-syncing')).toBeInTheDocument();
    const row = within(screen.getByRole('region', { name: 'Your assets' })).getByTestId('passkey-asset-row');
    expect(row).toHaveAttribute('data-state', 'syncing');
    expect(row).toHaveTextContent('Syncing…');
    expect(totalButton()).not.toHaveTextContent(/\d/);
    expect(row).not.toHaveTextContent(/\d/);

    mockGetPortfolio.mockImplementation((currency: string) => Promise.resolve(portfolioAnswer(currency)));
    mockGetPortfolioHistory.mockImplementation((currency: string, period: string) =>
      Promise.resolve(historyAnswer(currency, period)),
    );
    await waitMinutes(5);
    expect(mockGetPortfolio).toHaveBeenCalledTimes(1);
    expect(mockGetPortfolioHistory).toHaveBeenCalledTimes(1);
    expect(totalButton()).toHaveTextContent('Syncing…');

    await reloadData();
    expect(mockGetPortfolio).toHaveBeenCalledTimes(2);
    expect(mockGetPortfolioHistory).toHaveBeenCalledTimes(2);
    expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/);
    expect(chart()).toHaveAttribute('data-state', 'synced');
  });

  it('says the chart and the assets are not available when wallet-api fails, and reads them again on a reload', async () => {
    mockGetPortfolio.mockRejectedValue(new Error('PricesNotSynced'));
    mockGetPortfolioHistory.mockRejectedValue(new Error('PricesNotSynced'));
    mockGetAssets.mockRejectedValue(new Error('WalletFeatureDisabled'));
    open();
    await renderDesk();

    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(screen.getByTestId('passkey-portfolio-error')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-assets-error')).toBeInTheDocument();

    mockGetPortfolio.mockImplementation((currency: string) => Promise.resolve(portfolioAnswer(currency)));
    mockGetPortfolioHistory.mockImplementation((currency: string, period: string) =>
      Promise.resolve(historyAnswer(currency, period)),
    );
    mockGetAssets.mockResolvedValue(REGISTRY);
    await click('Settings');
    await click('Reload data');
    expect(screen.getByText('Data reloaded.')).toBeInTheDocument();
    expect(mockGetAssets).toHaveBeenCalledTimes(2);
    expect(chart()).toBeInTheDocument();
    expect(screen.getAllByTestId('passkey-asset-row')).toHaveLength(1);
  });

  it('says the assets are not available when only the registry fails', async () => {
    mockGetAssets.mockRejectedValue(new Error('WalletFeatureDisabled'));
    open();
    await renderDesk();
    expect(screen.getByTestId('passkey-assets-error')).toBeInTheDocument();
    expect(chart()).toBeInTheDocument();
  });

  function apiError(statusCode: number, code: string) {
    return Object.assign(new Error(code), { statusCode, code });
  }

  it.each([
    [401, 'SessionInvalid'],
    [429, 'PortfolioRateLimited'],
    [503, 'PricesNotSynced'],
  ])('keeps the error after %s %s until Reload data, then shows the portfolio', async (statusCode, code) => {
    jest.useFakeTimers();
    mockGetPortfolio.mockRejectedValueOnce(apiError(statusCode, code));
    mockGetPortfolioHistory.mockRejectedValueOnce(apiError(statusCode, code));
    open();
    await renderDesk();
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(screen.getByTestId('passkey-portfolio-error')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-assets-error')).toBeInTheDocument();

    await waitMinutes(5);
    expect(mockGetPortfolio).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-portfolio-error')).toBeInTheDocument();

    await reloadData();
    expect(mockGetPortfolio).toHaveBeenCalledTimes(2);
    expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/);
    expect(chart()).toBeInTheDocument();
  });

  it('keeps a stale portfolio until Reload data, which says so when it is refused', async () => {
    jest.useFakeTimers();
    mockGetPortfolio.mockImplementationOnce((currency: string) => Promise.resolve(portfolioAnswer(currency, 'stale')));
    mockGetPortfolioHistory.mockImplementationOnce((currency: string, period: string) =>
      Promise.resolve(historyAnswer(currency, period, 'stale')),
    );
    open();
    await renderDesk();
    expect(chart()).toHaveAttribute('data-state', 'stale');
    await waitMinutes(5);
    expect(mockGetPortfolio).toHaveBeenCalledTimes(1);
    expect(chart()).toHaveAttribute('data-state', 'stale');

    mockGetPortfolio.mockRejectedValueOnce(apiError(429, 'PortfolioRateLimited'));
    mockGetPortfolioHistory.mockRejectedValueOnce(apiError(429, 'PortfolioRateLimited'));
    // Reload data empties the cache, so a refused read shows no value it does not have.
    await reloadData();
    expect(mockGetPortfolio).toHaveBeenCalledTimes(2);
    expect(totalButton()).toHaveTextContent('Not available yet');
    expect(screen.getByTestId('passkey-portfolio-error')).toBeInTheDocument();

    await reloadData();
    expect(mockGetPortfolio).toHaveBeenCalledTimes(3);
    expect(chart()).toHaveAttribute('data-state', 'synced');
  });

  it('keeps a failed chart until Reload data while the total is shown', async () => {
    jest.useFakeTimers();
    mockGetPortfolioHistory.mockRejectedValueOnce(apiError(503, 'PricesNotSynced'));
    open();
    await renderDesk();
    expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/);
    expect(screen.getByTestId('passkey-portfolio-error')).toBeInTheDocument();
    await waitMinutes(5);
    expect(mockGetPortfolioHistory).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-portfolio-error')).toBeInTheDocument();

    await reloadData();
    expect(chart()).toBeInTheDocument();
  });

  it.each(['syncing', 'stale'])('shows a chart that answers %s and does not ask again by itself', async (state) => {
    jest.useFakeTimers();
    mockGetPortfolioHistory.mockImplementationOnce((currency: string, period: string) =>
      Promise.resolve(historyAnswer(currency, period, state)),
    );
    open();
    await renderDesk();
    expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/);
    await waitMinutes(5);
    expect(mockGetPortfolioHistory).toHaveBeenCalledTimes(1);

    await reloadData();
    expect(mockGetPortfolioHistory).toHaveBeenCalledTimes(2);
    expect(chart()).toHaveAttribute('data-state', 'synced');
  });

  it('keeps a failed registry until Reload data', async () => {
    jest.useFakeTimers();
    mockGetAssets.mockRejectedValueOnce(new Error('offline'));
    open();
    await renderDesk();
    expect(screen.getByTestId('passkey-assets-error')).toBeInTheDocument();
    await waitMinutes(5);
    expect(mockGetAssets).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-assets-error')).toBeInTheDocument();

    await reloadData();
    expect(mockGetAssets).toHaveBeenCalledTimes(2);
    expect(screen.getAllByTestId('passkey-asset-row')).toHaveLength(1);
  });

  it('shows the balance chart when wallet-api has the portfolio off, and asks again on a reload', async () => {
    mockGetPortfolio.mockRejectedValue(apiError(403, 'WalletFeatureDisabled'));
    mockGetPortfolioHistory.mockRejectedValue(apiError(403, 'WalletFeatureDisabled'));
    mockGetAssets.mockRejectedValue(apiError(403, 'WalletFeatureDisabled'));
    mockGetBalanceHistory.mockImplementation(balanceHistory);
    open();
    await renderDesk();
    await waitFor(() => expect(mockGetBalanceHistory).toHaveBeenCalled());
    expect(screen.queryByTestId('passkey-portfolio-chart')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Your assets' })).not.toBeInTheDocument();
    expect(totalButton()).toHaveTextContent(/12.*\.00.*CHF/);
    await click('Show wallet');
    expect(screen.getByTestId('passkey-chart')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(screen.queryByText('0.00015 BTC')).not.toBeInTheDocument();
    const balanceReads = mockGetBalanceHistory.mock.calls.length;

    mockGetPortfolio.mockImplementation((currency: string) => Promise.resolve(portfolioAnswer(currency)));
    mockGetPortfolioHistory.mockImplementation((currency: string, period: string) =>
      Promise.resolve(historyAnswer(currency, period)),
    );
    await click('Settings');
    await click('Reload data');
    expect(mockGetPortfolio).toHaveBeenCalledTimes(2);
    expect(chart()).toBeInTheDocument();
    // The registry is still off: the asset list stays away, and the home says so instead of an amount of the Bitcoin
    // account, whose value is not read any more. The card shows the portfolio's total of the whole account.
    expect(screen.queryByRole('region', { name: 'Your assets' })).not.toBeInTheDocument();
    await waitFor(() => expect(totalButton()).toHaveTextContent(/1,200.*\.00.*CHF/));
    const details = document.getElementById('passkey-wallet-details') as HTMLElement;
    expect(within(details).getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(details).not.toHaveTextContent('BTC');
    expect(details).not.toHaveTextContent('CHF');
    expect(mockGetBalanceHistory.mock.calls.length).toBe(balanceReads);
  });

  it('shows the balance chart in a handbook build that switches the portfolio off, never in production', async () => {
    window.__dfxHandbookPortfolioOff = true;
    const env = process.env as Record<string, string | undefined>;
    const nodeEnv = env.NODE_ENV;
    try {
      mockGetBalanceHistory.mockImplementation(balanceHistory);
      open();
      const view = await renderDesk();
      await waitFor(() => expect(mockGetBalanceHistory).toHaveBeenCalled());
      expect(mockGetPortfolio).not.toHaveBeenCalled();
      expect(screen.queryByTestId('passkey-portfolio-chart')).not.toBeInTheDocument();
      view.unmount();

      env.NODE_ENV = 'production';
      await renderDesk();
      expect(mockGetPortfolio).toHaveBeenCalled();
    } finally {
      env.NODE_ENV = nodeEnv;
      delete window.__dfxHandbookPortfolioOff;
    }
  });

  it('keeps the handbook total over the portfolio total', async () => {
    open();
    await renderDesk({ balance: { chf: 2900, eur: 2700 } });
    expect(totalButton()).toHaveTextContent(/2,900.*\.00.*CHF/);
  });

  it('does not hand a portfolio answer of a closed session to the next one', async () => {
    let finish: (value: unknown) => void = () => undefined;
    mockGetPortfolio.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    open();
    const view = await renderDesk();
    view.unmount();
    setOpenPasskey(undefined);
    await act(async () => {
      finish(portfolioAnswer('chf'));
    });
    open(ring(), { token: 'next-token' });
    mockGetPortfolio.mockImplementation(() => new Promise(() => undefined));
    await renderDesk();
    expect(totalButton()).toHaveTextContent('Not available yet');
  });
});

describe('PasskeyDesk with the display currency on wallet-api', () => {
  const mockGetWalletSettings = jest.fn();
  const mockSaveWalletSettings = jest.fn();

  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (reason: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  function settingsDialog(): HTMLElement {
    return screen.getByRole('dialog', { name: 'Settings' });
  }

  beforeEach(() => {
    FeatureFlags.walletDataCentral = true;
    jest.useRealTimers();
    setOpenPasskey(undefined);
    localStorage.clear();
    sessionStorage.clear();
    clearChartCache();
    mockUseWalletApi.mockImplementation(() => ({
      getConfig: mockGetConfig,
      getBitcoinAccount: (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) =>
        mockGetAccount(_blockchain, body),
      getBitcoinFees: mockGetFees,
      getBitcoinBalanceHistory: (...args: unknown[]) => mockGetBalanceHistory(...args),
      getBtcPriceHistory: (...args: unknown[]) => mockGetPriceHistory(...args),
    }));
    // The wallet client's settings routes (GET and POST wallet/settings) with the token of the session they get.
    mockClient.walletSettings.mockImplementation((session: OpenPasskey) => mockGetWalletSettings(session.token));
    mockClient.saveWalletSettings.mockImplementation((_session: OpenPasskey, currency: string) =>
      mockSaveWalletSettings({ currency }),
    );
    mockGetWalletSettings.mockReset();
    mockGetWalletSettings.mockResolvedValue({ currency: 'CHF' });
    mockSaveWalletSettings.mockReset();
    mockSaveWalletSettings.mockImplementation((request: { currency: string }) => Promise.resolve(request));
    mockGetBalanceHistory.mockReset();
    mockGetBalanceHistory.mockImplementation(balanceHistory);
    mockGetPriceHistory.mockReset();
    mockGetPriceHistory.mockResolvedValue([{ time: 0, price: 80000 }]);
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: false,
      },
      families: { bitcoin: true, evm: false, spark: false },
    });
    mockGetAccount.mockImplementation(
      (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) => account(2)(body),
    );
    mockClient.bitcoinSend.mockImplementation((session: unknown) => ({
      receiveAccount: () =>
        mockGetAccount(mockChains[(session as OpenPasskey).bitcoinNetwork], { receiveAddresses: mockReceiveAddresses }),
    }));
    mockClient.syncAddresses.mockResolvedValue(STORED);
    mockClient.storedAddresses.mockResolvedValue(STORED);
    mockClient.deviceUnlockUntil.mockResolvedValue(undefined);
    mockOwnSession = false;
    mockIsOwnSession.mockImplementation(() => mockOwnSession);
    mockConnect.mockResolvedValue(undefined);
    mockInvitationPending = false;
    mockNavigate.mockImplementation((to: string | number, options?: NavigateOptions) => {
      if (typeof to === 'number') routerNavigate(to);
      else routerNavigate(to, options);
    });
  });

  it('asks no settings without an open session', async () => {
    await renderDesk();
    expect(mockGetWalletSettings).not.toHaveBeenCalled();
  });

  it('shows the currency wallet-api stores and ignores the choice an earlier build kept on the device', async () => {
    localStorage.setItem('dfx.wallet.currency', 'USD');
    mockGetWalletSettings.mockResolvedValue({ currency: 'EUR' });
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('10.50 €'));
    expect(mockGetWalletSettings).toHaveBeenCalledTimes(1);
    expect(mockGetWalletSettings).toHaveBeenCalledWith('wallet-token');
    expect(mockGetBalanceHistory).toHaveBeenLastCalledWith(
      'BitcoinRegtest',
      expect.objectContaining({ currency: 'eur', period: '1w' }),
    );
    expect(localStorage.getItem('dfx.wallet.currency')).toBe('USD');
  });

  it('shows CHF while the settings load and when wallet-api answers no currency it knows', async () => {
    const settings = deferred<unknown>();
    mockGetWalletSettings.mockReturnValue(settings.promise);
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await act(async () => settings.resolve({ currency: 'GBP' }));
    expect(totalButton()).toHaveTextContent('12.00 CHF');
  });

  it('saves a new choice on wallet-api, shows its answer and writes nothing on the device', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await click('Settings');
    await click('USD', settingsDialog());
    expect(mockSaveWalletSettings).toHaveBeenCalledWith({ currency: 'USD' });
    expect(mockClient.saveWalletSettings).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'wallet-token' }),
      'USD',
    );
    await waitFor(() => expect(totalButton()).toHaveTextContent('13.50 $'));
    expect(localStorage.getItem('dfx.wallet.currency')).toBeNull();

    // wallet-api answers the settings after the change; the desk shows what it stored.
    mockSaveWalletSettings.mockResolvedValueOnce({ currency: 'CHF' });
    await click('EUR', settingsDialog());
    expect(mockSaveWalletSettings).toHaveBeenLastCalledWith({ currency: 'EUR' });
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));

    // An answer with a currency the app does not know keeps the choice.
    mockSaveWalletSettings.mockResolvedValueOnce({ currency: 'GBP' });
    await click('USD', settingsDialog());
    await waitFor(() => expect(totalButton()).toHaveTextContent('13.50 $'));
    await act(async () => undefined);
    expect(totalButton()).toHaveTextContent('13.50 $');
  });

  it('keeps a choice made before the settings answered', async () => {
    const settings = deferred<unknown>();
    mockGetWalletSettings.mockReturnValue(settings.promise);
    open();
    await renderDesk();
    await click('Settings');
    await click('USD', settingsDialog());
    await act(async () => settings.resolve({ currency: 'EUR' }));
    await waitFor(() => expect(totalButton()).toHaveTextContent('13.50 $'));
  });

  it('shows only the answer of the newest choice', async () => {
    const first = deferred<unknown>();
    mockSaveWalletSettings.mockReturnValueOnce(first.promise);
    open();
    await renderDesk();
    await click('Settings');
    await click('EUR', settingsDialog());
    await click('USD', settingsDialog());
    await act(async () => first.resolve({ currency: 'EUR' }));
    await waitFor(() => expect(totalButton()).toHaveTextContent('13.50 $'));
    expect(mockSaveWalletSettings.mock.calls).toEqual([[{ currency: 'EUR' }], [{ currency: 'USD' }]]);
  });

  it('keeps choices in memory and sends none while wallet-api has walletSettings off', async () => {
    mockGetWalletSettings.mockRejectedValue({ code: 'WalletFeatureDisabled', statusCode: 403 });
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await click('Settings');
    await click('EUR', settingsDialog());
    await waitFor(() => expect(totalButton()).toHaveTextContent('10.50 €'));
    expect(mockSaveWalletSettings).not.toHaveBeenCalled();
    expect(localStorage.getItem('dfx.wallet.currency')).toBeNull();
  });

  it('keeps a failed save for this tab and stops sending once wallet-api reports the feature off', async () => {
    mockGetWalletSettings.mockRejectedValue(new Error('offline'));
    mockSaveWalletSettings.mockRejectedValueOnce(new Error('offline'));
    open();
    await renderDesk();
    await click('Settings');
    await click('EUR', settingsDialog());
    await waitFor(() => expect(totalButton()).toHaveTextContent('10.50 €'));
    // A failed read is no report of the feature being off: the next choice is sent again.
    mockSaveWalletSettings.mockRejectedValueOnce({ code: 'WalletFeatureDisabled' });
    await click('USD', settingsDialog());
    await waitFor(() => expect(totalButton()).toHaveTextContent('13.50 $'));
    await click('CHF', settingsDialog());
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    expect(mockSaveWalletSettings.mock.calls).toEqual([[{ currency: 'EUR' }], [{ currency: 'USD' }]]);
    expect(localStorage.getItem('dfx.wallet.currency')).toBeNull();
  });

  it('drops a settings answer or failure of a session that is no longer open', async () => {
    const first = deferred<unknown>();
    const failed = deferred<unknown>();
    mockGetWalletSettings
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(failed.promise)
      .mockResolvedValue({ currency: 'CHF' });
    open();
    await renderDesk();
    await act(async () => {
      open(ring(), { token: 'second-token' });
    });
    await act(async () => {
      open(ring(), { token: 'third-token' });
    });
    await act(async () => first.resolve({ currency: 'USD' }));
    await act(async () => failed.reject({ code: 'WalletFeatureDisabled' }));
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    // The late failure of the second session does not stop the third from saving.
    await click('Settings');
    await click('EUR', settingsDialog());
    expect(mockSaveWalletSettings).toHaveBeenCalledWith({ currency: 'EUR' });
  });

  it('starts another account from CHF and lets no late answer of the account before change it', async () => {
    const saving = deferred<unknown>();
    mockGetWalletSettings.mockResolvedValueOnce({ currency: 'EUR' }).mockRejectedValueOnce(new Error('offline'));
    mockSaveWalletSettings.mockReturnValueOnce(saving.promise);
    open();
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('10.50 €'));
    await click('Settings');
    await click('USD', settingsDialog());
    await waitFor(() => expect(totalButton()).toHaveTextContent('13.50 $'));

    // Account B takes over the same desk; its settings read fails.
    await act(async () => {
      open(ring(), { token: 'account-b' });
    });
    expect(mockGetWalletSettings).toHaveBeenLastCalledWith('account-b');
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    // The save of account A answers late: B still shows CHF.
    await act(async () => saving.resolve({ currency: 'USD' }));
    expect(totalButton()).toHaveTextContent('12.00 CHF');
  });

  it('lets a late refusal of the account before not stop the next account from saving', async () => {
    const saving = deferred<unknown>();
    mockSaveWalletSettings.mockReturnValueOnce(saving.promise);
    open();
    await renderDesk();
    await click('Settings');
    await click('EUR', settingsDialog());
    await act(async () => {
      open(ring(), { token: 'account-b' });
    });
    await act(async () => saving.reject({ code: 'WalletFeatureDisabled' }));
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await click('Settings');
    await click('USD', settingsDialog());
    expect(mockSaveWalletSettings).toHaveBeenLastCalledWith({ currency: 'USD' });
    await waitFor(() => expect(totalButton()).toHaveTextContent('13.50 $'));
  });

  it('drops a save answer that arrives after the desk closed', async () => {
    const saving = deferred<unknown>();
    mockSaveWalletSettings.mockReturnValue(saving.promise);
    open();
    const view = await renderDesk();
    await click('Settings');
    await click('USD', settingsDialog());
    view.unmount();
    await act(async () => saving.resolve({ currency: 'EUR' }));
    expect(mockSaveWalletSettings).toHaveBeenCalledTimes(1);
  });
});

// CONTRIBUTING.md "Password wallets are equal to PRF wallets" and "E-mail and password account": every case of Expert
// mode runs for a PRF wallet, a password wallet (passkey without PRF) and an e-mail and password account alike. Only
// the factor differs: the session carries `password` (and `email`), which the wallet's own confirmation reads.
const EXPERT_ACCOUNT_KINDS: [string, Partial<OpenPasskey>][] = [
  ['a PRF wallet', {}],
  [
    'a password wallet (passkey without PRF)',
    { password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']> },
  ],
  [
    'an e-mail and password account',
    {
      credentialId: undefined,
      password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      email: { address: 'person@example.com' },
    },
  ],
];

describe.each(EXPERT_ACCOUNT_KINDS)('PasskeyDesk in Expert mode, %s', (_kind, kindFields) => {
  const configuredEnvironment = featureFlagsModule.FEATURE_ENVIRONMENT;
  // The fields of the account kind (not named `account`: that is the fixture of wallet-api's account answer above).
  beforeAll(() => {
    accountKind = kindFields;
  });
  afterAll(() => {
    accountKind = {};
  });
  const mockGetWalletSettings = jest.fn();
  const mockSaveWalletMode = jest.fn();

  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (reason: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  function settingsDialog(): HTMLElement {
    return screen.getByRole('dialog', { name: 'Settings' });
  }

  const TESTNET = { currency: 'CHF', expertMode: true, networkMode: 'testnet' };
  const MAINNET = { currency: 'CHF', expertMode: true, networkMode: 'mainnet' };
  // wallet-api's answer for an account without Expert mode (DFXswiss/wallet-api#232).
  const OFF = { currency: 'CHF', expertMode: false, networkMode: 'mainnet' };

  async function home(answer: unknown = OFF) {
    mockGetWalletSettings.mockResolvedValue(answer);
    open(ring(), { bitcoinNetwork: 'mainnet' });
    const view = await renderDesk();
    await act(async () => undefined);
    return view;
  }

  // wallet-api's portfolio: real Bitcoin, and the test coins of the named networks as the one asset Test Bitcoin. The
  // balance of that holding is no sum of its parts, so a case proves that the row shows the holding.
  const mockGetPortfolio = jest.fn();
  const mockGetAssets = jest.fn();
  const registryEntry = (network: string, testnet: boolean) => ({
    id: `${network}:BTC`,
    asset: testnet ? 'test:BTC' : 'BTC',
    network,
    family: 'bitcoin',
    symbol: 'BTC',
    name: 'Bitcoin',
    decimals: 8,
    type: 'native',
    contractAddress: null,
    send: true,
    receive: true,
    sortOrder: 1,
  });
  const REGISTRY = {
    networks: [
      { id: 'Bitcoin', name: 'Bitcoin', family: 'bitcoin', testnet: false },
      { id: 'BitcoinMutinynet', name: 'Bitcoin Mutinynet', family: 'bitcoin', testnet: true },
      { id: 'Waystone', name: 'Waystone', family: 'bitcoin', testnet: true },
    ],
    assets: [registryEntry('Bitcoin', false), registryEntry('BitcoinMutinynet', true), registryEntry('Waystone', true)],
    updatedAt: '2026-12-07T12:00:00.000Z',
  };
  const synced = {
    state: 'synced',
    syncedAt: '2026-12-07T12:00:00.000Z',
    pricesSyncedAt: '2026-12-07T12:00:00.000Z',
    pricesStale: false,
  };

  function portfolioWith(...testNetworks: string[]) {
    return (currency: string) => {
      const part = (network: string, balance: string, testValue: boolean) => ({
        assetId: `${network}:BTC`,
        source: 'chain',
        balance,
        value: FIAT[currency],
        state: 'synced',
        testValue,
      });
      const holding = (asset: string, name: string, parts: ReturnType<typeof part>[], balance: string) => ({
        ...parts[0],
        asset,
        symbol: 'BTC',
        name,
        decimals: 8,
        balance,
        parts,
      });
      const real = part('Bitcoin', '15000', false);
      const test = testNetworks.map((network) => part(network, '10000', true));
      return Promise.resolve({
        ...synced,
        currency,
        testValue: false,
        total: FIAT[currency],
        assets: [real, ...test],
        holdings: [
          holding('BTC', 'Bitcoin', [real], '15000'),
          ...(test.length > 0 ? [holding('test:BTC', 'Test Bitcoin', test, '777000')] : []),
        ],
      });
    };
  }

  // The rows of the one asset list.
  function testnetRows(): HTMLElement[] {
    return within(screen.getByRole('region', { name: 'Your assets' })).queryAllByTestId('passkey-asset-row');
  }

  // The one row of Testnet: Test Bitcoin over all its networks, as wallet-api's holding names it.
  function expectTestBitcoin(): void {
    const rows = testnetRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent(/^Test Bitcoin0\.00777 BTC$/);
  }

  function networkNotice(network: string): HTMLElement {
    const notice = screen
      .getAllByTestId('passkey-testnet-network-notice')
      .find((item) => item.getAttribute('data-network') === network);
    if (!notice) throw new Error(`no notice of ${network}`);
    return notice;
  }

  function networkButtons(): string[] {
    return within(screen.getByRole('group', { name: 'Network' }))
      .getAllByRole('button')
      .map((button) => button.textContent ?? '');
  }

  beforeEach(() => {
    FeatureFlags.walletExpertMode = true;
    jest.useRealTimers();
    setOpenPasskey(undefined);
    resetModeState();
    localStorage.clear();
    sessionStorage.clear();
    clearChartCache();
    mockUseWalletApi.mockImplementation(() => ({
      getConfig: mockGetConfig,
      getBitcoinAccount: (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) =>
        mockGetAccount(_blockchain, body),
      getBitcoinFees: mockGetFees,
      getBitcoinBalanceHistory: (...args: unknown[]) => mockGetBalanceHistory(...args),
      getBtcPriceHistory: (...args: unknown[]) => mockGetPriceHistory(...args),
      getFiatBalances: () => mockGetFiatBalances(),
      getPortfolio: (...args: unknown[]) => mockGetPortfolio(...args),
      getPortfolioHistory: (currency: string, period: string) =>
        Promise.resolve({ ...synced, currency, period, testValue: false, points: [{ time: 1, value: 1 }] }),
      getAssets: () => mockGetAssets(),
    }));
    clearPortfolioCache();
    mockGetPortfolio.mockReset().mockImplementation(portfolioWith('BitcoinMutinynet', 'Waystone'));
    mockGetAssets.mockReset().mockResolvedValue(REGISTRY);
    mockClient.walletSettings.mockImplementation((session: OpenPasskey) => mockGetWalletSettings(session.token));
    mockClient.saveWalletMode.mockImplementation((_session: OpenPasskey, patch: unknown) => mockSaveWalletMode(patch));
    mockGetWalletSettings.mockReset();
    mockGetWalletSettings.mockResolvedValue(OFF);
    mockSaveWalletMode.mockReset();
    mockClient.lightningAddress.mockReset();
    // wallet-api offers no Mutinynet unless a case says otherwise.
    mockClient.mutinynetAccount.mockReset().mockResolvedValue(undefined);
    const pendingSend = getDeskSend();
    if (pendingSend?.operation) {
      if (pendingSend.kind === 'desk') settleDeskSend(pendingSend.session, pendingSend.operation, undefined);
      else settleSellPayment(pendingSend.session, pendingSend.operation);
    }
    mockGetBalanceHistory.mockReset();
    mockGetBalanceHistory.mockImplementation(balanceHistory);
    mockGetPriceHistory.mockReset();
    mockGetPriceHistory.mockResolvedValue([{ time: 0, price: 80000 }]);
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: true,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: true,
      },
      families: { bitcoin: true, evm: true, spark: true },
      features: { portfolioHistory: true },
    });
    mockGetAccount.mockImplementation(
      (_blockchain: string, body: { addresses?: string[]; receiveAddresses?: string[] }) => account(2)(body),
    );
    mockClient.bitcoinSend.mockImplementation((session: unknown) => ({
      receiveAccount: () =>
        mockGetAccount(mockChains[(session as OpenPasskey).bitcoinNetwork], { receiveAddresses: mockReceiveAddresses }),
    }));
    mockClient.syncAddresses.mockResolvedValue(STORED);
    mockClient.storedAddresses.mockResolvedValue(STORED);
    mockClient.deviceUnlockUntil.mockResolvedValue(undefined);
    mockOwnSession = false;
    mockIsOwnSession.mockImplementation(() => mockOwnSession);
    mockConnect.mockReset().mockResolvedValue(undefined);
    mockTradeCalls.mockReset();
    mockInvitationPending = false;
    mockWaystoneDeposit.mockReset().mockReturnValue({ status: 'ready', address: 'bcrt1zwaystoneaddress' });
    mockWaystoneNetwork.mockReset().mockReturnValue({
      status: 'ready',
      address: 'bcrt1zwaystoneaddressofthiswallet0000',
      confirmedSats: 10000,
      unconfirmedSats: 0,
      history: [],
    });
    mockWaystoneSend.mockReset();
    mockNavigate.mockImplementation((to: string | number, options?: NavigateOptions) => {
      if (typeof to === 'number') routerNavigate(to);
      else routerNavigate(to, options);
    });
  });

  afterEach(() => {
    (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = configuredEnvironment;
  });

  it('reads the mode with the session token and shows neither mode until wallet-api answers', async () => {
    const settings = deferred<unknown>();
    mockGetWalletSettings.mockReturnValue(settings.promise);
    open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk();
    expect(mockGetWalletSettings).toHaveBeenCalledWith('wallet-token');
    expect(screen.getByTestId('passkey-mode-loading')).toBeInTheDocument();
    expect(totalButton()).not.toHaveTextContent('CHF');
    expect(screen.queryByTestId('passkey-testnet')).toBeNull();
    expect(screen.queryByText('Your wallet')).toBeNull();
    await act(async () => settings.resolve(OFF));
    await waitFor(() => expect(screen.queryByTestId('passkey-mode-loading')).toBeNull());
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    // Waystone is a network of Testnet: Mainnet never shows or reads it.
    expect(screen.queryByText(/Waystone/)).toBeNull();
  });

  it('is off by default, turns on, chooses Testnet and back, sending only the changed field', async () => {
    await home();
    await click('Settings');
    const expert = within(settingsDialog()).getByRole('group', { name: 'Expert mode' });
    expect(within(expert).getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(settingsDialog()).queryByRole('group', { name: 'Network' })).toBeNull();

    const on = deferred<unknown>();
    mockSaveWalletMode.mockReturnValueOnce(on.promise);
    await click('On', expert);
    expect(mockSaveWalletMode).toHaveBeenCalledWith({ expertMode: true });
    expect(mockClient.saveWalletMode).toHaveBeenCalledWith(expect.objectContaining({ token: 'wallet-token' }), {
      expertMode: true,
    });
    // Not shown as made until wallet-api stored it.
    expect(within(expert).getByRole('button', { name: 'On' })).toBeDisabled();
    await act(async () => on.resolve(MAINNET));
    const network = within(settingsDialog()).getByRole('group', { name: 'Network' });
    expect(within(network).getByRole('button', { name: 'Mainnet' })).toHaveAttribute('aria-pressed', 'true');

    mockSaveWalletMode.mockResolvedValueOnce(TESTNET);
    await click('Testnet', network);
    expect(mockSaveWalletMode).toHaveBeenLastCalledWith({ networkMode: 'testnet' });
    await waitFor(() => expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument());
    // Nothing of Mainnet: no total, no chart, no Mainnet history; the test coins are one row of the one asset list, and
    // there is no Waystone section of its own.
    expect(totalButton()).not.toHaveTextContent('CHF');
    expectTestBitcoin();
    expect(screen.queryByTestId('waystone')).toBeNull();

    mockSaveWalletMode.mockResolvedValueOnce({ currency: 'CHF', expertMode: false, networkMode: 'mainnet' });
    await click('Off', within(settingsDialog()).getByRole('group', { name: 'Expert mode' }));
    expect(mockSaveWalletMode).toHaveBeenLastCalledWith({ expertMode: false });
    await waitFor(() => expect(within(settingsDialog()).queryByRole('group', { name: 'Network' })).toBeNull());
    expect(screen.queryByTestId('passkey-testnet')).toBeNull();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    // Expert mode off again: Mainnet without any Waystone, no old Waystone card.
    expect(screen.queryByText(/Waystone/)).toBeNull();
    expect(screen.queryByTestId('waystone')).toBeNull();
    expect(mockSaveWalletMode.mock.calls).toEqual([
      [{ expertMode: true }],
      [{ networkMode: 'testnet' }],
      [{ expertMode: false }],
    ]);
  });

  it('names Testnet with a short label on the glass home page, gone once Expert mode is saved as off', async () => {
    mockGetWalletSettings.mockResolvedValue(TESTNET);
    open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk({}, '/wallet', true);
    expect(screen.getByTestId('passkey-testnet-notice')).toHaveTextContent(/^Testnet · coins without value$/);
    await click('Settings');
    const row = within(settingsDialog()).getByRole('button', { name: 'Expert mode' });
    expect(row).toHaveTextContent('On · Testnet');
    await click('Expert mode', settingsDialog());

    const off = deferred<unknown>();
    mockSaveWalletMode.mockReturnValueOnce(off.promise);
    await click('Off', within(settingsDialog()).getByRole('group', { name: 'Additional features' }));
    expect(mockSaveWalletMode.mock.calls).toEqual([[{ expertMode: false }]]);
    // Until wallet-api stored it, Testnet still applies.
    expect(row).toHaveTextContent('On · Testnet');
    expect(screen.getByTestId('passkey-testnet-notice')).toBeInTheDocument();
    await act(async () => off.resolve(OFF));
    await waitFor(() => expect(screen.queryByTestId('passkey-testnet-notice')).toBeNull());
    expect(row).toHaveTextContent(/^Expert modeOff$/);
    expect(within(settingsDialog()).queryByRole('group', { name: 'Network' })).toBeNull();
  });

  it('restores Testnet after a reload from wallet-api and keeps nothing of it on the device', async () => {
    const first = await home(TESTNET);
    expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument();
    first.unmount();
    resetModeState();
    await renderDesk();
    await act(async () => undefined);
    expect(mockGetWalletSettings).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument();
    const stored = [...Object.keys(localStorage), ...Object.keys(sessionStorage)].join(' ');
    expect(stored).not.toMatch(/expert|networkMode|testnet/i);
  });

  it('keeps accounts apart: another session reads its own mode and a late answer of the first one is dropped', async () => {
    const firstAnswer = deferred<unknown>();
    const secondAnswer = deferred<unknown>();
    mockGetWalletSettings.mockImplementation((token: string) =>
      token === 'wallet-token' ? firstAnswer.promise : secondAnswer.promise,
    );
    open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk();
    await act(async () => {
      open(ring(), { token: 'other-token', bitcoinNetwork: 'mainnet' });
    });
    await act(async () => firstAnswer.resolve(TESTNET));
    expect(screen.queryByTestId('passkey-testnet')).toBeNull();
    expect(screen.getByTestId('passkey-mode-loading')).toBeInTheDocument();
    await act(async () => secondAnswer.resolve(OFF));
    await waitFor(() => expect(screen.queryByTestId('passkey-mode-loading')).toBeNull());
    expect(screen.queryByTestId('passkey-testnet')).toBeNull();
  });

  it('shows Expert mode disabled with its reason where wallet-api has walletSettings off, on Mainnet', async () => {
    mockGetWalletSettings.mockRejectedValue({ code: 'WalletFeatureDisabled', statusCode: 403 });
    open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk();
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await click('Settings');
    expect(within(settingsDialog()).getByTestId('passkey-settings-expert-unavailable')).toBeInTheDocument();
    for (const button of within(within(settingsDialog()).getByRole('group', { name: 'Expert mode' })).getAllByRole(
      'button',
    )) {
      expect(button).toBeDisabled();
    }
  });

  it('shows Expert mode disabled with its reason where an older wallet-api answers the settings without the mode', async () => {
    // A wallet-api before DFXswiss/wallet-api#232 answers only the currency and refuses a save without one.
    mockSaveWalletMode.mockRejectedValue({ statusCode: 400, code: 'CurrencyInvalid' });
    await home({ currency: 'CHF' });
    await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
    await click('Settings');
    const expert = within(settingsDialog()).getByRole('group', { name: 'Expert mode' });
    expect(within(settingsDialog()).getByTestId('passkey-settings-expert-unavailable')).toHaveTextContent(
      'Expert mode cannot be saved for this wallet yet, so it stays off.',
    );
    expect(within(expert).getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
    for (const button of within(expert).getAllByRole('button')) expect(button).toBeDisabled();
    fireEvent.click(within(expert).getByRole('button', { name: 'On' }));
    expect(mockSaveWalletMode).not.toHaveBeenCalled();
    expect(within(settingsDialog()).queryByRole('group', { name: 'Network' })).toBeNull();
  });

  it('keeps the currency chosen after a failed read when Try again of the mode fails again', async () => {
    const central = FeatureFlags.walletDataCentral;
    FeatureFlags.walletDataCentral = true;
    try {
      mockClient.saveWalletSettings.mockImplementation((_session: OpenPasskey, currency: string) =>
        Promise.resolve({ ...OFF, currency }),
      );
      mockGetWalletSettings.mockRejectedValue(new Error('offline'));
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk();
      await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
      await click('Settings');
      await click('EUR', settingsDialog());
      await waitFor(() => expect(totalButton()).toHaveTextContent('10.50 €'));
      await click('Try again', settingsDialog());
      await waitFor(() => expect(mockGetWalletSettings).toHaveBeenCalledTimes(2));
      await act(async () => undefined);
      expect(within(settingsDialog()).getByRole('alert')).toHaveTextContent(
        'Your network setting could not be loaded.',
      );
      expect(totalButton()).toHaveTextContent('10.50 €');
    } finally {
      FeatureFlags.walletDataCentral = central;
    }
  });

  it('reads the mode again on Try again after a failed read', async () => {
    mockGetWalletSettings.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(TESTNET);
    open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk();
    await click('Settings');
    expect(within(settingsDialog()).getByRole('alert')).toHaveTextContent('Your network setting could not be loaded.');
    await click('Try again', settingsDialog());
    await waitFor(() => expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument());
    expect(mockGetWalletSettings).toHaveBeenCalledTimes(2);
  });

  it('changes no mode while a payment of the wallet is being submitted', async () => {
    await home(MAINNET);
    await click('Settings');
    await act(async () => {
      reserveDeskSend(getOpenPasskey() as OpenPasskey, new Promise(() => undefined), { status: 'submitting' } as never);
    });
    const network = within(settingsDialog()).getByRole('group', { name: 'Network' });
    expect(within(network).getByRole('button', { name: 'Testnet' })).toBeDisabled();
    fireEvent.click(within(network).getByRole('button', { name: 'Testnet' }));
    expect(mockSaveWalletMode).not.toHaveBeenCalled();
  });

  it('offers the three networks of Mainnet and EVM on Receive, and Bitcoin Onchain under its real name', async () => {
    await home();
    await browse('/wallet/receive');
    expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning', 'EVM']);
    // Spark is wallet-api's Lightning receive, never an address of the key ring.
    await click('Spark', screen.getByRole('group', { name: 'Network' }));
    expect(within(screen.getByTestId('passkey-network-spark')).getByTestId('spark-receive')).toBeInTheDocument();
    expect(screen.queryByText('spark1identityaddress000000')).toBeNull();
    await click('Bitcoin Onchain', screen.getByRole('group', { name: 'Network' }));
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1qreceiveaddress2');
    // The Lightning address is unavailable while wallet-api's config has no feature lightningAddress.
    await click('Lightning', screen.getByRole('group', { name: 'Network' }));
    expect(screen.getByTestId('passkey-deposit-unavailable')).toBeInTheDocument();
    // Bank purchase of Mainnet opens the wallet's buy page, as before.
    await click('Bitcoin Onchain', screen.getByRole('group', { name: 'Network' }));
    await click('Bank purchase');
    await waitFor(() => expect(pathname()).toBe('/wallet/buy'));
  });

  // R2-1: with the switch walletExpertMode on, /wallet/receive is this network page for every account; with wallet-api's
  // spark family on, Spark is wallet-api's Lightning receive (invoice and Spark address of wallet-api's receive answer,
  // passkey-spark-receive.tsx), never an address the device derives from its key ring.
  it("shows wallet-api's Lightning receive under Spark while the spark family is on, and derives no Spark address", async () => {
    mockGetConfig.mockResolvedValue({ networks: NETWORKS_ALL, families: { bitcoin: true, evm: false, spark: true } });
    mockGetWalletSettings.mockResolvedValue(MAINNET);
    const keys = ring();
    const sparkIdentity = jest.fn(() => ({ address: 'spark1identityaddress000000' }));
    keys.sparkIdentity = sparkIdentity;
    open(keys, { bitcoinNetwork: 'mainnet' });
    await renderDesk();
    await act(async () => undefined);
    await browse('/wallet/receive');
    expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning']);
    await click('Spark', screen.getByRole('group', { name: 'Network' }));
    const spark = screen.getByTestId('passkey-network-spark');
    expect(within(spark).getByTestId('spark-receive')).toHaveAttribute('data-currency', 'CHF');
    expect(screen.queryByTestId('passkey-deposit-unavailable')).toBeNull();
    expect(screen.queryByText('spark1identityaddress000000')).toBeNull();
    expect(sparkIdentity).not.toHaveBeenCalled();
  });

  it('shows Spark as unavailable while wallet-api has the spark family off', async () => {
    mockGetConfig.mockResolvedValue({ networks: NETWORKS_ALL, families: { bitcoin: true, evm: false, spark: false } });
    await home(MAINNET);
    await browse('/wallet/receive');
    await click('Spark', screen.getByRole('group', { name: 'Network' }));
    expect(screen.getByTestId('passkey-deposit-unavailable')).toHaveTextContent(
      'Spark is not available for this wallet right now.',
    );
    expect(screen.queryByTestId('spark-receive')).toBeNull();
  });

  it('offers the registered Lightning address of the wallet as a network of its own, whole', async () => {
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: true,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: true,
      },
      families: { bitcoin: true, evm: false, spark: true },
      features: { lightningAddress: true },
    });
    mockClient.lightningAddress.mockResolvedValue({ status: 'registered', address: 'satoshi@dfx.swiss' });
    await home(MAINNET);
    await browse('/wallet/receive?network=lightning');
    await waitFor(() =>
      expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'satoshi@dfx.swiss'),
    );
    expect(mockClient.lightningAddress).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'wallet-token' }),
      expect.anything(),
    );
    // No Spark/Lightning switch of the Spark family in Expert mode: Lightning is a choice of its own.
    expect(screen.queryByTestId('passkey-receive-kind')).toBeNull();
  });

  it('shows no coins of a hosted test chain on the Mainnet home: Bitcoin Onchain is unavailable there', async () => {
    (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = 'dev';
    mockGetWalletSettings.mockResolvedValue(OFF);
    open(ring(), { bitcoinNetwork: 'regtest' });
    await renderDesk();
    await act(async () => undefined);
    expect(screen.getByTestId('passkey-mainnet-unavailable')).toHaveTextContent(
      'Bitcoin Onchain is not available for this wallet right now.',
    );
    expect(totalButton()).not.toHaveTextContent('CHF');
    expect(screen.queryByText('Received Bitcoin')).toBeNull();
  });

  // Lightning is on here (wallet-api's spark family): its balance would be one network of the asset Bitcoin.
  it.each([
    ['on', () => mockGetAssets.mockResolvedValue(REGISTRY)],
    ['off', () => mockGetAssets.mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled' })],
  ])('shows no Lightning balance on the home of a hosted test chain with the asset list %s', async (_case, answer) => {
    (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = 'dev';
    answer();
    open(ring(), { bitcoinNetwork: 'regtest' });
    await renderDesk();
    await waitFor(() => expect(mockGetAssets).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.getByTestId('passkey-mainnet-unavailable')).toBeInTheDocument();
    expect(screen.getByTestId('spark-notice')).toHaveAttribute('data-comparing', 'true');
    expect(screen.getByTestId('spark-incoming')).toBeInTheDocument();
    expect(screen.queryByTestId('spark-balance')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Your assets' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Your wallet' })).toBeNull();
    expect(screen.getByRole('main')).not.toHaveTextContent(/\d (BTC|sats)/);
  });

  it('opens no bank purchase or sale on a hosted test chain and signs in to nothing for them', async () => {
    (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = 'dev';
    mockGetWalletSettings.mockResolvedValue(OFF);
    open(ring(), { bitcoinNetwork: 'regtest' });
    await renderDesk({}, '/wallet/sell');
    await act(async () => undefined);
    expect(screen.getByTestId('passkey-trade-unavailable')).toHaveTextContent(
      'Bitcoin Onchain is not available for this wallet right now.',
    );
    expect(mockConnect).not.toHaveBeenCalled();
    expect(mockTradeCalls).not.toHaveBeenCalled();
  });

  it.each([
    ['/wallet', 'passkey-mainnet-unavailable', 'Bitcoin'],
    ['/wallet/sell', 'passkey-trade-unavailable', 'Bitcoin'],
    ['/wallet/send/address', 'passkey-send-unavailable', 'Bitcoin'],
    ['/wallet/receive/address', 'passkey-deposit-unavailable', 'Bitcoin Onchain'],
  ])('glass: names the kind of Bitcoin only on Receive (%s)', async (path, box, name) => {
    (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = 'dev';
    mockGetWalletSettings.mockResolvedValue(OFF);
    open(ring(), { bitcoinNetwork: 'regtest' });
    await renderDesk({}, path, true);
    await act(async () => undefined);
    expect(screen.getByTestId(box)).toHaveTextContent(`${name} is not available for this wallet right now.`);
  });

  // The support pages are the DFX account's, which the wallet's login address names in every mode (switch walletSupport):
  // unlike the bank purchase and sale they sign in while the mode is read, on Testnet, on a hosted test chain and
  // whatever wallet-api's config says of Bitcoin Onchain (not offered, its read failed or still open).
  describe('support pages in every mode', () => {
    const originalSupport = FeatureFlags.walletSupport;
    const support = (current: SupportPage) => <div data-testid={`support-${current}`} />;

    beforeEach(() => {
      FeatureFlags.walletSupport = true;
    });

    afterEach(() => {
      FeatureFlags.walletSupport = originalSupport;
    });

    it('signs in while the mode is read and stays on Testnet, where a trade page signs in to nothing', async () => {
      const settings = deferred<unknown>();
      mockGetWalletSettings.mockReturnValue(settings.promise);
      const session = open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({ support }, '/wallet/support');
      // The mode is still read: the support page does not wait for it.
      expect(mockGetWalletSettings).toHaveBeenCalled();
      expect(screen.queryByTestId('passkey-mode-loading')).toBeNull();
      expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
      await act(async () => settings.resolve(TESTNET));
      expect(screen.queryByTestId('passkey-trade-testnet')).toBeNull();
      mockOwnSession = true;
      await browse('/wallet/support/new');
      expect(screen.getByTestId('support-support-new')).toBeInTheDocument();
      mockConnect.mockClear();
      await browse('/wallet/sell');
      expect(screen.getByTestId('passkey-trade-testnet')).toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();
    });

    it('signs in and shows the support on a hosted test chain, where a trade page signs in to nothing', async () => {
      (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = 'dev';
      mockGetWalletSettings.mockResolvedValue(OFF);
      const session = open(ring(), { bitcoinNetwork: 'regtest' });
      await renderDesk({ support }, '/wallet/support');
      await act(async () => undefined);
      expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
      mockOwnSession = true;
      await browse('/wallet/support/new');
      expect(screen.getByTestId('support-support-new')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-trade-unavailable')).toBeNull();
    });

    it('signs in and shows the support where wallet-api does not offer Bitcoin Onchain, a trade page does not', async () => {
      mockGetConfig.mockResolvedValue({
        networks: {
          Bitcoin: false,
          BitcoinMutinynet: true,
          BitcoinTestnet4: false,
          BitcoinRegtest: true,
          Spark: true,
          Lightning: true,
          Ethereum: true,
          Waystone: true,
        },
        families: { bitcoin: false, evm: false, spark: false },
      });
      mockGetWalletSettings.mockResolvedValue(OFF);
      const session = open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({ support }, '/wallet/support');
      await act(async () => undefined);
      expect(mockGetConfig).toHaveBeenCalled();
      expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
      mockOwnSession = true;
      await browse('/wallet/support/new');
      expect(screen.getByTestId('support-support-new')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-trade-unavailable')).toBeNull();
      expect(screen.queryByTestId('passkey-mode-loading')).toBeNull();
      expect(screen.queryByTestId('passkey-config-failed')).toBeNull();
      mockOwnSession = false;
      mockConnect.mockClear();
      await browse('/wallet/sell');
      expect(screen.getByTestId('passkey-trade-unavailable')).toHaveTextContent(
        'Bitcoin Onchain is not available for this wallet right now.',
      );
      expect(mockConnect).not.toHaveBeenCalled();
    });

    it('signs in and shows the support when the config read fails, where a trade page offers Try again', async () => {
      mockGetConfig.mockRejectedValue(Object.assign(new Error('no answer'), { statusCode: 504 }));
      mockGetWalletSettings.mockResolvedValue(OFF);
      const session = open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({ support }, '/wallet/support');
      await act(async () => undefined);
      expect(mockGetConfig).toHaveBeenCalled();
      expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
      mockOwnSession = true;
      await browse('/wallet/support/new');
      expect(screen.getByTestId('support-support-new')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-config-failed')).toBeNull();
      expect(screen.queryByTestId('passkey-mode-loading')).toBeNull();
      mockOwnSession = false;
      mockConnect.mockClear();
      await browse('/wallet/sell');
      expect(screen.getByTestId('passkey-config-failed')).toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();
    });

    it('signs in and shows the support while the config read stays open, where a trade page waits', async () => {
      mockGetConfig.mockReturnValue(new Promise(() => undefined));
      mockGetWalletSettings.mockResolvedValue(OFF);
      const session = open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({ support }, '/wallet/support');
      await act(async () => undefined);
      expect(mockGetConfig).toHaveBeenCalled();
      expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
      mockOwnSession = true;
      await browse('/wallet/support/new');
      expect(screen.getByTestId('support-support-new')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-config-failed')).toBeNull();
      expect(screen.queryByTestId('passkey-mode-loading')).toBeNull();
      mockOwnSession = false;
      mockConnect.mockClear();
      await browse('/wallet/sell');
      expect(screen.getByTestId('passkey-mode-loading')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-config-failed')).toBeNull();
      expect(mockConnect).not.toHaveBeenCalled();
    });
  });

  // The KYC page (switch walletKyc) holds data of the DFX account, not the wallet's chain: like the support pages it
  // signs in while the mode is read and frames the flow on Testnet, where a trade page says it needs Mainnet.
  it('signs in on the KYC page while the mode is read and frames the flow on Testnet', async () => {
    const kyc = () => <div data-testid="wallet-kyc" />;
    const settings = deferred<unknown>();
    mockGetWalletSettings.mockReturnValue(settings.promise);
    const session = open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk({ kyc }, '/wallet/kyc?return=buy');
    // the mode is still read: the KYC page does not wait for it
    expect(mockGetWalletSettings).toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-mode-loading')).toBeNull();
    expect(mockConnect).toHaveBeenCalledWith(session.keys, false);
    await act(async () => settings.resolve(TESTNET));
    mockOwnSession = true;
    await browse('/wallet/kyc?return=sell');
    expect(screen.getByTestId('wallet-kyc')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-trade-testnet')).toBeNull();
  });

  it('shows the Bitcoin reuse hint only under Bitcoin Onchain', async () => {
    mockGetAccount.mockImplementation((_blockchain: string, body: { receiveAddresses?: string[] }) =>
      account(50)(body),
    );
    await home(MAINNET);
    await browse('/wallet/receive');
    expect(screen.queryByTestId('passkey-receive-reuse')).toBeNull();
    await click('Spark', screen.getByRole('group', { name: 'Network' }));
    expect(screen.queryByTestId('passkey-receive-reuse')).toBeNull();
    await click('Bitcoin Onchain', screen.getByRole('group', { name: 'Network' }));
    expect(screen.getByTestId('passkey-receive-reuse')).toBeInTheDocument();
  });

  it('keeps the bank purchase and sale on Mainnet: Testnet shows why, loading shows nothing, no DFX sign-in', async () => {
    const settings = deferred<unknown>();
    mockGetWalletSettings.mockReturnValue(settings.promise);
    open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk({}, '/wallet/buy');
    expect(screen.getByTestId('passkey-mode-loading')).toHaveTextContent('Loading your network setting …');
    await act(async () => settings.resolve(TESTNET));
    expect(screen.getByTestId('passkey-trade-testnet')).toHaveTextContent(
      'Buying and selling with your bank is only available on Mainnet.',
    );
    await browse('/wallet/sell');
    expect(screen.getByTestId('passkey-trade-testnet')).toBeInTheDocument();
    expect(mockConnect).not.toHaveBeenCalled();
    expect(mockTradeCalls).not.toHaveBeenCalled();
  });

  // The referral page holds DFX account data and moves no coins: the Mainnet gate of buy and sell is not its gate.
  describe('the referral page (switch walletReferral)', () => {
    function referralSlot(): JSX.Element {
      return <div data-testid="referral-content">referral of the wallet's own DFX account</div>;
    }

    beforeEach(() => {
      FeatureFlags.walletReferral = true;
      mockConnect.mockImplementation(async () => {
        mockOwnSession = true;
      });
    });

    it('signs in and shows its content on Testnet', async () => {
      mockGetWalletSettings.mockResolvedValue(TESTNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({ referral: referralSlot }, '/wallet/referral');
      await act(async () => undefined);
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(within(page('Recommendations')).getByTestId('referral-content')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-trade-testnet')).toBeNull();
    });

    it('signs in and shows its content while the mode is read', async () => {
      const settings = deferred<unknown>();
      mockGetWalletSettings.mockReturnValue(settings.promise);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({ referral: referralSlot }, '/wallet/referral');
      await act(async () => undefined);
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(within(page('Recommendations')).getByTestId('referral-content')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-mode-loading')).toBeNull();
      await act(async () => settings.resolve(TESTNET));
      expect(mockConnect).toHaveBeenCalledTimes(1);
    });

    it('signs in and shows its content on a hosted test chain', async () => {
      (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = 'dev';
      mockGetWalletSettings.mockResolvedValue(OFF);
      open(ring(), { bitcoinNetwork: 'regtest' });
      await renderDesk({ referral: referralSlot }, '/wallet/referral');
      await act(async () => undefined);
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(within(page('Recommendations')).getByTestId('referral-content')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-trade-unavailable')).toBeNull();
    });
  });

  it('names a test chain of a hosted environment never as Bitcoin Onchain: it is unavailable there', async () => {
    // A DEV build (scripts/build.sh dev) whose wallet-api still runs regtest.
    (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = 'dev';
    mockGetWalletSettings.mockResolvedValue(OFF);
    open(ring(), { bitcoinNetwork: 'regtest' });
    await renderDesk({}, '/wallet/receive/address');
    await act(async () => undefined);
    expect(networkButtons()[0]).toBe('Bitcoin Onchain');
    expect(screen.getByTestId('passkey-deposit-unavailable')).toHaveTextContent(
      'Bitcoin Onchain is not available for this wallet right now.',
    );
    expect(screen.queryByText(/regtest/i)).toBeNull();
  });

  it('names the regtest chain of a local or test build by its name', async () => {
    mockGetWalletSettings.mockResolvedValue(OFF);
    open(ring(), { bitcoinNetwork: 'regtest' });
    await renderDesk({}, '/wallet/receive');
    await act(async () => undefined);
    expect(networkButtons()[0]).toBe('Bitcoin Regtest');
    // The same in the end-to-end, visual and full-stack builds, which never deploy.
    (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = 'test';
    await browse('/wallet/receive/address');
    expect(networkButtons()[0]).toBe('Bitcoin Regtest');
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1qreceiveaddress2');
  });

  it('offers the two networks of Testnet and opens no network of Mainnet by a link', async () => {
    await home(TESTNET);
    await browse('/wallet/receive?network=bitcoin');
    expect(networkButtons()).toEqual(['Bitcoin Testnet (Mutinynet)', 'Waystone']);
    for (const button of within(screen.getByRole('group', { name: 'Network' })).getAllByRole('button')) {
      expect(button).toHaveAttribute('aria-pressed', 'false');
    }
    expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    await browse('/wallet/receive/address');
    expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bank purchase' })).toBeNull();
    await browse('/wallet/receive?network=waystone');
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1zwaystoneaddress');
  });

  it('shows Mutinynet of the wallet on Testnet: its network in the details, Receive with its address, Try again after a failure', async () => {
    mockClient.mutinynetAccount.mockResolvedValue({ address: 'tb1qmutinynetaddress0', balanceSats: 125000 });
    await home(TESTNET);
    expectTestBitcoin();
    await click(/^Test Bitcoin/, testnetRows()[0]);
    const [onMutinynet, onWaystone] = within(testnetRows()[0]).getAllByTestId('passkey-asset-network');
    expect(onMutinynet).toHaveTextContent(/^Bitcoin Mutinynet0\.0001 BTC$/);
    expect(onWaystone).toHaveTextContent(/^Waystone0\.0001 BTC$/);
    expect(within(testnetRows()[0]).getByTitle('tb1qmutinynetaddress0')).toBeInTheDocument();
    // The sibling ring of the session's own seed: the client gets the session and its key ring.
    expect(mockClient.mutinynetAccount).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'wallet-token' }),
      getOpenPasskey()?.keys,
    );
    // The wallet's one Receive: the choice of Testnet's networks, then the same deposit view.
    await click('Receive');
    expect(pathname()).toBe('/wallet/receive');
    expect(networkButtons()).toEqual(['Bitcoin Testnet (Mutinynet)', 'Waystone']);
    await click('Bitcoin Testnet (Mutinynet)', screen.getByRole('group', { name: 'Network' }));
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'tb1qmutinynetaddress0');
    expect(screen.queryByRole('button', { name: 'Bank purchase' })).toBeNull();
    // Send of Testnet is Waystone's alone, without a network choice, also where a link names Mutinynet.
    await browse('/wallet/send?network=mutinynet');
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.getByTestId('passkey-send-networks')).toHaveAttribute('data-network', 'waystone');

    await browse('/wallet');
    mockClient.mutinynetAccount.mockReset().mockRejectedValueOnce(new Error('offline'));
    await browse('/wallet/receive?network=mutinynet');
    expect(screen.getByRole('alert')).toHaveTextContent('Your Bitcoin Testnet address could not be loaded.');
    mockClient.mutinynetAccount.mockResolvedValue(undefined);
    await click('Try again');
    expect(
      screen.getByText('Bitcoin Testnet (Mutinynet) is not available for this wallet right now.'),
    ).toBeInTheDocument();
  });

  it('shows Mutinynet as not available while the wallet is locked, without asking wallet-api', async () => {
    mockGetWalletSettings.mockResolvedValue(TESTNET);
    open(undefined, { keys: undefined, bitcoinNetwork: 'mainnet' });
    await renderDesk();
    await act(async () => undefined);
    // Locked (a password account before its password unlocks the seed, any account after a lock): no Testnet data is
    // read or shown, neither Mutinynet's nor Waystone's.
    expect(mockClient.mutinynetAccount).not.toHaveBeenCalled();
    expect(mockWaystoneNetwork).not.toHaveBeenCalled();
    expect(networkNotice('mutinynet')).toHaveAttribute('data-state', 'unavailable');
    expect(networkNotice('waystone')).toHaveAttribute('data-state', 'unavailable');
    expect(screen.queryByTestId('passkey-history-link')).toBeNull();
  });

  it('keeps each network of Testnet on its own: Mutinynet unavailable (DEV), Waystone usable, Receive and Send reachable', async () => {
    // DEV syncs no Bitcoin chain: wallet-api answers 404 EsploraNotConfigured, which the client reads as not offered.
    mockClient.mutinynetAccount.mockResolvedValue(undefined);
    mockWaystoneNetwork.mockReturnValue({
      status: 'ready',
      confirmedSats: 10000,
      unconfirmedSats: 0,
      history: [
        {
          txid: 'a'.repeat(64),
          type: 'receive',
          title: 'Starting test coins',
          date: 'Block 7',
          amount: '+10000 sats',
          direction: 'in',
          fiatValue: '',
          network: 'Bitcoin (Waystone)',
          networkKey: 'waystone',
          href: `https://waystone.info/tx/${'a'.repeat(64)}`,
        },
      ],
    });
    mockGetPortfolio.mockImplementation(portfolioWith('Waystone'));
    await home(TESTNET);
    // The coins on Waystone are Test Bitcoin, with the Bitcoin icon; the row names no network.
    expectTestBitcoin();
    expect(within(testnetRows()[0]).getByTestId('passkey-asset-icon')).toHaveAttribute('data-icon', 'BTC');
    expect(networkNotice('mutinynet')).toHaveAttribute('data-state', 'unavailable');
    expect(networkNotice('mutinynet')).toHaveTextContent(
      'Bitcoin Testnet (Mutinynet) is not available for this wallet right now.',
    );
    expect(screen.getAllByTestId('passkey-testnet-network-notice')).toHaveLength(1);
    // The one generic warning of Testnet, once; no Waystone section, no red label.
    expect(screen.getAllByTestId('passkey-testnet-notice')).toHaveLength(1);
    expect(screen.queryByText('TEST NETWORK – no value')).toBeNull();
    // The common history: the Waystone row links its transaction on the explorer of waystone.info.
    const link = screen.getByTestId('passkey-history-link');
    expect(link).toHaveAttribute('href', `https://waystone.info/tx/${'a'.repeat(64)}`);
    expect(link).toHaveAttribute('data-network', 'waystone');
    // Receive and Send stay the wallet's own buttons.
    expect(screen.getByRole('button', { name: 'Receive' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it("copies the wallet's address on a test network with the desk's own copy and its message", async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      mockClient.mutinynetAccount.mockResolvedValue(undefined);
      mockWaystoneNetwork.mockReturnValue({
        status: 'ready',
        address: 'bcrt1zwaystoneaddressofthiswallet0000',
        confirmedSats: 10000,
        unconfirmedSats: 0,
        history: [],
      });
      await home(TESTNET);
      fireEvent.click(within(testnetRows()[0]).getByRole('button', { expanded: false }));
      await act(async () => {
        fireEvent.click(within(testnetRows()[0]).getByRole('button', { name: /^Copy address/ }));
      });
      expect(writeText).toHaveBeenCalledWith('bcrt1zwaystoneaddressofthiswallet0000');
      // The network without an account says so in a status of its own beside the message of the copy.
      const messages = screen.getAllByRole('status').map((status) => status.textContent ?? '');
      expect(messages.filter((message) => message.includes('Address copied'))).toHaveLength(1);
    } finally {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it('shows a refused Waystone with the same unavailable and Try again states as every network', async () => {
    const retry = jest.fn();
    mockWaystoneNetwork.mockReturnValue({ status: 'error', text: 'The DFX server did not answer.', retry });
    const view = await home(TESTNET);
    expect(networkNotice('waystone')).toHaveAttribute('data-state', 'error');
    await click('Try again', networkNotice('waystone'));
    expect(retry).toHaveBeenCalledTimes(1);
    view.unmount();
    resetModeState();
    mockWaystoneNetwork.mockReturnValue({ status: 'unavailable', text: 'Waystone stopped.' });
    await home(TESTNET);
    expect(networkNotice('waystone')).toHaveAttribute('data-state', 'unavailable');
    expect(networkNotice('waystone')).toHaveTextContent('Waystone is not available for this wallet right now.');
  });

  it('opens Receive with Waystone through the network choice, and Send of Testnet on Waystone at once', async () => {
    await home(TESTNET);
    await click('Receive');
    await click('Waystone', screen.getByRole('group', { name: 'Network' }));
    expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1zwaystoneaddress');
    await browse('/wallet');
    await click('Send');
    expect(pathname()).toBe('/wallet/send');
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.getByTestId('waystone-send-panel-stub')).toBeInTheDocument();
    // The payment is confirmed with the account's own factor: the panel gets the session that carries it (the passkey
    // of a PRF or password wallet, the password of an e-mail account; passkey-transaction-gate.ts decides).
    expect(mockWaystoneSend).toHaveBeenLastCalledWith(
      expect.objectContaining({
        open: expect.objectContaining({ token: 'wallet-token', ...kindFields }),
      }),
    );
    // Done goes back to the wallet's home.
    await click('Waystone done');
    expect(pathname()).toBe('/wallet');
  });

  it('shows the Mainnet send panel only on Mainnet, as the one destination field without a network choice', async () => {
    const view = await home(MAINNET);
    await browse('/wallet/send');
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    for (const network of ['spark', 'lightning']) {
      await browse(`/wallet/send?network=${network}`);
      expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    }
    view.unmount();
    resetModeState();
    await home(TESTNET);
    await browse('/wallet/send?network=bitcoin');
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    expect(screen.queryByTestId('send-panel')).toBeNull();
    await browse('/wallet/send/address');
    expect(screen.queryByTestId('send-panel')).toBeNull();
  });

  // The swap through DFX is one of Mainnet: Testnet has no entry and asks wallet-api for no pair.
  it('asks for the pairs of a swap in Mainnet only', async () => {
    mockSwapRoutes.mockReset();
    mockSwapAssets.mockReset().mockResolvedValue({ sources: [], targets: [] });
    mockSwapRegistry.mockReset().mockResolvedValue({ networks: [], assets: [] });
    // The networks of this block: NETWORKS_ALL offers no network of Testnet, so Testnet would not open with it.
    mockGetConfig.mockResolvedValue({
      networks: { ...NETWORKS_ALL, BitcoinMutinynet: true, Waystone: true },
      families: { bitcoin: true, evm: true, spark: true },
      features: { dfxSwap: true, assetList: true },
    });
    const view = await home(TESTNET);
    expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument();
    expect(mockSwapRoutes).not.toHaveBeenCalled();
    await browse('/wallet/swap');
    expect(pathname()).toBe('/wallet');
    expect(mockSwapRoutes).not.toHaveBeenCalled();
    view.unmount();
    resetModeState();
    await home(MAINNET);
    expect(mockSwapRoutes).toHaveBeenCalledTimes(1);
  });

  it('shows the loading state on Receive and Send while the mode is read', async () => {
    mockGetWalletSettings.mockReturnValue(new Promise(() => undefined));
    open(ring(), { bitcoinNetwork: 'mainnet' });
    await renderDesk({}, '/wallet/receive');
    expect(screen.getByTestId('passkey-mode-loading')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    await browse('/wallet/send');
    expect(screen.getByTestId('passkey-mode-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('send-panel')).toBeNull();
  });

  it('says that sending is not available where the wallet has no Bitcoin family', async () => {
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: true,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: true,
        Lightning: true,
        Ethereum: true,
        Waystone: true,
      },
      families: { bitcoin: false, evm: true, spark: true },
    });
    await home(MAINNET);
    await browse('/wallet/send');
    expect(screen.getByTestId('passkey-send-unavailable')).toHaveTextContent(
      'Bitcoin Onchain is not available for this wallet right now.',
    );
  });

  it('opens no page from Testnet while a payment of the wallet is being submitted', async () => {
    await home(TESTNET);
    reserveDeskSend(getOpenPasskey() as OpenPasskey, new Promise(() => undefined), { status: 'submitting' } as never);
    await act(async () => undefined);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(pathname()).toBe('/wallet');
  });

  describe('PasskeyDesk with the networks wallet-api offers (`networks` of GET /v1/wallet/config)', () => {
    // Whether wallet-api answers the portfolio (switch portfolioHistory).
    let portfolioHistory = true;

    // A config answer with exactly the named networks on, every family on.
    function offer(...ids: string[]) {
      mockGetConfig.mockResolvedValue({
        networks: Object.fromEntries(
          [
            'Bitcoin',
            'BitcoinMutinynet',
            'BitcoinTestnet4',
            'BitcoinRegtest',
            'Spark',
            'Lightning',
            'Ethereum',
            'BinanceSmartChain',
            'Polygon',
            'Arbitrum',
            'Optimism',
            'Base',
            'Waystone',
          ].map((id) => [id, ids.includes(id)]),
        ),
        features: { lightningAddress: true, portfolioHistory },
        families: { bitcoin: true, evm: true, spark: true },
      });
    }
    // DEV: Mainnet as before, Testnet Waystone alone.
    const DEV = ['Bitcoin', 'Spark', 'Lightning', 'Ethereum', 'Waystone'];

    beforeEach(() => {
      // Were Mutinynet read, it would answer: the cases prove that nothing asks for it.
      mockClient.mutinynetAccount.mockResolvedValue({ address: 'tb1qmutinynetaddress0', balanceSats: 125000 });
      mockWaystoneNetwork.mockReturnValue({
        status: 'ready',
        address: 'bcrt1zwaystoneaddressofthiswallet0000',
        confirmedSats: 10000,
        unconfirmedSats: 0,
        history: [
          {
            txid: 'a'.repeat(64),
            type: 'receive',
            title: 'Starting test coins',
            date: 'Block 7',
            amount: '+10000 sats',
            direction: 'in',
            fiatValue: '',
            network: 'Bitcoin (Waystone)',
            networkKey: 'waystone',
            href: `https://waystone.info/tx/${'a'.repeat(64)}`,
          },
        ],
      });
    });

    // Until wallet-api answers the coins of Waystone in `holdings`: no amount and no row per network in their place. As
    // soon as it does, the list shows its holding; the app changes nothing for it.
    it.each([
      [
        'without the registry (switch assetList off)',
        () => mockGetAssets.mockRejectedValue({ code: 'WalletFeatureDisabled' }),
      ],
      ['whose holdings name no test coin', () => mockGetPortfolio.mockImplementation(portfolioWith())],
      [
        'without holdings',
        () => {
          mockGetPortfolio.mockImplementation(async (currency: string) => ({
            ...(await portfolioWith()(currency)),
            holdings: undefined,
          }));
        },
      ],
    ])('DEV Testnet: the assets are not available with a wallet-api %s', async (_case, prepare) => {
      offer(...DEV);
      prepare();
      await home(TESTNET);
      expect(await screen.findByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
      expect(testnetRows()).toHaveLength(0);
      expect(screen.getByTestId('passkey-testnet')).not.toHaveTextContent('BTC');
      expect(screen.getByTestId('passkey-history-link')).toHaveAttribute('data-network', 'waystone');
    });

    it('DEV Testnet: Test Bitcoin as the one row with its history, and no request to Mutinynet', async () => {
      offer(...DEV);
      mockGetPortfolio.mockImplementation(portfolioWith('Waystone'));
      await home(TESTNET);
      expectTestBitcoin();
      expect(screen.getAllByTestId('passkey-testnet-notice')).toHaveLength(1);
      expect(totalButton()).not.toHaveTextContent('CHF');
      expect(screen.queryByTestId('waystone')).toBeNull();
      expect(screen.queryByText(/Mutinynet/)).toBeNull();
      const links = screen.getAllByTestId('passkey-history-link');
      expect(links.map((link) => link.getAttribute('data-network'))).toEqual(['waystone']);
      expect(mockClient.mutinynetAccount).not.toHaveBeenCalled();
    });

    it('DEV Testnet: Receive and Send open Waystone at once, and a stale link opens no other network', async () => {
      offer(...DEV);
      await home(TESTNET);
      await click('Receive');
      expect(pathname()).toBe('/wallet/receive');
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1zwaystoneaddress');
      expect(screen.queryByRole('button', { name: 'Bank purchase' })).toBeNull();
      await browse('/wallet');
      await click('Send');
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      expect(screen.getByTestId('waystone-send-panel-stub')).toBeInTheDocument();
      expect(mockWaystoneSend).toHaveBeenLastCalledWith(
        expect.objectContaining({ open: expect.objectContaining({ token: 'wallet-token' }) }),
      );
      await click('Waystone done');
      expect(pathname()).toBe('/wallet');
      for (const link of [
        '/wallet/receive?network=mutinynet',
        '/wallet/receive/address',
        '/wallet/send?network=mutinynet',
        '/wallet/send?network=bitcoin',
        '/wallet/send/address',
      ]) {
        mockWaystoneSend.mockClear();
        mockWaystoneDeposit.mockClear();
        await browse(link);
        expect(screen.getByTestId('passkey-link-unavailable')).toBeInTheDocument();
        expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
        expect(screen.queryByTestId('waystone-send-panel-stub')).toBeNull();
        expect(screen.queryByTestId('send-panel')).toBeNull();
        expect(mockWaystoneSend).not.toHaveBeenCalled();
        expect(mockWaystoneDeposit).not.toHaveBeenCalled();
        await browse('/wallet');
      }
      expect(mockClient.mutinynetAccount).not.toHaveBeenCalled();
    });

    it('starts the page again when only its link changes, and never shows another network than the linked one', async () => {
      offer(...DEV);
      await home(MAINNET);
      await browse('/wallet/receive');
      expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning', 'EVM']);
      // A link to a network of the other mode on the same page: not available, nothing else opens.
      await browse('/wallet/receive?network=waystone');
      expect(screen.getByTestId('passkey-link-unavailable')).toHaveTextContent(
        'Waystone is not available for this wallet right now.',
      );
      expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
      // Then a link to an offered network on the same page: that network, at once.
      await browse('/wallet/receive?network=bitcoin');
      expect(screen.queryByTestId('passkey-link-unavailable')).toBeNull();
      expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Bitcoin Onchain');
      // And the same on Send: a link away from Bitcoin Onchain leaves its send panel.
      await browse('/wallet/send');
      expect(screen.getByTestId('send-panel')).toBeInTheDocument();
      await browse('/wallet/send?network=mutinynet');
      expect(screen.getByTestId('passkey-link-unavailable')).toHaveTextContent(
        'Bitcoin Testnet (Mutinynet) is not available for this wallet right now.',
      );
      expect(screen.queryByTestId('send-panel')).toBeNull();
    });

    it('DEV Mainnet: its total, the Bitcoin send panel without a choice, and the choice of Receive with EVM', async () => {
      offer(...DEV);
      await home(MAINNET);
      await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
      expect(screen.queryByTestId('passkey-testnet')).toBeNull();
      await browse('/wallet/send');
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      expect(screen.getByTestId('send-panel')).toBeInTheDocument();
      await browse('/wallet/receive');
      expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning', 'EVM']);
      expect(mockClient.mutinynetAccount).not.toHaveBeenCalled();
    });

    it('DEV: from Mainnet to Testnet in the settings shows its one network, without Mutinynet', async () => {
      offer(...DEV);
      await home(MAINNET);
      await click('Settings');
      const network = within(settingsDialog()).getByRole('group', { name: 'Network' });
      mockSaveWalletMode.mockResolvedValueOnce(TESTNET);
      await click('Testnet', network);
      await waitFor(() => expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument());
      expectTestBitcoin();
      expect(mockClient.mutinynetAccount).not.toHaveBeenCalled();
    });

    it('both test networks offered: the choice of both, as before', async () => {
      offer(...DEV, 'BitcoinMutinynet');
      await home(TESTNET);
      expectTestBitcoin();
      expect(mockClient.mutinynetAccount).toHaveBeenCalled();
      await click('Receive');
      expect(networkButtons()).toEqual(['Bitcoin Testnet (Mutinynet)', 'Waystone']);
    });

    it.each([
      ['an account without Expert mode', OFF],
      ['an account that stored Mainnet', MAINNET],
    ])(
      'shows the one network wallet-api offers at all for %s, and reads nothing of Bitcoin',
      async (_name, settings) => {
        offer('Waystone');
        await home(settings);
        await waitFor(() => expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument());
        expectTestBitcoin();
        expect(totalButton()).not.toHaveTextContent('CHF');
        expect(mockClient.bitcoinSend).not.toHaveBeenCalled();
        expect(mockClient.mutinynetAccount).not.toHaveBeenCalled();
        await click('Receive');
        expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
        expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1zwaystoneaddress');
        // The account's stored mode is not changed by it.
        expect(mockSaveWalletMode).not.toHaveBeenCalled();
      },
    );

    it('keeps Testnet for an account that stored it where both modes offer networks', async () => {
      offer('Bitcoin', 'Waystone');
      await home(TESTNET);
      expectTestBitcoin();
      expect(totalButton()).not.toHaveTextContent('CHF');
    });

    it('says that no network is available where wallet-api offers none, and reads no account', async () => {
      offer();
      await home(TESTNET);
      await waitFor(() => expect(screen.getByTestId('passkey-no-network')).toBeInTheDocument());
      expect(screen.queryByTestId('passkey-asset-row')).toBeNull();
      expect(mockClient.bitcoinSend).not.toHaveBeenCalled();
      expect(mockClient.mutinynetAccount).not.toHaveBeenCalled();
      expect(mockWaystoneNetwork).not.toHaveBeenCalled();
      await click('Receive');
      expect(screen.getByTestId('passkey-no-network')).toHaveTextContent(
        'No network is available for this wallet right now.',
      );
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    });

    it('says the same on Mainnet without Expert mode where no network is offered', async () => {
      offer();
      await home(OFF);
      await waitFor(() => expect(screen.getByTestId('passkey-no-network')).toBeInTheDocument());
      expect(totalButton()).not.toHaveTextContent('CHF');
      expect(mockClient.bitcoinSend).not.toHaveBeenCalled();
    });

    it('Mainnet without Bitcoin Onchain: no account read, total or send panel; Spark and Lightning stay', async () => {
      offer('Spark', 'Lightning');
      mockGetPortfolio.mockImplementation(async (currency: string) => ({
        ...(await portfolioWith()(currency)),
        total: 0,
        holdings: [],
      }));
      await home(MAINNET);
      await act(async () => undefined);
      expect(mockClient.bitcoinSend).not.toHaveBeenCalled();
      expect(totalButton()).not.toHaveTextContent('12.00 CHF');
      await browse('/wallet/send');
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      expect(screen.getByTestId('passkey-send-unavailable')).toHaveTextContent('Bitcoin Onchain is not available');
      expect(screen.queryByTestId('send-panel')).toBeNull();
      await browse('/wallet/send/address');
      expect(screen.getByTestId('passkey-link-unavailable')).toHaveTextContent('Bitcoin Onchain is not available');
      expect(screen.queryByTestId('send-panel')).toBeNull();
    });

    // The switch walletExpertMode only decides whether the account can choose a mode in the settings; which networks
    // show decides wallet-api alone.
    it('with the switch walletExpertMode off: a sole Waystone shows at once for an account that stored Mainnet', async () => {
      FeatureFlags.walletExpertMode = false;
      offer('Waystone');
      await home(MAINNET);
      await waitFor(() => expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument());
      expectTestBitcoin();
      expect(totalButton()).not.toHaveTextContent('CHF');
      expect(mockClient.bitcoinSend).not.toHaveBeenCalled();
      await click('Receive');
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      expect(screen.queryByTestId('receive-panel')).toBeNull();
      expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'bcrt1zwaystoneaddress');
      await browse('/wallet');
      await click('Send');
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      expect(screen.getByTestId('waystone-send-panel-stub')).toBeInTheDocument();
      expect(screen.queryByTestId('send-panel')).toBeNull();
      // No settings of a mode appear by it.
      await browse('/wallet');
      await click('Settings');
      expect(within(settingsDialog()).queryByRole('group', { name: 'Expert mode' })).toBeNull();
    });

    it('with the switch walletExpertMode off: a sole Lightning without Spark opens at once, no picker', async () => {
      FeatureFlags.walletExpertMode = false;
      offer('Lightning');
      mockClient.lightningAddress.mockResolvedValue({ status: 'registered', address: 'satoshi@dfx.swiss' });
      await home(OFF);
      await click('Receive');
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      expect(screen.queryByTestId('receive-panel')).toBeNull();
      await waitFor(() =>
        expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'satoshi@dfx.swiss'),
      );
      expect(mockClient.bitcoinSend).not.toHaveBeenCalled();
    });

    it('with the switch walletExpertMode off and several Mainnet networks without EVM: the receive panel and Bitcoin send panel as before', async () => {
      FeatureFlags.walletExpertMode = false;
      offer('Bitcoin', 'Spark', 'Lightning', 'Waystone');
      await home(OFF);
      await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
      await click('Receive');
      expect(screen.getByTestId('receive-panel')).toBeInTheDocument();
      await browse('/wallet/send');
      expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    });

    // Exactly these EVM networks on, with the EVM family as wallet-api names it (undefined: no entry).
    const evmOffer = async (evm: boolean | undefined, ...ids: string[]) => {
      offer(...ids);
      const config = await mockGetConfig();
      mockGetConfig.mockResolvedValue({ ...config, families: { bitcoin: true, spark: true, evm } });
    };
    const evmAddress = () => ring().evm().address;

    it('with the switch walletExpertMode off and only the EVM address: its address with the warning at once, no Bitcoin', async () => {
      FeatureFlags.walletExpertMode = false;
      offer('Ethereum');
      await home(OFF);
      await click('Receive');
      expect(screen.queryByTestId('receive-panel')).toBeNull();
      expect(screen.queryByTestId('passkey-no-network')).toBeNull();
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Ethereum');
      expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', evmAddress());
      expect(screen.getByTestId('passkey-evm-warning')).toHaveTextContent(
        'Test environment with simulated networks: Ethereum. Only test coins without value arrive at this address.',
      );
      expect(screen.queryByRole('button', { name: 'Bank purchase' })).toBeNull();
      expect(mockClient.bitcoinSend).not.toHaveBeenCalled();
      await browse('/wallet/receive/address');
      expect(screen.getByTestId('passkey-link-unavailable')).toHaveTextContent('Bitcoin Onchain is not available');
      expect(screen.queryByTestId('receive-panel')).toBeNull();
      expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    });

    it.each([
      ['Bitcoin and the EVM address', ['Bitcoin', 'Ethereum'], ['Bitcoin Onchain', 'EVM']],
      ['Spark and the EVM address', ['Spark', 'Ethereum'], ['Spark', 'EVM']],
      ['Lightning and the EVM address', ['Lightning', 'Ethereum'], ['Lightning', 'EVM']],
    ])('with the switch walletExpertMode off: %s are choices of the network page', async (_name, ids, names) => {
      FeatureFlags.walletExpertMode = false;
      offer(...ids);
      await home(OFF);
      await click('Receive');
      expect(screen.queryByTestId('receive-panel')).toBeNull();
      expect(networkButtons()).toEqual(names);
      expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
      await click('EVM');
      expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', evmAddress());
    });

    // Receive without Expert mode names Spark and Lightning only where this wallet has something to show there.
    describe('Spark and Lightning on Receive without Expert mode', () => {
      const ALL = ['Bitcoin', 'Spark', 'Lightning', 'Ethereum'];
      const NO_SPARK = ['Bitcoin', 'Lightning', 'Ethereum'];
      const receive = async (
        ids: string[],
        families: { evm?: boolean; spark: boolean },
        { glass, address, path = '/wallet/receive' }: { glass: boolean; address: boolean; path?: string },
      ) => {
        FeatureFlags.walletExpertMode = false;
        offer(...ids);
        const config = await mockGetConfig();
        mockGetConfig.mockResolvedValue({
          ...config,
          features: { lightningAddress: address },
          families: { bitcoin: true, ...families },
        });
        open(ring(), { bitcoinNetwork: 'mainnet' });
        await renderDesk({}, path, glass);
      };
      const bitcoin = (glass: boolean) => (glass ? 'On-Chain' : 'Bitcoin Onchain');

      it.each([
        { glass: false, address: true, names: ['Spark', 'Lightning', 'EVM'] },
        { glass: false, address: false, names: ['Spark', 'EVM'] },
        { glass: true, address: true, names: ['Spark', 'Lightning', 'EVM'] },
        { glass: true, address: false, names: ['Spark', 'EVM'] },
      ])('EVM on, glass $glass, lightningAddress $address: $names', async ({ glass, address, names }) => {
        await receive(ALL, { evm: true, spark: true }, { glass, address });
        expect(networkButtons()).toEqual([bitcoin(glass), ...names]);
      });

      it.each([
        { evm: false, address: true, names: ['Spark', 'Lightning'] },
        { evm: false, address: false, names: ['Spark'] },
        { evm: undefined, address: true, names: ['Spark', 'Lightning'] },
        { evm: undefined, address: false, names: ['Spark'] },
      ])('EVM $evm in glass, lightningAddress $address: $names', async ({ evm, address, names }) => {
        await receive(ALL, { evm, spark: true }, { glass: true, address });
        expect(networkButtons()).toEqual([bitcoin(true), ...names]);
      });

      it.each([
        { evm: false, address: true },
        { evm: false, address: false },
        { evm: undefined, address: true },
        { evm: undefined, address: false },
      ])(
        'EVM $evm in the classic design, lightningAddress $address: the panel of the families',
        async ({ evm, address }) => {
          await receive(ALL, { evm, spark: true }, { glass: false, address });
          expect(screen.getByTestId('receive-panel')).toBeInTheDocument();
          const props = mockReceivePanel.mock.calls.at(-1)?.[0] as { readLightningAddress?: unknown };
          expect(props.readLightningAddress !== undefined).toBe(address);
        },
      );

      it('keeps Lightning in the classic design for its invoice where the network Spark is off', async () => {
        await receive(NO_SPARK, { evm: true, spark: true }, { glass: false, address: false });
        expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Lightning', 'EVM']);
        await click('Lightning');
        expect(screen.getByTestId('spark-receive')).toHaveAttribute('data-methods', 'bolt11');
      });

      it('leaves that Lightning out in the glass design, which has no invoice', async () => {
        await receive(NO_SPARK, { evm: true, spark: true }, { glass: true, address: false });
        expect(networkButtons()).toEqual(['On-Chain', 'EVM']);
      });

      it.each([true, false])('names neither while the Spark family is off (glass %s)', async (glass) => {
        await receive(ALL, { evm: true, spark: false }, { glass, address: true });
        expect(networkButtons()).toEqual([bitcoin(glass), 'EVM']);
      });

      it.each([true, false])('keeps Lightning for a link that names it (glass %s)', async (glass) => {
        const path = '/wallet/receive?network=lightning';
        await receive(ALL, { evm: true, spark: true }, { glass, address: false, path });
        expect(networkButtons()).toEqual([bitcoin(glass), 'Spark', 'Lightning', 'EVM']);
        expect(screen.getByRole('button', { name: 'Lightning' })).toHaveAttribute('aria-pressed', 'true');
      });
    });

    it.each([true, false])('asks for the EVM network and names all that are on (Expert mode %s)', async (expert) => {
      FeatureFlags.walletExpertMode = expert;
      offer('Bitcoin', 'Ethereum', 'BinanceSmartChain', 'Base');
      await home(expert ? MAINNET : OFF);
      await click('Receive');
      await click('EVM');
      const evm = screen.getByRole('group', { name: 'EVM network' });
      expect(
        within(evm)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['Ethereum', 'BNB Smart Chain', 'Base']);
      expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
      await click('Base');
      expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Base');
      expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', evmAddress());
      expect(screen.getByTestId('passkey-evm-warning')).toHaveTextContent('Ethereum, BNB Smart Chain, Base.');
    });

    it.each([
      ['the EVM family is off', false, ['Bitcoin', 'Lightning', 'Ethereum', 'Base']],
      ['wallet-api does not name the EVM family', undefined, ['Bitcoin', 'Lightning', 'Ethereum', 'Base']],
      ['Ethereum is off, where the address is not registered', true, ['Bitcoin', 'Lightning', 'Base']],
    ])('shows nothing of EVM on Receive where %s', async (_name, evm, ids) => {
      await evmOffer(evm, ...ids);
      await home(MAINNET);
      await click('Receive');
      expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Lightning']);
      expect(screen.queryByText(/EVM|Ethereum|Base/)).toBeNull();
    });

    it('takes the EVM address off an open Receive page once wallet-api switches the family off', async () => {
      await evmOffer(true, 'Bitcoin', 'Lightning', 'Ethereum', 'Base');
      await home(MAINNET);
      await click('Receive');
      await click('EVM');
      await click('Ethereum');
      expect(screen.getByTestId('passkey-evm-warning')).toBeInTheDocument();
      await evmOffer(false, 'Bitcoin', 'Lightning', 'Ethereum', 'Base');
      await act(async () => publishLiveVersion());
      await waitFor(() => expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Lightning']));
      expect(screen.queryByTestId('passkey-evm-warning')).toBeNull();
      expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
    });

    const EVM_IDS = ['Bitcoin', 'Spark', 'Lightning', 'Ethereum'];
    const receiveAddress = () => screen.queryByTestId('passkey-receive-address');
    const openEvm = async () => {
      await click('Receive');
      await click('EVM');
    };
    // No address, no QR code, no warning.
    const expectNoEvmAddress = () => {
      expect(receiveAddress()).toBeNull();
      expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
      expect(screen.queryByTestId('passkey-evm-warning')).toBeNull();
      expect(document.body.innerHTML).not.toContain(EVM_ADDRESS);
    };

    it('takes the EVM address off an open Receive page when the newest config request fails, until a later one answers', async () => {
      offer(...EVM_IDS);
      await home(MAINNET);
      await openEvm();
      expect(receiveAddress()).toHaveAttribute('aria-label', EVM_ADDRESS);
      expect(screen.getByTestId('passkey-evm-warning')).toBeInTheDocument();

      mockGetConfig.mockRejectedValueOnce(new Error('server error'));
      await act(async () => publishLiveVersion());
      await waitFor(() => expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning']));
      expectNoEvmAddress();

      await act(async () => publishLiveVersion());
      await waitFor(() => expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning', 'EVM']));
      await click('EVM');
      expect(receiveAddress()).toHaveAttribute('aria-label', EVM_ADDRESS);
      expect(screen.getByTestId('passkey-evm-warning')).toBeInTheDocument();
    });

    // Answers with status 200 that say nothing about the offer: they count like a failed request.
    const MALFORMED: [string, unknown][] = [
      ['without anything', {}],
      ['that is null', null],
      ['that is a list', []],
      ['that is a text', 'evm'],
      ['that is a number', 200],
      ['whose families are null', { families: null, networks: { Ethereum: true } }],
      ['whose families are a list', { families: ['evm'], networks: { Ethereum: true } }],
      ['whose networks are null', { families: { evm: true }, networks: null }],
      ['whose networks are a list', { families: { evm: true }, networks: ['Ethereum'] }],
      ['whose networks are a text', { families: { evm: true }, networks: 'Ethereum' }],
    ];
    const refresh = async () => {
      const calls = mockGetConfig.mock.calls.length;
      await act(async () => publishLiveVersion());
      await waitFor(() => expect(mockGetConfig.mock.calls.length).toBeGreaterThan(calls));
      await act(async () => undefined);
    };

    it.each(MALFORMED)(
      'takes the EVM address off an open Receive page on a config %s, until a valid one offers it',
      async (_name, malformed) => {
        offer(...EVM_IDS);
        await home(MAINNET);
        await openEvm();
        expect(receiveAddress()).toHaveAttribute('aria-label', EVM_ADDRESS);
        expect(screen.getByTestId('passkey-evm-warning')).toBeInTheDocument();

        mockGetConfig.mockResolvedValueOnce(malformed);
        await refresh();
        expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning']);
        expectNoEvmAddress();

        await refresh();
        expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning', 'EVM']);
        await click('EVM');
        expect(receiveAddress()).toHaveAttribute('aria-label', EVM_ADDRESS);
        expect(screen.getByTestId('passkey-evm-warning')).toBeInTheDocument();
      },
    );

    it.each(MALFORMED)('keeps EVM off when a config %s follows a failed request', async (_name, malformed) => {
      offer(...EVM_IDS);
      await home(MAINNET);
      await openEvm();
      mockGetConfig.mockRejectedValueOnce(new Error('server error'));
      await refresh();
      expectNoEvmAddress();

      mockGetConfig.mockResolvedValueOnce(malformed);
      await refresh();
      expect(networkButtons()).toEqual(['Bitcoin Onchain', 'Spark', 'Lightning']);
      expectNoEvmAddress();

      await refresh();
      expect(networkButtons()).toContain('EVM');
    });

    it.each(MALFORMED)(
      'shows nothing of EVM when the first config after the sign-in is one %s, until a valid one offers it',
      async (_name, malformed) => {
        offer(...EVM_IDS);
        mockGetConfig.mockResolvedValueOnce(malformed);
        await home(MAINNET);
        expectNoEvmAddress();
        await browse('/wallet/receive');
        expect(screen.getByTestId('passkey-config-failed')).toBeInTheDocument();
        expect(screen.queryByText(/EVM|Ethereum/)).toBeNull();
        expectNoEvmAddress();
        expect(mockClient.storedAddresses).not.toHaveBeenCalled();

        await refresh();
        expect(networkButtons()).toContain('EVM');
        await click('EVM');
        expect(receiveAddress()).toHaveAttribute('aria-label', EVM_ADDRESS);
      },
    );

    it('offers no network and no EVM on a config without networks, or whose entries are not true', async () => {
      offer(...EVM_IDS);
      await home(MAINNET);
      await openEvm();
      const families = { bitcoin: true, spark: true, evm: true };
      for (const networks of [undefined, { Ethereum: 'true', Base: 1 }]) {
        mockGetConfig.mockResolvedValueOnce({ families, networks });
        await refresh();
        expectNoEvmAddress();
        expect(screen.queryByRole('button', { name: 'EVM' })).toBeNull();
      }
    });

    // The home page follows the same newest answer as the address itself; an open Receive page only loses EVM.
    describe('without Expert mode, when EVM goes off', () => {
      beforeEach(() => {
        FeatureFlags.walletExpertMode = false;
      });
      const OFFS: [string, () => unknown][] = [
        ['the request fails', () => mockGetConfig.mockRejectedValueOnce(new Error('server error'))],
        ['the answer is malformed', () => mockGetConfig.mockResolvedValueOnce({ families: null, networks: {} })],
      ];

      // Show wallet and its address rows stand only where the asset list does not (the portfolio is off); the rows of the
      // asset list have their own cases ("the EVM address of an asset after a later config answer").
      describe('the rows of Show wallet, without the asset list', () => {
        beforeAll(() => {
          portfolioHistory = false;
        });
        afterAll(() => {
          portfolioHistory = true;
        });

        it.each(OFFS)('name only networks still on, and none once %s', async (_name, fail) => {
          offer('Bitcoin', 'Ethereum', 'Base');
          await home(OFF);
          await click('Show wallet');
          expect(screen.getByTitle(EVM_ADDRESS)).toBeInTheDocument();
          expect(screen.getByTestId('passkey-evm-warning')).toHaveTextContent('simulated networks: Ethereum, Base.');

          offer('Bitcoin', 'Ethereum');
          await refresh();
          expect(screen.getByTitle(EVM_ADDRESS)).toBeInTheDocument();
          expect(screen.getByTestId('passkey-evm-warning')).toHaveTextContent('simulated networks: Ethereum.');

          fail();
          await refresh();
          expectNoEvmAddress();
          expect(screen.queryByRole('button', { name: 'Copy address Ethereum & EVM' })).toBeNull();
          expect(screen.queryByText('Ethereum & EVM')).toBeNull();
        });
      });

      it.each(OFFS)('Receive keeps its page and open Bitcoin address, without EVM, while %s', async (_name, fail) => {
        offer(...EVM_IDS);
        await home(OFF);
        await click('Receive');
        const offered = networkButtons();
        expect(offered).toContain('EVM');
        await click('Bitcoin Onchain');
        const shown = receiveAddress()?.getAttribute('aria-label');
        expect(shown).toContain('bcrt1q');

        fail();
        await refresh();
        expect(screen.queryByTestId('receive-panel')).toBeNull();
        expect(networkButtons()).toEqual(offered.filter((name) => name !== 'EVM'));
        expect(receiveAddress()).toHaveAttribute('aria-label', shown);
        expect(document.body.innerHTML).not.toContain(EVM_ADDRESS);

        await refresh();
        expect(networkButtons()).toEqual(offered);
        expect(receiveAddress()).toHaveAttribute('aria-label', shown);
      });

      it.each(OFFS)('a Mainnet with EVM alone offers no network while %s', async (_name, fail) => {
        offer('Ethereum');
        await home(OFF);
        expect(screen.queryByTestId('passkey-no-network')).toBeNull();
        fail();
        await refresh();
        expect(screen.getByTestId('passkey-no-network')).toBeInTheDocument();
        await refresh();
        expect(screen.queryByTestId('passkey-no-network')).toBeNull();
      });

      it.each(OFFS)('the wallet shows Testnet where only that is left while %s', async (_name, fail) => {
        offer('Ethereum', 'Waystone');
        await home(OFF);
        expect(screen.queryByTestId('passkey-testnet')).toBeNull();
        fail();
        await refresh();
        // Testnet with its one asset list; Waystone is the only network it names.
        expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument();
        expectTestBitcoin();
        const links = screen.getAllByTestId('passkey-history-link');
        expect(links.map((link) => link.getAttribute('data-network'))).toEqual(['waystone']);
        await refresh();
        expect(screen.queryByTestId('passkey-testnet')).toBeNull();
      });
    });

    it('keeps the open Bitcoin address when the newest config request fails', async () => {
      offer(...EVM_IDS);
      await home(MAINNET);
      await click('Receive');
      await click('Bitcoin Onchain');
      const shown = receiveAddress()?.getAttribute('aria-label');
      expect(shown).toContain('bcrt1q');
      mockGetConfig.mockRejectedValueOnce(new Error('server error'));
      await act(async () => publishLiveVersion());
      await waitFor(() => expect(networkButtons()).not.toContain('EVM'));
      expect(receiveAddress()).toHaveAttribute('aria-label', shown);
    });

    // wallet-api shows only payments to an address it has stored (passkey-evm-registration.ts).
    describe('the registration of the EVM address', () => {
      it('registers it when wallet-api switches EVM on after the sign-in, and shows it only then', async () => {
        await evmOffer(false, ...EVM_IDS);
        // The sign-in found EVM off: the package registered Bitcoin alone.
        mockClient.syncAddresses.mockResolvedValue([STORED[0]]);
        await home(MAINNET);
        expect(mockClient.syncAddresses).toHaveBeenCalledTimes(1);
        await click('Receive');
        expect(networkButtons()).not.toContain('EVM');

        const second = deferred<unknown>();
        mockClient.syncAddresses.mockReturnValueOnce(second.promise);
        await evmOffer(true, ...EVM_IDS);
        await act(async () => publishLiveVersion());
        await waitFor(() => expect(networkButtons()).toContain('EVM'));
        await click('EVM');
        expect(mockClient.syncAddresses).toHaveBeenCalledTimes(2);
        expect(mockClient.syncAddresses).toHaveBeenLastCalledWith(getOpenPasskey(), getOpenPasskey()?.keys, {
          bitcoin: false,
          spark: false,
          evm: true,
        });
        expectNoEvmAddress();
        expect(screen.getByText('Loading address …')).toBeInTheDocument();

        await act(async () => second.resolve(STORED));
        expect(receiveAddress()).toHaveAttribute('aria-label', EVM_ADDRESS);
        expect(screen.getByTestId('passkey-evm-warning')).toBeInTheDocument();
      });

      it('says that a failed registration failed, and shows the address once Try again succeeds', async () => {
        offer(...EVM_IDS);
        mockClient.syncAddresses.mockRejectedValue(new Error('no answer'));
        await home(MAINNET);
        await openEvm();
        expect(screen.getByTestId('passkey-deposit-error')).toHaveTextContent(EVM_REGISTRATION_FAILED);
        expectNoEvmAddress();

        mockClient.syncAddresses.mockResolvedValue(STORED);
        await click('Try again');
        expect(receiveAddress()).toHaveAttribute('aria-label', EVM_ADDRESS);
        expect(screen.queryByTestId('passkey-deposit-error')).toBeNull();
      });

      it('never shows an address the registration returned but wallet-api does not list, until it lists it', async () => {
        offer(...EVM_IDS);
        mockClient.storedAddresses.mockResolvedValue([]);
        await home(MAINNET);
        expect(document.body.innerHTML).not.toContain(EVM_ADDRESS);
        await openEvm();
        expect(screen.getByTestId('passkey-deposit-error')).toHaveTextContent(EVM_REGISTRATION_FAILED);
        expectNoEvmAddress();
        await click('Try again');
        expect(screen.getByTestId('passkey-deposit-error')).toBeInTheDocument();
        expectNoEvmAddress();

        mockClient.storedAddresses.mockResolvedValue(STORED);
        await click('Try again');
        expect(receiveAddress()).toHaveAttribute('aria-label', EVM_ADDRESS);
        expect(screen.getByTestId('passkey-evm-warning')).toBeInTheDocument();
      });

      it('never shows an address wallet-api did not return, neither on Receive nor on the home page', async () => {
        offer(...EVM_IDS);
        mockClient.syncAddresses.mockResolvedValue([
          { chain: 'ethereum', address: '0x00000000000000000000000000000000000000ff' },
        ]);
        await home(MAINNET);
        expect(document.body.innerHTML).not.toContain(EVM_ADDRESS);
        await openEvm();
        expect(screen.getByTestId('passkey-deposit-error')).toHaveTextContent(EVM_REGISTRATION_FAILED);
        await click('Try again');
        expect(screen.getByTestId('passkey-deposit-error')).toBeInTheDocument();
        expectNoEvmAddress();
        expect(document.body.innerHTML).not.toContain('0x00000000000000000000000000000000000000ff');
      });

      // wallet-api may change its offer between the desk's config read and the registration: what shows with the
      // confirmed address is the offer read after the registration, never the earlier one.
      describe('with an offer that changed meanwhile', () => {
        const OTHERS = ['Bitcoin Onchain', 'Spark', 'Lightning'];
        // Every state the page goes through, so that an address shown for one render counts as well.
        const watchForAddress = () => {
          const seen: string[] = [];
          const note = () => {
            if (document.body.innerHTML.includes(EVM_ADDRESS)) {
              seen.push(screen.queryByTestId('passkey-evm-warning')?.textContent ?? 'without a warning');
            }
          };
          const observer = new MutationObserver(note);
          observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
          return () => {
            note();
            observer.disconnect();
            return seen;
          };
        };
        // The open Receive page of an address whose registration failed, on `network` where there is a choice.
        const failedOn = async (network: string | undefined, ...ids: string[]) => {
          await evmOffer(true, ...ids);
          mockClient.syncAddresses.mockRejectedValue(new Error('no answer'));
          await home(MAINNET);
          await openEvm();
          if (network) await click(network);
          expect(screen.getByTestId('passkey-deposit-error')).toHaveTextContent(EVM_REGISTRATION_FAILED);
          mockClient.syncAddresses.mockResolvedValue(STORED);
        };
        // The open Receive page while EVM, switched on after the sign-in, registers; `finish` ends the registration.
        const enabledLater = async (...ids: string[]) => {
          await evmOffer(false, ...ids);
          mockClient.syncAddresses.mockResolvedValue([STORED[0]]);
          await home(MAINNET);
          await click('Receive');
          const registered = deferred<unknown>();
          mockClient.syncAddresses.mockReturnValueOnce(registered.promise);
          await evmOffer(true, ...ids);
          await act(async () => publishLiveVersion());
          await waitFor(() => expect(networkButtons()).toContain('EVM'));
          await click('EVM');
          return () => act(async () => registered.resolve(STORED));
        };

        it('drops the chosen network that is switched off before Try again, and keeps the others', async () => {
          await failedOn('Base', ...EVM_IDS, 'Polygon', 'Base');
          await evmOffer(true, ...EVM_IDS, 'Polygon');
          const seen = watchForAddress();
          await click('Try again');
          // The choice of the networks that are left, not the view of Base.
          const choice = screen.getByRole('group', { name: 'EVM network' });
          expect(within(choice).queryByRole('button', { name: 'Base' })).toBeNull();
          expect(screen.queryByTestId('passkey-deposit-network')).toBeNull();
          expectNoEvmAddress();
          expect(seen()).toEqual([]);

          await click('Ethereum');
          expect(receiveAddress()).toHaveAttribute('aria-label', EVM_ADDRESS);
          expect(screen.getByTestId('passkey-evm-warning')).toHaveTextContent('Ethereum, Polygon.');
        });

        it('takes EVM off the page when the family is switched off before Try again', async () => {
          await failedOn(undefined, ...EVM_IDS);
          await evmOffer(false, ...EVM_IDS);
          const seen = watchForAddress();
          await click('Try again');
          expect(networkButtons()).toEqual(OTHERS);
          expectNoEvmAddress();
          expect(seen()).toEqual([]);
        });

        it('takes EVM off the page when the config fails during Try again, until a later one offers it', async () => {
          await failedOn(undefined, ...EVM_IDS);
          mockGetConfig.mockRejectedValueOnce(new Error('server error'));
          const seen = watchForAddress();
          await click('Try again');
          expect(networkButtons()).toEqual(OTHERS);
          expectNoEvmAddress();
          expect(seen()).toEqual([]);

          await refresh();
          await click('EVM');
          expect(receiveAddress()).toHaveAttribute('aria-label', EVM_ADDRESS);
        });

        it.each(MALFORMED)('takes EVM off the page on a config %s during Try again', async (_name, malformed) => {
          await failedOn(undefined, ...EVM_IDS);
          mockGetConfig.mockResolvedValueOnce(malformed);
          const seen = watchForAddress();
          await click('Try again');
          expect(networkButtons()).toEqual(OTHERS);
          expectNoEvmAddress();
          expect(seen()).toEqual([]);
        });

        it('drops the chosen network switched off while the address registers after EVM came on', async () => {
          const finish = await enabledLater(...EVM_IDS, 'Base');
          await click('Base');
          expect(screen.getByText('Loading address …')).toBeInTheDocument();
          await evmOffer(true, ...EVM_IDS, 'Polygon');
          const seen = watchForAddress();
          await finish();
          const choice = screen.getByRole('group', { name: 'EVM network' });
          expect(within(choice).queryByRole('button', { name: 'Base' })).toBeNull();
          expectNoEvmAddress();
          expect(seen()).toEqual([]);
          await click('Polygon');
          expect(screen.getByTestId('passkey-evm-warning')).toHaveTextContent('Ethereum, Polygon.');
        });

        it.each<[string, () => unknown]>([
          ['the family is switched off', () => evmOffer(false, ...EVM_IDS)],
          ['the config fails', () => mockGetConfig.mockRejectedValueOnce(new Error('server error'))],
          ['the config is malformed', () => mockGetConfig.mockResolvedValueOnce({ families: null, networks: {} })],
        ])('takes EVM off the page when %s while the address registers after EVM came on', async (_name, change) => {
          const finish = await enabledLater(...EVM_IDS);
          await change();
          const seen = watchForAddress();
          await finish();
          expect(networkButtons()).toEqual(OTHERS);
          expectNoEvmAddress();
          expect(seen()).toEqual([]);
        });

        it('keeps the newest offer when an earlier config request answers after it', async () => {
          await failedOn('Base', ...EVM_IDS, 'Base');
          const earlier = await mockGetConfig();
          const slow = deferred<unknown>();
          const calls = mockGetConfig.mock.calls.length;
          mockGetConfig.mockReturnValueOnce(slow.promise);
          await act(async () => publishLiveVersion());
          await waitFor(() => expect(mockGetConfig.mock.calls.length).toBeGreaterThan(calls));
          await evmOffer(false, ...EVM_IDS, 'Base');
          const seen = watchForAddress();
          await click('Try again');
          expectNoEvmAddress();
          await act(async () => slow.resolve(earlier));
          expect(networkButtons()).toEqual(OTHERS);
          expectNoEvmAddress();
          expect(seen()).toEqual([]);
        });

        it('takes no offer for a wallet that is closed before the answer', async () => {
          await failedOn(undefined, ...EVM_IDS);
          const answer = await mockGetConfig();
          const slow = deferred<unknown>();
          const calls = mockGetConfig.mock.calls.length;
          mockGetConfig.mockReturnValueOnce(slow.promise);
          const seen = watchForAddress();
          await click('Try again');
          expect(mockGetConfig.mock.calls.length).toBe(calls + 1);
          await act(async () => setOpenPasskey(undefined));
          await act(async () => slow.resolve(answer));
          expectNoEvmAddress();
          expect(seen()).toEqual([]);
        });

        it('leaves a repeat after a failure to Try again when the desk mounts anew', async () => {
          offer(...EVM_IDS);
          mockClient.syncAddresses.mockRejectedValue(new Error('no answer'));
          const session = open(ring(), { bitcoinNetwork: 'mainnet' });
          const evmTries = () =>
            mockClient.syncAddresses.mock.calls.filter(([, , families]: unknown[]) => families !== undefined).length;
          const first = await renderDesk({}, '/wallet/receive');
          await waitFor(() => expect(evmTries()).toBe(1));
          first.unmount();
          await renderDesk({}, '/wallet/receive');
          await click('EVM');
          expect(getOpenPasskey()?.keys).toBe(session.keys);
          expect(screen.getByTestId('passkey-deposit-error')).toHaveTextContent(EVM_REGISTRATION_FAILED);
          expect(evmTries()).toBe(1);
        });
      });
    });

    // The four combinations of the networks Spark and Lightning: the one Spark session serves either; a Lightning
    // invoice needs Lightning and a Spark address needs Spark; neither offers nothing of it.
    describe('Spark and Lightning, each by its own network', () => {
      type PanelProps = {
        families: string[];
        spark: React.ReactElement;
        readLightningAddress?: unknown;
        sparkLabel?: string;
      };
      const panel = () => mockReceivePanel.mock.calls.at(-1)?.[0] as PanelProps;
      type SendProps = { lightning?: (destination: unknown, back: () => void) => React.ReactElement };
      const send = () => mockSendPanel.mock.calls.at(-1)?.[0] as SendProps;
      const invoice = { kind: 'bolt11', family: 'spark', normalized: 'lnbc1invoice' };
      const sparkAddress = { kind: 'sparkAddress', family: 'spark', normalized: 'spark1address' };

      it.each([
        ['both', ['Spark', 'Lightning'], 'bolt11,sparkAddress'],
        ['Lightning only', ['Lightning'], 'bolt11'],
        ['Spark only', ['Spark'], 'sparkAddress'],
      ])('%s: the Spark family receives with exactly its methods', async (_name, ids, methods) => {
        FeatureFlags.walletExpertMode = false;
        offer('Bitcoin', ...ids);
        await home(OFF);
        await click('Receive');
        expect(panel().families).toEqual(['bitcoin', 'spark']);
        render(panel().spark);
        expect(screen.getAllByTestId('spark-receive').at(-1)).toHaveAttribute('data-methods', methods);
        // The Lightning address only with the network Lightning; the choice is named by the offered network.
        expect(panel().readLightningAddress === undefined).toBe(!ids.includes('Lightning'));
        expect(panel().sparkLabel).toBe(ids.includes('Lightning') ? 'Lightning' : 'Spark');
      });

      it('neither: no Spark family, no Spark session, no Lightning payments', async () => {
        FeatureFlags.walletExpertMode = false;
        offer('Bitcoin', 'Ethereum');
        await home(OFF);
        await click('Receive');
        expect(networkButtons()).toEqual(['Bitcoin Onchain', 'EVM']);
        expect(screen.queryByTestId('spark-receive')).toBeNull();
        await browse('/wallet/send');
        expect(send().lightning).toBeUndefined();
      });

      it.each([
        ['Lightning only', ['Lightning'], invoice, sparkAddress, 'Spark'],
        ['Spark only', ['Spark'], sparkAddress, invoice, 'Lightning'],
      ])(
        '%s: a scanned destination pays only on its own network, the other says it is not available',
        async (_name, ids, payable, refused, refusedNetwork) => {
          offer('Bitcoin', ...ids);
          await home(MAINNET);
          await browse('/wallet/send');
          const back = jest.fn();
          const paid = render(send().lightning?.(payable, back) as React.ReactElement);
          expect(mockSparkSend).toHaveBeenLastCalledWith(expect.objectContaining({ destination: payable }));
          paid.unmount();
          mockSparkSend.mockClear();
          const view = render(send().lightning?.(refused, back) as React.ReactElement);
          const refusedView = within(view.container).getByTestId('passkey-spark-destination-unavailable');
          expect(refusedView).toHaveTextContent(`${refusedNetwork} is not available for this wallet right now.`);
          expect(mockSparkSend).not.toHaveBeenCalled();
          fireEvent.click(within(refusedView).getByRole('button', { name: 'Back' }));
          expect(back).toHaveBeenCalledTimes(1);
        },
      );

      it('both: the unfinished payments open without a destination', async () => {
        offer('Bitcoin', 'Spark', 'Lightning');
        await home(MAINNET);
        await browse('/wallet/send');
        render(send().lightning?.(undefined, jest.fn()) as React.ReactElement);
        expect(mockSparkSend).toHaveBeenLastCalledWith(expect.objectContaining({ destination: undefined }));
      });

      it('Expert mode, Lightning only: the Lightning page offers the invoice beside the Lightning address', async () => {
        offer('Lightning');
        mockClient.lightningAddress.mockResolvedValue({ status: 'registered', address: 'satoshi@dfx.swiss' });
        await home(MAINNET);
        await click('Receive');
        expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
        expect(screen.getByTestId('passkey-network-lightning-invoice')).toBeInTheDocument();
        expect(screen.getByTestId('spark-receive')).toHaveAttribute('data-methods', 'bolt11');
        await waitFor(() =>
          expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'satoshi@dfx.swiss'),
        );
      });

      it('Expert mode, Spark only: the Spark page receives by Spark address alone, no Lightning page', async () => {
        offer('Spark');
        await home(MAINNET);
        await click('Receive');
        expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
        expect(screen.getByTestId('spark-receive')).toHaveAttribute('data-methods', 'sparkAddress');
        expect(screen.queryByTestId('passkey-network-lightning-invoice')).toBeNull();
        await browse('/wallet/receive?network=lightning');
        expect(screen.getByTestId('passkey-link-unavailable')).toHaveTextContent('Lightning is not available');
        expect(screen.queryByTestId('spark-receive')).toBeNull();
      });

      it('Expert mode, both: the choice of Spark and Lightning; the Spark page has both methods, the Lightning page no invoice', async () => {
        offer('Spark', 'Lightning');
        mockClient.lightningAddress.mockResolvedValue({ status: 'registered', address: 'satoshi@dfx.swiss' });
        await home(MAINNET);
        await browse('/wallet/receive?network=spark');
        expect(screen.getByTestId('spark-receive')).toHaveAttribute('data-methods', 'bolt11,sparkAddress');
        await browse('/wallet/receive?network=lightning');
        expect(screen.queryByTestId('passkey-network-lightning-invoice')).toBeNull();
        expect(screen.queryByTestId('spark-receive')).toBeNull();
      });
    });

    it.each([
      [
        'before the config answered',
        () => mockGetConfig.mockReturnValue(new Promise(() => undefined)),
        'passkey-mode-loading',
      ],
      [
        'when the config read failed',
        () => mockGetConfig.mockRejectedValue(new Error('server error')),
        'passkey-config-failed',
      ],
    ])('opens no bank page %s: the chain it pays to is not known as offered', async (_name, arrange, shown) => {
      offer(...DEV);
      arrange();
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet/buy');
      await act(async () => undefined);
      expect(screen.getByTestId(shown)).toBeInTheDocument();
      expect(mockTradeCalls).not.toHaveBeenCalled();
      expect(mockConnect).not.toHaveBeenCalled();
    });

    // Before the mode or the config is known a framed page shows its form with placeholders, as during its sign-in; a
    // page the slot does not frame keeps the loading view.
    it.each(['mode', 'config'])('shows the form of a trade page while the %s is read', async (missing) => {
      const tradeFrame = jest.fn<ReturnType<WalletTradeFrameSlot>, Parameters<WalletTradeFrameSlot>>((kind, frame) =>
        kind === 'buy' ? <div data-testid="trade-frame">{frame.waiting}</div> : undefined,
      );
      offer(...DEV);
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      if (missing === 'mode') mockGetWalletSettings.mockReturnValue(new Promise(() => undefined));
      else mockGetConfig.mockReturnValue(new Promise(() => undefined));
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({ tradeFrame }, '/wallet/buy', true);
      await act(async () => undefined);
      expect(tradeFrame).toHaveBeenLastCalledWith('buy', {
        content: expect.anything(),
        waiting: expect.stringMatching(/\S/),
        testId: 'passkey-trade-pending-fit',
      });
      expect(screen.getByTestId('trade-frame')).toHaveTextContent(/\S/);
      expect(screen.queryByTestId('passkey-mode-loading')).not.toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();

      await browse('/wallet/sell');
      expect(screen.queryByTestId('trade-frame')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-mode-loading')).toBeInTheDocument();
    });

    // Without the glass design the loading view stands alone, as before.
    it.each(['mode', 'config'])(
      'frames no trade page while the %s is read without the glass design',
      async (missing) => {
        const tradeFrame = jest.fn(() => <div data-testid="trade-frame" />);
        offer(...DEV);
        mockGetWalletSettings.mockResolvedValue(MAINNET);
        if (missing === 'mode') mockGetWalletSettings.mockReturnValue(new Promise(() => undefined));
        else mockGetConfig.mockReturnValue(new Promise(() => undefined));
        open(ring(), { bitcoinNetwork: 'mainnet' });
        await renderDesk({ tradeFrame }, '/wallet/buy');
        await act(async () => undefined);
        expect(screen.getByTestId('passkey-mode-loading')).toBeInTheDocument();
        expect(tradeFrame).not.toHaveBeenCalled();
      },
    );

    // The fitted bank purchase (walletBuyFlow) never scrolls: a failed config read stands in its frame like its sign-in
    // states (tradeFrame, WalletTradeFrameSlot), the sentence on top and Try again as the main button.
    it('frames a failed config read of the bank purchase like its sign-in states, Try again as its action', async () => {
      const tradeFrame = jest.fn<ReturnType<WalletTradeFrameSlot>, Parameters<WalletTradeFrameSlot>>((kind, frame) =>
        kind === 'buy' ? (
          <div data-testid="trade-frame" data-frame-id={frame.testId}>
            {frame.content}
            {frame.action ? (
              <button type="button" disabled={frame.action.disabled} onClick={frame.action.onClick}>
                {frame.action.label}
              </button>
            ) : null}
          </div>
        ) : undefined,
      );
      mockGetConfig.mockRejectedValueOnce(new Error('server error'));
      offer(...DEV);
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({ tradeFrame }, '/wallet/buy');
      await act(async () => undefined);
      expect(tradeFrame).toHaveBeenLastCalledWith('buy', {
        content: expect.anything(),
        action: { label: 'Try again', disabled: false, onClick: expect.any(Function) },
        testId: 'passkey-config-failed',
      });
      const framed = screen.getByTestId('trade-frame');
      expect(framed).toHaveAttribute('data-frame-id', 'passkey-config-failed');
      expect(framed).toHaveTextContent('This wallet could not be loaded. Please try again.');
      // Not the unframed view with its own small button.
      expect(screen.queryByTestId('passkey-config-failed')).toBeNull();
      expect(mockTradeCalls).not.toHaveBeenCalled();
      const reads = mockGetConfig.mock.calls.length;
      await act(async () => {
        fireEvent.click(within(framed).getByRole('button', { name: 'Try again' }));
      });
      await waitFor(() => expect(mockGetConfig.mock.calls.length).toBeGreaterThan(reads));
      await waitFor(() => expect(screen.queryByText('This wallet could not be loaded. Please try again.')).toBeNull());
    });

    // The frame is the message of the failed config read: no toast of the desk stands over it (the first load's, or that
    // of a Try again that fails again), where it would cover the main button on a small window. A page without the frame
    // keeps the toast.
    it('shows no toast over the framed failed config read, and keeps it on a page without the frame', async () => {
      const toast = () => screen.queryAllByRole('status').find((element) => element.classList.contains('fixed'));
      const tradeFrame = jest.fn<ReturnType<WalletTradeFrameSlot>, Parameters<WalletTradeFrameSlot>>((kind, frame) =>
        kind === 'buy' ? (
          <div data-testid="trade-frame" data-frame-id={frame.testId}>
            {frame.content}
            {frame.action ? (
              <button type="button" disabled={frame.action.disabled} onClick={frame.action.onClick}>
                {frame.action.label}
              </button>
            ) : null}
          </div>
        ) : undefined,
      );
      mockGetConfig.mockRejectedValueOnce(new Error('server error'));
      offer(...DEV);
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      const { unmount } = await renderDesk({ tradeFrame }, '/wallet/buy');
      await act(async () => undefined);
      const framed = screen.getByTestId('trade-frame');
      expect(framed).toHaveAttribute('data-frame-id', 'passkey-config-failed');
      expect(toast()).toBeUndefined();
      // Try again fails again: still the frame, still no toast over it.
      mockGetConfig.mockRejectedValueOnce(new Error('server error'));
      await act(async () => {
        fireEvent.click(within(framed).getByRole('button', { name: 'Try again' }));
      });
      await act(async () => undefined);
      expect(screen.getByTestId('trade-frame')).toHaveAttribute('data-frame-id', 'passkey-config-failed');
      expect(toast()).toBeUndefined();
      unmount();

      // Counter-check: the same failure on a page without the frame (Receive) shows the toast.
      mockGetConfig.mockRejectedValueOnce(new Error('server error'));
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({ tradeFrame }, '/wallet/receive');
      await act(async () => undefined);
      expect(screen.getByTestId('passkey-config-failed')).toBeInTheDocument();
      expect(toast()).toBeDefined();
    });

    it('a refused account read (AccountRateLimited): Receive says the receive address is not known yet, no address; new data shows it', async () => {
      FeatureFlags.walletExpertMode = false;
      offer('Bitcoin');
      mockGetAccount.mockRejectedValueOnce(
        Object.assign(new Error('AccountRateLimited'), { statusCode: 429, code: 'AccountRateLimited' }),
      );
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet/receive');
      await act(async () => undefined);
      await waitFor(() =>
        expect(
          screen.getByText('The receive address is not known yet. Please try again in a few seconds.'),
        ).toBeVisible(),
      );
      expect(screen.queryByTestId('passkey-deposit-loading')).toBeNull();
      expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
      // Reload data with wallet-api answering again: the address it names shows.
      await browse('/wallet');
      await click('Settings');
      await click('Reload data');
      await waitFor(() => expect(mockGetAccount.mock.calls.length).toBeGreaterThanOrEqual(2));
      await browse('/wallet/receive');
      await waitFor(() => expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label'));
      expect(screen.queryByText('The receive address is not known yet. Please try again in a few seconds.')).toBeNull();
    });

    it('a failed config read on the Testnet home of an account that stored Testnet: Try again, no endless loading', async () => {
      mockGetConfig.mockRejectedValueOnce(new Error('server error'));
      offer(...DEV);
      mockGetWalletSettings.mockResolvedValue(TESTNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet');
      await act(async () => undefined);
      expect(screen.getByTestId('passkey-config-failed')).toHaveTextContent(
        'This wallet could not be loaded. Please try again.',
      );
      expect(screen.queryByTestId('passkey-mode-loading')).toBeNull();
      await act(async () => {
        fireEvent.click(within(screen.getByTestId('passkey-config-failed')).getByRole('button', { name: 'Try again' }));
      });
      await waitFor(() => expect(screen.queryByTestId('passkey-config-failed')).toBeNull());
      expectTestBitcoin();
    });

    it('a failed config read: Receive and Send say the wallet could not be loaded, and Try again reads it again', async () => {
      mockGetConfig.mockRejectedValueOnce(new Error('server error'));
      offer(...DEV);
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet/receive');
      await act(async () => undefined);
      const failed = screen.getByTestId('passkey-config-failed');
      expect(failed).toHaveTextContent('This wallet could not be loaded. Please try again.');
      expect(screen.queryByTestId('passkey-mode-loading')).toBeNull();
      expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
      await browse('/wallet/send');
      expect(screen.getByTestId('passkey-config-failed')).toBeInTheDocument();
      expect(screen.queryByTestId('send-panel')).toBeNull();
      await act(async () => {
        fireEvent.click(within(screen.getByTestId('passkey-config-failed')).getByRole('button', { name: 'Try again' }));
      });
      await waitFor(() => expect(screen.queryByTestId('passkey-config-failed')).toBeNull());
      expect(screen.getByTestId('passkey-send-networks')).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
    });

    // Sending on the EVM networks follows wallet-api's config alone: the family `evm` and its networks.
    describe('sending on the EVM networks', () => {
      const ENTRY = 'Send on Ethereum & EVM';
      const ROW = `${ENTRY} Coins and tokens of these networks`;
      const evmConfig = (evm: boolean | undefined, ...ids: string[]) =>
        mockGetConfig.mockResolvedValue({
          networks: Object.fromEntries(['Bitcoin', ...ids].map((id) => [id, true])),
          features: {},
          families: { bitcoin: true, spark: false, ...(evm === undefined ? {} : { evm }) },
        });
      async function openOn(path: string, glass: boolean, settings: unknown = MAINNET) {
        mockGetWalletSettings.mockResolvedValue(settings);
        open(ring(), { bitcoinNetwork: 'mainnet', accountId: 'account-1' });
        return renderDesk({}, path, glass);
      }

      it('opens from the selection of Send in the glass design, and returns there', async () => {
        evmConfig(true, 'Ethereum', 'Base');
        await openOn('/wallet/send/choice', true);
        await click(ROW, page('Send'));
        expect(pathname()).toBe('/wallet/send/evm');
        expect(screen.getByTestId('evm-page')).toHaveTextContent('Ethereum,Base');
        expect(screen.getByTestId('evm-page').closest('main')).toHaveClass('passkey-page-top');
        await click('Back');
        expect(pathname()).toBe('/wallet/send/choice');
      });

      it('opens from the Send page in the classic design, and returns there', async () => {
        evmConfig(true, 'Ethereum');
        await openOn('/wallet/send', false);
        await click(ENTRY);
        expect(pathname()).toBe('/wallet/send/evm');
        expect(document.title).toContain(ENTRY);
        await click('Back');
        expect(pathname()).toBe('/wallet/send');
        expect(screen.getByRole('button', { name: ENTRY })).toBeInTheDocument();
      });

      it.each([
        ['the family is off', false, ['Ethereum']],
        ['the family is absent', undefined, ['Ethereum']],
        ['no EVM network is on', true, []],
      ] as const)('offers nothing while %s, and the page says so', async (_state, evm, networks) => {
        evmConfig(evm, ...networks);
        const { unmount } = await openOn('/wallet/send/choice', true);
        expect(screen.queryByRole('button', { name: ROW })).toBeNull();
        unmount();
        await openOn('/wallet/send', false);
        expect(screen.queryByRole('button', { name: ENTRY })).toBeNull();
        await browse('/wallet/send/evm');
        expect(screen.getByTestId('passkey-evm-unavailable')).toHaveTextContent(
          'Sending is not available for this wallet yet.',
        );
        expect(mockEvmPage).not.toHaveBeenCalled();
      });

      it('offers nothing after a failed config read: the page reads it again', async () => {
        mockGetConfig.mockRejectedValue(new Error('server error'));
        await openOn('/wallet/send/evm', false);
        expect(screen.getByTestId('passkey-config-failed')).toBeInTheDocument();
        expect(mockEvmPage).not.toHaveBeenCalled();
      });

      it('offers nothing any more when a later config read fails, until one answers again', async () => {
        evmConfig(true, 'Ethereum');
        await openOn('/wallet/send/evm', false);
        expect(screen.getByTestId('evm-page')).toBeInTheDocument();
        const { onChanged } = mockEvmPage.mock.calls.at(-1)?.[0] as { onChanged: () => void };
        mockGetConfig.mockRejectedValue(new Error('server error'));
        // The wallet is read again after a payment; the answer before still says that the family is on.
        await act(async () => onChanged());
        await waitFor(() => expect(screen.getByTestId('passkey-config-failed')).toBeInTheDocument());
        expect(screen.queryByTestId('evm-page')).toBeNull();
        await browse('/wallet/send');
        expect(screen.queryByRole('button', { name: ENTRY })).toBeNull();
        await browse('/wallet/send/evm');
        evmConfig(true, 'Ethereum');
        await act(async () => {
          fireEvent.click(
            within(screen.getByTestId('passkey-config-failed')).getByRole('button', { name: 'Try again' }),
          );
        });
        await waitFor(() => expect(screen.getByTestId('evm-page')).toBeInTheDocument());
      });

      // A successful answer that names no families is a failed read, not the answer before it.
      it.each([
        ['an empty object', {}],
        ['null', null],
        ['families that are no object', { families: null }],
      ])('offers nothing after a config answer of %s, on or failed before, until one answers', async (_name, body) => {
        evmConfig(true, 'Ethereum');
        await openOn('/wallet/send/evm', false);
        const { onChanged } = mockEvmPage.mock.calls.at(-1)?.[0] as { onChanged: () => void };
        const tryAgain = () =>
          act(async () => {
            fireEvent.click(
              within(screen.getByTestId('passkey-config-failed')).getByRole('button', { name: 'Try again' }),
            );
          });
        const expectNothing = async () => {
          await waitFor(() => expect(screen.getByTestId('passkey-config-failed')).toBeInTheDocument());
          expect(screen.queryByTestId('evm-page')).toBeNull();
        };
        mockGetConfig.mockResolvedValue(body);
        await act(async () => onChanged());
        await expectNothing();
        mockGetConfig.mockRejectedValue(new Error('server error'));
        await tryAgain();
        await expectNothing();
        mockGetConfig.mockResolvedValue(body);
        await tryAgain();
        await expectNothing();
        await browse('/wallet/send');
        expect(screen.queryByRole('button', { name: ENTRY })).toBeNull();
        await browse('/wallet/send/evm');
        evmConfig(true, 'Ethereum');
        await tryAgain();
        await waitFor(() => expect(screen.getByTestId('evm-page')).toBeInTheDocument());
      });

      // One registration for Receive and Send: the page gets its state, and the networks of the newest offer.
      it('gives the page the networks of the newest offer and the confirmed registration', async () => {
        evmConfig(true, 'Ethereum', 'Base');
        await openOn('/wallet/send/evm', false);
        await waitFor(() => expect(mockEvmPage.mock.calls.at(-1)?.[0].registration).toBe('confirmed'));
        expect(mockClient.storedAddresses).toHaveBeenCalled();
        const { onChanged } = mockEvmPage.mock.calls.at(-1)?.[0] as { onChanged: () => void };
        evmConfig(true, 'Ethereum');
        await act(async () => onChanged());
        await waitFor(() => expect(screen.getByTestId('evm-page')).toHaveTextContent(/^Ethereum$/));
      });

      it('gives the page a failed registration, whose Try again registers the address anew', async () => {
        evmConfig(true, 'Ethereum');
        mockClient.storedAddresses.mockResolvedValue([]);
        await openOn('/wallet/send/evm', false);
        const props = () => mockEvmPage.mock.calls.at(-1)?.[0] as { registration: string; onRegister: () => void };
        await waitFor(() => expect(props().registration).toBe('failed'));
        mockClient.storedAddresses.mockResolvedValue(STORED);
        await act(async () => props().onRegister());
        await waitFor(() => expect(props().registration).toBe('confirmed'));
      });

      it('waits while another payment of the wallet is being submitted', async () => {
        evmConfig(true, 'Ethereum');
        const { unmount } = await openOn('/wallet/send/choice', true);
        const session = getOpenPasskey() as OpenPasskey;
        const operation = new Promise<never>(() => undefined);
        await act(async () => void reserveDeskSend(session, operation, { status: 'submitting' } as never));
        expect(screen.getByRole('button', { name: ROW })).toBeDisabled();
        await act(async () => settleDeskSend(session, operation, undefined));
        unmount();
        await openOn('/wallet/send', false);
        // The payment starts in the moment of the press, before the page shows it.
        const next = getOpenPasskey() as OpenPasskey;
        await act(async () => {
          reserveDeskSend(next, operation, { status: 'submitting' } as never);
          fireEvent.click(screen.getByRole('button', { name: ENTRY }));
        });
        expect(pathname()).toBe('/wallet/send');
        await act(async () => settleDeskSend(next, operation, undefined));
      });

      it('is not on Testnet', async () => {
        evmConfig(true, 'Ethereum', 'Waystone');
        await openOn('/wallet/send/evm', false, TESTNET);
        expect(screen.getByTestId('passkey-evm-unavailable')).toBeInTheDocument();
      });

      it('gives the page wallet-api’s registry, reads the wallet again after a payment and ends on the home', async () => {
        const registry = { networks: [], assets: [], updatedAt: '' };
        const getAssets = jest.fn().mockResolvedValue(registry);
        evmConfig(true, 'Ethereum');
        const api = mockUseWalletApi.getMockImplementation() as ((token?: string) => object) | undefined;
        mockUseWalletApi.mockImplementation((token?: string) => ({ ...api?.(token), getAssets }));
        await openOn('/wallet/send/evm', false);
        const props = mockEvmPage.mock.calls.at(-1)?.[0] as {
          loadRegistry: () => Promise<unknown>;
          onChanged: () => void;
          onDone: () => void;
        };
        await expect(props.loadRegistry()).resolves.toBe(registry);
        await act(async () => props.onChanged());
        await act(async () => props.onDone());
        expect(pathname()).toBe('/wallet');
        if (api) mockUseWalletApi.mockImplementation(api);
      });

      describe('the sale', () => {
        const eth = { id: 'Ethereum/ETH', asset: 'ETH', network: 'Ethereum', family: 'evm', symbol: 'ETH' };
        const coin = { name: 'Ether', decimals: 18, type: 'native', contractAddress: null, send: true, receive: true };
        const registry = {
          networks: [{ id: 'Ethereum', name: 'Ethereum' }],
          assets: [{ ...eth, ...coin }],
          updatedAt: '',
        };
        const getAssets = jest.fn();
        const evmSide = () => mockTradeCalls.mock.calls.at(-1)?.[1].evm;
        let api: ((token?: string) => object) | undefined;
        beforeEach(() => {
          api = mockUseWalletApi.getMockImplementation() as typeof api;
          getAssets.mockReset().mockResolvedValue(registry);
          mockUseWalletApi.mockImplementation((token?: string) => ({ ...api?.(token), getAssets }));
          mockOwnSession = true;
          mockTradeCalls.mockClear();
          evmConfig(true, 'Ethereum', 'Base');
        });
        afterEach(() => {
          if (api) mockUseWalletApi.mockImplementation(api);
        });

        it('gets the payments of the wallet for the assets wallet-api lets it send', async () => {
          await openOn('/wallet/sell', false);
          await waitFor(() => expect(evmSide()?.payments?.assets).toEqual([{ network: 'Ethereum', contract: null }]));
          expect(evmSide().networks).toEqual(['Ethereum', 'Base']);
        });

        it('gets none without the registry or before wallet-api confirmed the EVM address', async () => {
          getAssets.mockRejectedValue(new Error('down'));
          const view = await openOn('/wallet/sell', false);
          await waitFor(() => expect(evmSide()).toBeDefined());
          expect(evmSide().payments).toBeUndefined();
          view.unmount();
          getAssets.mockResolvedValue(registry);
          mockClient.syncAddresses.mockResolvedValue([STORED[0]]);
          mockTradeCalls.mockClear();
          await openOn('/wallet/sell', false);
          await waitFor(() => expect(evmSide()).toBeDefined());
          expect(evmSide().payments).toBeUndefined();
        });

        it('gets no EVM side on Testnet', async () => {
          evmConfig(true, 'Ethereum', 'Waystone');
          await openOn('/wallet/sell', false, TESTNET);
          expect(pathname()).toBe('/wallet/sell');
          expect(mockTradeCalls.mock.calls.every(([, actions]) => actions.evm === undefined)).toBe(true);
        });
      });

      it('holds the way back while a payment is being submitted, and keeps its page while its outcome is open', async () => {
        evmConfig(true, 'Ethereum');
        await openOn('/wallet/send/evm', false);
        let fail: (error: unknown) => void = () => undefined;
        const review = { kind: 'payment' } as never;
        let paying: Promise<unknown> = Promise.resolve();
        await act(async () => {
          paying = payEvm(
            async (_send, confirm) => {
              await Promise.resolve();
              await confirm(review);
              return new Promise((_resolve, reject) => (fail = reject));
            },
            () => Promise.resolve(true),
          );
        });
        expect(getEvmProgress()?.status).toBe('submitting');
        expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
        await act(async () => {
          fail(Object.assign(new Error('no answer'), { code: 'submit-unknown', signed: { hash: '0x1' } }));
          await paying;
        });
        expect(getEvmProgress()?.status).toBe('unknown');
        // wallet-api switches the family off meanwhile: the payment without an outcome stays reachable.
        evmConfig(false);
        await browse('/wallet');
        await browse('/wallet/send/evm');
        expect(screen.getByTestId('evm-page')).toBeInTheDocument();
      });
    });

    it('uses the effective mode for trade sign-in when only Mainnet is available', async () => {
      offer('Bitcoin');
      await home(TESTNET);
      await browse('/wallet/buy');
      await waitFor(() => expect(mockConnect).toHaveBeenCalledTimes(1));
    });

    it('does not start a bank sign-in for a stored Mainnet preference when only Waystone is available', async () => {
      offer('Waystone');
      await home(MAINNET);
      await browse('/wallet/buy');
      expect(screen.getByTestId('passkey-trade-testnet')).toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();
    });

    it.each([
      ['Receive or buy', 'Receive', '/wallet/receive/choice', '/wallet/receive'],
      ['Send or sell', 'Send', '/wallet/send/choice', '/wallet/send/address'],
    ])(
      'opens the selection of %s as a page and drops the linked network behind its row %s',
      async (trigger, action, choice, path) => {
        offer('Bitcoin', 'Spark', 'Lightning');
        mockGetWalletSettings.mockResolvedValue(MAINNET);
        open(ring(), { bitcoinNetwork: 'mainnet' });
        await renderDesk({}, '/wallet?network=lightning&lang=de', true);
        await click(trigger);
        expect(pathname()).toBe(choice);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('navigation', { name: 'Actions' })).toBeNull();
        await click(new RegExp(`^${action} (Show|Enter) `), page(action));
        expect(pathname()).toBe(path);
        const state = { walletParent: choice };
        if (path === '/wallet/receive') {
          expect(mockNavigate).toHaveBeenLastCalledWith({ pathname: path, search: '?network=bitcoin' }, { state });
          expect(networkButtons()).toEqual(['On-Chain', 'Spark', 'Lightning']);
          const address = await screen.findByTestId('passkey-receive-address');
          expect(address).toHaveAttribute('aria-label', 'bcrt1qreceiveaddress2');
          await click('Spark', screen.getByRole('group', { name: 'Network' }));
          expect(screen.getByTestId('passkey-network-spark')).toBeInTheDocument();
          // This page shows no balance: a transfer that arrives shows below its address.
          expect(screen.getByTestId('spark-incoming')).toBeInTheDocument();
        } else {
          expect(mockNavigate).toHaveBeenLastCalledWith({ pathname: path }, { state, clearParams: ['network'] });
        }
        await browse(-1);
        expect(pathname()).toBe(choice);
        await click('Back', page(action));
        expect(pathname()).toBe('/wallet');
        expect(screen.getByRole('button', { name: trigger })).toHaveFocus();
      },
    );

    it('names Spark and Lightning on Receive only where the wallet has them, and a link to one says it is missing', async () => {
      FeatureFlags.walletExpertMode = false;
      offer('Bitcoin', 'Spark', 'Lightning');
      const config = (await mockGetConfig()) as object;
      mockGetConfig.mockResolvedValue({ ...config, families: { bitcoin: true, evm: false, spark: false } });
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet/receive', true);
      expect(await screen.findByTestId('passkey-receive-address')).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      await browse('/wallet/receive?network=spark');
      expect(networkButtons()).toEqual(['On-Chain', 'Spark']);
      expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
    });

    it('shows a payment that comes in on Receive in place of the code, and Done leads home', async () => {
      offer('Bitcoin');
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet/receive', true);
      expect(await screen.findByTestId('passkey-receive-address')).toBeInTheDocument();
      expect(screen.queryByText('Payment on its way')).toBeNull();
      await click('Set an amount');
      fireEvent.change(screen.getByLabelText('Amount', { selector: 'input' }), { target: { value: '0.00005' } });
      fireEvent.change(screen.getByLabelText(/^Note for the payer/), { target: { value: 'Tea' } });
      await click('Apply');
      const answerWithPayment = (complete: boolean) =>
        mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => {
          // The payment used the address on screen, so wallet-api names the next one in the same answer.
          const answer = await account(3)(body);
          const incoming = { txid: 't2', confirmed: false, time: null, netAmount: 5000, direction: 'incoming' };
          return { ...answer, complete, history: [incoming, ...answer.history] };
        });
      // While wallet-api syncs the account, a payment it finds may be an old one.
      answerWithPayment(false);
      const reads = mockGetAccount.mock.calls.length;
      await act(async () => publishLiveVersion());
      await waitFor(() => expect(mockGetAccount.mock.calls.length).toBeGreaterThan(reads));
      await act(async () => undefined);
      expect(screen.queryByText('Payment on its way')).toBeNull();
      answerWithPayment(true);
      await act(async () => publishLiveVersion());
      expect(await screen.findByText('Payment on its way')).toBeInTheDocument();
      expect(screen.getByTestId('passkey-send-done')).toHaveTextContent('Tea');
      expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
      await click('Done');
      expect(pathname()).toBe('/wallet');
    });

    it('announces no older payment on Receive when wallet-api cut the history', async () => {
      offer('Bitcoin');
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      const answerWith = (...rows: object[]) =>
        mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => {
          const answer = await account(2)(body);
          return { ...answer, complete: true, historyComplete: false, history: [...rows, ...answer.history] };
        });
      const incoming = { txid: 'older', confirmed: true, time: null, netAmount: 5000, direction: 'incoming' };
      const load = async () => {
        const reads = mockGetAccount.mock.calls.length;
        await act(async () => publishLiveVersion());
        await waitFor(() => expect(mockGetAccount.mock.calls.length).toBeGreaterThan(reads));
        await act(async () => undefined);
      };
      answerWith();
      await renderDesk({}, '/wallet/receive', true);
      expect(await screen.findByTestId('passkey-receive-address')).toBeInTheDocument();
      answerWith(incoming);
      await load();
      expect(screen.queryByTestId('passkey-send-done')).toBeNull();
      answerWith({ ...incoming, txid: 'fresh', confirmed: false });
      await load();
      expect(await screen.findByText('Payment on its way')).toBeInTheDocument();
    });

    it('offers the camera and announces the contacts on the selection of Send', async () => {
      offer('Bitcoin');
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet/send/choice', true);
      expect(within(page('Send')).getByRole('button', { name: 'Send to a contact Available soon' })).toBeDisabled();
      await click('Scan QR code With the camera');
      expect(pathname()).toBe('/wallet/send');
      await browse('/wallet/send/choice');
      await click('Back', page('Send'));
      expect(pathname()).toBe('/wallet');
    });

    it('opens Send on the form in the frame of Buy and Sell, and Scan on the camera without the bar', async () => {
      offer('Bitcoin');
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      const panel = () =>
        mockSendPanel.mock.calls.at(-1)?.[0] as unknown as { form: boolean; onFit: (fit: boolean) => void };
      const view = await renderDesk({}, '/wallet/send/address', true);
      expect(panel().form).toBe(true);
      await act(async () => panel().onFit(true));
      expect(screen.getByTestId('send-panel').closest('main')).toHaveClass('passkey-fit-main');
      await act(async () => panel().onFit(false));
      expect(screen.getByTestId('send-panel').closest('main')).not.toHaveClass('passkey-fit-main');
      view.unmount();
      await renderDesk({}, '/wallet/send', true);
      expect(panel().form).toBe(false);
      expect(screen.queryByRole('navigation', { name: 'Actions' })).toBeNull();
    });

    it('waits with the selection until the networks are known and offers no bank trade on Testnet', async () => {
      let answer: (config: unknown) => void = () => undefined;
      offer('Bitcoin', 'Waystone');
      const config = await mockGetConfig();
      mockGetConfig.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      mockGetWalletSettings.mockResolvedValue(TESTNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet/receive/choice', true);
      expect(screen.getByTestId('passkey-mode-loading')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Receive / })).toBeNull();
      await act(async () => answer(config));
      expect(within(page('Receive')).getByRole('button', { name: /^Receive / })).toBeEnabled();
      expect(screen.queryByRole('button', { name: /^Buy / })).toBeNull();
      // Testnet has its own networks: neither page is forced to Bitcoin, as from the dock.
      await click(/^Receive /, page('Receive'));
      expect(pathname() + routerLocation.search).toBe('/wallet/receive');
      await browse('/wallet/send/choice');
      await click(/^Send Enter/, page('Send'));
      expect(pathname() + routerLocation.search).toBe('/wallet/send');
    });

    describe('the welcome view of an empty wallet', () => {
      type Body = { addresses?: string[]; receiveAddresses?: string[] };
      const empty =
        (more: object = {}) =>
        async (_blockchain: string, body: Body) => ({
          ...(await account(0)(body)),
          balance: { confirmed: 0, unconfirmed: 0, total: 0 },
          history: [],
          ...more,
        });
      // The account alone says here whether the wallet is empty.
      beforeAll(() => {
        portfolioHistory = false;
      });
      afterAll(() => {
        portfolioHistory = true;
      });

      const welcome = () => screen.queryByTestId('passkey-welcome');
      const dock = () => screen.queryByRole('navigation', { name: 'Actions' });

      async function openHome(answer: (blockchain: string, body: Body) => Promise<unknown>, glass = true) {
        offer('Bitcoin');
        mockGetWalletSettings.mockResolvedValue(MAINNET);
        mockGetAccount.mockImplementation(answer);
        open(ring(), { bitcoinNetwork: 'mainnet' });
        await renderDesk({}, '/wallet', glass);
        await act(async () => undefined);
      }

      it('offers the first cash deposit below it where wallet-api has cash balances', async () => {
        offer('Bitcoin');
        const config = (await mockGetConfig()) as { features: object };
        mockGetConfig.mockResolvedValue({ ...config, features: { ...config.features, fiatBalances: true } });
        mockGetFiatBalances.mockResolvedValue({ state: 'notLinked', balances: [] });
        mockGetWalletSettings.mockResolvedValue(MAINNET);
        mockGetAccount.mockImplementation(empty());
        open(ring(), { bitcoinNetwork: 'mainnet' });
        await renderDesk({}, '/wallet', true);
        await waitFor(() => expect(welcome()).toBeVisible());
        const section = screen.getByRole('region', { name: 'Cash balances' });
        expect(
          (welcome() as HTMLElement).compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        await click('Deposit CHF', section);
        expect(mockNavigate).toHaveBeenLastCalledWith({
          pathname: '/wallet/fiat-balance',
          search: '?action=deposit&currency=CHF',
        });
      });

      it('greets with a zero balance and no history, without the bottom bar and with the settings', async () => {
        await openHome(empty());
        expect(welcome()).toBeVisible();
        expect(dock()).toBeNull();
        for (const name of ['History', 'Your assets', 'Cash balances'])
          expect(screen.queryByRole('region', { name })).toBeNull();
        expect(screen.queryByText(/^Total balance/)).toBeNull();
        // The first payment that arrives shows here too, while it is not credited yet.
        expect(screen.getByTestId('spark-incoming')).toBeInTheDocument();
        await click('Transfer to your wallet From another wallet or an exchange');
        expect(pathname()).toBe('/wallet/receive');
        await click('Back', page('Receive'));
        expect(pathname()).toBe('/wallet');
        expect(screen.getByRole('button', { name: /^Transfer to your wallet/ })).toHaveFocus();
        await click('Buy Bitcoin With CHF or EUR by bank');
        await waitFor(() => expect(pathname()).toBe('/wallet/buy'));
        await click('Back', page('Buy'));
        expect(screen.getByRole('button', { name: /^Buy Bitcoin/ })).toHaveFocus();
        await click('Settings');
        expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
      });

      it.each([
        [
          'a zero balance with past transactions',
          empty({ history: [{ txid: 't1', confirmed: true, time: 1764288000, netAmount: -5, direction: 'outgoing' }] }),
        ],
        [
          'an incoming payment without a confirmation',
          empty({ history: [{ txid: 't1', confirmed: false, time: null, netAmount: 5, direction: 'incoming' }] }),
        ],
        ['a balance above zero', empty({ balance: { confirmed: 5, unconfirmed: 0, total: 5 } })],
        [
          'a payment that is still sent',
          empty({
            outgoing: [
              {
                txid: 'out1',
                prepareId: 'prep-out1',
                status: 'broadcast',
                amount: 5000,
                fee: 141,
                destination: PAY,
                createdAt: '2026-12-08T00:00:00.000Z',
                broadcastAt: '2026-12-08T00:00:01.000Z',
                confirmedAt: null,
                blockHeight: null,
                attempts: 1,
                reason: null,
              },
            ],
          }),
        ],
      ])('shows the normal home with %s', async (_, answer) => {
        await openHome(answer);
        expect(welcome()).toBeNull();
        expect(dock()).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'History' })).toBeInTheDocument();
        expect(totalButton()).toBeInTheDocument();
      });

      it.each([
        ['loads', () => new Promise(() => undefined)],
        ['could not be read', () => Promise.reject(Object.assign(new Error('refused'), { statusCode: 500 }))],
        ['still syncs its history', empty({ historyComplete: false })],
      ])('does not greet while the account %s', async (_, answer) => {
        await openHome(answer);
        expect(welcome()).toBeNull();
        expect(dock()).toBeInTheDocument();
      });

      it('does not greet without the glass design', async () => {
        await openHome(empty(), false);
        expect(welcome()).toBeNull();
        expect(dock()).toBeInTheDocument();
      });

      it.each([
        ['nothing', empty(), true],
        ['only an incoming payment', empty({ balance: { confirmed: 0, unconfirmed: 7, total: 7 } }), false],
        ['a balance that could not be read', () => Promise.reject(new Error('refused')), false],
        ['a balance that still syncs', empty({ complete: false }), false],
        ['a Spark wallet beside an empty Bitcoin account', empty(), false, true],
      ])('offers to receive on the send form with %s', async (_, answer, offered, spark = false) => {
        offer('Bitcoin', ...(spark ? ['Spark'] : []));
        mockGetWalletSettings.mockResolvedValue(MAINNET);
        mockGetAccount.mockImplementation(answer);
        open(ring(), { bitcoinNetwork: 'mainnet' });
        await renderDesk({}, '/wallet/send/address', true);
        await act(async () => undefined);
        const { onReceive } = mockSendPanel.mock.calls.at(-1)?.[0] as { onReceive?: () => void };
        expect(onReceive !== undefined).toBe(offered);
        if (!onReceive) return;
        await act(async () => onReceive());
        expect(pathname()).toBe('/wallet/receive/choice');
      });

      it('changes to the normal home when the first payment arrives', async () => {
        await openHome(empty());
        expect(welcome()).toBeVisible();
        mockGetAccount.mockImplementation(
          empty({
            balance: { confirmed: 0, unconfirmed: 7, total: 7 },
            history: [{ txid: 't1', confirmed: false, time: null, netAmount: 7, direction: 'incoming' }],
          }),
        );
        await act(async () => publishLiveVersion());
        await waitFor(() => expect(welcome()).toBeNull());
        expect(dock()).toBeInTheDocument();
      });
    });

    it.each([
      ['a passkey wallet', {}],
      ['a password wallet', { password: {} }],
    ])('asks for an amount and shows the incoming payment beside an EVM address: %s', async (_kind, patch) => {
      await sendGlassCode.load();
      FeatureFlags.walletExpertMode = false;
      offer('Bitcoin', 'Ethereum');
      open(ring(), { bitcoinNetwork: 'mainnet', ...(patch as Partial<OpenPasskey>) });
      await renderDesk({}, '/wallet/receive?network=bitcoin', true);
      expect(networkButtons()).toEqual(['On-Chain', 'EVM']);
      expect(await screen.findByRole('button', { name: 'Set an amount' })).toBeInTheDocument();
      expect(screen.getByTestId('passkey-qr-mark')).toHaveAttribute('data-sign', 'onchain');
      mockGetAccount.mockImplementation(async (_blockchain: string, body: { receiveAddresses?: string[] }) => {
        const answer = await account(2)(body);
        const incoming = { txid: 't2', confirmed: false, time: null, netAmount: 5000, direction: 'incoming' };
        return { ...answer, history: [incoming, ...answer.history] };
      });
      await act(async () => publishLiveVersion());
      expect(await screen.findByText('Payment on its way')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-receive-address')).toBeNull();
      await click('Done');
      expect(pathname()).toBe('/wallet');
    });

    // wallet-api offers Lightning and an EVM address but not the network Spark: Lightning says what it waits for.
    it.each([
      ['off', async () => ({ status: 'off' }), /not available for this wallet right now/],
      ['pending', async () => ({ status: 'pending' }), /Your Lightning address is being set up/],
      ['unreadable', () => Promise.reject(new Error('offline')), /Your Lightning address could not be loaded/],
    ])('never leaves Lightning empty while its address is %s', async (_state, answer, text) => {
      FeatureFlags.walletExpertMode = false;
      offer('Lightning', 'Ethereum');
      mockClient.lightningAddress.mockImplementation(answer);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet/receive', true);
      expect(networkButtons()).toEqual(['Lightning', 'EVM']);
      const stage = screen.getByTestId('passkey-receive-stage');
      await waitFor(() => expect(stage).toHaveTextContent(text));
      expect(stage).not.toHaveTextContent('Spark');
    });

    it.each([true, false])(
      'opens Bitcoin for its link and keeps the EVM address a choice (glass %s)',
      async (glass) => {
        FeatureFlags.walletExpertMode = false;
        offer('Bitcoin', 'Ethereum');
        open(ring(), { bitcoinNetwork: 'mainnet' });
        await renderDesk({}, '/wallet/receive?network=bitcoin', glass);
        expect(networkButtons()).toEqual([glass ? 'On-Chain' : 'Bitcoin Onchain', 'EVM']);
        expect(await screen.findByTestId('passkey-receive-address')).toHaveAttribute(
          'aria-label',
          'bcrt1qreceiveaddress2',
        );
        await click('EVM');
        expect(screen.getByRole('button', { name: 'EVM' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', ring().evm().address);
        expect(screen.getByTestId('passkey-evm-warning')).toBeInTheDocument();
      },
    );

    it.each([
      ['Receive', '/wallet/receive', true],
      ['Receive', '/wallet/receive', false],
      ['Send', '/wallet/send', false],
    ] as const)('keeps the network on direct %s to %s with glass %s', async (action, path, glass) => {
      offer('Ethereum');
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet?network=lightning&lang=de', glass);
      await click(action);
      await waitFor(() => expect(pathname()).toBe(path), { timeout: 2000 });
      expect(mockNavigate).toHaveBeenLastCalledWith(path, { state: { walletParent: '/wallet' } });
    });

    it.each([
      ['Scan of the dock', 'Scan', 'Bitcoin', '/wallet'],
      ['Scan QR code of the selection', 'Scan QR code With the camera', 'Bitcoin', '/wallet/send/choice'],
      ['Send of a dock without a sale', 'Send', 'Ethereum', '/wallet'],
    ])('opens the camera from %s without the linked network', async (_way, name, offered, from) => {
      offer(offered);
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet?network=lightning&source=desk', true);
      if (from !== '/wallet') await click('Send or sell');
      await click(name);
      expect(pathname()).toBe('/wallet/send');
      // `source` stays: only the network is named.
      expect(mockNavigate).toHaveBeenLastCalledWith(
        { pathname: '/wallet/send' },
        { state: { walletParent: from }, clearParams: ['network'] },
      );
      // A link to a network the wallet does not have says so as before.
      await browse('/wallet/send?network=lightning');
      expect(screen.getByText('Lightning is not available for this wallet right now.')).toBeInTheDocument();
    });

    it('keeps the linked network when the camera opens on Testnet', async () => {
      offer('Bitcoin', 'Waystone');
      mockGetWalletSettings.mockResolvedValue(TESTNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet?network=waystone', true);
      await click('Scan');
      expect(mockNavigate).toHaveBeenLastCalledWith('/wallet/send', { state: { walletParent: '/wallet' } });
    });

    it('focuses Scan after the camera and Send after the selection', async () => {
      offer('Bitcoin');
      mockGetWalletSettings.mockResolvedValue(MAINNET);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet', true);
      await click('Scan');
      await click('Back', page('Send'));
      expect(screen.getByRole('button', { name: 'Scan' })).toHaveFocus();

      await browse(1);
      expect(pathname()).toBe('/wallet/send');
      await browse(-1);
      expect(screen.getByRole('button', { name: 'Scan' })).toHaveFocus();

      mockConnect.mockImplementationOnce(async () => {
        mockOwnSession = true;
      });
      await click('Send or sell');
      await click(/^Sell /);
      await waitFor(() => expect(pathname()).toBe('/wallet/sell'));
      await click('Back', page('Sell'));
      expect(pathname()).toBe('/wallet/send/choice');
      await click('Back', page('Send'));
      expect(screen.getByRole('button', { name: 'Send or sell' })).toHaveFocus();
    });

    it.each([
      ['Buy', '/wallet/buy', '/wallet/receive/choice', 'Receive'],
      ['Sell', '/wallet/sell', '/wallet/send/choice', 'Send'],
    ] as const)(
      'shows a failed %s sign-in on the selection and returns there with Back',
      async (title, path, choice, heading) => {
        offer('Bitcoin');
        mockGetWalletSettings.mockResolvedValue(MAINNET);
        open(ring(), { bitcoinNetwork: 'mainnet' });
        await renderDesk({}, choice, true);
        const choose = () => click(new RegExp(`^${title} `), page(heading));
        mockConnect.mockRejectedValueOnce(new DfxReplaceNotConfirmed());
        await choose();
        expect(pathname()).toBe(choice);
        expect(screen.queryByRole('alert')).toBeNull();
        mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
        mockConnect.mockImplementationOnce(() => {
          mockOwnSession = true;
          return Promise.resolve();
        });
        await choose();
        expect(pathname()).toBe(choice);
        const notice = screen.getByText('DFX could not be reached').closest('[role="alert"]');
        expect(notice).toHaveTextContent('Your wallet is fine. Try again in a moment.');
        expect(mockConnect).toHaveBeenCalledTimes(2);
        await choose();
        await waitFor(() => expect(pathname()).toBe(path));
        expect(screen.queryByText('DFX could not be reached')).toBeNull();
        expect(mockNavigate).toHaveBeenLastCalledWith(...tradeOpened(path, choice));
        await click('Back', page(title));
        expect(pathname()).toBe(choice);
        expect(mockNavigate).toHaveBeenLastCalledWith(-1);
        await browse(path);
        await click('Back', page(title));
        expect(pathname()).toBe(choice);
        expect(mockNavigate).toHaveBeenLastCalledWith(choice, { replace: true });
      },
    );

    it.each([
      { settings: MAINNET, ids: ['Bitcoin'], receive: 'Receive or buy', send: 'Send or sell' },
      { settings: MAINNET, ids: ['Ethereum'], receive: 'Receive', send: 'Send' },
      { settings: TESTNET, ids: ['Bitcoin', 'Waystone'], receive: 'Receive', send: 'Send' },
    ])('matches the dock to $settings.networkMode with $ids', async ({ settings, ids, receive, send }) => {
      offer(...ids);
      mockGetWalletSettings.mockResolvedValue(settings);
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet', true);
      const dock = within(screen.getByRole('navigation', { name: 'Actions' }));
      expect(dock.getByRole('button', { name: receive })).toBeEnabled();
      expect(dock.getByRole('button', { name: send })).toBeEnabled();
    });

    it('offers no Bank purchase on Receive while Bitcoin Onchain is not offered, so no DFX sign-in starts', async () => {
      offer('Spark', 'Lightning');
      mockClient.lightningAddress.mockResolvedValue({ status: 'registered', address: 'satoshi@dfx.swiss' });
      await home(MAINNET);
      await browse('/wallet/receive?network=lightning');
      await waitFor(() => expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Lightning'));
      expect(screen.queryByRole('button', { name: 'Bank purchase' })).toBeNull();
      expect(mockConnect).not.toHaveBeenCalled();
    });

    it('offers Bank purchase on Receive where Bitcoin Onchain is offered on Mainnet', async () => {
      offer('Bitcoin', 'Spark', 'Lightning');
      mockClient.lightningAddress.mockResolvedValue({ status: 'registered', address: 'satoshi@dfx.swiss' });
      await home(MAINNET);
      await browse('/wallet/receive?network=lightning');
      await waitFor(() => expect(screen.getByTestId('passkey-deposit-network')).toHaveTextContent('Lightning'));
      expect(screen.getByRole('button', { name: 'Bank purchase' })).toBeInTheDocument();
    });

    it('with the switch walletExpertMode off and Bitcoin off: the receive panel gets no bank purchase', async () => {
      FeatureFlags.walletExpertMode = false;
      offer('Spark', 'Lightning');
      await home(OFF);
      await click('Receive');
      expect(screen.getByTestId('receive-panel')).toBeInTheDocument();
      const props = mockReceivePanel.mock.calls.at(-1)?.[0] as { onBuy?: unknown };
      expect(props.onBuy).toBeUndefined();
    });

    it.each([
      [['Bitcoin', 'Spark', 'Lightning'], true, false],
      [['Bitcoin', 'Spark', 'Lightning'], false, true],
      [['Lightning', 'Ethereum'], true, false],
      [['Lightning', 'Ethereum'], false, false],
    ])('without Expert mode and with %j: glass %s keeps the family panel: %s', async (ids, glass, panel) => {
      FeatureFlags.walletExpertMode = false;
      offer(...ids);
      // The glass design opens the first network at once, here also Lightning.
      mockClient.lightningAddress.mockResolvedValue({ status: 'registered', address: 'satoshi@dfx.swiss' });
      open(ring(), { bitcoinNetwork: 'mainnet' });
      await renderDesk({}, '/wallet/receive', glass);
      expect(screen.queryByTestId('receive-panel') !== null).toBe(panel);
      expect(screen.queryByTestId('passkey-network-choice') !== null).toBe(!panel);
    });

    it('with the switch walletExpertMode off: a Send link to an offered network opens the one destination field', async () => {
      FeatureFlags.walletExpertMode = false;
      offer(...DEV);
      await home(OFF);
      // The field takes a Spark or Lightning destination too (checkDestination): no network page of its own.
      await browse('/wallet/send?network=spark');
      expect(screen.getByTestId('send-panel')).toBeInTheDocument();
      expect(screen.getByTestId('passkey-send-networks')).toHaveAttribute('data-network', 'bitcoin');
      await browse('/wallet/send');
      expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    });

    it('Bitcoin switched off on a reload: its total, account and history are gone, bank pages and links open nothing', async () => {
      offer(...DEV);
      await home(MAINNET);
      await waitFor(() => expect(totalButton()).toHaveTextContent('12.00 CHF'));
      expect(mockClient.bitcoinSend).toHaveBeenCalled();
      mockClient.bitcoinSend.mockClear();
      offer('Spark', 'Lightning', 'Ethereum', 'Waystone');
      // wallet-api then answers no holding of Bitcoin and the total without it.
      mockGetPortfolio.mockImplementation(async (currency: string) => ({
        ...(await portfolioWith()(currency)),
        total: 0,
        holdings: [],
      }));
      await act(async () => publishLiveVersion());
      await waitFor(() => expect(totalButton()).not.toHaveTextContent('12.00 CHF'));
      expect(mockClient.bitcoinSend).not.toHaveBeenCalled();
      expect(screen.queryByRole('region', { name: 'History' })).toBeNull();
      for (const page of ['/wallet/buy', '/wallet/sell']) {
        await browse(page);
        expect(screen.getByTestId('passkey-trade-unavailable')).toHaveTextContent(
          'Bitcoin Onchain is not available for this wallet right now.',
        );
        expect(mockConnect).not.toHaveBeenCalled();
        expect(mockTradeCalls).not.toHaveBeenCalled();
      }
      await browse('/wallet/send');
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      expect(screen.getByTestId('passkey-send-unavailable')).toHaveTextContent('Bitcoin Onchain is not available');
      expect(screen.queryByTestId('send-panel')).toBeNull();
      await browse('/wallet/receive/address');
      expect(screen.getByTestId('passkey-link-unavailable')).toHaveTextContent('Bitcoin Onchain is not available');
      expect(screen.queryByTestId('passkey-receive-card')).toBeNull();
    });

    it('Lightning without the network Spark: Lightning alone, opened at once', async () => {
      offer('Lightning');
      mockClient.lightningAddress.mockResolvedValue({ status: 'registered', address: 'satoshi@dfx.swiss' });
      await home(MAINNET);
      await browse('/wallet/receive');
      expect(screen.queryByRole('group', { name: 'Network' })).toBeNull();
      await waitFor(() =>
        expect(screen.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', 'satoshi@dfx.swiss'),
      );
    });
  });
});

describe('followPortfolio', () => {
  beforeEach(() => setOpenPasskey(undefined));

  it('drops an answer that arrives after its effect ended, but caches it for the open session', async () => {
    open();
    const show = jest.fn();
    const fail = jest.fn();
    const cache = jest.fn();
    const stop = followPortfolio(Promise.resolve('answer'), 'wallet-token', show, fail, cache);
    stop();
    await act(async () => undefined);
    expect(show).not.toHaveBeenCalled();
    expect(cache).toHaveBeenCalledWith('answer');
  });

  it('hands an answer to its effect also without a cache', async () => {
    open();
    const show = jest.fn();
    followPortfolio(Promise.resolve('answer'), 'wallet-token', show, jest.fn());
    await act(async () => undefined);
    expect(show).toHaveBeenCalledWith('answer');
  });

  it('hands a failure to its effect while it is current', async () => {
    const fail = jest.fn();
    const error = new Error('now');
    followPortfolio(Promise.reject(error), 'wallet-token', jest.fn(), fail);
    await act(async () => undefined);
    expect(fail).toHaveBeenCalledWith(error);
  });

  it('drops a failure that arrives after its effect ended', async () => {
    const fail = jest.fn();
    const stop = followPortfolio(Promise.reject(new Error('late')), 'wallet-token', jest.fn(), fail);
    stop();
    await act(async () => undefined);
    expect(fail).not.toHaveBeenCalled();
  });
});
