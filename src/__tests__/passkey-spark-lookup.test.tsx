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
  // wallet-api's sentence of a refusal, as the send page reads it.
  paymentErrorText: (error: { userMessage?: string }) => error.userMessage ?? 'Something went wrong.',
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (_match, key: string) => String(values?.[key])),
  }),
}));

import type { WalletLnurlLookup } from '@dfx.swiss/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  SPARK_WAIT_LONG,
  SPARK_WAIT_LONG_MS,
  SPARK_WAIT_NOTHING_SENT,
} from '../components/home/wallet/passkey-spark-payment';
import PasskeySparkLookup, {
  SPARK_LOOKUP_AMOUNT_HINT,
  SPARK_LOOKUP_FAILED,
  SPARK_LOOKUP_FAILURE_TEXTS,
  SPARK_LOOKUP_KINDS,
  SPARK_LOOKUP_LOOKING,
  SPARK_LOOKUP_NEW_AMOUNT,
  SPARK_LOOKUP_OTHER,
  SPARK_LOOKUP_OTHER_AMOUNT,
  SPARK_LOOKUP_RETRY_CODES,
  SPARK_LOOKUP_ROUNDS,
  SPARK_LOOKUP_SLOW,
  SPARK_LOOKUP_UNSUPPORTED,
  SPARK_LOOKUP_UNSUPPORTED_CODES,
  SPARK_LOOKUP_WAIT_MORE,
  SPARK_LOOKUP_WAIT_SECONDS,
  sparkLookupFailureText,
  sparkLookupKind,
  type SparkLookups,
} from '../components/home/wallet/passkey-spark-lookup';

const SCANNED =
  'https://app.dfx.swiss/pl?lightning=LNURL1DP68GURN8GHJ7CTSDYHXGENC9EEHW6TNWVHHVVF0WAJX2UMWV4EXGVNXV4JNJ4M9W3';

function lookup(patch: Partial<WalletLnurlLookup> = {}): WalletLnurlLookup {
  return {
    id: 'lookup-1',
    kind: 'lnurlPay',
    target: 'https://api.dfx.swiss/v1/lnurlp/pl_1',
    address: null,
    amountSats: null,
    seenAmountSats: null,
    status: 'pending',
    errorCode: null,
    offer: null,
    requestedAt: '2026-12-01T10:00:00.000Z',
    resolvedAt: null,
    ...patch,
  };
}

const OFFER = {
  kind: 'lnurlPay',
  link: 'https://pay.example/.well-known/lnurlp/alice',
  host: 'pay.example',
  callback: 'https://pay.example/cb',
  metadata: '[["text/plain","Coffee for Alice"]]',
  description: 'Coffee for Alice',
  minSendableMsat: 1000,
  maxSendableMsat: 100000000,
};

const invoiceLookup = lookup({ status: 'invoice', resolvedAt: '2026-12-01T10:00:01.000Z' });

function api(patch: Partial<Record<keyof SparkLookups, jest.Mock>> = {}): Record<keyof SparkLookups, jest.Mock> {
  return {
    createLnurlLookup: jest.fn().mockResolvedValue(invoiceLookup),
    getLnurlLookup: jest.fn().mockResolvedValue(invoiceLookup),
    renewLnurlLookup: jest.fn().mockResolvedValue(invoiceLookup),
    ...patch,
  };
}

const onInvoice = jest.fn();
const onBack = jest.fn();

async function settle(): Promise<void> {
  await act(async () => undefined);
}

function show(lookups: SparkLookups, renew?: string) {
  return render(
    <PasskeySparkLookup input={SCANNED} renew={renew} lookups={lookups} onInvoice={onInvoice} onBack={onBack} />,
  );
}

beforeEach(() => {
  onInvoice.mockReset();
  onBack.mockReset();
});

