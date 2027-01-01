const mockUsePasskeySpark = jest.fn();
const mockGetPrices = jest.fn();

jest.mock('@dfx.swiss/react', () => ({ useWalletApi: () => ({ getPrices: () => mockGetPrices() }) }));
// The package's own answer whether a send was too large to sign, unless a case sets one.
let mockSizeError: ((send: { errorCode?: string | null }) => string | undefined) | undefined;
// The same for the package's answer whether a send ended on its leaf swap.
let mockSwapError: ((send: { errorCode?: string | null }) => string | undefined) | undefined;
jest.mock('@dfx.swiss/core', () => ({
  ...jest.requireActual('@dfx.swiss/core'),
  sparkSendSizeError: (send: { errorCode?: string | null }) =>
    (mockSizeError ?? jest.requireActual('@dfx.swiss/core').sparkSendSizeError)(send),
  sparkSendSwapError: (send: { errorCode?: string | null }) =>
    (mockSwapError ?? jest.requireActual('@dfx.swiss/core').sparkSendSwapError)(send),
}));
// The scope has its own tests (passkey-spark.test.tsx). Here the session only runs or does not.
jest.mock('../components/home/wallet/passkey-spark', () => ({
  usePasskeySpark: () => mockUsePasskeySpark(),
  sparkStatusText: (spark: { status: string; wallet?: { session: { status: string } } }) => {
    if (spark.status !== 'open') return 'Lightning could not be started for this wallet.';
    return spark.wallet?.session.status === 'running' ? undefined : 'Connecting to Lightning…';
  },
  sparkNetworkFor: (send: { kind: string }) => (send.kind === 'sparkAddress' ? 'Spark' : 'Lightning'),
}));
jest.mock('../components/home/wallet/passkey-spark-receive', () => ({
  FIELD: 'field',
  LABEL: 'label',
  PILL_ON: 'on',
  PILL_OFF: 'off',
  PRIMARY: 'primary',
  QUIET: 'quiet',
}));
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  DESTINATION_UNSUPPORTED: 'This destination cannot be paid from this wallet.',
  AMOUNT_FROM_CODE: 'The amount comes from the scanned or pasted code.',
  DangerNotice: ({ title, hint }: { title: string; hint?: string }) => (
    <div role="alert">
      <strong>{title}</strong>
      {hint ? <p>{hint}</p> : null}
    </div>
  ),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (_match, key: string) => String(values?.[key])),
  }),
}));
// The lookup of scan to pay has its own tests (passkey-spark-lookup.test.tsx); here it only names what it was given.
const mockLookupView = jest.fn();
jest.mock('../components/home/wallet/passkey-spark-lookup', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-spark-lookup'),
  __esModule: true,
  default: (props: { input: string; renew?: string }) => {
    mockLookupView(props);
    return (
      <div data-testid="lookup">
        {props.input}|{props.renew ?? 'scan'}
      </div>
    );
  },
}));

// The device's own fetch of a third-party server (owner decision D2) has its own tests
// (passkey-spark-device-lnurl.test.tsx); here it only names what it was given.
const mockDeviceView = jest.fn();
jest.mock('../components/home/wallet/passkey-spark-device-lnurl', () => ({
  __esModule: true,
  default: (props: { input: string }) => {
    mockDeviceView(props);
    return <div data-testid="device-lnurl">{props.input}</div>;
  },
}));

// The binding to the scanned text has its own tests (passkey-scanned-destination.test.ts with the real package); here
// it answers the device's read of an honest answer unless a test scripts it.
const mockBind = jest.fn();
function mockHonestRead(destination: { kind: string; normalized: string; resolver?: string; address?: string }) {
  if (destination.kind === 'bolt11') return { paid: { kind: 'bolt11', invoice: destination.normalized } };
  if (destination.kind === 'lnurlPay' || destination.kind === 'lightningAddress') {
    return {
      paid: {
        kind: destination.kind,
        url: destination.normalized,
        ...(destination.address ? { address: destination.address } : {}),
        resolver: destination.resolver ?? 'service',
      },
    };
  }
  return { paid: { kind: destination.kind, address: destination.normalized } };
}
jest.mock('../components/home/wallet/passkey-scanned-destination', () => ({
  DESTINATION_NOT_SCANNED:
    'The server named another destination than the code you scanned. Nothing was paid. Please scan the code again.',
  bindScannedDestination: (input: string, destination: { kind: string; normalized: string }) =>
    mockBind(input, destination) ?? mockHonestRead(destination),
  scannedInvoiceExpiresAt: (paid?: { kind: string }) =>
    paid?.kind === 'bolt11' ? Date.parse('2026-12-01T11:30:00.000Z') : undefined,
  scannedReceiver: (paid: { invoice?: string; address?: string; url?: string }) =>
    paid.invoice ?? paid.address ?? paid.url,
}));

import type { WalletDestination } from '@dfx.swiss/core';
import { SPARK_OPEN_SIGNED, SPARK_OPEN_UNBOUND } from '../components/home/wallet/passkey-spark-open';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode, type JSX } from 'react';
import { LightningBackContext } from '../components/home/wallet/passkey-send-back';
import type { PasskeySpark } from '../components/home/wallet/passkey-spark';
import PasskeySparkSend, {
  SPARK_SEND_FAILED,
  SPARK_SEND_INCOMPLETE,
  preparedShown,
  SPARK_SEND_RENEWED,
  SPARK_SEND_UNKNOWN,
  SPARK_SEND_EARLIER,
  SPARK_SEND_EARLIER_ON_WAY,
  SPARK_SEND_EARLIER_SENT,
  SPARK_SEND_EARLIER_RESTART,
  forgetSparkSendConfirmations,
  markSparkSendConfirmed,
  sparkSendConfirmed,
  sparkSendUnconfirmed,
  SPARK_AMOUNT_OTHER,
  SPARK_FEE_BINDING,
  SPARK_NEW_OFFER,
  SPARK_SWAP_EXPLAINED,
  SPARK_SWAP_LIMIT,
  SPARK_SWAPPING,
  sparkSendEndText,
  sparkSendEntered,
  SPARK_LOOKUP_RENEW,
  SPARK_LOOKUP_RENEW_CODES,
  sparkSendOfShown,
  PASSKEY_PROMPT,
  PASSKEY_REQUIRED_HINT,
  PASSKEY_RESTART,
  SPARK_SEND_EARLIER_HINT,
  SPARK_SEND_EARLIER_ON_WAY_HINT,
} from '../components/home/wallet/passkey-spark-send';
import {
  SPARK_WAIT_LONG,
  SPARK_WAIT_LONG_MS,
  SPARK_WAIT_NOTHING_SENT,
} from '../components/home/wallet/passkey-spark-payment';
import {
  PASSKEY_ERROR_LNURL_MISMATCH,
  PASSKEY_ERROR_SEND_SIGNED,
  PASSKEY_ERROR_SEND_UNCONFIRMED,
  PASSKEY_ERROR_SIGN_CHECK,
  PASSKEY_ERROR_ANSWER_TOO_LARGE,
  PASSKEY_ERROR_INVOICE_EXPIRED,
  PASSKEY_ERROR_SIGN_REFUSED,
  PASSKEY_ERROR_SWAP_CAP,
  PASSKEY_ERROR_SWAP_CHANGED,
  PASSKEY_ERROR_SWAP_INCOMPLETE,
  PASSKEY_ERROR_SWAP_INTERRUPTED,
  PASSKEY_ERROR_SWAP_NOT_MINIMAL,
} from '../components/home/wallet/passkey-error-text';
import { FIAT_VALUE_DEBOUNCE_MS, type SendFiat } from '../components/home/wallet/passkey-fiat-value';
import { TEST_VALUE_HINT } from '../components/home/wallet/passkey-wallet-card';

type Wallet = Extract<PasskeySpark, { status: 'open' }>['wallet'];
type Sending = Wallet['sending'];

const INVOICE = `lnbcrt210u1p${'q'.repeat(120)}`;
const SPARK_ADDRESS = `sparkrt1${'p'.repeat(62)}`;
const ID = '3f2b0c9e-6d55-4c57-9a55-0d1f6f1f2a01';
const when = (iso: string) => new Date(iso).toLocaleString('en-US');

const invoice: WalletDestination = {
  kind: 'bolt11',
  family: 'spark',
  normalized: INVOICE,
  amountSats: 21000,
  expiresAt: '2026-12-01T11:00:00.000Z',
};
const openInvoice: WalletDestination = { kind: 'bolt11', family: 'spark', normalized: INVOICE };
const address: WalletDestination = { kind: 'sparkAddress', family: 'spark', normalized: SPARK_ADDRESS };

const actions = {
  send: jest.fn(),
  sendDestination: jest.fn(),
  confirmSend: jest.fn(),
  declineSend: jest.fn(),
  cancelSend: jest.fn(),
  renewSend: jest.fn(),
  retrySend: jest.fn(),
  followSend: jest.fn(),
  resetSend: jest.fn(),
  resumeSend: jest.fn(),
  declineOpenSend: jest.fn(),
};
const onBack = jest.fn();
const onDone = jest.fn();
// The networks wallet-api offers (`networks`); every case but the switch cases offers both.
let networks: { Spark: boolean; Lightning: boolean } = { Spark: true, Lightning: true };
beforeEach(() => {
  networks = { Spark: true, Lightning: true };
});

type Listed = Wallet['sends']['open'][number];

// A send as wallet-api lists it (GET /v1/wallet/spark/sends).
function listed(patch: Partial<Listed> = {}): Listed {
  return {
    id: 'send-1',
    destination: INVOICE,
    kind: 'bolt11',
    invoiceExpiresAt: '2026-12-01T11:00:00.000Z',
    amountSats: 21000,
    amountFiat: null,
    rate: null,
    clientRequestId: ID,
    status: 'prepared',
    package: null,
    amountSat: 21000,
    feeSat: 12,
    target: null,
    paymentId: null,
    errorCode: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    preparedAt: '2026-12-01T10:00:02.000Z',
    signedAt: null,
    publishedAt: null,
    expiresAt: '2026-12-01T10:05:00.000Z',
    updatedAt: '2026-12-01T10:00:02.000Z',
    ...patch,
  } as Listed;
}

function sendsView(open: Listed[] = [], patch: Partial<Wallet['sends']> = {}): Wallet['sends'] {
  return { open, recent: [], loadedAt: 1, loading: false, ...patch };
}

function spark(
  sending: Sending = { stage: 'idle' },
  status = 'running',
  sends: Wallet['sends'] = sendsView(),
): PasskeySpark {
  return {
    status: 'open',
    wallet: { session: { status, attempt: 0 }, sending, sends, ...actions } as unknown as Wallet,
    confirmation: 'passkey',
  };
}

function prepared(patch: Record<string, unknown> = {}) {
  return {
    id: 'send-1',
    clientRequestId: ID,
    destination: { kind: 'bolt11', invoice: INVOICE, amountSats: 21000 },
    amountSat: 21000,
    feeSat: 12,
    totalSat: 21012,
    swapSats: null,
    amountFiat: null,
    rate: null,
    invoiceExpiresAt: '2026-12-01T11:00:00.000Z',
    expiresAt: '2026-12-01T10:05:00.000Z',
    renewals: 0,
    ...patch,
  };
}

function confirming(patch: Record<string, unknown> = {}): Sending {
  return {
    stage: 'confirming',
    request: { destination: INVOICE },
    clientRequestId: ID,
    sendId: 'send-1',
    prepared: prepared(patch),
  } as Sending;
}

function done(outcome: string, patch: Record<string, unknown> = {}): Sending {
  const final = ['published', 'failed', 'refused', 'expired'].includes(outcome);
  return {
    stage: 'done',
    request: { destination: INVOICE },
    clientRequestId: ID,
    sendId: 'send-1',
    result: {
      outcome,
      final,
      mayPayAgain: final && outcome !== 'published',
      send: { id: 'send-1', amountSat: 21000, feeSat: 12, ...patch },
    },
  } as unknown as Sending;
}

// A send that was only followed (after a reload): the hook names its id and result, not its request.
function followed(outcome: string): Sending {
  const { result } = done(outcome) as unknown as { result: unknown };
  return { stage: 'done', sendId: 'send-1', result } as unknown as Sending;
}

// The Spark wallet holds the destination it checked last; the page shows that same answer.
function holding(state: PasskeySpark | undefined, destination?: WalletDestination): PasskeySpark | undefined {
  if (!state || state.status !== 'open' || !destination) return state;
  const wallet = state.wallet as unknown as { destination?: unknown };
  wallet.destination ??= { status: 'ready', input: 'scanned text', destination };
  return state;
}

// The send page around the view: its header takes the Back the view hands it (passkey-send-back.ts).
let headerBack: (() => void) | undefined;
const registerBack = (back: (() => void) | undefined): void => {
  headerBack = back;
};
const inPage = (view: JSX.Element): JSX.Element => (
  <LightningBackContext.Provider value={registerBack}>{view}</LightningBackContext.Provider>
);
const pressHeaderBack = (): void => act(() => headerBack?.());

async function show(state: PasskeySpark | undefined, destination?: WalletDestination, fiat?: SendFiat) {
  mockUsePasskeySpark.mockReturnValue(holding(state, destination));
  const view = render(
    inPage(
      <PasskeySparkSend
        destination={destination}
        currency="CHF"
        fiat={fiat}
        networks={networks}
        onBack={onBack}
        onDone={onDone}
      />,
    ),
  );
  await act(async () => undefined);
  return view;
}

function rerender(view: ReturnType<typeof render>, state: PasskeySpark, destination?: WalletDestination): void {
  mockUsePasskeySpark.mockReturnValue(holding(state, destination));
  view.rerender(
    inPage(
      <PasskeySparkSend destination={destination} currency="CHF" networks={networks} onBack={onBack} onDone={onDone} />,
    ),
  );
}

function row(label: string): HTMLElement {
  return screen.getByText(label, { selector: 'dt' }).parentElement as HTMLElement;
}

beforeEach(() => {
  forgetSparkSendConfirmations();
  mockGetPrices.mockResolvedValue({ bitcoin: { chf: 72514.31, eur: 77810.2, usd: 90233.5 } });
  actions.send.mockResolvedValue(undefined);
  actions.sendDestination.mockResolvedValue(undefined);
  actions.followSend.mockResolvedValue(undefined);
  actions.retrySend.mockResolvedValue(undefined);
  actions.resumeSend.mockResolvedValue(undefined);
  actions.declineOpenSend.mockResolvedValue(undefined);
});

// Owner decision of 2026-12-11: nothing about a payment is kept in the browser.
afterEach(() => {
  expect(Object.keys(window.sessionStorage)).toEqual([]);
  expect(Object.keys(window.localStorage)).toEqual([]);
});

describe('sparkSendEntered', () => {
  const entry = { fixed: false, unit: 'sats' as const, amount: '', currency: 'CHF' as const };

  it('enters nothing for a destination answer that names its amount: the package takes the amount of the answer', () => {
    expect(sparkSendEntered({ ...entry, fixed: true })).toEqual({});
    expect(sparkSendEntered({ ...entry, fixed: true, amount: '5' })).toEqual({});
    expect(sparkSendEntered({ ...entry, fixed: true, unit: 'fiat', amount: '7' })).toEqual({});
  });

  it('enters whole sats as typed, names no destination and no upper bound of its own', () => {
    expect(sparkSendEntered(entry)).toBeUndefined();
    expect(sparkSendEntered({ ...entry, amount: '10.5' })).toBeUndefined();
    expect(sparkSendEntered({ ...entry, amount: ' 1000 ' })).toEqual({ amountSats: 1000 });
  });

  it('enters a fiat amount as typed, in the display currency, and converts nothing', () => {
    expect(sparkSendEntered({ ...entry, unit: 'fiat' })).toBeUndefined();
    expect(sparkSendEntered({ ...entry, unit: 'fiat', amount: ' 10.50 ' })).toEqual({
      amountFiat: { amount: '10.50', currency: 'chf' },
    });
    expect(sparkSendEntered({ ...entry, unit: 'fiat', amount: '7', currency: 'USD' })).toEqual({
      amountFiat: { amount: '7', currency: 'usd' },
    });
  });
});

describe('preparedShown', () => {
  it('is true only when amount, fee and total are numbers of sats', () => {
    expect(preparedShown({ amountSat: 21000, feeSat: 12, totalSat: 21012 })).toBe(true);
    expect(preparedShown({ amountSat: 21000, feeSat: 0, totalSat: 21000 })).toBe(true);
    expect(preparedShown({ amountSat: 21000, feeSat: 12 })).toBe(false);
    expect(preparedShown({ amountSat: 21000, totalSat: 21012 })).toBe(false);
    expect(preparedShown({ feeSat: 12, totalSat: 21012 })).toBe(false);
    expect(preparedShown({ amountSat: '21000', feeSat: 12, totalSat: 21012 })).toBe(false);
    expect(preparedShown({ amountSat: 21000, feeSat: null, totalSat: 21012 })).toBe(false);
    expect(preparedShown({ amountSat: 21000, feeSat: 12, totalSat: Number.POSITIVE_INFINITY })).toBe(false);
    expect(preparedShown({})).toBe(false);
  });
});

describe('PasskeySparkSend without a running Lightning session', () => {
  it('shows the destination as unsupported while Spark is off, and tries nothing', async () => {
    await show(undefined, invoice);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('This destination cannot be paid from this wallet.');
    expect(within(alert).queryByText(/Lightning/)).not.toBeInTheDocument();
    expect(actions.send).not.toHaveBeenCalled();
    expect(actions.resetSend).not.toHaveBeenCalled();
    expect(mockGetPrices).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'could not be built',
      { status: 'unavailable' } as PasskeySpark,
      'Lightning could not be started for this wallet.',
    ],
    ['does not run yet', spark({ stage: 'idle' }, 'starting'), 'Connecting to Lightning…'],
  ])('says why when the session %s, and tries nothing', async (_name, state, reason) => {
    await show(state, invoice);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('This destination cannot be paid from this wallet.');
    expect(alert).toHaveTextContent(reason);
    expect(actions.send).not.toHaveBeenCalled();
  });
});

