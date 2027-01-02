// The offline view of the passkey wallet (switch walletOfflineView): the display copy in memory (passkey-offline.ts)
// and the desk that shows the last synced state read-only while the browser is offline or wallet-api cannot be
// reached (PasskeyDesk, PasskeyOfflineDesk). The copy on the device is tested in passkey-reload.test.ts.
const mockNavigate = jest.fn();
const mockGetConfig = jest.fn();
const mockGetAccount = jest.fn();
const mockGetBalanceHistory = jest.fn();
const mockGetPriceHistory = jest.fn();
const mockGetPortfolio = jest.fn();
const mockGetPortfolioHistory = jest.fn();
const mockGetAssets = jest.fn();
const mockConnect = jest.fn();
const mockDisconnect = jest.fn();
const mockKeepDisplay = jest.fn();
const mockForgetDisplay = jest.fn();
let mockOwnSession = false;
// The history calls of wallet-api's merged history (walletBusinessHistory); absent, the desk shows the Bitcoin history.
let mockBusiness: Record<string, jest.Mock> | undefined;
const mockClient = {
  bitcoinSend: jest.fn(),
  syncAddresses: jest.fn(),
  // The settings routes of the switch walletDataCentral (GET and POST wallet/settings).
  walletSettings: jest.fn(),
  saveWalletSettings: jest.fn(),
  // Mutinynet of the Testnet (switch walletExpertMode): not offered by this wallet-api.
  mutinynetAccount: jest.fn(),
};

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: () => ({
    getConfig: (...args: unknown[]) => mockGetConfig(...args),
    getBitcoinFees: jest.fn(),
    getBitcoinBalanceHistory: (...args: unknown[]) => mockGetBalanceHistory(...args),
    getBtcPriceHistory: (...args: unknown[]) => mockGetPriceHistory(...args),
    getPortfolio: (...args: unknown[]) => mockGetPortfolio(...args),
    getPortfolioHistory: (...args: unknown[]) => mockGetPortfolioHistory(...args),
    getAssets: (...args: unknown[]) => mockGetAssets(...args),
    ...mockBusiness,
  }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: () => <div data-testid="empty-desk" />,
  StyledLoadingSpinner: () => <div data-testid="dfx-spinner" />,
  SpinnerSize: { LG: 'LG' },
  SpinnerVariant: { LIGHT_MODE: 'LIGHT_MODE' },
  // The asset icons of the asset list (switch walletAssetIcons).
  AssetIconVariant: { BTC: 'BTC', ETH: 'ETH', EUR: 'EUR', CHF: 'CHF' },
  AssetIconSize: { MD: 'MEDIUM' },
  DfxAssetIcon: ({ asset }: { asset: string }) => <svg data-asset={asset} />,
}));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
  checkPasskeyPlatform: jest.fn(),
  passkeyDiagnostic: (input: Record<string, unknown>) => input,
  PASSWORD_MIN_LENGTH: 10,
  checkNewPassword: jest.fn(),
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
jest.mock('../components/home/wallet/passkey-dfx-account', () => ({
  DfxReplaceNotConfirmed: class DfxReplaceNotConfirmed extends Error {},
  usePasskeyDfxAccount: () => ({
    connect: mockConnect,
    // no DFX session of another account is live, so no sign-in asks first
    replacesSession: () => false,
    failedAdd: () => undefined,
    disconnect: mockDisconnect,
    isOwnSession: () => mockOwnSession,
    invitationPending: false,
  }),
}));
// The device part a reload uses (passkey-reload.ts): only the password session's cases below give it a store.
const mockReloadDevice = jest.fn();
const mockDeviceUnlockUntil = jest.fn();
const mockForgetSparkPayments = jest.fn(async () => undefined);
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => mockClient,
  reloadDevice: () => mockReloadDevice(),
  forgetSparkPayments: () => mockForgetSparkPayments(),
}));
// The receive and send pages stand in as plain panels: their camera and QR code are not what these cases test.
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-transfer'),
  PasskeySendPanel: () => <div data-testid="send-panel" />,
  PasskeyReceivePanel: () => <div data-testid="receive-panel" />,
}));
// The Spark session itself is not what these cases test (passkey-spark.test.tsx): without its scope nothing of it runs,
// while the desk still reads from wallet-api's config whether Lightning is on.
jest.mock('../components/home/wallet/passkey-spark', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-spark'),
  PasskeySparkScope: ({ children }: { children: JSX.Element }) => children,
}));
// The switch walletPasskeyOnOpen stays off here, whatever src/config/features/ holds: these cases are about the offline
// desk, and most of them give passkey-reload.ts no device (mockReloadDevice above), which the held sign-outs and the
// retried removal of that switch would use. passkey-reload.test.ts and connect-passkey.test.tsx cover the switch.
jest.mock('../components/home/wallet/passkey-opening', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-opening'),
  passkeyOnOpen: () => false,
}));
// The DFX Ultra page stands in with the hold of an own-key payment (onHeld); its views have their own tests.
jest.mock('../components/home/wallet/passkey-ultra', () => ({
  __esModule: true,
  default: ({ onHeld }: { onHeld: (held: boolean) => void }) => (
    <div data-testid="ultra-page">
      <button onClick={() => onHeld(true)}>Hold payment</button>
      <button onClick={() => onHeld(false)}>End payment view</button>
    </div>
  ),
}));
jest.mock('../components/home/wallet/passkey-reload', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-reload'),
  keepWalletDisplay: (...args: unknown[]) => mockKeepDisplay(...args),
  forgetWalletDisplay: (...args: unknown[]) => {
    mockForgetDisplay(...args);
    return jest.requireActual('../components/home/wallet/passkey-reload').forgetWalletDisplay(...args);
  },
}));

import { ApiException, DfxHttpClient } from '@dfx.swiss/core';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { type JSX, useEffect, useState } from 'react';
import { MemoryRouter, useLocation, useNavigate, type Location, type NavigateFunction } from 'react-router-dom';
import { FeatureFlags } from '../config/feature-flags';
import { RECEIVE_MISMATCH } from '../components/home/wallet/passkey-bitcoin';
import { clearChartCache } from '../components/home/wallet/passkey-chart';
import PasskeyDesk, { ACCOUNT_RETRY_MS, PasskeyOfflineDesk } from '../components/home/wallet/passkey-desk';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { getWalletLockReason, setWalletLockReason } from '../components/home/wallet/passkey-lock';
import { useSendPageStep } from '../components/home/wallet/passkey-wallet-page';
import {
  DISPLAY_VERSION,
  displayBusinessRows,
  displayHistoryRows,
  displayHoldings,
  dropWalletDisplay,
  formatSyncedTime,
  getWalletDisplay,
  installWalletDisplay,
  isOnline,
  isWalletDisplay,
  showWalletDisplay,
  subscribeWalletDisplay,
  unreachableError,
  useOnline,
  type WalletDisplay,
} from '../components/home/wallet/passkey-offline';
import { resetModeState } from '../components/home/wallet/passkey-network-mode';
import * as featureFlagsModule from '../config/feature-flags';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';
import { clearPortfolioCache } from '../components/home/wallet/passkey-portfolio';
import {
  getDeskSend,
  getOpenPasskey,
  clearDeskSendProgress,
  dropKeptSellPayment,
  keepSellPayment,
  reserveDeskSend,
  setOpenPasskey,
  settleDeskSend,
  updateOpenPasskey,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';

const SYNCED = Date.UTC(2026, 11, 12, 9, 30);

function display(patch: Partial<WalletDisplay> = {}): WalletDisplay {
  return {
    v: DISPLAY_VERSION,
    accountId: 'account-1',
    syncedAt: SYNCED,
    currency: 'CHF',
    network: 'regtest',
    ...patch,
  };
}

function setOnline(online: boolean): void {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
  act(() => {
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  });
}

afterEach(() => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
  setOpenPasskey(undefined);
  dropWalletDisplay();
});

