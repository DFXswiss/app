import { act, fireEvent, render, screen } from '@testing-library/react';

const mockReport = jest.fn();
const mockSetBack = jest.fn();
let mockPageStep: { report: jest.Mock; setBack: jest.Mock } | undefined;
let mockOpenPasskey: { email?: { address?: string } } | undefined;

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum' },
  TransactionError: {
    AMOUNT_TOO_LOW: 'AmountTooLow',
    AMOUNT_TOO_HIGH: 'AmountTooHigh',
    LIMIT_EXCEEDED: 'LimitExceeded',
    KYC_REQUIRED: 'KycRequired',
    TRADING_NOT_ALLOWED: 'TradingNotAllowed',
    KYC_DATA_REQUIRED: 'KycDataRequired',
    NAME_REQUIRED: 'NameRequired',
    BANK_TRANSACTION_OR_VIDEO_MISSING: 'BankTransactionOrVideoMissing',
    VIDEO_IDENT_REQUIRED: 'VideoIdentRequired',
    RECOMMENDATION_REQUIRED: 'RecommendationRequired',
    TAX_RESIDENCE_REQUIRED: 'TaxResidenceRequired',
    EMAIL_REQUIRED: 'EmailRequired',
    NATIONALITY_NOT_ALLOWED: 'NationalityNotAllowed',
    PAYMENT_METHOD_NOT_ALLOWED: 'PaymentMethodNotAllowed',
  },
  KycStepName: {},
  KycStepType: {},
  TransactionType: { BUY: 'Buy', SELL: 'Sell', SWAP: 'Swap' },
  Utils: { formatAmountCrypto: (value: number) => String(value) },
}));
jest.mock('@dfx.swiss/react-components', () => ({
  AssetIconSize: { MD: 'md' },
  AssetIconVariant: { BTC: 'BTC' },
  DfxAssetIcon: () => <svg />,
}));
jest.mock('../hooks/kyc-helper.hook', () => ({ useKycHelper: () => ({}) }));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({}) }));
jest.mock('../hooks/report-displayed-error.hook', () => ({ useReportDisplayedError: jest.fn() }));
jest.mock('../contexts/wallet-design.context', () => ({ useWalletDesign: () => true }));
jest.mock('../components/already-verified-link', () => ({ AlreadyVerifiedLink: () => null }));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_scope: string, value: string, interpolation?: Record<string, string | number>) =>
      Object.entries(interpolation ?? {}).reduce(
        (text, [key, replacement]) => text.split(`{{${key}}}`).join(String(replacement)),
        value,
      ),
  }),
}));
jest.mock('../components/home/wallet/passkey-session', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-session'),
  getOpenPasskey: () => mockOpenPasskey,
}));
jest.mock('../components/home/wallet/passkey-wallet-page', () => ({ useSendPageStep: () => mockPageStep }));

import WalletSwapFlow from '../components/home/wallet-swap/wallet-swap-flow';
import { SWAP_QUOTE_DEBOUNCE_MS, SWAP_QUOTE_TIMEOUT_MS } from '../components/home/wallet-swap/wallet-swap-quote.hook';
import type {
  KeptSwap,
  SwapAsset,
  SwapOrder,
  SwapPair,
  SwapPayResult,
  SwapPaymentStatus,
  SwapRequest,
} from '../components/home/wallet-swap/wallet-swap-types';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';

const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const VALID_MS = 30 * 60_000;

const BITCOIN: SwapAsset = {
  id: 'Bitcoin:BTC@Bitcoin',
  symbol: 'BTC',
  network: 'Bitcoin',
  decimals: 8,
  dfxAssetId: 1,
};
const LIGHTNING: SwapAsset = {
  id: 'Spark:BTC@Lightning',
  symbol: 'BTC',
  network: 'Lightning',
  decimals: 8,
  dfxAssetId: 2,
};
const USDT: SwapAsset = {
  id: 'Ethereum:USDT@Ethereum',
  symbol: 'USDT',
  network: 'Ethereum',
  decimals: 6,
  dfxAssetId: 3,
};
// Every pair is paid from the wallet's Bitcoin (swapPairs of passkey-swap.ts).
const TO_LIGHTNING: SwapPair = { source: BITCOIN, target: LIGHTNING, payment: 'bitcoin', login: 'spark' };
const TO_USDT: SwapPair = { source: BITCOIN, target: USDT, payment: 'bitcoin', login: 'bitcoin' };
const FEES = { rate: 0.005, fixed: 0, min: 0, dfx: 0.00005, bank: 0, network: 0.00001, total: 0.00006, platform: 0 };

let orderId = 0;
function swapOrder(request: SwapRequest, overrides: Partial<SwapOrder> = {}): SwapOrder {
  orderId += 1;
  return {
    id: orderId,
    uid: `Q${orderId}`,
    sourceAsset: { id: request.source.dfxAssetId },
    targetAsset: { id: request.target.dfxAssetId },
    amount: request.amount,
    estimatedAmount: 0.00994,
    exchangeRate: 1,
    fees: FEES,
    minVolume: 0.0001,
    maxVolume: 1,
    isValid: true,
    depositAddress: 'bc1qorder',
    paymentRequest: 'lnbc10m1order',
    expiryDate: new Date(Date.now() + VALID_MS),
    ...overrides,
  };
}

function swapClient() {
  return {
    balance: jest.fn(async (): Promise<number | undefined> => 0.04),
    order: jest.fn(async (request: SwapRequest): Promise<SwapOrder> => swapOrder(request)),
    pay: jest.fn(async (_pair: SwapPair, _order: SwapOrder): Promise<SwapPayResult> => ({
      kind: 'sent',
      paymentId: 'payment-1',
    })),
    kept: jest.fn((): KeptSwap | undefined => undefined),
    restore: jest.fn(async (_pairs: readonly SwapPair[]): Promise<KeptSwap | undefined> => undefined),
    resubmit: jest.fn(async (_kept: KeptSwap): Promise<SwapPayResult> => ({ kind: 'sent', paymentId: 'payment-1' })),
    keptOutcome: jest.fn(async (_kept: KeptSwap): Promise<SwapPayResult | undefined> => undefined),
    paymentStatus: jest.fn(async (_pair: SwapPair, _id: string): Promise<SwapPaymentStatus | undefined> => 'sent'),
  };
}

let client: ReturnType<typeof swapClient>;
let glass = false;
const onDone = jest.fn();
const onBusy = jest.fn();
const onVerify = jest.fn();

