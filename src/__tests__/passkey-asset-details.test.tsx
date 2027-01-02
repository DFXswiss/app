const mockUseWalletApi = jest.fn();
const mockWalletSettings = jest.fn();
const mockOpenStream = jest.fn();
const mockReloadPrices = jest.fn();
const mockPriceReload = jest.fn();
const mockReloadBalances = jest.fn();
const mockBalanceReload = jest.fn();

jest.mock('../util/wallet-event-stream', () => ({
  ...jest.requireActual('../util/wallet-event-stream'),
  openWalletEventStream: (...args: unknown[]) => mockOpenStream(...args),
}));
jest.mock('@dfx.swiss/react', () => ({
  ...jest.requireActual('@dfx.swiss/react'),
  useWalletApi: (token?: string) => mockUseWalletApi(token),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));
// The display currency on wallet-api (switch walletDataCentral): GET /v1/wallet/settings of the wallet client.
// And the reloads of the prices and of the balances: POST and GET wallet/prices/reload and wallet/balances/reload.
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ walletSettings: (...args: unknown[]) => mockWalletSettings(...args) }),
  walletDataRoutes: () => ({
    reloadPrices: (...args: unknown[]) => mockReloadPrices(...args),
    priceReload: (...args: unknown[]) => mockPriceReload(...args),
    reloadBalances: (...args: unknown[]) => mockReloadBalances(...args),
    balanceReload: (...args: unknown[]) => mockBalanceReload(...args),
  }),
}));
// Opening a session keeps it for a reload (passkey-reload.ts, loaded through the wallet's lock): that is a write of the
// session and not of this page, so the module stays out and every write these tests see is one of the page.
jest.mock('../components/home/wallet/passkey-reload', () => ({
  forgetOpenPasskey: () => Promise.resolve(),
  forgetRestoredEntry: () => Promise.resolve(),
}));

import type {
  WalletAssetPosition,
  WalletAssetPrice,
  WalletAssetPriceHistory,
  WalletAssetRegistry,
} from '@dfx.swiss/react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import PasskeyAssetDetails, {
  CHART_NOT_CURRENT,
  COMPARE_BALANCE_FAILED,
  COMPARE_FAILED,
  COMPARING,
  COMPARING_BALANCE,
  LIVE_INTERRUPTED,
  OUTDATED_AFTER_MS,
  POSITION_UNAVAILABLE,
  TEST_COIN_HINT,
  UPDATE_MISSING,
} from '../components/home/wallet/passkey-asset-details';
import type { AssetApi } from '../components/home/wallet/passkey-asset-price';
import { PASSKEY_ERROR_SESSION } from '../components/home/wallet/passkey-error-text';
import { PRICES_NOT_CURRENT } from '../components/home/wallet/passkey-fiat-value';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import {
  LIVE_BACKOFF_MAX_MS,
  LIVE_BACKOFF_MIN_MS,
  LIVE_DEBOUNCE_MS,
  publishAssetChange,
  publishLiveVersion,
  startLiveUpdates,
} from '../components/home/wallet/passkey-live';
import { OFFLINE_HINT } from '../components/home/wallet/passkey-offline';
import {
  BALANCE_NOT_CURRENT,
  clearPortfolioCache,
  writeRegistryCache,
} from '../components/home/wallet/passkey-portfolio';
import { noteWalletCurrency, WALLET_CURRENCY_KEY } from '../components/home/wallet/passkey-price';
import { getOpenPasskey, setOpenPasskey } from '../components/home/wallet/passkey-session';
import { FeatureFlags } from '../config/feature-flags';
import { WalletStreamRefused } from '../util/wallet-event-stream';

const SOURCE_TIME = '2026-12-29T10:00:00.000Z';
const SYNCED_AT = '2026-12-29T10:05:00.000Z';
const shown = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

const registry = {
  networks: [
    { id: 'bitcoin', name: 'Bitcoin' },
    { id: 'spark', name: 'Spark' },
  ],
  assets: [{ id: 'bitcoin:BTC', asset: 'BTC', name: 'Bitcoin', symbol: 'BTC', decimals: 8 }],
} as unknown as WalletAssetRegistry;

const price: WalletAssetPrice = {
  asset: 'BTC',
  state: 'known',
  reason: null,
  source: 'market',
  chf: 80000,
  eur: 85000,
  usd: 95000,
  contractPrice: null,
  sourceTime: SOURCE_TIME,
  syncedAt: SYNCED_AT,
  simulated: false,
  testValue: false,
};

// The figures of the answers do not add up on purpose: the page shows what wallet-api says and computes nothing.
const history: WalletAssetPriceHistory = {
  asset: 'BTC',
  currency: 'chf',
  period: '1w',
  state: 'known',
  reason: null,
  source: 'market',
  points: [
    { time: 1_780_000_000, price: 70000 },
    { time: 1_780_600_000, price: 80000 },
  ],
  change: { absolute: 70.2, percent: 3.04, from: 1_780_000_000, to: 1_780_600_000, wholePeriod: true },
  simulated: false,
  testValue: false,
};

const position: WalletAssetPosition = {
  asset: 'BTC',
  currency: 'chf',
  state: 'synced',
  decimals: 8,
  amount: '150000000',
  value: 1234.5,
  networks: [
    { network: 'bitcoin', amount: '100000000', decimals: 8, value: 1000, share: 61, state: 'synced' },
    { network: 'spark', amount: '2000', decimals: 3, value: 200, share: 38.5, state: 'synced' },
  ],
  price: { state: 'known', reason: null, source: 'market', price: 80000, sourceTime: SOURCE_TIME, change: null },
  syncedAt: SYNCED_AT,
  simulated: false,
  testValue: false,
};

const MISSING_ROUTE = { statusCode: 404, message: 'Cannot GET /v1/wallet/assets/BTC/position' };
const DISABLED = { statusCode: 403, code: 'WalletFeatureDisabled', message: 'WalletFeatureDisabled' };
const UNKNOWN_ASSET = { statusCode: 404, code: 'AssetNotFound', message: 'AssetNotFound' };
const BROKEN = { statusCode: 500, message: 'Internal server error' };
const SESSION_ENDED = { statusCode: 401, code: 'SessionRequired', message: 'SessionRequired' };

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function client(patch: Partial<AssetApi> = {}): jest.Mocked<AssetApi> {
  const api = {
    getAssetPrice: jest.fn().mockResolvedValue(price),
    getAssetPriceHistory: jest.fn().mockResolvedValue(history),
    getAssetPosition: jest.fn().mockResolvedValue(position),
    getAssets: jest.fn().mockResolvedValue(registry),
    ...patch,
  } as jest.Mocked<AssetApi>;
  mockUseWalletApi.mockReturnValue(api);
  return api;
}

const answers = <T,>(value: T) => jest.fn().mockResolvedValue(value);
const fails = (error: unknown) => jest.fn().mockRejectedValue(error);
const onBack = jest.fn();

async function settle(): Promise<void> {
  await act(async () => undefined);
}

async function show(asset = 'BTC', glass = false) {
  const view = render(
    <GlassDesignContext.Provider value={glass ? { current: new Set<string>() } : null}>
      <PasskeyAssetDetails asset={asset} token="wallet-token" onBack={onBack} />
    </GlassDesignContext.Provider>,
  );
  await settle();
  return view;
}

const priceText = () => screen.getByTestId('passkey-asset-price');
const priceNotes = () => screen.getByTestId('passkey-asset-price-notes');
const positionSection = () => screen.getByTestId('passkey-asset-position');
const fact = (label: string) => within(positionSection()).getByText(label, { selector: 'dt' }).nextElementSibling;

function goOnline(online: boolean): void {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
  act(() => {
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  });
}

const dataCentral = FeatureFlags.walletDataCentral;

beforeEach(() => {
  FeatureFlags.walletDataCentral = false;
  localStorage.removeItem(WALLET_CURRENCY_KEY);
  mockWalletSettings.mockReset();
  // A wallet-api without the two reloads, as before them: the cases of each reload set their own.
  mockReloadPrices.mockReset().mockRejectedValue({ statusCode: 404, message: 'Cannot POST /v1/wallet/prices/reload' });
  mockPriceReload.mockReset().mockResolvedValue({ requestedAt: null, doneAt: null });
  mockReloadBalances
    .mockReset()
    .mockRejectedValue({ statusCode: 404, message: 'Cannot POST /v1/wallet/balances/reload' });
  mockBalanceReload.mockReset().mockResolvedValue({ requestedAt: null, doneAt: null });
  onBack.mockReset();
  setOpenPasskey({ token: 'wallet-token', bitcoinNetwork: 'mainnet' });
});

