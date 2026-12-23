const mockUsePasskeySpark = jest.fn();
const mockCopy = jest.fn();
let mockIsCopying = false;

// The scope has its own tests (passkey-spark.test.tsx). Here the session only runs or does not.
jest.mock('../components/home/wallet/passkey-spark', () => ({
  usePasskeySpark: () => mockUsePasskeySpark(),
  sparkStatusText: (spark: { wallet: { session: { status: string } } }) =>
    spark.wallet.session.status === 'running' ? undefined : 'Connecting to Lightning…',
}));
jest.mock('../hooks/clipboard.hook', () => ({
  useClipboard: () => ({ copy: (text?: string) => mockCopy(text), isCopying: mockIsCopying }),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ locale: 'en-US', translate: (_namespace: string, text: string) => text }),
}));

import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PasskeySpark } from '../components/home/wallet/passkey-spark';
import PasskeySparkHistory, {
  SPARK_PAYMENT_TITLE,
  SPARK_PAYMENTS_EMPTY,
  SPARK_PAYMENTS_FAILED,
  SPARK_PAYMENTS_LOADING,
  SPARK_PAYMENTS_TITLE,
  sparkPaymentParty,
  type SparkPayment,
} from '../components/home/wallet/passkey-spark-history';

type Wallet = Extract<PasskeySpark, { status: 'open' }>['wallet'];
type Payments = Wallet['payments'];

const INVOICE = `lnbcrt210u1p${'q'.repeat(120)}`;
const SPARK_ADDRESS = `sparkrt1${'p'.repeat(62)}`;
const when = (iso: string) => new Date(iso).toLocaleString('en-US');

// A payment as wallet-api answers it (GET /v1/wallet/spark/payments): every field is always present.
function payment(patch: Partial<SparkPayment> = {}): SparkPayment {
  return {
    id: 'payment-1',
    direction: 'in',
    kind: 'lightning',
    status: 'completed',
    amountSats: 21000,
    feeSats: 0,
    time: '2026-12-01T10:07:30.000Z',
    invoice: INVOICE,
    address: null,
    description: 'Coffee',
    ...patch,
  };
}

const RECEIVED = payment();
const SENT = payment({
  id: 'payment-2',
  direction: 'out',
  status: 'pending',
  amountSats: 1500,
  feeSats: 12,
  time: '2026-12-01T09:00:00.000Z',
  description: null,
});
const TO_SPARK = payment({
  id: 'payment-3',
  direction: 'out',
  kind: 'spark',
  status: 'failed',
  amountSats: 700,
  feeSats: 3,
  time: '2026-11-30T08:00:00.000Z',
  invoice: null,
  address: SPARK_ADDRESS,
  description: null,
});

const actions = { refresh: jest.fn(), loadMorePayments: jest.fn() };

function list(patch: Partial<Payments> = {}): Payments {
  return { items: [], hasMore: false, loadedAt: 1, loading: false, loadingMore: false, ...patch };
}

function spark(payments: Payments, status = 'running'): PasskeySpark {
  return {
    status: 'open',
    wallet: { session: { status, attempt: 0 }, payments, ...actions } as unknown as Wallet,
    confirmation: 'passkey',
  };
}

function show(state: PasskeySpark | undefined) {
  mockUsePasskeySpark.mockReturnValue(state);
  return render(<PasskeySparkHistory />);
}

const rows = () => screen.queryAllByTestId('passkey-spark-payment');

beforeEach(() => {
  jest.clearAllMocks();
  mockIsCopying = false;
  actions.refresh.mockResolvedValue(undefined);
  actions.loadMorePayments.mockResolvedValue(undefined);
});

describe('sparkPaymentParty', () => {
  it('names the description, else the invoice or the address in short form, else nothing', () => {
    expect(sparkPaymentParty({ description: 'Coffee', invoice: INVOICE, address: SPARK_ADDRESS })).toBe('Coffee');
    const invoice = sparkPaymentParty({ description: null, invoice: INVOICE, address: SPARK_ADDRESS }) as string;
    expect(invoice).toContain('…');
    expect(invoice.startsWith(INVOICE.slice(0, 14))).toBe(true);
    expect(invoice.endsWith(INVOICE.slice(-10))).toBe(true);
    const address = sparkPaymentParty({ description: null, invoice: null, address: SPARK_ADDRESS }) as string;
    expect(address.startsWith(SPARK_ADDRESS.slice(0, 14))).toBe(true);
    expect(address.endsWith(SPARK_ADDRESS.slice(-10))).toBe(true);
    // An empty description names nobody.
    expect(sparkPaymentParty({ description: '', invoice: null, address: SPARK_ADDRESS })).toBe(address);
    expect(sparkPaymentParty({ description: null, invoice: null, address: null })).toBeUndefined();
    expect(sparkPaymentParty({ description: '', invoice: '', address: '' })).toBeUndefined();
  });
});

