let mockLocale = 'en-US';
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: mockLocale,
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../hooks/clipboard.hook', () => ({
  useClipboard: () => ({ copy: jest.fn(), isCopying: false }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  CopyButton: ({ onCopy }: { onCopy: () => void }) => (
    <button type="button" onClick={onCopy}>
      Copy
    </button>
  ),
}));
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => undefined }));
// The recipient check of the Enter address sheet (passkey-send-recipient.ts) runs the SDK's own address check.
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));
jest.mock('react-qr-code', () => ({ __esModule: true, default: () => <svg data-testid="qr" /> }));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FeatureFlags } from '../config/feature-flags';
import {
  defaultFeeChoice,
  sendableFeeRate,
  HIGH_FEE_CONFIRM,
  HIGH_FEE_RATE_TEXT,
  HIGH_FEE_SHARE_TEXT,
  HIGH_FEE_TITLE,
  highFeeReasons,
  isCustomFeeRate,
  isUltraFeeRate,
  PasskeySendPanel,
  sameFeeRate,
  ultraFeeRate,
  type SendFees,
  type SendInput,
  type SendPayment,
  type SendProgress,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';

// A valid regtest address (the one of passkey-custom-fee.test.tsx): the Enter address sheet checks the address,
// with its checksum, before it closes.
const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
// wallet-api with customFeeRate and nextBlockFee on: the next-block rate and the wide custom bound.
const FEES: SendFees = { rates: { fast: 9, normal: 4, slow: 1 }, custom: { min: 1, max: 1000 }, nextBlock: 12 };
// wallet-api with nextBlockFee off (or before DFXswiss/wallet-api#167): no next-block rate, the narrow bound.
const OLD_FEES: SendFees = { rates: { fast: 9, normal: 4, slow: 1 }, custom: { min: 1, max: 45 } };
const VSIZE = 141;
const AMOUNT = 15000;

// The payment wallet-api prepares at a rate: a fixed size of 141 vB.
function reviewAt(rate: number, amount = AMOUNT): SendReview {
  return { destination: ADDR, amount, fee: VSIZE * rate, feeRate: rate, change: 84859 };
}

function rateOf(input: SendInput): number {
  if (typeof input.feeRate === 'object') return 'custom' in input.feeRate ? input.feeRate.custom : input.feeRate.ultra;
  return FEES.rates[input.feeRate];
}

/** A send that shows the payment prepared at the requested rate and keeps the decisions. */
function reviewingSend() {
  const decisions: boolean[] = [];
  const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (input, confirm) => {
    const accepted = await confirm(reviewAt(rateOf(input), Number(input.amount)));
    decisions.push(accepted);
    if (!accepted) return new Promise(() => undefined);
    return { txid: 'sent-tx' };
  });
  return { send, decisions };
}

async function renderSend(send: SendPayment, fees: SendFees = FEES) {
  const view = render(
    <PasskeySendPanel loadFees={async () => fees} send={send} onDone={jest.fn()} network="regtest" />,
  );
  await act(async () => undefined);
  return view;
}

async function toReview(amount = String(AMOUNT)): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
  const dialog = screen.getByRole('dialog', { name: 'Enter address' });
  fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: ADDR } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
  fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: amount } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('button', { name: 'Confirm and send' });
}

const confirmButton = () => screen.getByRole('button', { name: 'Confirm and send' });
const feeOptions = () => within(screen.getByRole('group', { name: 'Network fee' })).getAllByRole('button');
const optionTexts = () => feeOptions().map((button) => button.textContent);

async function applyCustom(rate: string): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: /^Custom/ }));
  fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: rate } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Custom/ })).toHaveTextContent(`Custom${rate} sat/vB`),
  );
  // The fee choice is disabled until the new payment is prepared (the fees are read again first).
  await waitFor(() => expect(screen.getByRole('group', { name: 'Network fee' })).toBeEnabled());
}

const switches = {
  ultra: FeatureFlags.walletUltraFee,
  custom: FeatureFlags.walletCustomFee,
  btc: FeatureFlags.walletBtcAmount,
};
beforeEach(() => {
  FeatureFlags.walletCustomFee = true;
  // The amount is typed in sats; the BTC unit is covered by passkey-send-amount-unit.test.tsx.
  FeatureFlags.walletBtcAmount = false;
});
afterEach(() => {
  FeatureFlags.walletUltraFee = switches.ultra;
  FeatureFlags.walletCustomFee = switches.custom;
  FeatureFlags.walletBtcAmount = switches.btc;
});