const page = (pairs: SwapPair[], verify?: () => void) => (
  <GlassDesignContext.Provider value={glass ? { current: new Set<string>() } : null}>
    <WalletSwapFlow pairs={pairs} client={client} onDone={onDone} onBusy={onBusy} onVerify={verify} />
  </GlassDesignContext.Provider>
);

async function show(pairs: SwapPair[] = [TO_LIGHTNING], verify: (() => void) | undefined = onVerify) {
  const view = render(page(pairs, verify));
  await act(async () => undefined);
  return view;
}

const field = () => screen.getByRole('textbox', { name: 'You swap' });
const primary = () => screen.getByTestId('wallet-swap-primary');
const confirm = () => screen.getByTestId('wallet-swap-confirm');
const lastBack = () => mockSetBack.mock.calls[mockSetBack.mock.calls.length - 1][0] as (() => void) | undefined;

async function wait(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

async function type(amount: string) {
  fireEvent.change(field(), { target: { value: amount } });
  await wait(SWAP_QUOTE_DEBOUNCE_MS);
}

async function press(button: HTMLElement) {
  await act(async () => {
    fireEvent.click(button);
  });
}

async function review(amount = '0.01') {
  await type(amount);
  await press(primary());
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  jest.clearAllMocks();
  client = swapClient();
  glass = false;
  mockPageStep = { report: mockReport, setBack: mockSetBack };
  mockOpenPasskey = {};
});
afterEach(() => {
  jest.useRealTimers();
});

describe('the amount of a swap', () => {
  it('says that there is no swap without a pair, and asks for nothing', async () => {
    await show([]);
    expect(screen.getByTestId('wallet-swap-unavailable')).toHaveTextContent('Swapping in this wallet is not available');
    expect(client.balance).not.toHaveBeenCalled();
    expect(client.order).not.toHaveBeenCalled();
  });

  it('shows the assets, their networks and the balance, and asks for an amount', async () => {
    await show();
    expect(screen.getByTestId('wallet-swap-amount-line')).toHaveTextContent('Bitcoin · Available 0.04 BTC');
    expect(screen.getByTestId('wallet-swap-target-network')).toHaveTextContent('Lightning');
    expect(screen.getByTestId('wallet-swap-rate')).toHaveTextContent('Enter an amount');
    expect(primary()).toBeDisabled();
    expect(client.order).not.toHaveBeenCalled();
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });

  it('asks for one order of the settled amount and shows what it gives with every fee', async () => {
    await show();
    fireEvent.change(field(), { target: { value: '0.0' } });
    fireEvent.change(field(), { target: { value: '0.01' } });
    expect(screen.getByTestId('wallet-swap-rate')).toHaveTextContent('Loading offer');
    await wait(SWAP_QUOTE_DEBOUNCE_MS);
    expect(client.order).toHaveBeenCalledTimes(1);
    expect(client.order).toHaveBeenCalledWith({ ...TO_LIGHTNING, amount: 0.01 });
    expect(screen.getByTestId('wallet-swap-received')).toHaveTextContent('0.00994');
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('1 BTC (Bitcoin) = 1 BTC (Lightning)');
    fireEvent.click(screen.getByRole('button', { name: /Exchange rate/ }));
    expect(screen.getByTestId('wallet-trade-fees')).toHaveTextContent('Total fee0.00006 BTC');
    expect(primary()).toBeEnabled();
  });

  it('drops the answer to an amount that was changed since', async () => {
    let answer: (order: SwapOrder) => void = () => undefined;
    client.order.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await show();
    await type('0.01');
    await type('0.02');
    await act(async () => answer(swapOrder({ ...TO_LIGHTNING, amount: 0.01 }, { estimatedAmount: 0.5 })));
    expect(screen.getByTestId('wallet-swap-received')).toHaveTextContent('0.00994');
    expect(client.order).toHaveBeenCalledTimes(2);
  });

  it('asks for no order above the balance, and for one while the balance is unknown', async () => {
    const view = await show();
    await type('0.06');
    expect(screen.getByRole('alert')).toHaveTextContent('More than your balance of 0.04 BTC');
    expect(screen.getByTestId('wallet-swap-rate')).toHaveTextContent('Enter another amount');
    expect(client.order).not.toHaveBeenCalled();
    view.unmount();

    client.balance.mockResolvedValue(undefined);
    await show();
    expect(screen.getByTestId('wallet-swap-amount-line')).toHaveTextContent(/^Bitcoin$/);
    await type('0.06');
    expect(client.order).toHaveBeenCalledTimes(1);
  });

  it('asks wallet-api for the balance once, and shows none when it gives no answer', async () => {
    const view = await show([TO_USDT]);
    expect(client.balance).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('wallet-swap-amount-line')).toHaveTextContent('Bitcoin · Available 0.04 BTC');
    view.unmount();

    client.balance.mockRejectedValue(new Error('no answer'));
    await show([TO_USDT]);
    expect(screen.getByTestId('wallet-swap-amount-line')).toHaveTextContent(/^Bitcoin$/);
  });

  it('sets no balance after the page was left', async () => {
    let answer: (value: number) => void = () => undefined;
    client.balance.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const view = await show([TO_USDT]);
    view.unmount();
    await act(async () => answer(1));
    expect(client.order).not.toHaveBeenCalled();
  });

  it('names the limit an amount misses', async () => {
    client.order.mockImplementation(async (request) =>
      swapOrder(request, { isValid: false, error: request.amount < 0.01 ? 'AmountTooLow' : 'AmountTooHigh' }),
    );
    await show();
    await type('0.001');
    expect(screen.getByRole('alert')).toHaveTextContent('Minimum amount: 0.0001 BTC');
    await type('0.02');
    expect(screen.getByRole('alert')).toHaveTextContent('Maximum amount: 1 BTC');
    expect(primary()).toBeDisabled();
  });

  it('changes the target within the pairs, and asks anew', async () => {
    await show([TO_LIGHTNING, TO_USDT]);
    await type('0.01');
    expect(primary()).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Lightning, change' }));
    await press(screen.getByRole('option', { name: /USDT/ }));
    expect(client.balance).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('wallet-swap-target-network')).toHaveTextContent('Ethereum');
    // The order of the pair before is never reviewed.
    expect(primary()).toBeDisabled();
    await wait(SWAP_QUOTE_DEBOUNCE_MS);
    expect(client.order).toHaveBeenLastCalledWith({ ...TO_USDT, amount: 0.01 });
    expect(screen.getByTestId('wallet-trade-rate')).toHaveTextContent('1 BTC = 1 USDT');
  });

  it('keeps the place of the values on their way in the glass design', async () => {
    glass = true;
    client.balance.mockReturnValue(new Promise(() => undefined));
    client.order.mockReturnValue(new Promise(() => undefined));
    await show();
    expect(screen.getByTestId('wallet-swap-amount-line').querySelector('.wtk-placeholder')).toBeInTheDocument();
    await type('0.01');
    expect(screen.getByTestId('wallet-swap-received').querySelector('.wtk-placeholder')).toBeInTheDocument();
    expect(primary()).toHaveAttribute('aria-busy', 'true');
  });
});

