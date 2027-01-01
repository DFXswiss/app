// The send amount in BTC or sats (switch walletBtcAmount). The panel converts the user's own text into whole sats;
// wallet-api receives and judges only those sats. passkey-transfer.test.tsx and passkey-send-scan.test.tsx cover the
// panel with the switch off (sats only); the last block here checks that position against the same flows.
let mockLocale = 'en-US';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: mockLocale,
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn(), isCopying: false }) }));
jest.mock('../components/payment/qr-code', () => ({ QrBasic: () => null }));
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => undefined }));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  PasskeySendPanel,
  type ResubmitPayment,
  type SendInput,
  type SendPayment,
  type SendProgress,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';
import { FeatureFlags } from '../config/feature-flags';

// A valid regtest address: the panel checks the recipient against the wallet's network as it is entered.
const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const FEES = { rates: { fast: 9, normal: 4, slow: 1 } };
const REVIEW: SendReview = { destination: ADDR, amount: 15000, fee: 141, feeRate: 4, change: 84859 };
type Send = jest.Mock<ReturnType<SendPayment>, Parameters<SendPayment>>;

const btcAmountDefault = FeatureFlags.walletBtcAmount;
// The fee choice of these cases is the one of the switch walletUltraFee off (Normal preselected).
const ultraFeeDefault = FeatureFlags.walletUltraFee;
// The browser's languages (navigator.languages): a decimal keypad shows the separator of the device's region.
let browserLanguages: string[] = ['en-US'];
beforeAll(() => {
  FeatureFlags.walletUltraFee = false;
  Object.defineProperty(navigator, 'languages', { configurable: true, get: () => browserLanguages });
});
beforeEach(() => {
  FeatureFlags.walletBtcAmount = true;
  mockLocale = 'en-US';
  browserLanguages = ['en-US'];
});
afterAll(() => {
  FeatureFlags.walletBtcAmount = btcAmountDefault;
  FeatureFlags.walletUltraFee = ultraFeeDefault;
  Reflect.deleteProperty(navigator, 'languages');
});

// A send that shows `review` and waits for the user's decision; Confirm and send resolves it with the txid.
function reviewingSend(review: SendReview = REVIEW): Send {
  return jest.fn(async (_input, confirm) => {
    const accepted = await confirm(review);
    if (!accepted) throw new Error('declined');
    return { txid: 'a'.repeat(64) };
  });
}

async function renderPanel(
  send: SendPayment,
  props: Partial<Parameters<typeof PasskeySendPanel>[0]> = {},
): Promise<ReturnType<typeof render>> {
  const view = render(
    <PasskeySendPanel
      loadFees={async () => FEES}
      send={send}
      onDone={jest.fn()}
      network="regtest"
      availableSats="150000"
      {...props}
    />,
  );
  await act(async () => undefined);
  return view;
}

function openAmount(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
  const dialog = screen.getByRole('dialog', { name: 'Enter address' });
  fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: ADDR } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
}

const btcField = () => screen.getByLabelText('Amount (BTC)') as HTMLInputElement;
const satsField = () => screen.getByLabelText('Amount (sats)') as HTMLInputElement;
const continueButton = () => screen.getByRole('button', { name: 'Continue' });

function type(field: HTMLInputElement, text: string): void {
  fireEvent.change(field, { target: { value: text } });
}

async function toReview(): Promise<HTMLElement> {
  fireEvent.click(continueButton());
  return screen.findByTestId('passkey-send-review');
}

