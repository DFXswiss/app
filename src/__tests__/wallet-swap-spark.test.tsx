// The send page's module names the texts and the memory of the confirmed sends; its own views are not shown here.
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: () => ({}) }));
jest.mock('../components/home/wallet/passkey-spark', () => ({
  SPARK_UNAVAILABLE: 'Lightning could not be started for this wallet.',
  usePasskeySpark: () => undefined,
  sparkStatusText: (spark: { status: string; wallet?: { session: { status: string } } }) => {
    if (spark.status !== 'open') return 'Lightning could not be started for this wallet.';
    return spark.wallet?.session.status === 'running' ? undefined : 'Connecting to Lightning…';
  },
  sparkNetworkFor: () => 'Lightning',
}));
jest.mock('../components/home/wallet/passkey-spark-receive', () => ({}));
jest.mock('../components/home/wallet/passkey-transfer', () => ({}));
jest.mock('../components/home/wallet/passkey-spark-lookup', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/home/wallet/passkey-spark-device-lnurl', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/home/wallet/passkey-scanned-destination', () => ({}));
jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => ({}) }));

import { act, renderHook } from '@testing-library/react';
import {
  PASSKEY_ERROR_FEE_CHANGED,
  PASSKEY_ERROR_INVOICE_EXPIRED,
  PASSKEY_ERROR_NOT_SENT,
  PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
  PASSKEY_ERROR_PAYMENT_IN_FLIGHT,
  PASSKEY_ERROR_PAYMENT_MISMATCH,
  passkeyErrorMessage,
} from '../components/home/wallet/passkey-error-text';
import type { PasskeySpark } from '../components/home/wallet/passkey-spark';
import {
  forgetSparkSendConfirmations,
  markSparkSendConfirmed,
  PASSKEY_REQUIRED_HINT,
  PASSWORD_REQUIRED_HINT,
  PASSWORD_RESTART,
  SPARK_FEE_BINDING,
  SPARK_SEND_INCOMPLETE,
  SPARK_SWAP_EXPLAINED,
  SPARK_SWAP_LIMIT,
  sparkSendConfirmed,
  TRANSACTION_CONFIRMATION_RESTART,
} from '../components/home/wallet/passkey-spark-send';
import { useSparkSwapPayment, type SparkSwapPayment } from '../components/home/wallet-swap/wallet-swap-spark.hook';
import type { SwapOrder, SwapPair, SwapPayResult } from '../components/home/wallet-swap/wallet-swap-types';

const INVOICE = `lnbcrt10m1p${'q'.repeat(60)}`;
const SPARK_ADDRESS = `sparkrt1${'p'.repeat(62)}`;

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
const SPARK: SwapPair = { ...LIGHTNING, source: asset('Spark', 3), payment: 'spark' };

const swapOrder = (patch: Partial<SwapOrder> = {}): SwapOrder =>
  ({
    id: 5,
    sourceAsset: { id: 2 },
    targetAsset: { id: 1 },
    amount: 0.01,
    estimatedAmount: 0.0099,
    exchangeRate: 1,
    minVolume: 0.0001,
    maxVolume: 1,
    isValid: true,
    // The API writes the invoice in any letter case; the device names it in small letters.
    paymentRequest: INVOICE.toUpperCase(),
    depositAddress: SPARK_ADDRESS,
    expiryDate: new Date(Date.now() + 600_000),
    ...patch,
  }) as SwapOrder;

const prepared = (patch: Record<string, unknown> = {}) => ({
  id: 'send-1',
  destination: { kind: 'bolt11', invoice: INVOICE },
  amountSat: 1_000_000,
  feeSat: 12,
  totalSat: 1_000_012,
  swapSats: null,
  ...patch,
});

const actions = {
  send: jest.fn(),
  confirmSend: jest.fn(),
  declineSend: jest.fn(),
  resetSend: jest.fn(),
  refresh: jest.fn(),
};

