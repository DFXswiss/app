jest.mock('../components/home/wallet/passkey-spark-receive', () => ({ PRIMARY: 'primary', QUIET: 'quiet' }));
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  DangerNotice: ({ title, testId }: { title: string; testId?: string }) => (
    <div role="alert" data-testid={testId}>
      <strong>{title}</strong>
    </div>
  ),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'de-CH',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (_match, key: string) => String(values?.[key])),
  }),
}));

import type { SparkWalletLnurlShown, SparkWalletPreparedSend } from '@dfx.swiss/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  SPARK_NOT_KNOWN,
  SPARK_WAIT_LONG,
  SPARK_WAIT_LONG_MS,
  SPARK_WAIT_NOTHING_SENT,
} from '../components/home/wallet/passkey-spark-payment';
import {
  PasskeySparkMerchantConfirm,
  SPARK_MERCHANT_BOUND,
  SPARK_MERCHANT_EXPIRED,
  SparkMerchantPending,
  SparkMerchantStatus,
  sparkCountdown,
  SPARK_MERCHANT_FIAT,
  sparkFiatText,
  sparkSecondsLeft,
} from '../components/home/wallet/passkey-spark-merchant';

const NOW = Date.parse('2026-12-01T10:00:00.000Z');

const shown: SparkWalletLnurlShown = {
  lookupId: 'lookup-1',
  kind: 'openCryptoPay',
  description: 'Café Paradeplatz - CHF 15.00',
  merchant: { displayName: 'Café Paradeplatz' },
  fiat: { asset: 'CHF', amount: 15 },
  host: 'dev.api.dfx.swiss',
  amountSats: 21000,
  paymentHash: '8f'.repeat(32),
  expiresAt: '2026-12-01T10:02:05.000Z',
};

const prepared = {
  id: 'send-1',
  clientRequestId: 'request-1',
  destination: { kind: 'bolt11', invoice: 'lnbcrt1' },
  amountSat: 21000,
  feeSat: 12,
  totalSat: 21012,
  swapSats: null,
  amountFiat: null,
  rate: null,
  invoiceExpiresAt: '2026-12-01T10:10:00.000Z',
  expiresAt: '2026-12-01T10:05:00.000Z',
  renewals: 0,
  lnurl: shown,
} as SparkWalletPreparedSend;

const handlers = {
  onConfirm: jest.fn(),
  onRefresh: jest.fn(),
  onDecline: jest.fn(),
  onNewInvoice: jest.fn(),
};

function row(label: string): HTMLElement {
  return screen.getByText(label, { selector: 'dt' }).parentElement as HTMLElement;
}

let now = NOW;
const clock = () => now;

function show(patch: Partial<SparkWalletLnurlShown> = {}, complete = true, extra: Record<string, unknown> = {}) {
  return render(
    <PasskeySparkMerchantConfirm
      prepared={prepared}
      shown={{ ...shown, ...patch }}
      complete={complete}
      clock={clock}
      {...handlers}
      {...extra}
    />,
  );
}

beforeEach(() => {
  now = NOW;
  jest.useFakeTimers();
  Object.values(handlers).forEach((handler) => handler.mockReset());
});

afterEach(() => {
  jest.useRealTimers();
});

describe('the figures of the merchant confirmation', () => {
  it('counts the seconds left, never below zero, and none for a time it cannot read', () => {
    expect(sparkSecondsLeft('2026-12-01T10:02:05.000Z', NOW)).toBe(125);
    expect(sparkSecondsLeft('2026-12-01T10:00:00.999Z', NOW)).toBe(0);
    expect(sparkSecondsLeft('2026-12-01T10:00:01.000Z', NOW)).toBe(1);
    expect(sparkSecondsLeft('2026-12-01T09:59:00.000Z', NOW)).toBe(0);
    expect(sparkSecondsLeft('not a time', NOW)).toBe(0);
  });

  it('writes the countdown in minutes and seconds', () => {
    expect(sparkCountdown(125)).toBe('2:05');
    expect(sparkCountdown(59)).toBe('0:59');
    expect(sparkCountdown(600)).toBe('10:00');
    expect(sparkCountdown(0)).toBe('0:00');
  });

  it('writes the fiat amount in its currency, and as named for a currency it cannot write', () => {
    expect(sparkFiatText({ asset: 'CHF', amount: 15 }, 'en-US')).toMatch(/^CHF\s15\.00$/);
    expect(sparkFiatText({ asset: 'not a currency', amount: 15 }, 'en-US')).toBe('15 not a currency');
  });
});