describe('PasskeySparkHistory: when nothing of it shows', () => {
  it('renders nothing while Spark is off', () => {
    const view = show(undefined);
    expect(view.container).toBeEmptyDOMElement();
  });

  it('renders nothing while the Spark session could not be built', () => {
    const view = show({ status: 'unavailable' });
    expect(view.container).toBeEmptyDOMElement();
  });

  it('renders nothing while the session does not run and no list was read: the Lightning row says why', () => {
    const view = show(spark(list({ loadedAt: null }), 'starting'));
    expect(view.container).toBeEmptyDOMElement();
  });
});

describe('PasskeySparkHistory: the states of the list', () => {
  it('says that the payments are loading until the first read answered', () => {
    show(spark(list({ loadedAt: null, loading: true })));

    const section = screen.getByRole('region', { name: SPARK_PAYMENTS_TITLE });
    expect(within(section).getByRole('heading', { name: SPARK_PAYMENTS_TITLE })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_PAYMENTS_LOADING);
    expect(screen.queryByText(SPARK_PAYMENTS_EMPTY)).not.toBeInTheDocument();
    expect(rows()).toHaveLength(0);
  });

  it('says that there are no payments yet once wallet-api answered none', () => {
    show(spark(list()));

    expect(screen.getByTestId('passkey-spark-history-empty')).toHaveTextContent(SPARK_PAYMENTS_EMPTY);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-history-more')).not.toBeInTheDocument();
  });

  it('keeps the list of the read before while a refresh is on its way, and while the session is paused', () => {
    show(spark(list({ items: [RECEIVED], loading: true }), 'paused'));

    expect(rows()).toHaveLength(1);
    expect(screen.queryByText(SPARK_PAYMENTS_LOADING)).not.toBeInTheDocument();
  });

  it('says that the first read failed and reads again on Try again, without a code on the page', () => {
    show(spark(list({ loadedAt: null, errorCode: 'ServiceUnavailable' })));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(SPARK_PAYMENTS_FAILED);
    expect(alert).not.toHaveTextContent('ServiceUnavailable');
    expect(screen.queryByText(SPARK_PAYMENTS_LOADING)).not.toBeInTheDocument();
    expect(screen.queryByText(SPARK_PAYMENTS_EMPTY)).not.toBeInTheDocument();

    expect(actions.refresh).not.toHaveBeenCalled();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(actions.refresh).toHaveBeenCalledTimes(1);
  });

  it('says that a later read failed beside the payments of the read before, also while the session does not run', () => {
    show(spark(list({ items: [RECEIVED, SENT], errorCode: 'ServiceUnavailable' }), 'retrying'));

    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_PAYMENTS_FAILED);
    expect(rows()).toHaveLength(2);
  });

  it('shows the failure of a first read also while the session does not run', () => {
    show(spark(list({ loadedAt: null, errorCode: 'ServiceUnavailable' }), 'retrying'));

    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_PAYMENTS_FAILED);
  });
});

describe('PasskeySparkHistory: the entries', () => {
  it('shows each payment as wallet-api answers it, in its order: direction, with whom, time, status, amount and fee', () => {
    show(spark(list({ items: [RECEIVED, SENT, TO_SPARK] })));

    const [received, sent, toSpark] = rows();
    expect(rows()).toHaveLength(3);

    expect(received).toHaveTextContent('Received');
    expect(received).toHaveTextContent('Coffee');
    expect(received).toHaveTextContent(when(RECEIVED.time));
    expect(received).toHaveTextContent('Completed');
    expect(received).toHaveTextContent('21000 sats');
    expect(received).toHaveTextContent('Network fee 0 sats');
    expect(received).toHaveAttribute('data-status', 'completed');

    expect(sent).toHaveTextContent('Sent');
    expect(sent).toHaveTextContent(sparkPaymentParty(SENT) as string);
    expect(sent).toHaveTextContent(when(SENT.time));
    expect(sent).toHaveTextContent('Pending');
    expect(sent).toHaveTextContent('1500 sats');
    expect(sent).toHaveTextContent('Network fee 12 sats');
    expect(sent).toHaveAttribute('data-status', 'pending');

    expect(toSpark).toHaveTextContent('Sent');
    expect(toSpark).toHaveTextContent(sparkPaymentParty(TO_SPARK) as string);
    expect(toSpark).toHaveTextContent('Failed');
    expect(toSpark).toHaveTextContent('700 sats');
    expect(toSpark).toHaveTextContent('Network fee 3 sats');
    expect(toSpark).toHaveAttribute('data-status', 'failed');
    expect(screen.queryByText(SPARK_PAYMENTS_EMPTY)).not.toBeInTheDocument();
  });

  it('shows a payment wallet-api names nobody for without a line for it', () => {
    show(spark(list({ items: [payment({ description: null, invoice: null, address: null })] })));

    const [row] = rows();
    expect(row).toHaveTextContent(`Received${when(RECEIVED.time)}Completed`);
  });
});