describe('passkey-offline', () => {
  beforeEach(() => {
    FeatureFlags.walletOfflineView = true;
  });

  it('accepts only a display copy of its own shape and version', () => {
    expect(isWalletDisplay(display())).toBe(true);
    expect(isWalletDisplay(display({ holdings: [], history: { list: 'bitcoin', rows: [], truncated: false } }))).toBe(
      true,
    );
    // A copy of an earlier app, with the rows of its asset list per network.
    expect(isWalletDisplay(display({ assets: [] }))).toBe(true);
    expect(isWalletDisplay(display({ history: { list: 'merged', rows: [], truncated: false } }))).toBe(true);
    expect(isWalletDisplay(undefined)).toBe(false);
    // Version 1 kept the Bitcoin rows without the name of the list.
    expect(isWalletDisplay({ ...display(), v: 1, history: { rows: [], truncated: false } })).toBe(false);
    expect(isWalletDisplay({ ...display(), history: { rows: [], truncated: false } })).toBe(false);
    expect(isWalletDisplay({ ...display(), history: { list: 'other', rows: [], truncated: false } })).toBe(false);
    expect(isWalletDisplay({ ...display(), history: { list: 'merged', rows: {} } })).toBe(false);
    expect(isWalletDisplay(display({ accountId: '' }))).toBe(false);
    expect(isWalletDisplay({ ...display(), accountId: 1 })).toBe(false);
    expect(isWalletDisplay({ ...display(), syncedAt: '1' })).toBe(false);
    expect(isWalletDisplay({ ...display(), currency: 1 })).toBe(false);
    expect(isWalletDisplay({ ...display(), network: 1 })).toBe(false);
    expect(isWalletDisplay({ ...display(), assets: {} })).toBe(false);
    expect(isWalletDisplay({ ...display(), holdings: {} })).toBe(false);
    expect(isWalletDisplay({ ...display(), history: { rows: {} } })).toBe(false);
  });

  it('keeps of a history row only what the history list shows', () => {
    const row = {
      txid: 't1',
      historyId: 'h-AAAAAAAAAAAAAAAAAAAAAA',
      confirmed: true,
      height: 7,
      time: 1,
      confirmations: 2,
      netAmount: 5,
      fee: 1,
      direction: 'incoming' as const,
      address: 'bcrt1qsomething',
    };
    const [kept] = displayHistoryRows([row]);
    expect(kept).toStrictEqual({ confirmed: true, time: 1, netAmount: 5, direction: 'incoming' });
  });

  it('keeps of a merged history row only what its list shows, without the entry id', () => {
    const shown = {
      type: 'swap' as const,
      title: 'Swapped',
      date: '12/1/2026',
      amount: '−1 BTC / +22 ETH',
      direction: 'in' as const,
      fiatValue: '',
    };
    expect(
      displayBusinessRows([
        {
          ...shown,
          txid: 'h1',
          historyId: 'h-AAAAAAAAAAAAAAAAAAAAAA',
          pending: false,
          pendingLabel: 'Completed',
          statusLabel: undefined,
        },
        { ...shown, txid: 'h2', pending: false, pendingLabel: 'Failed', statusLabel: 'Failed' },
        { ...shown, txid: 'h3' },
        { ...shown, txid: 'h4', pending: true, pendingLabel: 'Payout pending' },
        { ...shown, txid: 'h5', pending: true },
        { ...shown, txid: 'h6', pendingLabel: 'Completed' },
      ]),
    ).toStrictEqual([
      // The list shows the pending label only under a pending row.
      { ...shown, ownTitle: false, pending: false },
      { ...shown, ownTitle: false, pending: false, statusLabel: 'Failed' },
      { ...shown, ownTitle: false },
      { ...shown, ownTitle: false, pending: true, pendingLabel: 'Payout pending' },
      { ...shown, ownTitle: false, pending: true },
      { ...shown, ownTitle: false },
    ]);
  });

  it('keeps the on-chain marks and records whether to use the title for each row', () => {
    const row = { title: 'Row', date: '12/1/2026', amount: '+1 BTC', direction: 'in' as const, fiatValue: '' };
    const kept = displayBusinessRows([
      { ...row, txid: 'h1', type: 'send', onchain: true },
      { ...row, txid: 'h2', type: 'receive', onchain: true },
      { ...row, txid: 'h3', type: 'send', title: 'Sent to yourself', ownTitle: true, onchain: true },
      { ...row, txid: 'h4', type: 'buy' },
      { ...row, txid: 'h5', type: 'sell', onchain: false },
    ]);
    expect(kept.slice(0, 3).map((shown) => shown.onchain)).toStrictEqual([true, true, true]);
    expect(kept[3]).not.toHaveProperty('onchain');
    expect(kept[3].ownTitle).toBe(false);
    expect(kept[4]).not.toHaveProperty('onchain');
    expect(kept[0]).toStrictEqual({ ...row, type: 'send', ownTitle: false, onchain: true });
    expect(kept[2]).toStrictEqual({ ...row, type: 'send', title: 'Sent to yourself', ownTitle: true, onchain: true });
  });

  it('keeps of a holding only what the asset list reads, and nothing about its networks', () => {
    const shown = {
      asset: 'BTC',
      symbol: 'BTC',
      name: 'Bitcoin',
      decimals: 8,
      balance: '36000',
      value: 28.8,
      state: 'synced' as const,
    };
    const part = {
      assetId: 'Bitcoin:BTC',
      source: 'chain' as const,
      balance: '36000',
      value: 28.8,
      state: 'synced' as const,
      testValue: false,
    };
    expect(displayHoldings([{ ...shown, testValue: false, parts: [part] }])).toStrictEqual([shown]);
  });

  it('formats the time of the sync in the locale', () => {
    expect(formatSyncedTime(SYNCED, 'en-US')).toBe(
      new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(SYNCED)),
    );
  });

  it('counts only a failed request as unreachable: a network error, a timeout or a gateway without answer', () => {
    expect(unreachableError(new TypeError('Failed to fetch'))).toBe(true);
    expect(unreachableError(new TypeError('NetworkError when attempting to fetch resource.'))).toBe(true);
    expect(unreachableError(new TypeError('Load failed'))).toBe(true);
    expect(unreachableError(new Error('Network request failed'))).toBe(true);
    expect(unreachableError(Object.assign(new Error('aborted'), { name: 'AbortError' }))).toBe(true);
    expect(unreachableError(Object.assign(new Error('late'), { name: 'TimeoutError' }))).toBe(true);
    expect(unreachableError({ statusCode: 408 })).toBe(true);
    expect(unreachableError({ statusCode: 502 })).toBe(true);
    expect(unreachableError({ statusCode: 503 })).toBe(true);
    expect(unreachableError({ statusCode: 504 })).toBe(true);
  });

  it('counts the network error of the wallet client as unreachable, as the browser offline gives it', async () => {
    // The wallet client (DfxHttpClient of @dfx.swiss/core) wraps a fetch that rejects into ApiException with status 0;
    // the browser's TypeError never reaches the caller. An offline reload of a kept wallet fails exactly this way.
    expect(unreachableError(new ApiException(0, 'Network error: Failed to fetch'))).toBe(true);
    const client = new DfxHttpClient({
      apiUrl: 'https://wallet.example/v1',
      fetchFn: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    const caught = await client
      .request({ url: 'wallet/passkey/credentials', method: 'GET' })
      .catch((error: unknown) => error);
    expect(caught).toMatchObject({ statusCode: 0 });
    expect(unreachableError(caught)).toBe(true);
  });

  it('does not count a refusal or a check of this device as unreachable', () => {
    expect(unreachableError({ statusCode: 500 })).toBe(false);
    expect(unreachableError({ statusCode: 401 })).toBe(false);
    // The receive index wallet-api named does not match the address this device derives (passkey-bitcoin.ts).
    expect(unreachableError(new Error(RECEIVE_MISMATCH))).toBe(false);
    expect(unreachableError(new Error())).toBe(false);
    expect(unreachableError({ message: 1 })).toBe(false);
    expect(unreachableError(null)).toBe(false);
    expect(unreachableError('Failed to fetch')).toBe(false);
  });

  it('follows the online state of the browser', () => {
    const { result, unmount } = renderHook(() => useOnline());
    expect(result.current).toBe(true);
    setOnline(false);
    expect(isOnline()).toBe(false);
    expect(result.current).toBe(false);
    setOnline(true);
    expect(result.current).toBe(true);
    unmount();
  });

  it('keeps nothing in memory while the switch is off', () => {
    FeatureFlags.walletOfflineView = false;
    showWalletDisplay({ token: 't', display: display() });
    expect(getWalletDisplay()).toBeUndefined();
  });

  it('drops the copy of a session that is locked or replaced, and keeps it while the same session changes', () => {
    const listener = jest.fn();
    const stop = subscribeWalletDisplay(listener);
    dropWalletDisplay();
    expect(listener).not.toHaveBeenCalled();

    const session: OpenPasskey = { token: 't', accountId: 'account-1', bitcoinNetwork: 'regtest' };
    setOpenPasskey(session);
    showWalletDisplay({ token: 't', display: display() });
    updateOpenPasskey(session, { receiveIndex: 2 });
    expect(getWalletDisplay()?.token).toBe('t');
    setOpenPasskey({ ...session, token: 'other' });
    expect(getWalletDisplay()).toBeUndefined();

    showWalletDisplay({ token: 'other', display: display() });
    setOpenPasskey(undefined);
    expect(getWalletDisplay()).toBeUndefined();
    stop();
  });

  it('keeps the copy a restore found while no session is open, until one opens', () => {
    showWalletDisplay({ entry: 'entry-token', end: 1, display: display() });
    setOpenPasskey(undefined);
    expect(getWalletDisplay()?.display).toEqual(display());
    setOpenPasskey({ token: 't', bitcoinNetwork: 'regtest' });
    expect(getWalletDisplay()).toBeUndefined();
    // Without a copy a session change changes nothing.
    setOpenPasskey(undefined);
    expect(getWalletDisplay()).toBeUndefined();
  });

  it('is installed once; after its removal it no longer follows the session', () => {
    const first = installWalletDisplay();
    expect(installWalletDisplay()).toBe(first);
    first();
    showWalletDisplay({ entry: 'entry-token', end: 1, display: display() });
    setOpenPasskey({ token: 't', bitcoinNetwork: 'regtest' });
    expect(getWalletDisplay()).toBeDefined();
    installWalletDisplay();
    setOpenPasskey(undefined);
    setOpenPasskey({ token: 'u', bitcoinNetwork: 'regtest' });
    expect(getWalletDisplay()).toBeUndefined();
  });
});

// The desk reads its page from the router; the mocked navigation hook drives a real memory router.
let routerNavigate: NavigateFunction;
let routerLocation: Location;
function RouterProbe(): null {
  routerNavigate = useNavigate();
  routerLocation = useLocation();
  return null;
}

const RECEIVE = Array.from({ length: 50 }, (_, index) => `bcrt1qreceiveaddress${index}`);

function ring() {
  return {
    wipe: jest.fn(),
    evm: () => ({ address: '0x00000000000000000000000000000000000000e0' }),
    sparkIdentity: () => ({ address: 'spark1identityaddress000000' }),
    bitcoinAddress: (_account: number, index: number) => ({ address: RECEIVE[index] }),
    bitcoinAccount: () => ({ path: "m/84'/1'/0'", xpub: 'tpubACCOUNT', fingerprint: '0badc0de' }),
  };
}

function open(patch: Partial<OpenPasskey> = {}): OpenPasskey {
  const session: OpenPasskey = {
    token: 'wallet-token',
    credentialId: 'cred',
    accountId: 'account-1',
    keys: ring() as unknown as OpenPasskey['keys'],
    bitcoinNetwork: 'regtest',
    ...patch,
  };
  setOpenPasskey(session);
  return session;
}

function accountAnswer(patch: Record<string, unknown> = {}) {
  return {
    balance: { confirmed: 15000, unconfirmed: 0, total: 15000 },
    addresses: RECEIVE.slice(0, 5).map((address) => ({ address, used: false })),
    history: [{ txid: 't1', confirmed: true, time: 1764288000, netAmount: 15000, direction: 'incoming', extra: 'x' }],
    historyComplete: true,
    receiveIndex: 0,
    receiveAddress: RECEIVE[0],
    ...patch,
  };
}

function balanceHistory(blockchain: string, query: { currency: string; period: string }) {
  return Promise.resolve({
    blockchain,
    currency: query.currency,
    period: query.period,
    points: [{ time: 1, btc: '15000', fiat: 12 }],
    complete: true,
    testValue: true,
  });
}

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
  updatedAt: '2026-12-07T12:00:00.000Z',
};

const REGTEST_PART = {
  assetId: 'BitcoinRegtest:BTC',
  source: 'chain',
  balance: '15000',
  value: 12,
  state: 'synced',
  testValue: true,
};
// The asset as the asset list reads it from wallet-api's holding, online and offline.
const REGTEST_SHOWN = {
  asset: 'test:BTC',
  symbol: 'BTC',
  name: 'Test Bitcoin',
  decimals: 8,
  balance: '15000',
  value: 12,
  state: 'synced',
};

