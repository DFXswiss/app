// "Check the payment" is never a dead end (DFXswiss/app#2110): the cases of 15.12.2026 on production, where the
// preselected Fast fee made the fee exceed the amount (FeeExceedsAmount) and the screen showed only the error, the
// amount, the address and Back.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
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
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import {
  CHANGE_AMOUNT,
  FEE_FALLBACK_NOTE,
  highestAmountOf,
  isLowerFeeRefusal,
  lowerFeeChoice,
  PasskeySendPanel,
  PREPARE_FAILED_CHOICE_HINT,
  PREPARE_FAILED_RATE_HINT,
  refusalRemedy,
  SEND_HIGHEST,
  type SendFees,
  type SendInput,
  type SendPayment,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';

const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
// The rates of the minute: Ultra, Fast and Normal of wallet-api with nextBlockFee on (mempool.space said 1-4 sat/vB).
const FEES: SendFees = { rates: { fast: 4, normal: 1, slow: 1 }, custom: { min: 0.1, max: 1000 }, nextBlock: 5 };
// wallet-api's sentences (its catalog): the plain one and the one with a share for an unconfirmed parent (#197).
const PLAIN = 'The network fee would be higher than the amount.';
const UNCONFIRMED =
  'The network fee would be higher than the amount, because it also pays for an incoming payment that is not confirmed yet. Choose a lower fee, wait for the confirmation, or send a larger amount.';

// wallet-api's refusal of a prepare as @dfx.swiss/core hands it on.
function refusal(code: string, userMessage: string, retryable = false) {
  return Object.assign(new Error(code), { statusCode: 422, code, message: code, userMessage, retryable });
}

// The 16:05 case: one coin, the unconfirmed change of the wallet's own sale (142 vB, 43 sats). The fee of 1000 sats is
// 141 vB × rate plus what the parent lacks (142 vB × rate − 43): above the amount from 3.7 sat/vB on.
function feeAt(rate: number): number {
  return Math.ceil(141 * rate) + Math.max(0, Math.ceil(142 * rate) - 43);
}

function rateOf(input: SendInput): number {
  if (typeof input.feeRate === 'object') return 'custom' in input.feeRate ? input.feeRate.custom : input.feeRate.ultra;
  return FEES.rates[input.feeRate];
}

/** wallet-api as on 15.12.2026: refuses every rate whose fee exceeds the amount, prepares the others. */
function walletApi(message = UNCONFIRMED) {
  return jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (input, confirm) => {
    const amount = Number(input.amount);
    const rate = rateOf(input);
    const fee = feeAt(rate);
    if (fee > amount) throw refusal('FeeExceedsAmount', message);
    const review: SendReview = { destination: ADDR, amount, fee, feeRate: rate, change: 27_687 - amount - fee };
    const accepted = await confirm(review);
    if (!accepted) return new Promise(() => undefined);
    return { txid: 'sent-tx' };
  });
}

async function renderSend(send: SendPayment, fees: SendFees = FEES, onBack = jest.fn()) {
  render(
    <PasskeyWalletPage title="Send" onBack={onBack}>
      <PasskeySendPanel loadFees={async () => fees} send={send} onDone={jest.fn()} network="regtest" />
    </PasskeyWalletPage>,
  );
  await act(async () => undefined);
}

function enterAmount(amount: string, label = 'Amount (sats)'): void {
  fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
  const dialog = screen.getByRole('dialog', { name: 'Enter address' });
  fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: ADDR } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
  fireEvent.change(screen.getByLabelText(label), { target: { value: amount } });
}

async function continueTo(testId: string): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByTestId(testId);
  await waitFor(() => expect(screen.getByTestId('passkey-send-review')).toBeInTheDocument());
}

const pressed = (name: RegExp) => screen.getByRole('button', { name }).getAttribute('aria-pressed');
const feeGroup = () => screen.getByRole('group', { name: 'Network fee' });

