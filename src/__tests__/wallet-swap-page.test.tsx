const mockFlow = jest.fn();
const mockPayBitcoin = jest.fn();
const mockResubmit = jest.fn();
const mockStatus = jest.fn();
const mockSpendable = jest.fn();
const mockKeptOutcome = jest.fn();
const mockRestore = jest.fn();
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
  bitcoinKeptOutcome: (...args: unknown[]) => mockKeptOutcome(...args),
  restoreBitcoinSwap: (...args: unknown[]) => mockRestore(...args),
}));
jest.mock('../components/home/wallet/passkey-spendable', () => ({ readPasskeySpendable: () => mockSpendable() }));
jest.mock('../components/home/wallet-trade-kit/sign-in-frame', () => ({ TradeSignInFrame: () => null }));

import { render } from '@testing-library/react';
import { keepSwapPayment, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import WalletSwapPage from '../components/home/wallet-swap/wallet-swap-page';
import type { SwapClient, SwapOrder, SwapPair } from '../components/home/wallet-swap/wallet-swap-types';

const asset = (symbol: string, network: string, dfxAssetId: number) => ({
  id: `${symbol}@${network}`,
  symbol,
  network,
  decimals: 8,
  dfxAssetId,
});
// Every pair is paid from the wallet's Bitcoin (swapPairs of passkey-swap.ts).
const TO_LIGHTNING: SwapPair = {
  source: asset('BTC', 'Bitcoin', 1),
  target: asset('BTC', 'Spark', 3),
  payment: 'bitcoin',
  login: 'spark',
};
const TO_USDT: SwapPair = {
  source: asset('BTC', 'Bitcoin', 1),
  target: asset('USDT', 'Bitcoin', 4),
  payment: 'bitcoin',
  login: 'bitcoin',
};
const ORDER = { id: 5 } as SwapOrder;

const actions = { order: jest.fn(), onDone: jest.fn(), onBusy: jest.fn(), onVerify: jest.fn() };
const page = (patch: Partial<typeof actions> = {}) => (
  <WalletSwapPage pairs={[TO_LIGHTNING, TO_USDT]} {...actions} {...patch} />
);
const shown = () =>
  mockFlow.mock.calls[mockFlow.mock.calls.length - 1][0] as Record<string, unknown> & { client: SwapClient };

beforeEach(() => {
  jest.resetAllMocks();
});
afterEach(() => setOpenPasskey(undefined));

describe('WalletSwapPage', () => {
  it('hands the page its pairs and its ways out, and nothing else', () => {
    render(page());
    const { onDone, onBusy, onVerify } = actions;
    expect(shown()).toEqual({ pairs: [TO_LIGHTNING, TO_USDT], client: shown().client, onDone, onBusy, onVerify });
  });

  it('orders by the ids of the assets at DFX, with the newest sign-in and the same client', async () => {
    const view = render(page());
    const { client } = shown();
    const order = jest.fn().mockResolvedValue(ORDER);
    view.rerender(page({ order }));
    // The page would ask for another order if its client changed with every render.
    expect(shown().client).toBe(client);
    await expect(client.order({ ...TO_USDT, amount: 0.01 })).resolves.toBe(ORDER);
    await client.order({ ...TO_LIGHTNING, amount: 0.02 });
    // Each order names the address DFX pays it out to: the one of its target.
    expect(order.mock.calls).toEqual([
      [{ sourceAssetId: 1, targetAssetId: 4, amount: 0.01, login: 'bitcoin' }],
      [{ sourceAssetId: 1, targetAssetId: 3, amount: 0.02, login: 'spark' }],
    ]);
    expect(actions.order).not.toHaveBeenCalled();
  });

  it("pays every pair on the wallet's Bitcoin payment way", async () => {
    render(page());
    const { client } = shown();
    mockPayBitcoin.mockResolvedValue({ kind: 'sent', paymentId: 'txid' });
    for (const pair of [TO_LIGHTNING, TO_USDT]) {
      await expect(client.pay(pair, ORDER)).resolves.toEqual({ kind: 'sent', paymentId: 'txid' });
      expect(mockPayBitcoin).toHaveBeenLastCalledWith(pair, ORDER);
    }
    expect(mockPayBitcoin).toHaveBeenCalledTimes(2);
  });

  it("reads the state of a payment from wallet-api's account, by the id of the payment alone", async () => {
    render(page());
    const { client } = shown();
    mockStatus.mockResolvedValue('confirmed');
    await expect(client.paymentStatus(TO_LIGHTNING, 'txid')).resolves.toBe('confirmed');
    expect(mockStatus.mock.calls).toEqual([['txid']]);
  });

  it('answers the spendable Bitcoin of wallet-api, nothing without an open wallet, and rejects without its answer', async () => {
    render(page());
    const { client } = shown();
    mockSpendable.mockResolvedValueOnce({ sats: 4_000_000 });
    await expect(client.balance()).resolves.toBe(0.04);
    mockSpendable.mockResolvedValueOnce(undefined);
    await expect(client.balance()).resolves.toBeUndefined();
    // A read wallet-api did not answer says nothing about the balance: the page is told, and repeats it.
    const offline = new Error('offline');
    mockSpendable.mockRejectedValueOnce(offline);
    await expect(client.balance()).rejects.toBe(offline);
  });

  it("reads wallet-api's word about a kept payment that waits for Try again", async () => {
    render(page());
    const { client } = shown();
    const kept = { pair: TO_LIGHTNING, order: ORDER, text: 'x', failure: new Error('x') };
    mockKeptOutcome.mockResolvedValue({ kind: 'sent', paymentId: 'txid' });
    await expect(client.keptOutcome(kept)).resolves.toEqual({ kind: 'sent', paymentId: 'txid' });
    expect(mockKeptOutcome).toHaveBeenCalledWith(kept);
  });

  it("finds a payment on its way again in wallet-api's account, among the pairs of the page", async () => {
    render(page());
    const { client } = shown();
    const kept = { pair: TO_LIGHTNING, order: ORDER, text: 'x', failure: undefined, lost: true, follow: 'txid' };
    mockRestore.mockResolvedValueOnce(kept);
    await expect(client.restore([TO_LIGHTNING, TO_USDT])).resolves.toBe(kept);
    expect(mockRestore).toHaveBeenCalledWith([TO_LIGHTNING, TO_USDT]);
    // A read wallet-api did not answer is the page's to repeat.
    const offline = new Error('offline');
    mockRestore.mockRejectedValueOnce(offline);
    await expect(client.restore([TO_LIGHTNING])).rejects.toBe(offline);
  });

  it('shows the kept payment of the open wallet only, and submits that one again', async () => {
    render(page());
    const { client } = shown();
    expect(client.kept()).toBeUndefined();
    const session: OpenPasskey = { token: 'swap-page', bitcoinNetwork: 'regtest' };
    const kept = { pair: TO_LIGHTNING, order: ORDER, text: 'x', failure: new Error('x') };
    // A payment is kept for the open wallet only.
    keepSwapPayment(session, kept);
    setOpenPasskey(session);
    expect(client.kept()).toBeUndefined();
    keepSwapPayment(session, kept);
    expect(client.kept()).toBe(kept);
    mockResubmit.mockResolvedValue({ kind: 'sent', paymentId: 'txid' });
    await expect(client.resubmit(kept)).resolves.toEqual({ kind: 'sent', paymentId: 'txid' });
    expect(mockResubmit).toHaveBeenCalledWith(kept);
  });
});
