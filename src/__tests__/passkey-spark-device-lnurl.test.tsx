jest.mock('../components/home/wallet/passkey-spark-receive', () => ({
  FIELD: 'field',
  LABEL: 'label',
  PRIMARY: 'primary',
  QUIET: 'quiet',
}));
jest.mock('../components/home/wallet/passkey-transfer', () => ({
  DangerNotice: ({ title, hint }: { title: string; hint?: string }) => (
    <div role="alert">
      <strong>{title}</strong>
      {hint ? <p>{hint}</p> : null}
    </div>
  ),
  paymentErrorText: () => 'unused',
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (_match, key: string) => String(values?.[key])),
  }),
}));

import type { SparkWalletLnurlInvoice } from '@dfx.swiss/core';
import type { SparkLnurlPayRequest } from '@dfx.swiss/wallet';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  SPARK_WAIT_LONG,
  SPARK_WAIT_LONG_MS,
  SPARK_WAIT_NOTHING_SENT,
} from '../components/home/wallet/passkey-spark-payment';
import PasskeySparkDeviceLnurl, {
  SPARK_DEVICE_ADDRESS,
  SPARK_DEVICE_FETCHING_HINT,
  SPARK_DEVICE_RANGE,
  SPARK_DEVICE_UNREACHABLE,
  sparkDeviceFailureText,
  type SparkLnurlDevice,
} from '../components/home/wallet/passkey-spark-device-lnurl';
import {
  SPARK_LOOKUP_FAILED,
  SPARK_LOOKUP_FAILURE_TEXTS,
  SPARK_LOOKUP_LOOKING,
  SPARK_LOOKUP_OTHER,
} from '../components/home/wallet/passkey-spark-lookup';

// Owner decision D2, reversed flow: the device fetches the pay request and the invoice of a third-party server itself;
// this view shows the pay request, asks the amount and hands exactly the fetched invoice on.

const SCANNED = 'alice@pay.example.com';

const PAY_REQUEST: SparkLnurlPayRequest = {
  kind: 'lightningAddress',
  address: SCANNED,
  link: 'https://pay.example.com/.well-known/lnurlp/alice',
  host: 'pay.example.com',
  metadata: '[["text/plain","Coffee for Alice"]]',
  description: 'Coffee for Alice',
  minSats: 10,
  maxSats: 5000,
  callback: 'https://pay.example.com/cb',
};

const INVOICE: SparkWalletLnurlInvoice = {
  kind: 'lightningAddress',
  address: SCANNED,
  link: PAY_REQUEST.link,
  host: PAY_REQUEST.host,
  metadata: PAY_REQUEST.metadata,
  bolt11: 'lnbc1example',
  amountSats: 1200,
};

const mismatch = (value: string) =>
  Object.assign(new Error('mismatch'), { code: 'spark-lnurl-mismatch', mismatch: value });
const unreachable = () => Object.assign(new Error('unreachable'), { code: 'spark-lnurl-unreachable' });

function device(patch: Partial<SparkLnurlDevice> = {}): SparkLnurlDevice & {
  payRequest: jest.Mock;
  invoice: jest.Mock;
} {
  return {
    payRequest: jest.fn(async () => PAY_REQUEST),
    invoice: jest.fn(async () => INVOICE),
    ...patch,
  } as SparkLnurlDevice & { payRequest: jest.Mock; invoice: jest.Mock };
}

async function open(lnurl: SparkLnurlDevice, onInvoice = jest.fn(), onBack = jest.fn()) {
  const view = render(<PasskeySparkDeviceLnurl input={SCANNED} lnurl={lnurl} onInvoice={onInvoice} onBack={onBack} />);
  await act(async () => undefined);
  return { view, onInvoice, onBack };
}

const amountField = () => screen.getByLabelText('Amount (sats)');
const continueButton = () => screen.getByRole('button', { name: 'Continue' });

