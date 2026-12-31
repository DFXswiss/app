const mockUsePasskeySpark = jest.fn();
const mockCopy = jest.fn();
let mockIsCopying = false;
// wallet-api's current prices (`GET prices`): no price by default, so the form offers sats only.
const mockGetPrices = jest.fn();

jest.mock('@dfx.swiss/react', () => ({ useWalletApi: () => ({ getPrices: mockGetPrices }) }));

// The scope and the balance row have their own tests (passkey-spark.test.tsx). Here the session only runs or does not.
jest.mock('../components/home/wallet/passkey-spark', () => ({
  usePasskeySpark: () => mockUsePasskeySpark(),
  sparkStatusText: (spark: { status: string; wallet?: { session: { status: string } } }) =>
    spark.wallet?.session.status === 'running' ? undefined : 'not running',
  PasskeySparkBalance: (props: { currency: string }) => (
    <div data-testid="spark-balance" data-currency={props.currency} />
  ),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (_match, key: string) => String(values?.[key])),
  }),
}));
jest.mock('../hooks/clipboard.hook', () => ({
  useClipboard: () => ({ copy: (text?: string) => mockCopy(text), isCopying: mockIsCopying }),
}));
jest.mock('../components/payment/qr-code', () => ({
  QrBasic: ({ data, frame }: { data: string; frame?: boolean }) => (
    <div data-testid="qr" data-value={data} data-frame={String(frame)} />
  ),
}));
// The receive view only takes its tiles and its notice from the transfer panel.
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  RECEIVE_TILE: 'tile',
  TILE_ICON: 'icon',
  ReceiveDeposit: () => null,
  DangerNotice: ({ title, hint }: { title: string; hint?: string }) => (
    <div role="alert">
      <strong>{title}</strong>
      <p>{hint}</p>
    </div>
  ),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import type { PasskeySpark } from '../components/home/wallet/passkey-spark';
import PasskeySparkReceive, {
  invoiceAmount,
  invoiceEntered,
  SPARK_RECEIVE_EXPIRED,
  SPARK_RECEIVE_PAID,
  SPARK_RECEIVE_TEXTS,
  sparkReceiveMethods,
  type SparkReceiveMethod,
} from '../components/home/wallet/passkey-spark-receive';

type Wallet = Extract<PasskeySpark, { status: 'open' }>['wallet'];
type Receiving = Wallet['receiving'];

// Both methods, as wallet-api offers them with the networks Spark and Lightning.
const BOTH: SparkReceiveMethod[] = ['bolt11', 'sparkAddress'];
const INVOICE = `lnbcrt10u1p${'q'.repeat(180)}`;
const SPARK_ADDRESS = `sparkrt1${'p'.repeat(62)}`;

const receive = jest.fn();
const resetReceive = jest.fn();

function spark(receiving: Receiving = { status: 'idle' }, status = 'running'): PasskeySpark {
  return {
    status: 'open',
    wallet: { session: { status, attempt: 0 }, receiving, receive, resetReceive } as unknown as Wallet,
    confirmation: 'passkey',
  };
}

const EXPIRES_AT = '2026-12-01T11:00:00.000Z';
const PAID_AT = '2026-12-01T10:07:30.000Z';
const at = (iso: string): string => new Date(iso).toLocaleString('en-US');

// A receive wallet-api answered, as the package reports it while it follows it: an invoice is unpaid (`paid` false)
// with its expiry until wallet-api stored its payment; a Spark address is not paid once (`paid` null).
function ready(
  method: 'bolt11' | 'sparkAddress',
  patch: Record<string, unknown> = {},
  followed: Record<string, unknown> = {},
): Receiving {
  const paymentRequest = method === 'bolt11' ? INVOICE : SPARK_ADDRESS;
  return {
    status: 'ready',
    request: { method },
    paymentRequest,
    paid: method === 'bolt11' ? false : null,
    paidAt: null,
    paymentId: null,
    invoiceExpiresAt: method === 'bolt11' ? EXPIRES_AT : null,
    expired: false,
    ...followed,
    receive: {
      id: 'r1',
      method,
      amountSats: null,
      description: null,
      status: 'ready',
      paymentRequest,
      errorCode: null,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:01.000Z',
      ...patch,
    },
  } as Receiving;
}

