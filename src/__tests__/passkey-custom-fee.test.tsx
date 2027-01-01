// The app language; undefined is the default of the platform (English in jsdom).
let mockLocale: string | undefined;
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
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));
jest.mock('react-qr-code', () => ({ __esModule: true, default: () => <svg data-testid="qr" /> }));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FeatureFlags } from '../config/feature-flags';
import {
  applicableCustomFeeRate,
  CUSTOM_APPLY_HINT,
  customFeeEntry,
  customFeeRate,
  feeRateText,
  hasCustomFeeEntry,
  isAllowedCustomFeeRate,
  PasskeySendPanel,
  isCustomFeeRate,
  sameFeeRate,
  type SendFees,
  type SendInput,
  type SendPayment,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';
import {
  isFeeRateRefusal,
  PASSKEY_ERROR_FEE_RATE,
  WALLET_PACKAGE_ERROR_TEXTS,
} from '../components/home/wallet/passkey-error-text';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';

// A valid regtest address: the panel checks the recipient against the wallet's network as it is entered.
const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const FEES: SendFees = { rates: { fast: 9, normal: 4, slow: 1 }, custom: { min: 0.1, max: 45 } };
// mempool.space /api/v1/fees/precise of 2026-12-15 (fastest 2.484, hour 0.621, economy 0.2) as wallet-api rounds them.
const QUIET_FEES: SendFees = { rates: { fast: 2.5, normal: 0.7, slow: 0.2 }, custom: { min: 0.1, max: 12.5 } };
const REVIEW: SendReview = { destination: ADDR, amount: 15000, fee: 141, feeRate: 4, change: 84859 };
const CUSTOM_REVIEW: SendReview = { ...REVIEW, fee: 1692, feeRate: 12 };
const SENTENCE = 'This fee rate is not possible right now. Please enter a fee rate within the limits shown.';
// The line under the Custom field for a text refused on the device, with bounds as wide as the package's.
const RANGE_1000 = 'Enter a fee rate from 0.1 to 1000 sat/vB.';

// wallet-api's refusal of a rate outside its bounds, in the shape of @dfx.swiss/core's ApiException.
function outOfRange(): Error {
  return Object.assign(new Error('FeeRateOutOfRange'), {
    statusCode: 422,
    code: 'FeeRateOutOfRange',
    userMessage: SENTENCE,
    retryable: false,
    min: 0.1,
    max: 45,
  });
}

/** A send that shows each prepared payment for review and keeps the decisions; `reviews` answer the calls in order. */
function reviewingSend(reviews: (SendReview | Error)[]) {
  const decisions: boolean[] = [];
  const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (_input, confirm) => {
    const next = reviews.shift() as SendReview | Error;
    if (next instanceof Error) throw next;
    const accepted = await confirm(next);
    decisions.push(accepted);
    if (!accepted) return new Promise(() => undefined);
    return { txid: 'sent-tx' };
  });
  return { send, decisions };
}

async function renderSend(send: SendPayment, loadFees: () => Promise<SendFees> = async () => FEES) {
  const view = render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
  await act(async () => undefined);
  return view;
}

async function toReview(amount = '15000'): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
  const dialog = screen.getByRole('dialog', { name: 'Enter address' });
  fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: ADDR } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
  fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: amount } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('button', { name: 'Confirm and send' });
}

const confirmButton = () => screen.getByRole('button', { name: 'Confirm and send' });

function feeOptions(): HTMLElement[] {
  return within(screen.getByRole('group', { name: 'Network fee' })).getAllByRole('button');
}

const original = FeatureFlags.walletCustomFee;
afterEach(() => {
  FeatureFlags.walletCustomFee = original;
  mockLocale = undefined;
});

// These cases type the amount in sats, the position of the switch walletBtcAmount off; the review of an amount in BTC
// is covered by passkey-send-amount-unit.test.tsx and the visual spec.
const btcAmountDefault = FeatureFlags.walletBtcAmount;
// They also cover the fee choice with the switch walletUltraFee off (Fast, Normal, Slow, Normal preselected); its on
// position is covered by passkey-ultra-fee.test.tsx.
const ultraFeeDefault = FeatureFlags.walletUltraFee;
beforeAll(() => {
  FeatureFlags.walletBtcAmount = false;
  FeatureFlags.walletUltraFee = false;
});
afterAll(() => {
  FeatureFlags.walletBtcAmount = btcAmountDefault;
  FeatureFlags.walletUltraFee = ultraFeeDefault;
});

