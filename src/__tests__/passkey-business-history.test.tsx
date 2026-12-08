const mockUseWalletApi = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: (token?: string) => mockUseWalletApi(token),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string) => text,
  }),
}));
jest.mock('../components/home/wallet/passkey-business', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-business'),
  saveFile: (...args: unknown[]) => mockSaveFile(...args),
}));
const mockSaveFile = jest.fn();

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeatureFlags } from '../config/feature-flags';
import type { BusinessEntry, BusinessHistoryClient } from '../components/home/wallet/passkey-business';
import PasskeyBusinessHistory, {
  COINTRACKING_PATH,
  EXPORT_ERROR,
  EXPORT_SCOPE_HINT,
  HISTORY_LOAD_ERROR,
} from '../components/home/wallet/passkey-business-history';
import { setOpenPasskey } from '../components/home/wallet/passkey-session';

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function entry(id: string, patch: Partial<BusinessEntry> = {}): BusinessEntry {
  return {
    id,
    kind: 'swap',
    state: 'completed',
    time: '2026-12-01T10:30:00.000Z',
    legs: [
      { assetId: 'bitcoin:BTC', amount: '1', direction: 'out' },
      { assetId: 'ethereum:ETH', amount: '22', direction: 'in' },
    ],
    ...patch,
  };
}

function client(patch: Partial<BusinessHistoryClient> = {}): jest.Mocked<BusinessHistoryClient> {
  return {
    getHistory: jest.fn().mockResolvedValue({ entries: [entry('h1')], nextCursor: null }),
    getHistoryEntry: jest.fn(),
    getHistoryReceipt: jest.fn(),
    getCoinTrackingExport: jest.fn(),
    ...patch,
  } as jest.Mocked<BusinessHistoryClient>;
}

const onOpen = jest.fn();
const fallback = <p>Bitcoin history</p>;

async function show() {
  const view = render(
    <MemoryRouter>
      <PasskeyBusinessHistory onOpen={onOpen} fallback={fallback} />
    </MemoryRouter>,
  );
  await act(async () => undefined);
  return view;
}