describe('the kinds and sentences of scan to pay', () => {
  it("takes exactly wallet-api's two lookup kinds", () => {
    expect(SPARK_LOOKUP_KINDS).toEqual(['lnurlPay', 'lightningAddress']);
    expect(sparkLookupKind('lnurlPay')).toBe(true);
    expect(sparkLookupKind('lightningAddress')).toBe(true);
    for (const kind of ['bolt11', 'sparkAddress', 'bitcoinAddress', 'lnurlWithdraw', '']) {
      expect(sparkLookupKind(kind)).toBe(false);
    }
  });

  it("has a sentence for every failure code of wallet-api's lookup, and the general one for any other", () => {
    expect(Object.keys(SPARK_LOOKUP_FAILURE_TEXTS).sort()).toEqual(
      [
        'hostNotAllowed',
        'notPayRequest',
        'malformedAnswer',
        'refused',
        'nothingToPay',
        'unreachable',
        'noLightning',
        'expired',
        'amountChanged',
        'amountOutOfRange',
        'invoiceMismatch',
      ].sort(),
    );
    for (const [code, text] of Object.entries(SPARK_LOOKUP_FAILURE_TEXTS)) {
      expect(sparkLookupFailureText(code)).toBe(text);
      expect(text).toMatch(/^[A-Z].*\.$/);
      expect(text).not.toMatch(/[a-z]+[A-Z][a-z]+/);
    }
    expect(new Set(Object.values(SPARK_LOOKUP_FAILURE_TEXTS)).size).toBe(11);
    expect(sparkLookupFailureText('somethingNew')).toBe(SPARK_LOOKUP_OTHER);
    expect(sparkLookupFailureText('toString')).toBe(SPARK_LOOKUP_OTHER);
    expect(sparkLookupFailureText(null)).toBe(SPARK_LOOKUP_OTHER);
    expect(SPARK_LOOKUP_UNSUPPORTED_CODES).toEqual(['noLightning', 'notPayRequest']);
    expect(SPARK_LOOKUP_RETRY_CODES).toEqual(['unreachable']);
  });
});