// The wallet's send of the Spark session: `stage` moves the send this page asked for, as the package reports it.
type Stage = Record<string, unknown> & { stage: string };
type Listed = { id: string; status: string };
let byPassword = false;
let sessionStatus = 'running';
// The sends wallet-api lists for the account, as the session read them last.
let sends: { open: Listed[]; recent: Listed[] } = { open: [], recent: [] };
// wallet-api's held request for one send, as the open session offers it; absent where the scope builds no session.
const followSend = jest.fn();
let held = true;
const open = (sending: Stage): PasskeySpark =>
  ({
    status: 'open',
    wallet: { session: { status: sessionStatus }, sending, sends, ...actions },
    confirmation: byPassword ? 'password' : 'passkey',
    ...(held ? { followSend } : {}),
  }) as unknown as PasskeySpark;

beforeEach(() => {
  byPassword = false;
  sessionStatus = 'running';
  sends = { open: [], recent: [] };
  held = true;
  // A request that is held and not answered, unless a test answers it.
  followSend.mockReset().mockReturnValue(new Promise(() => undefined));
  forgetSparkSendConfirmations();
  Object.values(actions).forEach((action) => action.mockReset());
  actions.send.mockResolvedValue(undefined);
});

function page(initial: PasskeySpark | undefined = open({ stage: 'idle' })) {
  const view = renderHook(({ spark }: { spark?: PasskeySpark }) => useSparkSwapPayment(spark), {
    initialProps: { spark: initial },
  });
  const request = () => actions.send.mock.calls[0][0] as object;
  return {
    view,
    current: (): SparkSwapPayment => view.result.current,
    to: (spark: PasskeySpark | undefined) => act(async () => view.rerender({ spark })),
    stage: (stage: string, patch: Record<string, unknown> = {}) =>
      act(async () => view.rerender({ spark: open({ stage, request: request(), sendId: 'send-1', ...patch }) })),
    done: (outcome: string, mayPayAgain: boolean, errorCode?: string) =>
      act(async () =>
        view.rerender({
          spark: open({
            stage: 'done',
            request: request(),
            sendId: 'send-1',
            result: { outcome, mayPayAgain, send: { errorCode } },
          }),
        }),
      ),
  };
}

type Shown = ReturnType<typeof page>;

// The payment of an order, with what came of it: undefined while it runs.
async function pay(shown: Shown, order = swapOrder(), pair = LIGHTNING) {
  const end: { result?: SwapPayResult; error?: Error } = {};
  await act(async () => {
    shown
      .current()
      .pay(pair, order)
      .then(
        (result) => (end.result = result),
        (error: Error) => (end.error = error),
      );
  });
  return end;
}

const confirm = (shown: Shown) => act(async () => shown.current().confirmation?.onConfirm());

describe('useSparkSwapPayment: what is asked of the wallet', () => {
  it('pays the invoice of the order after the yes and names the send as the payment', async () => {
    const shown = page();
    const end = await pay(shown);
    // The invoice fixes its amount: the request names none.
    expect(actions.send.mock.calls).toEqual([[{ destination: INVOICE }]]);
    await shown.stage('preparing');
    expect(shown.current().confirmation).toBeUndefined();

    await shown.stage('confirming', { prepared: prepared() });
    expect(shown.current().confirmation).toMatchObject({
      amountSats: 1_000_000,
      feeSats: 12,
      totalSats: 1_000_012,
      notes: [{ text: SPARK_FEE_BINDING }],
    });
    expect(actions.confirmSend).not.toHaveBeenCalled();
    const { onConfirm } = shown.current().confirmation ?? { onConfirm: jest.fn() };
    await act(async () => {
      onConfirm();
      // A second click of the same step confirms nothing again.
      onConfirm();
    });
    expect(actions.confirmSend).toHaveBeenCalledTimes(1);
    expect(sparkSendConfirmed({ request: actions.send.mock.calls[0][0] })).toBe(true);

    await shown.stage('signing', { prepared: prepared() });
    expect(shown.current().confirmation).toBeUndefined();
    expect(end).toEqual({});
    await shown.done('published', false);
    expect(end.result).toEqual({ kind: 'sent', paymentId: 'send-1' });
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(actions.declineSend).not.toHaveBeenCalled();
  });

  it('pays the exact amount of the order to a Spark address', async () => {
    const shown = page();
    const end = await pay(shown, swapOrder(), SPARK);
    expect(actions.send.mock.calls).toEqual([[{ destination: SPARK_ADDRESS, amountSats: 1_000_000 }]]);
    await shown.stage('confirming', {
      prepared: prepared({ destination: { kind: 'sparkAddress', address: SPARK_ADDRESS } }),
    });
    await confirm(shown);
    expect(actions.confirmSend).toHaveBeenCalledTimes(1);
    await shown.done('pending', false);
    expect(end.result).toEqual({ kind: 'sent', paymentId: 'send-1' });
  });

  it('names the order the payment belongs to, and still knows the send as its own', async () => {
    const shown = page();
    const end = await pay(shown, swapOrder({ uid: 'Q1' }));
    const swap = { orderUid: 'Q1', targetAssetId: 'BTC', targetAmount: '0.0099' };
    expect(actions.send.mock.calls).toEqual([[{ destination: INVOICE, swap }]]);
    await shown.stage('confirming', { prepared: prepared() });
    await confirm(shown);
    await shown.done('published', false);
    expect(end.result).toEqual({ kind: 'sent', paymentId: 'send-1' });
  });

  it('names what the wallet exchanges with its service provider, and how the yes is given', async () => {
    const shown = page();
    await pay(shown);
    await shown.stage('confirming', { prepared: prepared({ swapSats: 500 }), passkeyRequired: true });
    expect(shown.current().confirmation?.notes).toEqual([
      { text: SPARK_SWAP_EXPLAINED, values: { sats: 500 } },
      { text: SPARK_SWAP_LIMIT },
      { text: SPARK_FEE_BINDING },
      { text: PASSKEY_REQUIRED_HINT },
    ]);
    // An e-mail wallet confirms with its password: no word of a passkey.
    byPassword = true;
    await shown.stage('confirming', { prepared: prepared(), passkeyRequired: true });
    expect(shown.current().confirmation?.notes).toEqual([
      { text: SPARK_FEE_BINDING },
      { text: PASSWORD_REQUIRED_HINT },
    ]);
  });
});