describe('PasskeySparkSend: what is asked before the payment', () => {
  it('shows an invoice with its amount and expiry at once and prepares it by itself, without a Continue', async () => {
    await show(spark(), invoice);

    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    // The steady screen of the payment from the first moment on.
    expect(screen.getByTestId('passkey-spark-send-payment')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
    // The receiver as the device read it from the scanned text, in full.
    expect(row('To')).toHaveTextContent(INVOICE);
    expect(mockBind).toHaveBeenCalledWith('scanned text', invoice);
    expect(row('Amount')).toHaveTextContent('21000 sats');
    expect(row('Expires')).toHaveTextContent(when('2026-12-01T11:00:00.000Z'));
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    expect(mockGetPrices).not.toHaveBeenCalled();
    // Nothing to enter: no amount and no upper bound. The fee and the total come with the prepared payment.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByText(/Most you pay/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();

    // The package pays wallet-api's answer; this page builds no request and names no amount.
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);
    expect(actions.sendDestination).toHaveBeenCalledWith({});
    expect(actions.send).not.toHaveBeenCalled();
    expect(screen.queryByTestId('passkey-spark-send-amount-from-code')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-send-amount-other')).not.toBeInTheDocument();
  });

  it.each([
    ['an invoice without an amount', { kind: 'bolt11', normalized: INVOICE }],
    ['a Spark address', { kind: 'sparkAddress', normalized: SPARK_ADDRESS }],
  ])(
    'shows the amount of the code around %s as coming from the code, asks for none and lets the package pay it',
    async (_name, target) => {
      const fromCode = { ...target, family: 'spark', amountSats: 4200, amountSource: 'uri' } as WalletDestination;
      await show(spark(), fromCode);

      expect(row('To')).toHaveTextContent(target.normalized);
      expect(row('Amount')).toHaveTextContent('4200 sats');
      expect(screen.getByTestId('passkey-spark-send-amount-from-code')).toHaveTextContent(
        'The amount comes from the scanned or pasted code.',
      );
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(mockGetPrices).not.toHaveBeenCalled();

      // The amount is the answer's: `sendDestination` sends it with the payment, nothing is entered here.
      expect(actions.sendDestination).toHaveBeenCalledWith({});
      expect(actions.send).not.toHaveBeenCalled();
    },
  );

  it('notes an amount of the code that contradicts the invoice, and pays the invoice', async () => {
    const contradicted = { ...invoice, amountSource: 'invoice', uriAmountSats: 99000 } as WalletDestination;
    await show(spark(), contradicted);

    expect(row('Amount')).toHaveTextContent('21000 sats');
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent(SPARK_AMOUNT_OTHER.replace('{{amount}}', '99000'));
    expect(note).toHaveTextContent('The code names another amount (99000 sats). The amount of the invoice is paid.');
    expect(screen.queryByTestId('passkey-spark-send-amount-from-code')).not.toBeInTheDocument();

    expect(actions.sendDestination).toHaveBeenCalledWith({});
  });

  it.each([
    ['holds another answer', { status: 'ready', input: 'other', destination: { ...invoice } }],
    ['is checking another text', { status: 'checking', input: 'other' }],
    ['holds none', { status: 'idle' }],
  ])('offers no payment while the Spark wallet %s than the one shown', async (_name, held) => {
    const state = spark();
    (state as unknown as { wallet: { destination: unknown } }).wallet.destination = held;
    await show(state, invoice);

    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(actions.sendDestination).not.toHaveBeenCalled();
  });

  it('asks for the amount of an invoice without one, in sats', async () => {
    await show(spark(), openInvoice);

    expect(screen.queryByText('Expires', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Amount', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '1.5' } });
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '1000' } });
    // The amount is the only field.
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(actions.sendDestination).toHaveBeenCalledWith({ amountSats: 1000 });
    expect(actions.send).not.toHaveBeenCalled();
  });

  it('requires the amount for a Spark address and names it as such', async () => {
    await show(spark(), address);

    expect(row('Payment')).toHaveTextContent('Spark address');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(actions.sendDestination).toHaveBeenCalledWith({ amountSats: 500 });
  });

  it('shows a kind this app has no name for without one', async () => {
    await show(spark(), { kind: 'bolt12', family: 'spark', normalized: 'lno1offer' });

    expect(screen.queryByText('Payment', { selector: 'dt' })).not.toBeInTheDocument();
    expect(row('To')).toHaveTextContent('lno1offer');
  });

  // Finding #1 of the security review: wallet-api's answer names another destination or amount than the scanned
  // text. The device's read refuses it: nothing is offered or sent.
  it('offers nothing when the answer does not name what the device read in the scanned text', async () => {
    mockBind.mockImplementation(() => {
      throw Object.assign(new Error('mismatch'), { code: 'spark-destination-mismatch' });
    });
    await show(spark(), invoice);
    expect(screen.getByTestId('passkey-spark-send-not-scanned')).toHaveTextContent(
      'The server named another destination than the code you scanned. Nothing was paid. Please scan the code again.',
    );
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(actions.sendDestination).not.toHaveBeenCalled();
    expect(actions.send).not.toHaveBeenCalled();
  });

  it('shows no receiver and binds nothing while the Spark wallet holds another answer', async () => {
    const state = spark();
    (state as unknown as { wallet: { destination: unknown } }).wallet.destination = { status: 'idle' };
    await show(state, invoice);
    expect(row('To').querySelector('dd')).toHaveTextContent('');
    expect(mockBind).not.toHaveBeenCalled();
  });

  it('offers an amount in the display currency while wallet-api names its price, and sends it for wallet-api to convert', async () => {
    await show(spark(), openInvoice);

    expect(mockGetPrices).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'sats' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'CHF' }));

    // The other unit starts empty: the app converts nothing.
    const field = screen.getByLabelText('Amount (CHF)');
    expect(field).toHaveValue('');
    expect(screen.getByText('The amount in sats and the fee are shown before you confirm.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.change(field, { target: { value: '10.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(actions.sendDestination).toHaveBeenCalledWith({ amountFiat: { amount: '10.50', currency: 'chf' } });

    fireEvent.click(screen.getByRole('button', { name: 'sats' }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('');
  });

  it.each([
    ['names no price of the display currency', () => Promise.resolve({ bitcoin: { eur: 1 } })],
    ['names no Bitcoin price', () => Promise.resolve({})],
    ['answers nothing', () => Promise.resolve(null)],
    ['has no prices (503 PricesNotSynced)', () => Promise.reject(Object.assign(new Error('x'), { statusCode: 503 }))],
  ])('offers sats only while wallet-api %s', async (_name, answer) => {
    mockGetPrices.mockImplementation(answer);
    await show(spark(), openInvoice);

    expect(screen.getByLabelText('Amount (sats)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'CHF' })).not.toBeInTheDocument();
  });

  it('ignores a price that arrives after the page is gone', async () => {
    let answer: (prices: unknown) => void = () => undefined;
    mockGetPrices.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const view = await show(spark(), openInvoice);
    view.unmount();

    await act(async () => answer({ bitcoin: { chf: 1 } }));
    expect(screen.queryByRole('button', { name: 'CHF' })).not.toBeInTheDocument();
  });

  it('goes back to the camera and leaves no send behind', async () => {
    await show(spark(), invoice);
    actions.resetSend.mockClear();

    pressHeaderBack();

    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(actions.send).not.toHaveBeenCalled();
  });
});

// A destination whose amount is fixed is prepared by itself, exactly once per scan (each check gives a new answer
// object), and a payment left before the yes is cancelled.
describe('PasskeySparkSend: preparing a fixed amount by itself', () => {
  const preparing = (request: Record<string, unknown> = { destination: INVOICE }): Sending =>
    ({ stage: 'preparing', request }) as unknown as Sending;
  const failed = { stage: 'failed', request: { destination: INVOICE }, code: 'unknown' } as unknown as Sending;

  it('starts one payment in StrictMode and over renders, and cancels nothing meanwhile', async () => {
    const state = holding(spark(), invoice);
    mockUsePasskeySpark.mockReturnValue(state);
    const page = () => (
      <StrictMode>
        <PasskeySparkSend destination={invoice} currency="CHF" networks={networks} onBack={onBack} onDone={onDone} />
      </StrictMode>
    );
    const view = render(page());
    await act(async () => undefined);
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);

    mockUsePasskeySpark.mockReturnValue(holding(spark(preparing()), invoice));
    view.rerender(page());
    await act(async () => undefined);
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);
    expect(actions.cancelSend).not.toHaveBeenCalled();
    expect(actions.confirmSend).not.toHaveBeenCalled();
  });

  it('starts nothing again when the view opens a second time for the same scan, and starts a new scan of the code', async () => {
    const first = await show(spark(), invoice);
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);
    first.unmount();

    // The same scan without a payment: it is started only by the user.
    const second = await show(spark(), invoice);
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(actions.sendDestination).toHaveBeenCalledTimes(2);
    second.unmount();

    await show(spark(), { ...invoice });
    expect(actions.sendDestination).toHaveBeenCalledTimes(3);
  });

  it('keeps the payment while the session pauses, and starts none again after it', async () => {
    const view = await show(spark(), invoice);
    rerender(view, spark(preparing()), invoice);
    rerender(view, spark(preparing(), 'paused'), invoice);
    await act(async () => undefined);
    expect(screen.getByTestId('passkey-spark-send-off')).toBeInTheDocument();
    expect(actions.cancelSend).not.toHaveBeenCalled();

    // The preparation failed meanwhile: the failure is shown, neither cleared nor started again.
    actions.resetSend.mockClear();
    rerender(view, spark(failed), invoice);
    await act(async () => undefined);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(actions.resetSend).not.toHaveBeenCalled();
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);
  });

  it('starts a failed preparation again only on Try again', async () => {
    const view = await show(spark(), invoice);
    rerender(view, spark(failed), invoice);
    await act(async () => undefined);
    rerender(view, spark(failed), invoice);
    await act(async () => undefined);
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);
    expect(actions.retrySend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(actions.retrySend).toHaveBeenCalledTimes(1);
  });

  it('prepares nothing while an amount is typed, only on Continue, and shows it as entered while it is prepared', async () => {
    const view = await show(spark(), openInvoice);
    for (const value of ['1', '10', '100']) {
      fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value } });
    }
    await act(async () => undefined);
    expect(actions.sendDestination).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);

    rerender(view, spark(preparing({ destination: INVOICE, amountSats: 100 })), openInvoice);
    expect(row('Amount')).toHaveTextContent('100 sats');
    rerender(
      view,
      spark(preparing({ destination: INVOICE, amountFiat: { amount: '10.50', currency: 'chf' } })),
      openInvoice,
    );
    expect(row('Amount you entered')).toHaveTextContent('10.50 CHF');
    // Its sats are wallet-api's to name: not known yet, a grey bar without a figure.
    expect(within(row('Amount')).getByTestId('passkey-spark-unknown')).toBeInTheDocument();
    // A stage that names no request shows no amount.
    rerender(view, spark({ stage: 'checking' } as Sending), openInvoice);
    expect(within(row('Amount')).getByTestId('passkey-spark-unknown')).toBeInTheDocument();
    expect(screen.queryByText('Amount you entered', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('keeps the notes on the amount and the expiry on the confirm step', async () => {
    const contradicted = { ...invoice, amountSource: 'invoice', uriAmountSats: 99000 } as WalletDestination;
    const view = await show(spark(), contradicted);
    rerender(view, spark(preparing()), contradicted);
    expect(screen.getByTestId('passkey-spark-send-amount-other')).toBeInTheDocument();
    rerender(view, spark(confirming({ invoiceExpiresAt: null })), contradicted);
    const confirm = within(screen.getByTestId('passkey-spark-send-confirm'));
    expect(confirm.getByTestId('passkey-spark-send-amount-other')).toHaveTextContent('99000 sats');
    // No expiry is stored with the send: the one the device read in the invoice stands, not the one of the answer.
    expect(row('Expires')).toHaveTextContent(when('2026-12-01T11:30:00.000Z'));
    view.unmount();

    const fromCode = { ...invoice, amountSource: 'uri' } as WalletDestination;
    rerender(await show(spark(), fromCode), spark(confirming()), fromCode);
    expect(screen.getByTestId('passkey-spark-send-amount-from-code')).toBeInTheDocument();
  });

  it('cancels the payment when it is left by the header Back while it is prepared', async () => {
    const view = await show(spark(), invoice);
    rerender(view, spark(preparing()), invoice);
    pressHeaderBack();
    expect(actions.cancelSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('cancels the payment it started also when it is left before the first update of the wallet reaches it', async () => {
    await show(spark(), invoice);
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);
    pressHeaderBack();
    expect(actions.cancelSend).toHaveBeenCalledTimes(1);
  });

  // Taken up from the unfinished payments, left while it was prepared, and its invoice scanned again: whoever started
  // it, the view of a scan ends it. The cancel comes first: it also closes a payment that has no offer yet.
  it('ends a payment of the same code it did not start as well', async () => {
    const order: string[] = [];
    actions.cancelSend.mockImplementation(() => order.push('cancelSend'));
    actions.declineSend.mockImplementation(() => order.push('declineSend'));
    await show(spark(preparing()), invoice);
    pressHeaderBack();
    actions.cancelSend.mockReset();
    actions.declineSend.mockReset();
    expect(order).toEqual(['cancelSend', 'declineSend']);
  });

  it('cancels its own payment also once the Spark wallet holds another answer', async () => {
    const view = await show(spark(), invoice);
    const state = spark(preparing({ destination: INVOICE, scanned: 'scanned text' }));
    (state as unknown as { wallet: { destination: unknown } }).wallet.destination = { status: 'idle' };
    rerender(view, state, invoice);
    view.unmount();
    await act(async () => undefined);
    expect(actions.cancelSend).toHaveBeenCalledTimes(1);
  });

  // Whether there is something to end is the package's to decide, by its own state: passkey-spark-send-back.test.tsx
  // proves with the real store that nothing ends after the yes.
  it.each([
    ['has not reached the view yet', () => ({ stage: 'idle' }) as Sending],
    ['is prepared', () => preparing()],
    ['waits for its confirmation', () => confirming()],
  ])('ends the payment when the view goes away otherwise while it %s', async (_name, sending) => {
    const view = await show(spark(), invoice);
    rerender(view, spark(sending()), invoice);
    view.unmount();
    await act(async () => undefined);
    expect(actions.cancelSend).toHaveBeenCalledTimes(1);
    expect(actions.declineSend).toHaveBeenCalledTimes(1);
  });

  it('does not cancel a payment taken up from the unfinished ones, and nothing without Lightning', async () => {
    const takenUp = await show(spark(preparing()));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    pressHeaderBack();
    takenUp.unmount();
    (await show(undefined, invoice)).unmount();
    await act(async () => undefined);
    expect(actions.cancelSend).not.toHaveBeenCalled();
  });

  const without = (state: PasskeySpark): PasskeySpark => {
    (state as unknown as { wallet: { cancelSend?: unknown } }).wallet.cancelSend = undefined;
    return state;
  };

  it('starts a fixed amount only on Continue with a package that cannot cancel', async () => {
    await show(without(spark()), invoice);
    expect(actions.sendDestination).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);
  });

  it('leaves by Back and declines the confirm step with a package that cannot cancel', async () => {
    const view = await show(without(spark(preparing())), invoice);
    pressHeaderBack();
    expect(onBack).toHaveBeenCalledTimes(1);
    actions.declineSend.mockClear();
    rerender(view, without(spark(confirming())), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(actions.declineSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(2);
  });
});

describe('PasskeySparkSend: the stages of the payment', () => {
  it.each(['checking', 'preparing'])('says that the payment is being prepared while %s', async (stage) => {
    rerender(await show(spark(), invoice), spark({ stage, request: { destination: INVOICE } } as Sending), invoice);

    expect(screen.getByTestId('passkey-spark-send-preparing')).toHaveTextContent('Preparing the payment…');
    // Receiver, amount and expiry at once, the fee and the total once they are known; the only way back is the page header's.
    expect(row('To')).toHaveTextContent(INVOICE);
    expect(row('Amount')).toHaveTextContent('21000 sats');
    expect(row('Expires')).toHaveTextContent(when('2026-12-01T11:00:00.000Z'));
    expect(row('Network fee')).toHaveTextContent('Not known yet');
    expect(row('Total')).toHaveTextContent('Not known yet');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);
  });

  it('asks to confirm with the passkey while the package verifies, with nothing to press', async () => {
    await show(
      spark({ stage: 'verifying', request: { destination: INVOICE }, clientRequestId: ID } as Sending),
      invoice,
    );

    expect(screen.getByTestId('passkey-spark-send-verifying')).toHaveTextContent('Confirm with your passkey…');
    expect(screen.queryByTestId('passkey-spark-send-sending')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each(['signing', 'following'])('says Sending… while %s, with nothing to press', async (stage) => {
    await show(spark({ stage, request: { destination: INVOICE }, clientRequestId: ID } as Sending), invoice);

    expect(screen.getByTestId('passkey-spark-send-sending')).toHaveTextContent('Sending…');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows amount, fee and total of the prepared send with the expiries, and signs only on Confirm and send', async () => {
    await show(spark(confirming()), invoice);

    expect(row('Amount')).toHaveTextContent('21000 sats');
    expect(row('Network fee')).toHaveTextContent('12 sats');
    expect(row('Total')).toHaveTextContent('21012 sats');
    expect(row('Expires')).toHaveTextContent(when('2026-12-01T11:00:00.000Z'));
    expect(row('Offer valid until')).toHaveTextContent(when('2026-12-01T10:05:00.000Z'));
    expect(screen.queryByText('Amount you entered', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Price of 1 BTC', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText(SPARK_SEND_RENEWED)).not.toBeInTheDocument();
    expect(actions.confirmSend).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(actions.confirmSend).toHaveBeenCalledTimes(1);
    expect(actions.declineSend).not.toHaveBeenCalled();
  });

  it("shows the fiat amount the user entered and wallet-api's price of it, and computes neither", async () => {
    await show(
      spark(
        confirming({
          amountSat: 14481,
          totalSat: 14493,
          amountFiat: { amount: '10.50', currency: 'chf' },
          rate: { currency: 'chf', price: 72514.31, time: '2026-12-01T10:00:00.000Z' },
          invoiceExpiresAt: null,
        }),
      ),
      openInvoice,
    );

    expect(row('Amount')).toHaveTextContent('14481 sats');
    expect(row('Total')).toHaveTextContent('14493 sats');
    expect(row('Amount you entered')).toHaveTextContent('10.50 CHF');
    expect(row('Price of 1 BTC')).toHaveTextContent(`72514.31 CHF (${when('2026-12-01T10:00:00.000Z')})`);
    expect(screen.queryByText('Expires', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('says that amount or fee changed when the package asks again after a renewal', async () => {
    await show(spark(confirming({ renewals: 1, feeSat: 15, totalSat: 21015 })), invoice);

    expect(screen.getByRole('status')).toHaveTextContent(SPARK_SEND_RENEWED);
    expect(row('Network fee')).toHaveTextContent('15 sats');
  });

  it.each([
    ['the amount', { amountSat: undefined }],
    ['the fee', { feeSat: undefined }],
    ['the total', { totalSat: undefined }],
    ['the fee (null)', { feeSat: null }],
    ['a total that is no number', { totalSat: '21012' }],
    ['a fee that is no finite number', { feeSat: Number.NaN }],
  ])('cannot be confirmed while the prepared send lacks %s', async (_name, patch) => {
    await show(spark(confirming(patch)), invoice);

    // The user confirms exactly the sats on the screen; without all three there is nothing to confirm.
    const confirm = screen.getByRole('button', { name: 'Confirm and send' });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(actions.confirmSend).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_SEND_INCOMPLETE);
    // No partial figures are shown as if they were the payment.
    expect(screen.queryByText('Amount', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Network fee', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Total', { selector: 'dt' })).not.toBeInTheDocument();
    // A current offer can still be asked for, and the payment declined.
    fireEvent.click(screen.getByRole('button', { name: 'Refresh the offer' }));
    expect(actions.renewSend).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(actions.declineSend).toHaveBeenCalledTimes(1);
  });

  it('can be confirmed once amount, fee and total are on the screen, also with a fee of zero', async () => {
    await show(spark(confirming({ feeSat: 0, totalSat: 21000 })), invoice);

    expect(row('Amount')).toHaveTextContent('21000 sats');
    expect(row('Network fee')).toHaveTextContent('0 sats');
    expect(row('Total')).toHaveTextContent('21000 sats');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Confirm and send' });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(actions.confirmSend).toHaveBeenCalledTimes(1);
  });

  it("asks for a current offer through the hook's renewSend", async () => {
    await show(spark(confirming()), invoice);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh the offer' }));

    expect(actions.renewSend).toHaveBeenCalledTimes(1);
    expect(actions.confirmSend).not.toHaveBeenCalled();
  });

  it('cancels on Back at the confirm step and returns to the camera', async () => {
    const view = await show(spark(), invoice);
    rerender(view, spark(confirming()), invoice);

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(actions.cancelSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('declines on Back at the confirm step of a payment taken up from the unfinished ones', async () => {
    await show(spark(confirming()));

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(actions.declineSend).toHaveBeenCalledTimes(1);
    expect(actions.cancelSend).not.toHaveBeenCalled();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  // Owner decision Q5: the fee on the confirm step is the one the package signs, and no other.
  it('says that the fee shown is binding while amount, fee and total are on the screen, and not otherwise', async () => {
    const view = await show(spark(confirming()), invoice);
    expect(screen.getByTestId('passkey-spark-send-fee-binding')).toHaveTextContent(SPARK_FEE_BINDING);

    rerender(view, spark(confirming({ feeSat: undefined })), invoice);
    expect(screen.queryByTestId('passkey-spark-send-fee-binding')).not.toBeInTheDocument();
  });

  // The package's contract: a payment that needs a leaf swap shows its value before the yes, since with the yes the
  // user trusts the service provider with it; one confirmation covers at most 1,000,000 sats (owner decision).
  it('shows the value of the leaf swap a payment needs, what it means and the limit, and signs only on Confirm and send', async () => {
    await show(spark(confirming({ swapSats: 16384 })), invoice);

    expect(row('Exchanged first')).toHaveTextContent('16384 sats');
    const swap = screen.getByTestId('passkey-spark-send-swap');
    expect(swap).toHaveTextContent(SPARK_SWAP_EXPLAINED.replace('{{sats}}', '16384'));
    expect(screen.getByTestId('passkey-spark-send-swap-limit')).toHaveTextContent(SPARK_SWAP_LIMIT);
    expect(SPARK_SWAP_LIMIT).toContain('1,000,000 sats');
    // The amount, fee and total of the payment stay what is confirmed; the swap is no part of the total.
    expect(row('Total')).toHaveTextContent('21012 sats');
    // Without the switch walletFiatValues nothing is valued.
    expect(screen.queryByTestId('passkey-spark-send-swap-fiat')).not.toBeInTheDocument();
    expect(actions.confirmSend).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(actions.confirmSend).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['null', { swapSats: null }],
    ['absent', { swapSats: undefined }],
  ])('shows no leaf swap for a payment whose swap value is %s', async (_name, patch) => {
    await show(spark(confirming(patch)), invoice);

    expect(screen.queryByTestId('passkey-spark-send-swap')).not.toBeInTheDocument();
    expect(screen.queryByText('Exchanged first', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('shows the value of the swap in the display currency as wallet-api computes it, with its test mark', async () => {
    const load = jest.fn().mockResolvedValue({ value: '11.88', testValue: false });
    const fiat: SendFiat = { currency: 'CHF', load, blockchain: 'BitcoinRegtest' as SendFiat['blockchain'] };
    const view = await show(spark(confirming({ swapSats: 16384 })), invoice, fiat);

    const value = await screen.findByTestId('passkey-spark-send-swap-fiat', undefined, { timeout: 2000 });
    expect(value).toHaveTextContent('11.88');
    expect(value).toHaveTextContent('CHF');
    expect(screen.queryByTestId('passkey-spark-send-swap-fiat-test')).not.toBeInTheDocument();
    // The value route computes it from the sats of the swap; the page converts nothing.
    expect(load).toHaveBeenCalledWith('16384', 'chf', 'BitcoinRegtest');

    load.mockResolvedValue({ value: '4.00', testValue: true });
    mockUsePasskeySpark.mockReturnValue(holding(spark(confirming({ swapSats: 5000 })), invoice));
    view.rerender(
      inPage(
        <PasskeySparkSend
          destination={invoice}
          currency="CHF"
          fiat={fiat}
          networks={networks}
          onBack={onBack}
          onDone={onDone}
        />,
      ),
    );
    expect(
      await screen.findByTestId('passkey-spark-send-swap-fiat-test', undefined, { timeout: 2000 }),
    ).toHaveTextContent(TEST_VALUE_HINT);
  });

  it('shows no value of the swap while wallet-api names none', async () => {
    const load = jest.fn().mockRejectedValue(new Error('403'));
    await show(spark(confirming({ swapSats: 16384 })), invoice, { currency: 'CHF', load });

    await act(async () => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('passkey-spark-send-swap-fiat')).not.toBeInTheDocument();
    expect(row('Exchanged first')).toHaveTextContent('16384 sats');
  });

  it('says that the confirmed swap runs, with nothing to press', async () => {
    await show(
      spark({ stage: 'swapping', request: { destination: INVOICE }, clientRequestId: ID } as Sending),
      invoice,
    );

    expect(screen.getByTestId('passkey-spark-send-swapping')).toHaveTextContent(SPARK_SWAPPING);
    expect(screen.queryByTestId('passkey-spark-send-sending')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

// wallet-api's transactionPasskeyConfirmation: the passkey prompt of a Lightning payment opens inside the click, with
// nothing awaited before navigator.credentials.get. The hook's confirmSend() has opened it when it returns, so the
// button calls it as the click handler itself.
describe('PasskeySparkSend: the confirming click and the passkey', () => {
  it('calls confirmSend of the wallet before the click handler returns, with nothing in between', async () => {
    await show(spark({ ...confirming(), passkeyRequired: true } as Sending), invoice);
    const order: string[] = [];
    actions.confirmSend.mockImplementation(() => order.push('confirmSend'));
    const button = screen.getByRole('button', { name: 'Confirm and send' });
    // The document hears the click after the button's handler has returned.
    document.addEventListener('click', () => order.push('handler returned'), { once: true });

    fireEvent.click(button);

    expect(order).toEqual(['confirmSend', 'handler returned']);
    expect(actions.confirmSend).toHaveBeenCalledTimes(1);
  });

  it('says on the confirm step that the passkey is asked when the click opens a prompt, and nothing otherwise', async () => {
    const view = await show(spark({ ...confirming(), passkeyRequired: true } as Sending), invoice);
    expect(screen.getByTestId('passkey-spark-send-passkey-asked')).toHaveTextContent(PASSKEY_REQUIRED_HINT);

    rerender(view, spark({ ...confirming(), passkeyRequired: false } as Sending), invoice);
    expect(screen.queryByTestId('passkey-spark-send-passkey-asked')).not.toBeInTheDocument();
  });
});

describe('PasskeySparkSend: the final status', () => {
  // wallet-api's code of a send that was too large to sign: too many leaves is the amount; an answer of the device
  // too large to store is not, and gets its own sentence.
  it('says that the amount was too large for a send that ended with leaf-limit', async () => {
    await show(spark(done('failed', { errorCode: 'leaf-limit' })), invoice);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'This amount is too large to send in one payment. Enter a smaller amount.',
    );
  });

  it('says that the answer of the device was too large for a send that ended with answer-too-large', async () => {
    await show(spark(done('failed', { errorCode: 'answer-too-large' })), invoice);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(PASSKEY_ERROR_ANSWER_TOO_LARGE);
    expect(alert).not.toHaveTextContent('This amount is too large');
  });

  it('says that the invoice expired for a send that ended with expired', async () => {
    await show(spark(done('failed', { errorCode: 'expired' })), invoice);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The payment failed. Nothing was sent.');
    expect(alert).toHaveTextContent(
      'The invoice expired before the payment was sent. Nothing was sent. Please ask the recipient for a new invoice.',
    );
  });

  // Which codes mean "too large to sign" is the package's rule (sparkSendSizeError), not a list of this page.
  it('takes from the package whether a send was too large to sign, and gives it the send as wallet-api stored it', async () => {
    const asked: unknown[] = [];
    mockSizeError = (send) => {
      asked.push(send);
      return send.errorCode === 'a-size-code-of-a-later-package' ? 'leaf-limit' : undefined;
    };
    try {
      const view = await show(spark(done('failed', { errorCode: 'a-size-code-of-a-later-package' })), invoice);
      expect(screen.getByRole('alert')).toHaveTextContent(
        'This amount is too large to send in one payment. Enter a smaller amount.',
      );
      expect(asked[0]).toMatchObject({ id: 'send-1', errorCode: 'a-size-code-of-a-later-package' });
      view.unmount();

      await show(spark(done('failed', { errorCode: 'leaf-limit' })), invoice);
      expect(screen.getByRole('alert')).not.toHaveTextContent('This amount is too large');
    } finally {
      mockSizeError = undefined;
    }
  });

  // Which size code is the device's answer is the package's answer too, not the code wallet-api stored.
  it('takes the answer sentence for the size code the package answers as answer-too-large', async () => {
    mockSizeError = (send) => (send.errorCode === 'a-later-answer-code' ? 'answer-too-large' : undefined);
    try {
      await show(spark(done('failed', { errorCode: 'a-later-answer-code' })), invoice);
      expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_ANSWER_TOO_LARGE);
    } finally {
      mockSizeError = undefined;
    }
  });

  // wallet-api's codes of a send that ended on its leaf swap or was handed nothing the device signs, and of a send
  // whose signature was refused on the way: each with its sentence, never the code.
  it.each([
    ['swap-cap', PASSKEY_ERROR_SWAP_CAP],
    ['swap-not-minimal', PASSKEY_ERROR_SWAP_NOT_MINIMAL],
    ['swap-changed', PASSKEY_ERROR_SWAP_CHANGED],
    ['swap-incomplete', PASSKEY_ERROR_SWAP_INCOMPLETE],
    ['swap-interrupted', PASSKEY_ERROR_SWAP_INTERRUPTED],
    ['sign-context', PASSKEY_ERROR_SIGN_CHECK],
    ['package-value', 'The prepared payment does not match your request. Nothing was signed.'],
    ['signer-refused', PASSKEY_ERROR_SIGN_REFUSED],
    ['never-signed', PASSKEY_ERROR_SIGN_REFUSED],
    ['renew-context', PASSKEY_ERROR_SIGN_REFUSED],
    ['renew-job', PASSKEY_ERROR_SIGN_REFUSED],
  ])('says in its own sentence why a send ended with %s', async (code, sentence) => {
    await show(spark(done('failed', { errorCode: code })), invoice);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The payment failed. Nothing was sent.');
    expect(alert).toHaveTextContent(sentence);
    expect(alert).not.toHaveTextContent(code);
    expect(screen.getByRole('button', { name: 'New payment' })).toBeInTheDocument();
  });

  it.each([null, undefined, 'publish-interrupted', 'toString'])(
    'shows the final status alone for a send whose code is %s',
    async (code) => {
      await show(spark(done('refused', { errorCode: code })), invoice);

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('The payment was refused. Nothing was sent.');
      expect(alert.querySelector('p')).toBeNull();
    },
  );

  // Which codes mean "ended on its leaf swap" is the package's rule (sparkSendSwapError), not a list of this page.
  it('takes from the package whether a send ended on its leaf swap, and gives it the send as wallet-api stored it', async () => {
    const asked: unknown[] = [];
    mockSwapError = (send) => {
      asked.push(send);
      return send.errorCode === 'a-swap-code-of-a-later-package' ? 'swap-interrupted' : undefined;
    };
    try {
      const view = await show(spark(done('failed', { errorCode: 'a-swap-code-of-a-later-package' })), invoice);
      expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_SWAP_INTERRUPTED);
      expect(asked[0]).toMatchObject({ id: 'send-1', errorCode: 'a-swap-code-of-a-later-package' });
      view.unmount();

      await show(spark(done('failed', { errorCode: 'swap-cap' })), invoice);
      expect(screen.getByRole('alert')).not.toHaveTextContent('1,000,000');
    } finally {
      mockSwapError = undefined;
    }
  });

  it('answers the sentence of a send that ended by its code, for every caller', () => {
    expect(sparkSendEndText({ errorCode: 'leaf-limit' })).toBe(
      'This amount is too large to send in one payment. Enter a smaller amount.',
    );
    expect(sparkSendEndText({ errorCode: 'swap-cap' })).toBe(PASSKEY_ERROR_SWAP_CAP);
    expect(sparkSendEndText({ errorCode: 'renew-job' })).toBe(PASSKEY_ERROR_SIGN_REFUSED);
    expect(sparkSendEndText({ errorCode: 'answer-too-large' })).toBe(PASSKEY_ERROR_ANSWER_TOO_LARGE);
    expect(sparkSendEndText({ errorCode: 'expired' })).toBe(PASSKEY_ERROR_INVOICE_EXPIRED);
    expect(sparkSendEndText({ errorCode: 'hasOwnProperty' })).toBeUndefined();
    expect(sparkSendEndText({ errorCode: 'constructor' })).toBeUndefined();
    expect(sparkSendEndText({ errorCode: 'publish-interrupted' })).toBeUndefined();
    expect(sparkSendEndText({})).toBeUndefined();
  });

  it('shows a published send as paid, with what was sent, and offers no new payment of it', async () => {
    await show(spark(done('published')), invoice);

    expect(screen.getByRole('status')).toHaveTextContent('Payment sent');
    expect(row('Amount')).toHaveTextContent('21000 sats');
    expect(row('Network fee')).toHaveTextContent('12 sats');
    expect(screen.queryByRole('button', { name: 'New payment' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(actions.resetSend).toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['failed', 'The payment failed. Nothing was sent.'],
    ['refused', 'The payment was refused. Nothing was sent.'],
    ['expired', 'The payment expired. Nothing was sent.'],
  ])('says that a %s send was not paid and allows a new payment, as the package says', async (outcome, sentence) => {
    await show(spark(done(outcome, { amountSat: null, feeSat: null })), invoice);

    expect(screen.getByRole('alert')).toHaveTextContent(sentence);
    expect(screen.queryByText('Amount', { selector: 'dt' })).not.toBeInTheDocument();
    actions.resetSend.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'New payment' }));
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('offers no new payment for a send that was not paid when the package does not allow one', async () => {
    const sending = done('failed');
    (sending as unknown as { result: { mayPayAgain: boolean } }).result.mayPayAgain = false;
    await show(spark(sending), invoice);

    expect(screen.queryByRole('button', { name: 'New payment' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it.each(['unknown', 'pending', 'something-new'])(
    'shows a send whose outcome is %s as not known yet, reads it again on request and never offers to pay again',
    async (outcome) => {
      await show(spark(done(outcome)), invoice);

      expect(screen.getByRole('status')).toHaveTextContent(SPARK_SEND_UNKNOWN);
      expect(screen.queryByRole('button', { name: 'New payment' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Continue this payment' })).not.toBeInTheDocument();
      expect(screen.queryByText('Payment sent')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
      expect(actions.followSend).toHaveBeenCalledWith('send-1');
      expect(actions.send).not.toHaveBeenCalled();

      // Leaving keeps the payment: it is neither reset nor forgotten.
      actions.resetSend.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(actions.resetSend).not.toHaveBeenCalled();
    },
  );
});

describe('PasskeySparkSend: a failed payment', () => {
  const failed = (patch: Record<string, unknown> = {}): Sending =>
    ({
      stage: 'failed',
      request: { destination: INVOICE },
      clientRequestId: ID,
      code: 'unknown',
      ...patch,
    }) as Sending;

  it("shows wallet-api's sentence, never its code, and repeats the same payment intent on Try again", async () => {
    await show(
      spark(failed({ code: 'PricesNotSynced', userMessage: 'Prices are not available right now.', retryable: true })),
      invoice,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(SPARK_SEND_FAILED);
    expect(alert).toHaveTextContent('Prices are not available right now.');
    expect(alert).not.toHaveTextContent('PricesNotSynced');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(actions.retrySend).toHaveBeenCalledTimes(1);
    expect(actions.send).not.toHaveBeenCalled();
  });

  it('says that the passkey was not confirmed and nothing was sent, and starts the same payment again on Try again', async () => {
    await show(spark(failed({ code: 'passkey-declined', sendId: 'send-1' })), invoice);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The passkey was not confirmed');
    expect(alert).toHaveTextContent('The passkey was not confirmed. Nothing was sent.');
    expect(alert).not.toHaveTextContent(SPARK_SEND_FAILED);
    expect(alert).not.toHaveTextContent('passkey-declined');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(actions.retrySend).toHaveBeenCalledTimes(1);
  });

  it("shows the wallet's sentence for the code of a failure without one, and the general sentence for a code it does not know", async () => {
    const view = await show(spark(failed({ code: 'spark-send-mismatch', detail: 'amount' })), invoice);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The prepared payment does not match your request. Nothing was signed.');
    expect(alert).not.toHaveTextContent('spark-send-mismatch');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();

    rerender(view, spark(failed({ code: 'something-new' })), invoice);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Something went wrong. Your bitcoin is safe. Please try again.',
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('something-new');
  });

  // Below the figures of a long payment the failure would stay under the edge of the screen: its last button is brought
  // into view, and with it the sentence and the buttons above.
  it('scrolls the end of a failed payment into view', async () => {
    const shown: string[] = [];
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: HTMLElement) {
        shown.push(this.textContent ?? '');
      },
    });
    try {
      await show(spark(failed({ code: 'spark-swap-changed' })), invoice);
      expect(shown).toEqual(['Back']);
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    }
  });

  // The codes of a send that ended without a payment, each with its own sentence.
  it.each([
    ['spark-send-too-large', 'This amount is too large to send in one payment. Enter a smaller amount.'],
    ['spark-send-rate-limited', 'Too many payments in a short time. Nothing was sent. Please try again in a minute.'],
    ['spark-send-gone', 'This payment is no longer stored. Nothing is open.'],
    ['passkey-challenge-expired', 'The passkey request has run out. Nothing was sent. Please start again.'],
    ['passkey-not-started', 'The passkey was not asked. Nothing was sent. Please try again.'],
    // The device's refusals of this round: a swap above the cap before the user is asked, a request it cannot
    // rebuild or read, and a package without the user's yes that stands.
    ['spark-swap-too-large', PASSKEY_ERROR_SWAP_CAP],
    ['spark-sighash-mismatch', PASSKEY_ERROR_SIGN_CHECK],
    ['spark-tx-invalid', PASSKEY_ERROR_SIGN_CHECK],
    ['spark-send-unconfirmed', PASSKEY_ERROR_SEND_UNCONFIRMED],
  ])('says in its own sentence why a payment ended with %s', async (code, sentence) => {
    await show(spark(failed({ code })), invoice);

    expect(screen.getByTestId('passkey-spark-send-failed')).toHaveAttribute('data-code', code);
    expect(screen.getByRole('alert')).toHaveTextContent(sentence);
    expect(screen.getByRole('alert')).not.toHaveTextContent(code);
  });

  it("shows wallet-api's sentence of a rate-limited send and repeats the same intent on Try again", async () => {
    await show(
      spark(failed({ code: 'spark-send-rate-limited', userMessage: 'Please wait a minute.', retryable: true })),
      invoice,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Please wait a minute.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(actions.retrySend).toHaveBeenCalledTimes(1);
  });

  // Owner decision Q5: the confirmed fee is binding. A package that costs more is not signed; the page says that the
  // fee changed and offers a new payment, which shows the fee that holds now.
  it.each(['spark-fee-increased', 'confirmed-payment-changed'])(
    'says that the fee changed and nothing was sent for %s, and prepares a new offer on request',
    async (code) => {
      const view = await show(spark(), invoice);
      expect(actions.sendDestination).toHaveBeenCalledTimes(1);
      rerender(
        view,
        spark(
          failed({
            code,
            userMessage: 'another sentence',
            request: { destination: INVOICE, amountSats: 21000, clientRequestId: ID },
          }),
        ),
        invoice,
      );

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('The fee changed. Nothing was sent. Check the new offer.');
      expect(alert).not.toHaveTextContent('another sentence');
      // Not the same intent again: its package is the one that was refused.
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: SPARK_NEW_OFFER }));

      // A new payment intent: the same request without the id of the one that ended.
      expect(actions.send).toHaveBeenCalledTimes(1);
      expect(actions.send).toHaveBeenCalledWith({ destination: INVOICE, amountSats: 21000 });
      expect(actions.retrySend).not.toHaveBeenCalled();

      // This view started it, so leaving the view before the yes cancels it.
      rerender(view, spark(confirming()), invoice);
      pressHeaderBack();
      expect(actions.cancelSend).toHaveBeenCalledTimes(1);
    },
  );

  // The same payment would need the same swap above the cap again: the way out is a smaller amount, not Try again.
  it('offers no Try again for a payment whose swap would exceed the cap, only Back to a smaller amount', async () => {
    await show(spark(failed({ code: 'spark-swap-too-large', sendId: 'send-1', retryable: true })), invoice);

    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_SWAP_CAP);
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPARK_NEW_OFFER })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(actions.resetSend).toHaveBeenCalled();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(actions.retrySend).not.toHaveBeenCalled();
  });

  // The package after a confirmed leaf swap is not the confirmed payment: not signed, and not offered again as it is.
  it('says that the payment no longer matches the confirmation after its swap, and prepares a new offer on request', async () => {
    await show(
      spark(failed({ code: 'spark-swap-changed', request: { destination: INVOICE, clientRequestId: ID } })),
      invoice,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(PASSKEY_ERROR_SWAP_CHANGED);
    expect(alert).not.toHaveTextContent('spark-swap-changed');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: SPARK_NEW_OFFER }));
    expect(actions.send).toHaveBeenCalledWith({ destination: INVOICE });
    expect(actions.retrySend).not.toHaveBeenCalled();
  });

  it('offers no new offer for a fee change of a send that was only followed', async () => {
    await show(spark(failed({ code: 'spark-fee-increased', request: undefined })), invoice);

    expect(screen.getByRole('alert')).toHaveTextContent('The fee changed. Nothing was sent. Check the new offer.');
    expect(screen.queryByRole('button', { name: SPARK_NEW_OFFER })).not.toBeInTheDocument();
  });

  // A late 403: the account asks for the passkey and wallet-api closed the send without it. Nothing was sent; the
  // payment starts again by itself, once, and then asks the passkey first.
  describe('a send wallet-api closed for want of the passkey (transaction-confirmation-restart)', () => {
    const restart = () => failed({ code: 'transaction-confirmation-restart', retryable: true });

    it('starts the payment again by itself and says so as a step of the payment, not as an error', async () => {
      const view = await show(spark(restart()), invoice);

      expect(actions.retrySend).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-spark-send-restart')).toHaveTextContent(PASSKEY_RESTART);

      // The same state again starts nothing more, also when the hook hands out its functions anew.
      rerender(view, spark(restart()), invoice);
      const again = spark(restart());
      const other = jest.fn();
      (again as unknown as { wallet: { retrySend: unknown } }).wallet.retrySend = other;
      rerender(view, again, invoice);
      await act(async () => undefined);
      expect(actions.retrySend).toHaveBeenCalledTimes(1);
      expect(other).not.toHaveBeenCalled();
      expect(screen.getByTestId('passkey-spark-send-restart')).toBeInTheDocument();

      // The payment is prepared again and asks for the passkey: the confirm step says what the click does.
      rerender(view, spark(confirming({ passkeyRequired: true })), invoice);
      expect(screen.getByTestId('passkey-spark-send-passkey-restart')).toHaveTextContent(PASSKEY_RESTART);
      expect(actions.confirmSend).not.toHaveBeenCalled();
    });

    it('shows a second such end as a failure with its sentence and starts no third payment', async () => {
      const view = await show(spark(restart()), invoice);
      rerender(view, spark(confirming()), invoice);
      // Every node the second end adds, also in a render the effect replaces at once.
      const added: Element[] = [];
      const collect = (records: MutationRecord[]): void =>
        records.forEach((record) =>
          record.addedNodes.forEach((node) => {
            if (node instanceof Element) added.push(node);
          }),
        );
      const observer = new MutationObserver(collect);
      observer.observe(view.container, { childList: true, subtree: true });
      rerender(view, spark(restart()), invoice);
      await act(async () => undefined);
      collect(observer.takeRecords());
      observer.disconnect();
      const restartLine = '[data-testid="passkey-spark-send-restart"]';
      expect(added.some((node) => node.matches(restartLine) || node.querySelector(restartLine) !== null)).toBe(false);

      expect(actions.retrySend).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Your account asks for your passkey to confirm this payment. Nothing was sent. Please start the payment again.',
      );
    });

    it('starts a later payment again as well, once the one before has ended', async () => {
      const view = await show(spark(restart()), invoice);
      rerender(view, spark(done('published')), invoice);
      await act(async () => undefined);
      rerender(view, spark(restart()), invoice);
      await act(async () => undefined);

      expect(actions.retrySend).toHaveBeenCalledTimes(2);
    });

    it('starts nothing for a send that was only followed: there is no request to repeat', async () => {
      await show(spark(failed({ code: 'transaction-confirmation-restart', request: undefined })), invoice);

      expect(actions.retrySend).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
  });

  // A1: the package refuses a payment this device signed before; the page never tries it again, it offers a new scan
  // with the warning that the earlier payment may still complete.
  it('offers no Try again for a payment this device signed before, only a new scan with the warning', async () => {
    await show(spark(failed({ code: 'spark-send-signed' })), invoice);

    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_SEND_SIGNED);
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    actions.resetSend.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Scan the code again' }));
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(actions.retrySend).not.toHaveBeenCalled();
    expect(actions.send).not.toHaveBeenCalled();
  });

  it('offers no Try again for a refusal wallet-api calls final', async () => {
    await show(
      spark(failed({ code: 'InsufficientFunds', userMessage: 'Your balance is not enough.', retryable: false })),
      invoice,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Your balance is not enough.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    actions.resetSend.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('offers no Try again for a failure that names no request (a followed send)', async () => {
    await show(spark({ stage: 'failed', sendId: 'send-1', code: 'unknown' } as Sending), invoice);

    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
  });

  it('follows the send that is already on its way instead of paying the invoice again', async () => {
    await show(spark(failed({ code: 'spark-send-open', openSendId: 'send-7' })), invoice);

    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show the payment that is on its way' }));

    expect(actions.followSend).toHaveBeenCalledWith('send-7');
    expect(actions.send).not.toHaveBeenCalled();
    expect(actions.retrySend).not.toHaveBeenCalled();
  });

  // The request a continued payment runs with is the one the device stored for it: of another scan, or of a lookup.
  it.each([
    ['another scanned text', { destination: INVOICE, scanned: 'another scanned text' }],
    ['a lookup', { lookupId: 'lookup-1', scanned: 'scanned text' }],
  ])('shows the offer of that send when it is continued with %s, and ends it on Back', async (_name, request) => {
    const open = sendsView([listed()]);
    const view = await show(spark(), invoice);
    expect(actions.sendDestination).toHaveBeenCalledTimes(1);
    rerender(view, spark(failed({ code: 'SparkInvoiceSendOpen', openSendId: 'send-1' })), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Show the payment that is on its way' }));
    rerender(view, spark(followed('open'), 'running', open), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Continue this payment' }));
    expect(actions.resumeSend).toHaveBeenCalledWith('send-1');

    rerender(view, spark({ ...confirming(), request } as Sending, 'running', open), invoice);
    expect(screen.getByTestId('passkey-spark-send-confirm')).toBeInTheDocument();
    expect(screen.queryByText(SPARK_SEND_EARLIER)).not.toBeInTheDocument();
    expect(actions.declineSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(actions.cancelSend).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another code', 'another scanned text'],
    ['the same code', 'scanned text'],
  ])('shows of an earlier send of %s only what it names itself, never what this scan says', async (_name, scanned) => {
    const scan = { ...invoice, amountSource: 'uri', uriAmountSats: 21000 } as WalletDestination;
    const request = { destination: INVOICE, amountSats: 500, scanned };
    const preparing = { stage: 'preparing', request } as Sending;
    const offer = {
      ...confirming({ amountSat: 500, feeSat: 3, totalSat: 503, invoiceExpiresAt: null }),
      request,
    } as Sending;
    const expectOwnFactsOnly = (view: ReturnType<typeof render>): void => {
      rerender(view, spark(preparing), scan);
      expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
      expect(row('Amount')).toHaveTextContent('500 sats');
      expect(view.container).not.toHaveTextContent('21000');
      expect(screen.queryByTestId('passkey-spark-send-amount-from-code')).not.toBeInTheDocument();
      expect(screen.queryByText('Expires')).not.toBeInTheDocument();

      rerender(view, spark(offer), scan);
      expect(row('Amount')).toHaveTextContent('500 sats');
      expect(row('Total')).toHaveTextContent('503 sats');
      expect(view.container).not.toHaveTextContent('21000');
      expect(screen.queryByTestId('passkey-spark-send-amount-from-code')).not.toBeInTheDocument();
      expect(screen.queryByText('Expires')).not.toBeInTheDocument();
    };
    const view = await show(spark(), scan);
    rerender(view, spark(failed({ code: 'SparkInvoiceSendOpen', openSendId: 'send-1' })), scan);
    fireEvent.click(screen.getByRole('button', { name: 'Show the payment that is on its way' }));
    expectOwnFactsOnly(view);

    // The same once its fee changed and the user asks for a new offer of it.
    rerender(view, spark({ ...failed({ code: 'spark-fee-increased' }), request } as Sending), scan);
    fireEvent.click(screen.getByRole('button', { name: SPARK_NEW_OFFER }));
    expect(actions.send).toHaveBeenCalledWith(request);
    expectOwnFactsOnly(view);
  });
});

describe('PasskeySparkSend without a destination: the unfinished payments wallet-api lists', () => {
  const entries = () => screen.getAllByTestId('passkey-spark-open-send');

  it('starts nothing by itself: it shows the list and neither follows nor pays', async () => {
    await show(spark({ stage: 'idle' }, 'running', sendsView([listed({ status: 'signed', signedAt: 'x' })])));

    expect(screen.getByRole('heading', { name: 'Unfinished Lightning payments' })).toBeInTheDocument();
    expect(entries()).toHaveLength(1);
    expect(actions.followSend).not.toHaveBeenCalled();
    expect(actions.send).not.toHaveBeenCalled();
    expect(actions.resumeSend).not.toHaveBeenCalled();
    expect(actions.resetSend).not.toHaveBeenCalled();
  });

  it('only checks a signed send: no Continue, no Decline, never a new payment', async () => {
    const signed = listed({ status: 'publishing', signedAt: '2026-12-01T10:00:05.000Z' });
    await show(spark({ stage: 'idle' }, 'running', sendsView([signed])));

    const entry = entries()[0];
    expect(entry).toHaveAttribute('data-resume', 'follow');
    expect(entry).toHaveTextContent('This payment is on its way. It is only checked, never paid again.');
    expect(entry).toHaveTextContent('21000 sats');
    expect(entry).toHaveTextContent(when('2026-12-01T10:00:00.000Z'));
    expect(within(entry).queryByRole('button', { name: 'Continue this payment' })).not.toBeInTheDocument();
    expect(within(entry).queryByRole('button', { name: 'Decline this payment' })).not.toBeInTheDocument();

    fireEvent.click(within(entry).getByRole('button', { name: 'Check this payment' }));
    expect(actions.resumeSend).toHaveBeenCalledWith('send-1');
    expect(actions.send).not.toHaveBeenCalled();
    expect(actions.declineOpenSend).not.toHaveBeenCalled();
  });

  it('takes a prepared send with its request id up through the package, or declines it', async () => {
    await show(spark({ stage: 'idle' }, 'running', sendsView([listed()])));

    const entry = entries()[0];
    expect(entry).toHaveAttribute('data-resume', 'takeUp');
    expect(entry).toHaveTextContent('This payment was started but not confirmed yet.');
    fireEvent.click(within(entry).getByRole('button', { name: 'Continue this payment' }));
    expect(actions.resumeSend).toHaveBeenCalledWith('send-1');
    // The request is the package's (`sparkSendRequestOfSend`), not built here.
    expect(actions.send).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(within(entry).getByRole('button', { name: 'Decline this payment' }));
    });
    expect(actions.declineOpenSend).toHaveBeenCalledWith('send-1');
  });

  it('offers no decline for a send that is only requested: wallet-api declines a prepared one', async () => {
    const requested = listed({ status: 'requested', preparedAt: null, amountSat: null, feeSat: null });
    await show(spark({ stage: 'idle' }, 'running', sendsView([requested])));

    const entry = entries()[0];
    expect(entry).toHaveAttribute('data-resume', 'takeUp');
    expect(within(entry).getByRole('button', { name: 'Continue this payment' })).toBeInTheDocument();
    expect(within(entry).queryByRole('button', { name: 'Decline this payment' })).not.toBeInTheDocument();
  });

  // A1 of the security review: wallet-api lists a payment this device signed before as unsigned again (a new send id).
  // The package lists it decline-only with `deviceSigned`; the page warns that the earlier payment may still complete.
  it('warns for a payment this device signed before and never offers to continue it', async () => {
    const relisted = listed({ id: 'send-2', clientRequestId: null, deviceSigned: true });
    await show(
      spark({ stage: 'idle' }, 'running', sendsView([relisted, listed({ id: 'send-3', clientRequestId: null })])),
    );

    const [signed, unbound] = entries();
    expect(signed).toHaveAttribute('data-resume', 'declineOnly');
    expect(signed).toHaveAttribute('data-device-signed', 'true');
    expect(signed).toHaveTextContent(SPARK_OPEN_SIGNED);
    expect(signed).not.toHaveTextContent(SPARK_OPEN_UNBOUND);
    expect(unbound).not.toHaveAttribute('data-device-signed');
    expect(unbound).toHaveTextContent(SPARK_OPEN_UNBOUND);
    expect(
      within(signed)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Decline this payment', 'Scan the code again']);
    fireEvent.click(within(signed).getByRole('button', { name: 'Scan the code again' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(actions.resumeSend).not.toHaveBeenCalled();
    expect(actions.send).not.toHaveBeenCalled();
  });

  it('offers only the decline for a prepared send without a request id, and nothing for a requested one', async () => {
    const prepared = listed({ id: 'send-2', clientRequestId: null });
    const requested = listed({ id: 'send-3', clientRequestId: null, status: 'requested' });
    await show(spark({ stage: 'idle' }, 'running', sendsView([prepared, requested])));

    const [first, second] = entries();
    for (const entry of [first, second]) {
      expect(entry).toHaveAttribute('data-resume', 'declineOnly');
      expect(entry).toHaveTextContent(
        'This payment cannot be continued here: this device does not hold the code it was started with. Decline it, or scan the code again to pay.',
      );
      expect(within(entry).queryByRole('button', { name: 'Continue this payment' })).not.toBeInTheDocument();
      expect(within(entry).queryByRole('button', { name: 'Check this payment' })).not.toBeInTheDocument();
    }
    // Without a code of it on this device: a new scan pays it (back to the camera).
    expect(
      within(second)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Scan the code again']);
    fireEvent.click(within(second).getByRole('button', { name: 'Scan the code again' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(within(first).getByRole('button', { name: 'Decline this payment' }));
    });
    expect(actions.declineOpenSend).toHaveBeenCalledWith('send-2');
    expect(actions.resumeSend).not.toHaveBeenCalled();
  });

  it('lets nothing else be pressed while a decline is on its way', async () => {
    let answer: () => void = () => undefined;
    actions.declineOpenSend.mockReturnValue(
      new Promise<void>((resolve) => {
        answer = resolve;
      }),
    );
    await show(spark({ stage: 'idle' }, 'running', sendsView([listed(), listed({ id: 'send-2' })])));

    fireEvent.click(within(entries()[0]).getByRole('button', { name: 'Decline this payment' }));
    for (const button of screen.getAllByRole('button', { name: /this payment/ })) expect(button).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();

    await act(async () => answer());
    for (const button of screen.getAllByRole('button', { name: /this payment/ })) expect(button).toBeEnabled();
  });

  it('shows the amount as it was entered: in fiat, in sats, or none', async () => {
    const fiat = listed({ id: 'a', amountSats: 14481, amountFiat: { amount: '10.50', currency: 'chf' } });
    const none = listed({ id: 'b', amountSats: null });
    await show(spark({ stage: 'idle' }, 'running', sendsView([fiat, none])));

    expect(entries()[0]).toHaveTextContent('10.50 CHF');
    expect(entries()[0]).not.toHaveTextContent('14481');
    expect(entries()[1]).not.toHaveTextContent('sats');
    expect(entries()[1]).not.toHaveTextContent('·');
  });

  it.each([
    ['is still being read', sendsView([], { loadedAt: null, loading: true }), 'Loading the unfinished payments…'],
    ['names none', sendsView(), 'No Lightning payment is unfinished.'],
  ])('says so when the list %s, and leaves on Back', async (_name, sends, sentence) => {
    await show(spark({ stage: 'idle' }, 'running', sends));

    expect(screen.getByRole('status')).toHaveTextContent(sentence);
    expect(screen.queryByTestId('passkey-spark-open-send')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('says that the list could not be updated, beside the rows of the read before, and never shows the code', async () => {
    const view = await show(
      spark({ stage: 'idle' }, 'running', sendsView([listed()], { errorCode: 'SparkRequestClosed' })),
    );

    expect(screen.getByRole('alert')).toHaveTextContent('The unfinished payments could not be updated.');
    expect(screen.queryByText(/SparkRequestClosed/)).not.toBeInTheDocument();
    expect(entries()).toHaveLength(1);

    // A first read that failed: not "loading" for ever.
    rerender(view, spark({ stage: 'idle' }, 'running', sendsView([], { loadedAt: null, errorCode: 'unknown' })));
    expect(screen.getByRole('status')).toHaveTextContent('No Lightning payment is unfinished.');
  });

  it('shows the send the wallet is still on instead of the list', async () => {
    await show(spark({ stage: 'following', sendId: 'send-1' } as Sending, 'running', sendsView([listed()])));

    expect(screen.getByTestId('passkey-spark-send-sending')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-open-sends')).not.toBeInTheDocument();
    expect(actions.resumeSend).not.toHaveBeenCalled();
  });

  it('offers to continue a followed send that is not signed yet when the list answers takeUp for it', async () => {
    await show(spark(followed('open'), 'running', sendsView([listed()])));
    expect(screen.getByTestId('passkey-spark-send-done')).not.toHaveAttribute('data-refused');

    expect(screen.getByRole('status')).toHaveTextContent('This payment was started but not confirmed yet.');
    fireEvent.click(screen.getByRole('button', { name: 'Continue this payment' }));

    expect(actions.resumeSend).toHaveBeenCalledWith('send-1');
    expect(actions.send).not.toHaveBeenCalled();
  });

  it.each([
    ['a Lightning send with only Spark offered', {}, { Spark: true, Lightning: false }, 'Lightning'],
    [
      'a Spark address send with only Lightning offered',
      { kind: 'sparkAddress' },
      { Spark: false, Lightning: true },
      'Spark',
    ],
  ])(
    'never offers to continue %s after the switch changed, only to check it again',
    async (_name, patch, offered, off) => {
      networks = offered;
      await show(spark(followed('open'), 'running', sendsView([listed(patch as Partial<Listed>)])));

      expect(screen.getByTestId('passkey-spark-send-done')).toHaveAttribute('data-refused', off);
      expect(screen.getByRole('status')).toHaveTextContent(`${off} is not available for this wallet right now.`);
      expect(screen.queryByRole('button', { name: 'Continue this payment' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
      expect(actions.followSend).toHaveBeenCalledWith('send-1');
      expect(actions.resumeSend).not.toHaveBeenCalled();
    },
  );

  // R1 of the security review: an open send this device holds no code of is listed without its request id; it is
  // declined or paid by a new scan, never continued.
  it('offers only a new scan or the decline for an open send this device holds no code of', async () => {
    await show(spark(followed('open'), 'running', sendsView([listed({ clientRequestId: null })])));
    const done = screen.getByTestId('passkey-spark-send-done');
    expect(done).toHaveAttribute('data-outcome', 'unbound');
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_OPEN_UNBOUND);
    expect(screen.queryByRole('button', { name: 'Continue this payment' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Decline this payment' }));
    expect(actions.declineOpenSend).toHaveBeenCalledWith('send-1');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    actions.resetSend.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Scan the code again' }));
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(actions.resumeSend).not.toHaveBeenCalled();
  });

  it('warns after the send when the list names it as signed by this device before', async () => {
    await show(spark(followed('open'), 'running', sendsView([listed({ clientRequestId: null, deviceSigned: true })])));
    const done = screen.getByTestId('passkey-spark-send-done');
    expect(done).toHaveAttribute('data-outcome', 'signed');
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_OPEN_SIGNED);
    expect(screen.queryByRole('button', { name: 'Continue this payment' })).not.toBeInTheDocument();
    actions.resetSend.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Scan the code again' }));
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(actions.resumeSend).not.toHaveBeenCalled();
  });

  it.each([['the list does not name', sendsView([listed({ id: 'send-9' })])]])(
    'shows an open send that %s as not known yet and only reads it again',
    async (_name, sends) => {
      await show(spark(followed('open'), 'running', sends));

      expect(screen.getByRole('status')).toHaveTextContent(SPARK_SEND_UNKNOWN);
      expect(screen.queryByRole('button', { name: 'Continue this payment' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
      expect(actions.followSend).toHaveBeenCalledWith('send-1');
      expect(actions.send).not.toHaveBeenCalled();
      expect(actions.resumeSend).not.toHaveBeenCalled();
    },
  );

  it('shows a resume the package refused as a failed payment with Back', async () => {
    await show(spark({ stage: 'failed', sendId: 'send-1', code: 'spark-send-not-resumable' } as Sending));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(SPARK_SEND_FAILED);
    expect(alert).not.toHaveTextContent('spark-send-not-resumable');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

// Scan to pay: wallet-api answered a payment link, an LNURL-pay or a Lightning address (`lnurlPay`,
// `lightningAddress`); the text goes to wallet-api's lookup, and the send pays the invoice of the lookup.
describe('PasskeySparkSend: scan to pay', () => {
  const LINK = 'https://api.dfx.swiss/v1/lnurlp/pl_1';
  const payLink: WalletDestination = { kind: 'lnurlPay', family: 'spark', normalized: LINK };
  const lightningAddress: WalletDestination = {
    kind: 'lightningAddress',
    family: 'spark',
    normalized: 'https://pay.example/.well-known/lnurlp/alice',
    address: 'alice@pay.example',
  } as WalletDestination;
  const lookups = { createLnurlLookup: jest.fn(), getLnurlLookup: jest.fn(), renewLnurlLookup: jest.fn() };

  function withLookups(state: PasskeySpark): PasskeySpark {
    return { ...(state as Extract<PasskeySpark, { status: 'open' }>), lookups };
  }

  const shown = {
    lookupId: 'lookup-1',
    kind: 'openCryptoPay',
    description: 'Shop AG - CHF 10.00',
    merchant: { displayName: 'Shop AG' },
    fiat: { asset: 'CHF', amount: 10 },
    host: 'api.dfx.swiss',
    amountSats: 21000,
    paymentHash: 'ab'.repeat(32),
    expiresAt: '2099-01-01T00:00:00.000Z',
  };

  beforeEach(() => mockLookupView.mockClear());

  it.each([
    ['a payment link', payLink],
    ['a Lightning address', lightningAddress],
  ])('hands the checked text of %s to the lookup and pays its invoice with the lookup', async (_name, target) => {
    await show(withLookups(spark()), target);

    expect(screen.getByTestId('lookup')).toHaveTextContent('scanned text|scan');
    expect(mockLookupView).toHaveBeenLastCalledWith(
      expect.objectContaining({ input: 'scanned text', renew: undefined, lookups }),
    );
    // Its amount is asked by the lookup, in sats only: no price is read and nothing is entered here.
    expect(mockGetPrices).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    const { onInvoice } = mockLookupView.mock.calls[mockLookupView.mock.calls.length - 1][0];
    act(() => onInvoice({ id: 'lookup-1', status: 'invoice' }));
    // The send names the lookup and the scanned text, never a destination or an amount.
    expect(actions.send).toHaveBeenCalledTimes(1);
    expect(actions.send).toHaveBeenCalledWith({ lookupId: 'lookup-1', scanned: 'scanned text' });
    expect(actions.sendDestination).not.toHaveBeenCalled();
  });

  it('leaves the lookup with Back and leaves no send behind', async () => {
    await show(withLookups(spark()), payLink);
    actions.resetSend.mockClear();
    const { onBack: leave } = mockLookupView.mock.calls[mockLookupView.mock.calls.length - 1][0];
    act(() => leave());
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the Spark wallet holds another answer', { status: 'ready', input: 'other', destination: { ...payLink } }],
    ['the Spark wallet holds none', { status: 'idle' }],
  ])('looks nothing up while %s', async (_name, held) => {
    const state = withLookups(spark());
    (state as unknown as { wallet: { destination: unknown } }).wallet.destination = held;
    await show(state, payLink);

    expect(screen.queryByTestId('lookup')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-send-off')).toHaveTextContent(
      'This destination cannot be paid from this wallet.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('looks nothing up without the lookup routes of the wallet', async () => {
    await show(spark(), payLink);
    expect(screen.queryByTestId('lookup')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('This destination cannot be paid from this wallet.');
  });

  const lookupConfirming = (patch: Record<string, unknown> = {}): Sending =>
    ({
      ...confirming({ lnurl: { ...shown, ...patch } }),
      request: { lookupId: 'lookup-1', scanned: 'scanned text' },
    }) as Sending;

  it('confirms a send of a lookup on the merchant confirmation of what the device checked', async () => {
    await show(withLookups(spark({ ...lookupConfirming(), passkeyRequired: true } as Sending)), payLink);

    expect(screen.queryByTestId('passkey-spark-send-confirm')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-merchant')).toHaveTextContent('Shop AG - CHF 10.00');
    expect(row('Total')).toHaveTextContent('21012 sats');
    expect(screen.getByRole('timer')).toBeInTheDocument();
    // The binding fee and the passkey step of every Lightning payment stand on it unchanged (owner decision Q5, wallet-api's transactionPasskeyConfirmation).
    expect(screen.getByTestId('passkey-spark-send-fee-binding')).toHaveTextContent(SPARK_FEE_BINDING);
    expect(screen.getByTestId('passkey-spark-send-passkey-asked')).toHaveTextContent(PASSKEY_REQUIRED_HINT);

    const order: string[] = [];
    actions.confirmSend.mockImplementation(() => order.push('confirmSend'));
    document.addEventListener('click', () => order.push('handler returned'), { once: true });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(order).toEqual(['confirmSend', 'handler returned']);
    actions.confirmSend.mockReset();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh the offer' }));
    expect(actions.renewSend).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'by the header Back while it is prepared',
      () => ({ stage: 'preparing', request: { lookupId: 'lookup-1', scanned: 'scanned text' } }) as Sending,
      () => {
        expect(screen.getByTestId('passkey-spark-send-preparing')).toHaveTextContent('Preparing the payment…');
        expect(row('To')).toHaveTextContent(String(payLink.normalized));
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        pressHeaderBack();
      },
    ],
    [
      'by Back on the merchant confirmation',
      () => lookupConfirming(),
      () => fireEvent.click(screen.getByRole('button', { name: 'Back' })),
    ],
  ])('cancels a send of a lookup left before the yes %s', async (_name, sending, leave) => {
    const view = await show(withLookups(spark()), payLink);
    const { onInvoice } = mockLookupView.mock.calls[mockLookupView.mock.calls.length - 1][0];
    act(() => onInvoice({ id: 'lookup-1', status: 'invoice' }));
    rerender(view, withLookups(spark(sending())), payLink);
    leave();
    expect(actions.cancelSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('says on the merchant confirmation when amount, fee or total is missing, and after a renewal', async () => {
    await show(
      withLookups(
        spark({
          ...lookupConfirming(),
          prepared: { ...prepared({ lnurl: shown, renewals: 1 }), feeSat: undefined },
        } as unknown as Sending),
      ),
      payLink,
    );
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeDisabled();
    expect(screen.getByText(SPARK_SEND_INCOMPLETE)).toBeInTheDocument();
    expect(screen.getByText(SPARK_SEND_RENEWED)).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-send-fee-binding')).not.toBeInTheDocument();
  });

  it('does not confirm a send of a lookup whose package names nothing the device checked', async () => {
    await show(
      withLookups(spark({ ...confirming({ lnurl: null }), request: { lookupId: 'lookup-1' } } as Sending)),
      payLink,
    );
    expect(screen.getByTestId('passkey-spark-send-confirm')).toBeInTheDocument();
    expect(row('To').querySelector('dd')).toHaveTextContent('');
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_LNURL_MISMATCH);
    const confirm = screen.getByRole('button', { name: 'Confirm and send' });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(actions.confirmSend).not.toHaveBeenCalled();
  });

  it.each(['done', 'failed'])(
    'declines a run-out invoice of the merchant confirmation and, once the send is %s, looks up a new one',
    async (end) => {
      const view = await show(withLookups(spark(lookupConfirming({ expiresAt: '2026-12-01T10:00:00.000Z' }))), payLink);
      expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();
      actions.resetSend.mockClear();

      fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_RENEW }));
      expect(actions.declineSend).toHaveBeenCalledTimes(1);
      expect(actions.confirmSend).not.toHaveBeenCalled();
      expect(screen.getByTestId('passkey-spark-send-renewing')).toHaveTextContent('Looking up the payment request…');
      expect(actions.resetSend).not.toHaveBeenCalled();

      // The package closed the declined send: the send is reset and the lookup renews the one shown.
      const closed =
        end === 'done'
          ? done('refused', { amountSat: null, feeSat: null })
          : ({ stage: 'failed', code: 'spark-send-declined' } as Sending);
      act(() =>
        rerender(view, withLookups(spark({ ...closed, request: { lookupId: 'lookup-1' } } as Sending)), payLink),
      );
      expect(actions.resetSend).toHaveBeenCalledTimes(1);
      rerender(view, withLookups(spark()), payLink);
      expect(screen.getByTestId('lookup')).toHaveTextContent('scanned text|lookup-1');
    },
  );

  it('waits with the new invoice while the declined send is still being closed', async () => {
    const view = await show(withLookups(spark(lookupConfirming({ expiresAt: '2026-12-01T10:00:00.000Z' }))), payLink);
    actions.resetSend.mockClear();
    fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_RENEW }));
    rerender(view, withLookups(spark({ stage: 'signing', request: { lookupId: 'lookup-1' } } as Sending)), payLink);
    expect(screen.getByTestId('passkey-spark-send-renewing')).toBeInTheDocument();
    expect(actions.resetSend).not.toHaveBeenCalled();
  });

  it('names the receiver while the send of a lookup is on its way and when it is paid', async () => {
    const view = await show(withLookups(spark(lookupConfirming({ expiresAt: '2099-01-01T00:00:00.000Z' }))), payLink);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(actions.confirmSend).toHaveBeenCalledTimes(1);

    rerender(view, withLookups(spark({ stage: 'signing', request: { lookupId: 'lookup-1' } } as Sending)), payLink);
    expect(screen.getByTestId('passkey-spark-send-sending')).toHaveTextContent('Paying Shop AG - CHF 10.00…');

    rerender(
      view,
      withLookups(
        spark({ ...done('published'), request: { lookupId: 'lookup-1', scanned: 'scanned text' } } as Sending),
      ),
      payLink,
    );
    expect(screen.getByTestId('passkey-spark-merchant-paid')).toHaveTextContent('Paid to Shop AG - CHF 10.00');
    expect(row('Amount (sats)')).toHaveTextContent('21000 sats');
    expect(row('Network fee')).toHaveTextContent('12 sats');
    expect(screen.queryByRole('button', { name: 'New payment' })).not.toBeInTheDocument();
    actions.resetSend.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('names no receiver for another send than the one of the confirmed lookup', async () => {
    const view = await show(withLookups(spark(lookupConfirming())), payLink);
    rerender(view, withLookups(spark({ ...done('published'), request: { lookupId: 'lookup-2' } } as Sending)), payLink);
    expect(screen.getByRole('status')).toHaveTextContent('Payment sent');
    expect(screen.queryByTestId('passkey-spark-merchant-paid')).not.toBeInTheDocument();
    rerender(view, withLookups(spark({ stage: 'signing', request: { destination: INVOICE } } as Sending)), invoice);
    expect(screen.getByTestId('passkey-spark-send-sending')).toHaveTextContent('Sending…');
    rerender(view, withLookups(spark(followed('published'))), payLink);
    expect(screen.getByRole('status')).toHaveTextContent('Payment sent');
  });

  it('shows a send of a lookup that was not paid as any other', async () => {
    const view = await show(withLookups(spark(lookupConfirming())), payLink);
    rerender(view, withLookups(spark({ ...done('failed'), request: { lookupId: 'lookup-1' } } as Sending)), payLink);
    expect(screen.getByRole('alert')).toHaveTextContent('The payment failed. Nothing was sent.');
    expect(screen.queryByTestId('passkey-spark-merchant-paid')).not.toBeInTheDocument();
    // The request of a lookup names no destination: the receiver the device checked stays in its place.
    expect(row('To')).toHaveTextContent('Shop AG - CHF 10.00');
  });

  it('shows no rows for a send of a lookup it never confirmed that ended without figures', async () => {
    await show(
      withLookups(
        spark({ ...done('failed', { amountSat: null, feeSat: null }), request: { lookupId: 'lookup-1' } } as Sending),
      ),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('The payment failed. Nothing was sent.');
    expect(document.querySelector('dl')).toBeNull();
  });

  it('prepares the send of a lookup on the screen of the merchant confirmation, with what is not known yet as such', async () => {
    const view = await show(withLookups(spark()), payLink);
    const { onInvoice } = mockLookupView.mock.calls[mockLookupView.mock.calls.length - 1][0];
    act(() => onInvoice({ id: 'lookup-1', status: 'invoice' }));
    rerender(
      view,
      withLookups(spark({ stage: 'preparing', request: { lookupId: 'lookup-1', scanned: 'scanned text' } } as Sending)),
      payLink,
    );
    expect(screen.getByTestId('passkey-spark-send-payment')).toBeInTheDocument();
    // The receiver the invoice names is not checked yet: a grey bar, never wallet-api's name.
    expect(screen.getByTestId('passkey-spark-merchant-unknown')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-merchant')).not.toBeInTheDocument();
    expect(row('To')).toHaveTextContent(String(payLink.normalized));
    for (const label of ['Amount (sats)', 'Network fee', 'Total']) {
      expect(row(label).querySelector('dd')?.textContent).not.toMatch(/\d/);
    }
    expect(screen.getByRole('status')).toBe(screen.getByTestId('passkey-spark-send-preparing'));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('keeps the merchant confirmation in place while the passkey is asked, the swap runs and the payment is sent', async () => {
    const sending = { ...lookupConfirming(), passkeyRequired: true } as Sending;
    const request = (sending as { request: object }).request;
    const view = await show(withLookups(spark(sending)), payLink);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(actions.confirmSend).toHaveBeenCalledTimes(1);

    for (const [stage, testId, text] of [
      ['verifying', 'passkey-spark-send-verifying', PASSKEY_PROMPT],
      ['swapping', 'passkey-spark-send-swapping', SPARK_SWAPPING],
      ['signing', 'passkey-spark-send-sending', 'Paying Shop AG - CHF 10.00…'],
    ]) {
      rerender(view, withLookups(spark({ stage, request, clientRequestId: ID } as Sending)), payLink);
      expect(screen.getByTestId('passkey-spark-merchant-paying')).toBeInTheDocument();
      expect(screen.getByTestId('passkey-spark-merchant')).toHaveTextContent('Shop AG - CHF 10.00');
      expect(screen.getByTestId('passkey-spark-payment-total')).toHaveTextContent('21012 sats');
      expect(row('Amount (sats)')).toHaveTextContent('21000 sats');
      expect(row('Network fee')).toHaveTextContent('12 sats');
      expect(row('Total')).toHaveTextContent('21012 sats');
      expect(screen.getByTestId('passkey-spark-send-fee-binding')).toBeInTheDocument();
      expect(screen.getByRole('status')).toBe(screen.getByTestId(testId));
      expect(screen.getByTestId(testId)).toHaveTextContent(text);
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    }

    rerender(view, withLookups(spark({ ...done('published'), request } as Sending)), payLink);
    expect(screen.getByTestId('passkey-spark-merchant-paid')).toHaveTextContent('Paid to Shop AG - CHF 10.00');
    expect(row('Total')).toHaveTextContent('21012 sats');
  });

  it('keeps the merchant confirmation when Check again follows the confirmed send without its request', async () => {
    const sending = lookupConfirming({ expiresAt: '2099-01-01T00:00:00.000Z' });
    const request = (sending as { request: object }).request;
    const view = await show(withLookups(spark(sending)), payLink);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    rerender(view, withLookups(spark({ ...done('unknown'), request } as Sending)), payLink);
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    // The package follows the send by its id alone.
    rerender(view, withLookups(spark({ stage: 'following', sendId: 'send-1' } as Sending)), payLink);
    expect(screen.getByTestId('passkey-spark-merchant-paying')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-send-sending')).toHaveTextContent('Paying Shop AG - CHF 10.00…');
    expect(row('Total')).toHaveTextContent('21012 sats');
    rerender(view, withLookups(spark(followed('published'))), payLink);
    expect(screen.getByTestId('passkey-spark-merchant-paid')).toHaveTextContent('Paid to Shop AG - CHF 10.00');
    expect(row('Total')).toHaveTextContent('21012 sats');
  });

  it('keeps the place of the passkey sentence after the yes, said by the progress alone', async () => {
    const sending = { ...lookupConfirming(), passkeyRequired: true } as Sending;
    const request = (sending as { request: object }).request;
    const view = await show(withLookups(spark(sending)), payLink);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    rerender(view, withLookups(spark({ stage: 'verifying', request, clientRequestId: ID } as Sending)), payLink);
    const place = screen.getByTestId('passkey-spark-send-hint-place');
    expect(place).toHaveTextContent(PASSKEY_REQUIRED_HINT);
    expect(place).toHaveAttribute('aria-hidden', 'true');
    expect(place).toHaveClass('invisible');
    expect(screen.getByRole('status')).toBe(screen.getByTestId('passkey-spark-send-verifying'));
  });

  it('keeps the checked receiver and the confirmed figures when a confirmed send of a lookup fails', async () => {
    const sending = lookupConfirming();
    const request = (sending as { request: object }).request;
    const view = await show(withLookups(spark(sending)), payLink);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    rerender(
      view,
      withLookups(
        spark({
          stage: 'failed',
          request,
          clientRequestId: ID,
          code: 'spark-lnurl-unreachable',
        } as unknown as Sending),
      ),
      payLink,
    );
    expect(screen.getByTestId('passkey-spark-send-failed')).toHaveAttribute('data-code', 'spark-lnurl-unreachable');
    const ended = screen.getByTestId('passkey-spark-merchant-ended');
    expect(within(ended).getByTestId('passkey-spark-merchant')).toHaveTextContent('Shop AG - CHF 10.00');
    expect(row('Amount (sats)')).toHaveTextContent('21000 sats');
    expect(row('Total')).toHaveTextContent('21012 sats');
    // The notice stands where the progress was; the actions of the failure stay.
    expect(within(ended).getByRole('alert')).toHaveTextContent(SPARK_SEND_FAILED);
    expect(screen.queryByTestId('passkey-spark-progress')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
  });

  it('shows no confirmed figures when Try again of a failed confirmed send of a lookup fails before a new yes', async () => {
    const sending = lookupConfirming();
    const request = (sending as { request: object }).request;
    const view = await show(withLookups(spark(sending)), payLink);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    const failedAs = (code: string) =>
      withLookups(spark({ stage: 'failed', request, clientRequestId: ID, code } as unknown as Sending));
    rerender(view, failedAs('spark-lnurl-unreachable'), payLink);
    expect(screen.getByTestId('passkey-spark-merchant-ended')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(actions.retrySend).toHaveBeenCalledTimes(1);
    // The retry failed while it was prepared: no figure of the earlier confirmation stands.
    rerender(view, failedAs('spark-prepare-failed'), payLink);
    expect(screen.queryByTestId('passkey-spark-merchant-ended')).not.toBeInTheDocument();
    expect(screen.queryByText('21012 sats')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_SEND_FAILED);
  });

  it("keeps the place of a renewal's notice after the yes of a send of a lookup", async () => {
    const sending = {
      ...confirming({ lnurl: shown, renewals: 1 }),
      request: { lookupId: 'lookup-1', scanned: 'scanned text' },
    } as Sending;
    const request = (sending as { request: object }).request;
    const view = await show(withLookups(spark(sending)), payLink);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    rerender(view, withLookups(spark({ stage: 'signing', request, clientRequestId: ID } as Sending)), payLink);
    const place = within(screen.getByTestId('passkey-spark-merchant-paying')).getByTestId(
      'passkey-spark-send-renewed-place',
    );
    expect(place).toHaveTextContent(SPARK_SEND_RENEWED);
    expect(place).toHaveAttribute('aria-hidden', 'true');
    expect(place).toHaveClass('invisible');
  });

  it('shows no sats of the old lookup while a new invoice is got', async () => {
    const view = await show(withLookups(spark()), payLink);
    const { onInvoice } = mockLookupView.mock.calls[mockLookupView.mock.calls.length - 1][0];
    act(() => onInvoice({ id: 'lookup-1', status: 'invoice' }, 1000));
    rerender(view, withLookups(spark(lookupConfirming({ expiresAt: '2026-12-01T10:00:00.000Z' }))), payLink);
    fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_RENEW }));
    expect(screen.getByTestId('passkey-spark-send-renewing')).toBeInTheDocument();
    expect(row('Amount (sats)').querySelector('dd')?.textContent).not.toMatch(/\d/);
  });

  it('asks no value of the swap while a new invoice is got instead of the confirm step', async () => {
    const load = jest.fn().mockResolvedValue({ value: '4.00', testValue: false });
    const sending = lookupConfirming({ expiresAt: '2026-12-01T10:00:00.000Z' }) as Sending & { prepared: object };
    await show(
      withLookups(spark({ ...sending, prepared: { ...sending.prepared, swapSats: 5000 } } as Sending)),
      payLink,
      { currency: 'CHF', load },
    );
    fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_RENEW }));
    expect(screen.getByTestId('passkey-spark-send-renewing')).toBeInTheDocument();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(load).not.toHaveBeenCalled();
  });

  it('keeps the sats the lookup asked for while the payment of its invoice is prepared, for that lookup only', async () => {
    const view = await show(withLookups(spark()), payLink);
    const { onInvoice } = mockLookupView.mock.calls[mockLookupView.mock.calls.length - 1][0];
    act(() => onInvoice({ id: 'lookup-1', status: 'invoice' }, 1000));
    // The send request names the lookup alone: the sats are only shown.
    expect(actions.send).toHaveBeenCalledWith({ lookupId: 'lookup-1', scanned: 'scanned text' });
    const preparing = (lookupId: string) =>
      withLookups(spark({ stage: 'preparing', request: { lookupId, scanned: 'scanned text' } } as Sending));
    rerender(view, preparing('lookup-1'), payLink);
    expect(row('Amount (sats)')).toHaveTextContent('1000 sats');
    rerender(view, preparing('lookup-2'), payLink);
    expect(row('Amount (sats)').querySelector('dd')?.textContent).not.toMatch(/\d/);
  });

  it.each(['SparkInvoiceExpired', 'spark-lnurl-mismatch'])(
    'gets a new invoice of the same target after a send of a lookup ended with %s',
    async (code) => {
      const failedLookup = {
        stage: 'failed',
        request: { lookupId: 'lookup-1', scanned: 'scanned text' },
        code,
      } as unknown as Sending;
      const view = await show(withLookups(spark(failedLookup)), payLink);
      expect(screen.getByTestId('passkey-spark-send-failed')).toHaveAttribute('data-code', code);
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      actions.resetSend.mockClear();

      fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_RENEW }));
      expect(actions.resetSend).toHaveBeenCalledTimes(1);
      expect(actions.send).not.toHaveBeenCalled();

      // The send is idle again: the lookup renews the earlier one, and wallet-api compares the amounts.
      rerender(view, withLookups(spark()), payLink);
      expect(screen.getByTestId('lookup')).toHaveTextContent('scanned text|lookup-1');
      expect(mockLookupView).toHaveBeenLastCalledWith(expect.objectContaining({ renew: 'lookup-1' }));
    },
  );

  it('offers no new invoice for another failure of a send of a lookup, nor for a send of an invoice', async () => {
    const view = await show(
      withLookups(
        spark({ stage: 'failed', request: { lookupId: 'lookup-1' }, code: 'LnurlLookupFailed' } as unknown as Sending),
      ),
      payLink,
    );
    expect(screen.queryByRole('button', { name: SPARK_LOOKUP_RENEW })).not.toBeInTheDocument();

    rerender(
      view,
      withLookups(
        spark({ stage: 'failed', request: { destination: INVOICE }, code: 'SparkInvoiceExpired' } as Sending),
      ),
      invoice,
    );
    expect(screen.queryByRole('button', { name: SPARK_LOOKUP_RENEW })).not.toBeInTheDocument();
    expect(SPARK_LOOKUP_RENEW_CODES).toEqual(['SparkInvoiceExpired', 'spark-lnurl-mismatch']);
  });

  it("says in the wallet's sentence why the device refused the invoice of a lookup", async () => {
    await show(
      withLookups(
        spark({
          stage: 'failed',
          request: { lookupId: 'lookup-1' },
          code: 'spark-lnurl-mismatch',
        } as unknown as Sending),
      ),
      payLink,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_LNURL_MISMATCH);
    expect(screen.getByRole('alert')).not.toHaveTextContent('spark-lnurl-mismatch');
  });

  // OpenCryptoPay: wallet-api made the lookup of the payment before this view opened.
  describe('with a lookup that is already there', () => {
    const onRenew = jest.fn();
    const viewOf = (state: PasskeySpark) => {
      mockUsePasskeySpark.mockReturnValue(holding(withLookups(state), payLink));
      return (
        <PasskeySparkSend
          destination={payLink}
          currency="CHF"
          networks={networks}
          lookup={{ id: 'lookup-1', onRenew }}
          onBack={onBack}
          onDone={onDone}
        />
      );
    };

    it('pays its invoice at once with the scanned text, and looks nothing up', async () => {
      const view = render(viewOf(spark()));
      await act(async () => undefined);
      expect(actions.send).toHaveBeenCalledTimes(1);
      expect(actions.send).toHaveBeenCalledWith({ lookupId: 'lookup-1', scanned: 'scanned text' });
      expect(screen.getByTestId('passkey-spark-send-starting')).toBeInTheDocument();
      view.rerender(viewOf(spark()));
      expect(actions.send).toHaveBeenCalledTimes(1);
      expect(mockLookupView).not.toHaveBeenCalled();
    });

    it('names the receiver of the link from the start and while the payment is prepared, and ends it when left', async () => {
      const view = render(viewOf(spark()));
      // A scan to pay from its first picture: the merchant of the invoice is not checked yet.
      expect(screen.getByTestId('passkey-spark-merchant-unknown')).toBeInTheDocument();
      expect(row('To')).toHaveTextContent(LINK);
      await act(async () => undefined);
      const request = { lookupId: 'lookup-1', scanned: 'scanned text' };
      view.rerender(viewOf(spark({ stage: 'preparing', request } as unknown as Sending)));
      expect(screen.getByTestId('passkey-spark-send-preparing')).toBeInTheDocument();
      expect(row('To')).toHaveTextContent(LINK);
      expect(actions.cancelSend).not.toHaveBeenCalled();
      view.unmount();
      await act(async () => undefined);
      expect(actions.cancelSend).toHaveBeenCalledTimes(1);
      expect(actions.send).toHaveBeenCalledTimes(1);
    });

    it('asks for a new offer, not for a new lookup, once the invoice ran out at the confirm step', async () => {
      const view = render(viewOf(spark(lookupConfirming({ expiresAt: '2026-12-01T10:00:00.000Z' }))));
      await act(async () => undefined);
      fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_RENEW }));
      expect(actions.declineSend).toHaveBeenCalledTimes(1);
      expect(onRenew).not.toHaveBeenCalled();
      const request = { lookupId: 'lookup-1', scanned: 'scanned text' };
      view.rerender(viewOf(spark({ stage: 'failed', request, code: 'spark-send-declined' } as unknown as Sending)));
      expect(onRenew).toHaveBeenCalledTimes(1);
      expect(mockLookupView).not.toHaveBeenCalled();
    });

    it('asks for a new offer after the send ended because the invoice ran out', async () => {
      const request = { lookupId: 'lookup-1', scanned: 'scanned text' };
      render(viewOf(spark({ stage: 'failed', request, code: 'SparkInvoiceExpired' } as unknown as Sending)));
      await act(async () => undefined);
      actions.resetSend.mockClear();
      fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_RENEW }));
      expect(actions.resetSend).toHaveBeenCalledTimes(1);
      expect(onRenew).toHaveBeenCalledTimes(1);
    });
  });
});

// Owner decision D2, reversed flow: a Lightning address or an LNURL-pay of a third-party server (`resolver` `device`)
// is fetched by the device itself, and the send pays exactly the invoice it fetched (`lnurlInvoice`).
describe('PasskeySparkSend: scan to pay of a third-party server, fetched by the device', () => {
  const address: WalletDestination = {
    kind: 'lightningAddress',
    family: 'spark',
    normalized: 'https://pay.example.com/.well-known/lnurlp/alice',
    resolver: 'device',
    address: 'alice@pay.example.com',
  } as WalletDestination;
  const deviceLnurl = { payRequest: jest.fn(), invoice: jest.fn() };
  const lookups = { createLnurlLookup: jest.fn(), getLnurlLookup: jest.fn(), renewLnurlLookup: jest.fn() };
  const fetched = {
    kind: 'lightningAddress',
    address: 'alice@pay.example.com',
    link: 'https://pay.example.com/.well-known/lnurlp/alice',
    host: 'pay.example.com',
    metadata: '[["text/plain","Coffee for Alice"]]',
    bolt11: INVOICE.toUpperCase(),
    amountSats: 21000,
  };
  const shown = {
    lookupId: '',
    kind: 'lightningAddress',
    address: 'alice@pay.example.com',
    description: 'Coffee for Alice',
    merchant: null,
    fiat: null,
    host: 'pay.example.com',
    amountSats: 21000,
    paymentHash: 'ab'.repeat(32),
    expiresAt: '2099-01-01T00:00:00.000Z',
  };

  function withDevice(state: PasskeySpark, withLookupRoutes = true): PasskeySpark {
    return {
      ...(state as Extract<PasskeySpark, { status: 'open' }>),
      deviceLnurl,
      ...(withLookupRoutes ? { lookups } : {}),
    } as PasskeySpark;
  }

  const deviceConfirming = (patch: Record<string, unknown> = {}): Sending =>
    ({ ...confirming({ lnurl: { ...shown, ...patch } }), request: { lnurlInvoice: fetched } }) as Sending;

  // The view with the send of the invoice the device fetched for its own scan.
  async function showOwn(sending: Sending): Promise<ReturnType<typeof render>> {
    const view = await show(withDevice(spark()), address);
    const { onInvoice } = mockDeviceView.mock.calls[mockDeviceView.mock.calls.length - 1][0];
    act(() => onInvoice(fetched));
    rerender(view, withDevice(spark(sending)), address);
    return view;
  }

  beforeEach(() => {
    mockDeviceView.mockClear();
    mockLookupView.mockClear();
  });

  it('hands the checked text to the device and pays exactly the invoice it fetched, without a lookup', async () => {
    await show(withDevice(spark()), address);
    expect(screen.getByTestId('device-lnurl')).toHaveTextContent('scanned text');
    expect(mockLookupView).not.toHaveBeenCalled();
    expect(mockDeviceView).toHaveBeenLastCalledWith(
      expect.objectContaining({ input: 'scanned text', lnurl: deviceLnurl }),
    );
    const { onInvoice, onBack: leave } = mockDeviceView.mock.calls[mockDeviceView.mock.calls.length - 1][0];
    act(() => onInvoice(fetched));
    expect(actions.send).toHaveBeenCalledTimes(1);
    expect(actions.send).toHaveBeenCalledWith({ lnurlInvoice: fetched });
    expect(lookups.createLnurlLookup).not.toHaveBeenCalled();
    actions.resetSend.mockClear();
    act(() => leave());
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  // Finding #1: the path follows the device's own read of the scanned text, never wallet-api's `resolver`.
  it("fetches a third-party server itself even when wallet-api names it a lookup, by the device's read", async () => {
    mockBind.mockReturnValue({
      paid: { kind: 'lightningAddress', url: address.normalized, address: 'alice@pay.example.com', resolver: 'device' },
    });
    await show(withDevice(spark()), { ...address, resolver: 'service' } as WalletDestination);
    expect(screen.getByTestId('device-lnurl')).toBeInTheDocument();
    expect(mockLookupView).not.toHaveBeenCalled();
  });

  it("asks the DFX API in a lookup even when wallet-api names it the device's, by the device's read", async () => {
    mockBind.mockReturnValue({
      paid: {
        kind: 'lightningAddress',
        url: address.normalized,
        address: 'alice@pay.example.com',
        resolver: 'service',
      },
    });
    await show(withDevice(spark()), address);
    expect(screen.queryByTestId('device-lnurl')).not.toBeInTheDocument();
    expect(mockLookupView).toHaveBeenCalled();
  });

  it("fetches nothing without the device's requests, and needs no lookup routes", async () => {
    await show(spark(), address);
    expect(screen.queryByTestId('device-lnurl')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-send-off')).toBeInTheDocument();
    const view = await show(withDevice(spark(), false), address);
    expect(view.getAllByTestId('device-lnurl')).toHaveLength(1);
  });

  it('confirms it on the merchant confirmation and names the receiver until it is paid', async () => {
    const view = await showOwn(deviceConfirming());
    expect(screen.getByTestId('passkey-spark-merchant')).toHaveTextContent('Coffee for Alice');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(actions.confirmSend).toHaveBeenCalledTimes(1);
    rerender(view, withDevice(spark({ stage: 'signing', request: { lnurlInvoice: fetched } } as Sending)), address);
    expect(screen.getByTestId('passkey-spark-send-sending')).toHaveTextContent('Paying Coffee for Alice…');
    rerender(view, withDevice(spark({ ...done('published'), request: { lnurlInvoice: fetched } } as Sending)), address);
    expect(screen.getByTestId('passkey-spark-merchant-paid')).toHaveTextContent('Paid to Coffee for Alice');
  });

  it('names no receiver for the send of another invoice or of a lookup', async () => {
    const view = await showOwn(deviceConfirming());
    const other = { ...fetched, bolt11: `lnbcrt1other${'q'.repeat(20)}` };
    rerender(view, withDevice(spark({ ...done('published'), request: { lnurlInvoice: other } } as Sending)), address);
    expect(screen.queryByTestId('passkey-spark-merchant-paid')).not.toBeInTheDocument();
    rerender(view, withDevice(spark({ ...done('published'), request: { lookupId: 'lookup-1' } } as Sending)), address);
    expect(screen.queryByTestId('passkey-spark-merchant-paid')).not.toBeInTheDocument();
    rerender(view, withDevice(spark({ ...done('published'), request: { destination: INVOICE } } as Sending)), address);
    expect(screen.queryByTestId('passkey-spark-merchant-paid')).not.toBeInTheDocument();
  });

  it('does not confirm a send of a fetched invoice whose package names nothing the device checked', async () => {
    await showOwn({ ...confirming({ lnurl: null }), request: { lnurlInvoice: fetched } } as Sending);
    expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_ERROR_LNURL_MISMATCH);
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeDisabled();
  });

  it('fetches a new invoice for a run-out one of the merchant confirmation', async () => {
    const view = await showOwn(deviceConfirming({ expiresAt: '2026-12-01T10:00:00.000Z' }));
    actions.resetSend.mockClear();
    fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_RENEW }));
    expect(actions.declineSend).toHaveBeenCalledTimes(1);
    act(() =>
      rerender(
        view,
        withDevice(
          spark({ stage: 'failed', code: 'spark-send-declined', request: { lnurlInvoice: fetched } } as Sending),
        ),
        address,
      ),
    );
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    const before = mockDeviceView.mock.calls.length;
    rerender(view, withDevice(spark()), address);
    expect(screen.getByTestId('device-lnurl')).toBeInTheDocument();
    expect(mockDeviceView.mock.calls.length).toBeGreaterThan(before);
    expect(mockLookupView).not.toHaveBeenCalled();
  });

  it.each(['SparkInvoiceExpired', 'spark-lnurl-mismatch'])(
    'fetches a new invoice after a send of a fetched invoice ended with %s',
    async (code) => {
      const view = await showOwn({ stage: 'failed', request: { lnurlInvoice: fetched }, code } as unknown as Sending);
      actions.resetSend.mockClear();
      fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_RENEW }));
      expect(actions.resetSend).toHaveBeenCalledTimes(1);
      rerender(view, withDevice(spark()), address);
      expect(screen.getByTestId('device-lnurl')).toBeInTheDocument();
      expect(mockLookupView).not.toHaveBeenCalled();
    },
  );

  it('matches a send to the confirmed receiver by its lookup or by exactly its fetched invoice', () => {
    const lookupShown = { shown: { ...shown, lookupId: 'lookup-1' }, invoice: INVOICE };
    const deviceShown = { shown, invoice: INVOICE };
    expect(sparkSendOfShown({ lookupId: 'lookup-1' }, lookupShown)).toBe(true);
    expect(sparkSendOfShown({ lookupId: 'lookup-2' }, lookupShown)).toBe(false);
    expect(sparkSendOfShown({ lnurlInvoice: { bolt11: ` lightning:${INVOICE.toUpperCase()} ` } }, deviceShown)).toBe(
      true,
    );
    expect(sparkSendOfShown({ lnurlInvoice: { bolt11: 'lnbcrt1other' } }, deviceShown)).toBe(false);
    expect(sparkSendOfShown({ lookupId: '' }, deviceShown)).toBe(false);
    expect(sparkSendOfShown(undefined, deviceShown)).toBe(false);
  });
});

// A send of an earlier scanned code that is still on its way (signed, being published) when the view of another code
// opens: it is neither declined nor cleared, the view says that it is on its way, shows nothing of its code and then
// how it ended.
describe('PasskeySparkSend: a send of an earlier code on its way', () => {
  const other = `lnbcrt100u1p${'z'.repeat(120)}`;
  const earlierDone = (outcome: string, patch: Record<string, unknown> = {}): Sending =>
    ({ ...(done(outcome, patch) as object), request: { destination: other } }) as unknown as Sending;

  it.each(['verifying', 'swapping', 'signing', 'following'])(
    'says that it is on its way while %s, without declining or clearing it, and shows nothing of it',
    async (stage) => {
      await show(spark({ stage, request: { destination: other } } as Sending), invoice);

      expect(screen.getByTestId('passkey-spark-send-earlier-on-way')).toHaveTextContent(SPARK_SEND_EARLIER_ON_WAY);
      expect(screen.queryByText(SPARK_SEND_EARLIER)).not.toBeInTheDocument();
      expect(screen.queryByText(other)).not.toBeInTheDocument();
      expect(actions.declineSend).not.toHaveBeenCalled();
      // A send on its way is a confirmed one: not even the clean start of the view asks to clear it.
      expect(actions.resetSend).not.toHaveBeenCalled();
    },
  );

  it('says that one not confirmed yet is being closed while it is prepared', async () => {
    await show(spark({ stage: 'preparing', request: { destination: other } } as Sending), invoice);
    expect(screen.getByTestId('passkey-spark-send-earlier')).toHaveTextContent(SPARK_SEND_EARLIER);
    expect(screen.queryByText(SPARK_SEND_EARLIER_ON_WAY)).not.toBeInTheDocument();
  });

  it('clears one that ended before this view saw it on its way, as before', async () => {
    await show(spark(earlierDone('published')), invoice);
    expect(screen.getByTestId('passkey-spark-send-earlier')).toHaveTextContent(SPARK_SEND_EARLIER);
    // The clean start of the view and the clearing of the ended send.
    expect(actions.resetSend).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['published', {}, SPARK_SEND_EARLIER_SENT],
    ['failed', { errorCode: 'expired' }, 'The payment failed. Nothing was sent.'],
    ['refused', {}, 'The payment was refused. Nothing was sent.'],
    ['unknown', {}, SPARK_SEND_UNKNOWN],
  ])('shows how it ended (%s) once it ends, and goes on with this code on Continue', async (outcome, patch, text) => {
    const view = await show(spark({ stage: 'signing', request: { destination: other } } as Sending), invoice);
    rerender(view, spark(earlierDone(outcome, patch)), invoice);
    await act(async () => undefined);

    const ended = screen.getByTestId('passkey-spark-send-earlier-end');
    expect(ended).toHaveAttribute('data-outcome', outcome);
    expect(ended).toHaveTextContent(text);
    if (outcome === 'failed') expect(ended).toHaveTextContent(PASSKEY_ERROR_INVOICE_EXPIRED);
    expect(ended).not.toHaveTextContent(other);
    // Not cleared unseen: not even the clean start of the view clears a confirmed send.
    expect(actions.resetSend).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows the amounts wallet-api stored with a paid one, and none it did not store', async () => {
    const view = await show(spark({ stage: 'following', request: { destination: other } } as Sending), invoice);
    rerender(view, spark(earlierDone('published', { amountSat: null, feeSat: null })), invoice);
    await act(async () => undefined);
    const ended = screen.getByTestId('passkey-spark-send-earlier-end');
    expect(ended).toHaveTextContent(SPARK_SEND_EARLIER_SENT);
    expect(within(ended).queryByText('Amount', { selector: 'dt' })).not.toBeInTheDocument();

    rerender(view, spark(earlierDone('published')), invoice);
    expect(
      within(screen.getByTestId('passkey-spark-send-earlier-end')).getByText('Network fee', { selector: 'dt' }),
    ).toBeTruthy();
  });

  it('shows the sentence of a failure, offers no Try again of it, and leaves by Back', async () => {
    const view = await show(spark({ stage: 'signing', request: { destination: other } } as Sending), invoice);
    rerender(
      view,
      spark({
        stage: 'failed',
        request: { destination: other },
        code: 'PricesNotSynced',
        userMessage: 'Prices are not available right now.',
        retryable: true,
      } as Sending),
      invoice,
    );
    await act(async () => undefined);

    const ended = screen.getByTestId('passkey-spark-send-earlier-end');
    expect(ended).toHaveAttribute('data-outcome', 'error');
    expect(within(ended).getByRole('alert')).toHaveTextContent(SPARK_SEND_FAILED);
    expect(within(ended).getByRole('alert')).toHaveTextContent('Prices are not available right now.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(actions.retrySend).not.toHaveBeenCalled();
  });

  // R1: a send the user confirmed in the view of its own code that ended before any view saw it on its way.
  it('shows the end of a send confirmed in an earlier view that ended before this view saw it', async () => {
    const sent = earlierDone('published');
    markSparkSendConfirmed(sent);
    await show(spark(sent), invoice);

    expect(screen.queryByTestId('passkey-spark-send-earlier')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-send-earlier-end')).toHaveAttribute('data-outcome', 'published');
    expect(actions.resetSend).not.toHaveBeenCalled();
    // Seen only once its end was shown and left.
    expect(sparkSendConfirmed(sent)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(sparkSendConfirmed(sent)).toBe(false);
  });

  it('marks the confirming click of a view, so the view of another code shows how that send ended', async () => {
    const request = { destination: other };
    const confirming = spark({
      stage: 'confirming',
      request,
      prepared: prepared({ clientRequestId: 'confirmed-in-view', destination: { kind: 'bolt11', invoice: other } }),
      passkeyRequired: false,
    } as unknown as Sending);
    await show(confirming, { ...invoice, normalized: other });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(actions.confirmSend).toHaveBeenCalledTimes(1);
    expect(sparkSendConfirmed({ stage: 'failed', request: { clientRequestId: 'confirmed-in-view' } })).toBe(true);
    expect(sparkSendConfirmed({ stage: 'done', request })).toBe(true);
  });

  it('knows a confirmed send by its request or its request id, and nothing without either', () => {
    markSparkSendConfirmed({ stage: 'signing', clientRequestId: 'id-of-stage' });
    expect(sparkSendConfirmed({ stage: 'done', request: { clientRequestId: 'id-of-stage' } })).toBe(true);
    expect(sparkSendConfirmed({ stage: 'failed', clientRequestId: 'id-of-stage' })).toBe(true);
    markSparkSendConfirmed({ stage: 'idle' });
    expect(sparkSendConfirmed({ stage: 'idle' })).toBe(false);
    expect(sparkSendConfirmed({ stage: 'failed', request: { clientRequestId: '' } })).toBe(false);
  });

  // R1-1: a send that went back to a confirm step after an earlier yes (the same request id) is no confirmed one: the
  // view of another code declines it and says that it is being closed.
  it('declines an earlier send back at a confirm step, also when the same request was confirmed before', async () => {
    const request = { destination: other };
    const ended = { stage: 'failed', request: { ...request, clientRequestId: 'x-1' }, code: 'spark-signer-timeout' };
    markSparkSendConfirmed(ended);
    expect(sparkSendConfirmed(ended)).toBe(true);
    await show(
      spark({
        stage: 'confirming',
        request,
        prepared: prepared({ clientRequestId: 'x-1', destination: { kind: 'bolt11', invoice: other } }),
        passkeyRequired: false,
      } as unknown as Sending),
      invoice,
    );

    expect(actions.declineSend).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('passkey-spark-send-earlier')).toHaveTextContent(SPARK_SEND_EARLIER);
    expect(screen.queryByTestId('passkey-spark-send-earlier-on-way')).not.toBeInTheDocument();
    // Its request id is no confirmed one any more.
    expect(sparkSendConfirmed({ stage: 'failed', clientRequestId: 'x-1' })).toBe(false);
  });

  it('asks no value of the swap of an earlier send at its confirm step, which this view does not show', async () => {
    const load = jest.fn().mockResolvedValue({ value: '4.00', testValue: false });
    await show(
      spark({
        stage: 'confirming',
        request: { destination: other },
        prepared: prepared({ swapSats: 5000, destination: { kind: 'bolt11', invoice: other } }),
        passkeyRequired: false,
      } as unknown as Sending),
      invoice,
      { currency: 'CHF', load },
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(screen.getByTestId('passkey-spark-send-earlier')).toBeInTheDocument();
    expect(load).not.toHaveBeenCalled();
  });

  it('keeps a send confirmed at the confirm step the yes was given to', async () => {
    const confirming = {
      stage: 'confirming',
      request: { destination: other },
      prepared: prepared({ clientRequestId: 'x-2' }),
    };
    markSparkSendConfirmed(confirming);
    expect(sparkSendUnconfirmed(confirming)).toBe(false);
    await show(spark(confirming as unknown as Sending), invoice);
    expect(actions.declineSend).not.toHaveBeenCalled();
    expect(screen.getByTestId('passkey-spark-send-earlier-on-way')).toBeInTheDocument();
  });

  it.each(['spark-send-declined', 'user-declined', 'passkey-declined', 'confirmation-cancelled', 'ceremony-cancelled'])(
    'clears an earlier send that ended %s as one that was never confirmed',
    async (code) => {
      const ended = { stage: 'failed', request: { destination: other, clientRequestId: `y-${code}` }, code };
      markSparkSendConfirmed(ended);
      expect(sparkSendUnconfirmed(ended)).toBe(true);
      await show(spark(ended as unknown as Sending), invoice);
      expect(screen.queryByTestId('passkey-spark-send-earlier-end')).not.toBeInTheDocument();
      expect(sparkSendConfirmed(ended)).toBe(false);
      // The clean start of the view and the clearing of the ended send.
      expect(actions.resetSend).toHaveBeenCalledTimes(2);
    },
  );

  // R2: an earlier payment followed on its way that wallet-api ended for a new confirmation is never started again here.
  it('never starts an earlier payment again that wallet-api ended for a new confirmation, and shows that', async () => {
    const view = await show(spark({ stage: 'signing', request: { destination: other } } as Sending), invoice);
    rerender(
      view,
      spark({
        stage: 'failed',
        request: { destination: other },
        code: 'transaction-confirmation-restart',
      } as Sending),
      invoice,
    );
    await act(async () => undefined);

    const ended = screen.getByTestId('passkey-spark-send-earlier-end');
    expect(ended).toHaveAttribute('data-outcome', 'restart');
    expect(within(ended).getByRole('alert')).toHaveTextContent('The payment failed. Nothing was sent.');
    expect(ended).toHaveTextContent(SPARK_SEND_EARLIER_RESTART);
    expect(screen.queryByTestId('passkey-spark-send-restart')).not.toBeInTheDocument();
    expect(actions.retrySend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(actions.resetSend).toHaveBeenCalledTimes(1);
    expect(actions.retrySend).not.toHaveBeenCalled();
  });
});

// One steady screen from the first known fact to the end: the payment keeps its place, a fact not known yet is a grey
// bar of the same height, and the progress stands where the confirm button sits.
describe('PasskeySparkSend: the steady screen of a payment', () => {
  const OTHER = `lnbcrt5u1p${'z'.repeat(120)}`;
  // The terms of the confirm step of an invoice with an amount, in their order.
  const CONFIRM_TERMS = ['To', 'Amount', 'Network fee', 'Total', 'Expires', 'Offer valid until'];

  function terms(): (string | null)[] {
    return Array.from(document.querySelectorAll('dt')).map((term) => term.textContent);
  }

  function later(ms: number): void {
    act(() => {
      jest.advanceTimersByTime(ms);
    });
  }

  function unknown(label: string): void {
    expect(within(row(label)).getByTestId('passkey-spark-unknown')).toBeInTheDocument();
    expect(row(label).querySelector('dd')?.textContent).not.toMatch(/\d/);
  }

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows the receiver and the amount of the invoice while it prepares, the rest of the confirm step as grey bars', async () => {
    const view = await show(spark(), invoice);
    rerender(view, spark({ stage: 'preparing', request: { destination: INVOICE } } as Sending), invoice);

    expect(terms()).toEqual(CONFIRM_TERMS);
    expect(row('To')).toHaveTextContent(INVOICE);
    expect(row('Amount')).toHaveTextContent('21000 sats');
    expect(row('Expires')).toHaveTextContent(when('2026-12-01T11:00:00.000Z'));
    unknown('Network fee');
    unknown('Total');
    unknown('Offer valid until');
    expect(screen.getByTestId('passkey-spark-payment-total')).not.toHaveTextContent(/\d/);
    // The progress in the place of the button, announced; the button comes with the prepared payment.
    expect(screen.getByRole('status')).toBe(screen.getByTestId('passkey-spark-send-preparing'));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows a fiat amount as it was entered while it prepares, its sats and the price as not known yet: the app converts nothing', async () => {
    await show(
      spark({
        stage: 'checking',
        request: { destination: INVOICE, amountFiat: { amount: '10.50', currency: 'chf' } },
      } as Sending),
      openInvoice,
    );
    expect(terms()).toEqual([
      'To',
      'Amount',
      'Network fee',
      'Total',
      'Amount you entered',
      'Price of 1 BTC',
      'Offer valid until',
    ]);
    expect(row('Amount you entered')).toHaveTextContent('10.50 CHF');
    unknown('Amount');
    unknown('Price of 1 BTC');
  });

  it('shows an amount entered in sats while it prepares a payment whose code names none', async () => {
    await show(
      spark({ stage: 'preparing', request: { destination: SPARK_ADDRESS, amountSats: 5000 } } as Sending),
      address,
    );
    expect(row('Amount')).toHaveTextContent('5000 sats');
    unknown('Network fee');
    unknown('Total');
  });

  it('shows the amount of the invoice the device fetched and checked while its payment is prepared', async () => {
    await show(
      spark({ stage: 'preparing', request: { lnurlInvoice: { bolt11: INVOICE, amountSats: 1200 } } } as Sending),
    );
    expect(row('Amount (sats)')).toHaveTextContent('1200 sats');
    unknown('Network fee');
    unknown('Total');
    expect(screen.getByTestId('passkey-spark-merchant-unknown')).toBeInTheDocument();
  });

  it('names the receiver the device read from the scanned code while the request names none yet', async () => {
    const view = await show(spark(), invoice);
    rerender(view, spark({ stage: 'checking' } as Sending), invoice);
    expect(row('To')).toHaveTextContent(INVOICE);
  });

  it('names no receiver while it checks a payment without a code of this view', async () => {
    await show(spark({ stage: 'checking' } as Sending));
    unknown('To');
  });

  it('names neither receiver nor amount of a scanned code that does not bind to the answer: no payment of it runs', async () => {
    mockBind.mockImplementation(() => {
      throw new Error('another destination');
    });
    await show(spark({ stage: 'checking' } as Sending), invoice);
    unknown('To');
    unknown('Amount');
    expect(actions.sendDestination).not.toHaveBeenCalled();
  });

  it('keeps the confirmed leaf swap in place after the yes', async () => {
    const sending = confirming({ swapSats: 5000 });
    const request = (sending as { request: object }).request;
    const view = await show(spark(sending), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    rerender(view, spark({ stage: 'swapping', request, clientRequestId: ID } as Sending), invoice);
    expect(row('Exchanged first')).toHaveTextContent('5000 sats');
    expect(screen.getByTestId('passkey-spark-send-swap-limit')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-send-swapping').textContent).toBe(SPARK_SWAPPING);
  });

  it('keeps the value of the leaf swap the user saw after the yes, without asking wallet-api again', async () => {
    const load = jest.fn().mockResolvedValue({ value: '4.00', testValue: false });
    const fiat: SendFiat = { currency: 'CHF', load };
    const sending = confirming({ swapSats: 5000 });
    const request = (sending as { request: object }).request;
    const view = await show(spark(sending), invoice, fiat);
    later(FIAT_VALUE_DEBOUNCE_MS);
    await act(async () => undefined);
    expect(screen.getByTestId('passkey-spark-send-swap-fiat')).toHaveTextContent('4.00');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    mockUsePasskeySpark.mockReturnValue(
      holding(spark({ stage: 'swapping', request, clientRequestId: ID } as Sending), invoice),
    );
    view.rerender(
      inPage(
        <PasskeySparkSend
          destination={invoice}
          currency="CHF"
          fiat={fiat}
          networks={networks}
          onBack={onBack}
          onDone={onDone}
        />,
      ),
    );
    expect(screen.getByTestId('passkey-spark-send-swap-fiat')).toHaveTextContent('4.00');
    later(FIAT_VALUE_DEBOUNCE_MS);
    await act(async () => undefined);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps the currency of the leaf swap value the user saw when the display currency changes after the yes', async () => {
    const load = jest.fn().mockResolvedValue({ value: '4.00', testValue: false });
    const sending = confirming({ swapSats: 5000 });
    const request = (sending as { request: object }).request;
    const view = await show(spark(sending), invoice, { currency: 'CHF', load });
    later(FIAT_VALUE_DEBOUNCE_MS);
    await act(async () => undefined);
    const atClick = screen.getByTestId('passkey-spark-send-swap-fiat').textContent;
    expect(atClick).toContain('CHF');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    mockUsePasskeySpark.mockReturnValue(
      holding(spark({ stage: 'swapping', request, clientRequestId: ID } as Sending), invoice),
    );
    view.rerender(
      inPage(
        <PasskeySparkSend
          destination={invoice}
          currency="EUR"
          fiat={{ currency: 'EUR', load }}
          networks={networks}
          onBack={onBack}
          onDone={onDone}
        />,
      ),
    );
    expect(screen.getByTestId('passkey-spark-send-swap-fiat').textContent).toBe(atClick);
  });

  it('shows no value of the leaf swap after the yes when the confirm step showed none at the click', async () => {
    let answer!: (value: { value: string; testValue: boolean }) => void;
    const load = jest.fn(() => new Promise((resolve) => (answer = resolve)));
    const fiat: SendFiat = { currency: 'CHF', load };
    const sending = confirming({ swapSats: 5000 });
    const request = (sending as { request: object }).request;
    const view = await show(spark(sending), invoice, fiat);
    later(FIAT_VALUE_DEBOUNCE_MS);
    expect(load).toHaveBeenCalledTimes(1);
    // The yes comes before wallet-api's value: the visitor confirmed without an estimate.
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    mockUsePasskeySpark.mockReturnValue(
      holding(spark({ stage: 'swapping', request, clientRequestId: ID } as Sending), invoice),
    );
    view.rerender(
      inPage(
        <PasskeySparkSend
          destination={invoice}
          currency="CHF"
          fiat={fiat}
          networks={networks}
          onBack={onBack}
          onDone={onDone}
        />,
      ),
    );
    await act(async () => answer({ value: '4.00', testValue: false }));
    later(FIAT_VALUE_DEBOUNCE_MS);
    await act(async () => undefined);
    expect(row('Exchanged first')).toHaveTextContent('5000 sats');
    expect(screen.queryByTestId('passkey-spark-send-swap-fiat')).not.toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('says after about ten seconds of preparing that it takes longer than usual and that nothing has been sent', async () => {
    await show(spark({ stage: 'preparing', request: { destination: INVOICE } } as Sending), invoice);
    later(SPARK_WAIT_LONG_MS - 1);
    expect(screen.getByRole('status').textContent).toBe('Preparing the payment…');
    later(1);
    expect(screen.getByRole('status')).toHaveTextContent(`${SPARK_WAIT_LONG} ${SPARK_WAIT_NOTHING_SENT}`);
  });

  it('never says that nothing has been sent while a confirmed payment is prepared again', async () => {
    markSparkSendConfirmed({ clientRequestId: ID });
    await show(
      spark({ stage: 'preparing', request: { destination: INVOICE }, clientRequestId: ID } as Sending),
      invoice,
    );
    later(SPARK_WAIT_LONG_MS);
    expect(screen.getByTestId('passkey-spark-progress-long')).toHaveTextContent(SPARK_WAIT_LONG);
    expect(screen.getByRole('status').textContent).not.toContain(SPARK_WAIT_NOTHING_SENT);
  });

  it('keeps the confirmed payment in place through the passkey, the signature and the final status', async () => {
    const sending = confirming();
    const request = (sending as { request: object }).request;
    const view = await show(spark(sending), invoice);
    expect(terms()).toEqual(CONFIRM_TERMS);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    // The yes runs the package's confirmSend in the click itself.
    const order: string[] = [];
    actions.confirmSend.mockImplementation(() => order.push('confirmSend'));
    document.addEventListener('click', () => order.push('handler returned'), { once: true });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(order).toEqual(['confirmSend', 'handler returned']);
    actions.confirmSend.mockReset();

    for (const [stage, testId, text] of [
      ['verifying', 'passkey-spark-send-verifying', PASSKEY_PROMPT],
      ['swapping', 'passkey-spark-send-swapping', SPARK_SWAPPING],
      ['signing', 'passkey-spark-send-sending', 'Sending…'],
      ['following', 'passkey-spark-send-sending', 'Sending…'],
    ]) {
      rerender(view, spark({ stage, request, clientRequestId: ID } as Sending), invoice);
      expect(terms()).toEqual(CONFIRM_TERMS);
      expect(screen.getByTestId('passkey-spark-payment-total')).toHaveTextContent('21012 sats');
      expect(row('To')).toHaveTextContent(INVOICE);
      expect(row('Amount')).toHaveTextContent('21000 sats');
      expect(row('Network fee')).toHaveTextContent('12 sats');
      expect(row('Total')).toHaveTextContent('21012 sats');
      expect(screen.getByTestId('passkey-spark-send-fee-binding')).toBeInTheDocument();
      // The confirm step said nothing about the passkey above its button, so no place of such a sentence is kept.
      expect(screen.queryByTestId('passkey-spark-send-hint-place')).not.toBeInTheDocument();
      expect(screen.getByRole('status')).toBe(screen.getByTestId(testId));
      expect(screen.getByTestId(testId).textContent).toBe(text);
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    }
    // After the yes the progress never says that nothing has been sent, also when it takes long.
    later(SPARK_WAIT_LONG_MS);
    expect(screen.getByTestId('passkey-spark-progress-long')).toHaveTextContent(SPARK_WAIT_LONG);
    expect(screen.getByRole('status').textContent).not.toContain(SPARK_WAIT_NOTHING_SENT);

    rerender(view, spark(done('published')), invoice);
    expect(screen.getByRole('status')).toHaveTextContent('Payment sent');
    expect(terms()).toEqual(['To', 'Amount', 'Network fee', 'Total']);
    expect(row('Total')).toHaveTextContent('21012 sats');
    expect(screen.getByTestId('passkey-spark-payment-total')).toHaveTextContent('21012 sats');
    expect(screen.queryByTestId('passkey-spark-unknown')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-progress')).not.toBeInTheDocument();
  });

  it('keeps the confirmed figures of the same send across a pause of the session', async () => {
    const sending = confirming();
    const request = (sending as { request: object }).request;
    const view = await show(spark(sending), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    const signing = { stage: 'signing', request, clientRequestId: ID } as Sending;
    rerender(view, spark(signing, 'paused'), invoice);
    expect(screen.getByTestId('passkey-spark-send-off')).toBeInTheDocument();
    rerender(view, spark(signing), invoice);
    expect(row('Total')).toHaveTextContent('21012 sats');
    expect(screen.queryByTestId('passkey-spark-unknown')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toBe(screen.getByTestId('passkey-spark-send-sending'));
  });

  it('keeps the receiver and the confirmed total when Check again follows the same send without its request', async () => {
    const view = await show(spark(confirming()), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    rerender(view, spark(done('unknown')), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(actions.followSend).toHaveBeenCalledWith('send-1');
    // The package follows the send by its id alone.
    rerender(view, spark({ stage: 'following', sendId: 'send-1' } as Sending), invoice);
    expect(row('Total')).toHaveTextContent('21012 sats');
    expect(screen.queryByTestId('passkey-spark-unknown')).not.toBeInTheDocument();
    rerender(view, spark(followed('published')), invoice);
    expect(screen.getByRole('status')).toHaveTextContent('Payment sent');
    expect(row('To')).toHaveTextContent(INVOICE);
    expect(row('Total')).toHaveTextContent('21012 sats');
  });

  it('shows the stored amount and fee without a total when Check again follows a send whose stored figures differ', async () => {
    const view = await show(spark(confirming()), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    const following = { stage: 'following', sendId: 'send-1' } as Sending;
    rerender(view, spark(done('unknown', { amountSat: 20000, feeSat: null })), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    rerender(view, spark(following), invoice);
    expect(row('To')).toHaveTextContent(INVOICE);
    expect(row('Amount')).toHaveTextContent('20000 sats');
    unknown('Network fee');
    unknown('Total');
    expect(screen.queryByText('21012 sats')).not.toBeInTheDocument();
    expect(terms()).toContain('Offer valid until');
    rerender(view, spark(done('unknown', { amountSat: null, feeSat: 15 })), invoice);
    rerender(view, spark(following), invoice);
    unknown('Amount');
    expect(row('Network fee')).toHaveTextContent('15 sats');
    expect(screen.queryByText('21012 sats')).not.toBeInTheDocument();
  });

  it("keeps the place of a renewal's notice after the yes", async () => {
    const sending = confirming({ renewals: 1 });
    const request = (sending as { request: object }).request;
    const view = await show(spark(sending), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    rerender(view, spark({ stage: 'signing', request, clientRequestId: ID } as Sending), invoice);
    const place = within(screen.getByTestId('passkey-spark-send-payment')).getByTestId(
      'passkey-spark-send-renewed-place',
    );
    expect(place).toHaveTextContent(SPARK_SEND_RENEWED);
    expect(place).toHaveAttribute('aria-hidden', 'true');
    expect(place).toHaveClass('invisible');
    expect(screen.getByRole('status')).toBe(screen.getByTestId('passkey-spark-send-sending'));
  });

  it('forgets the confirmed figures when the same send asks for a new confirmation of a renewed offer', async () => {
    const sending = confirming();
    const request = (sending as { request: object }).request;
    const view = await show(spark(sending), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    // The same confirm step drawn again keeps what was confirmed.
    rerender(view, spark(sending), invoice);
    rerender(view, spark({ stage: 'signing', request, clientRequestId: ID } as Sending), invoice);
    expect(row('Total')).toHaveTextContent('21012 sats');
    // A renewed offer of the same send asks again; its refresh then fails before a new yes.
    const renewed = { ...sending, prepared: prepared({ renewals: 1, feeSat: 15, totalSat: 21015 }) } as Sending;
    rerender(view, spark(renewed), invoice);
    rerender(
      view,
      spark({ stage: 'failed', request, clientRequestId: ID, code: 'spark-prepare-failed' } as unknown as Sending),
      invoice,
    );
    expect(screen.queryByTestId('passkey-spark-send-ended')).not.toBeInTheDocument();
    expect(screen.queryByText('21012 sats')).not.toBeInTheDocument();
    expect(screen.queryByText('12 sats')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_SEND_FAILED);
  });

  it('keeps the receiver and the stored figures of a confirmed payment whose result is not known yet', async () => {
    const view = await show(spark(confirming()), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    rerender(view, spark(done('unknown')), invoice);
    const result = screen.getByTestId('passkey-spark-send-done');
    expect(result).toHaveAttribute('data-outcome', 'unknown');
    expect(row('To')).toHaveTextContent(INVOICE);
    expect(row('Amount')).toHaveTextContent('21000 sats');
    expect(row('Network fee')).toHaveTextContent('12 sats');
    expect(row('Total')).toHaveTextContent('21012 sats');
    expect(within(result).getByTestId('passkey-spark-payment-total')).toHaveTextContent('21012 sats');
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_SEND_UNKNOWN);
    expect(screen.getByRole('button', { name: 'Check again' })).toBeInTheDocument();
  });

  it('keeps the receiver and the confirmed figures when a confirmed payment fails, with the notice in place', async () => {
    const sending = confirming();
    const request = (sending as { request: object }).request;
    const view = await show(spark(sending), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    rerender(
      view,
      spark({ stage: 'failed', request, clientRequestId: ID, code: 'spark-swap-changed' } as unknown as Sending),
      invoice,
    );
    const ended = screen.getByTestId('passkey-spark-send-ended');
    expect(row('To')).toHaveTextContent(INVOICE);
    expect(row('Network fee')).toHaveTextContent('12 sats');
    expect(row('Total')).toHaveTextContent('21012 sats');
    expect(within(ended).getByTestId('passkey-spark-payment-total')).toHaveTextContent('21012 sats');
    expect(within(ended).getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-progress')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPARK_NEW_OFFER })).toBeInTheDocument();
  });

  it('shows the confirmed total at the end only while wallet-api stored the confirmed amount and fee', async () => {
    const view = await show(spark(confirming()), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    rerender(view, spark(done('published', { feeSat: 15 })), invoice);
    expect(row('Network fee')).toHaveTextContent('15 sats');
    expect(screen.queryByText('Total', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-payment-total')).not.toBeInTheDocument();
  });

  it('says "Payment sent" only for published: an unpaid end keeps the payment with the reason in its place', async () => {
    const view = await show(spark(confirming()), invoice);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    rerender(view, spark(done('failed')), invoice);
    expect(screen.getByRole('alert')).toHaveTextContent('The payment failed. Nothing was sent.');
    expect(screen.queryByText('Payment sent')).not.toBeInTheDocument();
    expect(row('Total')).toHaveTextContent('21012 sats');
  });

  it('shows the figures of a payment it did not confirm itself as not known yet, and none at the end', async () => {
    const view = await show(spark({ stage: 'following', sendId: 'send-1' } as Sending), invoice);
    expect(terms()).toEqual(['To', 'Amount', 'Network fee', 'Total']);
    unknown('To');
    unknown('Total');
    rerender(view, spark(followed('published')), invoice);
    expect(terms()).toEqual(['Amount', 'Network fee']);
    expect(screen.queryByTestId('passkey-spark-payment-total')).not.toBeInTheDocument();
  });

  it('waits for an earlier payment that was not confirmed in a card, and says that nothing has been sent', async () => {
    await show(spark({ stage: 'preparing', request: { destination: OTHER } } as Sending), invoice);
    const card = screen.getByTestId('passkey-spark-send-earlier-wait');
    expect(within(card).getByRole('status')).toBe(screen.getByTestId('passkey-spark-send-earlier'));
    expect(card).toHaveTextContent(SPARK_SEND_EARLIER_HINT);
    later(SPARK_WAIT_LONG_MS);
    expect(screen.getByRole('status')).toHaveTextContent(`${SPARK_WAIT_LONG} ${SPARK_WAIT_NOTHING_SENT}`);
  });

  it('waits for an earlier payment the user confirmed in a card, and never says that nothing has been sent', async () => {
    await show(spark({ stage: 'signing', request: { destination: OTHER } } as Sending), invoice);
    const card = screen.getByTestId('passkey-spark-send-earlier-wait');
    expect(within(card).getByRole('status')).toBe(screen.getByTestId('passkey-spark-send-earlier-on-way'));
    expect(card).toHaveTextContent(SPARK_SEND_EARLIER_ON_WAY_HINT);
    later(SPARK_WAIT_LONG_MS);
    expect(screen.getByTestId('passkey-spark-progress-long')).toHaveTextContent(SPARK_WAIT_LONG);
    expect(screen.getByRole('status').textContent).not.toContain(SPARK_WAIT_NOTHING_SENT);
  });

  it('shows the payment that is started again after wallet-api asked for the passkey, without saying nothing was sent', async () => {
    await show(
      spark({
        stage: 'failed',
        request: { destination: INVOICE },
        clientRequestId: ID,
        code: 'transaction-confirmation-restart',
      } as Sending),
      invoice,
    );
    expect(screen.getByRole('status')).toBe(screen.getByTestId('passkey-spark-send-restart'));
    expect(row('To')).toHaveTextContent(INVOICE);
    unknown('Network fee');
    later(SPARK_WAIT_LONG_MS);
    expect(screen.getByTestId('passkey-spark-progress-long')).toHaveTextContent(SPARK_WAIT_LONG);
    expect(screen.getByTestId('passkey-spark-progress-long')).not.toHaveTextContent(SPARK_WAIT_NOTHING_SENT);
  });
});
