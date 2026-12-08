const mockUseWalletApi = jest.fn();
const mockSaveFile = jest.fn();
let mockLanguage: { symbol: string } | undefined = { symbol: 'DE' };

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: (token?: string) => mockUseWalletApi(token),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    language: mockLanguage,
    translate: (_namespace: string, text: string) => text,
  }),
}));
jest.mock('../components/home/wallet/passkey-business', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-business'),
  saveFile: (...args: unknown[]) => mockSaveFile(...args),
}));

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FeatureFlags } from '../config/feature-flags';
import {
  RECEIPT_ERRORS,
  type BusinessDetail,
  type BusinessHistoryClient,
} from '../components/home/wallet/passkey-business';
import PasskeyBusinessDetail, {
  ENTRY_LOAD_ERROR,
  ENTRY_NOT_FOUND,
  ENTRY_NOT_FOUND_BODY,
} from '../components/home/wallet/passkey-business-detail';
import { WALLET_CURRENCY_KEY } from '../components/home/wallet/passkey-price';
import { setOpenPasskey } from '../components/home/wallet/passkey-session';

const CREATED = '2026-12-01T10:30:00.000Z';
const UPDATED = '2026-12-01T11:00:00.000Z';
const COMPLETED = '2026-12-01T11:30:00.000Z';
const BLOCK = '2026-12-01T11:20:00.000Z';
const shown = (iso: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const swap: BusinessDetail = {
  id: 'h1',
  kind: 'swap',
  state: 'completed',
  time: CREATED,
  legs: [
    { assetId: 'bitcoin:BTC', amount: '1', direction: 'out' },
    { assetId: 'ethereum:ETH', amount: '22', direction: 'in' },
  ],
  fiatLegs: [{ currency: 'CHF', amount: '80000', direction: 'out' }],
  chainTxIds: [],
  dfxReference: 'DFX-123',
  fees: [
    { kind: 'dfx', currency: 'CHF', amount: '200' },
    { kind: 'network', assetId: 'bitcoin:BTC', amount: '0.0001' },
    { kind: 'bank', amount: '1' },
  ],
  rates: [{ from: 'bitcoin:BTC', to: 'ethereum:ETH', rate: '22' }],
  paymentMethod: 'crypto',
  times: { created: CREATED, updated: UPDATED, completed: COMPLETED },
  chainTransactions: [
    { networkId: 'bitcoin', txId: 'btc-tx', direction: 'out', amount: '1', assetId: 'bitcoin:BTC', blockTime: BLOCK },
    { networkId: 'ethereum', txId: 'eth-tx', direction: 'in', amount: '22', assetId: 'ethereum:ETH' },
  ],
};

function client(patch: Partial<BusinessHistoryClient> = {}): jest.Mocked<BusinessHistoryClient> {
  return {
    getHistory: jest.fn(),
    getHistoryEntry: jest.fn().mockResolvedValue(swap),
    getHistoryReceipt: jest.fn(),
    getCoinTrackingExport: jest.fn(),
    ...patch,
  } as jest.Mocked<BusinessHistoryClient>;
}

const onBack = jest.fn();

async function show(id = 'h1') {
  const view = render(<PasskeyBusinessDetail id={id} onBack={onBack} fallback={<p>Bitcoin transaction</p>} />);
  await act(async () => undefined);
  return view;
}

function fact(label: string): HTMLElement {
  return screen.getByText(label, { selector: 'dt' }).nextElementSibling as HTMLElement;
}

describe('PasskeyBusinessDetail', () => {
  beforeEach(() => {
    FeatureFlags.walletBusinessHistory = true;
    mockLanguage = { symbol: 'DE' };
    setOpenPasskey({ token: 'wallet-token', bitcoinNetwork: 'mainnet' });
    onBack.mockReset();
    mockSaveFile.mockReset();
    localStorage.removeItem(WALLET_CURRENCY_KEY);
  });

  afterEach(() => {
    cleanup();
    setOpenPasskey(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });

  it('shows the Bitcoin transaction page while the switch is off or the package has no history calls', async () => {
    mockUseWalletApi.mockReturnValue(client());
    FeatureFlags.walletBusinessHistory = false;
    const view = await show();
    expect(screen.getByText('Bitcoin transaction')).toBeInTheDocument();
    view.unmount();

    FeatureFlags.walletBusinessHistory = true;
    mockUseWalletApi.mockReturnValue({ getConfig: jest.fn() });
    await show();
    expect(screen.getByText('Bitcoin transaction')).toBeInTheDocument();
  });

  it('shows the Bitcoin transaction page while wallet-api has the switch off', async () => {
    mockUseWalletApi.mockReturnValue(
      client({ getHistoryEntry: jest.fn().mockRejectedValue({ code: 'feature_disabled' }) }),
    );
    await show();
    expect(screen.getByText('Bitcoin transaction')).toBeInTheDocument();
  });

  it('shows a merged swap with amounts, times, status, fees, rate, method, reference and its chain transactions', async () => {
    const api = client();
    mockUseWalletApi.mockReturnValue(api);

    await show();

    expect(api.getHistoryEntry).toHaveBeenCalledWith('h1');
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Swapped');
    expect(heading).toHaveFocus();
    expect(screen.getByText('−1 BTC / +22 ETH', { selector: 'p' })).not.toHaveClass('text-[#8A5A00]');
    expect(fact('Status')).toHaveTextContent('Completed');
    expect(fact('Created')).toHaveTextContent(shown(CREATED));
    expect(fact('Updated')).toHaveTextContent(shown(UPDATED));
    expect(fact('Completed')).toHaveTextContent(shown(COMPLETED));
    expect(fact('Fiat amount')).toHaveTextContent('−80000 CHF');
    expect(fact('DFX fee')).toHaveTextContent('200 CHF');
    expect(fact('Network fee')).toHaveTextContent('0.0001 BTC');
    expect(fact('Bank fee')).toHaveTextContent(/^1$/);
    expect(fact('Exchange rate')).toHaveTextContent('1 BTC = 22 ETH');
    expect(fact('Payment method')).toHaveTextContent('Crypto');
    expect(fact('DFX reference')).toHaveTextContent('DFX-123');
    const chain = screen.getByRole('region', { name: 'Chain transactions' });
    expect(chain).toHaveTextContent('bitcoin');
    expect(chain).toHaveTextContent('−1 BTC');
    expect(chain).toHaveTextContent(shown(BLOCK));
    expect(chain).toHaveTextContent('btc-tx');
    expect(chain).toHaveTextContent('+22 ETH');
    expect(chain).toHaveTextContent('eth-tx');
  });

  it('shows a pending buy without the optional fields wallet-api left out', async () => {
    mockUseWalletApi.mockReturnValue(
      client({
        getHistoryEntry: jest.fn().mockResolvedValue({
          id: 'h2',
          kind: 'buy',
          state: 'pending',
          time: CREATED,
          fiatLegs: [{ currency: 'EUR', amount: '100', direction: 'out' }],
          paymentMethod: null,
        }),
      }),
    );

    await show('h2');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Bought');
    expect(screen.getByText('−100 EUR', { selector: 'p' })).toHaveClass('text-[#8A5A00]');
    expect(fact('Status')).toHaveTextContent('Pending');
    expect(fact('Status')).toHaveClass('text-[#8A5A00]');
    expect(fact('Created')).toHaveTextContent(shown(CREATED));
    expect(screen.queryByText('Updated', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Fiat amount', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Payment method', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Chain transactions' })).not.toBeInTheDocument();
  });

  it('titles an unassigned bank deposit by its state', async () => {
    mockUseWalletApi.mockReturnValue(
      client({
        getHistoryEntry: jest.fn().mockResolvedValue({
          ...swap,
          kind: 'deposit',
          state: 'unassigned',
          times: undefined,
          paymentMethod: 'bank',
        }),
      }),
    );

    await show();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Unassigned bank deposit');
    expect(fact('Status')).toHaveTextContent('Not yet assigned');
    expect(fact('Created')).toHaveTextContent(shown(CREATED));
    expect(fact('Payment method')).toHaveTextContent('Bank transfer');
  });

  it('shows the loading state, then a failed load with a retry', async () => {
    const first = deferred<never>();
    const api = client({ getHistoryEntry: jest.fn().mockReturnValueOnce(first.promise).mockResolvedValue(swap) });
    mockUseWalletApi.mockReturnValue(api);

    await show();
    expect(screen.getByRole('status')).toHaveTextContent('Loading transaction…');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Transaction');

    await act(async () => first.reject(new Error('down')));
    expect(screen.getByRole('alert')).toHaveTextContent(ENTRY_LOAD_ERROR);

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Swapped');
  });

  it('says an unknown entry is not in this wallet and leads back', async () => {
    mockUseWalletApi.mockReturnValue(client({ getHistoryEntry: jest.fn().mockRejectedValue({ code: 'not_found' }) }));

    await show('missing');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(ENTRY_NOT_FOUND);
    expect(screen.getByText(ENTRY_NOT_FOUND_BODY)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to wallet' }));
    fireEvent.click(screen.getByRole('button', { name: /Back$/ }));
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it('drops the answer of an entry it no longer shows, also a failed one', async () => {
    const old = deferred<BusinessDetail>();
    const oldFailure = deferred<never>();
    const api = client({
      getHistoryEntry: jest
        .fn()
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(oldFailure.promise)
        .mockResolvedValue({ ...swap, id: 'h3', kind: 'sell' }),
    });
    mockUseWalletApi.mockReturnValue(api);

    const view = await show('h1');
    view.rerender(<PasskeyBusinessDetail id="h2" onBack={onBack} fallback={<p>x</p>} />);
    view.rerender(<PasskeyBusinessDetail id="h3" onBack={onBack} fallback={<p>x</p>} />);
    await act(async () => undefined);
    await act(async () => old.resolve({ ...swap, kind: 'referral' }));
    await act(async () => oldFailure.reject(new Error('late')));

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sold');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('downloads the receipt in the wallet currency and app language', async () => {
    localStorage.setItem(WALLET_CURRENCY_KEY, 'EUR');
    const file = { data: new Blob(['%PDF']), headers: {} };
    const pending = deferred<typeof file>();
    const api = client({ getHistoryReceipt: jest.fn().mockReturnValueOnce(pending.promise) });
    mockUseWalletApi.mockReturnValue(api);

    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Download receipt (PDF)' }));
    expect(screen.getByRole('button', { name: 'Preparing the receipt…' })).toBeDisabled();
    await act(async () => pending.resolve(file));

    expect(api.getHistoryReceipt).toHaveBeenCalledWith('h1', { currency: 'EUR', language: 'de' });
    expect(mockSaveFile).toHaveBeenCalledWith(file, 'dfx-receipt-h1.pdf');
    expect(screen.getByRole('button', { name: 'Download receipt (PDF)' })).toBeEnabled();
  });

  it.each([
    [{ code: 'not_completed' }, RECEIPT_ERRORS.not_completed],
    [{ code: 'rate_unavailable' }, RECEIPT_ERRORS.rate_unavailable],
    [{ code: 'not_found' }, RECEIPT_ERRORS.other],
    [new Error('down'), RECEIPT_ERRORS.other],
  ])('names a refused receipt (%p)', async (error, message) => {
    mockLanguage = undefined;
    const api = client({ getHistoryReceipt: jest.fn().mockRejectedValue(error) });
    mockUseWalletApi.mockReturnValue(api);

    await show();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Download receipt (PDF)' })));

    expect(api.getHistoryReceipt).toHaveBeenCalledWith('h1', { currency: 'CHF', language: 'en' });
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(mockSaveFile).not.toHaveBeenCalled();
  });

  it('copies a chain transaction id, and says when the clipboard is missing', async () => {
    mockUseWalletApi.mockReturnValue(client());
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    await show();
    await act(async () => fireEvent.click(screen.getAllByRole('button', { name: 'Copy transaction ID' })[1]));
    expect(writeText).toHaveBeenCalledWith('eth-tx');
    expect(screen.getByRole('status')).toHaveTextContent('Transaction ID copied');

    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await act(async () => fireEvent.click(screen.getAllByRole('button', { name: 'Copy transaction ID' })[0]));
    expect(screen.getByRole('status')).toHaveTextContent('Clipboard is not available.');
  });
});
