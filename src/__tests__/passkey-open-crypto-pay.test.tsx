jest.mock('../components/home/wallet/passkey-spark-receive', () => ({
  FIELD: 'field',
  LABEL: 'label',
  PRIMARY: 'primary',
  QUIET: 'quiet',
}));
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  SEND_ON_CHAIN: 'On-chain',
  SEND_ON_CHAIN_HINT: 'This payment goes to the Bitcoin network, not over Lightning.',
  DangerNotice: ({ title, hint, testId }: { title: string; hint?: string; testId?: string }) => (
    <div role="alert" data-testid={testId}>
      <strong>{title}</strong>
      {hint ? <p>{hint}</p> : null}
    </div>
  ),
  paymentErrorText: (error: { userMessage?: string }) => error.userMessage ?? 'Something went wrong.',
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (_match, key: string) => String(values?.[key])),
  }),
}));
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));
// passkey-live.ts reads the events of wallet-api with it; the tests raise its version themselves.
jest.mock('@dfx.swiss/react', () => ({ useWalletApi: jest.fn() }));
// The record of the confirmed payments has its own tests (passkey-open-crypto-pay-send.test.ts); here it is a map.
const mockKept = new Map<string, string>();
const mockOut = new Map<string, string>();
jest.mock('../components/home/wallet/passkey-open-crypto-pay-send', () => ({
  keepOpenCryptoPay: (input: string, id: string) => mockKept.set(input, id),
  keepOpenCryptoPayOut: (input: string, id: string, text: string) => {
    mockKept.set(input, id);
    mockOut.set(id, text);
  },
  openCryptoPayOut: (id: string) => mockOut.get(id),
  keptOpenCryptoPay: (input: string) => mockKept.get(input),
  forgetOpenCryptoPay: (input: string) => mockKept.delete(input),
}));

import type { WalletOpenCryptoPayMethod, WalletOpenCryptoPayPayment } from '@dfx.swiss/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import PasskeyOpenCryptoPay, {
  OCP_ACCEPTED_MISSING,
  OCP_AMOUNT_CHANGED,
  OCP_FAILURE_TEXTS,
  OCP_FEE_UNKNOWN,
  OCP_FINAL_CODES,
  OCP_NETWORK_OFF,
  OCP_NEW_OFFER,
  OCP_OTHER_METHOD,
  OCP_PROVIDER_OFF,
  OCP_READING,
  OCP_READING_HINT,
  OCP_RECOVER,
  OCP_RECOVER_AGAIN,
  OCP_RECOVER_FAILED,
  OCP_RECOVER_HINT,
  OCP_RECOVER_HISTORY,
  OCP_RECOVER_NOT_SENT,
  OCP_RECOVER_REVIEW,
  OCP_RECOVER_UNKNOWN,
  OCP_RECOVER_UNVERIFIED,
  OCP_RECOVERED,
  OCP_RECOVERING,
  OCP_REJECTED,
  OCP_REJECTED_HINT,
  OCP_ROUNDS,
  OCP_SENDING,
  OCP_UNKNOWN,
  OCP_UNREAD,
  OCP_WAIT_SECONDS,
  openCryptoPayAmount,
  openCryptoPayFailureText,
  openCryptoPayMethods,
  openCryptoPayRefusalText,
  type OpenCryptoPayLookup,
} from '../components/home/wallet/passkey-open-crypto-pay';
import type { ConfirmReview } from '../components/home/wallet/passkey-open-crypto-pay-send';
import {
  PASSKEY_ERROR_NOT_SENT,
  PASSKEY_ERROR_OPEN_CRYPTO_PAY_EXPIRED,
  PASSKEY_ERROR_OPEN_CRYPTO_PAY_METHOD,
  PASSKEY_ERROR_PAYMENT_MISMATCH,
  PASSKEY_ERROR_PREPARE_ENDED,
} from '../components/home/wallet/passkey-error-text';
import { publishLiveVersion } from '../components/home/wallet/passkey-live';
import { LightningBackContext } from '../components/home/wallet/passkey-send-back';
import {
  ENDED_FEE_TOO_LOW_NOTE,
  ENDED_SUPERSEDED_NOTE,
  PREPARED_AGAIN,
} from '../components/home/wallet/passkey-submit';
import {
  SPARK_WAIT_LONG,
  SPARK_WAIT_LONG_MS,
  SPARK_WAIT_NOTHING_SENT,
} from '../components/home/wallet/passkey-spark-payment';
import {
  SPARK_LOOKUP_LOOKING,
  SPARK_LOOKUP_OTHER,
  SPARK_LOOKUP_SLOW,
  SPARK_LOOKUP_WAIT_MORE,
} from '../components/home/wallet/passkey-spark-lookup';

const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const INPUT = 'https://app.dfx.swiss/pl?lightning=LNURL1TEST';
const RECEIVER = 'https://api.dfx.swiss/v1/lnurlp/pl_1';
const ADDRESS = 'bcrt1qmerchant';

const LIGHTNING: WalletOpenCryptoPayMethod = {
  id: 'm-ln',
  family: 'spark',
  network: 'Lightning',
  assetId: 'btc-ln',
  symbol: 'BTC',
  decimals: 8,
  amount: '21000',
  available: true,
  reason: null,
};
const BITCOIN: WalletOpenCryptoPayMethod = { ...LIGHTNING, id: 'm-btc', family: 'bitcoin', network: 'Bitcoin' };
const ONCHAIN = {
  address: ADDRESS,
  amountSats: 21000,
  minFeeRateSatPerVb: 2,
  txid: null,
  outcomeUnknown: false,
  recoverableAt: null,
};

function payment(patch: Partial<WalletOpenCryptoPayPayment> = {}): WalletOpenCryptoPayPayment {
  return {
    id: 'p-1',
    status: 'offered',
    errorCode: null,
    link: RECEIVER,
    merchant: { displayName: 'Café Test', recipientName: 'Test AG' },
    description: null,
    requested: { currency: 'CHF', amount: '12.50' },
    quote: { id: 'q-1', expiresAt: '2026-12-01T10:05:00.000Z' },
    methods: [LIGHTNING, BITCOIN],
    selectedMethodId: null,
    amountChanged: false,
    lightning: null,
    bitcoin: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...patch,
  };
}

const ready = payment({ status: 'ready', selectedMethodId: 'm-btc', bitcoin: ONCHAIN });
const review = { destination: ADDRESS, amount: '21000', fee: '282', feeRate: '2', change: '0' };

const client = {
  create: jest.fn(),
  read: jest.fn(),
  renew: jest.fn(),
  select: jest.fn(),
  send: jest.fn(),
  resubmit: jest.fn(),
  recovering: jest.fn(),
};
const onSent = jest.fn();
const onBack = jest.fn();
const onDone = jest.fn();
const never = () => new Promise<never>(() => undefined);

const lightningView = (lookup: OpenCryptoPayLookup, back: () => void) => (
  <div data-testid="lightning" data-lookup={lookup.id}>
    <button type="button" onClick={lookup.onRenew}>
      Renew invoice
    </button>
    <button type="button" onClick={back}>
      Leave Lightning
    </button>
  </div>
);

let headerBack: (() => void) | undefined;
async function show(lightning: typeof lightningView | undefined = lightningView) {
  const view = render(
    <LightningBackContext.Provider value={(back) => (headerBack = back)}>
      <PasskeyOpenCryptoPay
        input={INPUT}
        receiver={RECEIVER}
        client={client}
        lightning={lightning}
        onSent={onSent}
        onBack={onBack}
        onDone={onDone}
      />
    </LightningBackContext.Provider>,
  );
  await act(async () => undefined);
  return view;
}
const without = () => show(null as unknown as undefined);
const press = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));
const advance = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
    // What a timer started, such as the next read of the payment, answers before the view is looked at.
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  });

// The next read of the payment, held as wallet-api holds it until the test answers or fails it.
function holdRead() {
  let answer: (value: WalletOpenCryptoPayPayment) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  client.read.mockReturnValueOnce(
    new Promise<WalletOpenCryptoPayPayment>((resolve, reject) => {
      answer = resolve;
      fail = reject;
    }),
  );
  return {
    answer: (value: WalletOpenCryptoPayPayment) => act(async () => answer(value)),
    fail: () => act(async () => fail(new Error('offline'))),
  };
}