describe('PasskeySparkHistory: more payments', () => {
  it('offers the next page only while wallet-api may have one, and lets the package read it', () => {
    const view = show(spark(list({ items: [RECEIVED] })));
    expect(screen.queryByTestId('passkey-spark-history-more')).not.toBeInTheDocument();
    view.unmount();

    show(spark(list({ items: [RECEIVED], hasMore: true })));
    const more = screen.getByRole('button', { name: 'Show more' });
    expect(more).toBeEnabled();
    expect(more).not.toHaveAttribute('aria-busy');
    expect(actions.loadMorePayments).not.toHaveBeenCalled();
    fireEvent.click(more);
    expect(actions.loadMorePayments).toHaveBeenCalledTimes(1);
    // The page is the package's: nothing is read, counted or appended here.
    expect(actions.refresh).not.toHaveBeenCalled();
  });

  it('says that more payments are loading and takes no second click meanwhile', () => {
    show(spark(list({ items: [RECEIVED], hasMore: true, loadingMore: true })));

    const more = screen.getByTestId('passkey-spark-history-more');
    expect(more).toHaveTextContent('Loading…');
    expect(more).toBeDisabled();
    expect(more).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(more);
    expect(actions.loadMorePayments).not.toHaveBeenCalled();
  });
});

describe('PasskeySparkHistory: the detail view of a payment', () => {
  const detailRow = (label: string): HTMLElement =>
    within(screen.getByTestId('passkey-spark-payment-detail')).getByText(label, { selector: 'dt' })
      .parentElement as HTMLElement;

  it('opens a received Lightning payment with every field wallet-api names, and closes again', () => {
    show(spark(list({ items: [RECEIVED, SENT] })));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(rows()[0]);

    const dialog = screen.getByRole('dialog', { name: SPARK_PAYMENT_TITLE });
    const detail = within(dialog).getByTestId('passkey-spark-payment-detail');
    expect(detail).toHaveAttribute('data-status', 'completed');
    expect(detail).toHaveTextContent('Received');
    expect(detailRow('Status')).toHaveTextContent('Completed');
    expect(detailRow('Amount')).toHaveTextContent('21000 sats');
    expect(detailRow('Network fee')).toHaveTextContent('0 sats');
    expect(detailRow('Date')).toHaveTextContent(when(RECEIVED.time));
    expect(detailRow('Payment')).toHaveTextContent('Lightning');
    expect(detailRow('Description')).toHaveTextContent('Coffee');
    // The whole invoice, not its short form.
    expect(detailRow('Lightning invoice')).toHaveTextContent(INVOICE);
    expect(within(detail).queryByText('Spark address', { selector: 'dt' })).not.toBeInTheDocument();
    expect(within(detail).queryByRole('button', { name: 'Copy address' })).not.toBeInTheDocument();

    fireEvent.click(within(detail).getByRole('button', { name: 'Copy invoice' }));
    expect(mockCopy).toHaveBeenCalledWith(INVOICE);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens a payment to a Spark address: no invoice, no description, the address to copy', () => {
    show(spark(list({ items: [RECEIVED, SENT, TO_SPARK] })));

    fireEvent.click(rows()[2]);

    const detail = screen.getByTestId('passkey-spark-payment-detail');
    expect(detail).toHaveAttribute('data-status', 'failed');
    expect(detail).toHaveTextContent('Sent');
    expect(detailRow('Status')).toHaveTextContent('Failed');
    expect(detailRow('Amount')).toHaveTextContent('700 sats');
    expect(detailRow('Network fee')).toHaveTextContent('3 sats');
    expect(detailRow('Payment')).toHaveTextContent('Spark');
    expect(detailRow('Spark address')).toHaveTextContent(SPARK_ADDRESS);
    expect(within(detail).queryByText('Description', { selector: 'dt' })).not.toBeInTheDocument();
    expect(within(detail).queryByText('Lightning invoice', { selector: 'dt' })).not.toBeInTheDocument();
    expect(within(detail).queryByRole('button', { name: 'Copy invoice' })).not.toBeInTheDocument();

    fireEvent.click(within(detail).getByRole('button', { name: 'Copy address' }));
    expect(mockCopy).toHaveBeenCalledWith(SPARK_ADDRESS);
  });

  it('says that the text was copied', () => {
    mockIsCopying = true;
    show(spark(list({ items: [RECEIVED] })));

    fireEvent.click(rows()[0]);

    const detail = screen.getByTestId('passkey-spark-payment-detail');
    expect(within(detail).getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(within(detail).queryByRole('button', { name: 'Copy invoice' })).not.toBeInTheDocument();
  });

  it('shows the entry as the list has it now: a pending payment that completed, and none once the list has it no more', () => {
    const view = show(spark(list({ items: [SENT] })));
    fireEvent.click(rows()[0]);
    expect(detailRow('Status')).toHaveTextContent('Pending');

    // The package read the list again: wallet-api answers the same payment as completed.
    mockUsePasskeySpark.mockReturnValue(spark(list({ items: [{ ...SENT, status: 'completed' }] })));
    view.rerender(<PasskeySparkHistory />);
    expect(detailRow('Status')).toHaveTextContent('Completed');

    mockUsePasskeySpark.mockReturnValue(spark(list({ items: [RECEIVED] })));
    view.rerender(<PasskeySparkHistory />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