describe('PasskeySparkLookup', () => {
  it('hands the scanned text to the lookup, shows the progress and goes on with the invoice', async () => {
    let answer: (value: WalletLnurlLookup) => void = () => undefined;
    const lookups = api({
      createLnurlLookup: jest.fn(
        () =>
          new Promise<WalletLnurlLookup>((resolve) => {
            answer = resolve;
          }),
      ),
    });
    show(lookups);
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_LOOKUP_LOOKING);
    expect(lookups.createLnurlLookup).toHaveBeenCalledTimes(1);
    expect(lookups.createLnurlLookup).toHaveBeenCalledWith({ input: SCANNED });
    expect(lookups.renewLnurlLookup).not.toHaveBeenCalled();
    expect(onInvoice).not.toHaveBeenCalled();
    await act(async () => answer(invoiceLookup));
    expect(onInvoice).toHaveBeenCalledTimes(1);
    expect(onInvoice).toHaveBeenCalledWith(invoiceLookup, undefined);
    expect(lookups.getLnurlLookup).not.toHaveBeenCalled();
    // While the send starts, the progress stays.
    expect(screen.getByRole('status')).toHaveTextContent(SPARK_LOOKUP_LOOKING);
  });

  it('looks up on the screen of the merchant confirmation: the receiver as read, the rest not known yet', () => {
    jest.useFakeTimers();
    try {
      const lookups = api({ createLnurlLookup: jest.fn(() => new Promise<WalletLnurlLookup>(() => undefined)) });
      render(
        <PasskeySparkLookup
          input={SCANNED}
          receiver="https://api.dfx.swiss/v1/lnurlp/pl_1"
          lookups={lookups}
          onInvoice={onInvoice}
          onBack={onBack}
        />,
      );
      const looking = screen.getByTestId('passkey-spark-lookup-looking');
      expect(within(looking).getByTestId('passkey-spark-merchant-unknown')).toBeInTheDocument();
      const terms = Array.from(looking.querySelectorAll('dt')).map((term) => term.textContent);
      expect(terms).toEqual(['Amount (sats)', 'Network fee', 'Total', 'To']);
      // The headline total and the three figures are grey bars, besides the receiver of the invoice.
      expect(looking.querySelectorAll('dd [data-testid="passkey-spark-unknown"]')).toHaveLength(3);
      expect(within(looking).getByTestId('passkey-spark-payment-total')).not.toHaveTextContent(/\d/);
      expect(within(looking).getByText('https://api.dfx.swiss/v1/lnurlp/pl_1')).toBeInTheDocument();
      expect(screen.getByRole('status').textContent).toBe(SPARK_LOOKUP_LOOKING);
      // Nothing is paid before the confirmation: after about ten seconds the progress says so.
      act(() => {
        jest.advanceTimersByTime(SPARK_WAIT_LONG_MS);
      });
      expect(screen.getByRole('status')).toHaveTextContent(`${SPARK_WAIT_LONG} ${SPARK_WAIT_NOTHING_SENT}`);
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reads a pending lookup again, waiting on wallet-api, until it is resolved', async () => {
    const pending = lookup();
    const lookups = api({
      createLnurlLookup: jest.fn().mockResolvedValue(pending),
      getLnurlLookup: jest.fn().mockResolvedValueOnce(pending).mockResolvedValueOnce(invoiceLookup),
    });
    show(lookups);
    await settle();
    expect(lookups.getLnurlLookup).toHaveBeenCalledTimes(2);
    expect(lookups.getLnurlLookup).toHaveBeenCalledWith('lookup-1', SPARK_LOOKUP_WAIT_SECONDS);
    expect(SPARK_LOOKUP_WAIT_SECONDS).toBe(20);
    expect(onInvoice).toHaveBeenCalledWith(invoiceLookup, undefined);
  });

  it('says that the server takes long after its rounds, and waits again on request', async () => {
    const pending = lookup();
    const lookups = api({
      createLnurlLookup: jest.fn().mockResolvedValue(pending),
      getLnurlLookup: jest.fn().mockResolvedValue(pending),
    });
    show(lookups);
    await settle();
    expect(SPARK_LOOKUP_ROUNDS).toBe(6);
    expect(lookups.getLnurlLookup).toHaveBeenCalledTimes(SPARK_LOOKUP_ROUNDS);
    expect(screen.getByTestId('passkey-spark-lookup-slow')).toHaveTextContent(SPARK_LOOKUP_SLOW);
    expect(onInvoice).not.toHaveBeenCalled();

    lookups.getLnurlLookup.mockReset().mockResolvedValue(invoiceLookup);
    fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_WAIT_MORE }));
    await settle();
    expect(lookups.getLnurlLookup).toHaveBeenCalledTimes(1);
    expect(lookups.getLnurlLookup).toHaveBeenCalledWith('lookup-1', SPARK_LOOKUP_WAIT_SECONDS);
    expect(lookups.createLnurlLookup).toHaveBeenCalledTimes(1);
    expect(onInvoice).toHaveBeenCalledWith(invoiceLookup, undefined);
  });

  it('asks the amount only for a pay request that leaves it open, and looks it up with that amount', async () => {
    const open = lookup({ status: 'amountRequired', offer: OFFER });
    const lookups = api({ createLnurlLookup: jest.fn().mockResolvedValueOnce(open).mockResolvedValue(invoiceLookup) });
    show(lookups);
    await settle();
    const view = screen.getByTestId('passkey-spark-lookup-amount');
    expect(view).toHaveTextContent(SPARK_LOOKUP_AMOUNT_HINT);
    expect(view).toHaveTextContent('Coffee for Alice');
    expect(view).toHaveTextContent('pay.example');
    const go = screen.getByRole('button', { name: 'Continue' });
    expect(go).toBeDisabled();
    const field = screen.getByLabelText('Amount (sats)');
    fireEvent.change(field, { target: { value: '12.5' } });
    expect(go).toBeDisabled();
    fireEvent.change(field, { target: { value: '1000' } });
    expect(go).toBeEnabled();
    fireEvent.click(go);
    await settle();
    expect(lookups.createLnurlLookup).toHaveBeenCalledTimes(2);
    expect(lookups.createLnurlLookup).toHaveBeenLastCalledWith({ input: SCANNED, amountSats: 1000 });
    // The invoice goes on with the sats the lookup asked for, shown while its payment is prepared.
    expect(onInvoice).toHaveBeenCalledWith(invoiceLookup, 1000);
  });

  it('shows the entered sats while the lookup of that amount is under way, and only the figures not known as bars', async () => {
    const open = lookup({ status: 'amountRequired', offer: OFFER });
    const lookups = api({
      createLnurlLookup: jest
        .fn()
        .mockResolvedValueOnce(open)
        .mockImplementation(() => new Promise<WalletLnurlLookup>(() => undefined)),
    });
    show(lookups);
    await settle();
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const looking = screen.getByTestId('passkey-spark-lookup-looking');
    const amount = within(looking).getByText('Amount (sats)', { selector: 'dt' }).parentElement as HTMLElement;
    expect(amount).toHaveTextContent('1000 sats');
    expect(looking.querySelectorAll('dd [data-testid="passkey-spark-unknown"]')).toHaveLength(2);
  });

  it('asks the amount without rows when the pay request names neither description nor host', async () => {
    show(api({ createLnurlLookup: jest.fn().mockResolvedValue(lookup({ status: 'amountRequired' })) }));
    await settle();
    const view = screen.getByTestId('passkey-spark-lookup-amount');
    expect(view.querySelector('dl')).toBeNull();
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('');
  });

  it.each(SPARK_LOOKUP_UNSUPPORTED_CODES)('says that %s is not supported, with no way to pay it', async (code) => {
    show(api({ createLnurlLookup: jest.fn().mockResolvedValue(lookup({ status: 'failed', errorCode: code })) }));
    await settle();
    const view = screen.getByTestId('passkey-spark-lookup-failed');
    expect(view).toHaveAttribute('data-code', code);
    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_LOOKUP_UNSUPPORTED);
    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_LOOKUP_FAILURE_TEXTS[code]);
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Back']);
    expect(onInvoice).not.toHaveBeenCalled();
  });

  it.each(['hostNotAllowed', 'expired', 'nothingToPay', 'refused', 'malformedAnswer', 'invoiceMismatch'])(
    'refuses %s with its sentence and no way to pay it',
    async (code) => {
      show(api({ createLnurlLookup: jest.fn().mockResolvedValue(lookup({ status: 'failed', errorCode: code })) }));
      await settle();
      expect(screen.getByRole('alert')).toHaveTextContent(SPARK_LOOKUP_FAILED);
      expect(screen.getByRole('alert')).not.toHaveTextContent(SPARK_LOOKUP_UNSUPPORTED);
      expect(screen.getByRole('alert')).toHaveTextContent(SPARK_LOOKUP_FAILURE_TEXTS[code]);
      expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Back']);
    },
  );

  it('shows the general sentence for a failure without a known code', async () => {
    show(api({ createLnurlLookup: jest.fn().mockResolvedValue(lookup({ status: 'failed' })) }));
    await settle();
    expect(screen.getByTestId('passkey-spark-lookup-failed')).not.toHaveAttribute('data-code');
    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_LOOKUP_OTHER);
    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_LOOKUP_FAILED);
  });

  it('takes a status wallet-api adds later as a failure', async () => {
    show(api({ createLnurlLookup: jest.fn().mockResolvedValue(lookup({ status: 'later' })) }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_LOOKUP_OTHER);
    expect(onInvoice).not.toHaveBeenCalled();
  });

  it('shows the new amount after the receiver changed it, through a new lookup without the old amount', async () => {
    const changed = lookup({ status: 'failed', errorCode: 'amountChanged', offer: OFFER });
    const lookups = api({ renewLnurlLookup: jest.fn().mockResolvedValue(changed) });
    show(lookups, 'lookup-0');
    await settle();
    expect(lookups.renewLnurlLookup).toHaveBeenCalledWith('lookup-0');
    expect(lookups.createLnurlLookup).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_LOOKUP_FAILURE_TEXTS.amountChanged);
    expect(onInvoice).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_NEW_AMOUNT }));
    await settle();
    expect(lookups.createLnurlLookup).toHaveBeenCalledTimes(1);
    expect(lookups.createLnurlLookup).toHaveBeenCalledWith({ input: SCANNED });
    expect(lookups.renewLnurlLookup).toHaveBeenCalledTimes(1);
    expect(onInvoice).toHaveBeenCalledWith(invoiceLookup, undefined);
  });

  it('asks for another amount after one the pay request does not accept', async () => {
    const out = lookup({ status: 'failed', errorCode: 'amountOutOfRange', offer: OFFER });
    show(api({ createLnurlLookup: jest.fn().mockResolvedValue(out) }));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(SPARK_LOOKUP_FAILURE_TEXTS.amountOutOfRange);
    fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_OTHER_AMOUNT }));
    expect(screen.getByTestId('passkey-spark-lookup-amount')).toHaveTextContent('Coffee for Alice');
  });

  it('tries a lookup again after an unreachable server, renewing again when it was a renewal', async () => {
    const unreachable = lookup({ status: 'failed', errorCode: 'unreachable' });
    const fresh = api({
      createLnurlLookup: jest.fn().mockResolvedValueOnce(unreachable).mockResolvedValue(invoiceLookup),
    });
    const view = show(fresh);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(fresh.createLnurlLookup).toHaveBeenCalledTimes(2);
    expect(fresh.createLnurlLookup).toHaveBeenLastCalledWith({ input: SCANNED });
    expect(onInvoice).toHaveBeenCalledTimes(1);
    view.unmount();

    const renewal = api({
      renewLnurlLookup: jest.fn().mockResolvedValueOnce(unreachable).mockResolvedValue(invoiceLookup),
    });
    show(renewal, 'lookup-0');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(renewal.renewLnurlLookup).toHaveBeenCalledTimes(2);
    expect(renewal.createLnurlLookup).not.toHaveBeenCalled();
    expect(onInvoice).toHaveBeenCalledTimes(2);
  });

  it('shows no entered sats while a renewal is tried again after the lookup of another amount failed', async () => {
    const changed = lookup({ status: 'failed', errorCode: 'amountChanged', offer: OFFER });
    const open = lookup({ status: 'amountRequired', offer: OFFER });
    const unreachable = lookup({ status: 'failed', errorCode: 'unreachable' });
    const lookups = api({
      renewLnurlLookup: jest
        .fn()
        .mockResolvedValueOnce(changed)
        .mockImplementation(() => new Promise<WalletLnurlLookup>(() => undefined)),
      createLnurlLookup: jest.fn().mockResolvedValueOnce(open).mockResolvedValueOnce(unreachable),
    });
    show(lookups, 'lookup-0');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: SPARK_LOOKUP_NEW_AMOUNT }));
    await settle();
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    // Try again renews the original lookup, whose amount is not known before its answer.
    expect(lookups.renewLnurlLookup).toHaveBeenCalledTimes(2);
    const looking = screen.getByTestId('passkey-spark-lookup-looking');
    expect(looking.querySelectorAll('dd [data-testid="passkey-spark-unknown"]')).toHaveLength(3);
    expect(looking).not.toHaveTextContent('1000 sats');
  });

  it("shows wallet-api's sentence when the lookup is refused, and tries again on request", async () => {
    const refusal = Object.assign(new Error('LnurlLookupTooMany'), {
      code: 'LnurlLookupTooMany',
      userMessage: 'Other payment requests are still being looked up. Please wait a moment and try again.',
    });
    const lookups = api({
      createLnurlLookup: jest.fn().mockRejectedValueOnce(refusal).mockResolvedValue(invoiceLookup),
    });
    show(lookups);
    await settle();
    expect(screen.getByTestId('passkey-spark-lookup-error')).toHaveTextContent(SPARK_LOOKUP_FAILED);
    expect(screen.getByRole('alert')).toHaveTextContent(refusal.userMessage);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(lookups.createLnurlLookup).toHaveBeenCalledTimes(2);
    expect(onInvoice).toHaveBeenCalledWith(invoiceLookup, undefined);
  });

  it('leaves with Back', async () => {
    show(api({ createLnurlLookup: jest.fn(() => new Promise(() => undefined)) }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('changes nothing when an answer arrives after the view is gone', async () => {
    let answer: (value: WalletLnurlLookup) => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    const created = show(
      api({
        createLnurlLookup: jest.fn(
          () =>
            new Promise<WalletLnurlLookup>((resolve) => {
              answer = resolve;
            }),
        ),
      }),
    );
    created.unmount();
    await act(async () => answer(invoiceLookup));

    const refused = show(
      api({
        createLnurlLookup: jest.fn(
          () =>
            new Promise<WalletLnurlLookup>((_resolve, reject) => {
              fail = reject;
            }),
        ),
      }),
    );
    refused.unmount();
    await act(async () => fail(new Error('late')));

    const read = show(
      api({
        createLnurlLookup: jest.fn().mockResolvedValue(lookup()),
        getLnurlLookup: jest.fn(
          () =>
            new Promise<WalletLnurlLookup>((resolve) => {
              answer = resolve;
            }),
        ),
      }),
    );
    await settle();
    read.unmount();
    await act(async () => answer(invoiceLookup));
    expect(onInvoice).not.toHaveBeenCalled();
  });
});