describe('useSparkSwapPayment: what is refused before the wallet is asked', () => {
  const failed = (text: string) => ({ kind: 'failed', text });
  const unavailable = failed('Lightning could not be started for this wallet.');

  it('needs a running Lightning session', async () => {
    expect((await pay(page({ status: 'unavailable' } as PasskeySpark))).result).toEqual(unavailable);
    const none = renderHook(() => useSparkSwapPayment(undefined));
    await expect(none.result.current.pay(LIGHTNING, swapOrder())).resolves.toEqual(unavailable);
    sessionStatus = 'paused';
    expect((await pay(page())).result).toEqual(failed('Connecting to Lightning…'));
    expect(actions.send).not.toHaveBeenCalled();
  });

  it('refuses an order it cannot pay exactly, and one that ran out', async () => {
    expect((await pay(page(), swapOrder({ paymentRequest: undefined }))).result).toEqual(
      failed(PASSKEY_ERROR_PAYMENT_MISMATCH),
    );
    expect((await pay(page(), swapOrder({ expiryDate: new Date(0) }))).result).toEqual({ kind: 'expired' });
    expect(actions.send).not.toHaveBeenCalled();
  });

  it('makes no second payment beside a running one', async () => {
    const inFlight = failed(PASSKEY_ERROR_PAYMENT_IN_FLIGHT);
    // A confirmed payment of the send page runs to its end.
    expect((await pay(page(open({ stage: 'signing', request: {} })))).result).toEqual(inFlight);
    expect(actions.declineSend).not.toHaveBeenCalled();
    // One that was left at its confirm step is closed unsigned.
    const left = open({ stage: 'confirming', request: {}, prepared: prepared() });
    expect((await pay(page(left))).result).toEqual(inFlight);
    expect(actions.declineSend).toHaveBeenCalledTimes(1);
    expect(actions.send).not.toHaveBeenCalled();

    const shown = page();
    await pay(shown);
    expect((await pay(shown)).result).toEqual(inFlight);
    expect(actions.send).toHaveBeenCalledTimes(1);
    expect(actions.declineSend).toHaveBeenCalledTimes(1);
  });

  it('pays again after an ended payment', async () => {
    const shown = page(open({ stage: 'done', request: {}, result: {} }));
    await pay(shown);
    expect(actions.send).toHaveBeenCalledTimes(1);
  });
});