describe('send amount with walletBtcAmount on', () => {
  it('starts in BTC with a decimal keyboard, the unit button and the balance in BTC', async () => {
    await renderPanel(jest.fn());
    openAmount();
    const field = btcField();
    expect(field).toHaveAttribute('inputmode', 'decimal');
    expect(field).toHaveValue('');
    expect(field).toHaveClass('passkey-amount-input');
    const unit = screen.getByRole('button', { name: 'BTC, switch to sats' });
    expect(unit).toHaveTextContent(/^BTC$/);
    expect(unit).toBeEnabled();
    expect(screen.getByText('Available 0.0015 BTC')).toBeInTheDocument();
    expect(screen.queryByText('Available 150000 sats')).not.toBeInTheDocument();
    expect(continueButton()).toBeDisabled();
  });

  it('sends the exact whole sats of a BTC amount and shows review and result in BTC', async () => {
    const send = reviewingSend();
    await renderPanel(send);
    openAmount();
    type(btcField(), '0.00015');
    expect(continueButton()).toBeEnabled();
    const review = await toReview();
    expect(send).toHaveBeenCalledWith(
      { destination: ADDR, amount: '15000', feeRate: 'normal', unit: 'btc' },
      expect.any(Function),
    );
    expect(within(review).getByText('0.00015 BTC')).toHaveClass('passkey-review-value');
    expect(within(review).getByText('141 sats')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    const done = await screen.findByTestId('passkey-send-done');
    expect(within(done).getByText('0.00015 BTC')).toHaveClass('passkey-send-done-amount');
  });

  it.each([
    ['9 decimals', '0.000150001'],
    ['a comma in English', '0,00015'],
    ['two separators', '0.0.1'],
    ['a sign', '-0.1'],
    ['an exponent', '1e-4'],
    ['letters', 'one'],
    ['a point alone', '.'],
  ])('keeps Continue disabled for %s and never rounds it', async (_label, text) => {
    const send = reviewingSend();
    await renderPanel(send);
    openAmount();
    type(btcField(), text);
    expect(btcField()).toHaveValue(text);
    expect(continueButton()).toBeDisabled();
    fireEvent.click(continueButton());
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['de-DE', '0,00015', 'Available 0,0015 BTC', '0,00015 BTC'],
    ['de-DE', '0.00015', 'Available 0,0015 BTC', '0,00015 BTC'],
    ['fr-FR', '0,00015', 'Available 0,0015 BTC', '0,00015 BTC'],
    ['it-IT', '.00015', 'Available 0,0015 BTC', '0,00015 BTC'],
    ['en-US', '.00015', 'Available 0.0015 BTC', '0.00015 BTC'],
  ])('in %s reads %s as 15000 sats', async (locale, text, available, shown) => {
    mockLocale = locale;
    const send = reviewingSend();
    await renderPanel(send);
    openAmount();
    expect(screen.getByText(available)).toBeInTheDocument();
    type(btcField(), text);
    const review = await toReview();
    expect(send.mock.calls[0][0].amount).toBe('15000');
    expect(within(review).getByText(shown)).toBeInTheDocument();
  });

  it.each([
    ['de-DE', ['en-US', 'de-DE']],
    ['de-CH and fr-FR', ['de-CH', 'fr-FR']],
  ])('in English accepts the comma of a %s device and shows the point of the app', async (_label, languages) => {
    browserLanguages = languages;
    const send = reviewingSend();
    await renderPanel(send);
    openAmount();
    expect(screen.getByText('Available 0.0015 BTC')).toBeInTheDocument();
    type(btcField(), '0,00015');
    expect(continueButton()).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    expect(satsField()).toHaveValue('15000');
    fireEvent.click(screen.getByRole('button', { name: 'sats, switch to BTC' }));
    expect(btcField()).toHaveValue('0.00015');
    type(btcField(), '0,00015');
    const review = await toReview();
    expect(send.mock.calls[0][0].amount).toBe('15000');
    expect(within(review).getByText('0.00015 BTC')).toBeInTheDocument();
  });

  it.each([
    ['a comma as thousands separator', '1,000.5'],
    ['two commas', '0,0,1'],
    ['9 decimals after a comma', '0,000150001'],
  ])('with a comma device still refuses %s', async (_label, text) => {
    browserLanguages = ['de-DE'];
    await renderPanel(reviewingSend());
    openAmount();
    type(btcField(), text);
    expect(continueButton()).toBeDisabled();
  });

  it('refuses the comma when neither the app nor the browser writes one', async () => {
    browserLanguages = ['en-US', 'en-GB', 'de-CH'];
    await renderPanel(reviewingSend());
    openAmount();
    type(btcField(), '0,00015');
    expect(continueButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    expect(satsField()).toHaveValue('');
  });

  it('switches to sats and back, converting the text exactly', async () => {
    await renderPanel(jest.fn());
    openAmount();
    type(btcField(), '0.0015');
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    expect(satsField()).toHaveValue('150000');
    expect(satsField()).toHaveAttribute('inputmode', 'numeric');
    expect(screen.queryByLabelText('Amount (BTC)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'sats, switch to BTC' })).toHaveTextContent(/^sats$/);
    expect(screen.getByText('Available 150000 sats')).toBeInTheDocument();

    type(satsField(), '1');
    fireEvent.click(screen.getByRole('button', { name: 'sats, switch to BTC' }));
    expect(btcField()).toHaveValue('0.00000001');
    expect(screen.getByText('Available 0.0015 BTC')).toBeInTheDocument();
  });

  it('writes the converted BTC with the comma of the language', async () => {
    mockLocale = 'de-DE';
    await renderPanel(jest.fn());
    openAmount();
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    type(satsField(), '150000');
    fireEvent.click(screen.getByRole('button', { name: 'sats, switch to BTC' }));
    expect(btcField()).toHaveValue('0,0015');
  });

  it('clears a text that is no amount when the unit changes, and keeps an empty one empty', async () => {
    await renderPanel(jest.fn());
    openAmount();
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    expect(satsField()).toHaveValue('');
    type(satsField(), '1.5');
    fireEvent.click(screen.getByRole('button', { name: 'sats, switch to BTC' }));
    expect(btcField()).toHaveValue('');
    type(btcField(), '0.123456789');
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    expect(satsField()).toHaveValue('');
  });

  it('sends a sats amount as typed and shows review and result in sats', async () => {
    const send = reviewingSend();
    await renderPanel(send);
    openAmount();
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    type(satsField(), '15000');
    const review = await toReview();
    expect(send).toHaveBeenCalledWith(
      { destination: ADDR, amount: '15000', feeRate: 'normal', unit: 'sats' },
      expect.any(Function),
    );
    expect(within(review).getByText('15000 sats')).toHaveClass('passkey-review-value');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    const done = await screen.findByTestId('passkey-send-done');
    expect(within(done).getByText('15000 sats')).toHaveClass('passkey-send-done-amount');
  });

  it.each([
    ['BTC', 'Amount (BTC)', '0.00015', false],
    ['sats', 'Amount (sats)', '15000', true],
  ])('keeps the text and the unit %s when the review goes back to the amount', async (_unit, label, text, toSats) => {
    await renderPanel(reviewingSend());
    openAmount();
    if (toSats) fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    type(screen.getByLabelText(label) as HTMLInputElement, text);
    const review = await toReview();
    fireEvent.click(within(review).getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText(label)).toHaveValue(text);
  });

  it('keeps the unit for a new fee choice and the retry of a refused preparation', async () => {
    const send: Send = jest.fn(async (input, confirm) => {
      if (send.mock.calls.length === 2) throw Object.assign(new Error('Unavailable'), { statusCode: 503 });
      await confirm({ ...REVIEW, feeRate: FEES.rates[input.feeRate] });
      return { txid: 'a'.repeat(64) };
    });
    await renderPanel(send);
    openAmount();
    type(btcField(), '0.00015');
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: /^Fast/ }));
    await screen.findByTestId('passkey-send-review-error');
    expect(send.mock.calls[1][0]).toEqual({ destination: ADDR, amount: '15000', feeRate: 'fast', unit: 'btc' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('0.00015 BTC')).toBeInTheDocument();
    expect(send.mock.calls[2][0]).toEqual({ destination: ADDR, amount: '15000', feeRate: 'fast', unit: 'btc' });
  });

  it('submits the kept payment again with the unit after an unknown outcome', async () => {
    const failure = Object.assign(new Error('submit failed'), {
      code: 'submit-unknown',
      prepared: { prepare: { prepareId: 'prep-1' } },
      signed: { txid: 'b'.repeat(64), hex: '02ab' },
    });
    const resubmit = jest.fn<ReturnType<ResubmitPayment>, Parameters<ResubmitPayment>>(async () => ({
      txid: 'c'.repeat(64),
    }));
    const send: Send = jest.fn(async (_input, confirm) => {
      await confirm(REVIEW);
      throw failure;
    });
    await renderPanel(send, { resubmit });
    openAmount();
    type(btcField(), '0.00015');
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    await screen.findByTestId('passkey-send-confirmed-error');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const done = await screen.findByTestId('passkey-send-done');
    expect(resubmit).toHaveBeenCalledWith(
      failure,
      { destination: ADDR, amount: '15000', feeRate: 'normal', unit: 'btc' },
      REVIEW,
    );
    expect(within(done).getByText('0.00015 BTC')).toBeInTheDocument();
  });

  it('sends everything with the balance and the review in BTC', async () => {
    const send = reviewingSend({ ...REVIEW, amount: 149859 });
    await renderPanel(send);
    openAmount();
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    expect(screen.queryByRole('button', { name: 'BTC, switch to sats' })).not.toBeInTheDocument();
    expect(screen.getByText('Available 0.0015 BTC')).toBeInTheDocument();
    const review = await toReview();
    expect(send.mock.calls[0][0]).toEqual({ destination: ADDR, amount: 'max', feeRate: 'normal', unit: 'btc' });
    expect(within(review).getByText('0.00149859 BTC')).toBeInTheDocument();
  });

  it('holds the unit button while the payment is prepared', async () => {
    const send: Send = jest.fn(() => new Promise(() => undefined));
    await renderPanel(send);
    openAmount();
    type(btcField(), '0.00015');
    fireEvent.click(continueButton());
    expect(screen.getByRole('button', { name: 'BTC, switch to sats' })).toBeDisabled();
    expect(btcField()).toBeDisabled();
  });

  it('shows what is no whole number of sats in sats, as wallet-api sent it', async () => {
    await renderPanel(reviewingSend({ ...REVIEW, amount: '1.5' }), { availableSats: '12.5' });
    openAmount();
    expect(screen.getByText('Available 12.5 sats')).toBeInTheDocument();
    type(btcField(), '1');
    const review = await toReview();
    expect(within(review).getByText('1.5 sats')).toBeInTheDocument();
  });

  it('describes the BTC field by the missing fee estimates', async () => {
    await renderPanel(jest.fn(), { loadFees: () => Promise.reject(new Error('down')) });
    openAmount();
    const help = screen.getByText('Fee estimates are not available.');
    expect(btcField()).toHaveAttribute('aria-describedby', help.id);
  });

  it('shows no balance line without a balance', async () => {
    await renderPanel(jest.fn(), { availableSats: '' });
    openAmount();
    expect(screen.queryByText(/^Available/)).not.toBeInTheDocument();
  });

  it('fits the BTC text into the field beside the unit button', async () => {
    await renderPanel(jest.fn());
    openAmount();
    const field = btcField();
    Object.defineProperty(field, 'clientWidth', { configurable: true, get: () => 300 });
    Object.defineProperty(field, 'scrollWidth', {
      configurable: true,
      get: () => Number.parseFloat(field.style.fontSize) * 10,
    });
    type(field, '0.12345678');
    expect(field.style.fontSize).toBe('30px');
    // Text that fits keeps the button's room on both sides, so it stays centred.
    expect(field.style.paddingLeft).toBe('');
    // Switching the unit refits the converted text.
    Object.defineProperty(field, 'scrollWidth', { configurable: true, get: () => 10000 });
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    expect(satsField().style.fontSize).toBe('16px');
    expect(satsField().style.paddingLeft).toBe('12px');
  });

  it('gives up the left room of the unit button for text that does not fit at 16px', async () => {
    await renderPanel(jest.fn());
    openAmount();
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    const field = satsField();
    // 10px a digit at 16px. The field is 300px wide; the padding is 76px on both sides (21 digits: 362px at 16px),
    // or 12px on the left once that room is given up (298px).
    Object.defineProperty(field, 'clientWidth', { configurable: true, get: () => 300 });
    Object.defineProperty(field, 'scrollWidth', {
      configurable: true,
      get: () =>
        (Number.parseFloat(field.style.fontSize) / 16) * 10 * field.value.length +
        (field.style.paddingLeft ? 12 : 76) +
        76,
    });
    type(field, '9'.repeat(21));
    expect(field.style.fontSize).toBe('16px');
    expect(field.style.paddingLeft).toBe('12px');
    expect(field.scrollWidth).toBeLessThanOrEqual(field.clientWidth);
    // A shorter amount fits centred again.
    type(field, '15000');
    expect(field.style.paddingLeft).toBe('');
  });
});

describe('send amount restored from the payment progress with walletBtcAmount on', () => {
  const input = (unit: SendInput['unit'], amount = '15000'): SendInput => ({
    destination: ADDR,
    amount,
    feeRate: 'normal',
    ...(unit ? { unit } : {}),
  });

  it.each([
    ['btc', '0.00015 BTC'],
    ['sats', '15000 sats'],
    [undefined, '0.00015 BTC'],
  ] as const)('shows a sent payment in the unit %s it was typed in', async (unit, shown) => {
    const progress: SendProgress = {
      status: 'done',
      input: input(unit),
      review: REVIEW,
      result: { txid: 'd'.repeat(64) },
    };
    await renderPanel(jest.fn(), { progress });
    expect(within(screen.getByTestId('passkey-send-done')).getByText(shown)).toBeInTheDocument();
  });

  it.each([
    ['btc', 'Amount (BTC)', '0.00015'],
    ['sats', 'Amount (sats)', '15000'],
  ] as const)('brings a failed payment back to its text in %s', async (unit, label, text) => {
    const progress: SendProgress = { status: 'failed', input: input(unit), review: REVIEW, error: 'Broadcast failed' };
    await renderPanel(jest.fn(), { progress });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText(label)).toHaveValue(text);
  });

  it('takes the unit and the text of the payment when it ends while the panel is open', async () => {
    // The panel opened on the payment in BTC; the payment that ends names sats, and its unit wins.
    const submitting: SendProgress = { status: 'submitting', input: input('btc'), review: REVIEW };
    const view = await renderPanel(jest.fn(), { progress: submitting });
    view.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        network="regtest"
        progress={{ status: 'failed', input: input('sats'), review: REVIEW, error: 'Broadcast failed' }}
      />,
    );
    expect(await screen.findByTestId('passkey-send-confirmed-error')).toHaveTextContent('Broadcast failed');
    expect(screen.getByText('15000 sats')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(satsField()).toHaveValue('15000');

    const again = await renderPanel(jest.fn(), { progress: { ...submitting, input: input('sats') } });
    again.rerender(
      <PasskeySendPanel
        loadFees={async () => FEES}
        send={jest.fn()}
        onDone={jest.fn()}
        network="regtest"
        progress={{ status: 'done', input: input('btc'), review: REVIEW, result: { txid: 'e'.repeat(64) } }}
      />,
    );
    expect(await within(again.container).findByText('0.00015 BTC')).toHaveClass('passkey-send-done-amount');
  });

  it('leaves the field empty for a restored Send everything', async () => {
    const progress: SendProgress = { status: 'failed', input: input('btc', 'max'), review: REVIEW, error: 'Failed' };
    await renderPanel(jest.fn(), { progress });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('The network fee is taken from the amount.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    expect(btcField()).toHaveValue('');
  });
});

describe('send amount with walletBtcAmount off', () => {
  beforeEach(() => {
    FeatureFlags.walletBtcAmount = false;
  });

  it('keeps the amount in sats only, without a unit button or a unit in the request', async () => {
    mockLocale = 'de-DE';
    const send = reviewingSend();
    await renderPanel(send);
    openAmount();
    expect(screen.queryByLabelText('Amount (BTC)')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /switch to/ })).not.toBeInTheDocument();
    expect(satsField()).toHaveAttribute('inputmode', 'numeric');
    expect(satsField()).not.toHaveClass('passkey-amount-input');
    expect(screen.getByText('Available 150000 sats')).toBeInTheDocument();
    type(satsField(), '0,00015');
    expect(continueButton()).toBeDisabled();
    type(satsField(), '15000');
    const review = await toReview();
    expect(send.mock.calls[0][0]).toEqual({ destination: ADDR, amount: '15000', feeRate: 'normal' });
    expect(within(review).getByText('15000 sats')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and send' }));
    expect(within(await screen.findByTestId('passkey-send-done')).getByText('15000 sats')).toBeInTheDocument();
  });

  it('shows a restored payment in sats whatever unit it names', async () => {
    const progress: SendProgress = {
      status: 'failed',
      input: { destination: ADDR, amount: '15000', feeRate: 'normal', unit: 'btc' },
      review: REVIEW,
      error: 'Broadcast failed',
    };
    await renderPanel(jest.fn(), { progress });
    expect(screen.getByText('15000 sats')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(satsField()).toHaveValue('15000');
  });
});