function show(state: PasskeySpark | undefined) {
  mockUsePasskeySpark.mockReturnValue(state);
  return render(<PasskeySparkReceive currency="EUR" methods={BOTH} />);
}

function pill(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

let shareDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  mockIsCopying = false;
  // The prices stay on their way: the sats-only tests see no update after their render.
  mockGetPrices.mockReturnValue(new Promise(() => undefined));
  receive.mockResolvedValue(undefined);
  shareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'share');
  Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
});

afterEach(() => {
  if (shareDescriptor) Object.defineProperty(navigator, 'share', shareDescriptor);
  else delete (navigator as { share?: unknown }).share;
});

describe('invoiceAmount', () => {
  it('asks for an invoice without an amount for an empty field', () => {
    expect(invoiceAmount('')).toEqual({ valid: true });
    expect(invoiceAmount('   ')).toEqual({ valid: true });
  });

  it('takes whole sats as the user typed them', () => {
    expect(invoiceAmount('1000')).toEqual({ sats: 1000, valid: true });
    expect(invoiceAmount(' 21 ')).toEqual({ sats: 21, valid: true });
    // Whether an amount can be received is wallet-api's decision, also for 0.
    expect(invoiceAmount('0')).toEqual({ sats: 0, valid: true });
  });

  it.each(['1.5', '-1', '1e3', 'abc', '1 000', "1'000"])('does not send %s', (input) => {
    expect(invoiceAmount(input)).toEqual({ valid: false });
  });
});

describe('invoiceEntered', () => {
  it('takes whole sats, or none, in sats', () => {
    expect(invoiceEntered('sats', '1000', 'EUR')).toEqual({ amount: 1000, valid: true });
    expect(invoiceEntered('sats', ' ', 'EUR')).toEqual({ valid: true });
    expect(invoiceEntered('sats', '1.5', 'EUR')).toEqual({ valid: false });
  });

  it('takes a fiat amount as typed in the display currency, for wallet-api to convert', () => {
    expect(invoiceEntered('fiat', ' 10.50 ', 'CHF')).toEqual({
      amount: { amount: '10.50', currency: 'chf' },
      valid: true,
    });
    // Whether it is an amount wallet-api takes is not decided here.
    expect(invoiceEntered('fiat', '10,5', 'USD')).toEqual({ amount: { amount: '10,5', currency: 'usd' }, valid: true });
    expect(invoiceEntered('fiat', '', 'EUR')).toEqual({ valid: true });
  });
});