describe('useSparkSwapPayment: the check on this device', () => {
  const mismatch = { kind: 'failed', text: PASSKEY_ERROR_PAYMENT_MISMATCH };

  it.each([
    ['another invoice', { destination: { kind: 'bolt11', invoice: `${INVOICE}x` } }, mismatch],
    ['another amount', { amountSat: 1_000_001 }, mismatch],
    ['another way', { destination: { kind: 'sparkAddress', address: SPARK_ADDRESS } }, mismatch],
    ['no fee', { feeSat: undefined }, { kind: 'failed', text: SPARK_SEND_INCOMPLETE }],
  ])('declines a prepared payment with %s before it can be confirmed', async (_, patch, result) => {
    const shown = page();
    const end = await pay(shown);
    await shown.stage('confirming', { prepared: prepared(patch) });
    expect(shown.current().confirmation).toBeUndefined();
    expect(actions.declineSend).toHaveBeenCalledTimes(1);
    // Another render of the same step declines nothing again.
    await shown.stage('confirming', { prepared: prepared(patch) });
    expect(actions.declineSend).toHaveBeenCalledTimes(1);
    await shown.stage('failed', { code: 'spark-send-declined' });
    expect(end.result).toEqual(result);
    expect(actions.confirmSend).not.toHaveBeenCalled();
  });

  it('checks a renewed payment again', async () => {
    const shown = page();
    await pay(shown);
    await shown.stage('confirming', { prepared: prepared() });
    expect(shown.current().confirmation).toBeDefined();
    await shown.stage('confirming', { prepared: prepared({ amountSat: 2_000_000 }) });
    expect(shown.current().confirmation).toBeUndefined();
    expect(actions.declineSend).toHaveBeenCalledTimes(1);
  });

  it('declines in the click itself when the order ran out while the step was shown', async () => {
    const clock = jest.spyOn(Date, 'now');
    try {
      const start = 1_800_000_000_000;
      clock.mockReturnValue(start);
      const shown = page();
      const end = await pay(shown, swapOrder({ expiryDate: new Date(start + 1000) }));
      await shown.stage('confirming', { prepared: prepared() });
      clock.mockReturnValue(start + 1000);
      await confirm(shown);
      expect(actions.confirmSend).not.toHaveBeenCalled();
      expect(actions.declineSend).toHaveBeenCalledTimes(1);
      await shown.stage('failed', { code: 'spark-send-declined' });
      expect(end.result).toEqual({ kind: 'expired' });
    } finally {
      clock.mockRestore();
    }
  });
});