// A send that asks for the review and ends as `end` says once the user confirmed.
function sends(end: () => Promise<void> = async () => undefined): void {
  client.send.mockImplementation(async (_payment: unknown, _step: unknown, confirm: ConfirmReview) => {
    if (!(await confirm(review))) throw Object.assign(new Error('declined'), { code: 'send-cancelled' });
    await end();
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  mockKept.clear();
  mockOut.clear();
  headerBack = undefined;
  Object.values(client).forEach((mock) => mock.mockReset().mockImplementation(never));
  [onSent, onBack, onDone].forEach((mock) => mock.mockReset());
});
afterEach(() => {
  jest.useRealTimers();
  // Nothing about a payment is kept in the browser.
  expect(Object.keys(window.sessionStorage)).toEqual([]);
  expect(Object.keys(window.localStorage)).toEqual([]);
});

describe('the methods and sentences of OpenCryptoPay', () => {
  it('shows the families this wallet can pay and ignores every other one', () => {
    const evm = { ...LIGHTNING, id: 'm-evm', family: 'evm' } as unknown as WalletOpenCryptoPayMethod;
    const odd = { ...LIGHTNING, id: 'm-odd', family: 'toString' } as unknown as WalletOpenCryptoPayMethod;
    expect(openCryptoPayMethods(payment({ methods: [evm, LIGHTNING, odd, BITCOIN] }))).toEqual([LIGHTNING, BITCOIN]);
  });

  it('writes bitcoin in sats and any other asset in its own unit', () => {
    expect(openCryptoPayAmount(LIGHTNING, 'sats')).toBe('21000 sats');
    expect(
      openCryptoPayAmount({ ...LIGHTNING, symbol: 'ZCHF', decimals: 18, amount: '12500000000000000000' }, 'sats'),
    ).toBe('12.5 ZCHF');
  });

  it('gives every code its sentence and an unknown one the general sentence', () => {
    for (const [code, text] of Object.entries(OCP_FAILURE_TEXTS)) expect(openCryptoPayFailureText(code)).toBe(text);
    for (const code of [null, 'later', 'toString']) expect(openCryptoPayFailureText(code)).toBe(SPARK_LOOKUP_OTHER);
  });

  // The general texts of these codes speak of an entered amount, a chosen fee rate and a cancellation.
  it.each([
    ['pay', 'invalid-amount', PASSKEY_ERROR_PAYMENT_MISMATCH],
    ['pay', 'invalid-fee-rate', OCP_FEE_UNKNOWN],
    ['recover', 'cancel-mismatch', OCP_RECOVER_UNVERIFIED],
    ['recover', 'open-crypto-pay-mismatch', OCP_RECOVER_UNVERIFIED],
    ['recover', 'invalid-amount', OCP_RECOVER_UNVERIFIED],
    ['recover', 'invalid-fee-rate', OCP_FEE_UNKNOWN],
  ] as const)('says at %s what the refusal %s of the device means', (step, code, text) => {
    const refused = Object.assign(new Error(code), { code });
    expect(openCryptoPayRefusalText(refused, step)).toBe(text);
    // wallet-api's own sentence goes first.
    const answer = { code, userMessage: 'Said by wallet-api.', retryable: false };
    expect(openCryptoPayRefusalText(answer, step)).toBe('Said by wallet-api.');
    expect(openCryptoPayRefusalText(new Error('odd'), step)).toBe('Something went wrong.');
  });
});

describe('from the link to the offer', () => {
  it('asks wallet-api for the link and shows merchant, amount, validity and methods', async () => {
    client.create.mockResolvedValue(payment({ status: 'resolving', merchant: null, requested: null, methods: [] }));
    let answer: (value: WalletOpenCryptoPayPayment) => void = () => undefined;
    client.read.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await show();
    expect(client.create).toHaveBeenCalledWith(INPUT);
    expect(client.read).toHaveBeenCalledWith('p-1', OCP_WAIT_SECONDS);
    expect(screen.getByText(RECEIVER)).toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-merchant-unknown')).toBeInTheDocument();

    await act(async () => answer(payment()));
    expect(screen.getByTestId('passkey-spark-merchant')).toHaveTextContent('Café Test');
    expect(screen.getByTestId('passkey-spark-payment-total')).toHaveTextContent('CHF 12.50');
    expect(screen.getByTestId('passkey-ocp-countdown')).toHaveTextContent('Valid for 5:00');
    expect(screen.getAllByTestId('passkey-ocp-method').map((node) => node.textContent)).toEqual([
      'Lightning21000 sats',
      'On-chain21000 sats',
    ]);
    expect(screen.queryByTestId('passkey-ocp-changed')).not.toBeInTheDocument();
    await advance(60_000);
    expect(screen.getByTestId('passkey-ocp-countdown')).toHaveTextContent('Valid for 4:00');
  });

  it('says why a method cannot be used', async () => {
    client.create.mockResolvedValue(
      payment({
        methods: [
          LIGHTNING,
          { ...BITCOIN, available: false, reason: 'networkOff' },
          { ...BITCOIN, id: 'm-3', available: false, reason: 'providerUnavailable' },
        ],
      }),
    );
    // Without the wallet's Lightning send that method is off as well.
    await without();
    const methods = screen.getAllByTestId('passkey-ocp-method');
    methods.forEach((method) => expect(method).toBeDisabled());
    expect(methods[0]).toHaveTextContent(OCP_NETWORK_OFF);
    expect(methods[1]).toHaveTextContent(OCP_NETWORK_OFF);
    expect(methods[2]).toHaveTextContent(OCP_PROVIDER_OFF);
  });

  it('offers only a new offer once the quote ran out, and says when its amount changed', async () => {
    client.create.mockResolvedValue(payment({ quote: { id: 'q-1', expiresAt: '2026-12-01T10:00:02.000Z' } }));
    client.renew.mockResolvedValue(
      payment({ id: 'p-2', amountChanged: true, requested: { currency: 'CHF', amount: '13' } }),
    );
    await show();
    await advance(3000);
    expect(screen.getByTestId('passkey-ocp-expired')).toHaveTextContent(PASSKEY_ERROR_OPEN_CRYPTO_PAY_EXPIRED);
    screen.getAllByTestId('passkey-ocp-method').forEach((method) => expect(method).toBeDisabled());
    await press(OCP_NEW_OFFER);
    expect(client.renew).toHaveBeenCalledWith('p-1');
    expect(screen.getByTestId('passkey-ocp-changed')).toHaveTextContent(OCP_AMOUNT_CHANGED);
    expect(screen.getByTestId('passkey-spark-payment-total')).toHaveTextContent('CHF 13.00');
  });

  it('says that the answer takes long and goes on with the same payment', async () => {
    client.create.mockResolvedValue(payment({ status: 'resolving' }));
    client.read.mockResolvedValue(payment({ status: 'resolving' }));
    await show();
    expect(client.read).toHaveBeenCalledTimes(OCP_ROUNDS);
    expect(screen.getByText(SPARK_LOOKUP_SLOW)).toBeInTheDocument();
    client.read.mockResolvedValue(payment());
    await press(SPARK_LOOKUP_WAIT_MORE);
    expect(client.create).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-ocp-offer')).toBeInTheDocument();
  });

  it("shows wallet-api's sentence when the link cannot be read, and tries again", async () => {
    client.create.mockRejectedValueOnce({ userMessage: 'Too many requests.' }).mockResolvedValueOnce(payment());
    await show();
    expect(screen.getByRole('alert')).toHaveTextContent('Too many requests.');
    await press('Try again');
    expect(screen.getByTestId('passkey-ocp-offer')).toBeInTheDocument();
  });

  it.each([
    ['failed', 'alreadyPaid', false],
    ['failed', 'unreachable', true],
    ['failed', 'amountChanged', true],
    ['expired', null, true],
  ] as const)('ends a %s payment (%s)', async (status, errorCode, again) => {
    client.create.mockResolvedValue(payment({ status, errorCode, methods: [] }));
    await show();
    expect(screen.getByRole('alert')).toHaveTextContent(OCP_FAILURE_TEXTS[errorCode ?? 'expired']);
    expect(screen.queryAllByRole('button', { name: OCP_NEW_OFFER })).toHaveLength(again ? 1 : 0);
    expect(OCP_FINAL_CODES).toContain('alreadyPaid');
  });

  it('shows the new amount for a new confirmation after the merchant changed it', async () => {
    client.create.mockResolvedValue(payment({ status: 'failed', errorCode: 'amountChanged', methods: [] }));
    client.renew.mockResolvedValue({
      ...ready,
      id: 'p-2',
      amountChanged: true,
      requested: { currency: 'CHF', amount: '13' },
    });
    sends();
    await show();
    await press(OCP_NEW_OFFER);
    expect(screen.getByTestId('passkey-ocp-changed')).toHaveTextContent(OCP_AMOUNT_CHANGED);
    expect(screen.getByTestId('passkey-spark-payment-total')).toHaveTextContent('CHF 13.00');
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeInTheDocument();
    expect(mockKept.size).toBe(0);
  });

  it('says that no method of the link is known, and leaves out what the link does not name', async () => {
    const evm = { ...LIGHTNING, family: 'evm' } as unknown as WalletOpenCryptoPayMethod;
    client.create.mockResolvedValue(payment({ methods: [evm], merchant: null, requested: null, quote: null }));
    await show();
    expect(screen.getByRole('alert')).toHaveTextContent(OCP_FAILURE_TEXTS.noMethod);
    expect(screen.queryByTestId('passkey-spark-merchant-unknown')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-payment-total')).not.toBeInTheDocument();
  });

  it('shows no time left for an offer that names no end', async () => {
    client.create.mockResolvedValue(payment({ quote: null }));
    await show();
    expect(screen.getByTestId('passkey-ocp-offer')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-ocp-countdown')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-ocp-expired')).not.toBeInTheDocument();
  });

  it('changes nothing any more once the view is left', async () => {
    let answer: (value: WalletOpenCryptoPayPayment) => void = () => undefined;
    client.create.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await show();
    await press('Back');
    expect(onBack).toHaveBeenCalledTimes(1);
    await act(async () => answer(payment()));
    expect(screen.queryByTestId('passkey-ocp-offer')).not.toBeInTheDocument();
    client.create.mockRejectedValue(new Error('late'));
    const second = await show();
    second.unmount();
  });

  it('drops a failure that arrives after the view was left', async () => {
    let fail: (error: Error) => void = () => undefined;
    client.create.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    await show();
    await press('Back');
    await act(async () => fail(new Error('late')));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('over Lightning', () => {
  it('hands the lookup of wallet-api to the Lightning send, which gets a new invoice from a new offer', async () => {
    client.create.mockResolvedValue(payment());
    client.select.mockResolvedValue(payment({ status: 'selecting', selectedMethodId: 'm-ln' }));
    client.read.mockResolvedValue(
      payment({ status: 'ready', selectedMethodId: 'm-ln', lightning: { lookupId: 'lookup-1' } }),
    );
    client.renew.mockResolvedValue(payment({ id: 'p-2' }));
    await show();
    await press(/^Lightning/);
    expect(client.select).toHaveBeenCalledWith('p-1', 'm-ln');
    expect(screen.getByTestId('lightning')).toHaveAttribute('data-lookup', 'lookup-1');
    expect(client.send).not.toHaveBeenCalled();
    await press('Renew invoice');
    expect(client.renew).toHaveBeenCalledWith('p-1');
    expect(screen.getByTestId('passkey-ocp-offer')).toBeInTheDocument();
  });

  it('goes back from the Lightning send, and pays nothing without it', async () => {
    client.create.mockResolvedValue(payment({ status: 'ready', lightning: { lookupId: 'lookup-1' } }));
    const view = await show();
    await press('Leave Lightning');
    expect(onBack).toHaveBeenCalledTimes(1);
    view.unmount();
    await without();
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_OPEN_CRYPTO_PAY_METHOD);
    expect(screen.getByRole('button', { name: OCP_NEW_OFFER })).toBeInTheDocument();
  });

  it('shows a Lightning payment that is on its way, without a second one or a recovery', async () => {
    client.create.mockResolvedValue(payment({ status: 'submitted', lightning: { lookupId: 'lookup-1' } }));
    await show();
    expect(screen.getByTestId('passkey-ocp-progress')).toHaveTextContent(OCP_SENDING);
    expect(screen.queryByRole('button', { name: OCP_NEW_OFFER })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: OCP_RECOVER })).not.toBeInTheDocument();
  });
});

describe('over Bitcoin on-chain', () => {
  it('prepares, shows the review, and follows the confirmed payment to its end', async () => {
    client.create.mockResolvedValue(payment());
    client.select.mockResolvedValue(ready);
    sends();
    await show();
    await press(/^On-chain/);
    expect(client.send).toHaveBeenCalledWith(ready, 'pay', expect.any(Function));
    const shown = screen.getByTestId('passkey-ocp-review');
    for (const text of ['Café Test', '21000 sats', '282 sats', '21282 sats', ADDRESS]) {
      expect(shown).toHaveTextContent(text);
    }
    expect(mockKept.size).toBe(0);

    const first = holdRead();
    const second = holdRead();
    await press('Confirm and send');
    expect(mockKept.get(INPUT)).toBe('p-1');
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-ocp-progress')).toHaveTextContent(OCP_SENDING);
    // Being sent is never shown as failed, and offers no second payment.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: OCP_NEW_OFFER })).not.toBeInTheDocument();
    await first.answer(payment({ status: 'submitted', bitcoin: { ...ONCHAIN, txid: 'tx-1' } }));
    expect(screen.getByText('tx-1')).toBeInTheDocument();
    await second.answer(payment({ status: 'accepted', bitcoin: { ...ONCHAIN, txid: 'tx-1' } }));
    expect(screen.getByTestId('passkey-ocp-paid')).toHaveTextContent('Paid to Café Test');
    await press('Done');
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('names no merchant of a paid link that has none', async () => {
    client.create.mockResolvedValue(payment({ status: 'confirmed', merchant: null }));
    await show();
    expect(screen.getByTestId('passkey-ocp-paid')).toHaveTextContent('Payment sent');
  });

  it('declines the review from the header, and signs nothing', async () => {
    client.create.mockResolvedValue(ready);
    const answers: boolean[] = [];
    client.send.mockImplementation(async (_payment: unknown, _step: unknown, confirm: ConfirmReview) => {
      answers.push(await confirm(review));
      throw new Error('declined');
    });
    await show();
    await act(async () => headerBack?.());
    expect(answers).toEqual([false]);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(mockKept.size).toBe(0);
    expect(onSent).not.toHaveBeenCalled();
  });

  it('declines a review that arrives after the view was left', async () => {
    client.create.mockResolvedValue(ready);
    let prepared: () => void = () => undefined;
    const answers: boolean[] = [];
    client.send.mockImplementation(async (_payment: unknown, _step: unknown, confirm: ConfirmReview) => {
      await new Promise<void>((resolve) => (prepared = resolve));
      answers.push(await confirm(review));
    });
    await show();
    await press('Back');
    await act(async () => prepared());
    expect(answers).toEqual([false]);
  });

  it('replaces the confirm button with a new offer once the quote ran out', async () => {
    client.create.mockResolvedValue({ ...ready, quote: { id: 'q-1', expiresAt: '2026-12-01T10:00:02.000Z' } });
    client.renew.mockResolvedValue({ ...ready, id: 'p-2', amountChanged: true });
    sends();
    await show();
    await advance(3000);
    expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();
    await press(OCP_NEW_OFFER);
    // The changed amount is confirmed again.
    expect(screen.getByTestId('passkey-ocp-changed')).toHaveTextContent(OCP_AMOUNT_CHANGED);
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeInTheDocument();
    expect(mockKept.size).toBe(0);
  });

  it('offers another method when the payment cannot be prepared', async () => {
    client.create.mockResolvedValue(ready);
    client.send.mockRejectedValue({ userMessage: 'Your balance is not enough.', retryable: false });
    client.read.mockResolvedValue(ready);
    client.renew.mockResolvedValue(payment({ id: 'p-2' }));
    await show();
    expect(screen.getByRole('alert')).toHaveTextContent('Your balance is not enough.');
    await press('Try again');
    expect(client.read).toHaveBeenCalledWith('p-1', 0);
    await press(OCP_OTHER_METHOD);
    expect(screen.getByTestId('passkey-ocp-offer')).toBeInTheDocument();
  });

  it('submits the same signed transaction again while wallet-api still waits for it', async () => {
    client.create.mockResolvedValue(ready);
    const lost = Object.assign(new Error('lost'), { code: 'submit-unknown' });
    sends(() => Promise.reject(lost));
    client.read.mockResolvedValue(ready);
    client.resubmit.mockResolvedValue(undefined);
    await show();
    await press('Confirm and send');
    expect(screen.getByTestId('passkey-ocp-unsent')).toHaveTextContent('The payment may have been sent.');
    expect(screen.queryByRole('button', { name: OCP_NEW_OFFER })).not.toBeInTheDocument();
    client.read.mockImplementation(never);
    await press('Try again');
    expect(client.resubmit).toHaveBeenCalledWith(ready, 'pay', lost);
    expect(client.send).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-ocp-sending')).toBeInTheDocument();
  });

  it("ends a payment wallet-api refused for good with wallet-api's sentence", async () => {
    client.create.mockResolvedValue(ready);
    const refusal = { code: 'OpenCryptoPayExpired', userMessage: 'The offer has expired.', retryable: false };
    sends(() => Promise.reject(Object.assign(new Error('refused'), { code: 'submit-refused', refusal })));
    await show();
    await press('Confirm and send');
    expect(screen.getByTestId('passkey-ocp-error')).toHaveTextContent('The offer has expired.');
    expect(client.resubmit).not.toHaveBeenCalled();
  });

  it('believes the status of the payment after a lost answer', async () => {
    client.create.mockResolvedValue(ready);
    sends(() => Promise.reject(Object.assign(new Error('lost'), { code: 'submit-unknown' })));
    client.read.mockResolvedValueOnce(payment({ status: 'submitted', bitcoin: ONCHAIN }));
    await show();
    await press('Confirm and send');
    expect(screen.getByTestId('passkey-ocp-sending')).toBeInTheDocument();
    expect(client.resubmit).not.toHaveBeenCalled();
  });

  it('keeps the signed transaction when the status cannot be read', async () => {
    client.create.mockResolvedValue(ready);
    sends(() => Promise.reject(Object.assign(new Error('lost'), { code: 'submit-unknown' })));
    client.read.mockRejectedValue(new Error('offline'));
    await show();
    await press('Confirm and send');
    expect(screen.getByTestId('passkey-ocp-unsent')).toBeInTheDocument();
  });

  it.each(['during the submit', 'during the status read'])('changes nothing when it is left %s', async (when) => {
    client.create.mockResolvedValue(ready);
    let end: () => void = () => undefined;
    const lost = Object.assign(new Error('lost'), { code: 'submit-unknown' });
    if (when === 'during the submit') {
      sends(() => new Promise((_resolve, reject) => (end = () => reject(lost))));
    } else {
      sends(() => Promise.reject(lost));
      client.read.mockReturnValue(new Promise((resolve) => (end = () => resolve(payment({ status: 'rejected' })))));
    }
    await show();
    await press('Confirm and send');
    await act(async () => headerBack?.());
    await act(async () => end());
    expect(screen.queryByTestId('passkey-ocp-unsent')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-ocp-rejected')).not.toBeInTheDocument();
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('refreshes the wallet although the view was left while the payment was sent', async () => {
    client.create.mockResolvedValue(ready);
    let end: () => void = () => undefined;
    sends(() => new Promise<void>((resolve) => (end = resolve)));
    await show();
    await press('Confirm and send');
    await act(async () => headerBack?.());
    await act(async () => end());
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('passkey-ocp-sending')).not.toBeInTheDocument();
  });

  it('shows the payment of a link that is on its way instead of a second one', async () => {
    mockKept.set(INPUT, 'p-1');
    client.read.mockResolvedValueOnce(payment({ status: 'submitted', bitcoin: ONCHAIN }));
    await show();
    expect(client.create).not.toHaveBeenCalled();
    expect(client.read).toHaveBeenCalledWith('p-1', 0);
    expect(screen.getByTestId('passkey-ocp-sending')).toBeInTheDocument();
  });

  it('says that nothing was sent only for a link that was not confirmed before', async () => {
    const view = await show();
    await advance(SPARK_WAIT_LONG_MS);
    const fresh = screen.getByTestId('passkey-ocp-working');
    expect(fresh).toHaveTextContent(SPARK_LOOKUP_LOOKING);
    expect(fresh).toHaveTextContent(SPARK_WAIT_NOTHING_SENT);
    expect(fresh).not.toHaveTextContent(OCP_READING_HINT);
    view.unmount();

    mockKept.set(INPUT, 'p-1');
    await show();
    await advance(SPARK_WAIT_LONG_MS);
    const confirmed = screen.getByTestId('passkey-ocp-working');
    expect(client.read).toHaveBeenCalledWith('p-1', 0);
    expect(confirmed).toHaveTextContent(OCP_READING);
    expect(confirmed).toHaveTextContent(OCP_READING_HINT);
    expect(confirmed).toHaveTextContent(SPARK_WAIT_LONG);
    expect(confirmed).not.toHaveTextContent(SPARK_WAIT_NOTHING_SENT);
  });

  it('claims nothing about a submitted payment whose recovery failed and that is read again', async () => {
    // wallet-api answers the link itself with a payment on its way: this tab has confirmed none.
    client.create.mockResolvedValue(unknown('2026-12-01T09:00:00.000Z'));
    client.send.mockRejectedValue({ userMessage: 'Not possible.', retryable: false });
    await show();
    await press(OCP_RECOVER);
    await press('Try again');
    await advance(SPARK_WAIT_LONG_MS);
    const working = screen.getByTestId('passkey-ocp-working');
    expect(client.read).toHaveBeenLastCalledWith('p-1', 0);
    expect(working).toHaveTextContent(OCP_READING);
    expect(working).not.toHaveTextContent(SPARK_WAIT_NOTHING_SENT);
  });

  it('starts anew when the confirmation was refused and wallet-api has no transaction', async () => {
    client.create.mockResolvedValue(ready);
    sends(() => Promise.reject(confirmationLost()));
    client.read.mockResolvedValue(ready);
    await show();
    await press('Confirm and send');
    expect(screen.getByTestId('passkey-ocp-error')).toHaveTextContent(PASSKEY_ERROR_NOT_SENT);
    expect(client.resubmit).not.toHaveBeenCalled();
    await press('Try again');
    expect(client.read).toHaveBeenLastCalledWith('p-1', 0);
    expect(client.send).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('passkey-ocp-review')).toBeInTheDocument();
  });

  // A reusable code of a merchant: what was bought before is over, and the same text asks for the next purchase.
  it.each(['accepted', 'confirmed'] as const)(
    'offers the next purchase on the code of a payment that is %s',
    async (status) => {
      mockKept.set(INPUT, 'p-1');
      client.read.mockResolvedValueOnce(payment({ status, bitcoin: { ...ONCHAIN, txid: 'tx-1' } }));
      client.create.mockResolvedValue(payment({ id: 'p-2', requested: { currency: 'CHF', amount: '7.10' } }));
      await show();
      expect(client.read).toHaveBeenCalledWith('p-1', 0);
      expect(client.create).toHaveBeenCalledWith(INPUT);
      expect(mockKept.size).toBe(0);
      expect(screen.queryByTestId('passkey-ocp-paid')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-ocp-offer')).toBeInTheDocument();
      expect(screen.getByTestId('passkey-spark-payment-total')).toHaveTextContent('CHF 7.10');
    },
  );

  it('asks for no new offer when the view is left while the paid one is read', async () => {
    mockKept.set(INPUT, 'p-1');
    const read = holdRead();
    await show();
    await press('Back');
    await read.answer(payment({ status: 'accepted' }));
    expect(client.create).not.toHaveBeenCalled();
    expect(mockKept.get(INPUT)).toBe('p-1');
  });

  it('still shows a paid one of the code whose coins can be taken back', async () => {
    mockKept.set(INPUT, 'p-1');
    client.read.mockResolvedValueOnce(missing('2026-12-01T09:00:00.000Z'));
    await show();
    expect(client.create).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: OCP_RECOVER })).toBeInTheDocument();
  });

  it('says that a rejected payment left the wallet untouched and may be paid again', async () => {
    mockKept.set(INPUT, 'p-1');
    client.read.mockResolvedValueOnce(payment({ status: 'rejected' }));
    client.renew.mockResolvedValue(payment({ id: 'p-2' }));
    await show();
    expect(screen.getByRole('alert')).toHaveTextContent(OCP_REJECTED);
    expect(screen.getByRole('alert')).toHaveTextContent(OCP_REJECTED_HINT);
    expect(mockKept.size).toBe(0);
    await press(OCP_NEW_OFFER);
    expect(screen.getByTestId('passkey-ocp-offer')).toBeInTheDocument();
  });
});

// wallet-api's answers about the prepared payment, as the package hands them on.
const refusal = (code: string, reason: string, userMessage = `${code} ${reason}.`) => ({
  code,
  reason,
  userMessage,
  retryable: false,
});
const refusedSubmit = (code: string, reason: string) =>
  Object.assign(new Error('refused'), { code: 'submit-refused', refusal: refusal(code, reason) });
const endedBeforeSigning = () =>
  Object.assign(new Error('ended'), { code: 'prepare-expired', cause: refusal('PrepareExpired', 'superseded') });

describe('a payment that is or may be out although it was refused', () => {
  const offersNoSecondPayment = () => {
    for (const name of ['Try again', OCP_OTHER_METHOD, OCP_NEW_OFFER, 'Confirm and send']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  };

  it.each([
    ['already submitted, at the prepare', refusal('PrepareAlreadySubmitted', 'none'), false],
    ['sent before, at the prepare', refusal('PaymentUnresolved', 'alreadySent'), false],
    ['refused by the network that had taken it', refusedSubmit('BroadcastRejected', 'refusedAfterSent'), true],
  ])('offers no second payment when it was %s, also when the link is read again', async (_name, error, signed) => {
    client.create.mockResolvedValue(ready);
    client.read.mockResolvedValue(ready);
    if (signed) sends(() => Promise.reject(error));
    else client.send.mockRejectedValue(error);
    const view = await show();
    if (signed) await press('Confirm and send');
    const text = ('refusal' in error ? error.refusal : error).userMessage;
    expect(screen.getByTestId('passkey-ocp-out')).toHaveTextContent(text);
    offersNoSecondPayment();
    expect(onSent).toHaveBeenCalledTimes(signed ? 1 : 0);

    await press('Back');
    view.unmount();
    await show();
    expect(client.create).toHaveBeenCalledTimes(1);
    expect(client.read).toHaveBeenLastCalledWith('p-1', 0);
    expect(screen.getByTestId('passkey-ocp-out')).toHaveTextContent(text);
    offersNoSecondPayment();
    expect(client.send).toHaveBeenCalledTimes(1);
    expect(mockKept.get(INPUT)).toBe('p-1');
  });

  it('keeps the link on this payment when wallet-api calls it expired, and when its status cannot be read', async () => {
    client.create.mockResolvedValue(ready);
    client.send.mockRejectedValue(refusal('PrepareAlreadySubmitted', 'none'));
    client.read.mockRejectedValueOnce(new Error('offline'));
    const view = await show();
    expect(screen.getByTestId('passkey-ocp-out')).toBeInTheDocument();
    view.unmount();
    client.read.mockResolvedValue(payment({ status: 'expired' }));
    await show();
    expect(screen.getByTestId('passkey-ocp-out')).toBeInTheDocument();
    offersNoSecondPayment();
    expect(mockKept.get(INPUT)).toBe('p-1');
  });

  it('shows the state of the payment once wallet-api knows it', async () => {
    client.create.mockResolvedValue(ready);
    sends(() => Promise.reject(refusedSubmit('BroadcastRejected', 'refusedAfterSent')));
    client.read.mockResolvedValueOnce(payment({ status: 'submitted', bitcoin: ONCHAIN }));
    await show();
    await press('Confirm and send');
    expect(screen.getByTestId('passkey-ocp-sending')).toBeInTheDocument();
    offersNoSecondPayment();
  });

  it('keeps it although the view was left while it was sent', async () => {
    client.create.mockResolvedValue(ready);
    let end: () => void = () => undefined;
    sends(
      () =>
        new Promise((_resolve, reject) => {
          end = () => reject(refusedSubmit('BroadcastRejected', 'refusedAfterSent'));
        }),
    );
    await show();
    await press('Confirm and send');
    await act(async () => headerBack?.());
    await act(async () => end());
    expect(screen.queryByTestId('passkey-ocp-out')).not.toBeInTheDocument();
    expect(mockOut.has('p-1')).toBe(true);
  });
});

describe('a confirmed payment whose prepared transaction can no longer be sent', () => {
  // The first send ends as `first` says after its confirmation; the next one shows a review with another fee.
  function sendsThen(first: unknown, second: () => Promise<void> = async () => undefined): void {
    client.send
      .mockImplementationOnce(async (_payment: unknown, _step: unknown, confirm: ConfirmReview) => {
        await confirm(review);
        throw first;
      })
      .mockImplementationOnce(async (_payment: unknown, _step: unknown, confirm: ConfirmReview) => {
        await confirm({ ...review, fee: '400' });
        await second();
      });
  }

  it.each([
    ['before the signature', endedBeforeSigning(), ENDED_SUPERSEDED_NOTE],
    ['at the submit', refusedSubmit('BroadcastRejected', 'feeTooLow'), ENDED_FEE_TOO_LOW_NOTE],
  ])('is prepared again once and confirmed anew, when it ended %s', async (_name, error, note) => {
    client.create.mockResolvedValue(ready);
    client.read.mockResolvedValueOnce(ready);
    sendsThen(error);
    await show();
    expect(screen.queryByTestId('passkey-ocp-prepared-again')).not.toBeInTheDocument();
    await press('Confirm and send');
    expect(client.send).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('passkey-ocp-prepared-again')).toHaveTextContent(
      `${PREPARED_AGAIN} ${note} The network fee changed from 282 sats to 400 sats.`,
    );
    expect(screen.getByTestId('passkey-ocp-review')).toHaveTextContent('21400 sats');
    await press('Confirm and send');
    expect(screen.getByTestId('passkey-ocp-sending')).toBeInTheDocument();
    expect(client.send).toHaveBeenCalledTimes(2);
  });

  it('shows the failure when the payment prepared again ends too', async () => {
    client.create.mockResolvedValue(ready);
    client.read.mockResolvedValue(ready);
    sendsThen(endedBeforeSigning(), () => Promise.reject(endedBeforeSigning()));
    await show();
    await press('Confirm and send');
    await press('Confirm and send');
    expect(client.send).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('passkey-ocp-error')).toHaveTextContent(PASSKEY_ERROR_PREPARE_ENDED);
  });

  it('prepares nothing again when wallet-api has moved on with the payment', async () => {
    client.create.mockResolvedValue(ready);
    client.read.mockResolvedValueOnce(payment({ status: 'submitted', bitcoin: ONCHAIN }));
    sendsThen(endedBeforeSigning());
    await show();
    await press('Confirm and send');
    expect(client.send).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-ocp-sending')).toBeInTheDocument();
  });

  // Without an answer nobody knows whether wallet-api still waits for a transaction, so nothing is prepared on a guess.
  it.each([
    ['before the signature', endedBeforeSigning()],
    ['at the submit', refusedSubmit('BroadcastRejected', 'feeTooLow')],
  ])(
    'prepares nothing while its status cannot be read, when it ended %s: Try again reads first',
    async (_name, error) => {
      client.create.mockResolvedValue(ready);
      client.read.mockRejectedValueOnce(new Error('offline'));
      sendsThen(error);
      await show();
      await press('Confirm and send');
      expect(client.read).toHaveBeenCalledTimes(1);
      expect(client.send).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('passkey-ocp-error')).toBeInTheDocument();
      expect(screen.queryByTestId('passkey-ocp-review')).not.toBeInTheDocument();

      client.read.mockResolvedValue(ready);
      await press('Try again');
      expect(client.read).toHaveBeenCalledTimes(2);
      expect(client.send).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('passkey-ocp-review')).toHaveTextContent('400 sats');
    },
  );

  it('prepares nothing again after the end of the offer itself', async () => {
    client.create.mockResolvedValue(ready);
    client.read.mockResolvedValue(ready);
    const cause = refusal('OpenCryptoPayExpired', 'none', 'The offer ran out.');
    sendsThen(Object.assign(new Error('ended'), { code: 'prepare-expired', cause }));
    await show();
    await press('Confirm and send');
    expect(client.send).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-ocp-error')).toBeInTheDocument();
  });

  // Try again hands in a transaction the node may have had before: its refusal then is no proof that nothing was sent.
  it.each([
    ['is prepared again when wallet-api ended it', refusedSubmit('PrepareExpired', 'superseded'), 2],
    ['is not prepared again when the node refuses it', refusedSubmit('BroadcastRejected', 'feeTooLow'), 1],
  ])('after Try again %s', async (_name, error, prepared) => {
    client.create.mockResolvedValue(ready);
    client.read.mockResolvedValue(ready);
    sendsThen(Object.assign(new Error('lost'), { code: 'submit-unknown' }));
    client.resubmit.mockRejectedValue(error);
    await show();
    await press('Confirm and send');
    await press('Try again');
    expect(client.send).toHaveBeenCalledTimes(prepared);
    expect(screen.queryAllByTestId('passkey-ocp-prepared-again')).toHaveLength(prepared - 1);
  });

  it('prepares a payment no third time after Try again', async () => {
    client.create.mockResolvedValue(ready);
    client.read.mockResolvedValue(ready);
    sendsThen(endedBeforeSigning(), () => Promise.reject(Object.assign(new Error('lost'), { code: 'submit-unknown' })));
    client.resubmit.mockRejectedValue(refusedSubmit('PrepareExpired', 'superseded'));
    await show();
    await press('Confirm and send');
    await press('Confirm and send');
    await press('Try again');
    expect(client.send).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('passkey-ocp-error')).toHaveTextContent(PASSKEY_ERROR_PREPARE_ENDED);
  });

  it('prepares a recovery again, which spends the coins of its payment', async () => {
    client.create.mockResolvedValue(unknown('2026-12-01T09:00:00.000Z'));
    sendsThen(endedBeforeSigning());
    await show();
    await press(OCP_RECOVER);
    await press('Confirm and send');
    expect(client.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'p-1' }),
      'recover',
      expect.any(Function),
    );
    expect(screen.getByTestId('passkey-ocp-review')).toHaveTextContent(OCP_RECOVER_REVIEW);
    expect(screen.getByTestId('passkey-ocp-prepared-again')).toHaveTextContent(PREPARED_AGAIN);
  });
});