afterEach(async () => {
  // A case that ends with a click or with the connection coming back has asked wallet-api once more: the answer arrives
  // while the page still shows, so it is awaited here and not left to land outside of act.
  await settle();
  cleanup();
  FeatureFlags.walletDataCentral = dataCentral;
  setOpenPasskey(undefined);
  clearPortfolioCache();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

describe('the price of an asset', () => {
  it('shows the price of wallet-api with its source and its time', async () => {
    const api = client();
    await show();
    expect(mockUseWalletApi).toHaveBeenCalledWith('wallet-token');
    expect(api.getAssetPrice).toHaveBeenCalledWith('BTC');
    expect(screen.getByRole('heading', { level: 1, name: 'Bitcoin' })).toHaveFocus();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(priceText()).toHaveAttribute('data-state', 'known');
    expect(priceNotes()).toHaveTextContent(/^Market price/);
    expect(priceNotes()).toHaveTextContent(`Price of ${shown(SOURCE_TIME)}`);
    expect(screen.queryByTestId('passkey-test-value')).not.toBeInTheDocument();
  });

  it('names the contract as the source and shows the price the contract states', async () => {
    client({
      getAssetPrice: answers({ ...price, source: 'contract', contractPrice: { price: '1.0523', asset: 'ZCHF' } }),
    });
    await show();
    expect(priceNotes()).toHaveTextContent('Price of the asset contract');
    expect(priceNotes()).toHaveTextContent('The contract of the asset states 1.0523 ZCHF.');
    expect(priceNotes()).not.toHaveTextContent('Market price');
  });

  it.each([
    ['no_source', 'There is no price source for this asset.'],
    ['not_synced', 'The price of this asset has not been synchronized yet.'],
    ['outdated', 'The last known price is too old to be shown.'],
    ['quote_unknown', 'The price of this asset is not known in CHF, EUR or USD.'],
    ['simulated', 'Only a simulated price exists for this asset, so none is shown.'],
    ['of_tomorrow', 'The price of this asset is not known in CHF.'],
  ])('says that the price is not known (%s), never zero', async (reason, text) => {
    client({
      getAssetPrice: answers({
        ...price,
        state: 'unknown',
        reason,
        source: reason === 'no_source' ? null : 'market',
        chf: null,
        eur: null,
        usd: null,
        sourceTime: null,
        testValue: true,
      }),
    });
    await show();
    expect(priceText()).toHaveTextContent(/^Price not known$/);
    expect(priceText()).toHaveAttribute('data-state', 'unknown');
    expect(priceNotes()).toHaveTextContent(text);
    expect(screen.queryByTestId('passkey-test-value')).not.toBeInTheDocument();
  });

  it('keeps the price the contract states while its value in the currency is not known', async () => {
    client({
      getAssetPrice: answers({
        ...price,
        state: 'unknown',
        reason: 'quote_unknown',
        source: 'contract',
        chf: null,
        contractPrice: { price: '1.0523', asset: 'ZCHF' },
      }),
    });
    await show();
    expect(priceText()).toHaveTextContent(/^Price not known$/);
    expect(priceNotes()).toHaveTextContent('The contract of the asset states 1.0523 ZCHF.');
  });

  it('says that a known price is missing in the chosen currency alone', async () => {
    client({ getAssetPrice: answers({ ...price, chf: null }) });
    await show();
    expect(priceText()).toHaveTextContent(/^Price not known$/);
    expect(priceNotes()).toHaveTextContent(/^The price of this asset is not known in CHF\.$/);
  });

  it('marks a price that is not current, with and without its time', async () => {
    client({ getAssetPrice: answers({ ...price, state: 'stale' }) });
    const dated = await show();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(priceNotes()).toHaveTextContent(`Not current: price of ${shown(SOURCE_TIME)}`);
    dated.unmount();

    client({ getAssetPrice: answers({ ...price, state: 'stale', source: null, sourceTime: null }) });
    await show();
    expect(priceNotes()).toHaveTextContent(/^Prices are not current\.$/);
  });

  it('marks a simulated price and the price of a test coin', async () => {
    client({
      getAssetPrice: answers({ ...price, asset: 'test:BTC', simulated: true, testValue: true, sourceTime: null }),
    });
    await show('test:BTC');
    expect(priceNotes()).toHaveTextContent('Simulated price');
    expect(screen.getByTestId('passkey-test-value')).toHaveTextContent(TEST_COIN_HINT);
    // The registry does not list the key: the page shows the key itself.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('test:BTC');
  });

  it('says that the wallet does not know the asset, without a price or a position', async () => {
    client({
      getAssetPrice: fails(UNKNOWN_ASSET),
      getAssetPriceHistory: fails(UNKNOWN_ASSET),
      getAssetPosition: fails(UNKNOWN_ASSET),
    });
    await show('XYZ');
    expect(screen.getByRole('alert')).toHaveTextContent('The wallet does not know this asset.');
    expect(screen.queryByTestId('passkey-asset-position')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-asset-chart-error')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['does not serve it yet', MISSING_ROUTE],
    ['has it switched off', DISABLED],
  ])('says that the price is not available while wallet-api %s', async (_label, error) => {
    client({ getAssetPrice: fails(error), getAssetPriceHistory: fails(error) });
    await show();
    // A missing route is no error: it is said, but not as an alert.
    expect(screen.getByRole('status')).toHaveTextContent('The price is not available yet.');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-asset-chart-error')).toHaveTextContent('Chart not available');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    // The position stands for itself.
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
  });

  it('reads the price again with Try again', async () => {
    const getAssetPrice = jest.fn().mockRejectedValueOnce(BROKEN).mockResolvedValue(price);
    client({ getAssetPrice });
    await show();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the price.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByTestId('passkey-asset-price-skeleton')).toHaveAttribute('aria-busy', 'true');
    await settle();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(getAssetPrice).toHaveBeenCalledTimes(2);
  });

  it('takes the names the desk has read and does not ask for them again', async () => {
    writeRegistryCache(registry);
    const api = client();
    await show();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Bitcoin');
    expect(screen.getAllByTestId('passkey-asset-network')[1]).toHaveTextContent('Spark');
    act(() => publishLiveVersion());
    await settle();
    expect(api.getAssetPrice).toHaveBeenCalledTimes(2);
    expect(api.getAssets).not.toHaveBeenCalled();
  });

  it('asks once for the names where the list the desk has read does not have the asset', async () => {
    const older = { ...registry, assets: registry.assets.filter((item) => item.asset !== 'BTC') };
    writeRegistryCache(older);
    const api = client();
    const view = await show();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Bitcoin');
    expect(api.getAssets).toHaveBeenCalledTimes(1);
    view.unmount();

    // wallet-api does not list it either: the page keeps the key and does not ask again with each refresh.
    const unlisted = client({ getAssets: jest.fn().mockResolvedValue(older) });
    await show();
    act(() => publishLiveVersion());
    await settle();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('BTC');
    expect(unlisted.getAssetPrice).toHaveBeenCalledTimes(2);
    expect(unlisted.getAssets).toHaveBeenCalledTimes(1);
  });

  it('shows the names by their keys while the registry cannot be read', async () => {
    client({ getAssets: fails(BROKEN) });
    await show();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('BTC');
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(screen.getAllByTestId('passkey-asset-network')[0]).toHaveTextContent('bitcoin');
  });
});

describe('the chart and the change of the price', () => {
  it('shows the change wallet-api computed over the shown period', async () => {
    const api = client();
    await show();
    expect(api.getAssetPriceHistory).toHaveBeenCalledWith('BTC', 'chf', '1w');
    expect(screen.getByTestId('passkey-asset-change')).toHaveTextContent('Price change 1W: +CHF 70.20 (+3.04 %)');
    expect(screen.getByTestId('passkey-asset-change')).not.toHaveTextContent('The price history starts');
    expect(screen.getByRole('img')).toHaveAccessibleName('Price over 1W: from CHF 70,000.00 to CHF 80,000.00.');
  });

  it('reads another period and never shows the change of the one before under it', async () => {
    const api = client();
    await show();
    const year = deferred<WalletAssetPriceHistory>();
    api.getAssetPriceHistory.mockReturnValue(year.promise);
    fireEvent.click(screen.getByRole('button', { name: '1Y' }));
    await settle();
    expect(api.getAssetPriceHistory).toHaveBeenLastCalledWith('BTC', 'chf', '1y');
    expect(screen.queryByTestId('passkey-asset-change')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-asset-chart-skeleton')).toBeInTheDocument();
    // The price and the position stay as they are.
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(api.getAssetPosition).toHaveBeenCalledTimes(1);

    const from = new Date(2026, 5, 3, 12).getTime() / 1000;
    await act(async () =>
      year.resolve({
        ...history,
        period: '1y',
        change: { absolute: -5, percent: -0.5, from, to: from + 1, wholePeriod: false },
      }),
    );
    const change = screen.getByTestId('passkey-asset-change');
    expect(change).toHaveTextContent('Price change 1Y: −CHF 5.00 (−0.50 %)');
    expect(change).toHaveTextContent('The price history starts on Jun 3, 2026.');
  });

  // All is the whole history, however short: wallet-api always answers it as the whole period.
  it('shows the change over the whole history', async () => {
    const api = client();
    await show();
    api.getAssetPriceHistory.mockResolvedValue({ ...history, period: 'all' });
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await settle();
    expect(api.getAssetPriceHistory).toHaveBeenLastCalledWith('BTC', 'chf', 'all');
    const change = screen.getByTestId('passkey-asset-change');
    expect(change).toHaveTextContent('Price change All: +CHF 70.20 (+3.04 %)');
    expect(change).not.toHaveTextContent('The price history starts');
  });

  it('drops the late answer of a period that is no longer shown', async () => {
    const api = client();
    const week = deferred<WalletAssetPriceHistory>();
    api.getAssetPriceHistory.mockReturnValueOnce(week.promise);
    await show();
    fireEvent.click(screen.getByRole('button', { name: '1M' }));
    await settle();
    expect(screen.getByTestId('passkey-asset-change')).toHaveTextContent('Price change 1M: +CHF 70.20 (+3.04 %)');
    await act(async () =>
      week.resolve({ ...history, change: { absolute: 1, percent: 1, from: 1, to: 2, wholePeriod: true } }),
    );
    expect(screen.getByTestId('passkey-asset-change')).toHaveTextContent('Price change 1M: +CHF 70.20 (+3.04 %)');
  });

  it('says that a change is not known, and shows none without a point', async () => {
    client({ getAssetPriceHistory: answers({ ...history, change: null }) });
    const single = await show();
    expect(screen.getByTestId('passkey-asset-change')).toHaveTextContent(/^Price change 1W: not known$/);
    single.unmount();

    client({
      getAssetPriceHistory: answers({ ...history, state: 'unknown', reason: 'no_source', points: [], change: null }),
    });
    await show();
    expect(screen.queryByTestId('passkey-asset-change')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-asset-chart-empty')).toHaveTextContent('No price history');
  });

  it('reads the chart again with Try again', async () => {
    client({ getAssetPriceHistory: jest.fn().mockRejectedValueOnce(BROKEN).mockResolvedValue(history) });
    await show();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    const error = screen.getByTestId('passkey-asset-chart-error');
    fireEvent.click(within(error).getByRole('button', { name: 'Try again' }));
    await settle();
    expect(screen.getByRole('img')).toBeInTheDocument();
  });
});

describe('the position of the customer', () => {
  it('shows the amount, the value and the share per network as wallet-api answers them', async () => {
    const api = client();
    await show();
    expect(api.getAssetPosition).toHaveBeenCalledWith('BTC', 'chf', '1w');
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
    expect(fact('Value')).toHaveTextContent('CHF 1,234.50');
    const [bitcoin, spark] = screen.getAllByTestId('passkey-asset-network');
    expect(bitcoin).toHaveAttribute('data-network', 'bitcoin');
    expect(bitcoin).toHaveTextContent('Bitcoin61.00 %1 BTCCHF 1,000.00');
    expect(spark).toHaveTextContent('Spark38.50 %2 BTCCHF 200.00');
    expect(screen.queryByTestId('passkey-asset-position-note')).not.toBeInTheDocument();
    // No profit or loss: the wallet has no data for it.
    expect(document.body).not.toHaveTextContent(/profit|loss/i);
  });

  it.each([
    ['does not serve the route yet', () => fails(MISSING_ROUTE)],
    ['has the feature switched off', () => fails(DISABLED)],
    // The position alone does not know the asset: price and chart stay.
    ['knows no position of the asset', () => fails(UNKNOWN_ASSET)],
    [
      'has no balance at the moment',
      () => answers({ ...position, state: 'unavailable', amount: null, value: null, networks: [] }),
    ],
  ])('says that the position is not available while wallet-api %s, never zero', async (_label, getAssetPosition) => {
    client({ getAssetPosition: getAssetPosition() });
    await show();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(screen.getByRole('img')).toBeInTheDocument();
    expect(within(positionSection()).getByRole('status')).toHaveTextContent(POSITION_UNAVAILABLE);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(positionSection()).not.toHaveTextContent(/\d/);
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('shows a value below a cent by its significant digits, never as zero', async () => {
    client({
      getAssetPosition: answers({
        ...position,
        value: 0.0004,
        networks: [
          { ...position.networks[0], value: 0.000312 },
          { ...position.networks[1], value: 0.000088 },
        ],
      }),
    });
    await show();
    expect(fact('Value')).toHaveTextContent('CHF 0.00040');
    const [bitcoin, spark] = screen.getAllByTestId('passkey-asset-network');
    expect(bitcoin).toHaveTextContent('CHF 0.000312');
    expect(spark).toHaveTextContent('CHF 0.000088');
  });

  it.each([
    ['no_source', null],
    ['not_synced', 'market'],
    ['outdated', 'market'],
  ])('shows an amount without a value as such, never as zero (%s)', async (reason, source) => {
    client({
      getAssetPosition: answers({
        ...position,
        value: null,
        price: { ...position.price, state: 'unknown', reason, source, price: null },
        simulated: true,
        networks: [{ ...position.networks[0], value: null, share: 100 }],
      }),
    });
    await show();
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
    expect(fact('Value')).toHaveTextContent('Value not known');
    expect(screen.getByTestId('passkey-asset-network')).toHaveTextContent('Bitcoin100.00 %1 BTCValue not known');
    expect(screen.queryByTestId('passkey-asset-position-note')).not.toBeInTheDocument();
  });

  it('says that an amount is still synchronized, in all and on one network', async () => {
    client({
      getAssetPosition: answers({
        ...position,
        state: 'syncing',
        amount: null,
        value: null,
        syncedAt: null,
        networks: [{ ...position.networks[0], amount: null, value: null, share: null, state: 'syncing' }],
      }),
    });
    await show();
    expect(fact('Balance')).toHaveTextContent('Syncing…');
    expect(fact('Value')).toHaveTextContent('Syncing…');
    expect(screen.getByTestId('passkey-asset-network')).toHaveTextContent(/^BitcoinSyncing…$/);
  });

  it('marks a balance, a price and a network that are not current, a simulated price and a test coin', async () => {
    client({
      getAssetPosition: answers({
        ...position,
        state: 'stale',
        price: { ...position.price, state: 'stale' },
        simulated: true,
        testValue: true,
        networks: [{ ...position.networks[0], state: 'stale' }],
      }),
    });
    await show();
    expect(screen.getByTestId('passkey-asset-position-note')).toHaveTextContent(
      `Not current: last synchronized ${shown(SYNCED_AT)}. Prices are not current. Valued at a simulated price. ${TEST_COIN_HINT}`,
    );
    expect(screen.getByTestId('passkey-asset-network')).toHaveTextContent(/Not current$/);
  });

  it.each([
    ['simulated', { simulated: true }, 'Valued at a simulated price.'],
    ['not current', { price: { ...position.price, state: 'stale' as const } }, PRICES_NOT_CURRENT],
  ])('says that the value of one network is %s also while the total is not known', async (_label, patch, note) => {
    const [bitcoin, spark] = position.networks;
    client({
      getAssetPosition: answers({ ...position, ...patch, value: null, networks: [bitcoin, { ...spark, value: null }] }),
    });
    const partly = await show();
    expect(fact('Value')).toHaveTextContent('Value not known');
    expect(screen.getAllByTestId('passkey-asset-network')[0]).toHaveTextContent('CHF 1,000.00');
    expect(screen.getByTestId('passkey-asset-position-note').textContent).toBe(note);
    partly.unmount();

    // Without any value there is nothing to warn about.
    client({
      getAssetPosition: answers({ ...position, ...patch, value: null, networks: [{ ...bitcoin, value: null }] }),
    });
    await show();
    expect(screen.queryByTestId('passkey-asset-position-note')).not.toBeInTheDocument();
  });

  it('names only what applies: a balance that is not current, without a word about a test coin', async () => {
    client({ getAssetPosition: answers({ ...position, state: 'stale' }) });
    await show();
    expect(screen.getByTestId('passkey-asset-position-note').textContent).toBe(
      `Not current: last synchronized ${shown(SYNCED_AT)}.`,
    );
  });

  it('marks a balance that is not current also without the time of its synchronization', async () => {
    client({ getAssetPosition: answers({ ...position, state: 'stale', syncedAt: null }) });
    await show();
    expect(screen.getByTestId('passkey-asset-position-note').textContent).toBe('The balance is not current.');
  });

  it('shows a customer without the asset the zero wallet-api answers, and no list of networks', async () => {
    client({ getAssetPosition: answers({ ...position, amount: '0', value: 0, networks: [] }) });
    await show();
    expect(fact('Balance')).toHaveTextContent('0 BTC');
    expect(fact('Value')).toHaveTextContent('CHF 0.00');
    expect(screen.queryByText('Share per network')).not.toBeInTheDocument();
  });

  // wallet-api lists an asset for prices that its registry does not hold: the price route answers, the position route
  // answers 404 AssetNotFound. Only the price decides whether the wallet knows the asset.
  it('says that a position answering AssetNotFound is not available while the price is known', async () => {
    client({ getAssetPosition: fails(UNKNOWN_ASSET) });
    await show();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(screen.getByTestId('passkey-asset-change')).toHaveTextContent('Price change 1W: +CHF 70.20 (+3.04 %)');
    expect(within(positionSection()).getByRole('status')).toHaveTextContent(POSITION_UNAVAILABLE);
    // No error and no zero: nothing to try again, and the page does not say that the wallet does not know the asset.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('The wallet does not know this asset.');
    expect(within(positionSection()).queryByText('Balance')).not.toBeInTheDocument();
  });

  it('reads the position again with Try again', async () => {
    client({ getAssetPosition: jest.fn().mockRejectedValueOnce(BROKEN).mockResolvedValue(position) });
    await show();
    expect(within(positionSection()).getByRole('alert')).toHaveTextContent('Could not load your position.');
    fireEvent.click(within(positionSection()).getByRole('button', { name: 'Try again' }));
    expect(screen.getByTestId('passkey-asset-position-skeleton')).toHaveAttribute('aria-busy', 'true');
    await settle();
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
  });
});

describe('the display currency', () => {
  it('reads everything in the currency chosen on this device', async () => {
    localStorage.setItem(WALLET_CURRENCY_KEY, 'EUR');
    const api = client();
    await show();
    expect(priceText()).toHaveTextContent('€ 85,000.00');
    expect(api.getAssetPriceHistory).toHaveBeenCalledWith('BTC', 'eur', '1w');
    expect(api.getAssetPosition).toHaveBeenCalledWith('BTC', 'eur', '1w');
  });

  // Opened by its address, also after a reload of the browser: nothing on the device knows the currency of the account.
  // No read waits for the settings (REVIEW.md names a request chain a defect): all start when the page opens.
  it('asks for everything beside the settings, and shows no figure before they name the currency', async () => {
    FeatureFlags.walletDataCentral = true;
    const settings = deferred<{ currency: string }>();
    mockWalletSettings.mockReturnValue(settings.promise);
    const api = client();
    await show();
    expect(mockWalletSettings).toHaveBeenCalledTimes(1);
    expect(api.getAssetPrice).toHaveBeenCalledTimes(1);
    expect(api.getAssetPriceHistory.mock.calls).toEqual([['BTC', 'chf', '1w']]);
    expect(api.getAssetPosition.mock.calls).toEqual([['BTC', 'chf', '1w']]);
    // Their answers are in, but the currency of the account is not: the page still shows that it loads.
    expect(screen.getByTestId('passkey-asset-price-skeleton')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-asset-chart-skeleton')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-asset-position-skeleton')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('CHF');

    // The account keeps CHF: what was asked for shows, and nothing is asked again.
    await act(async () => settings.resolve({ currency: 'CHF' }));
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(screen.getByTestId('passkey-asset-change')).toHaveTextContent('Price change 1W: +CHF 70.20 (+3.04 %)');
    expect(fact('Value')).toHaveTextContent('CHF 1,234.50');
    expect(api.getAssetPriceHistory).toHaveBeenCalledTimes(1);
    expect(api.getAssetPosition).toHaveBeenCalledTimes(1);
    expect(api.getAssetPrice).toHaveBeenCalledTimes(1);
  });

  it('asks once more where the currency of the account is not CHF, and never shows the CHF answers', async () => {
    FeatureFlags.walletDataCentral = true;
    const settings = deferred<{ currency: string }>();
    mockWalletSettings.mockReturnValue(settings.promise);
    const dollars = deferred<WalletAssetPosition>();
    const api = client();
    await show();
    api.getAssetPosition.mockReturnValueOnce(dollars.promise);
    await act(async () => settings.resolve({ currency: 'USD' }));
    // The price names all three currencies and is not asked again.
    expect(priceText()).toHaveTextContent('$ 95,000.00');
    expect(api.getAssetPrice).toHaveBeenCalledTimes(1);
    expect(api.getAssetPriceHistory.mock.calls).toEqual([
      ['BTC', 'chf', '1w'],
      ['BTC', 'usd', '1w'],
    ]);
    expect(api.getAssetPosition.mock.calls).toEqual([
      ['BTC', 'chf', '1w'],
      ['BTC', 'usd', '1w'],
    ]);
    // The position in CHF was answered long ago and is not shown under the other currency.
    expect(screen.getByTestId('passkey-asset-position-skeleton')).toBeInTheDocument();
    expect(positionSection()).not.toHaveTextContent('1,234.50');
    await act(async () => dollars.resolve({ ...position, currency: 'usd', value: 1500 }));
    expect(fact('Value')).toHaveTextContent('$ 1,500.00');
  });

  it('shows the end of the session found by a read that did not wait for the settings', async () => {
    FeatureFlags.walletDataCentral = true;
    mockWalletSettings.mockReturnValue(deferred<{ currency: string }>().promise);
    client({ getAssetPosition: fails(SESSION_ENDED) });
    await show();
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_SESSION);
    expect(screen.queryByTestId('passkey-asset-price-skeleton')).not.toBeInTheDocument();
  });

  it('asks for everything at once in the currency known for the session, and follows a change of it', async () => {
    FeatureFlags.walletDataCentral = true;
    noteWalletCurrency('wallet-token', 'EUR');
    const settings = deferred<{ currency: string }>();
    mockWalletSettings.mockReturnValue(settings.promise);
    const api = client();
    await show();
    expect(api.getAssetPriceHistory).toHaveBeenCalledWith('BTC', 'eur', '1w');
    expect(api.getAssetPosition).toHaveBeenCalledWith('BTC', 'eur', '1w');
    expect(priceText()).toHaveTextContent('€ 85,000.00');
    // The currency is known: opening the page does not ask for it again.
    expect(mockWalletSettings).not.toHaveBeenCalled();

    // Another device changed it: the next refresh asks.
    act(() => publishLiveVersion());
    expect(mockWalletSettings).toHaveBeenCalledTimes(1);
    await act(async () => settings.resolve({ currency: 'USD' }));
    expect(priceText()).toHaveTextContent('$ 95,000.00');
    expect(api.getAssetPriceHistory).toHaveBeenLastCalledWith('BTC', 'usd', '1w');
    expect(api.getAssetPosition).toHaveBeenLastCalledWith('BTC', 'usd', '1w');
  });

  it('keeps the known currency when the settings cannot be read, else shows CHF', async () => {
    FeatureFlags.walletDataCentral = true;
    mockWalletSettings.mockRejectedValue(BROKEN);
    client();
    const unknown = await show();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    unknown.unmount();

    noteWalletCurrency('wallet-token', 'EUR');
    await show();
    act(() => publishLiveVersion());
    await settle();
    expect(mockWalletSettings).toHaveBeenCalledTimes(2);
    expect(priceText()).toHaveTextContent('€ 85,000.00');
  });

  it('shows CHF without a session to ask for', async () => {
    FeatureFlags.walletDataCentral = true;
    setOpenPasskey(undefined);
    client();
    await show();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(mockWalletSettings).not.toHaveBeenCalled();
  });
});

describe('the page of an open wallet', () => {
  it('reads beside the gate that decides whether it shows, and takes the focus once it does', async () => {
    const api = client();
    const page = (open: boolean) => (
      <PasskeyAssetDetails
        asset="BTC"
        token="wallet-token"
        onBack={onBack}
        gate={(details) => (open ? details : <p>not decided yet</p>)}
      />
    );
    const view = render(page(false));
    await settle();
    expect(screen.getByText('not decided yet')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    for (const read of Object.values(api)) expect(read).toHaveBeenCalledTimes(1);

    view.rerender(page(true));
    expect(screen.getByRole('heading', { level: 1, name: 'Bitcoin' })).toHaveFocus();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
    for (const read of Object.values(api)) expect(read).toHaveBeenCalledTimes(1);
  });

  it('reads everything again in the background with a live event', async () => {
    const api = client();
    await show();
    api.getAssetPrice.mockResolvedValue({ ...price, chf: 81000 });
    act(() => publishLiveVersion());
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    await settle();
    expect(priceText()).toHaveTextContent('CHF 81,000.00');
    expect(api.getAssetPriceHistory).toHaveBeenCalledTimes(2);
    expect(api.getAssetPosition).toHaveBeenCalledTimes(2);
  });

  it('reads the price and the position again with news of its price, and the chart with news of its history', async () => {
    const api = client();
    await show();
    const reads = () =>
      [api.getAssetPrice, api.getAssetPriceHistory, api.getAssetPosition].map((read) => read.mock.calls.length);
    expect(reads()).toEqual([1, 1, 1]);

    api.getAssetPrice.mockResolvedValue({ ...price, chf: 81000 });
    api.getAssetPosition.mockResolvedValue({ ...position, value: 1250 });
    act(() => publishAssetChange('BTC', 'price'));
    // In the background: what the page shows stays until the answer is in.
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    await settle();
    expect(priceText()).toHaveTextContent('CHF 81,000.00');
    expect(fact('Value')).toHaveTextContent('CHF 1,250.00');
    expect(reads()).toEqual([2, 1, 2]);

    api.getAssetPriceHistory.mockResolvedValue({
      ...history,
      change: { absolute: 90, percent: 4, from: 1_780_000_000, to: 1_780_600_000, wholePeriod: true },
    });
    act(() => publishAssetChange('BTC', 'history'));
    await settle();
    expect(screen.getByTestId('passkey-asset-change')).toHaveTextContent('(+4.00 %)');
    expect(reads()).toEqual([2, 2, 2]);

    // News of another asset is none of this page.
    act(() => publishAssetChange('ETH', 'price'));
    act(() => publishAssetChange('ETH', 'history'));
    await settle();
    expect(reads()).toEqual([2, 2, 2]);
  });

  it('asks nothing for news of its asset while the browser is offline', async () => {
    const api = client();
    await show();
    goOnline(false);
    act(() => publishAssetChange('BTC', 'price'));
    await settle();
    expect(api.getAssetPrice).toHaveBeenCalledTimes(1);
    goOnline(true);
    await settle();
    expect(api.getAssetPrice).toHaveBeenCalledTimes(2);
  });

  const PRICE_MARK = `${PRICES_NOT_CURRENT} ${UPDATE_MISSING}`;
  const CHART_MARK = `${CHART_NOT_CURRENT} ${UPDATE_MISSING}`;
  const POSITION_MARK = `${BALANCE_NOT_CURRENT} ${UPDATE_MISSING}`;
  const marks = () =>
    screen.queryAllByTestId('passkey-asset-outdated').map((mark) => within(mark).getByRole('status').textContent);
  const failing = [
    ['price', 'getAssetPrice', PRICE_MARK],
    ['chart', 'getAssetPriceHistory', CHART_MARK],
    ['position', 'getAssetPosition', POSITION_MARK],
  ] as const;

  it('keeps what it shows when every read in the background fails, each part marked as not current', async () => {
    const api = client();
    await show();
    expect(marks()).toEqual([]);
    for (const [, call] of failing) api[call].mockRejectedValue(BROKEN);
    act(() => publishLiveVersion());
    await settle();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(priceNotes()).toHaveTextContent(shown(SOURCE_TIME));
    expect(screen.getByRole('img')).toBeInTheDocument();
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
    expect(marks()).toEqual([PRICE_MARK, CHART_MARK, POSITION_MARK]);
  });

  it.each(failing)(
    'marks the %s alone when only its read fails, until a later one succeeds',
    async (_part, call, mark) => {
      const api = client();
      await show();
      api[call].mockRejectedValueOnce(BROKEN).mockRejectedValueOnce(BROKEN);
      act(() => publishLiveVersion());
      await settle();
      expect(marks()).toEqual([mark]);
      expect(positionSection().contains(screen.getByTestId('passkey-asset-outdated'))).toBe(
        call === 'getAssetPosition',
      );
      // It stays with the next failure and goes with the next answer.
      act(() => publishLiveVersion());
      await settle();
      expect(marks()).toEqual([mark]);
      act(() => publishLiveVersion());
      await settle();
      expect(marks()).toEqual([]);
    },
  );

  // The event that asked for the read comes only once: without a repetition the part would stay marked until the next
  // event of its kind, which may be far away.
  it.each(failing)(
    'reads the %s again by itself after its read in the background failed, marked until the answer',
    async (_part, call, mark) => {
      jest.useFakeTimers();
      try {
        const api = client();
        await show();
        const before = api[call].mock.calls.length;
        api[call].mockRejectedValueOnce(BROKEN).mockRejectedValueOnce(BROKEN);
        act(() => publishLiveVersion());
        await settle();
        expect(marks()).toEqual([mark]);
        expect(api[call]).toHaveBeenCalledTimes(before + 1);
        // The first repetition comes within 1 s and fails as well: the mark stays.
        await act(async () => {
          jest.advanceTimersByTime(LIVE_BACKOFF_MIN_MS);
        });
        expect(api[call]).toHaveBeenCalledTimes(before + 2);
        expect(marks()).toEqual([mark]);
        // The second one, within 2 s more, is answered: the mark goes, and nothing asks again.
        await act(async () => {
          jest.advanceTimersByTime(LIVE_BACKOFF_MIN_MS * 2);
        });
        expect(api[call]).toHaveBeenCalledTimes(before + 3);
        expect(marks()).toEqual([]);
        await act(async () => {
          jest.advanceTimersByTime(LIVE_BACKOFF_MAX_MS * 2);
        });
        expect(api[call]).toHaveBeenCalledTimes(before + 3);
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it.each(failing)('reads the marked %s again with Try again, and shows that it loads', async (_part, call) => {
    const api = client();
    await show();
    api[call].mockRejectedValueOnce(BROKEN);
    act(() => publishLiveVersion());
    await settle();
    fireEvent.click(within(screen.getByTestId('passkey-asset-outdated')).getByRole('button', { name: 'Try again' }));
    const part = { getAssetPrice: 'price', getAssetPriceHistory: 'chart', getAssetPosition: 'position' }[call];
    expect(screen.getByTestId(`passkey-asset-${part}-skeleton`)).toHaveAttribute('aria-busy', 'true');
    await settle();
    expect(marks()).toEqual([]);
    expect(api[call]).toHaveBeenCalledTimes(3);
  });

  it.each(failing)('marks the %s while its read in the background takes too long', async (_part, call, mark) => {
    jest.useFakeTimers();
    try {
      const api = client();
      await show();
      const late = deferred<never>();
      api[call].mockReturnValueOnce(late.promise);
      act(() => publishLiveVersion());
      await settle();
      act(() => {
        jest.advanceTimersByTime(OUTDATED_AFTER_MS - 1);
      });
      expect(marks()).toEqual([]);
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(marks()).toEqual([mark]);
      const answer = { getAssetPrice: price, getAssetPriceHistory: history, getAssetPosition: position }[call];
      await act(async () => late.resolve(answer as never));
      expect(marks()).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('marks nothing while the first read takes long: it still shows that it loads', async () => {
    jest.useFakeTimers();
    try {
      client({ getAssetPrice: jest.fn().mockReturnValue(deferred<WalletAssetPrice>().promise) });
      await show();
      act(() => {
        jest.advanceTimersByTime(OUTDATED_AFTER_MS * 2);
      });
      expect(screen.getByTestId('passkey-asset-price-skeleton')).toBeInTheDocument();
      expect(marks()).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each(failing)('shows no old figure once the read of the %s says that the session ended', async (_part, call) => {
    const api = client();
    await show();
    api[call].mockRejectedValue(SESSION_ENDED);
    act(() => publishLiveVersion());
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_SESSION);
    expect(screen.queryByTestId('passkey-asset-price')).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-asset-position')).not.toBeInTheDocument();
    // The login of the wallet follows: the ended session is closed.
    expect(getOpenPasskey()).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(getOpenPasskey()).toBeUndefined();
  });

  it.each(failing)('shows no figure when the first read of the %s says that the session ended', async (_part, call) => {
    client({ [call]: fails(SESSION_ENDED) });
    await show();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_SESSION);
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-asset-price')).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-asset-position')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it.each(failing)('keeps the one mark of the %s when its slow read then fails', async (_part, call, mark) => {
    jest.useFakeTimers();
    try {
      const api = client();
      await show();
      const late = deferred<never>();
      api[call].mockReturnValueOnce(late.promise);
      act(() => publishLiveVersion());
      await settle();
      act(() => {
        jest.advanceTimersByTime(OUTDATED_AFTER_MS);
      });
      expect(marks()).toEqual([mark]);
      await act(async () => late.reject(BROKEN));
      expect(marks()).toEqual([mark]);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(priceText()).toHaveTextContent('CHF 80,000.00');
      expect(screen.getByRole('img')).toBeInTheDocument();
      expect(fact('Balance')).toHaveTextContent('1.5 BTC');
      act(() => publishLiveVersion());
      await settle();
      expect(marks()).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows no figure once a slow, marked read says that the session ended', async () => {
    jest.useFakeTimers();
    try {
      const api = client();
      await show();
      const late = deferred<never>();
      api.getAssetPosition.mockReturnValueOnce(late.promise);
      act(() => publishLiveVersion());
      await settle();
      act(() => {
        jest.advanceTimersByTime(OUTDATED_AFTER_MS);
      });
      expect(marks()).toEqual([POSITION_MARK]);
      await act(async () => late.reject(SESSION_ENDED));
      expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_SESSION);
      expect(marks()).toEqual([]);
      expect(screen.queryByTestId('passkey-asset-price')).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  // The chart is marked; with `retrying` its Try again has no answer yet. What the customer then chooses is a new
  // question: it has neither the mark nor the late answer of the one before.
  async function markedChart(api: jest.Mocked<AssetApi>, retrying: boolean) {
    api.getAssetPriceHistory.mockRejectedValueOnce(BROKEN);
    act(() => publishLiveVersion());
    await settle();
    expect(marks()).toEqual([CHART_MARK]);
    const late = deferred<WalletAssetPriceHistory>();
    if (retrying) {
      api.getAssetPriceHistory.mockReturnValueOnce(late.promise);
      fireEvent.click(within(screen.getByTestId('passkey-asset-outdated')).getByRole('button', { name: 'Try again' }));
      await settle();
      expect(screen.getByTestId('passkey-asset-chart-skeleton')).toBeInTheDocument();
    }
    return late;
  }
  const other = { absolute: 1, percent: 1, from: 1, to: 2, wholePeriod: true };
  const changes = [
    ['the chart is marked', false, 'answers'],
    ['its retry has no answer yet, which then comes', true, 'answers'],
    ['its retry has no answer yet, which then fails', true, 'fails'],
  ] as const;

  it.each(changes)('shows another period without the former mark while %s', async (_when, retrying, end) => {
    const api = client();
    await show();
    const late = await markedChart(api, retrying);
    const month = deferred<WalletAssetPriceHistory>();
    api.getAssetPriceHistory.mockReturnValueOnce(month.promise);
    fireEvent.click(screen.getByRole('button', { name: '1M' }));
    await settle();
    expect(api.getAssetPriceHistory).toHaveBeenLastCalledWith('BTC', 'chf', '1m');
    expect(marks()).toEqual([]);
    expect(screen.getByTestId('passkey-asset-chart-skeleton')).toBeInTheDocument();
    await act(async () => (end === 'fails' ? late.reject(BROKEN) : late.resolve({ ...history, change: other })));
    expect(screen.getByTestId('passkey-asset-chart-skeleton')).toBeInTheDocument();
    await act(async () => month.resolve({ ...history, period: '1m' }));
    expect(screen.getByTestId('passkey-asset-change')).toHaveTextContent('Price change 1M: +CHF 70.20 (+3.04 %)');
    expect(marks()).toEqual([]);
  });

  it.each(changes)('shows another currency without the former mark while %s', async (_when, retrying, end) => {
    FeatureFlags.walletDataCentral = true;
    noteWalletCurrency('wallet-token', 'CHF');
    mockWalletSettings.mockResolvedValue({ currency: 'CHF' });
    const api = client();
    await show();
    const late = await markedChart(api, retrying);

    // Another device changed the currency. The refresh that says so first asks once more in the former one.
    const settings = deferred<{ currency: string }>();
    mockWalletSettings.mockReturnValue(settings.promise);
    const former = deferred<WalletAssetPriceHistory>();
    const euro = deferred<WalletAssetPriceHistory>();
    api.getAssetPriceHistory.mockReturnValueOnce(former.promise).mockReturnValueOnce(euro.promise);
    act(() => publishLiveVersion());
    await act(async () => settings.resolve({ currency: 'EUR' }));
    expect(api.getAssetPriceHistory).toHaveBeenLastCalledWith('BTC', 'eur', '1w');
    expect(marks()).toEqual([]);
    expect(screen.getByTestId('passkey-asset-chart-skeleton')).toBeInTheDocument();
    await act(async () => {
      for (const read of [late, former]) {
        if (end === 'fails') read.reject(BROKEN);
        else read.resolve({ ...history, change: other });
      }
    });
    expect(screen.getByTestId('passkey-asset-chart-skeleton')).toBeInTheDocument();
    await act(async () => euro.resolve({ ...history, currency: 'eur' }));
    expect(screen.getByTestId('passkey-asset-change')).toHaveTextContent('Price change 1W: +€ 70.20 (+3.04 %)');
    expect(marks()).toEqual([]);
  });

  it('shows the end of the session at once when the event stream is refused with 401', async () => {
    jest.useFakeTimers();
    mockOpenStream.mockRejectedValue(new WalletStreamRefused(401, 'SessionRequired'));
    let stop: () => void = () => undefined;
    try {
      const api = client();
      await show();
      // As wallet-api does it: the position needs the session, price and chart do not.
      api.getAssetPosition.mockRejectedValue(SESSION_ENDED);
      await act(async () => {
        stop = startLiveUpdates('wallet-token', true);
      });
      expect(screen.getByTestId('passkey-asset-interrupted')).toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(LIVE_DEBOUNCE_MS);
      });
      expect(api.getAssetPosition).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_SESSION);
      expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-asset-interrupted')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-asset-price')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-asset-position')).not.toBeInTheDocument();
    } finally {
      act(() => stop());
      jest.useRealTimers();
    }
  });

  it('takes no part in the load every 60 s, and reads everything with the next event', async () => {
    const api = client();
    await show();
    act(() => publishLiveVersion(true));
    await settle();
    for (const read of Object.values(api)) expect(read).toHaveBeenCalledTimes(1);
    act(() => publishLiveVersion());
    await settle();
    for (const [, call] of failing) expect(api[call]).toHaveBeenCalledTimes(2);
  });

  it('says that live updates are interrupted while the stream is down, but not beside the offline sentence', async () => {
    mockOpenStream.mockRejectedValue(new WalletStreamRefused(403, 'WalletFeatureDisabled'));
    client();
    await show();
    expect(screen.queryByTestId('passkey-asset-interrupted')).not.toBeInTheDocument();
    let stop: () => void = () => undefined;
    await act(async () => {
      stop = startLiveUpdates('wallet-token', true);
    });
    expect(screen.getByTestId('passkey-asset-interrupted')).toHaveTextContent(LIVE_INTERRUPTED);
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    goOnline(false);
    expect(screen.getByRole('status')).toHaveTextContent(OFFLINE_HINT);
    goOnline(true);
    // The connection that is back reads everything again and orders both comparisons: their answers land here.
    await settle();
    expect(screen.getByTestId('passkey-asset-interrupted')).toBeInTheDocument();
    act(() => stop());
    expect(screen.queryByTestId('passkey-asset-interrupted')).not.toBeInTheDocument();
  });

  it('follows wallet-api when it stops serving the position', async () => {
    const api = client();
    await show();
    api.getAssetPosition.mockRejectedValue(DISABLED);
    act(() => publishLiveVersion());
    await settle();
    expect(positionSection()).toHaveTextContent(POSITION_UNAVAILABLE);
  });

  it('says that the browser is offline, asks nothing and reads again once the connection is back', async () => {
    const api = client();
    await show();
    goOnline(false);
    act(() => publishLiveVersion());
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent(OFFLINE_HINT);
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
    for (const read of Object.values(api)) expect(read).toHaveBeenCalledTimes(1);
    api.getAssetPrice.mockResolvedValue({ ...price, chf: 82000 });
    goOnline(true);
    await settle();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(priceText()).toHaveTextContent('CHF 82,000.00');
  });

  it('loads a page opened offline once the connection is there, in the currency kept on wallet-api', async () => {
    FeatureFlags.walletDataCentral = true;
    mockWalletSettings.mockResolvedValue({ currency: 'EUR' });
    const api = client();
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await show();
    expect(screen.getByTestId('passkey-asset-price-skeleton')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(OFFLINE_HINT);
    for (const read of Object.values(api)) expect(read).not.toHaveBeenCalled();
    expect(mockWalletSettings).not.toHaveBeenCalled();
    goOnline(true);
    await settle();
    expect(priceText()).toHaveTextContent('€ 85,000.00');
  });

  it('ignores the answers that arrive after the page was left', async () => {
    const late = deferred<WalletAssetPrice>();
    const failed = deferred<WalletAssetPriceHistory>();
    const names = deferred<WalletAssetRegistry>();
    client({
      getAssetPrice: jest.fn().mockReturnValue(late.promise),
      getAssetPriceHistory: jest.fn().mockReturnValue(failed.promise),
      getAssets: jest.fn().mockReturnValue(names.promise),
    });
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = await show();
    view.unmount();
    await act(async () => {
      late.resolve(price);
      failed.reject(BROKEN);
      names.resolve(registry);
    });
    expect(document.body).not.toHaveTextContent('CHF 80,000.00');
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('drops the currency that arrives after the page was left', async () => {
    FeatureFlags.walletDataCentral = true;
    const settings = deferred<{ currency: string }>();
    mockWalletSettings.mockReturnValue(settings.promise);
    const api = client();
    const view = await show();
    view.unmount();
    await act(async () => settings.resolve({ currency: 'USD' }));
    // Only what the page asked for when it opened, beside the settings: nothing in the currency that came too late.
    expect(api.getAssetPosition.mock.calls).toEqual([['BTC', 'chf', '1w']]);
  });

  it('has the same content in the glass design, with its own way back', async () => {
    client();
    await show('BTC', true);
    expect(screen.getByRole('main')).toHaveClass('passkey-tx-main');
    expect(screen.getByRole('heading', { level: 1, name: 'Bitcoin' })).toHaveFocus();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(fact('Value')).toHaveTextContent('CHF 1,234.50');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  // A password account differs only in how its session opened: the page takes its token and nothing else.
  it.each([
    ['PRF', { accountId: 'account-1', keys: {} }],
    ['password', { accountId: 'account-1', password: { lock: () => undefined } }],
  ])('shows a %s account the same page and stores nothing on the device', async (_kind, account) => {
    const store = jest.spyOn(Storage.prototype, 'setItem');
    setOpenPasskey({ token: 'wallet-token', bitcoinNetwork: 'mainnet', ...account } as never);
    client();
    await show();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
    expect(screen.getAllByTestId('passkey-asset-network')).toHaveLength(2);
    expect(store).not.toHaveBeenCalled();
    store.mockRestore();
  });
});

// CONTRIBUTING.md, hard rule on events, point 4: a reload starts a fresh comparison with the source and shows that it
// runs until its result has arrived.
describe('the comparison of the prices with their source', () => {
  const ASKED = '2027-01-01T06:00:00.000Z';
  const running = { requestedAt: ASKED, doneAt: null };
  const done = { requestedAt: ASKED, doneAt: '2027-01-01T06:00:01.000Z' };
  const comparison = () => screen.queryByTestId('passkey-asset-comparison');

  it('asks wallet-api for it when the page opens and says that it runs until wallet-api says that it ended', async () => {
    const asked = deferred<typeof running>();
    mockReloadPrices.mockReturnValue(asked.promise);
    mockPriceReload.mockResolvedValue(running);
    const api = client();
    await show();
    expect(mockReloadPrices.mock.calls).toEqual([['wallet-token']]);
    // Before wallet-api has answered the request, and beside what it has stored.
    expect(comparison()).toHaveTextContent(COMPARING);
    expect(comparison()).toHaveAttribute('aria-busy', 'true');
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    expect(mockPriceReload).not.toHaveBeenCalled();

    await act(async () => asked.resolve(running));
    expect(mockPriceReload.mock.calls).toEqual([['wallet-token']]);
    expect(comparison()).toHaveTextContent(COMPARING);

    // The live event of the accepted request: still running.
    act(() => publishLiveVersion());
    await settle();
    expect(mockPriceReload).toHaveBeenCalledTimes(2);
    expect(comparison()).toHaveTextContent(COMPARING);

    // The live event of its end: the page reads what the comparison stored and says no more that it compares.
    mockPriceReload.mockResolvedValue(done);
    api.getAssetPrice.mockResolvedValue({ ...price, chf: 81000 });
    act(() => publishLiveVersion());
    await settle();
    expect(comparison()).not.toBeInTheDocument();
    expect(priceText()).toHaveTextContent('CHF 81,000.00');
    // No timer asked: one read of the progress per event, and none after the end.
    expect(mockPriceReload).toHaveBeenCalledTimes(3);
    act(() => publishLiveVersion());
    await settle();
    expect(mockPriceReload).toHaveBeenCalledTimes(3);
    expect(mockReloadPrices).toHaveBeenCalledTimes(1);
  });

  it('does not take the end of an earlier reload for its own', async () => {
    mockReloadPrices.mockResolvedValue(running);
    mockPriceReload.mockResolvedValue({ requestedAt: '2027-01-01T05:00:00.000Z', doneAt: '2027-01-01T05:00:01.000Z' });
    client();
    await show();
    expect(comparison()).toHaveTextContent(COMPARING);
    // Another device asked later: the end of that request counts.
    mockPriceReload.mockResolvedValue({ requestedAt: '2027-01-01T06:00:05.000Z', doneAt: '2027-01-01T06:00:06.000Z' });
    act(() => publishLiveVersion());
    await settle();
    expect(comparison()).not.toBeInTheDocument();
  });

  it.each([
    ['the price', 'getAssetPrice'],
    ['the chart', 'getAssetPriceHistory'],
    ['the position', 'getAssetPosition'],
  ] as const)('asks for it again with Try again of %s, not only for the stored answer', async (_part, call) => {
    mockReloadPrices.mockResolvedValue(running);
    mockPriceReload.mockResolvedValue(done);
    const answer = { getAssetPrice: price, getAssetPriceHistory: history, getAssetPosition: position }[call];
    const api = client({ [call]: jest.fn().mockRejectedValueOnce(BROKEN).mockResolvedValue(answer) });
    await show();
    expect(comparison()).not.toBeInTheDocument();
    expect(mockReloadPrices).toHaveBeenCalledTimes(1);

    mockPriceReload.mockResolvedValue(running);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(comparison()).toHaveTextContent(COMPARING);
    await settle();
    expect(mockReloadPrices).toHaveBeenCalledTimes(2);
    expect(api[call]).toHaveBeenCalledTimes(2);
    expect(comparison()).toHaveTextContent(COMPARING);
    mockPriceReload.mockResolvedValue(done);
    act(() => publishLiveVersion());
    await settle();
    expect(comparison()).not.toBeInTheDocument();
  });

  it('asks for it again with Try again of a part that is marked as not current', async () => {
    mockReloadPrices.mockResolvedValue(running);
    mockPriceReload.mockResolvedValue(done);
    const api = client();
    await show();
    api.getAssetPosition.mockRejectedValueOnce(BROKEN);
    act(() => publishLiveVersion());
    await settle();
    fireEvent.click(within(screen.getByTestId('passkey-asset-outdated')).getByRole('button', { name: 'Try again' }));
    await settle();
    expect(mockReloadPrices).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['does not serve the route', { statusCode: 404, message: 'Cannot POST /v1/wallet/prices/reload' }],
    ['has it switched off', DISABLED],
    ['says that the session ended', SESSION_ENDED],
  ])('shows what is stored without a word while wallet-api %s', async (_case, error) => {
    mockReloadPrices.mockRejectedValue(error);
    client();
    await show();
    expect(comparison()).not.toBeInTheDocument();
    expect(mockPriceReload).not.toHaveBeenCalled();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
  });

  it('says that the prices could not be compared when the request fails, and compares with Try again', async () => {
    mockReloadPrices.mockRejectedValueOnce(BROKEN).mockResolvedValue(running);
    mockPriceReload.mockResolvedValue(done);
    const getAssetPrice = jest.fn().mockRejectedValueOnce(BROKEN).mockResolvedValue(price);
    client({ getAssetPrice });
    await show();
    expect(comparison()).toHaveTextContent(COMPARE_FAILED);
    expect(comparison()).toHaveAttribute('aria-busy', 'false');
    expect(mockPriceReload).not.toHaveBeenCalled();
    // The Try again of the price, beside the one of the sentence itself.
    const ofThePrice = screen
      .getAllByRole('button', { name: 'Try again' })
      .filter((button) => !button.hasAttribute('data-testid'));
    expect(ofThePrice).toHaveLength(1);
    fireEvent.click(ofThePrice[0]);
    await settle();
    expect(comparison()).not.toBeInTheDocument();
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
  });

  // While every read is fine no other Try again exists: without its own the sentence would stay for the whole visit.
  it('gives the sentence that the prices could not be compared its own Try again, for that alone', async () => {
    mockReloadPrices.mockRejectedValueOnce(BROKEN).mockResolvedValue(running);
    mockPriceReload.mockResolvedValue(running);
    const api = client();
    await show();
    expect(comparison()).toHaveTextContent(COMPARE_FAILED);
    expect(priceText()).toHaveTextContent('CHF 80,000.00');
    const again = screen.getByRole('button', { name: 'Try again' });
    expect(again).toHaveAttribute('data-testid', 'passkey-asset-comparison-retry');

    fireEvent.click(again);
    // At once, before wallet-api has answered: the page says that it compares, and the control is gone.
    expect(comparison()).toHaveTextContent(COMPARING);
    expect(comparison()).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    await settle();
    expect(mockReloadPrices).toHaveBeenCalledTimes(2);
    expect(comparison()).toHaveTextContent(COMPARING);
    // Nothing else was asked again: no read of the page and no comparison of the balances.
    for (const read of Object.values(api)) expect(read).toHaveBeenCalledTimes(1);
    expect(mockReloadBalances).toHaveBeenCalledTimes(1);

    mockPriceReload.mockResolvedValue(done);
    act(() => publishLiveVersion());
    await settle();
    expect(comparison()).not.toBeInTheDocument();
  });

  it('keeps the sentence and its Try again when the comparison cannot be asked for again', async () => {
    mockReloadPrices.mockRejectedValue(BROKEN);
    client();
    await show();
    fireEvent.click(screen.getByTestId('passkey-asset-comparison-retry'));
    await settle();
    expect(mockReloadPrices).toHaveBeenCalledTimes(2);
    expect(comparison()).toHaveTextContent(COMPARE_FAILED);
    expect(screen.getByTestId('passkey-asset-comparison-retry')).toBeInTheDocument();
  });

  it('shows no Try again of its own while the comparison runs', async () => {
    mockReloadPrices.mockResolvedValue(running);
    mockPriceReload.mockResolvedValue(running);
    client();
    await show();
    expect(comparison()).toHaveTextContent(COMPARING);
    expect(screen.queryByTestId('passkey-asset-comparison-retry')).not.toBeInTheDocument();
  });

  it('follows the reload that runs once the account has used up its budget', async () => {
    mockReloadPrices.mockRejectedValue({ statusCode: 429, code: 'PriceReloadRateLimited' });
    mockPriceReload.mockResolvedValue(running);
    client();
    await show();
    expect(comparison()).toHaveTextContent(COMPARING);
    mockPriceReload.mockResolvedValue(done);
    act(() => publishLiveVersion());
    await settle();
    expect(comparison()).not.toBeInTheDocument();
  });

  it('keeps saying that it compares while the progress cannot be read', async () => {
    mockReloadPrices.mockResolvedValue(running);
    mockPriceReload.mockRejectedValue(BROKEN);
    client();
    await show();
    expect(comparison()).toHaveTextContent(COMPARING);
  });

  // The event of the end comes only once: a read of the progress that fails then must not leave the line standing.
  it('reads the progress again by itself when its read after the event of the end fails', async () => {
    jest.useFakeTimers();
    try {
      mockReloadPrices.mockResolvedValue(running);
      mockPriceReload.mockResolvedValue(running);
      client();
      await show();
      expect(comparison()).toHaveTextContent(COMPARING);
      expect(mockPriceReload).toHaveBeenCalledTimes(1);
      mockPriceReload.mockReset().mockRejectedValueOnce(BROKEN).mockRejectedValueOnce(BROKEN).mockResolvedValue(done);
      act(() => publishLiveVersion());
      await settle();
      expect(mockPriceReload).toHaveBeenCalledTimes(1);
      expect(comparison()).toHaveTextContent(COMPARING);
      // The first repetition comes within 1 s and fails as well: the line stays.
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BACKOFF_MIN_MS);
      });
      expect(mockPriceReload).toHaveBeenCalledTimes(2);
      expect(comparison()).toHaveTextContent(COMPARING);
      // The second one, within 2 s more, is answered with the end: the line goes, and nothing reads again.
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BACKOFF_MIN_MS * 2);
      });
      expect(mockPriceReload).toHaveBeenCalledTimes(3);
      expect(comparison()).not.toBeInTheDocument();
      await act(async () => {
        jest.advanceTimersByTime(LIVE_BACKOFF_MAX_MS * 2);
      });
      expect(mockPriceReload).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks nothing offline, and compares once the connection is back', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    mockReloadPrices.mockResolvedValue(running);
    mockPriceReload.mockResolvedValue(running);
    client();
    await show();
    expect(mockReloadPrices).not.toHaveBeenCalled();
    expect(comparison()).not.toBeInTheDocument();
    goOnline(true);
    await settle();
    expect(mockReloadPrices).toHaveBeenCalledTimes(1);
    expect(comparison()).toHaveTextContent(COMPARING);
    // Offline again the offline sentence stands alone, and no progress is read.
    goOnline(false);
    expect(comparison()).not.toBeInTheDocument();
    act(() => publishLiveVersion());
    await settle();
    expect(mockPriceReload).toHaveBeenCalledTimes(1);
  });

  it('ignores the answers that arrive after the page was left', async () => {
    const asked = deferred<typeof running>();
    mockReloadPrices.mockReturnValue(asked.promise);
    client();
    const view = await show();
    view.unmount();
    await act(async () => asked.resolve(running));
    expect(mockPriceReload).not.toHaveBeenCalled();
  });
});

// The same rule for the balances behind the position: POST and GET wallet/balances/reload of wallet-api.
describe('the comparison of the balances with their source', () => {
  const ASKED = '2027-01-01T06:00:00.000Z';
  const running = { requestedAt: ASKED, doneAt: null };
  const done = { requestedAt: ASKED, doneAt: '2027-01-01T06:00:01.000Z' };
  const more = { ...position, amount: '250000000' };
  const comparison = () => screen.queryByTestId('passkey-asset-balance-comparison');

  it('asks wallet-api for it when the page opens, and shows its result when a live event brings its end', async () => {
    const asked = deferred<typeof running>();
    mockReloadBalances.mockReturnValue(asked.promise);
    mockBalanceReload.mockResolvedValue(running);
    const api = client();
    await show();
    expect(mockReloadBalances.mock.calls).toEqual([['wallet-token']]);
    // Before wallet-api has answered the request, and beside what it has stored.
    expect(comparison()).toHaveTextContent(COMPARING_BALANCE);
    expect(comparison()).toHaveAttribute('aria-busy', 'true');
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
    expect(mockBalanceReload).not.toHaveBeenCalled();
    // The prices have a line of their own, and this wallet-api does not compare them.
    expect(screen.queryByTestId('passkey-asset-comparison')).not.toBeInTheDocument();

    // The live event of the accepted request: still running.
    await act(async () => asked.resolve(running));
    expect(mockBalanceReload.mock.calls).toEqual([['wallet-token']]);
    act(() => publishLiveVersion());
    await settle();
    expect(mockBalanceReload).toHaveBeenCalledTimes(2);
    expect(comparison()).toHaveTextContent(COMPARING_BALANCE);

    mockBalanceReload.mockResolvedValue(done);
    api.getAssetPosition.mockResolvedValue(more);
    act(() => publishLiveVersion());
    await settle();
    expect(comparison()).not.toBeInTheDocument();
    expect(fact('Balance')).toHaveTextContent('2.5 BTC');
    // No timer asked: one read of the progress per event, and none after the end.
    act(() => publishLiveVersion());
    await settle();
    expect(mockBalanceReload).toHaveBeenCalledTimes(3);
    expect(mockReloadBalances).toHaveBeenCalledTimes(1);
  });

  it('reads the position again once it ended, because it was read before the end', async () => {
    const progress = deferred<typeof done>();
    mockReloadBalances.mockResolvedValue(running);
    mockBalanceReload.mockReturnValue(progress.promise);
    const api = client();
    await show();
    expect(api.getAssetPosition).toHaveBeenCalledTimes(1);
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
    // No event comes: only the progress says that it ended.
    api.getAssetPosition.mockResolvedValue(more);
    await act(async () => progress.resolve(done));
    expect(comparison()).not.toBeInTheDocument();
    expect(api.getAssetPosition).toHaveBeenCalledTimes(2);
    expect(fact('Balance')).toHaveTextContent('2.5 BTC');
    expect(api.getAssetPrice).toHaveBeenCalledTimes(1);
  });

  it('asks for it again with Try again of a position that could not be loaded', async () => {
    mockReloadBalances.mockResolvedValue(running);
    mockBalanceReload.mockResolvedValue(running);
    client({ getAssetPosition: jest.fn().mockRejectedValueOnce(BROKEN).mockResolvedValue(position) });
    await show();
    expect(mockReloadBalances).toHaveBeenCalledTimes(1);
    fireEvent.click(within(positionSection()).getByRole('button', { name: 'Try again' }));
    await settle();
    expect(mockReloadBalances).toHaveBeenCalledTimes(2);
    expect(comparison()).toHaveTextContent(COMPARING_BALANCE);
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
  });

  it('asks for it again with Try again beside "The balance is not current."', async () => {
    mockReloadBalances.mockResolvedValue(running);
    mockBalanceReload.mockResolvedValue(done);
    const api = client();
    await show();
    expect(comparison()).not.toBeInTheDocument();
    api.getAssetPosition.mockRejectedValueOnce(BROKEN);
    act(() => publishLiveVersion());
    await settle();
    const mark = screen.getByTestId('passkey-asset-outdated');
    expect(mark).toHaveTextContent(BALANCE_NOT_CURRENT);
    mockBalanceReload.mockResolvedValue(running);
    fireEvent.click(within(mark).getByRole('button', { name: 'Try again' }));
    await settle();
    expect(mockReloadBalances).toHaveBeenCalledTimes(2);
    expect(comparison()).toHaveTextContent(COMPARING_BALANCE);
  });

  it('does not ask for it with Try again of the price, which shows no balance', async () => {
    mockReloadBalances.mockResolvedValue(running);
    client({ getAssetPrice: jest.fn().mockRejectedValueOnce(BROKEN).mockResolvedValue(price) });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(mockReloadPrices).toHaveBeenCalledTimes(2);
    expect(mockReloadBalances).toHaveBeenCalledTimes(1);
  });

  it('keeps saying that the balance is not current when the position still says so after the end', async () => {
    mockReloadBalances.mockResolvedValue(running);
    mockBalanceReload.mockResolvedValue(done);
    const api = client({ getAssetPosition: answers({ ...position, state: 'stale', syncedAt: null }) });
    await show();
    expect(api.getAssetPosition).toHaveBeenCalledTimes(2);
    expect(comparison()).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-asset-position-note')).toHaveTextContent(BALANCE_NOT_CURRENT);
  });

  it.each([
    ['does not serve the route', { statusCode: 404, message: 'Cannot POST /v1/wallet/balances/reload' }],
    ['has it switched off', DISABLED],
    ['says that the session ended', SESSION_ENDED],
  ])('shows the stored position without a word while wallet-api %s', async (_case, error) => {
    mockReloadBalances.mockRejectedValue(error);
    const api = client();
    await show();
    expect(mockReloadBalances).toHaveBeenCalledTimes(1);
    expect(comparison()).not.toBeInTheDocument();
    expect(mockBalanceReload).not.toHaveBeenCalled();
    expect(api.getAssetPosition).toHaveBeenCalledTimes(1);
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
  });

  it('says that the balance could not be compared when the request fails', async () => {
    mockReloadBalances.mockRejectedValue(BROKEN);
    client();
    await show();
    expect(comparison()).toHaveTextContent(COMPARE_BALANCE_FAILED);
    expect(comparison()).toHaveAttribute('aria-busy', 'false');
    expect(mockBalanceReload).not.toHaveBeenCalled();
    expect(fact('Balance')).toHaveTextContent('1.5 BTC');
  });

  it('gives the sentence that the balance could not be compared its own Try again, for that alone', async () => {
    mockReloadBalances.mockRejectedValueOnce(BROKEN).mockResolvedValue(running);
    mockBalanceReload.mockResolvedValue(running);
    const api = client();
    await show();
    expect(comparison()).toHaveTextContent(COMPARE_BALANCE_FAILED);
    const again = screen.getByRole('button', { name: 'Try again' });
    expect(again).toHaveAttribute('data-testid', 'passkey-asset-balance-comparison-retry');

    fireEvent.click(again);
    expect(comparison()).toHaveTextContent(COMPARING_BALANCE);
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    await settle();
    expect(mockReloadBalances).toHaveBeenCalledTimes(2);
    // The prices are not compared again, and no part of the page is read again before the comparison ended.
    expect(mockReloadPrices).toHaveBeenCalledTimes(1);
    for (const read of Object.values(api)) expect(read).toHaveBeenCalledTimes(1);

    mockBalanceReload.mockResolvedValue(done);
    api.getAssetPosition.mockResolvedValue(more);
    act(() => publishLiveVersion());
    await settle();
    expect(comparison()).not.toBeInTheDocument();
    expect(fact('Balance')).toHaveTextContent('2.5 BTC');
  });

  it('follows the reload that runs once the account has used up its budget', async () => {
    mockReloadBalances.mockRejectedValue({ statusCode: 429, code: 'BalanceReloadRateLimited' });
    mockBalanceReload.mockResolvedValue(running);
    const api = client();
    await show();
    expect(comparison()).toHaveTextContent(COMPARING_BALANCE);
    mockBalanceReload.mockResolvedValue(done);
    api.getAssetPosition.mockResolvedValue(more);
    act(() => publishLiveVersion());
    await settle();
    expect(comparison()).not.toBeInTheDocument();
    expect(fact('Balance')).toHaveTextContent('2.5 BTC');
  });
});