describe('useSparkSwapPayment: how a payment ends', () => {
  async function confirmed() {
    const shown = page();
    const end = await pay(shown);
    await shown.stage('confirming', { prepared: prepared() });
    await confirm(shown);
    return { shown, end };
  }

  it('is cancelled by the person: nothing was signed', async () => {
    const shown = page();
    const end = await pay(shown);
    await shown.stage('confirming', { prepared: prepared() });
    await act(async () => shown.current().confirmation?.onCancel());
    expect(actions.declineSend).toHaveBeenCalledTimes(1);
    await shown.stage('failed', { code: 'spark-send-declined' });
    expect(end.result).toEqual({ kind: 'cancelled' });
    expect(actions.resetSend).toHaveBeenCalledTimes(1);

    // The page can pay the same order again.
    await shown.to(open({ stage: 'idle' }));
    await pay(shown);
    expect(actions.send).toHaveBeenCalledTimes(2);
  });

  it('is cancelled by a closed passkey prompt', async () => {
    const { shown, end } = await confirmed();
    await shown.stage('signing');
    await shown.stage('failed', { code: 'passkey-declined' });
    expect(end.result).toEqual({ kind: 'cancelled' });
  });

  it.each([
    ['expired', undefined, { kind: 'expired' }],
    ['failed', undefined, { kind: 'failed', text: PASSKEY_ERROR_NOT_SENT }],
    ['refused', 'expired', { kind: 'failed', text: PASSKEY_ERROR_INVOICE_EXPIRED }],
  ])('ends as %s when the package allows another payment', async (outcome, code, result) => {
    const { shown, end } = await confirmed();
    await shown.done(outcome, true, code);
    expect(end.result).toEqual(result);
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['spark-fee-increased', PASSKEY_ERROR_FEE_CHANGED],
    ['confirmed-payment-changed', PASSKEY_ERROR_FEE_CHANGED],
    ['spark-send-mismatch', passkeyErrorMessage({ code: 'spark-send-mismatch' })],
  ])('names a payment that %s stopped before the signature', async (code, text) => {
    const { shown, end } = await confirmed();
    await shown.stage('signing');
    await shown.stage('failed', { code });
    expect(end.result).toEqual({ kind: 'failed', text });
  });

  it.each([
    ['SparkInvoiceExpired', {}, false, { kind: 'expired' }],
    [TRANSACTION_CONFIRMATION_RESTART, {}, false, { kind: 'failed', text: PASSWORD_RESTART }],
    ['SomeRefusal', { userMessage: 'Too little balance.' }, false, { kind: 'failed', text: 'Too little balance.' }],
    ['SomeRefusal', {}, false, { kind: 'failed', text: passkeyErrorMessage({ code: 'SomeRefusal' }) }],
    ['ChallengeInvalid', {}, true, { kind: 'failed', text: PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED }],
  ])('names why a payment was not prepared: %s', async (code, patch, password, result) => {
    byPassword = password;
    const shown = page();
    const end = await pay(shown);
    await shown.stage('preparing');
    await shown.stage('failed', { code, ...patch });
    expect(end.result).toEqual(result);
  });

  // Never an invitation to pay twice: the outcome is not known, and the send page keeps following the send.
  it.each([
    ['the send failed after the signature', (shown: Shown) => shown.stage('failed', { code: 'offline' })],
    ['the package names no final outcome', (shown: Shown) => shown.done('failed', false)],
    [
      'the invoice is already being paid',
      (shown: Shown) => shown.stage('failed', { code: 'spark-send-open', openSendId: 'send-0' }),
    ],
    ['the session went away after the yes', (shown: Shown) => shown.to(open({ stage: 'idle' }))],
  ])('says that the outcome is unknown when %s', async (_, last) => {
    const { shown, end } = await confirmed();
    await shown.stage('following');
    await last(shown);
    expect(end.result).toBeUndefined();
    expect(end.error).toBeInstanceOf(Error);
    expect(actions.resetSend).not.toHaveBeenCalled();
  });

  it('is unknown when the wallet could not take the payment up', async () => {
    actions.send.mockRejectedValue(new Error('gone'));
    const end = await pay(page());
    expect(end.error).toBeInstanceOf(Error);
  });

  it('is cancelled when the session goes away before the yes, but not before the send was taken up', async () => {
    const shown = page();
    const end = await pay(shown);
    await shown.to(open({ stage: 'idle' }));
    expect(end).toEqual({});
    await shown.stage('confirming', { prepared: prepared() });
    await shown.to(undefined);
    expect(end.result).toEqual({ kind: 'cancelled' });
  });
});

// The page says "Sent to DFX" for a payment that is signed and on its way (`pending`) and closes the package's send: what
// becomes of it is read from the sends wallet-api lists for the session, by the id the payment was named with.
describe('useSparkSwapPayment: the state of a payment that went out', () => {
  async function sent(outcome: string) {
    const shown = page();
    const end = await pay(shown);
    await shown.stage('confirming', { prepared: prepared() });
    await confirm(shown);
    await shown.done(outcome, false);
    expect(end.result).toEqual({ kind: 'sent', paymentId: 'send-1' });
    // The package's send is closed: only the session's sends tell more from here on.
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    await shown.to(open({ stage: 'idle' }));
    return shown;
  }
  const listed = async (shown: Shown, list: 'open' | 'recent', status: string, id = 'send-1') => {
    sends = { open: [], recent: [], [list]: [{ id, status }] };
    await shown.to(open({ stage: 'idle' }));
  };

  it('knows a payment on its way as sent, and follows it to a later refusal', async () => {
    const shown = await sent('pending');
    expect(shown.current().status('send-1')).toBe('sent');
    await listed(shown, 'open', 'publishing');
    expect(shown.current().status('send-1')).toBe('sent');
    // wallet-api settled it: it did not go out.
    await listed(shown, 'recent', 'refused');
    expect(shown.current().status('send-1')).toBe('notSent');
  });

  it.each([
    ['signed', 'sent'],
    ['publishing', 'sent'],
    ['published', 'confirmed'],
    ['failed', 'notSent'],
    ['refused', 'notSent'],
    ['expired', 'notSent'],
  ])('reads %s of wallet-api as %s', async (status, state) => {
    const shown = await sent('pending');
    await listed(shown, 'recent', status);
    expect(shown.current().status('send-1')).toBe(state);
  });

  it.each(['unknown', 'a status of a later wallet-api'])(
    'keeps what is known while wallet-api says %s',
    async (status) => {
      const shown = await sent('pending');
      await listed(shown, 'open', status);
      expect(shown.current().status('send-1')).toBe('sent');
    },
  );

  it('knows a payment the package named as paid as confirmed, also before the sends list it', async () => {
    const shown = await sent('published');
    expect(shown.current().status('send-1')).toBe('confirmed');
  });

  it('names no state of a payment the session does not know', async () => {
    const shown = await sent('pending');
    await listed(shown, 'recent', 'refused', 'send-9');
    expect(shown.current().status('send-2')).toBeUndefined();
    expect(shown.current().status('send-9')).toBe('notSent');
    expect(shown.current().status('send-1')).toBe('sent');
    // Without a Spark session nothing is known of the list; what the payment ended with stays.
    await shown.to(undefined);
    expect(shown.current().status('send-9')).toBeUndefined();
    expect(shown.current().status('send-1')).toBe('sent');
  });

  it('reads the sends of the session again when asked to follow, and nothing without a session', async () => {
    const shown = await sent('pending');
    await act(async () => shown.current().follow('send-1'));
    expect(actions.refresh).toHaveBeenCalledTimes(1);
    await shown.to(undefined);
    await act(async () => {
      await expect(shown.current().follow('send-1')).resolves.toBeUndefined();
    });
    expect(actions.refresh).toHaveBeenCalledTimes(1);
  });
});