const unknown = (recoverableAt: string | null) =>
  payment({ status: 'submitted', bitcoin: { ...ONCHAIN, outcomeUnknown: true, recoverableAt } });

// The merchant accepted it, and wallet-api names from when its coins can be taken back.
const missing = (recoverableAt: string) =>
  payment({ status: 'accepted', bitcoin: { ...ONCHAIN, txid: 'tx-1', recoverableAt } });

// A submit whose answer was lost and whose repeat wallet-api refused, because its confirmation was used up.
function confirmationLost(): Error {
  return Object.assign(new Error('lost'), {
    code: 'submit-unknown',
    refusal: { code: 'TransactionConfirmationInvalid', userMessage: 'Not valid. Nothing was sent.', retryable: false },
  });
}

// A read wallet-api refuses with an answer the same read gets again (liveReadRefused of passkey-live.ts).
function refusedRead(): Error {
  return Object.assign(new Error('refused'), { statusCode: 403 });
}

describe('the reads of a payment on its way', () => {
  const submitted = payment({ status: 'submitted', bitcoin: ONCHAIN });
  const accepted = payment({ status: 'accepted', bitcoin: ONCHAIN });

  it('shows a change that comes right after a read at once, and reads one after the other', async () => {
    client.create.mockResolvedValue(submitted);
    const first = holdRead();
    const second = holdRead();
    await show();
    // While wallet-api holds the read, no second one starts beside it.
    await advance(15_000);
    expect(client.read).toHaveBeenCalledTimes(1);
    expect(client.read).toHaveBeenLastCalledWith('p-1', OCP_WAIT_SECONDS);
    // No timer runs from here on: neither the next read nor what it answers waits for one.
    await first.answer(submitted);
    expect(client.read).toHaveBeenCalledTimes(2);
    expect(client.read).toHaveBeenLastCalledWith('p-1', OCP_WAIT_SECONDS);
    await second.answer(accepted);
    expect(screen.getByTestId('passkey-ocp-paid')).toBeInTheDocument();
    // The end of the payment ends the reads.
    await advance(60_000);
    expect(client.read).toHaveBeenCalledTimes(2);
  });

  // A payment over Lightning has no event: without the repetition its end would stay unseen after one failed read.
  it('repeats a failed read on its own until it is answered, and says so meanwhile', async () => {
    client.create.mockResolvedValue(submitted);
    client.read.mockRejectedValue(new Error('offline'));
    await show();
    expect(client.read).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-ocp-sending')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-ocp-unread')).toHaveTextContent(OCP_UNREAD);
    // The first repetition comes within a second, the next one later (liveRetryDelay).
    await advance(1000);
    expect(client.read).toHaveBeenCalledTimes(2);
    expect(client.read).toHaveBeenLastCalledWith('p-1', OCP_WAIT_SECONDS);
    expect(screen.getByTestId('passkey-ocp-unread')).toBeInTheDocument();
    await advance(2000);
    expect(client.read).toHaveBeenCalledTimes(3);
    client.read.mockResolvedValue(accepted);
    await advance(4000);
    expect(screen.getByTestId('passkey-ocp-paid')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-ocp-unread')).not.toBeInTheDocument();
    // The end of the payment ends the reads.
    const reads = client.read.mock.calls.length;
    await advance(600_000);
    expect(client.read).toHaveBeenCalledTimes(reads);
    expect(client.create).toHaveBeenCalledTimes(1);
    expect(client.send).not.toHaveBeenCalled();
  });

  it('does not repeat a read wallet-api refuses for good, and reads again with the next event', async () => {
    client.create.mockResolvedValue(submitted);
    client.read.mockRejectedValue(refusedRead());
    await show();
    await advance(600_000);
    expect(client.read).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-ocp-sending')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-ocp-unread')).toHaveTextContent(OCP_UNREAD);
    client.read.mockResolvedValue(accepted);
    await act(async () => publishLiveVersion());
    expect(screen.getByTestId('passkey-ocp-paid')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-ocp-unread')).not.toBeInTheDocument();
  });

  it('stops the repetition of a failed read when the view is gone', async () => {
    client.create.mockResolvedValue(submitted);
    client.read.mockRejectedValue(new Error('offline'));
    const view = await show();
    expect(client.read).toHaveBeenCalledTimes(1);
    view.unmount();
    await advance(600_000);
    expect(client.read).toHaveBeenCalledTimes(1);
  });

  it('reads at once with Try again after a failed read, and follows the payment further', async () => {
    client.create.mockResolvedValue(submitted);
    client.read.mockRejectedValueOnce(new Error('offline'));
    await show();
    client.read.mockResolvedValueOnce(submitted);
    const held = holdRead();
    await press('Try again');
    expect(client.read).toHaveBeenNthCalledWith(2, 'p-1', 0);
    expect(client.read).toHaveBeenNthCalledWith(3, 'p-1', OCP_WAIT_SECONDS);
    expect(client.read).toHaveBeenCalledTimes(3);
    expect(screen.queryByTestId('passkey-ocp-unread')).not.toBeInTheDocument();
    await held.answer(accepted);
    expect(screen.getByTestId('passkey-ocp-paid')).toBeInTheDocument();
    expect(client.create).toHaveBeenCalledTimes(1);
    expect(client.send).not.toHaveBeenCalled();
  });

  it('keeps the payment shown when Try again fails as well, and changes nothing once the view is gone', async () => {
    client.create.mockResolvedValue(submitted);
    client.read.mockRejectedValue(new Error('offline'));
    const view = await show();
    await press('Try again');
    expect(client.read).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('passkey-ocp-sending')).toContainElement(screen.getByTestId('passkey-ocp-unread'));
    const asked = holdRead();
    await press('Try again');
    view.unmount();
    await asked.answer(submitted);
    await advance(600_000);
    expect(client.read).toHaveBeenCalledTimes(3);
  });

  // No timer moves between the answer and the event: a pause of any length would fail this.
  it('reads at once with an event that comes right after a quick unchanged answer', async () => {
    client.create.mockResolvedValue(submitted);
    client.read.mockResolvedValueOnce(submitted);
    await show();
    expect(client.read).toHaveBeenCalledTimes(1);
    client.read.mockResolvedValue(accepted);
    await act(async () => publishLiveVersion());
    expect(screen.getByTestId('passkey-ocp-paid')).toBeInTheDocument();
  });

  it('asks nothing on its own after a quick unchanged answer', async () => {
    client.create.mockResolvedValue(submitted);
    client.read.mockResolvedValue(submitted);
    await show();
    await advance(600_000);
    expect(client.read).toHaveBeenCalledTimes(1);
  });

  it('shows the confirmation with the event of wallet-api while a read is still held', async () => {
    client.create.mockResolvedValue(submitted);
    const first = holdRead();
    await show();
    client.read.mockResolvedValueOnce(accepted);
    // No timer runs: the event alone brings the news.
    await act(async () => publishLiveVersion());
    expect(client.read).toHaveBeenCalledTimes(2);
    expect(client.read).toHaveBeenLastCalledWith('p-1', 0);
    expect(screen.getByTestId('passkey-ocp-paid')).toBeInTheDocument();
    // The held read answers with what was true before, and changes nothing any more.
    await first.answer(submitted);
    expect(screen.getByTestId('passkey-ocp-paid')).toBeInTheDocument();
  });

  it('keeps the confirmation when the read of an earlier event answers after it', async () => {
    client.create.mockResolvedValue(submitted);
    const first = holdRead();
    const ofEvent = holdRead();
    await show();
    await act(async () => publishLiveVersion());
    await first.answer(accepted);
    await ofEvent.answer(submitted);
    expect(screen.getByTestId('passkey-ocp-paid')).toBeInTheDocument();
  });

  it('repeats the failed read of an event on its own until it is answered', async () => {
    client.create.mockResolvedValue(accepted);
    await show();
    client.read.mockRejectedValue(new Error('offline'));
    await act(async () => publishLiveVersion());
    expect(client.read).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-ocp-paid')).toContainElement(screen.getByTestId('passkey-ocp-unread'));
    await advance(1000);
    expect(client.read).toHaveBeenCalledTimes(2);
    expect(client.read).toHaveBeenLastCalledWith('p-1', 0);
    client.read.mockResolvedValue(payment({ status: 'recovered', bitcoin: ONCHAIN }));
    await advance(2000);
    expect(client.read).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('passkey-ocp-recovered')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-ocp-unread')).not.toBeInTheDocument();
    await advance(600_000);
    expect(client.read).toHaveBeenCalledTimes(3);
  });

  it.each(['an event', 'Try again'])('reads what a refused read of an event missed with %s', async (by) => {
    client.create.mockResolvedValue(accepted);
    await show();
    client.read.mockRejectedValue(refusedRead());
    await act(async () => publishLiveVersion());
    await advance(600_000);
    expect(client.read).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-ocp-paid')).toContainElement(screen.getByTestId('passkey-ocp-unread'));
    client.read.mockResolvedValue(payment({ status: 'recovered', bitcoin: ONCHAIN }));
    await (by === 'Try again' ? press(by) : act(async () => publishLiveVersion()));
    expect(screen.getByTestId('passkey-ocp-recovered')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-ocp-unread')).not.toBeInTheDocument();
    await advance(600_000);
    expect(client.read).toHaveBeenCalledTimes(2);
  });

  it('shows a new outcome and a new transaction although the status stays, without a wait', async () => {
    client.create.mockResolvedValue(submitted);
    const first = holdRead();
    const second = holdRead();
    await show();
    await first.answer(payment({ status: 'submitted', bitcoin: { ...ONCHAIN, txid: 'tx-9' } }));
    expect(screen.getByText('tx-9')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-ocp-unknown')).not.toBeInTheDocument();
    expect(client.read).toHaveBeenCalledTimes(2);
    await second.answer(unknown('2026-12-01T09:00:00.000Z'));
    expect(screen.getByTestId('passkey-ocp-unknown')).toHaveTextContent(OCP_UNKNOWN);
    expect(screen.getByRole('button', { name: OCP_RECOVER })).toBeInTheDocument();
    expect(client.read).toHaveBeenCalledTimes(3);
  });

  it.each(['answers', 'fails'])('stops when the view is gone and the held read %s', async (end) => {
    client.create.mockResolvedValue(submitted);
    const read = holdRead();
    const view = await show();
    view.unmount();
    await (end === 'answers' ? read.answer(submitted) : read.fail());
    await advance(60_000);
    expect(client.read).toHaveBeenCalledTimes(1);
  });

  it('drops the read of an event when the view is gone', async () => {
    client.create.mockResolvedValue(accepted);
    const view = await show();
    const ofEvent = holdRead();
    await act(async () => publishLiveVersion());
    view.unmount();
    await ofEvent.fail();
    await advance(60_000);
    expect(client.read).toHaveBeenCalledTimes(1);
  });
});