function portfolioAnswer(currency: string, total: number | null = 1200) {
  return {
    currency,
    state: 'synced',
    syncedAt: '2026-12-07T12:00:00.000Z',
    pricesSyncedAt: '2026-12-07T12:00:00.000Z',
    pricesStale: false,
    testValue: true,
    total,
    assets: [REGTEST_PART],
    holdings: [{ ...REGTEST_SHOWN, testValue: true, parts: [REGTEST_PART] }],
  };
}

// The form of a trade page reports its hold of the wallet through onBusy, and ends it when it unmounts, as the sell
// screen does; a held transfer of the wallet's own bank purchase through onHolding, ended the same way.
function TradeForm({
  kind,
  onBusy,
  onHolding,
}: {
  kind: 'buy' | 'sell';
  onBusy: (busy: boolean) => void;
  onHolding: (holding: boolean) => void;
}): JSX.Element {
  useEffect(() => () => onBusy(false), [onBusy]);
  useEffect(() => () => onHolding(false), [onHolding]);
  return (
    <div data-testid={`trade-${kind}`}>
      <button type="button" onClick={() => onBusy(true)}>
        Start payment
      </button>
      <button type="button" onClick={() => onBusy(false)}>
        End payment
      </button>
      <button type="button" onClick={() => onHolding(true)}>
        Hold transfer
      </button>
      <button type="button" onClick={() => onHolding(false)}>
        End transfer
      </button>
    </div>
  );
}

function trade(
  kind: 'buy' | 'sell',
  actions: { onBusy: (busy: boolean) => void; onHolding: (holding: boolean) => void },
): JSX.Element {
  return <TradeForm kind={kind} onBusy={actions.onBusy} onHolding={actions.onHolding} />;
}

// A support page holds its way back through the page (SendPageStep.setBusy) while its request runs, then shows the
// outcome.
function SupportPage(): JSX.Element {
  const step = useSendPageStep();
  const [outcome, setOutcome] = useState<string>();
  return (
    <div data-testid="support-page">
      <button type="button" onClick={() => step?.setBusy?.(true)}>
        Send ticket
      </button>
      <button
        type="button"
        onClick={() => {
          setOutcome('Not sent');
          step?.setBusy?.(false);
        }}
      >
        Refuse ticket
      </button>
      {outcome}
    </div>
  );
}

async function renderDesk(path = '/wallet') {
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <RouterProbe />
      <PasskeyDesk onCancel={jest.fn()} onRevoked={jest.fn()} trade={trade} support={() => <SupportPage />} />
    </MemoryRouter>,
  );
  await act(async () => undefined);
  return view;
}

async function click(name: string | RegExp, root: HTMLElement = document.body): Promise<void> {
  await act(async () => {
    fireEvent.click(within(root).getByRole('button', { name }));
  });
}

// wallet-api's config answers its feature portfolioHistory on: the desk reads the pre-computed portfolio.
function portfolioOnInWalletApi(): void {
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
    features: { portfolioHistory: true },
  });
}

function offlineLine(): string {
  return `Last synchronized on ${formatSyncedTime(SYNCED, 'en-US')}`;
}