const switches = {
  ultra: FeatureFlags.walletUltraFee,
  custom: FeatureFlags.walletCustomFee,
  btc: FeatureFlags.walletBtcAmount,
};
beforeEach(() => {
  FeatureFlags.walletUltraFee = true;
  FeatureFlags.walletCustomFee = true;
  FeatureFlags.walletBtcAmount = false;
});
afterEach(() => {
  FeatureFlags.walletUltraFee = switches.ultra;
  FeatureFlags.walletCustomFee = switches.custom;
  FeatureFlags.walletBtcAmount = switches.btc;
});

describe('the helpers', () => {
  it('names the refusals another fee or amount can resolve, and those a lower fee can', () => {
    for (const code of ['FeeExceedsAmount', 'InsufficientFunds', 'insufficient-funds']) {
      expect(refusalRemedy(refusal(code, 'x'))).toBe('fee');
    }
    for (const code of ['FeeRateOutOfRange', 'invalid-fee-rate']) {
      expect(refusalRemedy(refusal(code, 'x'))).toBe('rate');
    }
    for (const code of ['AmountBelowDust', 'TooManyInputs', 'PsbtTooLarge']) {
      expect(refusalRemedy(refusal(code, 'x'))).toBe('amount');
    }
    expect(refusalRemedy(refusal('TooManyUnconfirmedAncestors', 'x'))).toBeUndefined();
    expect(refusalRemedy(new Error('down'))).toBeUndefined();
    expect(isLowerFeeRefusal(refusal('FeeExceedsAmount', 'x'))).toBe(true);
    expect(isLowerFeeRefusal(refusal('InsufficientFunds', 'x'))).toBe(true);
    expect(isLowerFeeRefusal(refusal('AmountBelowDust', 'x'))).toBe(false);
  });

  it('reads the highest amount one payment can send only from the refusal that names it', () => {
    const many = (max?: unknown) => Object.assign(refusal('TooManyInputs', 'x'), { max });
    expect(highestAmountOf(many(250_000))).toBe('250000');
    for (const max of [undefined, null, '250000', 0, -1, 1.5]) expect(highestAmountOf(many(max))).toBeUndefined();
    expect(highestAmountOf(Object.assign(refusal('AmountBelowDust', 'x'), { max: 330 }))).toBeUndefined();
    expect(highestAmountOf(undefined)).toBeUndefined();
    expect(highestAmountOf(null)).toBeUndefined();
  });

  it('falls back to the next lower option with a lower rate only', () => {
    expect(lowerFeeChoice('fast', ['fast', 'normal'], FEES.rates)).toBe('normal');
    expect(lowerFeeChoice('normal', ['fast', 'normal'], FEES.rates)).toBeUndefined();
    // Slow at the rate of Normal prepares nothing new: no fallback to it.
    expect(lowerFeeChoice('normal', ['fast', 'normal', 'slow'], FEES.rates)).toBeUndefined();
    expect(lowerFeeChoice('normal', ['fast', 'normal', 'slow'], { fast: 4, normal: 2, slow: 1 })).toBe('slow');
    expect(lowerFeeChoice('fast', ['fast', 'normal', 'slow'], { fast: 4, normal: 4, slow: 1 })).toBe('slow');
    expect(lowerFeeChoice('fast', ['fast', 'normal'])).toBe('normal');
    expect(lowerFeeChoice('slow', ['fast', 'normal'], FEES.rates)).toBeUndefined();
  });
});