describe('PasskeySparkDeviceLnurl', () => {
  it('fetches the pay request of the scanned text and shows it with the range of the amount', async () => {
    const lnurl = device();
    await open(lnurl);
    expect(lnurl.payRequest.mock.calls).toEqual([[SCANNED]]);
    expect(screen.getByTestId('passkey-spark-device-amount')).toBeTruthy();
    expect(screen.getByText('Coffee for Alice')).toBeTruthy();
    expect(screen.getByText(SPARK_DEVICE_ADDRESS)).toBeTruthy();
    expect(screen.getByText(SCANNED)).toBeTruthy();
    expect(screen.getByText('pay.example.com')).toBeTruthy();
    expect(
      screen.getByText(SPARK_DEVICE_RANGE.replace('{{min}}', '10').replace('{{max}}', '5000'), { exact: false }),
    ).toBeTruthy();
    expect(lnurl.invoice).not.toHaveBeenCalled();
  });

  it('names the payment request once in the hint of the amount, with the range as its own sentence', async () => {
    await open(device());
    const hint = screen.getByText(SPARK_DEVICE_RANGE.replace('{{min}}', '10').replace('{{max}}', '5000'), {
      exact: false,
    });
    expect(hint.textContent?.match(/This payment request/g)).toHaveLength(1);
    expect(hint).toHaveTextContent('Enter it in sats. It accepts 10 to 5000 sats.');
  });

  it('shows no address row for an LNURL-pay', async () => {
    const { address: _address, ...plain } = PAY_REQUEST;
    await open(device({ payRequest: jest.fn(async () => ({ ...plain, kind: 'lnurlPay' as const })) }));
    expect(screen.queryByText(SPARK_DEVICE_ADDRESS)).toBeNull();
  });

  it('shows the fetching state while the device asks the server', async () => {
    render(
      <PasskeySparkDeviceLnurl
        input={SCANNED}
        lnurl={device({ payRequest: jest.fn(() => new Promise<SparkLnurlPayRequest>(() => undefined)) })}
        onInvoice={jest.fn()}
        onBack={jest.fn()}
      />,
    );
    expect(screen.getByTestId('passkey-spark-device-fetching')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(SPARK_LOOKUP_LOOKING);
    expect(screen.getByText(SPARK_DEVICE_FETCHING_HINT)).toBeTruthy();
  });

  it('fetches on the screen of the merchant confirmation: the address as read, the rest not known yet', () => {
    jest.useFakeTimers();
    try {
      render(
        <PasskeySparkDeviceLnurl
          input={SCANNED}
          receiver={SCANNED}
          lnurl={device({ payRequest: jest.fn(() => new Promise<SparkLnurlPayRequest>(() => undefined)) })}
          onInvoice={jest.fn()}
          onBack={jest.fn()}
        />,
      );
      const fetching = screen.getByTestId('passkey-spark-device-fetching');
      expect(within(fetching).getByTestId('passkey-spark-merchant-unknown')).toBeTruthy();
      expect(Array.from(fetching.querySelectorAll('dt')).map((term) => term.textContent)).toEqual([
        'Amount (sats)',
        'Network fee',
        'Total',
        'To',
      ]);
      expect(within(fetching).getByText(SCANNED, { selector: 'dd' })).toBeTruthy();
      act(() => {
        jest.advanceTimersByTime(SPARK_WAIT_LONG_MS);
      });
      expect(screen.getByRole('status')).toHaveTextContent(`${SPARK_WAIT_LONG} ${SPARK_WAIT_NOTHING_SENT}`);
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks the invoice only for whole sats within the range, and hands exactly it on', async () => {
    const lnurl = device();
    const { onInvoice } = await open(lnurl);
    for (const [text, enabled] of [
      ['', false],
      ['abc', false],
      ['9', false],
      ['5001', false],
      ['10', true],
      ['5000', true],
      ['1200', true],
    ] as const) {
      fireEvent.change(amountField(), { target: { value: text } });
      expect([text, (continueButton() as HTMLButtonElement).disabled]).toEqual([text, !enabled]);
    }
    await act(async () => {
      fireEvent.click(continueButton());
    });
    expect(lnurl.invoice.mock.calls).toEqual([[PAY_REQUEST, 1200]]);
    expect(onInvoice.mock.calls).toEqual([[INVOICE]]);
  });

  it('shows the entered sats while the device fetches the invoice of that amount', async () => {
    await open(device({ invoice: jest.fn(() => new Promise<never>(() => undefined)) }));
    fireEvent.change(amountField(), { target: { value: '1200' } });
    fireEvent.click(continueButton());
    const fetching = screen.getByTestId('passkey-spark-device-fetching');
    const amount = within(fetching).getByText('Amount (sats)', { selector: 'dt' }).parentElement as HTMLElement;
    expect(amount).toHaveTextContent('1200 sats');
    expect(fetching.querySelectorAll('dd [data-testid="passkey-spark-unknown"]')).toHaveLength(2);
  });

  it('fetches the invoice at once for a pay request of exactly one amount', async () => {
    const fixed = { ...PAY_REQUEST, minSats: 777, maxSats: 777 };
    const lnurl = device({ payRequest: jest.fn(async () => fixed) });
    const { onInvoice } = await open(lnurl);
    expect(lnurl.invoice.mock.calls).toEqual([[fixed, 777]]);
    expect(onInvoice.mock.calls).toEqual([[INVOICE]]);
    expect(screen.queryByTestId('passkey-spark-device-amount')).toBeNull();
  });

  it('says why the pay request could not be fetched, and tries again', async () => {
    const payRequest = jest.fn().mockRejectedValueOnce(unreachable()).mockResolvedValueOnce(PAY_REQUEST);
    await open(device({ payRequest }));
    expect(screen.getByTestId('passkey-spark-device-error')).toBeTruthy();
    expect(screen.getByText(SPARK_LOOKUP_FAILED)).toBeTruthy();
    expect(screen.getByText(SPARK_DEVICE_UNREACHABLE)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(payRequest).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('passkey-spark-device-amount')).toBeTruthy();
  });

  it('says why the invoice failed the check, and goes back to the amount', async () => {
    const lnurl = device({ invoice: jest.fn(async () => Promise.reject(mismatch('lnurl-description'))) });
    const { onInvoice } = await open(lnurl);
    fireEvent.change(amountField(), { target: { value: '100' } });
    await act(async () => {
      fireEvent.click(continueButton());
    });
    expect(screen.getByText(SPARK_LOOKUP_FAILURE_TEXTS.invoiceMismatch)).toBeTruthy();
    expect(onInvoice).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByTestId('passkey-spark-device-amount')).toBeTruthy();
    expect(lnurl.payRequest).toHaveBeenCalledTimes(1);
  });

  it('names every failure in a sentence; nothing was paid', () => {
    expect(sparkDeviceFailureText(unreachable())).toBe(SPARK_DEVICE_UNREACHABLE);
    expect(sparkDeviceFailureText(mismatch('lnurl-offer'))).toBe(SPARK_LOOKUP_FAILURE_TEXTS.malformedAnswer);
    expect(sparkDeviceFailureText(mismatch('lnurl-amount'))).toBe(SPARK_LOOKUP_FAILURE_TEXTS.invoiceMismatch);
    expect(sparkDeviceFailureText(new Error('other'))).toBe(SPARK_LOOKUP_OTHER);
    expect(sparkDeviceFailureText(null)).toBe(SPARK_LOOKUP_OTHER);
  });

  it('goes back on Back in every state', async () => {
    const { onBack } = await open(device());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('changes nothing once it is gone, or for an answer that came after a newer request', async () => {
    let answer: (value: SparkLnurlPayRequest) => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    const pending = jest
      .fn()
      .mockImplementationOnce(() => new Promise<SparkLnurlPayRequest>((resolve) => (answer = resolve)))
      .mockImplementationOnce(() => new Promise<SparkLnurlPayRequest>((_resolve, reject) => (fail = reject)));
    const gone = render(
      <PasskeySparkDeviceLnurl
        input={SCANNED}
        lnurl={device({ payRequest: pending })}
        onInvoice={jest.fn()}
        onBack={jest.fn()}
      />,
    );
    gone.unmount();
    await act(async () => answer(PAY_REQUEST));
    const failing = render(
      <PasskeySparkDeviceLnurl
        input={SCANNED}
        lnurl={device({ payRequest: pending })}
        onInvoice={jest.fn()}
        onBack={jest.fn()}
      />,
    );
    failing.unmount();
    await act(async () => fail(unreachable()));
    // An invoice that arrives after the view is gone is not handed on, and neither is its failure shown.
    let invoiceAnswer: (value: SparkWalletLnurlInvoice) => void = () => undefined;
    let invoiceFail: (error: unknown) => void = () => undefined;
    const invoice = jest
      .fn()
      .mockImplementationOnce(() => new Promise<SparkWalletLnurlInvoice>((resolve) => (invoiceAnswer = resolve)))
      .mockImplementationOnce(() => new Promise<SparkWalletLnurlInvoice>((_resolve, reject) => (invoiceFail = reject)));
    for (const settle of [() => invoiceAnswer(INVOICE), () => invoiceFail(unreachable())]) {
      const onInvoice = jest.fn();
      const { view } = await open(device({ invoice }), onInvoice);
      fireEvent.change(amountField(), { target: { value: '100' } });
      fireEvent.click(continueButton());
      view.unmount();
      await act(async () => settle());
      expect(onInvoice).not.toHaveBeenCalled();
    }
  });
});
