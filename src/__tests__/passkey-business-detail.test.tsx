const mockUseWalletApi = jest.fn();
const mockSaveFile = jest.fn();
const mockWalletSettings = jest.fn();
let mockLanguage: { symbol: string } | undefined = { symbol: 'DE' };

jest.mock('@dfx.swiss/react', () => ({
  useWalletApi: (token?: string) => mockUseWalletApi(token),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    language: mockLanguage,
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../components/home/wallet/passkey-business', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-business'),
  saveFile: (...args: unknown[]) => mockSaveFile(...args),
}));
// The history module beside the detail holds the link of the DFX account; the detail never signs in to DFX.
jest.mock('../components/home/wallet/passkey-dfx-account', () => ({
  usePasskeyDfxAccount: () => ({ connect: jest.fn(), disconnect: jest.fn(), sessionHistoryGrant: jest.fn() }),
}));
// The display currency on wallet-api (switch walletDataCentral): GET /v1/wallet/settings of the wallet client.
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ walletSettings: (...args: unknown[]) => mockWalletSettings(...args) }),
}));

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { type JSX, useEffect } from 'react';
import { FeatureFlags } from '../config/feature-flags';
import {
  knownEntry,
  RECEIPT_ERRORS,
  type BusinessDetail,
  type BusinessHistoryClient,
} from '../components/home/wallet/passkey-business';
import PasskeyBusinessDetail, { ENTRY_LOAD_ERROR } from '../components/home/wallet/passkey-business-detail';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';
import { SALE_PAYOUT_ACCOUNT, SALE_PROCEEDS } from '../components/home/wallet/passkey-sale';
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
    { kind: 'payoutNetwork', assetId: 'ethereum:ETH', amount: '0.002' },
    { kind: 'platform', currency: 'CHF', amount: '5' },
  ],
  rates: [
    // Units of `from` per unit of `to`: 1 BTC bought 22 ETH, so one ETH cost 1/22 BTC (with the fees a little more).
    { from: 'bitcoin:BTC', to: 'ethereum:ETH', rate: '0.04545', kind: 'exchange' },
    { from: 'bitcoin:BTC', to: 'ethereum:ETH', rate: '0.04566', kind: 'final' },
  ],
  paymentMethod: 'crypto',
  times: { created: CREATED, updated: UPDATED, completed: COMPLETED },
  chainTransactions: [
    {
      networkId: 'bitcoin',
      txId: 'btc-tx',
      direction: 'out',
      amount: '1',
      assetId: 'bitcoin:BTC',
      confirmed: true,
      blockTime: BLOCK,
    },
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

const dataCentralDefault = FeatureFlags.walletDataCentral;
afterAll(() => {
  FeatureFlags.walletDataCentral = dataCentralDefault;
});

describe('PasskeyBusinessDetail', () => {
  beforeEach(() => {
    FeatureFlags.walletBusinessHistory = true;
    // The cases keep the display currency on the device; "the receipt currency on wallet-api" switches it on.
    FeatureFlags.walletDataCentral = false;
    mockWalletSettings.mockReset();
    mockLanguage = { symbol: 'DE' };
    setOpenPasskey({ token: 'wallet-token', bitcoinNetwork: 'mainnet' });
    onBack.mockReset();
    mockSaveFile.mockReset();
    localStorage.removeItem(WALLET_CURRENCY_KEY);
  });

  const bitcoinCancel = FeatureFlags.walletBitcoinCancel;

  afterEach(() => {
    FeatureFlags.walletBitcoinCancel = bitcoinCancel;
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
      client({
        getHistoryEntry: jest
          .fn()
          .mockRejectedValue({ statusCode: 403, code: 'WalletFeatureDisabled', message: 'WalletFeatureDisabled' }),
      }),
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
    expect(fact('Payout network fee')).toHaveTextContent('0.002 ETH');
    expect(fact('Platform fee')).toHaveTextContent('5 CHF');
    expect(fact('Exchange rate')).toHaveTextContent('1 ETH = 0.04545 BTC');
    expect(fact('Final rate')).toHaveTextContent('1 ETH = 0.04566 BTC');
    expect(fact('Payment method')).toHaveTextContent('Crypto');
    expect(fact('DFX reference')).toHaveTextContent('DFX-123');
    const chain = screen.getByRole('region', { name: 'Chain transactions' });
    expect(chain).toHaveTextContent('bitcoin');
    expect(chain).toHaveTextContent('−1 BTC');
    expect(chain).toHaveTextContent(shown(BLOCK));
    expect(chain).toHaveTextContent('btc-tx');
    expect(chain).toHaveTextContent('+22 ETH');
    expect(chain).toHaveTextContent('eth-tx');
    expect(screen.queryByText('Not confirmed yet')).not.toBeInTheDocument();
  });

  it('shows the rate of a buy and of a sale as the price of one unit of what was received', async () => {
    // A buy of 0.0125 BTC for 1000 CHF: 80000 CHF per BTC (units of `from` per unit of `to`).
    const buy: BusinessDetail = {
      ...swap,
      id: 'd-buy',
      kind: 'buy',
      legs: [{ assetId: 'bitcoin:BTC', amount: '0.0125', direction: 'in' }],
      fiatLegs: [{ currency: 'CHF', amount: '1000', direction: 'out' }],
      fees: [],
      rates: [
        { from: 'CHF', to: 'bitcoin:BTC', rate: '80000', kind: 'exchange' },
        { from: 'CHF', to: 'bitcoin:BTC', rate: '80792', kind: 'final' },
      ],
      paymentMethod: 'bank',
      chainTransactions: [],
    };
    // A sale of 0.01 BTC for 800 EUR: 0.0000125 BTC per EUR.
    const sale: BusinessDetail = {
      ...buy,
      id: 'd-sale',
      kind: 'sell',
      legs: [{ assetId: 'bitcoin:BTC', amount: '0.01', direction: 'out' }],
      fiatLegs: [{ currency: 'EUR', amount: '800', direction: 'in' }],
      rates: [{ from: 'bitcoin:BTC', to: 'EUR', rate: '0.0000125', kind: 'exchange' }],
    };
    mockUseWalletApi.mockReturnValue(client({ getHistoryEntry: jest.fn().mockResolvedValue(buy) }));
    const view = await show('d-buy');
    expect(fact('Exchange rate')).toHaveTextContent('1 BTC = 80000 CHF');
    expect(fact('Final rate')).toHaveTextContent('1 BTC = 80792 CHF');
    view.unmount();

    mockUseWalletApi.mockReturnValue(client({ getHistoryEntry: jest.fn().mockResolvedValue(sale) }));
    await show('d-sale');
    expect(fact('Exchange rate')).toHaveTextContent('1 EUR = 0.0000125 BTC');
    expect(screen.queryByText('Final rate')).not.toBeInTheDocument();
  });

  it('shows an open sale with its proceeds «about» and the payout account, a fixed one with its proceeds', async () => {
    // The production case of 15 December 2026: 0.00026 BTC sold for about 10.53 EUR to the IBAN CH93 … 2957.
    const open: BusinessDetail = {
      ...swap,
      id: 'h-sale-open',
      kind: 'sell',
      state: 'pending',
      legs: [{ assetId: 'bitcoin:BTC', amount: '0.00026', direction: 'out' }],
      fiatLegs: [{ currency: 'EUR', amount: '10.53', direction: 'in', estimated: true }],
      fees: [],
      rates: [],
      payoutAccount: 'CH…2957',
      chainTransactions: [],
    };
    mockUseWalletApi.mockReturnValue(client({ getHistoryEntry: jest.fn().mockResolvedValue(open) }));
    const view = await show('h-sale-open');
    expect(fact(SALE_PROCEEDS)).toHaveTextContent('about 10.53 EUR');
    expect(fact(SALE_PAYOUT_ACCOUNT)).toHaveTextContent('CH…2957');
    expect(screen.queryByText('Fiat amount', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Recipient', { selector: 'dt' })).not.toBeInTheDocument();
    view.unmount();

    // Once DFX fixed the rate, the proceeds are the amount itself; without an account no payout account is named.
    const fixed: BusinessDetail = {
      ...open,
      id: 'h-sale-done',
      state: 'completed',
      fiatLegs: [{ currency: 'EUR', amount: '10.40', direction: 'in' }],
      payoutAccount: null,
    };
    mockUseWalletApi.mockReturnValue(client({ getHistoryEntry: jest.fn().mockResolvedValue(fixed) }));
    await show('h-sale-done');
    expect(fact(SALE_PROCEEDS)).toHaveTextContent('+10.40 EUR');
    expect(fact(SALE_PROCEEDS)).not.toHaveTextContent('about');
    expect(screen.queryByText(SALE_PAYOUT_ACCOUNT, { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('shows a returned bank payout of the fiat balance with what came back and its balance movements', async () => {
    const payout: BusinessDetail = {
      id: 'f-Zm9vYmFy',
      kind: 'payout',
      state: 'returned',
      time: CREATED,
      legs: [],
      fiatLegs: [
        { currency: 'EUR', amount: '50.00', direction: 'out' },
        { currency: 'EUR', amount: '50.00', direction: 'in' },
      ],
      chainTxIds: [],
      dfxReference: '4711',
      fees: [],
      rates: [],
      paymentMethod: null,
      times: { created: CREATED },
      chainTransactions: [],
      dfx: null,
      fiatMovements: [
        { id: 'm1', type: 'PayoutReserved', currency: 'EUR', amount: '50.00', direction: 'out', time: CREATED },
        { id: 'm2', type: 'PayoutSent', currency: 'EUR', amount: '50.00', direction: 'out', time: UPDATED },
        { id: 'm3', type: 'PayoutReturned', currency: 'EUR', amount: '50.00', direction: 'in', time: COMPLETED },
        { id: 'm4', type: 'SomethingNew', currency: 'EUR', amount: '1.00', direction: 'in', time: 'broken' },
      ],
    };
    const api = client({ getHistoryEntry: jest.fn().mockResolvedValue(payout) });
    mockUseWalletApi.mockReturnValue(api);

    await show('f-Zm9vYmFy');

    expect(api.getHistoryEntry).toHaveBeenCalledWith('f-Zm9vYmFy');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Bank payout');
    // The headline is what was paid out; what came back is a fact of its own.
    expect(screen.getByText('−50.00 EUR', { selector: 'p' })).toBeInTheDocument();
    expect(fact('Status')).toHaveTextContent('Returned');
    expect(fact('Returned to you')).toHaveTextContent('+50.00 EUR');
    // The DFX order id of an entry of the fiat balance.
    expect(fact('DFX reference')).toHaveTextContent('4711');
    expect(screen.queryByText('Fiat amount', { selector: 'dt' })).not.toBeInTheDocument();
    const movements = within(screen.getByRole('region', { name: 'Balance movements' })).getAllByTestId(
      'business-fiat-movement',
    );
    expect(movements.map((item) => item.textContent)).toEqual([
      `Reserved for a payout−50.00 EUR${shown(CREATED)}`,
      `Payout sent−50.00 EUR${shown(UPDATED)}`,
      `Payout returned+50.00 EUR${shown(COMPLETED)}`,
      'Balance movement+1.00 EUR',
    ]);
    expect(screen.queryByRole('region', { name: 'Chain transactions' })).not.toBeInTheDocument();
  });

  it('shows a returned bank deposit with both legs and nothing as returned to the user', async () => {
    const deposit: BusinessDetail = {
      id: 'd-T-9',
      kind: 'deposit',
      state: 'returned',
      time: CREATED,
      legs: [],
      fiatLegs: [
        { currency: 'EUR', amount: '100.00', direction: 'in' },
        { currency: 'EUR', amount: '99.00', direction: 'out' },
      ],
      chainTxIds: [],
      dfxReference: 'T-9',
    };
    mockUseWalletApi.mockReturnValue(client({ getHistoryEntry: jest.fn().mockResolvedValue(deposit) }));

    await show('d-T-9');

    expect(screen.getByText('+100.00 EUR / −99.00 EUR', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Returned to you', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('shows no balance movements and nothing that came back for an entry without them', async () => {
    mockUseWalletApi.mockReturnValue(client());
    await show();
    expect(screen.queryByRole('region', { name: 'Balance movements' })).not.toBeInTheDocument();
    expect(screen.queryByText('Returned to you', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('shows a chain transaction only DFX reported, an unconfirmed one and one to the wallet itself', async () => {
    mockUseWalletApi.mockReturnValue(
      client({
        getHistoryEntry: jest.fn().mockResolvedValue({
          ...swap,
          kind: 'self',
          times: { created: CREATED, updated: UPDATED, completed: null },
          chainTransactions: [
            {
              networkId: 'bitcoin',
              txId: 'dfx-only',
              direction: 'in',
              amount: null,
              assetId: 'bitcoin:BTC',
              confirmed: false,
              blockTime: null,
            },
            { networkId: 'bitcoin', txId: 'own', direction: 'self', amount: '0.5', assetId: 'bitcoin:BTC' },
          ],
        }),
      }),
    );

    await show();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sent to yourself');
    expect(screen.queryByText('Completed', { selector: 'dt' })).not.toBeInTheDocument();
    const rows = within(screen.getByRole('region', { name: 'Chain transactions' })).getAllByRole('listitem');
    expect(within(rows[0]).getByText('BTC')).toHaveClass('text-[#8A5A00]');
    expect(rows[0]).toHaveTextContent('Not confirmed yet');
    expect(rows[0]).not.toHaveTextContent('null');
    expect(within(rows[1]).getByText('0.5 BTC')).not.toHaveClass('text-[#8A5A00]');
    expect(rows[1]).not.toHaveTextContent('Not confirmed yet');
  });

  it('links every chain transaction of a Bitcoin chain to its block explorer, also an unconfirmed one', async () => {
    const confirmed = 'a'.repeat(64);
    const unconfirmed = 'b'.repeat(64);
    mockUseWalletApi.mockReturnValue(
      client({
        getHistoryEntry: jest.fn().mockResolvedValue({
          ...swap,
          chainTransactions: [
            { networkId: 'Bitcoin', txId: confirmed, direction: 'out', amount: '1', assetId: 'Bitcoin:BTC' },
            {
              networkId: 'BitcoinTestnet4',
              txId: unconfirmed,
              direction: 'in',
              amount: null,
              assetId: 'BitcoinTestnet4:BTC',
              confirmed: false,
            },
            {
              networkId: 'BitcoinRegtest',
              txId: 'c'.repeat(64),
              direction: 'in',
              amount: '1',
              assetId: 'BitcoinRegtest:BTC',
            },
            {
              networkId: 'Ethereum',
              txId: `0x${'d'.repeat(64)}`,
              direction: 'in',
              amount: '22',
              assetId: 'Ethereum:ETH',
            },
          ],
        }),
      }),
    );

    await show();

    const rows = within(screen.getByRole('region', { name: 'Chain transactions' })).getAllByRole('listitem');
    const link = (row: HTMLElement) => within(row).getByRole('link', { name: 'View in block explorer' });
    expect(link(rows[0])).toHaveAttribute('href', `https://mempool.space/tx/${confirmed}`);
    expect(rows[1]).toHaveTextContent('Not confirmed yet');
    expect(link(rows[1])).toHaveAttribute('href', `https://mempool.space/testnet4/tx/${unconfirmed}`);
    for (const row of rows.slice(0, 2)) {
      expect(link(row)).toHaveAttribute('target', '_blank');
      expect(link(row)).toHaveAttribute('rel', 'noopener noreferrer');
    }
    // A regtest chain is local and no other chain has an explorer the wallet knows: no link there.
    expect(within(rows[2]).queryByRole('link')).not.toBeInTheDocument();
    expect(within(rows[3]).queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows a Lightning payment of the merged history with how it was paid and what wallet-api names of it', async () => {
    const invoice = `lnbc10u1p${'q'.repeat(60)}`;
    mockUseWalletApi.mockReturnValue(
      client({
        getHistoryEntry: jest.fn().mockResolvedValue({
          id: 's-abc',
          kind: 'receive',
          state: 'completed',
          time: CREATED,
          legs: [{ assetId: 'Spark:BTC', amount: '0.00001', direction: 'in' }],
          fiatLegs: [],
          fees: [],
          rates: [],
          paymentMethod: null,
          chainTransactions: [],
          dfx: null,
          spark: { paymentId: 'p-1', method: 'lightning', invoice, address: null, description: 'Coffee' },
        }),
      }),
    );

    await show('s-abc');

    expect(screen.getByText('+0.00001 BTC', { selector: 'p' })).toBeInTheDocument();
    expect(fact('Payment')).toHaveTextContent('Lightning');
    expect(fact('Description')).toHaveTextContent('Coffee');
    expect(fact('Lightning invoice')).toHaveTextContent(invoice);
    // wallet-api names no Spark address of a received payment: the row is left out.
    expect(screen.queryByText('Spark address', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Chain transactions' })).not.toBeInTheDocument();
  });

  it('shows a payment to a Spark address with that address', async () => {
    const address = `spark1${'p'.repeat(62)}`;
    mockUseWalletApi.mockReturnValue(
      client({
        getHistoryEntry: jest.fn().mockResolvedValue({
          id: 's-def',
          kind: 'send',
          state: 'completed',
          time: CREATED,
          legs: [{ assetId: 'Spark:BTC', amount: '0.000005', direction: 'out' }],
          spark: { paymentId: 'p-2', method: 'spark', invoice: null, address, description: null },
        }),
      }),
    );

    await show('s-def');

    expect(fact('Payment')).toHaveTextContent('Spark');
    expect(fact('Spark address')).toHaveTextContent(address);
    expect(screen.queryByText('Lightning invoice', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Description', { selector: 'dt' })).not.toBeInTheDocument();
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
          dfx: { uid: 'T-1', state: 'KycRequired', reason: 'KycDataNeeded' },
        }),
      }),
    );

    await show('h2');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Bought');
    expect(screen.getByText('−100 EUR', { selector: 'p' })).toHaveClass('text-[#8A5A00]');
    expect(fact('Status')).toHaveTextContent('Pending');
    expect(fact('Status')).toHaveClass('text-[#8A5A00]');
    // The state the DFX API reports, with its reason, in the texts of the app's transaction screen.
    expect(fact('DFX status')).toHaveTextContent('KYC required');
    expect(fact('Reason')).toHaveTextContent('KYC data needed');
    expect(fact('Created')).toHaveTextContent(shown(CREATED));
    expect(screen.queryByText('Updated', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Fiat amount', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Payment method', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Chain transactions' })).not.toBeInTheDocument();
  });

  it.each(['failed', 'returned'] as const)('names a %s sell as ended, not as pending', async (state) => {
    mockUseWalletApi.mockReturnValue(
      client({
        getHistoryEntry: jest.fn().mockResolvedValue({
          ...swap,
          kind: 'sell',
          state,
          dfx: { uid: 'T-2', state: state === 'failed' ? 'Failed' : 'Returned', reason: 'constructor' },
        }),
      }),
    );

    await show();

    // An ended entry shows what it paid; its `in` leg is what came back (wallet-api#120).
    expect(screen.getByText('−1 BTC', { selector: 'p' })).not.toHaveClass('text-[#8A5A00]');
    expect(fact('Returned to you')).toHaveTextContent('+22 ETH');
    expect(fact('Status')).toHaveClass('text-dfxRedBlue-400');
    expect(fact('Status')).toHaveTextContent(state === 'failed' ? 'Failed' : 'Returned');
    expect(fact('DFX status')).toHaveTextContent(state === 'failed' ? 'Failed' : 'Refunded');
    // A reason the app does not list (here an inherited name) is left out.
    expect(screen.queryByText('Reason', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('leaves out a DFX state the app does not list', async () => {
    mockUseWalletApi.mockReturnValue(
      client({
        getHistoryEntry: jest
          .fn()
          .mockResolvedValue({ ...swap, dfx: { uid: 'T-3', state: 'SomethingNew', reason: null } }),
      }),
    );

    await show();

    expect(fact('Status')).not.toHaveClass('text-dfxRedBlue-400');
    expect(screen.queryByText('DFX status', { selector: 'dt' })).not.toBeInTheDocument();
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
    // Without the glass design the page has that sentence alone.
    expect(screen.queryByTestId('passkey-tx-pending')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).not.toHaveClass('sr-only');

    await act(async () => first.reject(new Error('down')));
    expect(screen.getByRole('alert')).toHaveTextContent(ENTRY_LOAD_ERROR);

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Swapped');
  });

  it('shows placeholders in the glass design when a link opened it, and none next to a failed load', async () => {
    const first = deferred<never>();
    mockUseWalletApi.mockReturnValue(client({ getHistoryEntry: jest.fn().mockReturnValue(first.promise) }));
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyBusinessDetail id="h1" onBack={onBack} fallback={<p>Bitcoin transaction</p>} />
      </GlassDesignContext.Provider>,
    );
    await act(async () => undefined);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Transaction');
    // The page names nothing it does not know, every value is a placeholder.
    const pending = screen.getByTestId('passkey-tx-pending');
    expect(screen.getByTestId('passkey-tx-pending-amount')).toHaveTextContent(/^$/);
    expect(Array.from(pending.querySelectorAll('dt')).map((term) => term.textContent)).toEqual([
      'Status',
      'Created',
      '',
      '',
    ]);
    pending.querySelectorAll('dd').forEach((value) => {
      expect(value).toHaveTextContent(/^$/);
      expect(within(value).getByTestId('passkey-tx-placeholder')).toBeInTheDocument();
    });

    await act(async () => first.reject(new Error('down')));
    expect(screen.getByRole('alert')).toHaveTextContent(ENTRY_LOAD_ERROR);
    expect(screen.queryByTestId('passkey-tx-placeholder')).not.toBeInTheDocument();
  });

  it('gives the loading and the loaded entry the same card in the glass design', async () => {
    const later = deferred<BusinessDetail>();
    mockUseWalletApi.mockReturnValue(client({ getHistoryEntry: jest.fn().mockReturnValue(later.promise) }));
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyBusinessDetail
          id="h1"
          known={knownEntry(swap, (key) => key, 'en-US')}
          onBack={onBack}
          fallback={<p>Bitcoin transaction</p>}
        />
      </GlassDesignContext.Provider>,
    );
    await act(async () => undefined);
    const card = () => {
      const list = screen.getByRole('main').querySelector('dl') as HTMLElement;
      return [list, list.children[0], list.querySelector('dt')].map((element) => element?.className);
    };
    const before = card();
    expect(before).toEqual(['passkey-row-card passkey-values mt-6', '', '']);
    await act(async () => later.resolve(swap));
    expect(screen.queryByTestId('passkey-tx-pending')).not.toBeInTheDocument();
    expect(card()).toEqual(before);
  });

  it('shows what the history row knew at once, and lets the loaded entry replace it', async () => {
    const later = deferred<BusinessDetail>();
    mockUseWalletApi.mockReturnValue(client({ getHistoryEntry: jest.fn().mockReturnValue(later.promise) }));
    // The row was read while the swap still ran.
    const row = knownEntry({ ...swap, state: 'processing' }, (key) => key, 'en-US');
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyBusinessDetail id="h1" known={row} onBack={onBack} fallback={<p>Bitcoin transaction</p>} />
      </GlassDesignContext.Provider>,
    );
    await act(async () => undefined);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Swapped');
    expect(screen.getByRole('status')).toHaveTextContent('Loading transaction…');
    expect(screen.getByTestId('passkey-tx-pending-amount')).toHaveTextContent('−1 BTC / +22 ETH');
    expect(fact('Status')).toHaveTextContent('Processing');
    expect(fact('Status')).toHaveClass('text-[#8A5A00]');
    expect(fact('Created')).toHaveTextContent(shown(CREATED));
    // DFX's own state is not on the row: a placeholder.
    expect(within(fact('DFX status')).getByTestId('passkey-tx-placeholder')).toBeInTheDocument();

    await act(async () => later.resolve(swap));
    expect(fact('Status')).toHaveTextContent('Completed');
    expect(screen.queryByText('Processing')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-tx-placeholder')).not.toBeInTheDocument();
    expect(screen.queryByText('Loading transaction…')).not.toBeInTheDocument();
  });

  it('marks a failed entry of the history row and names no date that is none', () => {
    const row = knownEntry({ ...swap, state: 'failed', time: 'no time' }, (key) => key, 'en-US');
    expect(row).toMatchObject({ status: 'Failed', statusTone: 'failed', tone: undefined, date: undefined });
  });

  it('shows no value of the history row next to a failed load, and Try again', async () => {
    mockUseWalletApi.mockReturnValue(client({ getHistoryEntry: jest.fn().mockRejectedValue(new Error('down')) }));
    const row = knownEntry(swap, (key) => key, 'en-US');
    render(<PasskeyBusinessDetail id="h1" known={row} onBack={onBack} fallback={<p>Bitcoin transaction</p>} />);
    await act(async () => undefined);
    expect(screen.getByRole('alert')).toHaveTextContent(ENTRY_LOAD_ERROR);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Transaction');
    expect(screen.queryByTestId('passkey-tx-pending-amount')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('hands an id the history does not hold (a Bitcoin txid of a payment wallet-api sends) to the Bitcoin transaction page', async () => {
    // Both switches on: the history answers, and the id is no entry of it.
    FeatureFlags.walletBitcoinCancel = true;
    const txid = 'f'.repeat(64);
    const api = client({
      getHistoryEntry: jest
        .fn()
        .mockRejectedValue({ statusCode: 404, code: 'HistoryEntryNotFound', message: 'HistoryEntryNotFound' }),
    });
    mockUseWalletApi.mockReturnValue(api);

    await show(txid);

    expect(api.getHistoryEntry).toHaveBeenCalledWith(txid);
    expect(screen.getByText('Bitcoin transaction')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });

  // Live updates (passkey-live.ts): a wallet-api event reads the open entry again in the background.
  it('reads the open entry again on a live event and keeps it shown until the answer is in', async () => {
    const later = deferred<BusinessDetail>();
    const api = client({
      getHistoryEntry: jest
        .fn()
        .mockResolvedValueOnce({ ...swap, state: 'pending' })
        .mockReturnValueOnce(later.promise),
    });
    mockUseWalletApi.mockReturnValue(api);
    await show();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Swapped');

    await act(async () => publishLiveVersion());
    expect(api.getHistoryEntry).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Loading transaction…')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Swapped');

    await act(async () => later.resolve(swap));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Swapped');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the open entry when the read of a live event fails, and hands over an entry that is gone', async () => {
    const api = client({
      getHistoryEntry: jest
        .fn()
        .mockResolvedValueOnce(swap)
        .mockRejectedValueOnce(new Error('down'))
        .mockRejectedValueOnce({ statusCode: 404, code: 'HistoryEntryNotFound', message: 'HistoryEntryNotFound' }),
    });
    mockUseWalletApi.mockReturnValue(api);
    await show();

    await act(async () => publishLiveVersion());
    expect(api.getHistoryEntry).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Swapped');

    await act(async () => publishLiveVersion());
    expect(screen.getByText('Bitcoin transaction')).toBeInTheDocument();
  });

  it('keeps the shown Bitcoin page mounted while a live event or the focus reads the id again', async () => {
    const later = deferred<never>();
    const notFound = { statusCode: 404, code: 'HistoryEntryNotFound', message: 'HistoryEntryNotFound' };
    const api = client({
      getHistoryEntry: jest
        .fn()
        .mockRejectedValueOnce(notFound)
        .mockReturnValueOnce(later.promise)
        .mockRejectedValueOnce(new Error('down')),
    });
    mockUseWalletApi.mockReturnValue(api);
    let mounts = 0;
    function Fallback(): JSX.Element {
      useEffect(() => {
        mounts += 1;
      }, []);
      return <p>Bitcoin transaction</p>;
    }
    render(<PasskeyBusinessDetail id="t1" onBack={onBack} fallback={<Fallback />} />);
    await act(async () => undefined);
    expect(screen.getByText('Bitcoin transaction')).toBeInTheDocument();
    expect(mounts).toBe(1);

    await act(async () => publishLiveVersion());
    expect(api.getHistoryEntry).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Bitcoin transaction')).toBeInTheDocument();
    expect(screen.queryByText('Loading transaction…')).not.toBeInTheDocument();
    await act(async () => later.reject(notFound));

    // A failed background read keeps the Bitcoin page as well.
    await act(async () => publishLiveVersion());
    expect(screen.getByText('Bitcoin transaction')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mounts).toBe(1);
  });

  it('shows the loading state and a failure again on a live event after a failed load', async () => {
    const later = deferred<never>();
    const api = client({
      getHistoryEntry: jest.fn().mockRejectedValueOnce(new Error('down')).mockReturnValueOnce(later.promise),
    });
    mockUseWalletApi.mockReturnValue(api);
    await show();
    expect(screen.getByRole('alert')).toHaveTextContent(ENTRY_LOAD_ERROR);

    await act(async () => publishLiveVersion());
    expect(screen.getByRole('status')).toHaveTextContent('Loading transaction…');
    await act(async () => later.reject(new Error('down')));
    expect(screen.getByRole('alert')).toHaveTextContent(ENTRY_LOAD_ERROR);
  });

  it('shows a named glass back circle on the business detail page', async () => {
    mockUseWalletApi.mockReturnValue(client());
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <PasskeyBusinessDetail id="h1" onBack={onBack} fallback={<p>Bitcoin transaction</p>} />
      </GlassDesignContext.Provider>,
    );
    await act(async () => undefined);
    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toHaveAttribute('data-glass', 'back');
    expect(back).toHaveClass('h-11', 'w-11');
    expect(back.textContent).toBe('');
    expect(back.querySelector('svg[aria-hidden="true"]')).toBeInTheDocument();
    expect(back.parentElement).toContainElement(screen.getByRole('heading', { level: 1 }));
    expect(screen.getByRole('main')).toHaveClass('passkey-tx-main');
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('leads back from an entry', async () => {
    mockUseWalletApi.mockReturnValue(client());
    await show();
    const back = screen.getByRole('button', { name: /Back$/ });
    expect(back).not.toHaveAttribute('data-glass');
    expect(back).toHaveTextContent(/←\s*Back$/);
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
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

    expect(api.getHistoryReceipt).toHaveBeenCalledWith('h1', { currency: 'eur', language: 'de' });
    expect(mockSaveFile).toHaveBeenCalledWith(file, 'dfx-receipt-h1.pdf');
    expect(screen.getByRole('button', { name: 'Download receipt (PDF)' })).toBeEnabled();
  });

  describe('the receipt currency on wallet-api (switch walletDataCentral on)', () => {
    beforeEach(() => {
      FeatureFlags.walletDataCentral = true;
    });

    it('asks wallet-api for the display currency, not the device', async () => {
      mockWalletSettings.mockResolvedValue({ currency: 'EUR' });
      const file = { data: new Blob(['%PDF']), headers: {} };
      const api = client({ getHistoryReceipt: jest.fn().mockResolvedValue(file) });
      mockUseWalletApi.mockReturnValue(api);

      await show();
      expect(mockWalletSettings).not.toHaveBeenCalled();
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Download receipt (PDF)' })));

      expect(mockWalletSettings).toHaveBeenCalledWith(expect.objectContaining({ token: 'wallet-token' }));
      expect(api.getHistoryReceipt).toHaveBeenCalledWith('h1', { currency: 'eur', language: 'de' });
      expect(mockSaveFile).toHaveBeenCalledWith(file, 'dfx-receipt-h1.pdf');
      expect(localStorage.getItem(WALLET_CURRENCY_KEY)).toBeNull();
    });

    it('ignores a currency an earlier build kept on the device', async () => {
      localStorage.setItem(WALLET_CURRENCY_KEY, 'USD');
      mockWalletSettings.mockResolvedValue({ currency: 'EUR' });
      const api = client({ getHistoryReceipt: jest.fn().mockResolvedValue({ data: new Blob(['%PDF']), headers: {} }) });
      mockUseWalletApi.mockReturnValue(api);

      await show();
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Download receipt (PDF)' })));

      expect(api.getHistoryReceipt).toHaveBeenCalledWith('h1', { currency: 'eur', language: 'de' });
    });

    it.each([
      ['wallet-api has walletSettings off', () => mockWalletSettings.mockRejectedValue({ statusCode: 403 })],
      ['the read fails', () => mockWalletSettings.mockRejectedValue(new Error('down'))],
      ['the answer names an unknown currency', () => mockWalletSettings.mockResolvedValue({ currency: 'GBP' })],
    ])('asks for CHF when %s', async (_case, arrange) => {
      arrange();
      const api = client({ getHistoryReceipt: jest.fn().mockResolvedValue({ data: new Blob(['%PDF']), headers: {} }) });
      mockUseWalletApi.mockReturnValue(api);

      await show();
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Download receipt (PDF)' })));

      expect(api.getHistoryReceipt).toHaveBeenCalledWith('h1', { currency: 'chf', language: 'de' });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('asks for CHF without an open session, and nothing of wallet-api', async () => {
      const api = client({ getHistoryReceipt: jest.fn().mockResolvedValue({ data: new Blob(['%PDF']), headers: {} }) });
      mockUseWalletApi.mockReturnValue(api);

      await show();
      await act(async () => setOpenPasskey(undefined));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Download receipt (PDF)' })));

      expect(mockWalletSettings).not.toHaveBeenCalled();
      expect(api.getHistoryReceipt).toHaveBeenCalledWith('h1', { currency: 'chf', language: 'de' });
    });
  });

  // CONTRIBUTING.md, "Password wallets are equal to PRF wallets": the entry and its receipt need no key and no login
  // state beyond the wallet-api session, so a session the password opened gets them alike.
  it('shows an entry of a password wallet and downloads its receipt as for a PRF wallet', async () => {
    setOpenPasskey({ token: 'password-token', bitcoinNetwork: 'mainnet', password: { lock: jest.fn() } as never });
    const file = { data: new Blob(['%PDF']), headers: {} };
    const api = client({ getHistoryReceipt: jest.fn().mockResolvedValue(file) });
    mockUseWalletApi.mockReturnValue(api);

    await show();
    expect(mockUseWalletApi).toHaveBeenCalledWith('password-token');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Swapped');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Download receipt (PDF)' })));

    expect(api.getHistoryReceipt).toHaveBeenCalledWith('h1', { currency: 'chf', language: 'de' });
    expect(mockSaveFile).toHaveBeenCalledWith(file, 'dfx-receipt-h1.pdf');
  });

  it.each([
    [{ statusCode: 409, code: 'TransactionDropped' }, RECEIPT_ERRORS.TransactionDropped],
    [{ statusCode: 503, code: 'PricesNotSynced' }, RECEIPT_ERRORS.PricesNotSynced],
    [{ statusCode: 429, code: 'ReceiptRateLimited' }, RECEIPT_ERRORS.ReceiptRateLimited],
    [{ statusCode: 403, code: 'WalletFeatureDisabled' }, RECEIPT_ERRORS.other],
    [{ statusCode: 404, code: 'HistoryEntryNotFound' }, RECEIPT_ERRORS.other],
    [{ statusCode: 429, code: 'DfxHistoryRateLimited' }, RECEIPT_ERRORS.other],
    [new Error('down'), RECEIPT_ERRORS.other],
  ])('names a refused receipt (%p)', async (error, message) => {
    mockLanguage = undefined;
    const api = client({ getHistoryReceipt: jest.fn().mockRejectedValue(error) });
    mockUseWalletApi.mockReturnValue(api);

    await show();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Download receipt (PDF)' })));

    expect(api.getHistoryReceipt).toHaveBeenCalledWith('h1', { currency: 'chf', language: 'en' });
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