describe('a payment opened again from its transaction', () => {
  const reopen = async (recovering = false, backAtTop?: boolean) => {
    render(
      <PasskeyOpenCryptoPay
        reopened={{ id: 'p-1', recovering }}
        client={client}
        onSent={onSent}
        onBack={onBack}
        onDone={onDone}
        backAtTop={backAtTop}
      />,
    );
    await act(async () => undefined);
  };
  const backs = () => screen.queryAllByRole('button', { name: 'Back' });

  it('has its own Back where the page has none at the top', async () => {
    await reopen();
    expect(screen.getByTestId('passkey-ocp-working')).toBeInTheDocument();
    expect(backs()).toHaveLength(1);
  });

  it('repeats the Back of the page only next to Confirm and send', async () => {
    client.read.mockRejectedValueOnce(new Error('offline'));
    sends();
    await reopen(false, true);
    expect(screen.getByTestId('passkey-ocp-error')).toBeInTheDocument();
    expect(backs()).toHaveLength(0);
    const read = holdRead();
    await press('Try again');
    expect(screen.getByTestId('passkey-ocp-working')).toBeInTheDocument();
    expect(backs()).toHaveLength(0);
    await read.answer(unknown('2026-12-01T09:00:00.000Z'));
    await press(OCP_RECOVER);
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeInTheDocument();
    expect(backs()).toHaveLength(1);
    await press('Back');
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(client.send).toHaveBeenCalledTimes(1);
    expect(onSent).not.toHaveBeenCalled();
  });

  it('is read by its id and takes its coins back, without the text of its link', async () => {
    client.read.mockResolvedValueOnce(unknown('2026-12-01T09:00:00.000Z'));
    sends();
    await reopen();
    expect(client.create).not.toHaveBeenCalled();
    expect(client.read).toHaveBeenNthCalledWith(1, 'p-1', 0);
    expect(screen.getByTestId('passkey-ocp-unknown')).toBeInTheDocument();
    await press(OCP_RECOVER);
    await press('Confirm and send');
    expect(client.send).toHaveBeenCalledWith(expect.objectContaining({ id: 'p-1' }), 'recover', expect.any(Function));
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(mockKept.size).toBe(0);
  });

  it('never says that nothing was sent while it is read', async () => {
    await reopen();
    const working = screen.getByTestId('passkey-ocp-working');
    expect(working).toHaveTextContent(OCP_READING);
    expect(working).toHaveTextContent(OCP_READING_HINT);
    await advance(SPARK_WAIT_LONG_MS);
    expect(working).toHaveTextContent(SPARK_WAIT_LONG);
    expect(working).not.toHaveTextContent(SPARK_WAIT_NOTHING_SENT);
  });

  it('names no receiver before it is read, and reads it again after a failure', async () => {
    let fail: (error: unknown) => void = () => undefined;
    client.read.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)));
    await reopen();
    expect(screen.queryByText('To')).not.toBeInTheDocument();
    await act(async () => fail(new Error('offline')));
    client.read.mockResolvedValueOnce(payment({ status: 'accepted' }));
    await press('Try again');
    expect(client.read).toHaveBeenLastCalledWith('p-1', 0);
    expect(screen.getByTestId('passkey-ocp-paid')).toBeInTheDocument();
  });

  it('offers no second recovery while the coins are on their way back', async () => {
    client.read.mockResolvedValueOnce(unknown('2026-12-01T09:00:00.000Z'));
    await reopen(true);
    expect(screen.getByTestId('passkey-ocp-progress')).toHaveTextContent(OCP_RECOVERING);
    expect(screen.queryByRole('button', { name: OCP_RECOVER })).not.toBeInTheDocument();
  });

  it('takes back the coins of an accepted payment the network does not have, from the time wallet-api names', async () => {
    client.read.mockResolvedValueOnce(missing('2026-12-01T10:00:05.000Z'));
    sends();
    await reopen();
    expect(screen.getByTestId('passkey-ocp-paid')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-ocp-missing')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: OCP_RECOVER })).not.toBeInTheDocument();
    await advance(6000);
    expect(screen.getByTestId('passkey-ocp-missing')).toHaveTextContent(OCP_ACCEPTED_MISSING);
    await press(OCP_RECOVER);
    await press('Confirm and send');
    expect(client.send).toHaveBeenCalledWith(expect.objectContaining({ id: 'p-1' }), 'recover', expect.any(Function));
    // wallet-api keeps the status until the coins are back, and its event says when.
    expect(screen.getByTestId('passkey-ocp-progress')).toHaveTextContent(OCP_RECOVERING);
    expect(screen.queryByRole('button', { name: OCP_RECOVER })).not.toBeInTheDocument();
    client.read.mockRejectedValueOnce(new Error('offline'));
    await act(async () => publishLiveVersion());
    expect(screen.getByTestId('passkey-ocp-sending')).toBeInTheDocument();
    client.read.mockResolvedValueOnce(payment({ status: 'recovered', bitcoin: { ...ONCHAIN, txid: 'tx-2' } }));
    await act(async () => publishLiveVersion());
    expect(client.read).toHaveBeenLastCalledWith('p-1', 0);
    expect(client.read).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('passkey-ocp-recovered')).toHaveTextContent('tx-2');
    // It has ended: a later event asks nothing.
    await act(async () => publishLiveVersion());
    expect(client.read).toHaveBeenCalledTimes(3);
  });

  it('reads after the review what an event announced during it', async () => {
    client.read.mockResolvedValueOnce(missing('2026-12-01T09:00:00.000Z'));
    sends();
    await reopen();
    await press(OCP_RECOVER);
    await act(async () => publishLiveVersion());
    expect(client.read).toHaveBeenCalledTimes(1);
    client.read.mockResolvedValueOnce(payment({ status: 'recovered', bitcoin: { ...ONCHAIN, txid: 'tx-2' } }));
    await press('Confirm and send');
    expect(client.read).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('passkey-ocp-recovered')).toHaveTextContent('tx-2');
  });

  it.each(['rejected', 'ready'] as const)('starts no new payment from a %s one', async (status) => {
    client.read.mockResolvedValueOnce({ ...ready, status });
    await reopen();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(client.send).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: OCP_NEW_OFFER })).not.toBeInTheDocument();
  });
});