describe('PasskeyBusinessHistory', () => {
  const env = process.env as Record<string, string | undefined>;
  const nodeEnv = env.NODE_ENV;

  beforeEach(() => {
    FeatureFlags.walletBusinessHistory = true;
    setOpenPasskey({ token: 'wallet-token', bitcoinNetwork: 'mainnet' });
    delete window.__dfxHandbookBusinessHistory;
    onOpen.mockReset();
    mockSaveFile.mockReset();
  });

  afterEach(() => {
    // Unmount first: closing the session under a shown list would start a new load.
    cleanup();
    env.NODE_ENV = nodeEnv;
    delete window.__dfxHandbookBusinessHistory;
    setOpenPasskey(undefined);
  });

  it('keeps the Bitcoin history while the switch is off', async () => {
    const api = client();
    mockUseWalletApi.mockReturnValue(api);
    FeatureFlags.walletBusinessHistory = false;

    await show();

    expect(screen.getByText('Bitcoin history')).toBeInTheDocument();
    expect(api.getHistory).not.toHaveBeenCalled();
  });

  it('keeps the Bitcoin history while the package has no history calls', async () => {
    mockUseWalletApi.mockReturnValue({ getConfig: jest.fn() });

    await show();

    expect(screen.getByText('Bitcoin history')).toBeInTheDocument();
  });

  it('keeps the Bitcoin history while wallet-api has the switch off', async () => {
    mockUseWalletApi.mockReturnValue(
      client({
        getHistory: jest
          .fn()
          .mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled', message: 'WalletFeatureDisabled' }),
      }),
    );

    await show();

    expect(screen.getByText('Bitcoin history')).toBeInTheDocument();
  });

  it('loads the first page of the open session and shows a merged swap as one entry that opens its page', async () => {
    const api = client();
    mockUseWalletApi.mockReturnValue(api);

    await show();

    expect(mockUseWalletApi).toHaveBeenCalledWith('wallet-token');
    expect(api.getHistory).toHaveBeenCalledWith({ limit: 20 });
    expect(screen.getByText('Swapped')).toBeInTheDocument();
    expect(screen.getByText('−1 BTC / +22 ETH')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Swapped/ }));
    expect(onOpen).toHaveBeenCalledWith('h1');
    expect(screen.getByRole('link', { name: 'CoinTracking connection of your DFX account' })).toHaveAttribute(
      'href',
      COINTRACKING_PATH,
    );
  });

  it('shows the loading state until the answer is in, then a failed load with a retry', async () => {
    const first = deferred<never>();
    const api = client({ getHistory: jest.fn().mockReturnValueOnce(first.promise) });
    mockUseWalletApi.mockReturnValue(api);

    await show();
    expect(screen.getByRole('status')).toHaveTextContent('Loading transactions…');

    await act(async () => first.reject(new Error('down')));
    expect(screen.getByRole('alert')).toHaveTextContent(HISTORY_LOAD_ERROR);

    api.getHistory.mockResolvedValueOnce({ entries: [entry('h2', { kind: 'buy', state: 'pending' })] });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(screen.getByText('Bought')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
  });

  it('drops a late answer of an earlier session', async () => {
    const late = deferred<{ entries: BusinessEntry[] }>();
    const lateFailure = deferred<never>();
    const api = client({
      getHistory: jest
        .fn()
        .mockReturnValueOnce(late.promise)
        .mockReturnValueOnce(lateFailure.promise)
        .mockResolvedValue({ entries: [entry('new', { kind: 'sell' })], nextCursor: null }),
    });
    mockUseWalletApi.mockReturnValue(api);

    await show();
    await act(async () => setOpenPasskey({ token: 'second-token', bitcoinNetwork: 'mainnet' }));
    await act(async () => setOpenPasskey({ token: 'third-token', bitcoinNetwork: 'mainnet' }));
    await act(async () => late.resolve({ entries: [entry('old', { kind: 'referral' })] }));
    await act(async () => lateFailure.reject(new Error('late')));

    expect(screen.getByText('Sold')).toBeInTheDocument();
    expect(screen.queryByText('Referral reward')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  describe('more pages', () => {
    let observe: (entries: { isIntersecting: boolean }[]) => void;

    beforeEach(() => {
      (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          observe = callback;
        }
        observe(): void {
          return undefined;
        }
        disconnect(): void {
          return undefined;
        }
      };
    });

    afterEach(() => {
      delete (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver;
    });

    it('loads the next page with the cursor wallet-api gave and appends it', async () => {
      const api = client({
        getHistory: jest
          .fn()
          .mockResolvedValueOnce({ entries: [entry('h1')], nextCursor: 'c2' })
          .mockResolvedValueOnce({ entries: [entry('h2', { kind: 'deposit' })], nextCursor: null }),
      });
      mockUseWalletApi.mockReturnValue(api);

      await show();
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      await act(async () => observe([{ isIntersecting: true }]));

      expect(api.getHistory).toHaveBeenLastCalledWith({ limit: 20, cursor: 'c2' });
      expect(screen.getByText('Swapped')).toBeInTheDocument();
      expect(screen.getByText('Bank deposit')).toBeInTheDocument();
      expect(screen.getByText('That is all your transactions.')).toBeInTheDocument();
    });

    it('drops a page that comes back after a new load started', async () => {
      const page = deferred<{ entries: BusinessEntry[]; nextCursor: null }>();
      const api = client({
        getHistory: jest
          .fn()
          .mockResolvedValueOnce({ entries: [entry('h1')], nextCursor: 'c2' })
          .mockReturnValueOnce(page.promise)
          .mockResolvedValue({ entries: [entry('fresh', { kind: 'deposit' })], nextCursor: null }),
      });
      mockUseWalletApi.mockReturnValue(api);

      await show();
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      await act(async () => observe([{ isIntersecting: true }]));
      await act(async () => setOpenPasskey({ token: 'second-token', bitcoinNetwork: 'mainnet' }));
      await act(async () => page.resolve({ entries: [entry('stale', { kind: 'self' })], nextCursor: null }));

      expect(screen.getByText('Bank deposit')).toBeInTheDocument();
      expect(screen.queryByText('Sent to yourself')).not.toBeInTheDocument();
    });
  });

  it('downloads the CoinTracking export of wallet-api and names a failed one', async () => {
    const file = { data: new Blob(['csv']), headers: { 'content-disposition': 'attachment; filename="ct.csv"' } };
    const pending = deferred<typeof file>();
    const api = client({
      getCoinTrackingExport: jest.fn().mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error('x')),
    });
    mockUseWalletApi.mockReturnValue(api);

    await show();
    expect(screen.getByText(EXPORT_SCOPE_HINT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Export for CoinTracking (CSV)' }));
    expect(screen.getByRole('button', { name: 'Preparing the export…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Export without the DFX account (CSV)' })).toBeDisabled();
    await act(async () => pending.resolve(file));

    expect(api.getCoinTrackingExport).toHaveBeenCalledWith({ scope: 'all' });
    expect(mockSaveFile).toHaveBeenCalledWith(file, 'ct.csv');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export without the DFX account (CSV)' })).toBeEnabled();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Export for CoinTracking (CSV)' })));
    expect(screen.getByRole('alert')).toHaveTextContent(EXPORT_ERROR);
    expect(mockSaveFile).toHaveBeenCalledTimes(1);
  });

  it('exports only what the DFX account leaves out, under the file name of its scope', async () => {
    const file = { data: new Blob(['csv']), headers: {} };
    const pending = deferred<typeof file>();
    const api = client({ getCoinTrackingExport: jest.fn().mockReturnValueOnce(pending.promise) });
    mockUseWalletApi.mockReturnValue(api);

    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Export without the DFX account (CSV)' }));
    expect(screen.getByRole('button', { name: 'Preparing the export…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Export for CoinTracking (CSV)' })).toBeDisabled();
    await act(async () => pending.resolve(file));

    expect(api.getCoinTrackingExport).toHaveBeenCalledWith({ scope: 'withoutDfxExport' });
    expect(mockSaveFile).toHaveBeenCalledWith(file, 'dfx-wallet-cointracking-withoutDfxExport.csv');
  });

  it('takes the handbook answers outside production only', async () => {
    const api = client();
    mockUseWalletApi.mockReturnValue({ getConfig: jest.fn() });
    window.__dfxHandbookBusinessHistory = api;

    const view = await show();
    expect(screen.getByText('Swapped')).toBeInTheDocument();
    view.unmount();

    env.NODE_ENV = 'production';
    await show();
    expect(screen.getByText('Bitcoin history')).toBeInTheDocument();
  });
});