// wallet-api sends no live event for the status of a Spark send, and the package ends its own follow after its wait as
// `pending`. So the page keeps wallet-api's held request for the payment open, one after the other, until the payment
// is final: the later end reaches the result page by wallet-api's own answer and not by the session's periodic read.
describe('useSparkSwapPayment: the held request of a payment on its way', () => {
  const answer = (outcome: string, final: boolean, mayPayAgain = false) => ({ outcome, final, mayPayAgain, send: {} });

  async function pending() {
    const shown = page();
    await pay(shown);
    await shown.stage('confirming', { prepared: prepared() });
    await confirm(shown);
    await shown.done('pending', false);
    await shown.to(open({ stage: 'idle' }));
    return shown;
  }
  const follow = (shown: Shown, id = 'send-1') => act(async () => shown.current().follow(id));
  // In steps of at most a second, so that a request a timer started is answered before the next timer is due.
  const after = async (ms: number) => {
    for (let left = ms; left > 0; left -= 1_000) {
      await act(async () => void jest.advanceTimersByTime(Math.min(left, 1_000)));
    }
  };

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('holds no request before the page asks to follow the payment', async () => {
    await pending();
    expect(followSend).not.toHaveBeenCalled();
  });

  it.each([
    ['expired', 'notSent'],
    ['failed', 'notSent'],
    ['refused', 'notSent'],
    ['published', 'confirmed'],
  ])(
    'takes the end %s from the held request, without a read of the sends, and asks no more',
    async (outcome, state) => {
      const shown = await pending();
      let settle: (value: unknown) => void = () => undefined;
      followSend.mockReturnValueOnce(new Promise((resolve) => (settle = resolve)));
      await follow(shown);
      expect(followSend.mock.calls).toEqual([['send-1']]);
      expect(shown.current().status('send-1')).toBe('sent');
      // The session's sends still list nothing of it: only wallet-api's answer to the held request names the end.
      await act(async () => settle(answer(outcome, true, outcome !== 'published')));
      expect(shown.current().status('send-1')).toBe(state);
      expect(actions.refresh).toHaveBeenCalledTimes(1);
      await after(120_000);
      expect(followSend).toHaveBeenCalledTimes(1);
    },
  );

  it('asks again after a follow that ended while the payment was still on its way', async () => {
    const shown = await pending();
    followSend
      .mockResolvedValueOnce(answer('pending', false))
      .mockResolvedValueOnce(answer('pending', false))
      .mockResolvedValueOnce(answer('expired', true, true));
    await follow(shown);
    expect(followSend).toHaveBeenCalledTimes(1);
    expect(shown.current().status('send-1')).toBe('sent');
    await after(1_000);
    expect(followSend).toHaveBeenCalledTimes(2);
    expect(shown.current().status('send-1')).toBe('sent');
    await after(1_000);
    expect(followSend).toHaveBeenCalledTimes(3);
    expect(shown.current().status('send-1')).toBe('notSent');
    await after(120_000);
    expect(followSend).toHaveBeenCalledTimes(3);
  });

  it('keeps an end wallet-api named against a list of sends read before it', async () => {
    const shown = await pending();
    followSend.mockResolvedValueOnce(answer('expired', true, true));
    sends = { open: [{ id: 'send-1', status: 'publishing' }], recent: [] };
    await shown.to(open({ stage: 'idle' }));
    await follow(shown);
    await shown.to(open({ stage: 'idle' }));
    expect(shown.current().status('send-1')).toBe('notSent');
  });

  it.each([
    ['an end without the word that a new payment is allowed', answer('failed', true, false)],
    ['an outcome it cannot name', answer('unknown', false)],
  ])('keeps what is known after %s', async (_, result) => {
    const shown = await pending();
    followSend.mockResolvedValueOnce(result);
    await follow(shown);
    expect(shown.current().status('send-1')).toBe('sent');
  });

  it('asks a request that failed again, each time after a longer wait, and at once after an answer', async () => {
    const shown = await pending();
    followSend
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(answer('published', true));
    await follow(shown);
    expect(followSend).toHaveBeenCalledTimes(1);
    await after(999);
    expect(followSend).toHaveBeenCalledTimes(1);
    await after(1);
    expect(followSend).toHaveBeenCalledTimes(2);
    await after(1_999);
    expect(followSend).toHaveBeenCalledTimes(2);
    await after(1);
    expect(followSend).toHaveBeenCalledTimes(3);
    await after(4_000);
    expect(followSend).toHaveBeenCalledTimes(4);
    expect(shown.current().status('send-1')).toBe('confirmed');
  });

  it('holds no request for a payment the package already named as paid', async () => {
    const shown = page();
    await pay(shown);
    await shown.stage('confirming', { prepared: prepared() });
    await confirm(shown);
    await shown.done('published', false);
    await shown.to(open({ stage: 'idle' }));
    await follow(shown);
    expect(followSend).not.toHaveBeenCalled();
    expect(shown.current().status('send-1')).toBe('confirmed');
  });

  it('holds no second request when the page asks for the same payment again', async () => {
    const shown = await pending();
    await follow(shown);
    await follow(shown);
    await shown.to(open({ stage: 'idle' }));
    expect(followSend).toHaveBeenCalledTimes(1);
    expect(actions.refresh).toHaveBeenCalledTimes(2);
  });

  it('stops with the page: no new request, and a late answer changes nothing', async () => {
    const shown = await pending();
    followSend.mockRejectedValueOnce(new Error('offline'));
    await follow(shown);
    shown.view.unmount();
    await after(120_000);
    expect(followSend).toHaveBeenCalledTimes(1);
  });

  it('reads the sends only where the scope offers no held request', async () => {
    held = false;
    const shown = await pending();
    await follow(shown);
    expect(followSend).not.toHaveBeenCalled();
    expect(actions.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('useSparkSwapPayment: leaving the page', () => {
  it('declines a payment without the yes and leaves a confirmed one to the wallet', async () => {
    page().view.unmount();
    expect(actions.declineSend).not.toHaveBeenCalled();

    const waiting = page();
    await pay(waiting);
    await waiting.stage('confirming', { prepared: prepared() });
    waiting.view.unmount();
    expect(actions.declineSend).toHaveBeenCalledTimes(1);

    actions.send.mockClear();
    const running = page();
    await pay(running);
    await running.stage('confirming', { prepared: prepared() });
    await confirm(running);
    running.view.unmount();
    expect(actions.declineSend).toHaveBeenCalledTimes(1);
  });

  it('closes no confirmed payment of the send page that waits for its passkey', async () => {
    const step = prepared();
    markSparkSendConfirmed({ stage: 'confirming', request: {}, prepared: step });
    const shown = page(open({ stage: 'confirming', request: {}, prepared: step }));
    expect((await pay(shown)).result).toEqual({ kind: 'failed', text: PASSKEY_ERROR_PAYMENT_IN_FLIGHT });
    expect(actions.declineSend).not.toHaveBeenCalled();
  });
});