describe('PasskeySparkReceive in fiat', () => {
  // wallet-api has a price of the display currency: the form offers the amount in fiat as well.
  beforeEach(() => mockGetPrices.mockResolvedValue({ bitcoin: { eur: 70000 } }));

  it('offers sats and the display currency, and sends an amount in fiat as typed', async () => {
    show(spark());
    // The prices arrive: the form offers the display currency.
    await act(async () => undefined);
    fireEvent.click(pill('EUR'));

    expect(pill('EUR')).toHaveAttribute('aria-pressed', 'true');
    expect(pill('sats')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.change(screen.getByLabelText('Amount (EUR)'), { target: { value: '10.50' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Coffee' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));
    expect(receive).toHaveBeenCalledWith('bolt11', { amount: '10.50', currency: 'eur' }, 'Coffee');
  });

  it('clears the amount when the unit changes, and asks in sats again', async () => {
    show(spark());
    // The prices arrive: the form offers the display currency.
    await act(async () => undefined);
    fireEvent.click(pill('EUR'));
    fireEvent.change(screen.getByLabelText('Amount (EUR)'), { target: { value: '10.50' } });
    fireEvent.click(pill('sats'));

    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '21' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));
    expect(receive).toHaveBeenCalledWith('bolt11', 21, undefined);
  });

  it('offers no fiat without a price of the display currency, and none when the prices cannot be read', async () => {
    mockGetPrices.mockResolvedValue({ bitcoin: { chf: 65000 } });
    const { unmount } = show(spark());
    await act(async () => undefined);
    expect(mockGetPrices).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('passkey-spark-receive-unit')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Amount (sats)')).toBeInTheDocument();
    unmount();

    mockGetPrices.mockRejectedValue(new Error('offline'));
    show(spark());
    await act(async () => undefined);
    expect(screen.queryByTestId('passkey-spark-receive-unit')).not.toBeInTheDocument();
  });

  it('takes the prices of the current display currency, not a late answer for the one before', async () => {
    let first!: (prices: unknown) => void;
    mockGetPrices
      .mockReturnValueOnce(new Promise((resolve) => (first = resolve)))
      .mockResolvedValueOnce({ bitcoin: { chf: 65000 } });
    mockUsePasskeySpark.mockReturnValue(spark());
    const { rerender } = render(<PasskeySparkReceive currency="EUR" methods={BOTH} />);
    rerender(<PasskeySparkReceive currency="CHF" methods={BOTH} />);
    await act(async () => undefined);
    expect(pill('CHF')).toHaveAttribute('aria-pressed', 'false');
    // The answer for EUR comes last and names no CHF price: it changes nothing.
    await act(async () => first({}));
    expect(pill('CHF')).toBeInTheDocument();
  });

  it('asks in sats again when the display currency changes to one without a price', async () => {
    mockGetPrices.mockResolvedValueOnce({ bitcoin: { eur: 70000 } }).mockResolvedValueOnce({ bitcoin: {} });
    mockUsePasskeySpark.mockReturnValue(spark());
    const { rerender } = render(<PasskeySparkReceive currency="EUR" methods={BOTH} />);
    await act(async () => undefined);
    fireEvent.click(pill('EUR'));
    expect(screen.getByLabelText('Amount (EUR)')).toBeInTheDocument();
    rerender(<PasskeySparkReceive currency="USD" methods={BOTH} />);
    await act(async () => undefined);

    expect(screen.queryByTestId('passkey-spark-receive-unit')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '21' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));
    expect(receive).toHaveBeenCalledWith('bolt11', 21, undefined);
  });

  it('ignores prices that arrive after the view is gone', async () => {
    let answer!: (prices: unknown) => void;
    mockGetPrices.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = show(spark());
    unmount();
    // React would warn about an update of an unmounted view; the answer must change nothing.
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await act(async () => answer({ bitcoin: { eur: 70000 } }));
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    expect(mockGetPrices).toHaveBeenCalledTimes(1);
  });
});

describe('PasskeySparkReceive: an invoice asked for in fiat', () => {
  it("shows the invoice's sats with the fiat amount and the price wallet-api converted it with", () => {
    show(
      spark(
        ready('bolt11', {
          amountSats: 15000,
          amountFiat: { amount: '10.50', currency: 'eur' },
          rate: { currency: 'eur', price: 70000, time: '2026-12-01T10:00:00.000Z' },
        }),
      ),
    );

    expect(screen.getByTestId('passkey-spark-receive-amount')).toHaveTextContent('15000 sats');
    expect(screen.getByTestId('passkey-spark-receive-fiat')).toHaveTextContent('10.50 EUR');
    expect(screen.getByTestId('passkey-spark-receive-rate')).toHaveTextContent('1 BTC = 70,000.00 EUR');
  });

  it('shows the fiat amount without a price line when wallet-api names no price', () => {
    show(spark(ready('bolt11', { amountSats: 15000, amountFiat: { amount: '10.50', currency: 'eur' }, rate: null })));

    expect(screen.getByTestId('passkey-spark-receive-fiat')).toHaveTextContent('10.50 EUR');
    expect(screen.queryByTestId('passkey-spark-receive-rate')).not.toBeInTheDocument();
  });

  it('shows no price for an invoice in sats, whatever else the answer carries', () => {
    const rate = { currency: 'eur', price: 70000, time: '2026-12-01T10:00:00.000Z' };
    show(spark(ready('bolt11', { amountSats: 15000, amountFiat: null, rate })));

    expect(screen.getByTestId('passkey-spark-receive-amount')).toHaveTextContent('15000 sats');
    expect(screen.queryByTestId('passkey-spark-receive-fiat')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-receive-rate')).not.toBeInTheDocument();
  });

  it('shows the fiat amount of a paid invoice as well', () => {
    show(
      spark(
        ready(
          'bolt11',
          { amountSats: 15000, amountFiat: { amount: '10.50', currency: 'eur' } },
          { paid: true, paidAt: PAID_AT },
        ),
      ),
    );

    expect(screen.getByTestId('passkey-spark-receive-paid')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-receive-fiat')).toHaveTextContent('10.50 EUR');
  });

  it('asks again in fiat after a failure', () => {
    const request = { method: 'bolt11' as const, amountFiat: { amount: '10.50', currency: 'eur' as const } };
    show(spark({ status: 'failed', request, code: 'PricesNotSynced' } as Receiving));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(receive).toHaveBeenCalledWith('bolt11', { amount: '10.50', currency: 'eur' }, undefined);
  });
});

describe('PasskeySparkReceive', () => {
  it('renders nothing while Spark is off', () => {
    const { container } = show(undefined);
    expect(container).toBeEmptyDOMElement();
  });

  // The methods follow wallet-api's networks: a Lightning invoice needs Lightning, the Spark address needs Spark.
  describe('the methods wallet-api offers', () => {
    it('offers exactly the methods of the offered networks', () => {
      expect(sparkReceiveMethods(true, true)).toEqual(['bolt11', 'sparkAddress']);
      expect(sparkReceiveMethods(true, false)).toEqual(['bolt11']);
      expect(sparkReceiveMethods(false, true)).toEqual(['sparkAddress']);
      expect(sparkReceiveMethods(false, false)).toEqual([]);
    });

    it('Lightning only: the invoice form at once, no method choice, no Spark address asked for', () => {
      mockUsePasskeySpark.mockReturnValue(spark());
      render(<PasskeySparkReceive currency="EUR" methods={['bolt11']} />);
      expect(screen.queryByRole('button', { name: 'Lightning invoice' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Spark address' })).toBeNull();
      expect(screen.getByTestId('passkey-spark-invoice-form')).toBeInTheDocument();
      expect(receive).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));
      expect(receive).toHaveBeenCalledWith('bolt11', undefined, undefined);
    });

    it('Spark only: asks for the Spark address at once and shows it, without a choice or an invoice', () => {
      mockUsePasskeySpark.mockReturnValue(spark());
      const view = render(<PasskeySparkReceive currency="EUR" methods={['sparkAddress']} />);
      expect(receive).toHaveBeenCalledTimes(1);
      expect(receive).toHaveBeenCalledWith('sparkAddress');
      expect(screen.queryByRole('button', { name: 'Lightning invoice' })).toBeNull();
      expect(screen.queryByTestId('passkey-spark-invoice-form')).toBeNull();
      mockUsePasskeySpark.mockReturnValue(spark(ready('sparkAddress')));
      view.rerender(<PasskeySparkReceive currency="EUR" methods={['sparkAddress']} />);
      expect(screen.getByTestId('passkey-spark-receive-request')).toHaveAttribute('aria-label', SPARK_ADDRESS);
      // The address it shows is not asked for again.
      expect(receive).toHaveBeenCalledTimes(1);
    });

    it('Spark only: asks for nothing while the session is not open', () => {
      mockUsePasskeySpark.mockReturnValue(spark({ status: 'idle' }, 'starting'));
      render(<PasskeySparkReceive currency="EUR" methods={['sparkAddress']} />);
      expect(receive).not.toHaveBeenCalled();
    });

    it('no method offered: renders nothing and asks for nothing', () => {
      mockUsePasskeySpark.mockReturnValue(spark());
      const { container } = render(<PasskeySparkReceive currency="EUR" methods={[]} />);
      expect(container).toBeEmptyDOMElement();
      expect(receive).not.toHaveBeenCalled();
    });

    it('Lightning switched off while the invoice is picked: the invoice form goes, the Spark address is asked for', () => {
      mockUsePasskeySpark.mockReturnValue(spark());
      const view = render(<PasskeySparkReceive currency="EUR" methods={BOTH} />);
      expect(screen.getByTestId('passkey-spark-invoice-form')).toBeInTheDocument();
      // A refresh of wallet-api's config takes Lightning away; Spark stays.
      view.rerender(<PasskeySparkReceive currency="EUR" methods={['sparkAddress']} />);
      expect(screen.queryByTestId('passkey-spark-invoice-form')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Create invoice' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Lightning invoice' })).toBeNull();
      expect(receive).toHaveBeenCalledTimes(1);
      expect(receive).toHaveBeenCalledWith('sparkAddress');
      expect(screen.getByTestId('passkey-spark-receive-pending')).toHaveTextContent('Loading the Spark address');
    });

    it('Spark switched off while the Spark address is picked: back on the invoice form, the address no longer shown', () => {
      mockUsePasskeySpark.mockReturnValue(spark(ready('sparkAddress')));
      const view = render(<PasskeySparkReceive currency="EUR" methods={BOTH} />);
      fireEvent.click(pill('Spark address'));
      expect(screen.getByTestId('passkey-spark-receive-request')).toHaveAttribute('aria-label', SPARK_ADDRESS);
      receive.mockClear();
      view.rerender(<PasskeySparkReceive currency="EUR" methods={['bolt11']} />);
      expect(screen.queryByTestId('passkey-spark-receive-request')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Spark address' })).toBeNull();
      expect(screen.getByTestId('passkey-spark-invoice-form')).toBeInTheDocument();
      expect(receive).not.toHaveBeenCalled();
    });

    it('both: the choice of both methods, starting on the invoice', () => {
      mockUsePasskeySpark.mockReturnValue(spark());
      render(<PasskeySparkReceive currency="EUR" methods={['bolt11', 'sparkAddress']} />);
      expect(pill('Lightning invoice')).toHaveAttribute('aria-pressed', 'true');
      expect(pill('Spark address')).toHaveAttribute('aria-pressed', 'false');
      expect(receive).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['could not be built', { status: 'unavailable' } as PasskeySpark],
    ['is still connecting', spark({ status: 'idle' }, 'starting')],
    ['stopped', spark({ status: 'idle' }, 'stopped')],
    ['is paused', spark(ready('bolt11'), 'paused')],
  ])('offers no receive while the session %s and leaves the reason to the balance row', (_name, state) => {
    show(state);

    expect(screen.getByTestId('spark-balance')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-invoice-form')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lightning invoice' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument();
    expect(receive).not.toHaveBeenCalled();
  });

  it('starts with the invoice form and asks wallet-api for nothing by itself', () => {
    show(spark());

    expect(pill('Lightning invoice')).toHaveAttribute('aria-pressed', 'true');
    expect(pill('Spark address')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('');
    expect(screen.getByLabelText('Description')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Create invoice' })).toBeEnabled();
    expect(screen.getByTestId('spark-balance')).toBeInTheDocument();
    expect(receive).not.toHaveBeenCalled();
  });

  it('asks for an invoice without amount and description when both are left empty', () => {
    show(spark());
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));

    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledWith('bolt11', undefined, undefined);
  });

  it('sends the amount in sats and the description as typed', () => {
    show(spark());
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: '  Coffee  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));

    expect(receive).toHaveBeenCalledWith('bolt11', 1000, 'Coffee');
  });

  it('does not ask for an invoice while the amount is not a whole number of sats', () => {
    show(spark());
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '1.5' } });

    expect(screen.getByRole('button', { name: 'Create invoice' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));
    expect(receive).not.toHaveBeenCalled();

    // A whole number again: the invoice can be asked for.
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));
    expect(receive).toHaveBeenCalledWith('bolt11', 15, undefined);
  });

  it('says that the invoice is being created', () => {
    show(spark({ status: 'pending', request: { method: 'bolt11' } }));

    expect(screen.getByRole('status')).toHaveTextContent(SPARK_RECEIVE_TEXTS.bolt11.pending);
    expect(screen.queryByTestId('passkey-spark-invoice-form')).not.toBeInTheDocument();
  });

  it("shows wallet-api's invoice as QR code with its amount and description, and copies the whole invoice", () => {
    show(spark(ready('bolt11', { amountSats: 1000, description: 'Coffee' })));

    const qr = screen.getByTestId('qr');
    expect(qr).toHaveAttribute('data-value', INVOICE);
    expect(qr).toHaveAttribute('data-frame', 'false');
    expect(screen.getByTestId('passkey-spark-receive-amount')).toHaveTextContent('1000 sats');
    expect(screen.getByText('Coffee')).toBeInTheDocument();
    const shown = screen.getByTestId('passkey-spark-receive-request');
    expect(shown).toHaveAttribute('aria-label', INVOICE);
    expect(shown).toHaveTextContent(`${INVOICE.slice(0, 16)}…${INVOICE.slice(-12)}`);

    fireEvent.click(screen.getByRole('button', { name: 'Copy invoice' }));
    expect(mockCopy).toHaveBeenCalledWith(INVOICE);
    // Without navigator.share there is no Share tile.
    expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy invoice' }).parentElement).toHaveAttribute('data-columns', '2');
  });

  it('shows an invoice without amount and description without those lines', () => {
    show(spark(ready('bolt11')));

    expect(screen.getByTestId('qr')).toHaveAttribute('data-value', INVOICE);
    expect(screen.queryByTestId('passkey-spark-receive-amount')).not.toBeInTheDocument();
  });

  it("shows when the invoice expires, as wallet-api's answer names it", () => {
    show(spark(ready('bolt11')));

    expect(screen.getByTestId('passkey-spark-receive-expiry')).toHaveTextContent(`Expires ${at(EXPIRES_AT)}`);
    expect(screen.getByTestId('passkey-spark-receive-ready')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-receive-paid')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-receive-expired')).not.toBeInTheDocument();
  });

  it('shows no expiry while wallet-api names none', () => {
    show(spark(ready('bolt11', {}, { invoiceExpiresAt: null })));

    expect(screen.getByTestId('qr')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-receive-expiry')).not.toBeInTheDocument();
  });

  it('shows the paid invoice with the time of its payment and no longer offers the invoice', () => {
    show(
      spark(
        ready(
          'bolt11',
          { amountSats: 1000, description: 'Coffee' },
          { paid: true, paidAt: PAID_AT, paymentId: 'payment-1' },
        ),
      ),
    );

    const paid = screen.getByTestId('passkey-spark-receive-paid');
    expect(paid).toHaveTextContent(SPARK_RECEIVE_PAID);
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_RECEIVE_PAID);
    expect(screen.getByTestId('passkey-spark-receive-paid-at')).toHaveTextContent(`Received ${at(PAID_AT)}`);
    expect(screen.getByTestId('passkey-spark-receive-amount')).toHaveTextContent('1000 sats');
    expect(paid).toHaveTextContent('Coffee');
    // A paid invoice is not offered again: no QR code, no text of it, nothing to copy or share, no expiry.
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-receive-request')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-receive-ready')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-receive-expiry')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy invoice' })).not.toBeInTheDocument();
    expect(paid).not.toHaveTextContent(INVOICE.slice(0, 16));

    fireEvent.click(screen.getByRole('button', { name: 'New invoice' }));
    expect(resetReceive).toHaveBeenCalledTimes(1);
  });

  it('shows a paid invoice without amount, description or payment time without those lines', () => {
    show(spark(ready('bolt11', {}, { paid: true })));

    expect(screen.getByTestId('passkey-spark-receive-paid')).toHaveTextContent(SPARK_RECEIVE_PAID);
    expect(screen.queryByTestId('passkey-spark-receive-paid-at')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-receive-amount')).not.toBeInTheDocument();
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument();
  });

  it('says that the invoice has expired and no longer offers it', () => {
    show(spark(ready('bolt11', { amountSats: 1000, description: 'Coffee' }, { expired: true })));

    const expired = screen.getByTestId('passkey-spark-receive-expired');
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_RECEIVE_EXPIRED);
    expect(screen.getByTestId('passkey-spark-receive-amount')).toHaveTextContent('1000 sats');
    expect(expired).toHaveTextContent('Coffee');
    expect(expired).not.toHaveTextContent(SPARK_RECEIVE_PAID);
    expect(screen.queryByTestId('passkey-spark-receive-paid-at')).not.toBeInTheDocument();
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-receive-request')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy invoice' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New invoice' }));
    expect(resetReceive).toHaveBeenCalledTimes(1);
  });

  it('shows an expired invoice without amount and description without those lines', () => {
    show(spark(ready('bolt11', {}, { expired: true })));

    expect(screen.getByTestId('passkey-spark-receive-expired')).toHaveTextContent(SPARK_RECEIVE_EXPIRED);
    expect(screen.queryByTestId('passkey-spark-receive-amount')).not.toBeInTheDocument();
  });

  it('hands the display currency of the wallet to the balance row', () => {
    show(spark());
    expect(screen.getByTestId('spark-balance')).toHaveAttribute('data-currency', 'EUR');
  });

  it('says Copied after the invoice was copied', () => {
    mockIsCopying = true;
    show(spark(ready('bolt11')));

    expect(screen.getByRole('button', { name: 'Copied' })).toHaveTextContent('Copied');
  });

  it('shares the payment request where the browser can share, and stays quiet when sharing is dismissed', async () => {
    const share = jest.fn().mockRejectedValue(new Error('dismissed'));
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    show(spark(ready('bolt11')));

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await Promise.resolve();

    expect(share).toHaveBeenCalledWith({ text: INVOICE });
    expect(screen.getByRole('button', { name: 'Share' }).parentElement).toHaveAttribute('data-columns', '3');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('goes back to the form for a new invoice', () => {
    show(spark(ready('bolt11')));
    const again = screen.getByRole('button', { name: 'New invoice' });
    // No ground of its own, also on a gray card; the glass design finds it by its class.
    expect(again).toHaveClass('passkey-quiet', 'bg-[transparent]');
    fireEvent.click(again);

    expect(resetReceive).toHaveBeenCalledTimes(1);
  });

  it("shows wallet-api's sentence when the invoice failed, and asks again with the same request", () => {
    show(
      spark({
        status: 'failed',
        request: { method: 'bolt11', amountSats: 1000, description: 'Coffee' },
        code: 'SparkTooManyOpenRequests',
        userMessage: 'Too many open requests. Please try again later.',
        retryable: true,
      }),
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(SPARK_RECEIVE_TEXTS.bolt11.failed);
    expect(alert).toHaveTextContent('Too many open requests. Please try again later.');
    expect(alert).not.toHaveTextContent('SparkTooManyOpenRequests');

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(receive).toHaveBeenCalledWith('bolt11', 1000, 'Coffee');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(resetReceive).toHaveBeenCalledTimes(1);
  });

  it('shows the general sentence for a failure without one, and no code', () => {
    show(spark({ status: 'failed', request: { method: 'bolt11' }, code: 'spark-receive-timeout' }));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong. Your bitcoin is safe. Please try again.');
    expect(alert).not.toHaveTextContent('spark-receive-timeout');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('offers no Try again for a refusal wallet-api calls final', () => {
    show(
      spark({
        status: 'failed',
        request: { method: 'bolt11' },
        code: 'AmountInvalid',
        userMessage: 'This amount cannot be received.',
        retryable: false,
      }),
    );

    expect(screen.getByRole('alert')).toHaveTextContent('This amount cannot be received.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    // wallet-glass.css finds the secondary buttons, whose surface is glass, by these classes.
    expect(screen.getByRole('button', { name: 'Back' })).toHaveClass(
      'passkey-quiet',
      'text-dfxBlue-800',
      'font-semibold',
    );
  });

  it('asks wallet-api for the Spark address when the user chooses it, and derives none', () => {
    show(spark());
    fireEvent.click(pill('Spark address'));

    expect(resetReceive).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledWith('sparkAddress');
    expect(pill('Spark address')).toHaveAttribute('aria-pressed', 'true');
    // Until wallet-api answered, there is no form and no address.
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_RECEIVE_TEXTS.sparkAddress.pending);
    expect(screen.queryByTestId('passkey-spark-invoice-form')).not.toBeInTheDocument();
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument();

    // Choosing the method that is on screen asks nothing again.
    fireEvent.click(pill('Spark address'));
    expect(receive).toHaveBeenCalledTimes(1);
  });

  it("shows the Spark address of wallet-api's answer with its own copy label and no new-invoice action", () => {
    const view = show(spark());
    fireEvent.click(pill('Spark address'));
    mockUsePasskeySpark.mockReturnValue(spark(ready('sparkAddress')));
    view.rerender(<PasskeySparkReceive currency="EUR" methods={BOTH} />);

    expect(screen.getByTestId('qr')).toHaveAttribute('data-value', SPARK_ADDRESS);
    expect(screen.getByTestId('passkey-spark-receive-request')).toHaveAttribute('aria-label', SPARK_ADDRESS);
    fireEvent.click(screen.getByRole('button', { name: 'Copy address' }));
    expect(mockCopy).toHaveBeenCalledWith(SPARK_ADDRESS);
    expect(screen.queryByRole('button', { name: 'New invoice' })).not.toBeInTheDocument();
  });

  it('shows a failed Spark address with Try again and without Back', () => {
    const view = show(spark());
    fireEvent.click(pill('Spark address'));
    receive.mockClear();
    mockUsePasskeySpark.mockReturnValue(
      spark({ status: 'failed', request: { method: 'sparkAddress' }, code: 'spark-receive-timeout' }),
    );
    view.rerender(<PasskeySparkReceive currency="EUR" methods={BOTH} />);

    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_RECEIVE_TEXTS.sparkAddress.failed);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(receive).toHaveBeenCalledWith('sparkAddress', undefined, undefined);
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  });

  it('shows only the answer to the method on screen and drops it when the method changes', () => {
    // An invoice is ready; the user switches to the Spark address and back.
    const view = show(spark(ready('bolt11')));
    fireEvent.click(pill('Spark address'));
    expect(resetReceive).toHaveBeenCalledTimes(1);
    // The store still names the invoice until its reset shows: the address view does not show it.
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument();

    mockUsePasskeySpark.mockReturnValue(spark(ready('sparkAddress')));
    view.rerender(<PasskeySparkReceive currency="EUR" methods={BOTH} />);
    fireEvent.click(pill('Lightning invoice'));
    expect(resetReceive).toHaveBeenCalledTimes(2);
    expect(receive).toHaveBeenCalledTimes(1);
    // Back on the invoice: the form, not the Spark address.
    expect(screen.getByTestId('passkey-spark-invoice-form')).toBeInTheDocument();
    expect(screen.queryByTestId('qr')).not.toBeInTheDocument();
  });
});