describe('a payment whose outcome is unknown', () => {
  it('warns, offers no new payment, and the recovery only from its time on', async () => {
    client.create.mockResolvedValue(unknown('2026-12-01T10:00:05.000Z'));
    await show();
    expect(screen.getByTestId('passkey-ocp-unknown')).toHaveTextContent(OCP_UNKNOWN);
    expect(screen.getByText(/^If this does not clear up/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: OCP_RECOVER })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: OCP_NEW_OFFER })).not.toBeInTheDocument();
    await advance(6000);
    expect(screen.getByText(OCP_RECOVER_HINT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: OCP_RECOVER })).toBeInTheDocument();
  });

  it('offers no recovery while wallet-api names no time for it', async () => {
    client.create.mockResolvedValue(unknown(null));
    await show();
    expect(screen.queryByRole('button', { name: OCP_RECOVER })).not.toBeInTheDocument();
    expect(screen.queryByText(/^If this does not clear up/)).not.toBeInTheDocument();
  });

  it('takes the coins back after a review of its own, once', async () => {
    client.create.mockResolvedValue(unknown('2026-12-01T09:00:00.000Z'));
    sends();
    const first = holdRead();
    const second = holdRead();
    await show();
    await press(OCP_RECOVER);
    expect(client.send).toHaveBeenCalledWith(expect.objectContaining({ id: 'p-1' }), 'recover', expect.any(Function));
    expect(screen.getByTestId('passkey-ocp-review')).toHaveTextContent(OCP_RECOVER_REVIEW);
    await press('Confirm and send');
    // The read held since before the review is still open: the view takes its answer and starts no second one.
    expect(client.read).toHaveBeenCalledTimes(1);
    await advance(OCP_WAIT_SECONDS * 1000);
    await first.answer(unknown('2026-12-01T09:00:00.000Z'));
    expect(client.read).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('passkey-ocp-progress')).toHaveTextContent(OCP_RECOVERING);
    expect(screen.queryByRole('button', { name: OCP_RECOVER })).not.toBeInTheDocument();
    await second.answer(payment({ status: 'recovered', bitcoin: { ...ONCHAIN, txid: 'tx-2' } }));
    expect(screen.getByTestId('passkey-ocp-recovered')).toHaveTextContent(OCP_RECOVERED);
    expect(screen.getByTestId('passkey-ocp-recovered')).toHaveTextContent('tx-2');
  });

  it('keeps a signed recovery whose answer was lost, and offers no other method when it cannot be prepared', async () => {
    client.create.mockResolvedValue(unknown('2026-12-01T09:00:00.000Z'));
    const lost = Object.assign(new Error('lost'), { code: 'submit-unknown' });
    sends(() => Promise.reject(lost));
    client.resubmit.mockRejectedValue({ userMessage: 'Not possible.', retryable: false });
    client.recovering.mockResolvedValue('none');
    await show();
    client.read.mockResolvedValueOnce(unknown('2026-12-01T09:00:00.000Z'));
    await press(OCP_RECOVER);
    await press('Confirm and send');
    expect(client.recovering).toHaveBeenCalledWith('p-1');
    expect(screen.getByTestId('passkey-ocp-unsent')).toHaveTextContent(OCP_RECOVER_UNKNOWN);
    expect(screen.getByTestId('passkey-ocp-unsent')).toHaveTextContent(OCP_RECOVER_AGAIN);
    await press('Try again');
    expect(client.resubmit).toHaveBeenCalledWith(expect.objectContaining({ id: 'p-1' }), 'recover', lost);
    expect(screen.getByRole('alert')).toHaveTextContent(OCP_RECOVER_FAILED);
    expect(screen.getByRole('alert')).toHaveTextContent('Not possible.');
    expect(screen.queryByRole('button', { name: OCP_OTHER_METHOD })).not.toBeInTheDocument();
  });

  // The confirmation of a recovery was refused after a lost answer: a second submit is refused the same way, so what
  // wallet-api has decides how it goes on.
  describe('whose recovery was lost and then refused', () => {
    const recover = async () => {
      client.create.mockResolvedValue(unknown('2026-12-01T09:00:00.000Z'));
      sends(() => Promise.reject(confirmationLost()));
      await show();
      client.read.mockResolvedValue(unknown('2026-12-01T09:00:00.000Z'));
      await press(OCP_RECOVER);
      await press('Confirm and send');
    };

    it('follows the recovery wallet-api has', async () => {
      client.recovering.mockResolvedValue('returning');
      await recover();
      expect(screen.getByTestId('passkey-ocp-progress')).toHaveTextContent(OCP_RECOVERING);
      expect(client.resubmit).not.toHaveBeenCalled();
    });

    it('follows the recovery wallet-api has although the payment itself cannot be read', async () => {
      client.recovering.mockResolvedValue('returning');
      client.create.mockResolvedValue(unknown('2026-12-01T09:00:00.000Z'));
      sends(() => Promise.reject(confirmationLost()));
      await show();
      client.read.mockRejectedValue(new Error('offline'));
      await press(OCP_RECOVER);
      await press('Confirm and send');
      expect(screen.getByTestId('passkey-ocp-progress')).toHaveTextContent(OCP_RECOVERING);
    });

    it('points to the history and offers no new one when the answer does not list the payment', async () => {
      client.recovering.mockResolvedValue('unlisted');
      client.resubmit.mockRejectedValue(confirmationLost());
      await recover();
      for (let round = 0; round < 2; round += 1) {
        const unsent = screen.getByTestId('passkey-ocp-unsent');
        expect(unsent).toHaveTextContent(OCP_RECOVER_UNKNOWN);
        expect(unsent).toHaveTextContent(OCP_RECOVER_HISTORY);
        expect(unsent).not.toHaveTextContent(OCP_RECOVER_AGAIN);
        expect(unsent).not.toHaveTextContent(OCP_RECOVER_NOT_SENT);
        expect(screen.queryByRole('button', { name: OCP_RECOVER })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: OCP_NEW_OFFER })).not.toBeInTheDocument();
        await press('Try again');
      }
      expect(client.send).toHaveBeenCalledTimes(1);
    });

    it('offers it anew when wallet-api says that it has none', async () => {
      client.recovering.mockResolvedValue('none');
      await recover();
      expect(screen.getByTestId('passkey-ocp-error')).toHaveTextContent(OCP_RECOVER_FAILED);
      expect(screen.getByTestId('passkey-ocp-error')).toHaveTextContent(OCP_RECOVER_NOT_SENT);
      await press('Try again');
      expect(screen.getByRole('button', { name: OCP_RECOVER })).toBeInTheDocument();
    });

    it('leaves the unclear state with Try again once wallet-api can be asked', async () => {
      client.recovering.mockRejectedValueOnce(new Error('offline')).mockResolvedValue('returning');
      client.resubmit.mockRejectedValue(confirmationLost());
      await recover();
      expect(screen.getByTestId('passkey-ocp-unsent')).toHaveTextContent(OCP_RECOVER_UNKNOWN);
      // The read failed, so nothing is known of the history either.
      expect(screen.getByTestId('passkey-ocp-unsent')).toHaveTextContent(OCP_RECOVER_AGAIN);
      await press('Try again');
      expect(screen.queryByTestId('passkey-ocp-unsent')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-ocp-progress')).toHaveTextContent(OCP_RECOVERING);
    });
  });
});