describe('the fee helpers of the switch walletUltraFee', () => {
  it('preselects Fast with the switch and Normal without it', () => {
    expect(defaultFeeChoice(true)).toBe('fast');
    expect(defaultFeeChoice(false)).toBe('normal');
  });

  it("takes wallet-api's next-block rate only when it is a rate the wallet package takes", () => {
    expect(ultraFeeRate(FEES)).toBe(12);
    // A multiple of 0.1 sat/vB passes as it is (DFXswiss/app#2015); a finer rate is rounded up to the next 0.1, never
    // down below the next-block target.
    expect(ultraFeeRate({ ...FEES, nextBlock: 3.2 })).toBe(3.2);
    expect(ultraFeeRate({ ...FEES, nextBlock: 0.3 })).toBe(0.3);
    expect(ultraFeeRate({ ...FEES, nextBlock: 999.95 })).toBe(1000);
    expect(ultraFeeRate({ ...FEES, nextBlock: 1000 })).toBe(1000);
    expect(ultraFeeRate({ ...FEES, nextBlock: 0.1 })).toBe(0.1);
    // Below the relay minimum of 0.1 sat/vB there is no rate to send.
    for (const nextBlock of [
      undefined,
      0,
      0.05,
      -1,
      1000.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '12' as unknown as number,
    ]) {
      expect(ultraFeeRate({ ...FEES, nextBlock })).toBeUndefined();
    }
    expect(ultraFeeRate(OLD_FEES)).toBeUndefined();
    expect(ultraFeeRate(undefined)).toBeUndefined();
  });

  it('keeps a rate the fee path takes and rounds any other up to the next 0.1 sat/vB', () => {
    expect(sendableFeeRate(4)).toBe(4);
    expect(sendableFeeRate(3.2)).toBe(3.2);
    expect(sendableFeeRate(0.1)).toBe(0.1);
    expect(sendableFeeRate(3.25)).toBe(3.3);
    expect(sendableFeeRate(3.2001)).toBe(3.3);
    expect(sendableFeeRate(0.05)).toBe(0.1);
    // Never below the relay minimum.
    expect(sendableFeeRate(0)).toBe(0.1);
  });

  it('writes the Ultra rate with the decimal separator of the app language', async () => {
    FeatureFlags.walletUltraFee = true;
    mockLocale = 'de-DE';
    try {
      const { send } = reviewingSend();
      await renderSend(send, { ...FEES, nextBlock: 3.2 });
      await toReview();
      expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveTextContent('Ultra3,2 sat/vB');
    } finally {
      mockLocale = 'en-US';
    }
  });

  it('prepares and shows a fractional next-block rate as it is', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    await renderSend(send, { ...FEES, nextBlock: 3.2 });
    await toReview();
    expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveTextContent('Ultra3.2 sat/vB');
    fireEvent.click(screen.getByRole('button', { name: /^Ultra/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: { ultra: 3.2 } },
      expect.any(Function),
    );
  });

  it('prepares and shows a rate finer than 0.1 sat/vB rounded up, so it is never below the target', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    await renderSend(send, { ...FEES, nextBlock: 3.25 });
    await toReview();
    expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveTextContent('Ultra3.3 sat/vB');
    fireEvent.click(screen.getByRole('button', { name: /^Ultra/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: { ultra: 3.3 } },
      expect.any(Function),
    );
  });

  it('tells the Ultra rate from a choice and a custom rate', () => {
    expect(isUltraFeeRate({ ultra: 12 })).toBe(true);
    expect(isUltraFeeRate({ custom: 12 })).toBe(false);
    expect(isUltraFeeRate('fast')).toBe(false);
    expect(isCustomFeeRate({ ultra: 12 })).toBe(false);
    expect(sameFeeRate({ ultra: 12 }, { ultra: 12 })).toBe(true);
    expect(sameFeeRate({ ultra: 12 }, { ultra: 13 })).toBe(false);
    expect(sameFeeRate({ ultra: 12 }, { custom: 12 })).toBe(false);
    expect(sameFeeRate({ custom: 12 }, { ultra: 12 })).toBe(false);
    expect(sameFeeRate({ ultra: 12 }, 'fast')).toBe(false);
    expect(sameFeeRate('fast', { ultra: 12 })).toBe(false);
  });

  // [fee, amount, rate, fees, reasons]
  const CASES: [number | string, number | string, number, SendFees | undefined, string[]][] = [
    // At most a tenth of the amount and at most twice Ultra: no warning.
    [1500, 15000, 24, FEES, []],
    // More than a tenth of the amount.
    [1501, 15000, 10, FEES, ['share']],
    ['1501', '15000', 10, FEES, ['share']],
    // More than twice Ultra (12): 24 is the limit.
    [100, 15000, 24.1, FEES, ['rate']],
    [3384, 15000, 24.1, FEES, ['share', 'rate']],
    // Without Ultra, twice Fast (9) is the limit.
    [100, 15000, 18, OLD_FEES, []],
    [100, 15000, 18.1, OLD_FEES, ['rate']],
    // A quiet network: up to 10 sat/vB never warns by its rate.
    [100, 15000, 10, { rates: { fast: 1, normal: 1, slow: 1 }, nextBlock: 2 }, []],
    [100, 15000, 10.1, { rates: { fast: 1, normal: 1, slow: 1 }, nextBlock: 2 }, ['rate']],
    // Fractional rates (DFXswiss/app#2015) compare as they are.
    [100, 15000, 10.1, { rates: { fast: 0.5, normal: 0.2, slow: 0.1 } }, ['rate']],
    // Without fees no rate to compare with: only the share counts.
    [100, 15000, 999, undefined, []],
    [2000, 15000, 999, undefined, ['share']],
    // An amount or fee that is no number never warns.
    ['x', 15000, 5, FEES, []],
    [100, 'max', 5, FEES, []],
  ];

  it.each(CASES)('a fee of %p for %p at %p sat/vB warns for %j', (fee, amount, rate, fees, reasons) => {
    expect(highFeeReasons({ fee, amount }, rate, fees)).toEqual(reasons);
  });
});

