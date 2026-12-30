jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (_match, key: string) => String(values?.[key])),
  }),
}));

import { act, render, renderHook, screen, within } from '@testing-library/react';
import {
  SPARK_NOT_KNOWN,
  SPARK_WAIT_LONG,
  SPARK_WAIT_LONG_MS,
  SPARK_WAIT_NOTHING_SENT,
  SparkPaymentHeadline,
  SparkPaymentRows,
  SparkPaymentTitle,
  SparkProgress,
  useLongWait,
} from '../components/home/wallet/passkey-spark-payment';

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

function wait(ms: number): void {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
}

describe('useLongWait', () => {
  it('turns true after about ten seconds in the same stage, and false again at once for the next stage', () => {
    const { result, rerender, unmount } = renderHook(({ key }) => useLongWait(key), { initialProps: { key: 'a' } });
    expect(result.current).toBe(false);
    wait(SPARK_WAIT_LONG_MS - 1);
    expect(result.current).toBe(false);
    wait(1);
    expect(result.current).toBe(true);

    rerender({ key: 'b' });
    expect(result.current).toBe(false);
    wait(SPARK_WAIT_LONG_MS - 1);
    expect(result.current).toBe(false);
    wait(1);
    expect(result.current).toBe(true);
    unmount();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('clears the pending timer of a stage it leaves early and of a view that is gone before the time is up', () => {
    const { result, rerender, unmount } = renderHook(({ key }) => useLongWait(key), { initialProps: { key: 'a' } });
    wait(SPARK_WAIT_LONG_MS - 1);
    rerender({ key: 'b' });
    // Only the timer of the new stage runs: the old one would make stage b long at once.
    expect(jest.getTimerCount()).toBe(1);
    wait(1);
    expect(result.current).toBe(false);
    wait(SPARK_WAIT_LONG_MS - 2);
    expect(result.current).toBe(false);
    unmount();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('is ten seconds by default', () => {
    expect(SPARK_WAIT_LONG_MS).toBe(10_000);
  });
});

describe('SparkProgress', () => {
  it('announces the text of the stage as a status, with a spinner hidden from screen readers', () => {
    render(<SparkProgress text="Preparing the payment…" testId="stage" nothingSent />);
    const status = screen.getByRole('status');
    expect(status).toBe(screen.getByTestId('stage'));
    // Exactly the stage's text until it takes long.
    expect(status.textContent).toBe('Preparing the payment…');
    expect(screen.getByTestId('passkey-spark-spinner')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says that it takes longer than usual and, before the confirmation, that nothing has been sent', () => {
    render(<SparkProgress text="Preparing the payment…" testId="stage" nothingSent />);
    wait(SPARK_WAIT_LONG_MS);
    expect(screen.getByRole('status')).toHaveTextContent(
      `Preparing the payment…${SPARK_WAIT_LONG} ${SPARK_WAIT_NOTHING_SENT}`,
    );
  });

  it('never says that nothing has been sent after the confirmation', () => {
    render(<SparkProgress text="Sending…" testId="stage" nothingSent={false} />);
    wait(SPARK_WAIT_LONG_MS * 3);
    expect(screen.getByTestId('passkey-spark-progress-long')).toHaveTextContent(SPARK_WAIT_LONG);
    expect(screen.getByRole('status').textContent).not.toContain(SPARK_WAIT_NOTHING_SENT);
  });

  it('starts counting again in the next stage', () => {
    const view = render(<SparkProgress text="Confirm with your passkey…" testId="verifying" nothingSent={false} />);
    wait(SPARK_WAIT_LONG_MS);
    expect(screen.getByTestId('passkey-spark-progress-long')).toBeInTheDocument();
    view.rerender(<SparkProgress text="Sending…" testId="sending" nothingSent={false} />);
    expect(screen.queryByTestId('passkey-spark-progress-long')).not.toBeInTheDocument();
    expect(screen.getByRole('status').textContent).toBe('Sending…');
    wait(SPARK_WAIT_LONG_MS);
    expect(screen.getByTestId('passkey-spark-progress-long')).toBeInTheDocument();
  });

  it('scrolls into view when it appears and when it says that it takes longer', () => {
    const shown: HTMLElement[] = [];
    const scrollIntoView = jest.fn(function (this: HTMLElement) {
      shown.push(this);
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    try {
      render(<SparkProgress text="Sending…" testId="stage" nothingSent={false} />);
      expect(shown).toEqual([screen.getByTestId('passkey-spark-progress')]);
      wait(SPARK_WAIT_LONG_MS);
      expect(shown).toEqual([
        screen.getByTestId('passkey-spark-progress'),
        screen.getByTestId('passkey-spark-progress-long'),
      ]);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    }
  });

  it('fills the values of its text', () => {
    render(
      <SparkProgress text="Paying {{merchant}}…" values={{ merchant: 'Shop AG' }} testId="stage" nothingSent={false} />,
    );
    expect(screen.getByRole('status').textContent).toBe('Paying Shop AG…');
  });
});

describe('the facts of the payment', () => {
  it('shows a fact not known yet as a grey bar without a digit, named for screen readers, at the height of a value', () => {
    render(
      <SparkPaymentRows
        rows={[
          ['To', 'lnbc1'],
          ['Network fee', null],
        ]}
      />,
    );
    const fee = screen.getByText('Network fee', { selector: 'dt' }).parentElement as HTMLElement;
    const bar = within(fee).getByTestId('passkey-spark-unknown');
    expect(bar).toHaveTextContent(SPARK_NOT_KNOWN);
    expect(fee.querySelector('dd')?.textContent).not.toMatch(/\d/);
    // The same row as a value: the bar is a box inside the line of the text.
    expect(fee.className).toBe((screen.getByText('To', { selector: 'dt' }).parentElement as HTMLElement).className);
    expect(bar.className).toContain('h-4');
    expect(screen.getByText('lnbc1', { selector: 'dd' })).toBeInTheDocument();
  });

  it('shows the total as the headline, the bar while it is not known yet, and nothing without one', () => {
    const view = render(<SparkPaymentHeadline text="21012 sats" />);
    expect(screen.getByTestId('passkey-spark-payment-total')).toHaveTextContent('21012 sats');
    const known = screen.getByTestId('passkey-spark-payment-total').className;
    view.rerender(<SparkPaymentHeadline text={null} />);
    expect(screen.getByTestId('passkey-spark-payment-total')).not.toHaveTextContent(/\d/);
    expect(screen.getByTestId('passkey-spark-payment-total')).toHaveTextContent(SPARK_NOT_KNOWN);
    // The same line, so nothing below it moves when the total comes.
    expect(screen.getByTestId('passkey-spark-payment-total').className).toBe(known);
    // One line of the total plus the padding, also around the lower bar.
    expect(known).toContain('min-h-[calc(1.1em+0.5rem)]');
    expect(known).toContain('pt-2');
    view.rerender(<SparkPaymentHeadline text={undefined} />);
    expect(screen.queryByTestId('passkey-spark-payment-total')).not.toBeInTheDocument();
  });

  it('shows the receiver of a scan to pay, or the bar while the invoice is not checked yet', () => {
    const view = render(<SparkPaymentTitle text="Café Paradeplatz - CHF 15.00" />);
    expect(screen.getByRole('heading')).toHaveTextContent('Café Paradeplatz - CHF 15.00');
    expect(screen.getByTestId('passkey-spark-merchant')).toBeInTheDocument();
    view.rerender(<SparkPaymentTitle text={null} />);
    expect(screen.getByTestId('passkey-spark-merchant-unknown')).toHaveTextContent(SPARK_NOT_KNOWN);
    expect(screen.queryByTestId('passkey-spark-merchant')).not.toBeInTheDocument();
  });
});