describe('the custom fee rate on "Check the payment"', () => {
  it('compares fee rates and tells a custom rate from a choice', () => {
    expect(isCustomFeeRate({ custom: 3 })).toBe(true);
    expect(isCustomFeeRate('fast')).toBe(false);
    expect(sameFeeRate('fast', 'fast')).toBe(true);
    expect(sameFeeRate('fast', 'slow')).toBe(false);
    expect(sameFeeRate({ custom: 3 }, { custom: 3 })).toBe(true);
    expect(sameFeeRate({ custom: 3 }, { custom: 4 })).toBe(false);
    expect(sameFeeRate({ custom: 3 }, 'fast')).toBe(false);
    expect(sameFeeRate('fast', { custom: 3 })).toBe(false);
  });

  // Every form a visitor can type or paste into the Custom field: the text the field keeps, and the rate Apply sends
  // (a number: that rate; 'refused': no rate, refused on the device without a prepare request; 'empty': Apply is
  // disabled). No text turns into another number.
  const ENTRY_FORMS: { typed: string; shown: string; rate: number | 'refused' | 'empty' }[] = [
    { typed: '7', shown: '7', rate: 7 },
    { typed: '012', shown: '12', rate: 12 },
    { typed: '1', shown: '1', rate: 1 },
    { typed: '1000', shown: '1000', rate: 1000 },
    { typed: '000', shown: '0', rate: 'refused' },
    { typed: '0', shown: '0', rate: 'refused' },
    { typed: '1001', shown: '1001', rate: 'refused' },
    { typed: '1.5', shown: '1.5', rate: 1.5 },
    { typed: '2.5', shown: '2.5', rate: 2.5 },
    // English writes no decimal comma (the app language and the browser's): "2,5" names no rate there.
    { typed: '2,5', shown: '2,5', rate: 'refused' },
    { typed: '1.0', shown: '1.0', rate: 1 },
    { typed: '12.', shown: '12.', rate: 'refused' },
    { typed: '.', shown: '.', rate: 'refused' },
    { typed: ',', shown: ',', rate: 'refused' },
    { typed: '1e2', shown: '1e2', rate: 'refused' },
    { typed: ' 7', shown: ' 7', rate: 7 },
    { typed: '7 ', shown: '7 ', rate: 7 },
    { typed: ' 7 ', shown: ' 7 ', rate: 7 },
    { typed: '', shown: '', rate: 'empty' },
    { typed: '   ', shown: '   ', rate: 'empty' },
    { typed: '-5', shown: '-5', rate: 'refused' },
    { typed: '+5', shown: '+5', rate: 'refused' },
    { typed: '12345678901234567890', shown: '12345678901234567890', rate: 'refused' },
    { typed: '9'.repeat(400), shown: '9'.repeat(400), rate: 'refused' },
    { typed: 'rate 12 sat/vB', shown: 'rate 12 sat/vB', rate: 'refused' },
    { typed: '1a2', shown: '1a2', rate: 'refused' },
    { typed: 'abc', shown: 'abc', rate: 'refused' },
    { typed: '１５', shown: '１５', rate: 'refused' },
    { typed: '١٥', shown: '١٥', rate: 'refused' },
    { typed: '1 5', shown: '1 5', rate: 'refused' },
    { typed: '0x10', shown: '0x10', rate: 'refused' },
    { typed: 'Infinity', shown: 'Infinity', rate: 'refused' },
    // Rates below 1 sat/vB in steps of 0.1, down to the relay minimum of 0.1 sat/vB.
    { typed: '0.1', shown: '0.1', rate: 0.1 },
    { typed: '00.2', shown: '0.2', rate: 0.2 },
    { typed: '0.05', shown: '0.05', rate: 'refused' },
    { typed: '0.15', shown: '0.15', rate: 'refused' },
    { typed: '0.10', shown: '0.10', rate: 0.1 },
    { typed: '0.0', shown: '0.0', rate: 'refused' },
    { typed: '.5', shown: '.5', rate: 'refused' },
    { typed: '1000.0', shown: '1000.0', rate: 1000 },
    { typed: '1000.1', shown: '1000.1', rate: 'refused' },
  ];

  it.each(ENTRY_FORMS)('keeps $typed as $shown and names the rate $rate', ({ typed, shown, rate }) => {
    expect(customFeeEntry(typed)).toBe(shown);
    expect(hasCustomFeeEntry(shown)).toBe(rate !== 'empty');
    expect(customFeeRate(shown)).toBe(typeof rate === 'number' ? rate : undefined);
  });

  it('takes a decimal comma where the language writes one, and tells the allowed rates', () => {
    expect(customFeeRate('0,2', ',')).toBe(0.2);
    expect(customFeeRate('2,5', ',')).toBe(2.5);
    expect(customFeeRate('0.2', ',')).toBe(0.2);
    expect(customFeeRate('0,15', ',')).toBeUndefined();
    expect(customFeeRate('1,000', ',')).toBe(1);
    expect(customFeeEntry('00,2')).toBe('0,2');
    for (const rate of [0.1, 0.2, 0.3, 0.7, 1, 1.5, 999.9, 1000]) expect(isAllowedCustomFeeRate(rate)).toBe(true);
    for (const rate of [0, 0.05, 0.15, 1000.1, Number.NaN, Infinity]) expect(isAllowedCustomFeeRate(rate)).toBe(false);
  });

  it('writes a rate with the decimal separator of the app language', () => {
    expect(feeRateText(0.2)).toBe('0.2');
    expect(feeRateText(0.2, ',')).toBe('0,2');
    expect(feeRateText(0.1 + 0.2)).toBe('0.3');
    expect(feeRateText(2.5, ',')).toBe('2,5');
    expect(feeRateText(12)).toBe('12');
    expect(feeRateText(1000, ',')).toBe('1000');
    expect(feeRateText(0.167, ',')).toBe('0,167');
  });

  it('applies only a rate in 0.1 sat/vB steps from 0.1 to 1000 and refuses every other form on the device, without a prepare', async () => {
    FeatureFlags.walletCustomFee = true;
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (input, confirm) => {
      const rate = typeof input.feeRate === 'object' ? input.feeRate.custom : undefined;
      await confirm({ ...REVIEW, feeRate: rate ?? REVIEW.feeRate });
      return new Promise(() => undefined);
    });
    // Bounds as wide as the package's, so only the form of the text decides here.
    await renderSend(send, async () => ({ ...FEES, custom: { min: 0.1, max: 1000 } }));
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    const field = screen.getByLabelText('Fee rate (sat/vB)');
    const apply = () => screen.getByRole('button', { name: 'Apply' });

    for (const { typed, shown } of ENTRY_FORMS.filter((form) => form.rate === 'empty')) {
      fireEvent.change(field, { target: { value: typed } });
      expect(field).toHaveValue(shown);
      expect(apply()).toBeDisabled();
      fireEvent.keyDown(field, { key: 'Enter' });
    }
    expect(send).toHaveBeenCalledTimes(1);

    let calls = 1;
    let last: number | undefined;
    for (const { typed, shown, rate } of ENTRY_FORMS.filter((form) => form.rate !== 'empty')) {
      fireEvent.change(field, { target: { value: typed } });
      expect(field).toHaveValue(shown);
      // While the field holds anything but the applied rate, the payment on the review cannot be confirmed.
      const confirmShown = screen.queryByRole('button', { name: 'Confirm and send' });
      if (confirmShown && customFeeRate(shown) !== last) expect(confirmShown).toBeDisabled();
      fireEvent.click(apply());
      if (rate === 'refused') {
        // Refused at the field in wallet-api's words: no prepare, the text stays, the payment of the last applied
        // rate stays on the review and cannot be confirmed while the field holds the refused text.
        expect(await screen.findByTestId('passkey-custom-fee-error')).toHaveTextContent(RANGE_1000);
        expect(send).toHaveBeenCalledTimes(calls);
        expect(field).toHaveValue(shown);
        expect(field).toHaveAttribute('aria-invalid', 'true');
        expect(screen.queryByTestId('passkey-send-review-error')).not.toBeInTheDocument();
        expect(screen.getByText('141 sats')).toBeInTheDocument();
        expect(confirmButton()).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
        continue;
      }
      // The same rate twice in a row prepares nothing again.
      if (rate === last) continue;
      calls += 1;
      await waitFor(() => expect(send).toHaveBeenCalledTimes(calls));
      expect(send).toHaveBeenLastCalledWith(
        { destination: ADDR, amount: '15000', feeRate: { custom: rate } },
        expect.any(Function),
      );
      last = rate;
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /Custom/ })).toHaveTextContent(`Custom${rate} sat/vB`),
      );
      expect(screen.queryByTestId('passkey-custom-fee-error')).not.toBeInTheDocument();
      expect(confirmButton()).toBeEnabled();
    }
    // Only rates in 0.1 sat/vB steps from 0.1 to 1000 reached the wallet package: never NaN, 0, a finer fraction or the
    // digits of a refused text run together (2,5 is never 25, 1e2 never 12 or 100, -5 never 5, １５ never 15).
    const sent = send.mock.calls.slice(1).map(([input]) => input.feeRate);
    expect(sent).toEqual([7, 12, 1, 1000, 1.5, 2.5, 1, 7, 0.1, 0.2, 0.1, 1000].map((custom) => ({ custom })));
  });

  it('refuses a rate finer than 0.1 sat/vB applied with Enter without a prepare, and a valid rate after it prepares again', async () => {
    FeatureFlags.walletCustomFee = true;
    const { send } = reviewingSend([REVIEW, CUSTOM_REVIEW]);
    await renderSend(send);
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    const field = screen.getByLabelText('Fee rate (sat/vB)');
    fireEvent.change(field, { target: { value: '0.15' } });
    expect(field).toHaveValue('0.15');
    expect(confirmButton()).toBeDisabled();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(await screen.findByTestId('passkey-custom-fee-error')).toHaveTextContent(
      `Enter a fee rate from ${FEES.custom?.min} to ${FEES.custom?.max} sat/vB.`,
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Custom/ })).toHaveTextContent(/^Custom$/);
    // The payment summary stays.
    expect(screen.getByText('141 sats')).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
    fireEvent.change(field, { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: '15000', feeRate: { custom: 12 } },
      expect.any(Function),
    );
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    expect(screen.queryByTestId('passkey-custom-fee-error')).not.toBeInTheDocument();
  });

  it('shows exactly the three choices of today with the switch off', async () => {
    FeatureFlags.walletCustomFee = false;
    const { send } = reviewingSend([REVIEW]);
    await renderSend(send);
    await toReview();
    expect(feeOptions().map((button) => button.textContent)).toEqual([
      'Fast9 sat/vB',
      'Normal4 sat/vB',
      'Slow1 sat/vB',
    ]);
    expect(feeOptions()[0].parentElement).toHaveClass('grid-cols-3');
    expect(feeOptions()[0].parentElement).not.toHaveClass('grid-cols-4');
    expect(screen.queryByRole('button', { name: /Custom/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Fee rate (sat/vB)')).not.toBeInTheDocument();
    expect(send).toHaveBeenCalledWith({ destination: ADDR, amount: '15000', feeRate: 'normal' }, expect.any(Function));
  });

  it('shows the rates below 1 sat/vB that wallet-api answers on a quiet network', async () => {
    FeatureFlags.walletCustomFee = false;
    const { send } = reviewingSend([{ ...REVIEW, feeRate: 0.7 }]);
    await renderSend(send, async () => QUIET_FEES);
    await toReview();
    expect(feeOptions().map((button) => button.textContent)).toEqual([
      'Fast2.5 sat/vB',
      'Normal0.7 sat/vB',
      'Slow0.2 sat/vB',
    ]);
  });

  it('writes and takes the rates with the decimal comma of German, and applies 0,2 as 0.2 sat/vB', async () => {
    mockLocale = 'de';
    FeatureFlags.walletCustomFee = true;
    const { send } = reviewingSend([
      { ...REVIEW, feeRate: 0.7 },
      { ...REVIEW, fee: 29, feeRate: 0.2 },
    ]);
    await renderSend(send, async () => QUIET_FEES);
    await toReview();
    expect(feeOptions().map((button) => button.textContent)).toEqual([
      'Fast2,5 sat/vB',
      'Normal0,7 sat/vB',
      'Slow0,2 sat/vB',
      'Custom',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    const field = screen.getByLabelText('Fee rate (sat/vB)');
    expect(field).toHaveAccessibleDescription('0,1 to 12,5 sat/vB');
    fireEvent.change(field, { target: { value: '0,2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: '15000', feeRate: { custom: 0.2 } },
      expect.any(Function),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: /Custom/ })).toHaveTextContent('Custom0,2 sat/vB'));
    expect(confirmButton()).toBeEnabled();
  });

  it('restores a custom rate below 1 sat/vB in the field with the separator of the app language', async () => {
    mockLocale = 'de';
    FeatureFlags.walletCustomFee = true;
    const input: SendInput = { destination: ADDR, amount: '15000', feeRate: { custom: 0.2 } };
    render(
      <PasskeySendPanel
        loadFees={async () => QUIET_FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'submitting', input, review: { ...REVIEW, fee: 29, feeRate: 0.2 } }}
      />,
    );
    await act(async () => undefined);
    expect(screen.getByRole('button', { name: /Custom/ })).toHaveTextContent('Custom0,2 sat/vB');
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('0,2');
  });

  it('offers Custom with the switch on, applies the typed rate and keeps it over Back', async () => {
    FeatureFlags.walletCustomFee = true;
    const { send, decisions } = reviewingSend([REVIEW, CUSTOM_REVIEW, CUSTOM_REVIEW]);
    await renderSend(send);
    await toReview();
    expect(feeOptions().map((button) => button.textContent)).toEqual([
      'Fast9 sat/vB',
      'Normal4 sat/vB',
      'Slow1 sat/vB',
      'Custom',
    ]);
    expect(feeOptions()[0].parentElement).toHaveClass('grid-cols-4');
    expect(screen.getByRole('button', { name: /Normal/ })).toHaveAttribute('aria-pressed', 'true');

    expect(confirmButton()).toBeEnabled();
    expect(screen.queryByText(CUSTOM_APPLY_HINT)).not.toBeInTheDocument();

    // Choosing Custom opens the field and prepares nothing yet. The review still shows the payment at Normal, which
    // no option marks any more: it cannot be confirmed until Apply prepares the payment with the rate in the field.
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Normal/ })).toHaveAttribute('aria-pressed', 'false');
    expect(send).toHaveBeenCalledTimes(1);
    expect(confirmButton()).toBeDisabled();
    expect(confirmButton()).toHaveAccessibleDescription(CUSTOM_APPLY_HINT);
    fireEvent.click(confirmButton());
    expect(decisions).toEqual([]);
    const field = screen.getByLabelText('Fee rate (sat/vB)');
    // A decimal keypad: rates below 1 sat/vB need the separator.
    expect(field).toHaveAttribute('inputMode', 'decimal');
    expect(field).toHaveAccessibleDescription('0.1 to 45 sat/vB');
    const apply = screen.getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();
    // Grey while disabled: the wallet shell would paint a blue button in its accent also when it is disabled.
    expect(apply).toHaveClass('bg-dfxGray-400');
    expect(apply).not.toHaveClass('bg-dfxBlue-800');
    // Enter in the empty field prepares nothing either.
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(send).toHaveBeenCalledTimes(1);
    // The bounds are wallet-api's, so a number above them is kept as typed.
    fireEvent.change(field, { target: { value: '12' } });
    expect(field).toHaveValue('12');
    expect(apply).toHaveClass('bg-dfxBlue-800', 'text-white');
    // Only Enter applies from the field; another key prepares nothing.
    fireEvent.keyDown(field, { key: 'Tab' });
    expect(send).toHaveBeenCalledTimes(1);
    // A typed rate that is not applied yet does not make the old payment confirmable.
    expect(confirmButton()).toBeDisabled();
    fireEvent.click(apply);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenNthCalledWith(
      2,
      { destination: ADDR, amount: '15000', feeRate: { custom: 12 } },
      expect.any(Function),
    );
    // The review of the first prepare was declined, as a change of the fee does it.
    await waitFor(() => expect(decisions[0]).toBe(false));
    expect(screen.getByRole('button', { name: /Custom/ })).toHaveTextContent('Custom12 sat/vB');
    expect(screen.getByText('1692 sats')).toBeInTheDocument();
    // The payment has the rate in the field now: it can be confirmed.
    expect(confirmButton()).toBeEnabled();
    expect(confirmButton()).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText(CUSTOM_APPLY_HINT)).not.toBeInTheDocument();
    // Another number in the field is not the rate of the payment until it is applied; the applied one again is.
    fireEvent.change(field, { target: { value: '13' } });
    expect(confirmButton()).toBeDisabled();
    expect(screen.getByText(CUSTOM_APPLY_HINT)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: '12' } });
    expect(confirmButton()).toBeEnabled();
    // Apply of the same rate prepares nothing again.
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(send).toHaveBeenCalledTimes(2);

    // Back to the amount and Continue again: the custom rate stays.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: '15000', feeRate: { custom: 12 } },
      expect.any(Function),
    );
    await screen.findByRole('button', { name: 'Confirm and send' });
    expect(screen.getByRole('button', { name: /Custom/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('12');
  });

  it('takes a rate typed with a leading zero as that number, so its payment can be confirmed', async () => {
    FeatureFlags.walletCustomFee = true;
    const { send } = reviewingSend([REVIEW, CUSTOM_REVIEW]);
    await renderSend(send);
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    const field = screen.getByLabelText('Fee rate (sat/vB)');
    fireEvent.change(field, { target: { value: '012' } });
    expect(field).toHaveValue('12');
    fireEvent.change(field, { target: { value: '000' } });
    expect(field).toHaveValue('0');
    fireEvent.change(field, { target: { value: '012' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: '15000', feeRate: { custom: 12 } },
      expect.any(Function),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: /Custom/ })).toHaveTextContent('Custom12 sat/vB'));
    // The payment has the rate in the field: it can be confirmed, and no line asks for Apply.
    expect(confirmButton()).toBeEnabled();
    expect(confirmButton()).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText(CUSTOM_APPLY_HINT)).not.toBeInTheDocument();
  });

  it('shows no hint without bounds from wallet-api, and a choice closes Custom', async () => {
    FeatureFlags.walletCustomFee = true;
    const { send } = reviewingSend([REVIEW, REVIEW]);
    await renderSend(send, async () => ({ rates: FEES.rates }));
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getByLabelText('Fee rate (sat/vB)')).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText(/ to .* sat\/vB/)).not.toBeInTheDocument();
    // Normal is the rate of the shown review: choosing it again closes Custom and prepares nothing.
    expect(confirmButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Normal/ }));
    expect(screen.queryByLabelText('Fee rate (sat/vB)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Normal/ })).toHaveAttribute('aria-pressed', 'true');
    expect(send).toHaveBeenCalledTimes(1);
    // The payment at Normal is the shown one again: it can be confirmed.
    expect(confirmButton()).toBeEnabled();
    expect(screen.queryByText(CUSTOM_APPLY_HINT)).not.toBeInTheDocument();
  });

  it('refuses a rate outside the shown bounds at the field and keeps the payment summary', async () => {
    FeatureFlags.walletCustomFee = true;
    const { send, decisions } = reviewingSend([REVIEW, REVIEW]);
    await renderSend(send, async () => ({ ...FEES, custom: { min: 1, max: 10 } }));
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    const field = screen.getByLabelText('Fee rate (sat/vB)');
    fireEvent.change(field, { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    // No request to wallet-api: the device knows the bounds.
    const range = 'Enter a fee rate from 1 to 10 sat/vB.';
    expect(await screen.findByTestId('passkey-custom-fee-error')).toHaveTextContent(range);
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('passkey-send-review-error')).not.toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(`1 to 10 sat/vB ${range}`);
    // Amount, recipient and fee of the last valid rate stay; the field's rate is not that payment's, so Confirm and
    // send is disabled and names the reason.
    expect(screen.getByText('To')).toBeInTheDocument();
    expect(screen.getByText('141 sats')).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
    expect(confirmButton()).toHaveAccessibleDescription(range);
    fireEvent.click(confirmButton());
    expect(decisions).toEqual([]);
    // Editing the field clears the message.
    fireEvent.change(field, { target: { value: '10' } });
    expect(screen.queryByTestId('passkey-custom-fee-error')).not.toBeInTheDocument();
    expect(field).not.toHaveAttribute('aria-invalid');
    // Normal, the rate of the shown payment, makes it confirmable again without a new prepare.
    fireEvent.change(field, { target: { value: '100' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await screen.findByTestId('passkey-custom-fee-error');
    fireEvent.click(screen.getByRole('button', { name: /Normal/ }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(confirmButton()).toBeEnabled();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(decisions).toEqual([true]));
  });

  it("ends wallet-api's refusal of a rate at the field and keeps the payment summary", async () => {
    FeatureFlags.walletCustomFee = true;
    const { send } = reviewingSend([REVIEW, outOfRange(), CUSTOM_REVIEW, REVIEW]);
    // No bounds on the device: only wallet-api can refuse the rate.
    await renderSend(send, async () => ({ rates: FEES.rates }));
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '400' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    const inline = await screen.findByTestId('passkey-custom-fee-error');
    expect(inline).toHaveTextContent(SENTENCE);
    expect(inline).not.toHaveTextContent('FeeRateOutOfRange');
    expect(send).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('passkey-send-review-error')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    // The payment of the last valid rate stays on the screen. Its review was declined for the refused rate, so it
    // cannot be confirmed until a rate is applied again.
    expect(screen.getByText('To')).toBeInTheDocument();
    expect(screen.getByText('141 sats')).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
    // The fee choice stays with the refused rate in its field, so another one can be applied at once.
    expect(screen.getByRole('button', { name: /Custom/ })).toHaveAttribute('aria-pressed', 'true');
    // The refused rate is no rate of a payment: it stays in the field, not under Custom.
    expect(screen.getByRole('button', { name: /Custom/ })).toHaveTextContent(/^Custom$/);
    const field = screen.getByLabelText('Fee rate (sat/vB)');
    expect(field).toHaveValue('400');
    fireEvent.change(field, { target: { value: '12' } });
    // Enter in the field applies like Apply.
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    expect(screen.getByText('1692 sats')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-custom-fee-error')).not.toBeInTheDocument();
    expect(send).toHaveBeenNthCalledWith(
      3,
      { destination: ADDR, amount: '15000', feeRate: { custom: 12 } },
      expect.any(Function),
    );
    expect(screen.queryByTestId('passkey-send-review-error')).not.toBeInTheDocument();
    // One of wallet-api's rates replaces the custom one.
    fireEvent.click(screen.getByRole('button', { name: /Fast/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(4));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: '15000', feeRate: 'fast' },
      expect.any(Function),
    );
    await screen.findByRole('button', { name: 'Confirm and send' });
    expect(screen.getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'false');
  });

  it("prepares the last valid rate again after wallet-api's refusal, since its review was declined", async () => {
    FeatureFlags.walletCustomFee = true;
    const { send, decisions } = reviewingSend([REVIEW, outOfRange(), REVIEW]);
    await renderSend(send, async () => ({ rates: FEES.rates }));
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '400' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await screen.findByTestId('passkey-custom-fee-error');
    expect(confirmButton()).toBeDisabled();
    // Normal is the rate of the shown payment, but that review is gone: choosing it prepares it again.
    fireEvent.click(screen.getByRole('button', { name: /Normal/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: '15000', feeRate: 'normal' },
      expect.any(Function),
    );
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.click(confirmButton());
    await waitFor(() => expect(decisions).toEqual([false, true]));
  });

  it("asks for Apply when the field holds the last valid rate again after wallet-api's refusal", async () => {
    FeatureFlags.walletCustomFee = true;
    const { send, decisions } = reviewingSend([REVIEW, CUSTOM_REVIEW, outOfRange(), CUSTOM_REVIEW]);
    await renderSend(send, async () => ({ rates: FEES.rates }));
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    const field = screen.getByLabelText('Fee rate (sat/vB)');
    fireEvent.change(field, { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.change(field, { target: { value: '400' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await screen.findByTestId('passkey-custom-fee-error');
    // The field holds 12 again, the rate of the shown payment, but that payment's review was declined for 400: the
    // line under the field says why Confirm and send is disabled.
    fireEvent.change(field, { target: { value: '12' } });
    expect(screen.queryByTestId('passkey-custom-fee-error')).not.toBeInTheDocument();
    expect(screen.getByText('1692 sats')).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
    expect(screen.getByText(CUSTOM_APPLY_HINT)).toBeInTheDocument();
    expect(confirmButton()).toHaveAccessibleDescription(CUSTOM_APPLY_HINT);
    // Apply prepares the payment at 12 again, which can be confirmed.
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(4));
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: '15000', feeRate: { custom: 12 } },
      expect.any(Function),
    );
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    expect(screen.queryByText(CUSTOM_APPLY_HINT)).not.toBeInTheDocument();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(decisions).toEqual([false, false, true]));
  });

  it('tells a fee rate refusal from other errors, also when it is wrapped', () => {
    expect(isFeeRateRefusal(outOfRange())).toBe(true);
    // The wallet package's own check before wallet-api.
    expect(isFeeRateRefusal(Object.assign(new Error('invalid fee rate'), { code: 'invalid-fee-rate' }))).toBe(true);
    // wallet-api's refusal kept as the cause or the refusal of another error.
    expect(isFeeRateRefusal(Object.assign(new Error('prepare failed'), { cause: outOfRange() }))).toBe(true);
    expect(isFeeRateRefusal(Object.assign(new Error('submit refused'), { refusal: outOfRange() }))).toBe(true);
    // Any other error is none.
    expect(
      isFeeRateRefusal(
        Object.assign(new Error('InsufficientFunds'), { statusCode: 422, code: 'InsufficientFunds', retryable: false }),
      ),
    ).toBe(false);
    expect(isFeeRateRefusal(new Error('The network fee rate of this payment is above the current fast rate.'))).toBe(
      false,
    );
    expect(isFeeRateRefusal(undefined)).toBe(false);
  });

  // What a valid rate is decides customFeeRate alone; this checks only the bounds, also fractional ones.
  it('checks a custom rate against the bounds the device knows', () => {
    expect(applicableCustomFeeRate('5', { min: 1, max: 10 })).toBe(5);
    expect(applicableCustomFeeRate('10', { min: 1, max: 10 })).toBe(10);
    expect(applicableCustomFeeRate('1', { min: 1, max: 10 })).toBe(1);
    expect(applicableCustomFeeRate('100', { min: 1, max: 10 })).toBeUndefined();
    expect(applicableCustomFeeRate('2', { min: 3, max: 10 })).toBeUndefined();
    expect(applicableCustomFeeRate('5', { min: 4.5, max: 5.5 })).toBe(5);
    expect(applicableCustomFeeRate('5', { min: 5.1, max: 10 })).toBeUndefined();
    expect(applicableCustomFeeRate('abc', { min: 1, max: 10 })).toBeUndefined();
    expect(applicableCustomFeeRate('7')).toBe(7);
    // Fractional rates and bounds, with the decimal separator customFeeRate takes.
    expect(applicableCustomFeeRate('0.1', { min: 0.1, max: 12.5 })).toBe(0.1);
    expect(applicableCustomFeeRate('12.5', { min: 0.1, max: 12.5 })).toBe(12.5);
    expect(applicableCustomFeeRate('12.6', { min: 0.1, max: 12.5 })).toBeUndefined();
    expect(applicableCustomFeeRate('0,2', { min: 0.1, max: 12.5 }, ',')).toBe(0.2);
    expect(applicableCustomFeeRate('12,6', { min: 0.1, max: 12.5 }, ',')).toBeUndefined();
    expect(applicableCustomFeeRate('0,2', { min: 0.1, max: 12.5 })).toBeUndefined();
  });

  it('refuses a rate above fractional bounds at the field in German, with the bounds as German writes them', async () => {
    mockLocale = 'de';
    FeatureFlags.walletCustomFee = true;
    const { send } = reviewingSend([REVIEW]);
    await renderSend(send, async () => QUIET_FEES);
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    const field = screen.getByLabelText('Fee rate (sat/vB)');
    fireEvent.change(field, { target: { value: '12,6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByTestId('passkey-custom-fee-error')).toHaveTextContent(
      'Enter a fee rate from 0,1 to 12,5 sat/vB.',
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.getByText('141 sats')).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
  });

  // A refused rate of the first prepare keeps the fee choice, so another rate can be chosen on the same screen; Change
  // amount does not show, as the amount does not decide a rate (DFXswiss/app#2110). Before, the screen was a dead end.
  it('keeps the fee choice after a refused choice, without Change amount', async () => {
    FeatureFlags.walletCustomFee = true;
    const { send } = reviewingSend([outOfRange()]);
    await renderSend(send);
    await toReview().catch(() => undefined);
    expect(screen.getByTestId('passkey-send-review-error')).toHaveTextContent(SENTENCE);
    expect(screen.getByRole('group', { name: 'Network fee' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Change amount' })).not.toBeInTheDocument();
  });

  it('restores a payment sent with a custom rate', async () => {
    FeatureFlags.walletCustomFee = true;
    const input: SendInput = { destination: ADDR, amount: '15000', feeRate: { custom: 12 } };
    render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'submitting', input, review: CUSTOM_REVIEW }}
      />,
    );
    await act(async () => undefined);
    expect(screen.getByRole('button', { name: /Custom/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Custom/ })).toHaveTextContent('Custom12 sat/vB');
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('12');
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  it('restores the outcome of a custom payment that arrives after a remount', async () => {
    FeatureFlags.walletCustomFee = true;
    const input: SendInput = { destination: ADDR, amount: '15000', feeRate: { custom: 12 } };
    const view = render(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'submitting', input: { ...input, feeRate: 'fast' }, review: CUSTOM_REVIEW }}
      />,
    );
    await act(async () => undefined);
    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'failed', input, review: CUSTOM_REVIEW, error: SENTENCE }}
      />,
    );
    expect(await screen.findByTestId('passkey-send-confirmed-error')).toHaveTextContent(SENTENCE);
    expect(screen.getByRole('button', { name: /Custom/ })).toHaveAttribute('aria-pressed', 'true');
    // After a confirmed payment failed, the fee choice cannot change and Custom opens no field.
    fireEvent.click(screen.getByRole('button', { name: /Custom/ }));
    fireEvent.click(screen.getByRole('button', { name: /Fast/ }));
    expect(screen.queryByLabelText('Fee rate (sat/vB)')).not.toBeInTheDocument();
    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'submitting', input: { ...input, feeRate: 'slow' }, review: CUSTOM_REVIEW }}
      />,
    );
    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        progress={{ status: 'done', input, review: CUSTOM_REVIEW, result: { txid: 'restored-tx' } }}
      />,
    );
    expect(await screen.findByTestId('passkey-send-txid')).toHaveTextContent('restored-tx');
  });

  it('names a rate the wallet package refuses before wallet-api with the same sentence', () => {
    expect(PASSKEY_ERROR_FEE_RATE).toBe(SENTENCE);
    expect(WALLET_PACKAGE_ERROR_TEXTS['invalid-fee-rate']).toBe(SENTENCE);
  });

  // The panel inside its wallet page, whose Back (the first one on the page) runs the step's own Back.
  function inPage(panel: JSX.Element): JSX.Element {
    return (
      <PasskeyWalletPage title="Send" onBack={jest.fn()}>
        {panel}
      </PasskeyWalletPage>
    );
  }
  const pageBack = () => fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[0]);

  it('refuses a restored custom rate the package does not take on the device, without a prepare, and keeps the Custom field', async () => {
    FeatureFlags.walletCustomFee = true;
    // A payment of an earlier version restored after a remount, with a rate finer than 0.1 sat/vB.
    const input: SendInput = { destination: ADDR, amount: '15000', feeRate: { custom: 0.15 } };
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>();
    const props = { loadFees: async () => FEES, send, onDone: jest.fn(), network: 'regtest' as const };
    const view = render(
      inPage(<PasskeySendPanel {...props} progress={{ status: 'submitting', input, review: REVIEW }} />),
    );
    await act(async () => undefined);
    view.rerender(
      inPage(<PasskeySendPanel {...props} progress={{ status: 'failed', input, review: REVIEW, error: SENTENCE }} />),
    );
    expect(await screen.findByTestId('passkey-send-confirmed-error')).toHaveTextContent(SENTENCE);

    pageBack();
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));

    expect(await screen.findByTestId('passkey-send-review-error')).toHaveTextContent(SENTENCE);
    expect(send).not.toHaveBeenCalled();
    // wallet-api calls nothing final here, but the device does: no Try again of the same rate.
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    // No payment to show; the fee choice stays so another rate can be applied.
    expect(screen.queryByRole('button', { name: 'Confirm and send' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Network fee' })).toBeInTheDocument();
    expect(screen.getByLabelText('Fee rate (sat/vB)')).toHaveValue('0.15');
  });

  it('offers no fee choice on a failed prepare of one of wallet-api rates, also with the Custom option left open', async () => {
    FeatureFlags.walletCustomFee = true;
    const { send } = reviewingSend([REVIEW, new Error('network down')]);
    render(inPage(<PasskeySendPanel loadFees={async () => FEES} send={send} onDone={jest.fn()} network="regtest" />));
    await act(async () => undefined);
    await toReview();
    // Custom opens its field and prepares nothing; Back leaves the review with the option still open.
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    pageBack();
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));

    expect(await screen.findByTestId('passkey-send-review-error')).toBeInTheDocument();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].feeRate).toBe('normal');
    expect(screen.queryByRole('group', { name: 'Network fee' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it("names the package's bounds for a refused rate when wallet-api sent none", async () => {
    FeatureFlags.walletCustomFee = true;
    const { send } = reviewingSend([REVIEW]);
    await renderSend(send, async () => ({ rates: FEES.rates }));
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '1001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByTestId('passkey-custom-fee-error')).toHaveTextContent(RANGE_1000);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