describe('the fee choice on "Check the payment"', () => {
  it('offers Ultra, Fast, Normal and Custom with the switch on, preselects Fast and has no Slow', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send, decisions } = reviewingSend();
    await renderSend(send);
    await toReview();
    expect(optionTexts()).toEqual(['Ultra12 sat/vB', 'Fast9 sat/vB', 'Normal4 sat/vB', 'Custom']);
    expect(feeOptions()[0].parentElement).toHaveClass('grid-cols-4');
    expect(screen.queryByRole('button', { name: /Slow/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Fast/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveAttribute('aria-pressed', 'false');
    expect(send).toHaveBeenCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: 'fast' },
      expect.any(Function),
    );
    expect(screen.getByText(`${VSIZE * 9} sats`)).toBeInTheDocument();

    // Ultra prepares again at wallet-api's next-block rate, as an explicit rate; the fee follows it.
    fireEvent.click(screen.getByRole('button', { name: /^Ultra/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: { ultra: 12 } },
      expect.any(Function),
    );
    await waitFor(() => expect(screen.getByText(`${VSIZE * 12} sats`)).toBeInTheDocument());
    expect(decisions[0]).toBe(false);
    expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^Fast/ })).toHaveAttribute('aria-pressed', 'false');
    // Ultra again prepares nothing; a preset replaces it.
    fireEvent.click(screen.getByRole('button', { name: /^Ultra/ }));
    expect(send).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: /^Normal/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: 'normal' },
      expect.any(Function),
    );
  });

  it('closes Custom when Ultra is chosen', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    await renderSend(send);
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Ultra/ }));
    expect(screen.queryByLabelText('Fee rate (sat/vB)')).not.toBeInTheDocument();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(confirmButton()).toBeEnabled());
  });

  it('hides Ultra while wallet-api sends no next-block rate, and Fast stays preselected', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    await renderSend(send, OLD_FEES);
    await toReview();
    expect(optionTexts()).toEqual(['Fast9 sat/vB', 'Normal4 sat/vB', 'Custom']);
    expect(feeOptions()[0].parentElement).toHaveClass('grid-cols-3');
    expect(screen.getByRole('button', { name: /^Fast/ })).toHaveAttribute('aria-pressed', 'true');
    expect(send).toHaveBeenCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: 'fast' },
      expect.any(Function),
    );
  });

  it('hides Ultra while the fees cannot be loaded', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    render(
      <PasskeySendPanel
        loadFees={() => Promise.reject(new Error('down'))}
        send={send}
        onDone={jest.fn()}
        network="regtest"
      />,
    );
    await act(async () => undefined);
    await toReview();
    expect(optionTexts()).toEqual(['Fast', 'Normal', 'Custom']);
    expect(screen.getByText('Fee estimates are not available.')).toBeInTheDocument();
  });

  it('has two columns without Ultra and without Custom', async () => {
    FeatureFlags.walletUltraFee = true;
    FeatureFlags.walletCustomFee = false;
    const { send } = reviewingSend();
    await renderSend(send, OLD_FEES);
    await toReview();
    expect(optionTexts()).toEqual(['Fast9 sat/vB', 'Normal4 sat/vB']);
    expect(feeOptions()[0].parentElement).toHaveClass('grid-cols-2');
  });

  it('keeps Fast, Normal and Slow with Normal preselected with the switch off, also with a next-block rate', async () => {
    FeatureFlags.walletUltraFee = false;
    const { send } = reviewingSend();
    await renderSend(send);
    await toReview();
    expect(optionTexts()).toEqual(['Fast9 sat/vB', 'Normal4 sat/vB', 'Slow1 sat/vB', 'Custom']);
    expect(feeOptions()[0].parentElement).toHaveClass('grid-cols-4');
    expect(screen.queryByRole('button', { name: /Ultra/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Normal/ })).toHaveAttribute('aria-pressed', 'true');
    expect(send).toHaveBeenCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: 'normal' },
      expect.any(Function),
    );
  });

  it('restores a payment sent at the Ultra rate with Ultra chosen and the rate it was sent at', async () => {
    FeatureFlags.walletUltraFee = true;
    const input: SendInput = { destination: ADDR, amount: String(AMOUNT), feeRate: { ultra: 15 } };
    render(
      <PasskeySendPanel
        loadFees={async () => OLD_FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'submitting', input, review: reviewAt(15) }}
      />,
    );
    await act(async () => undefined);
    expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveTextContent('Ultra15 sat/vB');
    expect(screen.queryByLabelText('Fee rate (sat/vB)')).not.toBeInTheDocument();
  });

  it('keeps Ultra fixed after a confirmed payment at it failed', async () => {
    FeatureFlags.walletUltraFee = true;
    const input: SendInput = { destination: ADDR, amount: String(AMOUNT), feeRate: 'fast' };
    const send = jest.fn();
    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={send}
        onDone={jest.fn()}
        progress={{ status: 'failed', input, review: reviewAt(9), error: 'The payment was refused.' }}
      />,
    );
    await act(async () => undefined);
    const ultra = screen.getByRole('button', { name: /^Ultra/ });
    expect(ultra).toHaveAttribute('aria-disabled', 'true');
    expect(ultra).toHaveAttribute('tabindex', '-1');
    expect(ultra).toHaveClass('pointer-events-none');
    fireEvent.click(ultra);
    expect(ultra).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /^Fast/ })).toHaveAttribute('aria-pressed', 'true');
    expect(send).not.toHaveBeenCalled();
  });

  it("shows wallet-api's wide custom bound and applies a rate up to 1000 sat/vB", async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    await renderSend(send);
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveAccessibleDescription('1 to 1000 sat/vB');
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: { custom: 1000 } },
      expect.any(Function),
    );
  });
});