describe('what stands before a swap', () => {
  it.each([
    ['KycRequired', 'This swap needs a verified account.', 'Complete KYC'],
    ['VideoIdentRequired', 'This swap needs an identification by video.', 'Start video identification'],
  ])('names the reason %s with the way to the verification of the wallet', async (error, text, label) => {
    client.order.mockImplementation(async (request) => swapOrder(request, { isValid: false, error }));
    await show();
    await type('0.01');
    expect(screen.getByTestId('wallet-swap-wall')).toHaveTextContent(text);
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(onVerify).toHaveBeenCalledTimes(1);
    expect(primary()).toBeDisabled();
  });

  it('names the reason only where the wallet has no verification page', async () => {
    client.order.mockImplementation(async (request) => swapOrder(request, { isValid: false, error: 'KycRequired' }));
    render(page([TO_LIGHTNING]));
    await type('0.01');
    expect(screen.getByTestId('wallet-swap-wall')).toHaveTextContent('This swap needs a verified account.');
    expect(screen.queryByRole('button', { name: 'Complete KYC' })).not.toBeInTheDocument();
  });

  it.each([
    ['LimitExceeded', 'This swap is above your trading limit.'],
    ['CountryNotAllowed', 'DFX cannot offer this swap for your account.'],
  ])('names %s without a button', async (error, text) => {
    client.order.mockImplementation(async (request) => swapOrder(request, { isValid: false, error }));
    await show();
    await type('0.01');
    expect(screen.getByTestId('wallet-swap-wall')).toHaveTextContent(text);
    expect(screen.getAllByRole('button')).toEqual([primary()]);
  });

  it('says that the Lightning balance belongs to another DFX account, without a new try', async () => {
    client.order.mockRejectedValue({ statusCode: 409, code: 'ADDRESS_LINKED_TO_OTHER_ACCOUNT' });
    await show([TO_LIGHTNING]);
    await type('0.01');
    expect(screen.getByTestId('wallet-swap-wall')).toHaveTextContent(
      'The Lightning balance of this wallet belongs to another DFX account. Please contact DFX support.',
    );
    expect(primary()).toBeDisabled();
  });

  it('leaves the page when the DFX login was refused', async () => {
    client.order.mockRejectedValue({ statusCode: 401 });
    await show();
    await type('0.01');
    expect(screen.getByTestId('wallet-swap-signed-out')).toHaveTextContent('Your login has expired.');
    await press(primary());
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('says why there is no offer and asks again', async () => {
    client.order.mockRejectedValueOnce({ statusCode: 503, code: 'TRANSACTIONS_PAUSED', message: 'raw' });
    client.order.mockRejectedValueOnce(undefined);
    await show();
    await type('0.01');
    expect(screen.getByTestId('wallet-swap-fault')).toHaveTextContent('Swaps are paused at the moment.');
    await press(primary());
    expect(screen.getByTestId('wallet-swap-fault')).toHaveTextContent('DFX could not be reached');
    await press(primary());
    expect(screen.getByTestId('wallet-swap-received')).toHaveTextContent('0.00994');
    expect(client.order).toHaveBeenCalledTimes(3);
  });

  it('ends the wait for DFX and does not take a later answer', async () => {
    let answer: (order: SwapOrder) => void = () => undefined;
    client.order.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await show();
    await type('0.01');
    await wait(SWAP_QUOTE_TIMEOUT_MS);
    expect(screen.getByTestId('wallet-swap-fault')).toHaveTextContent('DFX could not be reached');
    await act(async () => answer(swapOrder({ ...TO_LIGHTNING, amount: 0.01 })));
    expect(screen.getByTestId('wallet-swap-fault')).toBeInTheDocument();
  });

  it('asks for a new offer once the shown one ran out', async () => {
    await show();
    await type('0.01');
    await wait(VALID_MS);
    expect(screen.getByTestId('wallet-swap-expired')).toHaveTextContent('This offer has expired.');
    expect(primary()).toHaveTextContent('New offer');
    await press(primary());
    expect(client.order).toHaveBeenCalledTimes(2);
    expect(primary()).toHaveTextContent('Continue to review');
  });
});

describe('the review and the payment', () => {
  it('shows what is sent, what comes back, the rate and every fee, and goes back to the amount', async () => {
    await show();
    await review();
    expect(mockReport).toHaveBeenLastCalledWith('Check the swap');
    expect(screen.getByTestId('wallet-swap-send')).toHaveTextContent('0.01 BTC (Bitcoin)');
    expect(screen.getByTestId('wallet-swap-receive')).toHaveTextContent('0.00994 BTC (Lightning)');
    expect(screen.getByTestId('wallet-swap-rate')).toHaveTextContent('1 BTC (Bitcoin) = 1 BTC (Lightning)');
    expect(screen.getByTestId('wallet-swap-fees')).toHaveTextContent(
      'Total fee0.00006 BTCDFX fee 0.00005 BTC (0.50%) · Platform fee 0 BTC · Network fee 0.00001 BTC',
    );
    act(() => lastBack()?.());
    expect(field()).toHaveValue('0.01');
    expect(client.order).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['passkey', {}],
    ['password', { email: { address: 'person@example.com' } }],
  ])('names the %s that confirms a Bitcoin payment, also without a page around it', async (way, session) => {
    mockOpenPasskey = session;
    mockPageStep = undefined;
    await show([TO_USDT]);
    await review();
    expect(screen.getByText(new RegExp(`Confirm with your ${way}`))).toBeInTheDocument();
    expect(confirm()).toHaveTextContent('Swap now');
  });

  it('pays the reviewed order once, holds the page and shows the result', async () => {
    let finish: (result: SwapPayResult) => void = () => undefined;
    client.pay.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    await show();
    await review();
    act(() => {
      fireEvent.click(confirm());
      fireEvent.click(confirm());
    });
    expect(client.pay).toHaveBeenCalledTimes(1);
    expect(client.pay).toHaveBeenCalledWith(TO_LIGHTNING, await client.order.mock.results[0].value);
    expect(confirm()).toBeDisabled();
    expect(onBusy).toHaveBeenLastCalledWith(true);
    expect(lastBack()).toBeUndefined();
    // The page does not take the review away while the payment runs.
    await wait(VALID_MS);
    expect(confirm()).toHaveTextContent('Swap now');

    await act(async () => finish({ kind: 'sent', paymentId: 'payment-1' }));
    expect(client.paymentStatus).toHaveBeenCalledWith(TO_LIGHTNING, 'payment-1');
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('Sent to DFX');
    expect(screen.getByTestId('wallet-swap-done')).toHaveTextContent('≈ 0.00994 BTC (Lightning)');
    expect(onBusy).toHaveBeenLastCalledWith(false);
    expect(lastBack()).toBe(onDone);
    fireEvent.click(screen.getByTestId('wallet-swap-to-wallet'));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(client.order).toHaveBeenCalledTimes(1);
  });

  it('promises nothing when the payment did not go out, and stays when its state has no answer', async () => {
    client.paymentStatus.mockResolvedValueOnce('notSent');
    const view = await show();
    await review();
    await press(confirm());
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('The payment to DFX did not go out');
    expect(screen.getByTestId('wallet-swap-done')).not.toHaveTextContent('come into this wallet');
    view.unmount();

    client.paymentStatus.mockRejectedValueOnce(new Error('no answer'));
    await show();
    await review();
    await press(confirm());
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('Sent to DFX');
  });

  it('sets no state after the page was left', async () => {
    let answer: (status: SwapPaymentStatus) => void = () => undefined;
    client.paymentStatus.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const view = await show();
    await review();
    await press(confirm());
    view.unmount();
    await act(async () => answer('notSent'));
    expect(onBusy).toHaveBeenLastCalledWith(false);
    expect(mockReport).toHaveBeenLastCalledWith(undefined);
  });

  it('stays on the review after a cancelled or failed confirmation, and pays the same order again', async () => {
    client.pay.mockResolvedValueOnce({ kind: 'cancelled' });
    client.pay.mockResolvedValueOnce({ kind: 'failed', text: 'Nothing was sent.' });
    await show();
    await review();
    await press(confirm());
    expect(screen.queryByTestId('wallet-swap-review-notice')).not.toBeInTheDocument();
    await press(confirm());
    expect(screen.getByTestId('wallet-swap-review-notice')).toHaveTextContent('Nothing was sent.');
    await press(confirm());
    expect(client.pay).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('wallet-swap-done')).toBeInTheDocument();
  });

  // The order of events: the person cancels the confirmation, so the review stays; then wallet-api switches the swap
  // or its asset list off and the wallet names the pair no longer. The wallet page keeps the swap page mounted.
  it('takes an unpaid review away when the wallet stops offering its pair, and pays nothing for it', async () => {
    client.pay.mockResolvedValueOnce({ kind: 'cancelled' });
    const view = await show();
    await review();
    await press(confirm());
    expect(client.pay).toHaveBeenCalledTimes(1);
    expect(confirm()).toBeEnabled();

    view.rerender(page([], onVerify));
    await act(async () => undefined);
    expect(screen.queryByTestId('wallet-swap-confirm')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-swap-unavailable')).toBeInTheDocument();
    expect(client.pay).toHaveBeenCalledTimes(1);

    // The pair is offered again: the page asks for an amount, and the order of before is not reviewed again.
    view.rerender(page([TO_LIGHTNING], onVerify));
    await act(async () => undefined);
    expect(screen.queryByTestId('wallet-swap-confirm')).not.toBeInTheDocument();
    expect(primary()).toBeInTheDocument();
  });

  it('takes the review away as well when another pair is left, and keeps the same pair named anew', async () => {
    const view = await show([TO_LIGHTNING, TO_USDT]);
    await review();
    // The same pair as new objects (the wallet read its config again) is the pair of the review.
    view.rerender(page([{ ...TO_LIGHTNING, source: { ...BITCOIN }, target: { ...LIGHTNING } }, TO_USDT], onVerify));
    await act(async () => undefined);
    expect(confirm()).toBeEnabled();

    view.rerender(page([TO_USDT], onVerify));
    await act(async () => undefined);
    expect(screen.queryByTestId('wallet-swap-confirm')).not.toBeInTheDocument();
    expect(screen.getByTestId('wallet-swap-target-network')).toHaveTextContent('Ethereum');
    expect(client.pay).not.toHaveBeenCalled();
  });

  // The pair keeps its two assets, and wallet-api names another asset of DFX for one of them or another sign-in: the
  // order on the review was made for something else.
  it.each<[string, SwapPair]>([
    ['another DFX asset of the source', { ...TO_LIGHTNING, source: { ...BITCOIN, dfxAssetId: 901 } }],
    ['another DFX asset of the target', { ...TO_LIGHTNING, target: { ...LIGHTNING, dfxAssetId: 902 } }],
    ['another sign-in', { ...TO_LIGHTNING, login: 'bitcoin' }],
  ])('takes the review away when its pair is offered with %s, and pays nothing for it', async (_, changed) => {
    const view = await show();
    await review();
    expect(confirm()).toBeEnabled();
    expect(client.order).toHaveBeenCalledTimes(1);

    view.rerender(page([changed], onVerify));
    await act(async () => undefined);
    expect(screen.queryByTestId('wallet-swap-confirm')).not.toBeInTheDocument();
    // The form asks for an order of the pair as it is offered now, and only that one is reviewed.
    expect(primary()).toBeDisabled();
    await wait(SWAP_QUOTE_DEBOUNCE_MS);
    expect(client.order).toHaveBeenCalledTimes(2);
    expect(client.order).toHaveBeenLastCalledWith({ ...changed, amount: 0.01 });
    await press(primary());
    await press(confirm());
    expect(client.pay).toHaveBeenCalledTimes(1);
    expect(client.pay.mock.calls[0][0]).toEqual(changed);
    expect(client.pay.mock.calls[0][1]).toMatchObject({ id: orderId });
  });

  it('keeps the result of a payment that ran while the wallet stopped offering its pair', async () => {
    let finish: (result: SwapPayResult) => void = () => undefined;
    client.pay.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const view = await show();
    await review();
    await press(confirm());
    view.rerender(page([], onVerify));
    await act(async () => undefined);
    // The payment runs: its review stays until it answers.
    expect(confirm()).toBeDisabled();
    await act(async () => finish({ kind: 'sent', paymentId: 'payment-1' }));
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('Sent to DFX');
  });

  it('never pays an offer that ran out on the review', async () => {
    await show();
    await review();
    await wait(VALID_MS);
    expect(screen.getByTestId('wallet-swap-review-notice')).toHaveTextContent('This offer has expired.');
    expect(confirm()).toHaveTextContent('New offer');
    await press(confirm());
    expect(client.pay).not.toHaveBeenCalled();
    expect(client.order).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-swap-form')).toBeInTheDocument();
  });

  it('asks for a new offer when the payment found the order expired', async () => {
    client.pay.mockResolvedValueOnce({ kind: 'expired' });
    await show();
    await review();
    await press(confirm());
    expect(screen.getByTestId('wallet-swap-review-notice')).toHaveTextContent('This offer has expired.');
    await press(confirm());
    expect(client.pay).toHaveBeenCalledTimes(1);
    expect(client.order).toHaveBeenCalledTimes(2);
  });

  it('does not pay an order again whose outcome is unknown', async () => {
    client.pay.mockRejectedValueOnce(new Error('unknown'));
    await show();
    await review();
    await press(confirm());
    expect(screen.getByTestId('wallet-swap-send-error')).toHaveTextContent('Check the history of this wallet');
    expect(client.order).toHaveBeenCalledTimes(2);
    await type('0.02');
    expect(screen.queryByTestId('wallet-swap-send-error')).not.toBeInTheDocument();
  });
});

describe('a signed payment whose submit failed', () => {
  const kept = (): KeptSwap => ({
    pair: TO_LIGHTNING,
    order: swapOrder({ ...TO_LIGHTNING, amount: 0.01 }),
    text: 'The payment could not be sent.',
    failure: new Error('submit'),
  });

  it('is kept and only submitted again, never paid anew', async () => {
    const payment = kept();
    client.pay.mockResolvedValueOnce({ kind: 'kept', kept: payment });
    client.resubmit.mockResolvedValueOnce({ kind: 'kept', kept: payment });
    await show();
    await review();
    await press(confirm());
    expect(screen.getByTestId('wallet-swap-kept')).toHaveTextContent('The payment could not be sent.');
    expect(screen.getByTestId('wallet-swap-kept')).toHaveTextContent('0.01 BTC (Bitcoin) → 0.00994 BTC (Lightning)');
    expect(onBusy).toHaveBeenLastCalledWith(true);
    await press(screen.getByTestId('wallet-swap-resubmit'));
    expect(screen.getByTestId('wallet-swap-kept')).toBeInTheDocument();
    await press(screen.getByTestId('wallet-swap-resubmit'));
    expect(client.resubmit).toHaveBeenCalledTimes(2);
    expect(client.resubmit).toHaveBeenCalledWith(payment);
    expect(client.pay).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('wallet-swap-done')).toBeInTheDocument();
  });

  it('shows again on a return to the page, and gives way to the form when it was refused for good', async () => {
    client.kept.mockReturnValue(kept());
    client.resubmit.mockResolvedValueOnce({ kind: 'failed', text: 'Nothing was sent.' });
    await show();
    await press(screen.getByTestId('wallet-swap-resubmit'));
    expect(screen.getByTestId('wallet-swap-form')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-swap-send-error')).toHaveTextContent('Nothing was sent.');
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });
});

// The open wallet's live version (passkey-live.ts) rises with every event of wallet-api's stream and with every `ready`
// of it, also after a reconnect: the page reads what it shows of wallet-api again.
describe('a live change of the open wallet', () => {
  async function live() {
    await act(async () => publishLiveVersion());
  }

  it('reads the Bitcoin balance again, lifts the limit of an amount and keeps the balance without an answer', async () => {
    await show([TO_LIGHTNING]);
    expect(screen.getByTestId('wallet-swap-amount-line')).toHaveTextContent('Bitcoin · Available 0.04 BTC');
    await type('0.05');
    expect(screen.getByRole('alert')).toHaveTextContent('More than your balance of 0.04 BTC');
    expect(client.order).not.toHaveBeenCalled();

    // A receipt arrived: wallet-api's event raises the live version.
    client.balance.mockResolvedValue(0.1);
    await live();
    expect(client.balance).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-swap-amount-line')).toHaveTextContent('Bitcoin · Available 0.1 BTC');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await wait(SWAP_QUOTE_DEBOUNCE_MS);
    expect(client.order).toHaveBeenCalledTimes(1);
    expect(client.order).toHaveBeenCalledWith({ ...TO_LIGHTNING, amount: 0.05 });

    // A payment from another device took most of it: the amount is above the balance again.
    client.balance.mockResolvedValue(0.01);
    await live();
    expect(screen.getByRole('alert')).toHaveTextContent('More than your balance of 0.01 BTC');

    // A read without an answer keeps the last balance known.
    client.balance.mockResolvedValue(undefined);
    await live();
    client.balance.mockRejectedValue(new Error('offline'));
    await live();
    expect(client.balance).toHaveBeenCalledTimes(5);
    expect(screen.getByRole('alert')).toHaveTextContent('More than your balance of 0.01 BTC');
  });

  it('takes "Sent to DFX" back when the payment is refused later, and keeps the state without an answer', async () => {
    await show([TO_LIGHTNING]);
    await review();
    await press(confirm());
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('Sent to DFX');
    expect(client.paymentStatus).toHaveBeenCalledTimes(1);

    // Still on its way: nothing changes.
    await live();
    expect(client.paymentStatus).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('Sent to DFX');

    // The network refused it: wallet-api's event of the outgoing payment raises the live version.
    client.paymentStatus.mockResolvedValue('notSent');
    await live();
    expect(client.paymentStatus).toHaveBeenLastCalledWith(TO_LIGHTNING, 'payment-1');
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('The payment to DFX did not go out');
    expect(screen.getByTestId('wallet-swap-done')).not.toHaveTextContent('come into this wallet');

    // A read without an answer (the stream came back, wallet-api did not answer) keeps what is known.
    client.paymentStatus.mockResolvedValue(undefined);
    await live();
    client.paymentStatus.mockRejectedValue(new Error('offline'));
    await live();
    expect(client.paymentStatus).toHaveBeenCalledTimes(5);
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('The payment to DFX did not go out');
  });

  // The order of events: the payment was cancelled, wallet-api's event announced the change, and the read it triggers
  // got no answer. The event is not sent a second time, so the page repeats that read until it is delivered; a
  // cancelled swap does not stay "Sent to DFX" until some unrelated event.
  it('repeats a failed read of the state until wallet-api answers, without a further event', async () => {
    await show();
    await review();
    await press(confirm());
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('Sent to DFX');
    expect(client.paymentStatus).toHaveBeenCalledTimes(1);

    client.paymentStatus.mockRejectedValue(new Error('offline'));
    await live();
    expect(client.paymentStatus).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('Sent to DFX');
    await wait(999);
    expect(client.paymentStatus).toHaveBeenCalledTimes(2);
    await wait(1);
    expect(client.paymentStatus).toHaveBeenCalledTimes(3);
    await wait(2000);
    expect(client.paymentStatus).toHaveBeenCalledTimes(4);

    client.paymentStatus.mockResolvedValue('notSent');
    await wait(4000);
    expect(client.paymentStatus).toHaveBeenCalledTimes(5);
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('The payment to DFX did not go out');
    // Delivered: nothing is read by the clock any more.
    await wait(120_000);
    expect(client.paymentStatus).toHaveBeenCalledTimes(5);
  });

  it('waits longer after each failed read, up to 30 seconds, and stops when the page is left', async () => {
    client.paymentStatus.mockRejectedValue(new Error('offline'));
    const view = await show();
    await review();
    await press(confirm());
    let reads = 1;
    expect(client.paymentStatus).toHaveBeenCalledTimes(reads);
    for (const delay of [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]) {
      await wait(delay - 1);
      expect(client.paymentStatus).toHaveBeenCalledTimes(reads);
      await wait(1);
      reads += 1;
      expect(client.paymentStatus).toHaveBeenCalledTimes(reads);
    }
    // The page can be left at any time, and nothing is read after it.
    fireEvent.click(screen.getByTestId('wallet-swap-to-wallet'));
    expect(onDone).toHaveBeenCalledTimes(1);
    view.unmount();
    await wait(120_000);
    expect(client.paymentStatus).toHaveBeenCalledTimes(reads);
  });

  it('lets a new event take over a repeat that still waits: one read, not two', async () => {
    client.paymentStatus.mockRejectedValue(new Error('offline'));
    await show();
    await review();
    await press(confirm());
    expect(client.paymentStatus).toHaveBeenCalledTimes(1);
    await wait(500);
    await live();
    expect(client.paymentStatus).toHaveBeenCalledTimes(2);
    // The repeat of the first read is gone; the one of the second read comes a second after it.
    await wait(999);
    expect(client.paymentStatus).toHaveBeenCalledTimes(2);
    await wait(1);
    expect(client.paymentStatus).toHaveBeenCalledTimes(3);
  });

  // wallet-api lists the payment as refused by the network or as replaced without naming what replaced it: neither says
  // that nothing reaches DFX, so the page invites no second swap.
  it('names a state that does not say whether DFX is paid as unknown, never as not sent', async () => {
    await show();
    await review();
    await press(confirm());
    client.paymentStatus.mockResolvedValue('unknown');
    await live();
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('The payment may have been sent.');
    expect(screen.getByTestId('wallet-swap-done-unknown')).toHaveTextContent('Check the history of this wallet');
    expect(screen.getByTestId('wallet-swap-done')).not.toHaveTextContent('did not go out');
    expect(screen.getByTestId('wallet-swap-done')).not.toHaveTextContent('come into this wallet');

    // The chain names its end later.
    client.paymentStatus.mockResolvedValue('confirmed');
    await live();
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('Sent to DFX');
  });
});

// The order of events: a payment was signed or submitted, and the tab was loaded again. Its memory is empty and nothing
// about the payment is stored on the device, so the page asks wallet-api's list through the client when it opens.
describe('a payment on its way that the tab does not know after a reload', () => {
  const found = (): KeptSwap => ({
    pair: TO_LIGHTNING,
    order: swapOrder({ ...TO_LIGHTNING, amount: 0.01 }),
    text: 'The payment may have been sent.',
    failure: undefined,
    lost: true,
    follow: 'txid-found',
    prepareId: 'prepare-found',
  });
  const payable = () =>
    ['wallet-swap-confirm', 'wallet-swap-resubmit', 'wallet-swap-primary'].filter((id) => screen.queryByTestId(id));

  it('asks wallet-api once when the page opens, with the pairs of the page, and offers the form when there is none', async () => {
    await show();
    expect(client.restore).toHaveBeenCalledTimes(1);
    expect(client.restore).toHaveBeenCalledWith([TO_LIGHTNING]);
    expect(screen.getByTestId('wallet-swap-form')).toBeInTheDocument();
  });

  it('follows the payment wallet-api names, with no way to pay an order meanwhile', async () => {
    client.restore.mockResolvedValue(found());
    client.paymentStatus.mockResolvedValue('sent');
    await show();
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('Sent to DFX');
    expect(client.paymentStatus).toHaveBeenLastCalledWith(TO_LIGHTNING, 'txid-found');
    expect(payable()).toEqual([]);
    expect(client.pay).not.toHaveBeenCalled();
    // Followed, not held: the page can be left.
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });

  it('repeats the read until wallet-api answers it', async () => {
    client.restore.mockRejectedValueOnce(new Error('offline'));
    client.restore.mockResolvedValueOnce(found());
    await show();
    expect(screen.getByTestId('wallet-swap-form')).toBeInTheDocument();
    await wait(1000);
    expect(client.restore).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-swap-done')).toBeInTheDocument();
  });

  it('does not ask while the tab keeps a payment itself', async () => {
    client.kept.mockReturnValue({ ...found(), follow: undefined, failure: new Error('submit-unknown') });
    await show();
    expect(client.restore).not.toHaveBeenCalled();
    expect(screen.getByTestId('wallet-swap-kept')).toBeInTheDocument();
  });
});

// The order of events of a lost answer: the submit of the signed payment got no answer (wallet-api may have queued
// it), and a later submit of it is refused for good with an answer that speaks of that attempt alone. The refusal does
// not say that nothing reaches DFX: the payment is followed by its own txid until wallet-api names its end, and the
// page offers neither its order nor any other one meanwhile.
describe('a payment whose answer was lost and which wallet-api takes no second time', () => {
  const lost = (): KeptSwap => ({
    pair: TO_LIGHTNING,
    order: swapOrder({ ...TO_LIGHTNING, amount: 0.01 }),
    text: 'The payment may have been sent.',
    failure: new Error('submit-unknown'),
    lost: true,
  });
  const followed = (payment: KeptSwap) => ({ ...payment, text: 'The payment was refused.', follow: 'txid-lost' });
  async function live() {
    await act(async () => publishLiveVersion());
  }
  const payable = () =>
    ['wallet-swap-confirm', 'wallet-swap-resubmit', 'wallet-swap-primary'].filter((id) => screen.queryByTestId(id));

  it('is followed by its txid after the refusal, with no way to pay the order or another one', async () => {
    const payment = lost();
    client.pay.mockResolvedValueOnce({ kind: 'kept', kept: payment });
    client.resubmit.mockResolvedValueOnce({ kind: 'followed', kept: followed(payment) });
    client.paymentStatus.mockResolvedValue(undefined);
    await show();
    await review();
    await press(confirm());
    await press(screen.getByTestId('wallet-swap-resubmit'));

    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('The payment may have been sent.');
    expect(screen.getByTestId('wallet-swap-done-unknown')).toHaveTextContent(
      'It is not known whether the payment to DFX went out.',
    );
    expect(screen.getByTestId('wallet-swap-done')).not.toHaveTextContent('did not go out');
    expect(payable()).toEqual([]);
    expect(client.paymentStatus).toHaveBeenLastCalledWith(TO_LIGHTNING, 'txid-lost');
    expect(client.pay).toHaveBeenCalledTimes(1);
    expect(client.resubmit).toHaveBeenCalledTimes(1);
    expect(client.order).toHaveBeenCalledTimes(1);
    // The page is left like a result, not held like a payment that waits to be submitted again.
    expect(onBusy).toHaveBeenLastCalledWith(false);
    expect(lastBack()).toBe(onDone);

    // wallet-api lists it as replaced while its cancellation still waits: no word yet whether DFX is paid.
    client.paymentStatus.mockResolvedValue('unknown');
    await live();
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('The payment may have been sent.');
    expect(payable()).toEqual([]);
  });

  it.each([
    ['in a block', 'confirmed', 'Sent to DFX'],
    ['on its way', 'sent', 'Sent to DFX'],
    ['cancelled', 'notSent', 'The payment to DFX did not go out'],
  ] as const)('shows its end once wallet-api names it: %s', async (_, status, title) => {
    client.kept.mockReturnValue(followed(lost()));
    client.paymentStatus.mockResolvedValue(undefined);
    await show();
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('The payment may have been sent.');
    client.paymentStatus.mockResolvedValue(status);
    await live();
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent(title);
  });

  // The order of events: the followed payment was cancelled, and the first read of its state got no answer.
  it('repeats a failed read of its state and shows its cancellation without a further event', async () => {
    client.kept.mockReturnValue(followed(lost()));
    client.paymentStatus.mockRejectedValueOnce(new Error('offline'));
    client.paymentStatus.mockResolvedValue('notSent');
    await show();
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('The payment may have been sent.');
    expect(client.paymentStatus).toHaveBeenCalledTimes(1);
    await wait(1000);
    expect(client.paymentStatus).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('The payment to DFX did not go out');
  });

  // A followed payment without a txid (wallet-api lists none under it): its state stays unknown, and the page is left.
  it('can be left while nothing is known of it', async () => {
    client.kept.mockReturnValue({ ...followed(lost()), follow: '' });
    client.paymentStatus.mockResolvedValue(undefined);
    await show();
    expect(screen.getByTestId('wallet-swap-done-unknown')).toBeInTheDocument();
    expect(payable()).toEqual([]);
    expect(onBusy).toHaveBeenLastCalledWith(false);
    expect(lastBack()).toBe(onDone);
    fireEvent.click(screen.getByTestId('wallet-swap-to-wallet'));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('shows again on a return to the page while its end is not known, and asks for no order', async () => {
    client.kept.mockReturnValue(followed(lost()));
    client.paymentStatus.mockResolvedValue(undefined);
    await show();
    await wait(SWAP_QUOTE_DEBOUNCE_MS);
    expect(screen.getByTestId('wallet-swap-done-unknown')).toBeInTheDocument();
    expect(payable()).toEqual([]);
    expect(client.order).not.toHaveBeenCalled();
    expect(client.resubmit).not.toHaveBeenCalled();
    expect(client.paymentStatus).toHaveBeenCalledWith(TO_LIGHTNING, 'txid-lost');
    fireEvent.click(screen.getByTestId('wallet-swap-to-wallet'));
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

// The order of events: the submit of the signed payment got no answer, so it is kept with Try again and the page holds
// its Back. wallet-api had queued it all the same, and it goes its way (or ends) without this page. wallet-api's word
// about the kept payment is read from the first moment and with every event of the open wallet, and a definitive state
// settles the page without a click.
describe('a kept payment that wallet-api settles while it waits for Try again', () => {
  const kept = (): KeptSwap => ({
    pair: TO_LIGHTNING,
    order: swapOrder({ ...TO_LIGHTNING, amount: 0.01 }),
    text: 'The payment may have been sent.',
    failure: new Error('submit-unknown'),
    lost: true,
  });
  async function live() {
    await act(async () => publishLiveVersion());
  }

  it('reads wallet-api`s word at once and with every event, and stays kept while there is none', async () => {
    const payment = kept();
    client.kept.mockReturnValue(payment);
    await show();
    expect(client.keptOutcome).toHaveBeenCalledTimes(1);
    expect(client.keptOutcome).toHaveBeenCalledWith(payment);
    expect(screen.getByTestId('wallet-swap-kept')).toBeInTheDocument();
    expect(onBusy).toHaveBeenLastCalledWith(true);

    await live();
    expect(client.keptOutcome).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-swap-resubmit')).toBeInTheDocument();
    expect(onBusy).toHaveBeenLastCalledWith(true);
  });

  it('becomes a sent payment once wallet-api has it: no Try again, Back is free, its state is followed', async () => {
    const payment = kept();
    client.kept.mockReturnValue(payment);
    await show();
    client.keptOutcome.mockResolvedValue({ kind: 'sent', paymentId: 'txid-kept' });
    client.paymentStatus.mockResolvedValue('confirmed');
    await live();

    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('Sent to DFX');
    expect(screen.queryByTestId('wallet-swap-resubmit')).not.toBeInTheDocument();
    expect(client.paymentStatus).toHaveBeenLastCalledWith(TO_LIGHTNING, 'txid-kept');
    expect(onBusy).toHaveBeenLastCalledWith(false);
    expect(lastBack()).toBe(onDone);
    expect(client.resubmit).not.toHaveBeenCalled();
    expect(client.pay).not.toHaveBeenCalled();
  });

  it('gives way to the form once wallet-api says that it ended unpaid', async () => {
    client.kept.mockReturnValue(kept());
    client.keptOutcome.mockResolvedValue({ kind: 'failed', text: 'The payment was not sent. Please start it again.' });
    await show();

    expect(screen.getByTestId('wallet-swap-form')).toBeInTheDocument();
    expect(screen.getByTestId('wallet-swap-send-error')).toHaveTextContent(
      'The payment was not sent. Please start it again.',
    );
    expect(screen.queryByTestId('wallet-swap-resubmit')).not.toBeInTheDocument();
    expect(onBusy).toHaveBeenLastCalledWith(false);
    expect(client.resubmit).not.toHaveBeenCalled();
  });

  it('settles a payment kept by this visit of the page as well', async () => {
    const payment = kept();
    client.pay.mockResolvedValueOnce({ kind: 'kept', kept: payment });
    client.keptOutcome.mockResolvedValue({ kind: 'sent', paymentId: 'txid-kept' });
    await show();
    await review();
    await press(confirm());
    expect(client.keptOutcome).toHaveBeenCalledWith(payment);
    expect(screen.getByTestId('wallet-swap-done')).toBeInTheDocument();
    expect(client.resubmit).not.toHaveBeenCalled();
    expect(client.pay).toHaveBeenCalledTimes(1);
  });

  it('repeats a read wallet-api did not answer, without a further event', async () => {
    client.kept.mockReturnValue(kept());
    client.keptOutcome.mockRejectedValueOnce(new Error('offline'));
    client.keptOutcome.mockResolvedValue({ kind: 'sent', paymentId: 'txid-kept' });
    await show();
    expect(client.keptOutcome).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('wallet-swap-kept')).toBeInTheDocument();
    await wait(999);
    expect(client.keptOutcome).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(client.keptOutcome).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('wallet-swap-done')).toBeInTheDocument();
  });

  it('leaves the answer to a Try again that runs', async () => {
    const payment = kept();
    client.kept.mockReturnValue(payment);
    let answer: (result: SwapPayResult | undefined) => void = () => undefined;
    let finish: (result: SwapPayResult) => void = () => undefined;
    await show();
    client.keptOutcome.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await live();
    client.resubmit.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    await press(screen.getByTestId('wallet-swap-resubmit'));
    const reads = client.keptOutcome.mock.calls.length;

    // The read that was on its way answers while the Try again runs, and an event arrives: neither settles the page.
    await act(async () => answer({ kind: 'failed', text: 'Nothing was sent.' }));
    await live();
    expect(client.keptOutcome).toHaveBeenCalledTimes(reads);
    expect(screen.getByTestId('wallet-swap-kept')).toBeInTheDocument();

    await act(async () => finish({ kind: 'sent', paymentId: 'txid-kept' }));
    expect(screen.getByTestId('wallet-swap-done')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-swap-send-error')).not.toBeInTheDocument();
  });

  it('reads nothing after the page was left', async () => {
    client.kept.mockReturnValue(kept());
    client.keptOutcome.mockRejectedValue(new Error('offline'));
    const view = await show();
    view.unmount();
    await wait(60_000);
    expect(client.keptOutcome).toHaveBeenCalledTimes(1);
  });
});

// A read that an event announced and wallet-api did not answer is repeated until it is answered: an old balance does
// not stay until unrelated news arrive.
describe('a read of the balance wallet-api did not answer', () => {
  it('is repeated until it is answered, and the new balance lifts the limit of the amount', async () => {
    await show([TO_LIGHTNING]);
    await type('0.05');
    expect(screen.getByRole('alert')).toHaveTextContent('More than your balance of 0.04 BTC');

    client.balance.mockRejectedValueOnce(new Error('offline'));
    client.balance.mockRejectedValueOnce(new Error('offline'));
    client.balance.mockResolvedValue(0.1);
    await act(async () => publishLiveVersion());
    expect(client.balance).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent('More than your balance of 0.04 BTC');
    await wait(1000);
    expect(client.balance).toHaveBeenCalledTimes(3);
    await wait(2000);
    expect(client.balance).toHaveBeenCalledTimes(4);
    expect(screen.getByTestId('wallet-swap-amount-line')).toHaveTextContent('Bitcoin · Available 0.1 BTC');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await wait(60_000);
    expect(client.balance).toHaveBeenCalledTimes(4);
  });

  it('is repeated from the first read on, and a new event takes over a repeat that waits', async () => {
    client.balance.mockRejectedValue(new Error('offline'));
    const view = await show([TO_LIGHTNING]);
    expect(client.balance).toHaveBeenCalledTimes(1);
    await wait(1000);
    expect(client.balance).toHaveBeenCalledTimes(2);
    // 2 s until the next repeat; the event reads at once and starts over.
    await act(async () => publishLiveVersion());
    expect(client.balance).toHaveBeenCalledTimes(3);
    await wait(999);
    expect(client.balance).toHaveBeenCalledTimes(3);
    await wait(1);
    expect(client.balance).toHaveBeenCalledTimes(4);
    view.unmount();
    await wait(60_000);
    expect(client.balance).toHaveBeenCalledTimes(4);
  });
});

// CONTRIBUTING.md, hard rule on events, point 6: the periodic comparison is only a safety net, and a change it finds
// is an event the stream lost, logged as that defect. Only a version the safety poll raised alone counts, and the log
// names the kind of data, never a value of the wallet.
describe('a change the safety poll finds', () => {
  let logged: jest.SpyInstance;
  beforeEach(() => {
    logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => logged.mockRestore());
  const lostEvents = () => logged.mock.calls.filter(([text]) => String(text).includes('safety poll'));

  it('logs a changed balance as a lost event, without the amount', async () => {
    await show([TO_LIGHTNING]);
    client.balance.mockResolvedValue(0.1);
    await act(async () => publishLiveVersion(true));
    expect(screen.getByTestId('wallet-swap-amount-line')).toHaveTextContent('Available 0.1 BTC');
    expect(lostEvents()).toHaveLength(1);
    expect(String(lostEvents()[0][0])).toContain('the Bitcoin balance of the swap');
    expect(JSON.stringify(lostEvents())).not.toContain('0.1');
  });

  it('logs nothing for an unchanged balance, and nothing for a change an event announced', async () => {
    await show([TO_LIGHTNING]);
    await act(async () => publishLiveVersion(true));
    expect(lostEvents()).toHaveLength(0);
    client.balance.mockResolvedValue(0.1);
    await act(async () => publishLiveVersion());
    expect(screen.getByTestId('wallet-swap-amount-line')).toHaveTextContent('Available 0.1 BTC');
    expect(lostEvents()).toHaveLength(0);
  });

  it('logs a changed state of the payment as a lost event', async () => {
    await show([TO_LIGHTNING]);
    await review();
    await press(confirm());
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('Sent to DFX');
    client.paymentStatus.mockResolvedValue('notSent');
    await act(async () => publishLiveVersion(true));
    expect(screen.getByTestId('wallet-swap-done-title')).toHaveTextContent('The payment to DFX did not go out');
    expect(lostEvents()).toHaveLength(1);
    expect(String(lostEvents()[0][0])).toContain('the state of the payment of a swap');
    expect(JSON.stringify(lostEvents())).not.toContain('payment-1');
  });
});