describe('PasskeyDesk offline', () => {
  let now: jest.SpyInstance;
  const walletDataCentralDefault = FeatureFlags.walletDataCentral;
  const walletExpertModeDefault = FeatureFlags.walletExpertMode;

  beforeEach(() => {
    FeatureFlags.walletOfflineView = true;
    // The cases keep the display currency on the device; one case below takes it from wallet-api.
    FeatureFlags.walletDataCentral = false;
    // Expert mode (switch walletExpertMode) is off; the case "shows no offline view of Mainnet while the wallet shows
    // Testnet" switches it on.
    FeatureFlags.walletExpertMode = false;
    mockClient.walletSettings.mockReset();
    mockClient.saveWalletSettings.mockReset();
    FeatureFlags.walletTradePages = true;
    clearChartCache();
    clearPortfolioCache();
    setWalletLockReason(undefined);
    mockOwnSession = false;
    now = jest.spyOn(Date, 'now').mockReturnValue(SYNCED);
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
    mockGetAccount.mockImplementation(() => Promise.resolve(accountAnswer()));
    mockGetBalanceHistory.mockImplementation((blockchain: string, query: { currency: string; period: string }) =>
      balanceHistory(blockchain, query),
    );
    mockGetPriceHistory.mockResolvedValue([]);
    mockGetPortfolio.mockImplementation((currency: string) => Promise.resolve(portfolioAnswer(currency)));
    mockGetPortfolioHistory.mockImplementation((currency: string, period: string) =>
      Promise.resolve({
        currency,
        period,
        state: 'synced',
        syncedAt: '2026-12-07T12:00:00.000Z',
        pricesSyncedAt: '2026-12-07T12:00:00.000Z',
        pricesStale: false,
        testValue: true,
        points: [{ time: 1, value: 12 }],
      }),
    );
    mockGetAssets.mockResolvedValue(REGISTRY);
    mockClient.bitcoinSend.mockImplementation(() => ({ receiveAccount: () => mockGetAccount() }));
    mockClient.syncAddresses.mockResolvedValue(undefined);
    mockDisconnect.mockResolvedValue(undefined);
    mockConnect.mockImplementation(async () => {
      mockOwnSession = true;
    });
    mockNavigate.mockImplementation((to: string, options?: object) => routerNavigate(to, options));
  });

  afterEach(() => {
    now.mockRestore();
    const pending = getDeskSend();
    if (pending?.operation && pending.kind === 'desk') settleDeskSend(pending.session, pending.operation, undefined);
    dropKeptSellPayment(getOpenPasskey());
  });

  afterAll(() => {
    FeatureFlags.walletDataCentral = walletDataCentralDefault;
    FeatureFlags.walletExpertMode = walletExpertModeDefault;
  });

  it('keeps what it shows after a sync, without the session token, and replaces it on the next answer', async () => {
    const session = open();
    await renderDesk();
    // The total comes with the chart answer, after the account answer.
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
    const kept = getWalletDisplay();
    expect(kept?.token).toBe('wallet-token');
    expect(kept?.display).toStrictEqual({
      v: DISPLAY_VERSION,
      accountId: 'account-1',
      syncedAt: SYNCED,
      currency: 'CHF',
      network: 'regtest',
      total: 12,
      testValue: true,
      holdings: undefined,
      // wallet-api has its asset list off: the copy says so and holds no amount of the Bitcoin account.
      holdingsMissing: true,
      history: {
        list: 'bitcoin',
        rows: [{ confirmed: true, time: 1764288000, netAmount: 15000, direction: 'incoming' }],
        truncated: false,
      },
    });
    expect(Object.keys(kept?.display.history?.rows[0] ?? {})).toEqual(['confirmed', 'time', 'netAmount', 'direction']);
    // The session as it is open now (the desk stored wallet-api's receive index on it).
    expect(mockKeepDisplay).toHaveBeenLastCalledWith(expect.objectContaining({ token: session.token }), kept?.display);
    expect(JSON.stringify(kept?.display)).not.toContain('wallet-token');
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
  });

  it('shows the last synced state read-only when the connection drops, and loads again when it is back', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
    const writes = mockKeepDisplay.mock.calls.length;
    const loads = mockGetConfig.mock.calls.length;
    now.mockReturnValue(SYNCED + 60_000);

    setOnline(false);
    const notice = screen.getByTestId('passkey-offline');
    expect(notice).toHaveTextContent(offlineLine());
    expect(notice).toHaveTextContent('You are offline. Sending, receiving and changes need a connection.');
    // Receive, Send and Settings open nothing; they point to the notice.
    await click('Send');
    expect(routerLocation.pathname).toBe('/wallet');
    expect(document.activeElement).toBe(notice);
    (document.activeElement as HTMLElement).blur();
    await click('Settings');
    expect(document.activeElement).toBe(notice);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // The history shows, without opening a transaction.
    expect(screen.getByText('Received Bitcoin')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Received Bitcoin/ })).not.toBeInTheDocument();
    // The total is the one of the last sync; it has no details to open and points to the notice as well.
    expect(screen.queryByRole('button', { name: 'Show wallet' })).not.toBeInTheDocument();
    const total = screen.getByRole('button', { name: /^Total balance/ });
    expect(total).toHaveTextContent('12.00 CHF');
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(total);
    expect(document.activeElement).toBe(notice);
    expect(screen.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(screen.queryByText('0.00015 BTC')).not.toBeInTheDocument();
    // The logo link leads to the wallet's own start.
    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'Wallet home' }));
    });
    // Nothing is written or loaded while offline.
    expect(mockKeepDisplay.mock.calls.length).toBe(writes);
    expect(mockGetConfig.mock.calls.length).toBe(loads);

    setOnline(true);
    await waitFor(() => expect(getWalletDisplay()?.display.syncedAt).toBe(SYNCED + 60_000));
    expect(mockGetConfig.mock.calls.length).toBe(loads + 1);
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
  });

  it('shows the offline view on every wallet page', async () => {
    open();
    await renderDesk('/wallet/send');
    await waitFor(() => expect(getWalletDisplay()).toBeDefined());
    setOnline(false);
    expect(screen.getByTestId('passkey-offline-desk')).toBeInTheDocument();
  });

  it('keeps and shows the display currency of wallet-api while the switch walletDataCentral is on', async () => {
    FeatureFlags.walletDataCentral = true;
    // A choice an earlier build kept on the device is not read.
    localStorage.setItem('dfx.wallet.currency', 'USD');
    mockClient.walletSettings.mockResolvedValue({ currency: 'EUR' });
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.currency).toBe('EUR'));
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
    expect(mockGetBalanceHistory).toHaveBeenLastCalledWith(
      'BitcoinRegtest',
      expect.objectContaining({ currency: 'eur' }),
    );
    expect(mockKeepDisplay).toHaveBeenLastCalledWith(expect.anything(), getWalletDisplay()?.display);

    setOnline(false);
    expect(screen.getByRole('button', { name: /^Total balance/ })).toHaveTextContent('12.00 €');
    expect(localStorage.getItem('dfx.wallet.currency')).toBe('USD');
    localStorage.removeItem('dfx.wallet.currency');
  });

  it('shows no offline copy of a hosted test chain under Mainnet', async () => {
    const environment = featureFlagsModule.FEATURE_ENVIRONMENT;
    (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = 'dev';
    try {
      FeatureFlags.walletExpertMode = true;
      resetModeState();
      mockClient.walletSettings.mockResolvedValue({ currency: 'CHF' });
      open();
      await renderDesk();
      await waitFor(() => expect(screen.getByTestId('passkey-mainnet-unavailable')).toBeInTheDocument());
      setOnline(false);
      await act(async () => undefined);
      expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
      expect(screen.queryByText('Received Bitcoin')).not.toBeInTheDocument();
    } finally {
      (featureFlagsModule as { FEATURE_ENVIRONMENT: string }).FEATURE_ENVIRONMENT = environment;
    }
  });

  it('shows no offline view of Mainnet while the wallet shows Testnet', async () => {
    FeatureFlags.walletExpertMode = true;
    resetModeState();
    mockClient.walletSettings.mockResolvedValue({ currency: 'CHF', expertMode: true, networkMode: 'testnet' });
    mockClient.mutinynetAccount.mockResolvedValue(undefined);
    // The two networks of Testnet, which the configs of the other cases leave off (they share Regtest's test asset).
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
      families: { bitcoin: true, evm: false, spark: false },
    });
    open();
    await renderDesk();
    await waitFor(() => expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument());
    // The copy holds Mainnet's state: while the wallet shows Testnet the sync keeps none (forgetWalletDisplay).
    await waitFor(() => expect(mockForgetDisplay).toHaveBeenCalled());
    expect(getWalletDisplay()).toBeUndefined();
    setOnline(false);
    await act(async () => undefined);
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument();
    expect(screen.queryByText('Received Bitcoin')).not.toBeInTheDocument();
    // Offline, Mutinynet is not available either; nothing is read for it.
    mockClient.mutinynetAccount.mockClear();
    const notices = screen.getAllByTestId('passkey-testnet-network-notice');
    expect(notices.map((item) => item.getAttribute('data-network'))).toEqual(['mutinynet', 'waystone']);
    expect(notices[0]).toHaveAttribute('data-state', 'unavailable');
    expect(notices[1]).toHaveAttribute('data-state', 'unavailable');
    expect(screen.queryByTestId('passkey-asset-row')).not.toBeInTheDocument();
    expect(mockClient.mutinynetAccount).not.toHaveBeenCalled();
  });

  it('keeps no Mainnet copy once wallet-api offers Waystone alone, also for an account that stored Mainnet', async () => {
    FeatureFlags.walletExpertMode = true;
    resetModeState();
    mockClient.walletSettings.mockResolvedValue({ currency: 'CHF', expertMode: false, networkMode: 'mainnet' });
    // A sync while Bitcoin is offered keeps the copy of Mainnet.
    open();
    const first = await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display).toBeDefined());
    first.unmount();
    // wallet-api now offers Waystone alone: the next sync shows Testnet and the earlier copy goes, also from the device.
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: false,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: false,
        Spark: false,
        Lightning: false,
        Ethereum: false,
        Waystone: true,
      },
      families: { bitcoin: true, evm: false, spark: false },
    });
    mockKeepDisplay.mockClear();
    mockForgetDisplay.mockClear();
    await renderDesk();
    await waitFor(() => expect(screen.getByTestId('passkey-testnet')).toBeInTheDocument());
    await waitFor(() => expect(mockForgetDisplay).toHaveBeenCalled());
    expect(getWalletDisplay()).toBeUndefined();
    expect(mockKeepDisplay).not.toHaveBeenCalled();
    // Offline afterwards: no earlier Mainnet copy shows.
    setOnline(false);
    await act(async () => undefined);
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    expect(screen.queryByText('Received Bitcoin')).not.toBeInTheDocument();
  });

  it("neither writes nor removes the copy while the account's mode is still read", async () => {
    // A copy of an earlier sync of this session.
    open();
    const first = await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display).toBeDefined());
    const earlier = getWalletDisplay();
    first.unmount();
    // Expert mode on, networks of both modes offered and the account's mode not answered yet: the config answers, the
    // mode does not, and only the account can say which mode shows.
    FeatureFlags.walletExpertMode = true;
    resetModeState();
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: true,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: true,
        Spark: false,
        Lightning: false,
        Ethereum: false,
        Waystone: true,
      },
      families: { bitcoin: true, evm: false, spark: false },
    });
    mockClient.walletSettings.mockReturnValue(new Promise(() => undefined));
    mockKeepDisplay.mockClear();
    mockForgetDisplay.mockClear();
    await renderDesk();
    await waitFor(() => expect(mockGetConfig).toHaveBeenCalled());
    await act(async () => undefined);
    expect(mockForgetDisplay).not.toHaveBeenCalled();
    expect(mockKeepDisplay).not.toHaveBeenCalled();
    expect(getWalletDisplay()).toEqual(earlier);
  });

  it('writes into the copy only what the desk shows: no Bitcoin account or history where Bitcoin is not offered', async () => {
    mockGetConfig.mockResolvedValue({
      networks: {
        Bitcoin: false,
        BitcoinMutinynet: false,
        BitcoinTestnet4: false,
        BitcoinRegtest: false,
        Spark: false,
        Lightning: false,
        Ethereum: true,
        Waystone: false,
      },
      // Mainnet still offers the EVM address, so the copy is written; no Spark session is opened here.
      families: { bitcoin: true, evm: true, spark: false },
    });
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display).toBeDefined());
    const display = getWalletDisplay()?.display;
    expect(display?.bitcoin).toBeUndefined();
    expect(display?.history).toBeUndefined();
    expect(display?.total).toBeUndefined();
  });

  it('shows the offline view when wallet-api cannot be reached, and Try again loads again', async () => {
    open();
    await renderDesk();
    mockGetConfig.mockRejectedValue(new Error('Failed to fetch'));
    // A reload of the wallet (back online) that does not reach wallet-api.
    setOnline(false);
    setOnline(true);
    await waitFor(() => expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine()));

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
    await click('Try again');
    await waitFor(() => expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument());
    expect(screen.getByText('Received Bitcoin')).toBeInTheDocument();
  });

  // A reload clears total, rows and chart before it loads again; a reload that cannot reach wallet-api keeps the copy of
  // the last sync, in memory and on the device, instead of one without them.
  function rejectWalletApi(): void {
    const failed = new Error('Failed to fetch');
    mockGetConfig.mockRejectedValue(failed);
    mockGetBalanceHistory.mockRejectedValue(failed);
    mockGetPortfolio.mockRejectedValue(failed);
    mockGetPortfolioHistory.mockRejectedValue(failed);
    mockGetAssets.mockRejectedValue(failed);
  }

  async function reloadUnreachable(copy: WalletDisplay | undefined): Promise<void> {
    rejectWalletApi();
    now.mockReturnValue(SYNCED + 60_000);
    // Back online, the desk reloads the wallet.
    setOnline(false);
    setOnline(true);
    await waitFor(() => expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine()));
    expect(getWalletDisplay()?.display).toStrictEqual(copy);
    expect(mockKeepDisplay).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'wallet-token' }), copy);
    // Further failed reloads (Try again, back online again) keep it as well.
    await click('Try again');
    setOnline(false);
    setOnline(true);
    await act(async () => undefined);
    expect(getWalletDisplay()?.display).toStrictEqual(copy);
    expect(mockKeepDisplay).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'wallet-token' }), copy);
  }

  it('keeps the total and the history, and no amount of the account, when a reload cannot reach wallet-api', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
    const copy = getWalletDisplay()?.display;
    expect(copy).toMatchObject({ total: 12, holdingsMissing: true, history: { list: 'bitcoin' } });
    expect(copy).not.toHaveProperty('bitcoin');
    await reloadUnreachable(copy);
    const desk = screen.getByTestId('passkey-offline-desk');
    expect(within(desk).getByRole('button', { name: /^Total balance/ })).toHaveTextContent('12.00 CHF');
    expect(within(desk).getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(within(desk).queryByText('0.00015 BTC')).not.toBeInTheDocument();
    expect(within(desk).getByText('Received Bitcoin')).toBeInTheDocument();
  });

  it('keeps the total and the asset rows when a reload cannot reach wallet-api', async () => {
    portfolioOnInWalletApi();
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.holdings).toHaveLength(1));
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(1200));
    const copy = getWalletDisplay()?.display;
    expect(copy?.history?.list).toBe('bitcoin');
    await reloadUnreachable(copy);
    expect(screen.getByTestId('passkey-offline-desk')).toHaveTextContent('0.00015 BTC');
  });

  // A failed config request takes EVM off the desk, but the copy holds the state of the last sync: where EVM is all that
  // Mainnet offers, it neither goes nor stays hidden behind Testnet.
  it('keeps and shows the copy of a Mainnet with EVM alone when wallet-api cannot be reached', async () => {
    mockGetConfig.mockResolvedValue({
      networks: { Ethereum: true, Waystone: true },
      families: { bitcoin: true, evm: true, spark: false },
    });
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display).toBeDefined());
    const copy = getWalletDisplay()?.display;
    mockForgetDisplay.mockClear();
    rejectWalletApi();
    const loads = mockGetConfig.mock.calls.length;
    await act(async () => publishLiveVersion());
    await waitFor(() => expect(mockGetConfig.mock.calls.length).toBe(loads + 1));
    await act(async () => undefined);
    setOnline(false);
    setOnline(true);
    await waitFor(() => expect(mockGetConfig.mock.calls.length).toBe(loads + 2));
    await waitFor(() => expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine()));
    expect(mockForgetDisplay).not.toHaveBeenCalled();
    expect(getWalletDisplay()?.display).toStrictEqual(copy);
  });

  // A background load shows no failure (CONTRIBUTING.md, walletLiveUpdates): the load of a live event that cannot reach
  // wallet-api keeps the desk and a Settings sheet the visitor opened; Reload data in it then shows the offline view
  // (e2e-stack/specs/passkey-offline-read-only.spec.ts, the case where wallet-api cannot be reached).
  it('keeps the desk and its open Settings when a live load cannot reach wallet-api; Reload data shows the offline view', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
    await click('Settings');
    const sheet = screen.getByRole('dialog', { name: 'Settings' });
    rejectWalletApi();
    const loads = mockGetConfig.mock.calls.length;

    await act(async () => publishLiveVersion());
    await waitFor(() => expect(mockGetConfig.mock.calls.length).toBe(loads + 1));
    await act(async () => undefined);
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBe(sheet);

    // Help holds Reload data while the switch walletSettingsGroups groups the sheet.
    const help = within(sheet).queryByRole('button', { name: 'Help', exact: true });
    if (help?.getAttribute('aria-expanded') === 'false') await click('Help', sheet);
    await click('Reload data', sheet);
    await waitFor(() => expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine()));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  // The retries a live load starts while wallet-api syncs (`complete: false`) are background loads as well.
  it('keeps the desk and its open Settings when the retry of a live load cannot reach wallet-api', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
    await click('Settings');
    const sheet = screen.getByRole('dialog', { name: 'Settings' });
    mockGetAccount.mockImplementation(() => Promise.resolve(accountAnswer({ complete: false })));
    const accounts = mockGetAccount.mock.calls.length;
    jest.useFakeTimers();
    try {
      await act(async () => publishLiveVersion());
      for (let round = 0; round < 10 && mockGetAccount.mock.calls.length === accounts; round++) {
        await act(async () => undefined);
      }
      expect(mockGetAccount.mock.calls.length).toBe(accounts + 1);
      await act(async () => undefined);

      rejectWalletApi();
      const loads = mockGetConfig.mock.calls.length;
      await act(async () => {
        jest.advanceTimersByTime(ACCOUNT_RETRY_MS);
      });
      for (let round = 0; round < 10; round++) await act(async () => undefined);
      expect(mockGetConfig.mock.calls.length).toBe(loads + 1);
      expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Settings' })).toBe(sheet);
    } finally {
      jest.useRealTimers();
    }
  });

  it('ends the offline view when a live load reaches wallet-api again', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
    mockGetConfig.mockRejectedValue(new Error('Failed to fetch'));
    setOnline(false);
    setOnline(true);
    await waitFor(() => expect(screen.getByTestId('passkey-offline')).toBeInTheDocument());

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
    await act(async () => publishLiveVersion());
    await waitFor(() => expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument());
  });

  it('writes the copy again once a reload loads, also after a failed one', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
    mockGetConfig.mockRejectedValue({ statusCode: 500, message: 'Internal' });
    now.mockReturnValue(SYNCED + 60_000);
    setOnline(false);
    setOnline(true);
    await act(async () => undefined);
    // A refusal keeps the desk, and the copy of the last sync.
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    expect(getWalletDisplay()?.display).toMatchObject({ syncedAt: SYNCED, total: 12 });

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
    setOnline(false);
    setOnline(true);
    await waitFor(() => expect(getWalletDisplay()?.display.syncedAt).toBe(SYNCED + 60_000));
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
  });

  it('keeps the desk when wallet-api answers with a refusal', async () => {
    open();
    await renderDesk();
    mockGetConfig.mockRejectedValue({ statusCode: 401, message: 'Unauthorized' });
    setOnline(false);
    setOnline(true);
    await act(async () => undefined);
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
  });

  it('shows the desk as before when wallet-api could not be reached before the first sync', async () => {
    mockGetConfig.mockRejectedValue(new Error('Failed to fetch'));
    open();
    await renderDesk();
    expect(getWalletDisplay()).toBeUndefined();
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Actions' })).toBeInTheDocument();
  });

  // Switch walletPullToRefresh: the installed app pulls to reload on the home, never on the offline view of a kept copy.
  // passkey-desk.test.tsx covers a wallet-api that could not be reached before any copy was kept.
  it('follows no pull on the offline view of the installed app', async () => {
    const matchMedia = window.matchMedia;
    const pullToRefresh = FeatureFlags.walletPullToRefresh;
    FeatureFlags.walletPullToRefresh = true;
    window.matchMedia = ((query: string) => ({
      matches: query === '(display-mode: standalone)',
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    })) as unknown as typeof window.matchMedia;
    const touch = (type: string, clientY?: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', { value: clientY === undefined ? [] : [{ clientX: 0, clientY }] });
      act(() => {
        document.body.dispatchEvent(event);
      });
    };
    try {
      open();
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      expect(document.documentElement.style.overscrollBehaviorY).toBe('contain');

      rejectWalletApi();
      await click('Reload wallet');
      await waitFor(() => expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine()));
      // jsdom has no overscroll-behavior: a value never set reads undefined, as a browser's reads ''.
      expect(document.documentElement.style.overscrollBehaviorY || '').toBe('');
      const loads = mockGetConfig.mock.calls.length;
      touch('touchstart', 0);
      touch('touchmove', 400);
      expect(screen.queryByTestId('passkey-pull-indicator')).not.toBeInTheDocument();
      touch('touchend');
      await act(async () => undefined);
      expect(mockGetConfig.mock.calls.length).toBe(loads);
    } finally {
      window.matchMedia = matchMedia;
      FeatureFlags.walletPullToRefresh = pullToRefresh;
      document.documentElement.style.overscrollBehaviorY = '';
    }
  });

  it('signs out of the offline view: the wallet locks and the copy goes', async () => {
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()).toBeDefined());
    setOnline(false);
    await click('Sign out');
    expect(getOpenPasskey()).toBeUndefined();
    expect(getWalletLockReason()).toBe('signed-out');
    expect(getWalletDisplay()).toBeUndefined();
    expect(mockDisconnect).toHaveBeenCalled();
    // The device's records of the Lightning payments go with it (security review A3).
    expect(mockForgetSparkPayments).toHaveBeenCalled();
  });

  // A password wallet equals a PRF wallet (CONTRIBUTING.md, "Password wallets are equal to PRF wallets"): its desk keeps
  // the copy in memory and shows the offline view alike; on the device the copy lies beside the reload entry while
  // "Keep the wallet unlocked" is kept, since a reload then opens the wallet without the password, and not otherwise.
  describe('with a password session', () => {
    const reload = jest.requireActual<typeof import('../components/home/wallet/passkey-reload')>(
      '../components/home/wallet/passkey-reload',
    );
    const DEVICE_COPY = `${reload.DISPLAY_NAMESPACE}/${reload.DISPLAY_ENTRY}`;
    const deviceData = new Map<string, unknown>();
    const originalReload = FeatureFlags.walletReload;

    function passwordSession(): OpenPasskey {
      return open({ password: { lock: jest.fn() } as unknown as OpenPasskey['password'] });
    }

    beforeEach(() => {
      deviceData.clear();
      window.localStorage.clear();
      FeatureFlags.walletReload = true;
      mockReloadDevice.mockReturnValue({
        store: {
          get: async (namespace: string, key: string) => deviceData.get(`${namespace}/${key}`),
          set: async (namespace: string, key: string, value: unknown) => {
            deviceData.set(`${namespace}/${key}`, value);
          },
          delete: async (namespace: string, key: string) => {
            deviceData.delete(`${namespace}/${key}`);
          },
        },
        logout: async () => undefined,
        reloadSecret: jest.fn(),
        deviceUnlockUntil: (token: string, accountId: string) => mockDeviceUnlockUntil(token, accountId),
      });
      // The desk's write runs through the real keepWalletDisplay, beside the reload entry of the session.
      mockKeepDisplay.mockImplementation(reload.keepWalletDisplay);
    });

    afterEach(async () => {
      setOpenPasskey(undefined);
      await reload.forgetOpenPasskey();
      FeatureFlags.walletReload = originalReload;
    });

    it('keeps the copy in memory and shows the offline view read-only, as for a PRF session', async () => {
      mockDeviceUnlockUntil.mockResolvedValue(new Date(SYNCED + 60_000));
      const session = passwordSession();
      await reload.keepOpenPasskey(session);
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      expect(getWalletDisplay()?.token).toBe(session.token);
      expect(mockKeepDisplay).toHaveBeenLastCalledWith(
        expect.objectContaining({ token: session.token, password: session.password }),
        getWalletDisplay()?.display,
      );

      setOnline(false);
      const notice = screen.getByTestId('passkey-offline');
      expect(notice).toHaveTextContent(offlineLine());
      await click('Send');
      expect(routerLocation.pathname).toBe('/wallet');
      expect(document.activeElement).toBe(notice);
      expect(screen.getByText('Received Bitcoin')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Received Bitcoin/ })).not.toBeInTheDocument();
    });

    it('writes the copy on the device while its device unlock is kept', async () => {
      mockDeviceUnlockUntil.mockResolvedValue(new Date(SYNCED + 60_000));
      const session = passwordSession();
      await reload.keepOpenPasskey(session);
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      await waitFor(() => expect(deviceData.get(DEVICE_COPY)).toStrictEqual(getWalletDisplay()?.display));
      expect(mockDeviceUnlockUntil).toHaveBeenCalledWith(session.token, 'account-1');
      expect(JSON.stringify(deviceData.get(DEVICE_COPY))).not.toContain(session.token);

      // "Keep the wallet unlocked" switched off: the next sync removes the copy from the device; the one in memory stays.
      mockDeviceUnlockUntil.mockResolvedValue(undefined);
      now.mockReturnValue(SYNCED + 60_000);
      setOnline(false);
      setOnline(true);
      await waitFor(() => expect(getWalletDisplay()?.display.syncedAt).toBe(SYNCED + 60_000));
      await waitFor(() => expect(deviceData.has(DEVICE_COPY)).toBe(false));
      expect(getWalletDisplay()?.token).toBe(session.token);
    });

    it('writes no copy on the device while its device unlock is not kept', async () => {
      mockDeviceUnlockUntil.mockResolvedValue(undefined);
      const session = passwordSession();
      await reload.keepOpenPasskey(session);
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      await waitFor(() => expect(mockDeviceUnlockUntil).toHaveBeenCalledWith(session.token, 'account-1'));
      await act(async () => undefined);
      expect(deviceData.has(DEVICE_COPY)).toBe(false);
      // The reload entry of the session is there; only the copy is not.
      expect(deviceData.get(`${reload.RELOAD_NAMESPACE}/${reload.RELOAD_ENTRY}`)).toMatchObject({ password: true });
      // The desk's copy in memory and its offline view stay.
      setOnline(false);
      expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine());
    });
  });

  it('keeps the page of a payment in flight', async () => {
    const session = open();
    await renderDesk();
    reserveDeskSend(session, new Promise(() => undefined), { status: 'submitting' });
    await act(async () => undefined);
    setOnline(false);
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
  });

  // A submission without an answer: the send page says the payment may have been sent and offers Try again of the same
  // signed payment. The reload after it fails while wallet-api is away; the page stays, the home page goes offline.
  it.each(['/wallet/send', '/wallet/send/address'])(
    'keeps %s while it shows the outcome of a payment, and shows the offline view on the home page',
    async (path) => {
      const session = open();
      await renderDesk(path);
      const operation = new Promise<never>(() => undefined);
      reserveDeskSend(session, operation, { status: 'submitting' });
      settleDeskSend(session, operation, { status: 'failed', error: 'The payment may have been sent.' });
      await act(async () => undefined);
      setOnline(false);
      expect(screen.getByTestId('send-panel')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();

      await act(async () => {
        routerNavigate('/wallet');
      });
      expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine());
      clearDeskSendProgress(session);
    },
  );

  it('shows the offline view on a send page without a payment', async () => {
    open();
    await renderDesk('/wallet/send');
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    setOnline(false);
    expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine());
    expect(screen.queryByTestId('send-panel')).not.toBeInTheDocument();
  });

  it('keeps a trade page whose form runs a payment', async () => {
    mockOwnSession = true;
    open();
    await renderDesk('/wallet/buy');
    await click('Start payment');
    setOnline(false);
    expect(screen.getByTestId('trade-buy')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
  });

  // The wallet's own bank purchase holds a transfer (onHolding): offline, its page stays in place of the offline view
  // (the transfer in sight and copyable); without a held transfer the offline view comes as before. Holding blocks
  // nothing else: Back of the page stays free.
  it('keeps the bank purchase page offline while it holds a transfer, and only then', async () => {
    mockOwnSession = true;
    open();
    await renderDesk('/wallet/buy');
    await click('Hold transfer');
    setOnline(false);
    expect(screen.getByTestId('trade-buy')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();

    // The hold ends: the offline view comes.
    await click('End transfer');
    expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine());
    expect(screen.queryByTestId('trade-buy')).not.toBeInTheDocument();
  });

  // DFX Ultra sends a payment of an own-key wallet: only its page says how that payment ended.
  describe('the DFX Ultra page', () => {
    const ultra = FeatureFlags.ultra;
    beforeEach(() => {
      FeatureFlags.ultra = true;
    });
    afterEach(() => {
      FeatureFlags.ultra = ultra;
    });

    it('stays while it holds a payment and the browser is offline, and only then', async () => {
      open();
      await renderDesk('/wallet/ultra');
      await waitFor(() => expect(getWalletDisplay()).toBeDefined());
      await click('Hold payment');
      setOnline(false);
      expect(screen.getByTestId('ultra-page')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
      const loads = mockGetConfig.mock.calls.length;
      await click('End payment view');
      expect(screen.getByTestId('passkey-offline')).toBeInTheDocument();
      expect(mockGetConfig.mock.calls.length).toBe(loads);
    });

    it('loads the wallet again when the hold ends while wallet-api could not be reached', async () => {
      open();
      await renderDesk('/wallet/ultra');
      await waitFor(() => expect(getWalletDisplay()).toBeDefined());
      await click('Hold payment');
      const answer = await mockGetConfig.mock.results[0].value;
      await loseWalletApi();
      expect(screen.getByTestId('ultra-page')).toBeInTheDocument();
      const loads = mockGetConfig.mock.calls.length;
      mockGetConfig.mockResolvedValue(answer);
      await click('End payment view');
      await waitFor(() => expect(mockGetConfig.mock.calls.length).toBeGreaterThan(loads));
      await waitFor(() => expect(screen.getByTestId('ultra-page')).toBeInTheDocument());
    });
  });

  it('shows the offline view on the bank purchase page without a held transfer', async () => {
    mockOwnSession = true;
    open();
    await renderDesk('/wallet/buy');
    setOnline(false);
    expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine());
    expect(screen.queryByTestId('trade-buy')).not.toBeInTheDocument();
  });

  async function navigateTo(path: string): Promise<void> {
    await act(async () => {
      routerNavigate(path);
    });
  }

  // wallet-api stops answering: the reload when the browser is back online fails, and the desk counts it unreachable.
  async function loseWalletApi(): Promise<void> {
    const loads = mockGetConfig.mock.calls.length;
    mockGetConfig.mockRejectedValue(new Error('Failed to fetch'));
    setOnline(false);
    setOnline(true);
    await waitFor(() => expect(mockGetConfig.mock.calls.length).toBe(loads + 1));
    await act(async () => undefined);
  }

  // A sell whose submission got no answer is kept in the session (sell.screen.tsx) and stays reachable from Send (To bank)
  // after the sell page was left, while wallet-api is still counted unreachable; the home page goes offline.
  it('keeps the send pages and the sell page while a sell payment of this session is kept', async () => {
    mockOwnSession = true;
    const session = open();
    await renderDesk('/wallet/sell');
    await waitFor(() => expect(getWalletDisplay()).toBeDefined());
    await click('Start payment');
    keepSellPayment(session, { failure: 'submit-unknown' });
    await loseWalletApi();
    expect(screen.getByTestId('trade-sell')).toBeInTheDocument();
    const loads = mockGetConfig.mock.calls.length;

    // Back to Send: the sell form ends its hold, and the desk asks wallet-api again; it still does not answer.
    await navigateTo('/wallet/send');
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    await waitFor(() => expect(mockGetConfig.mock.calls.length).toBe(loads + 1));
    await act(async () => undefined);
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    await navigateTo('/wallet/send/address');
    expect(screen.getByTestId('send-panel')).toBeInTheDocument();
    // To bank opens the sell page again, which shows the kept order before its form holds the wallet.
    await navigateTo('/wallet/sell');
    expect(screen.getByTestId('trade-sell')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    // In the glass design To bank is an entry of the selection behind Send, which stays as well.
    await navigateTo('/wallet/send/choice');
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    setOnline(false);
    expect(screen.getByTestId('passkey-offline')).toBeInTheDocument();
    setOnline(true);
    await act(async () => undefined);

    await navigateTo('/wallet');
    expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine());
    await navigateTo('/wallet/buy');
    expect(screen.getByTestId('passkey-offline')).toBeInTheDocument();
    // Once the payment is no longer kept (sent, or refused for good), the send page goes offline as well.
    dropKeptSellPayment(session);
    await navigateTo('/wallet/send');
    expect(screen.getByTestId('passkey-offline')).toBeInTheDocument();
    expect(screen.queryByTestId('send-panel')).not.toBeInTheDocument();
  });

  it('keeps a trade page after its payment and loads the wallet again, which ends the offline view', async () => {
    mockOwnSession = true;
    open();
    await renderDesk('/wallet/sell');
    await waitFor(() => expect(getWalletDisplay()).toBeDefined());
    await click('Start payment');
    await loseWalletApi();
    const loads = mockGetConfig.mock.calls.length;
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

    // The payment went through: the page keeps showing its result while the desk asks wallet-api again.
    await click('End payment');
    expect(screen.getByTestId('trade-sell')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    await waitFor(() => expect(mockGetConfig.mock.calls.length).toBe(loads + 1));

    // wallet-api answered: the home page shows the wallet, not the offline view.
    await navigateTo('/wallet');
    await waitFor(() => expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument());
    expect(screen.getByText('Received Bitcoin')).toBeInTheDocument();
  });

  it('loads nothing again when the hold of a trade page ends while wallet-api answers', async () => {
    mockOwnSession = true;
    open();
    await renderDesk('/wallet/buy');
    await waitFor(() => expect(getWalletDisplay()).toBeDefined());
    const loads = mockGetConfig.mock.calls.length;
    await click('Start payment');
    await click('End payment');
    expect(mockGetConfig.mock.calls.length).toBe(loads);
  });

  it('keeps a trade page with the result of its payment while the browser is offline, until it is left', async () => {
    mockOwnSession = true;
    open();
    await renderDesk('/wallet/buy');
    await waitFor(() => expect(getWalletDisplay()).toBeDefined());
    await click('Start payment');
    setOnline(false);
    await click('End payment');
    expect(screen.getByTestId('trade-buy')).toBeInTheDocument();
    await navigateTo('/wallet');
    await navigateTo('/wallet/buy');
    expect(screen.getByTestId('passkey-offline')).toBeInTheDocument();
  });

  it('loads nothing again when the hold of a trade page ends while wallet-api is unreachable and the browser offline', async () => {
    mockOwnSession = true;
    open();
    await renderDesk('/wallet/sell');
    await waitFor(() => expect(getWalletDisplay()).toBeDefined());
    await click('Start payment');
    await loseWalletApi();
    setOnline(false);
    const loads = mockGetConfig.mock.calls.length;
    await click('End payment');
    await act(async () => undefined);
    expect(mockGetConfig.mock.calls.length).toBe(loads);
  });

  it('keeps a support page while its request runs and with its outcome while the browser is offline, until it is left', async () => {
    mockOwnSession = true;
    open();
    await renderDesk('/wallet/support/new');
    await waitFor(() => expect(getWalletDisplay()).toBeDefined());
    await click('Send ticket');
    setOnline(false);
    expect(screen.getByTestId('support-page')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    await click('Refuse ticket');
    expect(screen.getByTestId('support-page')).toHaveTextContent('Not sent');
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    await navigateTo('/wallet');
    await navigateTo('/wallet/support/new');
    expect(screen.getByTestId('passkey-offline')).toBeInTheDocument();
  });

  it('shows the offline view on the send page while the browser is offline, also with a kept sell payment', async () => {
    const session = open();
    await renderDesk('/wallet/send');
    await waitFor(() => expect(getWalletDisplay()).toBeDefined());
    keepSellPayment(session, { failure: 'submit-unknown' });
    setOnline(false);
    expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine());
    expect(screen.queryByTestId('send-panel')).not.toBeInTheDocument();
  });

  it('with the switch off, loads nothing again when the hold of a trade page ends and shows no offline view', async () => {
    FeatureFlags.walletOfflineView = false;
    mockOwnSession = true;
    mockGetConfig.mockRejectedValue(new Error('Failed to fetch'));
    const session = open();
    // A sell payment of this session kept from before: its page stays reachable although the config read failed; a
    // new trade page would not open without a config that offers its chain.
    keepSellPayment(session, { failure: 'submit-unknown' });
    await renderDesk('/wallet/sell');
    await waitFor(() => expect(mockGetConfig).toHaveBeenCalled());
    await act(async () => undefined);
    const loads = mockGetConfig.mock.calls.length;
    await click('Start payment');
    await click('End payment');
    await navigateTo('/wallet/send');
    expect(mockGetConfig.mock.calls.length).toBe(loads);
    // The send page as before: the failed first load named no Bitcoin family.
    expect(screen.getByText('Sending is not available for this wallet yet.')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
  });

  it('keeps the mark of a cut history and an answer without it', async () => {
    mockGetAccount.mockImplementation(() => Promise.resolve(accountAnswer({ historyComplete: false })));
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.history?.truncated).toBe(true));

    setOpenPasskey(undefined);
    const { historyComplete: _dropped, ...answer } = accountAnswer();
    mockGetAccount.mockImplementation(() => Promise.resolve(answer));
    open({ token: 'second-token' });
    await waitFor(() => expect(getWalletDisplay()?.token).toBe('second-token'));
    expect(getWalletDisplay()?.display.history?.truncated).toBe(false);
  });

  it('keeps nothing while handbook values stand in for the answers of wallet-api', async () => {
    open();
    render(
      <MemoryRouter initialEntries={['/wallet']}>
        <RouterProbe />
        <PasskeyDesk onCancel={jest.fn()} onRevoked={jest.fn()} balance={{ chf: 1, eur: 1 }} />
      </MemoryRouter>,
    );
    await act(async () => undefined);
    expect(getWalletDisplay()).toBeUndefined();
    expect(mockKeepDisplay).not.toHaveBeenCalled();
  });

  it('keeps no history or Bitcoin row of a wallet without Bitcoin', async () => {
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
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()).toBeDefined());
    expect(getWalletDisplay()?.display).toMatchObject({ holdingsMissing: true, history: undefined, total: undefined });
    setOnline(false);
    expect(screen.getByTestId('passkey-offline-desk')).not.toHaveTextContent('BTC');
  });

  it('keeps the asset list and the total of the portfolio', async () => {
    portfolioOnInWalletApi();
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.holdings).toHaveLength(1));
    const kept = getWalletDisplay()?.display as WalletDisplay;
    expect(kept.total).toBe(1200);
    expect(kept.bitcoin).toBeUndefined();
    // Only what the asset list reads, nothing else of the registry or the portfolio.
    expect(kept.holdings).toStrictEqual([REGTEST_SHOWN]);
    expect(kept.assets).toBeUndefined();
    setOnline(false);
    const row = within(screen.getByTestId('passkey-offline-desk')).getByTestId('passkey-asset-row');
    expect(row).toHaveTextContent('Test Bitcoin');
    expect(row).toHaveTextContent('0.00015 BTC');
    // The networks of an asset and the addresses on them need the open wallet.
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
  });

  it('says offline as online that the assets are not available where wallet-api answers no holdings', async () => {
    portfolioOnInWalletApi();
    mockGetPortfolio.mockImplementation((currency: string) =>
      Promise.resolve({ ...portfolioAnswer(currency), holdings: undefined }),
    );
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(1200));
    const kept = getWalletDisplay()?.display as WalletDisplay;
    expect(kept.holdings).toBeUndefined();
    expect(kept.assets).toBeUndefined();
    expect(kept.holdingsMissing).toBe(true);
    expect(screen.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    setOnline(false);
    const desk = within(screen.getByTestId('passkey-offline-desk'));
    expect(desk.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(desk.queryByTestId('passkey-asset-row')).not.toBeInTheDocument();
    expect(desk.getByRole('button', { name: /Total balance/ })).toHaveTextContent('1,200');
  });

  it('keeps no total while the portfolio names none, and no amount while wallet-api has no registry', async () => {
    portfolioOnInWalletApi();
    mockGetPortfolio.mockImplementation((currency: string) => Promise.resolve(portfolioAnswer(currency, null)));
    mockGetAssets.mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled' });
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.holdingsMissing).toBe(true));
    const kept = getWalletDisplay()?.display as WalletDisplay;
    expect(kept.total).toBeUndefined();
    expect(kept.holdings).toBeUndefined();
    expect(kept).not.toHaveProperty('bitcoin');
    // The home says offline as online that the assets are not available.
    setOnline(false);
    const desk = within(screen.getByTestId('passkey-offline-desk'));
    expect(desk.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(desk.queryByText('0.00015 BTC')).not.toBeInTheDocument();
  });

  // Lightning on: the Bitcoin account is only one network of its asset, so neither its amount nor its value is kept.
  it.each([
    ['the portfolio off', false, undefined],
    ['the asset list off', true, 1200],
  ])('keeps no amount of the Bitcoin account while Lightning is on, with %s', async (_case, portfolioOn, total) => {
    if (portfolioOn) mockGetAssets.mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled' });
    mockGetConfig.mockResolvedValue({
      networks: { BitcoinRegtest: true, Spark: true, Lightning: true },
      families: { bitcoin: true, evm: false, spark: true },
      features: { portfolioHistory: portfolioOn },
    });
    open();
    await renderDesk();
    await waitFor(() => expect(getWalletDisplay()?.display.holdingsMissing).toBe(true));
    await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(total));
    expect(getWalletDisplay()?.display.bitcoin).toBeUndefined();
    setOnline(false);
    const desk = screen.getByTestId('passkey-offline-desk');
    expect(within(desk).getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(within(desk).queryByText('0.00015 BTC')).not.toBeInTheDocument();
  });

  // Every test network carries the one test asset of wallet-api: while it offers another one beside Regtest, the account
  // of the session's chain is only a part of that asset, so neither its amount nor its value is kept, with Lightning off
  // too. One case per test network that exists today beside Regtest.
  it.each(
    ['BitcoinTestnet4', 'BitcoinMutinynet', 'Waystone'].flatMap((other) => [
      [other, 'the portfolio off', false, undefined] as const,
      [other, 'the asset list off', true, 1200] as const,
    ]),
  )(
    'keeps no amount of the Regtest account while %s shares its test asset, with %s',
    async (other, _case, portfolioOn, total) => {
      if (portfolioOn) mockGetAssets.mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled' });
      mockGetConfig.mockResolvedValue({
        networks: { BitcoinRegtest: true, [other]: true },
        families: { bitcoin: true, evm: false, spark: false },
        features: { portfolioHistory: portfolioOn },
      });
      open();
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.holdingsMissing).toBe(true));
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(total));
      expect(getWalletDisplay()?.display.bitcoin).toBeUndefined();
      setOnline(false);
      const desk = screen.getByTestId('passkey-offline-desk');
      expect(within(desk).getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
      expect(within(desk).queryByText('0.00015 BTC')).not.toBeInTheDocument();
    },
  );

  // The history list the home page shows decides the history of the copy: the merged history of wallet-api while it
  // shows (switch walletBusinessHistory), else the Bitcoin history, never a list the wallet does not show.
  describe('the history list the desk shows', () => {
    const ENTRY_TIME = '2026-12-01T10:30:00.000Z';
    const entryDate = new Date(ENTRY_TIME).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    const getHistory = jest.fn();
    let businessHistory: boolean;

    function page(nextCursor: string | null = 'cursor-2') {
      return {
        entries: [
          {
            id: 'entry-id-1',
            kind: 'swap',
            state: 'completed',
            time: ENTRY_TIME,
            legs: [
              { assetId: 'bitcoin:BTC', amount: '1', direction: 'out' },
              { assetId: 'ethereum:ETH', amount: '22', direction: 'in' },
            ],
            chainTxIds: [{ networkId: 'bitcoin', txId: 'f'.repeat(64) }],
          },
          {
            id: 'entry-id-2',
            kind: 'receive',
            state: 'pending',
            time: ENTRY_TIME,
            legs: [{ assetId: 'bitcoin:BTC', amount: '0.5', direction: 'in' }],
          },
        ],
        nextCursor,
      };
    }

    const MERGED_ROWS = [
      {
        type: 'swap',
        title: 'Swapped',
        ownTitle: false,
        date: entryDate,
        amount: '−1 BTC / +22 ETH',
        direction: 'out',
        fiatValue: '',
        pending: false,
      },
      {
        type: 'receive',
        title: 'Received',
        ownTitle: false,
        date: entryDate,
        amount: '+0.5 BTC',
        direction: 'in',
        fiatValue: '',
        pending: true,
        pendingLabel: 'Pending',
        // A blockchain transaction of the wallet keeps its chain icon in the offline copy.
        onchain: true,
      },
    ];

    const BITCOIN_HISTORY = {
      list: 'bitcoin',
      rows: [{ confirmed: true, time: 1764288000, netAmount: 15000, direction: 'incoming' }],
      truncated: false,
    };

    function kept(history: WalletDisplay['history']): WalletDisplay {
      return {
        v: DISPLAY_VERSION,
        accountId: 'account-1',
        syncedAt: SYNCED,
        currency: 'CHF',
        network: 'regtest',
        total: 12,
        testValue: true,
        holdings: undefined,
        holdingsMissing: true,
        history,
      };
    }

    beforeEach(() => {
      businessHistory = FeatureFlags.walletBusinessHistory;
      FeatureFlags.walletBusinessHistory = true;
      getHistory.mockReset();
      getHistory.mockResolvedValue(page());
      mockBusiness = {
        getHistory,
        getHistoryEntry: jest.fn(),
        getHistoryReceipt: jest.fn(),
        getCoinTrackingExport: jest.fn(),
      };
    });

    afterEach(() => {
      FeatureFlags.walletBusinessHistory = businessHistory;
      mockBusiness = undefined;
    });

    it('keeps the merged rows the history shows, without entry ids, and shows them offline read-only', async () => {
      open();
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.history?.list).toBe('merged'));
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      const copy = kept({ list: 'merged', rows: MERGED_ROWS, truncated: true } as WalletDisplay['history']);
      expect(getWalletDisplay()?.display).toStrictEqual(copy);
      expect(mockKeepDisplay).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'wallet-token' }), copy);
      // Nothing that opens an entry or names a transaction.
      const stored = JSON.stringify(getWalletDisplay()?.display);
      expect(stored).not.toContain('entry-id');
      expect(stored).not.toContain('f'.repeat(64));
      expect(screen.getByRole('button', { name: /Swapped/ })).toBeInTheDocument();

      setOnline(false);
      const desk = screen.getByTestId('passkey-offline-desk');
      expect(within(desk).getByText('Swapped')).toBeInTheDocument();
      expect(within(desk).getByText('−1 BTC / +22 ETH')).toBeInTheDocument();
      expect(within(desk).getByText('+0.5 BTC')).toBeInTheDocument();
      expect(within(desk).getByText('Pending')).toBeInTheDocument();
      // Not the Bitcoin list, which the wallet did not show; no row opens a page and no export is offered.
      expect(within(desk).queryByText('Received Bitcoin')).not.toBeInTheDocument();
      expect(within(desk).queryByRole('button', { name: /Swapped/ })).not.toBeInTheDocument();
      expect(within(desk).queryByRole('button', { name: /Export/ })).not.toBeInTheDocument();
    });

    it('keeps the merged rows of the last sync when a reload cannot reach wallet-api', async () => {
      open();
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.history?.list).toBe('merged'));
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      const copy = kept({ list: 'merged', rows: MERGED_ROWS, truncated: true } as WalletDisplay['history']);
      expect(getWalletDisplay()?.display).toStrictEqual(copy);
      rejectWalletApi();
      getHistory.mockRejectedValue(new Error('Failed to fetch'));
      const loads = getHistory.mock.calls.length;
      setOnline(false);
      setOnline(true);
      await waitFor(() => expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine()));
      // The merged history failed to reload meanwhile; the copy keeps its list of the last sync.
      await waitFor(() => expect(getHistory.mock.calls.length).toBeGreaterThan(loads));
      await act(async () => undefined);
      expect(getWalletDisplay()?.display).toStrictEqual(copy);
      expect(mockKeepDisplay).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'wallet-token' }), copy);
      expect(within(screen.getByTestId('passkey-offline-desk')).getByText('Swapped')).toBeInTheDocument();
    });

    it('keeps no history while the merged history failed, and shows none offline', async () => {
      getHistory.mockRejectedValue({ statusCode: 500, message: 'Internal' });
      open();
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      expect(screen.getByText('Could not load transactions.')).toBeInTheDocument();
      expect(getWalletDisplay()?.display).toStrictEqual(kept(undefined));
      setOnline(false);
      const desk = screen.getByTestId('passkey-offline-desk');
      expect(within(desk).getByText('Not available yet')).toBeInTheDocument();
      expect(within(desk).queryByText('Received Bitcoin')).not.toBeInTheDocument();
    });

    it('keeps no history while the first page of the merged history loads', async () => {
      getHistory.mockReturnValue(new Promise(() => undefined));
      open();
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      expect(getWalletDisplay()?.display).toStrictEqual(kept(undefined));
    });

    it('keeps the Bitcoin rows while wallet-api has the merged history off', async () => {
      getHistory.mockRejectedValue({
        statusCode: 403,
        code: 'WalletFeatureDisabled',
        message: 'WalletFeatureDisabled',
      });
      open();
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.history?.list).toBe('bitcoin'));
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      expect(getWalletDisplay()?.display).toStrictEqual(kept(BITCOIN_HISTORY as WalletDisplay['history']));
      setOnline(false);
      expect(within(screen.getByTestId('passkey-offline-desk')).getByText('Received Bitcoin')).toBeInTheDocument();
    });

    it('keeps the Bitcoin rows while the switch walletBusinessHistory is off', async () => {
      FeatureFlags.walletBusinessHistory = false;
      open();
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      expect(getHistory).not.toHaveBeenCalled();
      expect(getWalletDisplay()?.display).toStrictEqual(kept(BITCOIN_HISTORY as WalletDisplay['history']));
      setOnline(false);
      const desk = screen.getByTestId('passkey-offline-desk');
      expect(within(desk).getByText('Received Bitcoin')).toBeInTheDocument();
      expect(within(desk).queryByText('Swapped')).not.toBeInTheDocument();
    });

    it('keeps no merged rows of the session before for the next one', async () => {
      open();
      await renderDesk();
      await waitFor(() => expect(getWalletDisplay()?.display.history?.list).toBe('merged'));
      getHistory.mockReturnValue(new Promise(() => undefined));
      act(() => {
        setOpenPasskey(undefined);
      });
      open({ token: 'second-token' });
      await waitFor(() => expect(getWalletDisplay()?.token).toBe('second-token'));
      await waitFor(() => expect(getWalletDisplay()?.display.total).toBe(12));
      expect(getWalletDisplay()?.display.history).toBeUndefined();
    });
  });

  it('keeps nothing and shows the desk as before while the switch walletOfflineView is off', async () => {
    FeatureFlags.walletOfflineView = false;
    open();
    await renderDesk();
    expect(getWalletDisplay()).toBeUndefined();
    expect(mockKeepDisplay).not.toHaveBeenCalled();
    const loads = mockGetConfig.mock.calls.length;
    setOnline(false);
    expect(screen.queryByTestId('passkey-offline')).not.toBeInTheDocument();
    setOnline(true);
    await act(async () => undefined);
    expect(mockGetConfig.mock.calls.length).toBe(loads);
  });
});