describe('fresh fees before every prepare (switch walletUltraFee)', () => {
  // wallet-api's fees, one answer per call; the last one repeats.
  function feesInTurn(...answers: (SendFees | Error)[]) {
    return jest.fn(async () => {
      const next = answers.length > 1 ? (answers.shift() as SendFees | Error) : answers[0];
      if (next instanceof Error) throw next;
      return next;
    });
  }

  async function renderWith(send: SendPayment, loadFees: () => Promise<SendFees>) {
    render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
    await act(async () => undefined);
  }

  it('prepares Ultra at the next-block rate of now, not the one of the moment the panel opened', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    const loadFees = feesInTurn(FEES, FEES, { ...FEES, nextBlock: 20 });
    await renderWith(send, loadFees);
    await toReview();
    // Opening the review read the fees again (the panel once, Continue once).
    expect(loadFees).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveTextContent('Ultra12 sat/vB');
    fireEvent.click(screen.getByRole('button', { name: /^Ultra/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: { ultra: 20 } },
      expect.any(Function),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveTextContent('Ultra20 sat/vB'));
    expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(`${VSIZE * 20} sats`)).toBeInTheDocument();
  });

  it('reads the rate again when the review of an Ultra payment opens after Back', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    const loadFees = feesInTurn(FEES, FEES, FEES, { ...FEES, nextBlock: 16 });
    await renderWith(send, loadFees);
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: /^Ultra/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: { ultra: 16 } },
      expect.any(Function),
    );
  });

  it('prepares at Fast when wallet-api no longer sends a next-block rate, and hides Ultra', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    await renderWith(send, feesInTurn(FEES, FEES, OLD_FEES));
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: /^Ultra/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: 'fast' },
      expect.any(Function),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Ultra/ })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /^Fast/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the shown rate when the fees cannot be read again, and shows the fees after a failed first load', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    await renderWith(send, feesInTurn(new Error('down'), FEES, new Error('down')));
    await toReview();
    // The first load failed; the one before the prepare brought the fees and the options with their rates.
    expect(screen.queryByText('Fee estimates are not available.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveTextContent('Ultra12 sat/vB');
    fireEvent.click(screen.getByRole('button', { name: /^Ultra/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: String(AMOUNT), feeRate: { ultra: 12 } },
      expect.any(Function),
    );
  });

  it('judges a custom fee against the fresh rates', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    // When the review opened Ultra was 12 (limit 24); at the prepare of 30 sat/vB it is 20 (limit 40).
    await renderWith(send, feesInTurn(FEES, FEES, { ...FEES, nextBlock: 20 }));
    await toReview('1000000');
    await applyCustom('30');
    expect(screen.queryByTestId('passkey-send-high-fee')).not.toBeInTheDocument();
    expect(confirmButton()).toBeEnabled();
  });

  it('reads no fees again with the switch off', async () => {
    FeatureFlags.walletUltraFee = false;
    const { send } = reviewingSend();
    const loadFees = feesInTurn(FEES);
    await renderWith(send, loadFees);
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: /^Fast/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(loadFees).toHaveBeenCalledTimes(1);
  });

  // The read before the prepare (A) and the one of a live update that starts after it (B) can answer in either order: the
  // payment takes the newest rate that is in when A ends.
  describe('beside a live update', () => {
    const at = (nextBlock: number): SendFees => ({ ...FEES, nextBlock });
    type Read = { resolve: (fees: SendFees) => void; reject: (error: Error) => void };

    async function chooseUltra(send: SendPayment): Promise<Read[]> {
      FeatureFlags.walletUltraFee = true;
      const reads: Read[] = [];
      const loadFees = jest
        .fn<Promise<SendFees>, []>(() => new Promise((resolve, reject) => reads.push({ resolve, reject })))
        .mockResolvedValueOnce(FEES)
        .mockResolvedValueOnce(FEES);
      const tree = (live: number) => (
        <PasskeySendPanel
          live={live}
          estimatesInReview
          loadFees={loadFees}
          send={send}
          onDone={jest.fn()}
          network="regtest"
        />
      );
      const { rerender } = render(tree(0));
      await act(async () => undefined);
      await toReview();
      await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Ultra/ })));
      await act(async () => rerender(tree(1)));
      expect(reads).toHaveLength(2);
      expect(send).toHaveBeenCalledTimes(1);
      return reads;
    }

    it.each<[string, (read: Read) => void]>([
      ['answers', (read) => read.resolve(at(20))],
      ['fails', (read) => read.reject(new Error('down'))],
    ])('prepares at the rate of the later read when the own one %s after it', async (_name, end) => {
      const { send } = reviewingSend();
      const [own, live] = await chooseUltra(send);
      await act(async () => live.resolve(at(30)));
      await act(async () => end(own));
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ feeRate: { ultra: 30 } }), expect.any(Function));
      expect(screen.getByRole('button', { name: /^Ultra/ })).toHaveTextContent('Ultra30 sat/vB');
      expect(screen.queryByTestId('passkey-send-fee-changed')).not.toBeInTheDocument();
    });

    it('prepares at its own rate when the later read answers after it, and says the later one', async () => {
      const { send } = reviewingSend();
      const [own, live] = await chooseUltra(send);
      await act(async () => own.resolve(at(20)));
      expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ feeRate: { ultra: 20 } }), expect.any(Function));
      await act(async () => live.resolve(at(30)));
      const ultra = screen.getByRole('button', { name: /^Ultra/ });
      expect(ultra).toHaveTextContent('Ultra20 sat/vB');
      expect(screen.getByTestId('passkey-send-fee-changed')).toHaveTextContent(
        'The estimate for Ultra is now 30 sat/vB. Choose Ultra again to use it.',
      );
      expect(send).toHaveBeenCalledTimes(2);
    });

    it('keeps an Ultra payment and prepares nothing when wallet-api sends no next-block rate any more', async () => {
      FeatureFlags.walletUltraFee = true;
      const { send } = reviewingSend();
      let fees = FEES;
      const tree = (live: number) => (
        <PasskeySendPanel
          live={live}
          estimatesInReview
          loadFees={async () => fees}
          send={send}
          onDone={jest.fn()}
          network="regtest"
        />
      );
      const { rerender } = render(tree(0));
      await act(async () => undefined);
      await toReview();
      const ultra = () => screen.getByRole('button', { name: /^Ultra/ });
      await act(async () => fireEvent.click(ultra()));
      fees = OLD_FEES;
      await act(async () => rerender(tree(1)));
      await act(async () => fireEvent.click(ultra()));
      expect(ultra()).toHaveTextContent('Ultra12 sat/vB');
      expect(ultra()).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByTestId('passkey-send-fee-changed')).not.toBeInTheDocument();
      expect(send).toHaveBeenCalledTimes(2);
      expect(confirmButton()).toBeEnabled();
    });
  });

  // The desk reports the outcome of a payment to the panel, also when the visitor went back and prepared another one at
  // the same option meanwhile. The option then shows the rate of the payment that ended.
  it.each([
    ['keeps the rate the payment pays when it fails', true, 'Fast9 sat/vB'],
    ['shows the rate an earlier payment pays when it fails after another one was prepared', false, 'Fast7.5 sat/vB'],
  ])('%s', async (_name, own, shown) => {
    FeatureFlags.walletUltraFee = true;
    const prepared = reviewAt(9);
    const send: SendPayment = async (_input, confirm) => {
      await confirm(prepared);
      return new Promise(() => undefined);
    };
    let fees = FEES;
    const payment = {
      input: { destination: ADDR, amount: String(AMOUNT), feeRate: 'fast' } as SendInput,
      review: own ? prepared : { ...reviewAt(7), feeRate: 7.5 },
    };
    const tree = (live: number, progress?: SendProgress) => (
      <PasskeySendPanel
        live={live}
        estimatesInReview
        loadFees={async () => fees}
        send={send}
        onDone={jest.fn()}
        network="regtest"
        progress={progress}
      />
    );
    const { rerender } = render(tree(0));
    await act(async () => undefined);
    await toReview();
    if (own) await act(async () => fireEvent.click(confirmButton()));
    await act(async () => rerender(tree(0, { status: 'submitting', ...payment })));
    fees = { ...FEES, rates: { ...FEES.rates, fast: 11 } };
    await act(async () => rerender(tree(1, { status: 'failed', ...payment, error: 'The payment was refused.' })));
    expect(screen.getByText('The payment was refused.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Fast/ })).toHaveTextContent(shown);
  });

  it('keeps the rate of the payment in the review when a changed custom rate is refused', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    const loadFees = feesInTurn(FEES, FEES, { ...FEES, rates: { ...FEES.rates, fast: 11 } });
    await renderWith(send, loadFees);
    await toReview();
    send.mockRejectedValueOnce(Object.assign(new Error('FeeRateOutOfRange'), { code: 'FeeRateOutOfRange' }));
    fireEvent.click(screen.getByRole('button', { name: /^Custom/ }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '5' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Apply' })));
    expect(screen.getByTestId('passkey-custom-fee-error')).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Fast/ })).toHaveTextContent('Fast9 sat/vB');
  });

  it('drops a prepare whose fees arrive after the panel closed', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    let release: (fees: SendFees) => void = () => undefined;
    const loadFees = jest
      .fn<Promise<SendFees>, []>()
      .mockResolvedValueOnce(FEES)
      .mockResolvedValueOnce(FEES)
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const view = render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
    await act(async () => undefined);
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: /^Normal/ }));
    view.unmount();
    await act(async () => release(FEES));
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('the warning for a high custom fee', () => {
  it('asks for an explicit confirmation of a rate far above Ultra before the payment can be sent', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send, decisions } = reviewingSend();
    // 1 000 000 sats: only the rate is high, not the share of the amount.
    await renderSend(send);
    await toReview('1000000');
    expect(screen.queryByTestId('passkey-send-high-fee')).not.toBeInTheDocument();
    await applyCustom('25');

    const warning = screen.getByTestId('passkey-send-high-fee');
    expect(warning).toHaveAttribute('role', 'alert');
    expect(warning).toHaveTextContent(HIGH_FEE_TITLE);
    expect(warning).toHaveTextContent(HIGH_FEE_RATE_TEXT);
    expect(warning).not.toHaveTextContent(HIGH_FEE_SHARE_TEXT);
    expect(confirmButton()).toBeDisabled();
    expect(confirmButton()).toHaveAccessibleDescription(HIGH_FEE_RATE_TEXT);
    fireEvent.click(confirmButton());
    expect(decisions).toEqual([false]);

    const confirmFee = screen.getByRole('checkbox', { name: HIGH_FEE_CONFIRM });
    expect(confirmFee).not.toBeChecked();
    fireEvent.click(confirmFee);
    expect(confirmFee).toBeChecked();
    expect(confirmButton()).toBeEnabled();
    expect(confirmButton()).not.toHaveAttribute('aria-describedby');
    // Taking the confirmation back blocks the payment again.
    fireEvent.click(confirmFee);
    expect(confirmButton()).toBeDisabled();
    fireEvent.click(confirmFee);

    // Another rate is another payment: its confirmation starts again.
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Custom/ })).toHaveTextContent('Custom30 sat/vB'));
    await waitFor(() => expect(screen.getByRole('group', { name: 'Network fee' })).toBeEnabled());
    expect(screen.getByRole('checkbox', { name: HIGH_FEE_CONFIRM })).not.toBeChecked();
    expect(confirmButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: HIGH_FEE_CONFIRM }));
    fireEvent.click(confirmButton());
    expect(await screen.findByTestId('passkey-send-done')).toBeInTheDocument();
    expect(decisions.at(-1)).toBe(true);
  });

  it('warns when the fee is more than a tenth of the amount, also at a moderate rate', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    await renderSend(send);
    // 15 000 sats at 12 sat/vB: 1692 sats of fee.
    await toReview();
    await applyCustom('12');
    const warning = screen.getByTestId('passkey-send-high-fee');
    expect(warning).toHaveTextContent(HIGH_FEE_SHARE_TEXT);
    expect(warning).not.toHaveTextContent(HIGH_FEE_RATE_TEXT);
    expect(confirmButton()).toBeDisabled();
    // A preset is wallet-api's own rate: no warning, whatever its share.
    fireEvent.click(screen.getByRole('button', { name: /^Ultra/ }));
    await waitFor(() => expect(screen.queryByTestId('passkey-send-high-fee')).not.toBeInTheDocument());
    await waitFor(() => expect(confirmButton()).toBeEnabled());
  });

  it('names both reasons when the rate and the share are high', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    await renderSend(send);
    await toReview();
    await applyCustom('250');
    expect(screen.getByTestId('passkey-send-high-fee')).toHaveTextContent(
      `${HIGH_FEE_TITLE}${HIGH_FEE_SHARE_TEXT} ${HIGH_FEE_RATE_TEXT}${HIGH_FEE_CONFIRM}`,
    );
  });

  it('does not warn while a typed rate is not applied yet, nor for a rate within the limits', async () => {
    FeatureFlags.walletUltraFee = true;
    const { send } = reviewingSend();
    await renderSend(send);
    await toReview('1000000');
    await applyCustom('20');
    expect(screen.queryByTestId('passkey-send-high-fee')).not.toBeInTheDocument();
    expect(confirmButton()).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '500' } });
    // The review still shows the payment at 20 sat/vB, which Apply has to replace first.
    expect(screen.queryByTestId('passkey-send-high-fee')).not.toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
  });

  it('shows no warning with the switch off, as before', async () => {
    FeatureFlags.walletUltraFee = false;
    const { send } = reviewingSend();
    await renderSend(send);
    await toReview();
    await applyCustom('250');
    expect(screen.queryByTestId('passkey-send-high-fee')).not.toBeInTheDocument();
    expect(confirmButton()).toBeEnabled();
  });
});