describe('PasskeySparkMerchantConfirm', () => {
  it('shows the bound receiver, the sats first, the fee, the total, the fiat of the invoice text, the server and the time left', () => {
    show();
    expect(screen.getByTestId('passkey-spark-merchant')).toHaveTextContent('Café Paradeplatz - CHF 15.00');
    // No name of wallet-api's beside the bound receiver (A2).
    expect(screen.queryByTestId('passkey-spark-merchant-name')).not.toBeInTheDocument();
    expect(screen.queryByText('Amount', { selector: 'dt' })).not.toBeInTheDocument();
    expect(row(SPARK_MERCHANT_FIAT)).toHaveTextContent(/CHF\s15\.00/);
    // The sats are the headline and the first rows; the fiat amount of the bound text follows them.
    expect(Array.from(document.querySelectorAll('dt')).map((term) => term.textContent)).toEqual([
      'Amount (sats)',
      'Network fee',
      'Total',
      SPARK_MERCHANT_FIAT,
      'Server',
    ]);
    expect(row('Amount (sats)')).toHaveTextContent('21000 sats');
    expect(row('Network fee')).toHaveTextContent('12 sats');
    expect(row('Total')).toHaveTextContent('21012 sats');
    expect(row('Server')).toHaveTextContent('dev.api.dfx.swiss');
    expect(screen.getByText('21012 sats', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('Valid for 2:05');
    expect(screen.getByText(SPARK_MERCHANT_BOUND)).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-merchant-expired')).not.toBeInTheDocument();
  });

  it('shows neither fiat nor a server where the device verified none', () => {
    show({ fiat: null, merchant: null, host: '' });
    expect(screen.queryByText(SPARK_MERCHANT_FIAT, { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Server', { selector: 'dt' })).not.toBeInTheDocument();
    expect(row('Amount (sats)')).toHaveTextContent('21000 sats');
  });

  it('cannot be confirmed while the figures are not complete, and shows none of them', () => {
    show({}, false);
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeDisabled();
    expect(screen.queryByText('Network fee', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Total', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('21012 sats', { selector: 'p' })).not.toBeInTheDocument();
  });

  it('confirms in the click itself, asks for a current package and declines', () => {
    const order: string[] = [];
    handlers.onConfirm.mockImplementation(() => order.push('confirm'));
    show();
    document.addEventListener('click', () => order.push('handler returned'), { once: true });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    // The package's confirmSend runs inside the click: the passkey prompt is open before the handler returns.
    expect(order).toEqual(['confirm', 'handler returned']);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh the offer' }));
    expect(handlers.onRefresh).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onDecline).toHaveBeenCalledTimes(1);
    expect(handlers.onNewInvoice).not.toHaveBeenCalled();
  });

  it('counts down every second and, once the invoice has run out, offers only a new invoice', () => {
    show({ expiresAt: '2026-12-01T10:00:02.000Z' });
    expect(screen.getByRole('timer')).toHaveTextContent('Valid for 0:02');
    now += 1000;
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(screen.getByRole('timer')).toHaveTextContent('Valid for 0:01');
    now += 1000;
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-merchant-expired')).toHaveTextContent(SPARK_MERCHANT_EXPIRED);
    expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh the offer' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Get a new invoice' }));
    expect(handlers.onNewInvoice).toHaveBeenCalledTimes(1);
    expect(handlers.onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onDecline).toHaveBeenCalledTimes(1);
  });

  it('takes an expiry it cannot read as run out', () => {
    show({ expiresAt: 'soon' });
    expect(screen.getByTestId('passkey-spark-merchant-expired')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();
  });

  it('stops counting when it is gone', () => {
    const view = show();
    view.unmount();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('shows the notices and details of the confirm step', () => {
    show({}, true, { notices: <p>renewed</p>, details: <p>binding fee</p> });
    expect(screen.getByText('renewed')).toBeInTheDocument();
    expect(screen.getByText('binding fee')).toBeInTheDocument();
  });

  it('reads the clock of the page when it is given none', () => {
    jest.setSystemTime(NOW);
    render(<PasskeySparkMerchantConfirm prepared={prepared} shown={shown} complete {...handlers} />);
    expect(screen.getByRole('timer')).toHaveTextContent('Valid for 2:05');
  });
});

// The terms of the rows, in order.
function terms(): (string | null)[] {
  return Array.from(document.querySelectorAll('dt')).map((term) => term.textContent);
}

describe('SparkMerchantStatus', () => {
  it('says to whom the payment is on its way, with the figures not known yet as grey bars in their place', () => {
    render(<SparkMerchantStatus shown={shown} paid={false} />);
    expect(screen.getByTestId('passkey-spark-merchant-paying')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Paying Café Paradeplatz - CHF 15.00…');
    expect(screen.getByTestId('passkey-spark-merchant')).toHaveTextContent('Café Paradeplatz - CHF 15.00');
    expect(row(SPARK_MERCHANT_FIAT)).toHaveTextContent(/CHF\s15\.00/);
    // The rows of the confirmation keep their place; a figure not known is no figure.
    expect(terms()).toEqual(['Amount (sats)', 'Network fee', 'Total', SPARK_MERCHANT_FIAT, 'Server']);
    for (const label of ['Amount (sats)', 'Network fee', 'Total']) {
      expect(within(row(label)).getByTestId('passkey-spark-unknown')).toHaveTextContent(SPARK_NOT_KNOWN);
      expect(row(label).querySelector('dd')?.textContent).not.toMatch(/\d/);
    }
    expect(screen.getByTestId('passkey-spark-payment-total')).not.toHaveTextContent(/\d/);
    // After the yes the progress never says that nothing was sent, also when it takes long.
    act(() => {
      jest.advanceTimersByTime(SPARK_WAIT_LONG_MS);
    });
    expect(screen.getByTestId('passkey-spark-progress-long')).toHaveTextContent(SPARK_WAIT_LONG);
    expect(screen.queryByText(new RegExp(SPARK_WAIT_NOTHING_SENT))).not.toBeInTheDocument();
  });

  it('keeps the confirmed figures in place on the way, with the details and the progress of the stage', () => {
    render(
      <SparkMerchantStatus
        shown={shown}
        paid={false}
        amountSat={21000}
        feeSat={12}
        totalSat={21012}
        details={<p>binding fee</p>}
        progress={{ text: 'Confirm with your passkey…', testId: 'stage' }}
      />,
    );
    expect(screen.getByTestId('passkey-spark-payment-total')).toHaveTextContent('21012 sats');
    expect(row('Amount (sats)')).toHaveTextContent('21000 sats');
    expect(row('Network fee')).toHaveTextContent('12 sats');
    expect(row('Total')).toHaveTextContent('21012 sats');
    expect(screen.getByText('binding fee')).toBeInTheDocument();
    expect(screen.getByTestId('stage')).toHaveTextContent('Confirm with your passkey…');
    expect(screen.getByRole('status')).toBe(screen.getByTestId('stage'));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says to whom it was paid, with what wallet-api stored and the confirmed total', () => {
    render(<SparkMerchantStatus shown={shown} paid amountSat={21000} feeSat={12} totalSat={21012} />);
    expect(screen.getByTestId('passkey-spark-merchant-paid')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Paid to Café Paradeplatz - CHF 15.00');
    expect(row('Amount (sats)')).toHaveTextContent('21000 sats');
    expect(row('Network fee')).toHaveTextContent('12 sats');
    expect(row('Total')).toHaveTextContent('21012 sats');
    expect(screen.getByTestId('passkey-spark-payment-total')).toHaveTextContent('21012 sats');
    expect(terms()).toEqual(['Amount (sats)', 'Network fee', 'Total', SPARK_MERCHANT_FIAT, 'Server']);
    expect(screen.queryByTestId('passkey-spark-progress')).not.toBeInTheDocument();
  });

  it('shows no grey bar once it was paid: what is not known stays away', () => {
    render(<SparkMerchantStatus shown={shown} paid amountSat={21000} feeSat={12} />);
    expect(terms()).toEqual(['Amount (sats)', 'Network fee', SPARK_MERCHANT_FIAT, 'Server']);
    expect(screen.queryByTestId('passkey-spark-unknown')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-spark-payment-total')).not.toBeInTheDocument();
  });

  it('shows no rows when nothing is named', () => {
    render(<SparkMerchantStatus shown={{ ...shown, fiat: null, host: '' }} paid amountSat={null} feeSat={null} />);
    expect(screen.queryByRole('definition')).not.toBeInTheDocument();
    expect(document.querySelector('dl')).toBeNull();
  });
});

describe('SparkMerchantPending', () => {
  it('shows the screen of the confirmation before the invoice is checked: receiver and figures as grey bars', () => {
    render(
      <SparkMerchantPending
        testId="pending"
        receiver="alice@pay.example.com"
        progress={{ text: 'Looking up the payment request…', testId: 'progress', nothingSent: true }}
        actions={<button type="button">Back</button>}
      />,
    );
    expect(screen.getByTestId('pending')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-spark-merchant-unknown')).toHaveTextContent(SPARK_NOT_KNOWN);
    expect(screen.queryByTestId('passkey-spark-merchant')).not.toBeInTheDocument();
    expect(terms()).toEqual(['Amount (sats)', 'Network fee', 'Total', 'To']);
    expect(row('To')).toHaveTextContent('alice@pay.example.com');
    expect(screen.getByRole('status')).toHaveTextContent('Looking up the payment request…');
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
    // Before the confirmation nothing was sent, and after about ten seconds the progress says so.
    act(() => {
      jest.advanceTimersByTime(SPARK_WAIT_LONG_MS);
    });
    expect(screen.getByRole('status')).toHaveTextContent(`${SPARK_WAIT_LONG} ${SPARK_WAIT_NOTHING_SENT}`);
  });

  it('names no receiver the device did not read', () => {
    render(<SparkMerchantPending testId="pending" progress={{ text: 'x', testId: 'progress', nothingSent: true }} />);
    expect(terms()).toEqual(['Amount (sats)', 'Network fee', 'Total']);
  });

  it('shows the amount of an invoice the device checked itself, the rest as grey bars', () => {
    render(
      <SparkMerchantPending
        testId="pending"
        amountSat={1200}
        progress={{ text: 'x', testId: 'progress', nothingSent: true }}
      />,
    );
    expect(row('Amount (sats)')).toHaveTextContent('1200 sats');
    expect(within(row('Total')).getByTestId('passkey-spark-unknown')).toBeInTheDocument();
  });
});

// From the lookup to the end the same two lines follow the rows: the countdown (or its empty place) and the sentence
// about the checked invoice. Rows and details that only the checked invoice names may still move what comes after.
describe('the place of the progress and the button of a scan to pay', () => {
  // The two elements after the rows: their tag and text classes, and whether they are shown to screen readers.
  function linesAfterRows(): string[] {
    const after: string[] = [];
    let next = (document.querySelector('dl') as HTMLElement).nextElementSibling;
    for (let i = 0; i < 2 && next; i++, next = next.nextElementSibling) {
      after.push(`${next.tagName} ${next.className.replace(/\b(invisible|text-dfx\w+-\d+)\b/g, '').trim()}`);
    }
    return after;
  }

  it('keeps the same two lines between the rows and the progress or the button in every stage', () => {
    const pending = render(
      <SparkMerchantPending testId="pending" progress={{ text: 'x', testId: 'progress', nothingSent: true }} />,
    );
    const before = linesAfterRows();
    const [countdownPlace, boundPlace] = Array.from(document.querySelectorAll('dl ~ p')) as HTMLElement[];
    // Nothing of it is shown or read before the invoice is checked.
    expect(countdownPlace).toHaveAttribute('aria-hidden', 'true');
    expect(countdownPlace.className).toContain('invisible');
    expect(boundPlace).toHaveAttribute('aria-hidden', 'true');
    pending.unmount();

    const confirm = show();
    expect(linesAfterRows()).toEqual(before);
    confirm.unmount();

    render(<SparkMerchantStatus shown={shown} paid={false} amountSat={21000} feeSat={12} totalSat={21012} />);
    expect(linesAfterRows()).toEqual(before);
    expect(screen.getByText(SPARK_MERCHANT_BOUND)).toBeVisible();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });
});
