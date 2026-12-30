const mockFlow = jest.fn();
const mockPayBitcoin = jest.fn();
const mockResubmit = jest.fn();
const mockStatus = jest.fn();
const mockPaySpark = jest.fn();
const mockSpendable = jest.fn();
let mockSpark: unknown;
let mockConfirmation: unknown;
jest.mock('../components/home/wallet-swap/wallet-swap-flow', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockFlow(props);
    return <div data-testid="flow" />;
  },
}));
jest.mock('../components/home/wallet-swap/wallet-swap-bitcoin', () => ({
  payBitcoinSwap: (...args: unknown[]) => mockPayBitcoin(...args),
  resubmitBitcoinSwap: (...args: unknown[]) => mockResubmit(...args),
  bitcoinSwapStatus: (...args: unknown[]) => mockStatus(...args),
}));
jest.mock('../components/home/wallet-swap/wallet-swap-spark.hook', () => ({
  useSparkSwapPayment: (spark: unknown) => ({
    pay: (...args: unknown[]) => mockPaySpark(spark, ...args),
    confirmation: mockConfirmation,
  }),
}));
jest.mock('../components/home/wallet/passkey-spark', () => ({ usePasskeySpark: () => mockSpark }));
jest.mock('../components/home/wallet/passkey-spendable', () => ({ loadPasskeySpendable: () => mockSpendable() }));
jest.mock('../components/home/wallet-trade-kit/sign-in-frame', () => ({ TradeSignInFrame: () => null }));