describe('PasskeyOfflineDesk', () => {
  const row = { date: '12/1/2026', fiatValue: '' };
  const payout = { ...row, type: 'send', title: 'Bank payout', amount: '−10 CHF', direction: 'out' } as const;
  const deposit = { ...row, type: 'receive', title: 'Bank deposit', amount: '+10 CHF', direction: 'in' } as const;
  const legacy: WalletDisplay = {
    v: 2,
    accountId: 'account-1',
    syncedAt: SYNCED,
    currency: 'CHF',
    network: 'regtest',
    history: { list: 'merged', rows: [payout, deposit], truncated: false },
  };

  function renderHistory(copy: WalletDisplay, glass: boolean) {
    render(
      <GlassDesignContext.Provider value={glass ? { current: new Set<string>() } : null}>
        <PasskeyOfflineDesk display={copy} onHome={jest.fn()} onRetry={jest.fn()} onSignOut={jest.fn()} />
      </GlassDesignContext.Provider>,
    );
    return within(screen.getByRole('region', { name: 'History' }));
  }

  it.each([false, true])('accepts version 2 without title flags and shows the saved titles with glass %s', (glass) => {
    expect(isWalletDisplay(legacy)).toBe(true);
    const history = renderHistory(legacy, glass);
    expect(history.getByText('Bank payout')).not.toHaveClass('sr-only');
    expect(history.getByText('Bank deposit')).not.toHaveClass('sr-only');
    expect(history.queryByText('Send')).toBeNull();
    expect(history.queryByText('Receive')).toBeNull();
  });

  it('uses the saved title or the kind in glass history according to the flag written at sync', () => {
    const rows = displayBusinessRows([
      { ...payout, ownTitle: true },
      { ...deposit, title: 'Received', ownTitle: false },
    ]);
    const copy = display({ history: { list: 'merged', rows, truncated: false } });
    const history = renderHistory(copy, true);
    expect(history.getByText('Bank payout')).toHaveClass('text-dfxGray-800');
    expect(history.queryByText('Send')).toBeNull();
    expect(history.getByText('Receive')).toHaveClass('text-dfxGray-800');
    expect(history.getByText('Received')).toHaveClass('sr-only');
  });

  it('shows no row per network of a copy an earlier app kept, and the rest of that copy', () => {
    const row = (network: string, balance: string) => ({
      asset: { name: 'Bitcoin', network, symbol: 'BTC', decimals: 8 },
      network: { name: network },
      holding: { assetId: `${network}:BTC`, source: 'chain', balance, value: 12, state: 'synced' },
    });
    const old: WalletDisplay = { ...legacy, total: 24, assets: [row('Bitcoin', '15000'), row('Spark', '21000')] };
    expect(isWalletDisplay(old)).toBe(true);
    const history = renderHistory(old, false);
    expect(screen.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(screen.queryByTestId('passkey-asset-row')).not.toBeInTheDocument();
    expect(screen.queryByText(/BTC/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Total balance/ })).toHaveTextContent('24');
    expect(history.getByText('Bank payout')).toBeInTheDocument();
  });

  // A version 2 copy does not say whether Lightning was on, so its Bitcoin row, and a total that may be that account's
  // own, could be the balance of one network.
  it.each<[string, Partial<WalletDisplay>]>([
    ['the Bitcoin row, its value and the total of the account', { total: 90, bitcoin: { sats: '150000', fiat: 90 } }],
    ['the Bitcoin row without a value', { bitcoin: { sats: '150000' } }],
  ])('shows no amount of a version 2 copy with %s, and keeps its history', (_case, patch) => {
    const old: WalletDisplay = { ...legacy, ...patch };
    expect(isWalletDisplay(old)).toBe(true);
    const history = renderHistory(old, false);
    expect(screen.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(screen.getByRole('button', { name: /Total balance/ })).not.toHaveTextContent('90');
    expect(screen.queryByText(/\d BTC/)).not.toBeInTheDocument();
    expect(screen.queryByText(/90/)).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine());
    expect(history.getByText('Bank payout')).toBeInTheDocument();
  });

  it('shows no total of a version 2 copy that names nothing it belongs to', () => {
    renderHistory({ ...legacy, total: 90, testValue: true }, false);
    expect(screen.getByRole('button', { name: /Total balance/ })).not.toHaveTextContent('90');
    expect(screen.queryByTestId('passkey-assets-error')).not.toBeInTheDocument();
  });

  it('keeps the total and the balances by asset of a version 2 copy with holdings', () => {
    const holding = {
      asset: 'BTC',
      symbol: 'BTC',
      name: 'Bitcoin',
      decimals: 8,
      balance: '171000',
      value: 24,
      state: 'synced' as const,
    };
    renderHistory({ ...legacy, total: 24, holdings: [holding] }, false);
    expect(screen.getByRole('button', { name: /Total balance/ })).toHaveTextContent('24');
    expect(screen.getByTestId('passkey-asset-row')).toHaveTextContent('0.00171 BTC');
  });

  it('keeps the total of a version 2 copy whose holdings were missing', () => {
    renderHistory({ ...legacy, total: 24, holdingsMissing: true }, false);
    expect(screen.getByRole('button', { name: /Total balance/ })).toHaveTextContent('24');
    expect(screen.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
  });

  it('disables Try again while a load runs', () => {
    const onRetry = jest.fn();
    render(
      <PasskeyOfflineDesk
        display={display({ total: 5, testValue: true })}
        busy
        onHome={jest.fn()}
        onRetry={onRetry}
        onSignOut={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled();
    expect(screen.getByTestId('passkey-offline')).toHaveTextContent(offlineLine());
  });

  // An earlier app kept the amount of the Bitcoin account in a version 3 copy where the asset list was off. Its total is
  // the one that home showed.
  it('shows the total and the history, and not the Bitcoin row, of a version 3 copy of an earlier app', () => {
    const copy = display({ total: 24, bitcoin: { sats: '1000', fiat: 90 }, history: legacy.history });
    expect(isWalletDisplay(copy)).toBe(true);
    const history = renderHistory(copy, false);
    expect(screen.getByRole('button', { name: /Total balance/ })).toHaveTextContent('24');
    expect(screen.getByTestId('passkey-assets-error')).toHaveTextContent('Assets not available');
    expect(screen.queryByText(/\d BTC/)).not.toBeInTheDocument();
    expect(screen.queryByText(/90/)).not.toBeInTheDocument();
    expect(history.getByText('Bank payout')).toBeInTheDocument();
  });

  it('says nothing about the assets for a copy kept before their list had answered', () => {
    renderHistory(display({ total: 24 }), false);
    expect(screen.getByRole('button', { name: /Total balance/ })).toHaveTextContent('24');
    expect(screen.queryByTestId('passkey-assets-error')).not.toBeInTheDocument();
  });
});