describe('the preselected fee falls back to the highest option that can pay the amount', () => {
  it('prepares 1000 sats at Normal when Fast cannot pay them, and says so (16:05 UTC)', async () => {
    const send = walletApi();
    await renderSend(send);
    enterAmount('1000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('button', { name: 'Confirm and send' });
    expect(send.mock.calls.map(([input]) => input.feeRate)).toEqual(['fast', 'normal']);
    // Never silent: the selected option and the sentence say which fee is used and why.
    expect(pressed(/^Normal/)).toBe('true');
    expect(pressed(/^Fast/)).toBe('false');
    expect(screen.getByTestId('passkey-send-fee-fallback')).toHaveTextContent(
      FEE_FALLBACK_NOTE.replace('{{from}}', 'Fast').replace('{{to}}', 'Normal'),
    );
    expect(screen.getByTestId('passkey-send-fee-fallback')).toHaveAttribute('role', 'status');
    expect(screen.getByText(`${feeAt(1)} sats`)).toBeInTheDocument();
    // A fee the person chooses replaces the note and never falls back.
    fireEvent.click(screen.getByRole('button', { name: /^Fast/ }));
    await screen.findByTestId('passkey-send-review-error');
    expect(screen.queryByTestId('passkey-send-fee-fallback')).not.toBeInTheDocument();
    expect(send.mock.calls.map(([input]) => input.feeRate)).toEqual(['fast', 'normal', 'fast']);
    expect(pressed(/^Fast/)).toBe('true');
  });

  it('falls back from Normal to Slow with the switch walletUltraFee off', async () => {
    FeatureFlags.walletUltraFee = false;
    const fees: SendFees = { rates: { fast: 8, normal: 4, slow: 1 } };
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (input, confirm) => {
      const rate = fees.rates[input.feeRate as 'fast' | 'normal' | 'slow'];
      if (feeAt(rate) > 1000) throw refusal('FeeExceedsAmount', PLAIN);
      await confirm({ destination: ADDR, amount: 1000, fee: feeAt(rate), feeRate: rate, change: 0 });
      return new Promise(() => undefined);
    });
    await renderSend(send, fees);
    enterAmount('1000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('button', { name: 'Confirm and send' });
    expect(send.mock.calls.map(([input]) => input.feeRate)).toEqual(['normal', 'slow']);
    expect(pressed(/^Slow/)).toBe('true');
    expect(screen.getByTestId('passkey-send-fee-fallback')).toHaveTextContent(
      'Normal is not possible for this amount, so Slow is selected.',
    );
  });

  it('starts the next amount from the preselected fee again, so a fallback never sticks', async () => {
    const send = walletApi();
    await renderSend(send);
    enterAmount('1000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('button', { name: 'Confirm and send' });
    expect(pressed(/^Normal/)).toBe('true');
    // A larger amount that Fast can pay is prepared at Fast, without the note.
    fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[1]);
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '20000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    await screen.findByRole('button', { name: 'Confirm and send' });
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: '20000', feeRate: 'fast' },
      expect.any(Function),
    );
    expect(pressed(/^Fast/)).toBe('true');
    expect(screen.queryByTestId('passkey-send-fee-fallback')).not.toBeInTheDocument();
  });

  it('does not fall back for a refusal a lower fee cannot resolve', async () => {
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async () => {
      throw refusal('TooManyUnconfirmedAncestors', 'Wait for a confirmation.', true);
    });
    await renderSend(send);
    enterAmount('1000');
    await continueTo('passkey-send-review-error');
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('a refused prepare keeps every way on (16:05 and 15:54 UTC)', () => {
  // 15:54 UTC: 4000 sats, and Fast and Normal both refused (wallet-api's rate of that minute was far above the
  // recommendation). Only a lower custom rate pays.
  function refusingAbove(limit: number) {
    return jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (input, confirm) => {
      const rate = rateOf(input);
      if (rate > limit) throw refusal('FeeExceedsAmount', UNCONFIRMED);
      await confirm({ destination: ADDR, amount: Number(input.amount), fee: feeAt(rate), feeRate: rate, change: 0 });
      return new Promise(() => undefined);
    });
  }

  it('shows the fee options with their rates, the true reason, and what helps', async () => {
    const send = refusingAbove(0.5);
    await renderSend(send);
    enterAmount('4000');
    await continueTo('passkey-send-review-error');
    const notice = screen.getByTestId('passkey-send-review-error');
    expect(notice).toHaveTextContent('The payment could not be prepared');
    expect(notice).toHaveTextContent(PREPARE_FAILED_CHOICE_HINT);
    expect(notice).toHaveTextContent(UNCONFIRMED);
    // Every option stays selectable; the selected one is the last that was tried.
    const options = within(feeGroup())
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(options).toEqual(['Ultra5 sat/vB', 'Fast4 sat/vB', 'Normal1 sat/vB', 'Custom']);
    expect(feeGroup()).toBeEnabled();
    expect(pressed(/^Normal/)).toBe('true');
    expect(screen.getByRole('button', { name: CHANGE_AMOUNT })).toBeEnabled();
    expect(screen.getByText('4000 sats')).toBeInTheDocument();
  });

  it('prepares the payment at a custom rate chosen on the same screen', async () => {
    const send = refusingAbove(0.5);
    await renderSend(send);
    enterAmount('4000');
    await continueTo('passkey-send-review-error');
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await screen.findByRole('button', { name: 'Confirm and send' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled());
    expect(send).toHaveBeenLastCalledWith(
      { destination: ADDR, amount: '4000', feeRate: { custom: 0.5 } },
      expect.any(Function),
    );
    expect(screen.queryByTestId('passkey-send-review-error')).not.toBeInTheDocument();
  });

  it('prepares again at a preset chosen on the same screen', async () => {
    // Ultra and Fast refused, Normal pays: chosen by hand after the error, it prepares at once.
    const send = refusingAbove(1);
    await renderSend(send, { ...FEES, rates: { fast: 4, normal: 1, slow: 1 } });
    enterAmount('4000');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    // The fallback found Normal already.
    await screen.findByRole('button', { name: 'Confirm and send' });
    fireEvent.click(screen.getByRole('button', { name: /^Ultra/ }));
    await screen.findByTestId('passkey-send-review-error');
    fireEvent.click(screen.getByRole('button', { name: /^Normal/ }));
    await screen.findByRole('button', { name: 'Confirm and send' });
    expect(send.mock.calls.map(([input]) => input.feeRate)).toEqual(['fast', 'normal', { ultra: 5 }, 'normal']);
  });

  it('changes the amount from the same screen and prepares the larger amount', async () => {
    const send = walletApi();
    await renderSend(send, { ...FEES, rates: { fast: 4, normal: 4, slow: 4 } });
    enterAmount('1000');
    await continueTo('passkey-send-review-error');
    fireEvent.click(screen.getByRole('button', { name: CHANGE_AMOUNT }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('1000');
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('button', { name: 'Confirm and send' });
    expect(send).toHaveBeenLastCalledWith({ destination: ADDR, amount: '5000', feeRate: 'fast' }, expect.any(Function));
  });

  it('leaves the error by Back at the bottom and by the back arrow at the top left', async () => {
    const onBack = jest.fn();
    await renderSend(walletApi(), { ...FEES, rates: { fast: 4, normal: 4, slow: 4 } }, onBack);
    enterAmount('1000');
    await continueTo('passkey-send-review-error');
    const [arrow, bottom] = screen.getAllByRole('button', { name: 'Back' });
    expect(arrow).toBeEnabled();
    expect(bottom).toBeEnabled();
    fireEvent.click(bottom);
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('1000');
    // The arrow of the amount step goes on to the scanner, and from there out of Send.
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByTestId('passkey-send-review-error');
    fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('1000');
    fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    expect(screen.getByRole('button', { name: 'Enter' })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('keeps Change amount, without the fee choice, for a refusal only the amount resolves', async () => {
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async () => {
      throw refusal('PsbtTooLarge', 'This amount needs too many coins for one payment. Please send a smaller amount.');
    });
    await renderSend(send);
    enterAmount('1000');
    await continueTo('passkey-send-review-error');
    expect(screen.queryByRole('group', { name: 'Network fee' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: CHANGE_AMOUNT }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('1000');
  });

  it('offers the fee choice, but not Change amount, for a refused fee rate', async () => {
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async () => {
      throw refusal('FeeRateOutOfRange', 'This fee rate is not possible right now.');
    });
    await renderSend(send);
    enterAmount('1000');
    await continueTo('passkey-send-review-error');
    expect(screen.getByTestId('passkey-send-review-error')).toHaveTextContent(PREPARE_FAILED_RATE_HINT);
    expect(screen.getByTestId('passkey-send-review-error')).not.toHaveTextContent(PREPARE_FAILED_CHOICE_HINT);
    expect(feeGroup()).toBeEnabled();
    expect(screen.queryByRole('button', { name: CHANGE_AMOUNT })).not.toBeInTheDocument();
  });

  // DFXswiss/wallet-api#430: the prepare built exactly a transaction that was sent already.
  describe('a payment that was already sent', () => {
    const sentence =
      'This payment is already on its way, so it is not sent a second time. If it is not confirmed yet, you can speed it up or cancel it where the wallet offers this.';
    const alreadySent = (answer: object = {}) =>
      Object.assign(refusal('PaymentUnresolved', sentence), { statusCode: 409, reason: 'alreadySent', ...answer });

    // Another fee, another amount or Try again would prepare a second payment beside the one that is out.
    function expectNoSecondPayment(): void {
      const notice = screen.getByTestId('passkey-send-review-error');
      expect(notice).toHaveTextContent(sentence);
      expect(notice).not.toHaveTextContent('Nothing was sent.');
      expect(screen.queryByRole('group', { name: 'Network fee' })).not.toBeInTheDocument();
      for (const name of ['Try again', CHANGE_AMOUNT, 'Apply', 'Confirm and send']) {
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      }
      for (const back of screen.getAllByRole('button', { name: 'Back' })) expect(back).toBeEnabled();
    }

    it('is told apart from another payment that is still being sent', () => {
      expect(refusalRemedy(alreadySent())).toBe('sent');
      expect(refusalRemedy(refusal('PaymentUnresolved', 'Wait.', true))).toBeUndefined();
      expect(isLowerFeeRefusal(alreadySent())).toBe(false);
    });

    it.each([
      ['as wallet-api answers it', {}],
      ['also when the answer does not call itself final', { retryable: undefined }],
    ])('offers no other fee or amount and prepares nothing again, %s', async (_name, answer) => {
      const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async () => {
        throw alreadySent(answer);
      });
      await renderSend(send);
      enterAmount('4000');
      await continueTo('passkey-send-review-error');
      expectNoSecondPayment();
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('offers no other fee after a custom rate either', async () => {
      const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (input, confirm) => {
        if (typeof input.feeRate === 'object') throw alreadySent();
        await confirm({ destination: ADDR, amount: Number(input.amount), fee: 705, feeRate: 4, change: 0 });
        return new Promise(() => undefined);
      });
      await renderSend(send);
      enterAmount('4000');
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByRole('button', { name: 'Confirm and send' });
      fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
      fireEvent.change(screen.getByLabelText('Fee rate (sat/vB)'), { target: { value: '3' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      await screen.findByTestId('passkey-send-review-error');
      expectNoSecondPayment();
      expect(send.mock.calls.map(([input]) => input.feeRate)).toEqual(['fast', { custom: 3 }]);
    });
  });

  // DFXswiss/wallet-api#430: the network had taken the payment and now refuses it, so it may still be confirmed.
  describe('a payment the network refuses after it was sent', () => {
    const sentence =
      'The Bitcoin network had accepted this payment and now refuses it. It may still be confirmed. Please check your history and your balance before you pay again.';
    const refused = () =>
      Object.assign(refusal('BroadcastRejected', sentence), { statusCode: 422, reason: 'refusedAfterSent' });

    function expectNoSecondPayment(testId: string): void {
      const notice = screen.getByTestId(testId);
      expect(notice).toHaveTextContent(sentence);
      expect(notice).not.toHaveTextContent('Nothing was sent.');
      expect(notice).not.toHaveTextContent('The payment was refused.');
      for (const name of ['Try again', CHANGE_AMOUNT, 'Apply', 'Confirm and send']) {
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      }
    }

    it('is told apart from a payment the network refused before it was sent', () => {
      expect(refusalRemedy(refused())).toBe('sent');
      expect(refusalRemedy(refusal('BroadcastRejected', 'Refused.'))).toBeUndefined();
    });

    it('offers no other fee or amount and prepares nothing again before the confirmation', async () => {
      const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async () => {
        throw Object.assign(refused(), { retryable: undefined });
      });
      await renderSend(send);
      enterAmount('4000');
      await continueTo('passkey-send-review-error');
      expectNoSecondPayment('passkey-send-review-error');
      expect(screen.queryByRole('group', { name: 'Network fee' })).not.toBeInTheDocument();
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('prepares nothing again after the confirmation', async () => {
      const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (input, confirm) => {
        await confirm({ destination: ADDR, amount: Number(input.amount), fee: 705, feeRate: 4, change: 0 });
        throw Object.assign(new Error('x'), { code: 'submit-refused', refusal: refused() });
      });
      await renderSend(send);
      enterAmount('4000');
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Confirm and send' }));
      await screen.findByTestId('passkey-send-confirmed-error');
      expectNoSecondPayment('passkey-send-confirmed-error');
      // The fee options stay on the screen with the payment, but choose nothing.
      for (const option of within(feeGroup()).getAllByRole('button')) {
        expect(option).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(option);
      }
      await act(async () => undefined);
      expect(send).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps the screen of a refusal no fee or amount resolves as it was', async () => {
    const send = jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async () => {
      throw refusal('TooManyUnconfirmedAncestors', 'Wait for a confirmation.');
    });
    await renderSend(send);
    enterAmount('1000');
    await continueTo('passkey-send-review-error');
    expect(screen.queryByRole('group', { name: 'Network fee' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CHANGE_AMOUNT })).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-send-review-error')).not.toHaveTextContent(PREPARE_FAILED_CHOICE_HINT);
  });
});

describe('an amount that needs more coins than one payment takes', () => {
  // wallet-api names the highest amount with its refusal (TooManyInputs, `max`).
  function limited(max?: number) {
    return jest.fn<ReturnType<SendPayment>, Parameters<SendPayment>>(async (input, confirm) => {
      if (input.amount === 'max' || Number(input.amount) > 20_000) {
        throw Object.assign(refusal('TooManyInputs', 'Too many coins.'), { max });
      }
      await confirm({ destination: ADDR, amount: Number(input.amount), fee: 141, feeRate: 1, change: 0 });
      return new Promise(() => undefined);
    });
  }

  it.each([
    [false, '20000 sats'],
    [true, '0.0002 BTC'],
  ])('offers that amount on the same screen and prepares it (amounts in BTC: %s)', async (btc, shown) => {
    FeatureFlags.walletBtcAmount = btc;
    const send = limited(20_000);
    await renderSend(send);
    enterAmount(btc ? '0.0005' : '50000', btc ? 'Amount (BTC)' : undefined);
    await continueTo('passkey-send-review-error');
    fireEvent.click(screen.getByRole('button', { name: SEND_HIGHEST.replace('{{amount}}', shown) }));
    await screen.findByRole('button', { name: 'Confirm and send' });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ amount: '20000' }), expect.any(Function));
    expect(screen.queryByTestId('passkey-send-highest')).not.toBeInTheDocument();
  });

  it('offers none when wallet-api names none', async () => {
    await renderSend(limited());
    enterAmount('50000');
    await continueTo('passkey-send-review-error');
    expect(screen.queryByTestId('passkey-send-highest')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: CHANGE_AMOUNT })).toBeEnabled();
  });
});