import { render } from '@testing-library/react';
import { keepSwapPayment, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import WalletSwapPage from '../components/home/wallet-swap/wallet-swap-page';
import type { SwapClient, SwapOrder, SwapPair } from '../components/home/wallet-swap/wallet-swap-types';

const asset = (network: string, dfxAssetId: number) => ({
  id: `BTC@${network}`,
  symbol: 'BTC',
  network,
  decimals: 8,
  dfxAssetId,
});
const LIGHTNING: SwapPair = {
  source: asset('Lightning', 2),
  target: asset('Bitcoin', 1),
  payment: 'lightning',
  login: 'bitcoin',
};
const BITCOIN: SwapPair = {
  source: asset('Bitcoin', 1),
  target: asset('Spark', 3),
  payment: 'bitcoin',
  login: 'spark',
};
const ORDER = { id: 5 } as SwapOrder;

const running = (sats: number | null) => ({ status: 'open', wallet: { balance: { sats } } });
const actions = { order: jest.fn(), onDone: jest.fn(), onBusy: jest.fn(), onVerify: jest.fn() };
const page = (patch: Partial<typeof actions> = {}) => (
  <WalletSwapPage pairs={[LIGHTNING, BITCOIN]} {...actions} {...patch} />
);
const shown = () =>
  mockFlow.mock.calls[mockFlow.mock.calls.length - 1][0] as Record<string, unknown> & { client: SwapClient };

beforeEach(() => {
  jest.resetAllMocks();
  mockSpark = running(1_000_000);
  mockConfirmation = undefined;
});
afterEach(() => setOpenPasskey(undefined));

describe('WalletSwapPage', () => {
  it('hands the page its pairs, its ways out and the step the payment waits at', () => {
    const view = render(page());
    const { onDone, onBusy, onVerify } = actions;
    expect(shown()).toMatchObject({ pairs: [LIGHTNING, BITCOIN], onDone, onBusy, onVerify, confirmation: undefined });
    mockConfirmation = { feeSats: 12 };
    view.rerender(page());
    expect(shown().confirmation).toBe(mockConfirmation);
  });

  it.each([
    ['a balance', running(1_500_000), { value: 0.015, loading: false }],
    ['an empty wallet', running(0), { value: 0, loading: false }],
    ['no balance yet', running(null), { value: undefined, loading: true }],
    ['a session that is not there yet', undefined, { value: undefined, loading: true }],
    ['no Lightning', { status: 'unavailable' }, { value: undefined, loading: false }],
  ])('reads the Lightning balance of the session: %s', (_, spark, lightning) => {
    mockSpark = spark;
    render(page());
    expect(shown().lightning).toEqual(lightning);
  });

  it('orders by the ids of the assets at DFX, with the newest sign-in and the same client', async () => {
    const view = render(page());
    const { client } = shown();
    const order = jest.fn().mockResolvedValue(ORDER);
    view.rerender(page({ order }));
    // The page would ask for another order if its client changed with every render.
    expect(shown().client).toBe(client);
    await expect(client.order({ ...LIGHTNING, amount: 0.01 })).resolves.toBe(ORDER);
    await client.order({ ...BITCOIN, amount: 0.02 });
    // Each order names the address DFX pays it out to: the one of its target.
    expect(order.mock.calls).toEqual([
      [{ sourceAssetId: 2, targetAssetId: 1, amount: 0.01, login: 'bitcoin' }],
      [{ sourceAssetId: 1, targetAssetId: 3, amount: 0.02, login: 'spark' }],
    ]);
    expect(actions.order).not.toHaveBeenCalled();
  });

  it('pays a Bitcoin source and a Lightning source each on its own way of the wallet', async () => {
    const view = render(page());
    const { client } = shown();
    mockPayBitcoin.mockResolvedValue({ kind: 'sent', paymentId: 'txid' });
    await expect(client.pay(BITCOIN, ORDER)).resolves.toEqual({ kind: 'sent', paymentId: 'txid' });
    expect(mockPayBitcoin).toHaveBeenCalledWith(BITCOIN, ORDER);
    expect(mockPaySpark).not.toHaveBeenCalled();

    mockSpark = running(2);
    view.rerender(page());
    mockPaySpark.mockResolvedValue({ kind: 'cancelled' });
    await expect(client.pay(LIGHTNING, ORDER)).resolves.toEqual({ kind: 'cancelled' });
    expect(mockPaySpark).toHaveBeenCalledWith(mockSpark, LIGHTNING, ORDER);
    expect(mockPayBitcoin).toHaveBeenCalledTimes(1);
  });

  it('reads the state of a Bitcoin payment from wallet-api and knows the one of a Lightning payment', async () => {
    render(page());
    const { client } = shown();
    mockStatus.mockResolvedValue('confirmed');
    await expect(client.paymentStatus(LIGHTNING, 'send-1')).resolves.toBe('sent');
    expect(mockStatus).not.toHaveBeenCalled();
    await expect(client.paymentStatus(BITCOIN, 'txid')).resolves.toBe('confirmed');
    expect(mockStatus).toHaveBeenCalledWith('txid');
  });

  it('answers the spendable Bitcoin of wallet-api, or nothing without its answer', async () => {
    render(page());
    const { client } = shown();
    mockSpendable.mockResolvedValueOnce({ sats: 4_000_000 });
    await expect(client.balance()).resolves.toBe(0.04);
    mockSpendable.mockResolvedValueOnce(undefined);
    await expect(client.balance()).resolves.toBeUndefined();
  });

  it('shows the kept payment of the open wallet only, and submits that one again', async () => {
    render(page());
    const { client } = shown();
    expect(client.kept()).toBeUndefined();
    const session: OpenPasskey = { token: 'swap-page', bitcoinNetwork: 'regtest' };
    const kept = { pair: BITCOIN, order: ORDER, text: 'x', failure: new Error('x') };
    keepSwapPayment(session, kept);
    expect(client.kept()).toBeUndefined();
    setOpenPasskey(session);
    expect(client.kept()).toBe(kept);
    mockResubmit.mockResolvedValue({ kind: 'sent', paymentId: 'txid' });
    await expect(client.resubmit(kept)).resolves.toEqual({ kind: 'sent', paymentId: 'txid' });
    expect(mockResubmit).toHaveBeenCalledWith(kept);
  });
});
