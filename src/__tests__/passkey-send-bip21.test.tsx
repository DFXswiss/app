// The recipient of a send as a BIP21 URI or a bare address, typed, pasted or scanned (passkey-send-recipient). The
// panel keeps only the bare address, fills the amount from the URI, refuses an invalid recipient at the field and an
// amount below the dust limit at the amount field. The prepare of these cases runs the SDK's own address check
// (bitcoinOutputScript), the check that refused the raw URI on "Check the payment" before.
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

import { bitcoinOutputScript } from '@dfx.swiss/wallet';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { PasskeyBitcoinNetwork } from '../components/home/wallet/passkey-bitcoin';
import {
  PasskeySendPanel,
  type SendInput,
  type SendPayment,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';
import { FeatureFlags } from '../config/feature-flags';

// The owner's example: 0.000001 BTC (100 sats) to a P2WPKH address, below its dust limit of 294 sats.
const FIXTURE_URI = 'bitcoin:bc1q84wf0uejehvl5yd8dgk8sjhqlk2ffu5t82247v?amount=0.000001';
const ADDRESS = 'bc1q84wf0uejehvl5yd8dgk8sjhqlk2ffu5t82247v';
const SHORT = 'bc1q84wf0u…5t82247v';
const P2TR = 'bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297';
const P2PKH = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2';
const FEES = { rates: { fast: 9, normal: 4, slow: 1 } };
type Send = jest.Mock<ReturnType<SendPayment>, Parameters<SendPayment>>;

const btcAmountDefault = FeatureFlags.walletBtcAmount;
// The fee choice of these cases is the one of the switch walletUltraFee off (Normal preselected), as in
// passkey-send-amount-unit.test.tsx; its on position is covered by passkey-ultra-fee.test.tsx.
const ultraFeeDefault = FeatureFlags.walletUltraFee;
beforeAll(() => {
  FeatureFlags.walletUltraFee = false;
  Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] });
});
beforeEach(() => {
  FeatureFlags.walletBtcAmount = true;
  mockLocale = 'en-US';
});
afterAll(() => {
  FeatureFlags.walletBtcAmount = btcAmountDefault;
  FeatureFlags.walletUltraFee = ultraFeeDefault;
  Reflect.deleteProperty(navigator, 'languages');
});

// A send that prepares like the SDK: it decodes the destination with bitcoinOutputScript() (which throws for anything
// but a bare address of the network) and then shows the review of the request.
function preparingSend(network: PasskeyBitcoinNetwork = 'mainnet'): Send {
  return jest.fn(async (input: SendInput, confirm) => {
    bitcoinOutputScript(input.destination, network);
    const review: SendReview = {
      destination: input.destination,
      amount: Number(input.amount),
      fee: 141,
      feeRate: 4,
      change: 1000,
    };
    const accepted = await confirm(review);
    if (!accepted) throw new Error('declined');
    return { txid: 'a'.repeat(64) };
  });
}

async function renderPanel(send: SendPayment = jest.fn(), network?: PasskeyBitcoinNetwork): Promise<void> {
  render(
    <PasskeySendPanel
      loadFees={async () => FEES}
      send={send}
      onDone={jest.fn()}
      network={network}
      availableSats="150000"
    />,
  );
  await act(async () => undefined);
}

function enter(text: string): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
  const dialog = screen.getByRole('dialog', { name: 'Enter address' });
  fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), { target: { value: text } });
  return dialog;
}

const sheetContinue = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Continue' });
const continueButton = () => screen.getByRole('button', { name: 'Continue' });
const recipientShown = () => screen.getByTestId('passkey-send-amount').querySelector('.passkey-amount-address');

describe('a BIP21 recipient typed into Enter', () => {
  it('shows only the bare address, prefills the owner example as 100 sats and refuses it as dust', async () => {
    const send = preparingSend();
    await renderPanel(send, 'mainnet');
    const dialog = enter(FIXTURE_URI);
    expect(within(dialog).getByTestId('passkey-send-address-error')).toBeEmptyDOMElement();
    fireEvent.click(sheetContinue(dialog));

    expect(recipientShown()).toHaveTextContent(SHORT);
    expect(screen.queryByText(/bitcoin:/)).not.toBeInTheDocument();
    // 0.000001 BTC in the unit the amount step starts in (BTC); the same 100 sats in sats.
    expect(screen.getByLabelText('Amount (BTC)')).toHaveValue('0.000001');
    expect(screen.getByTestId('passkey-send-dust')).toHaveTextContent(
      'This amount is too small to send. The minimum is 0.00000294 BTC.',
    );
    expect(continueButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'BTC, switch to sats' }));
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('100');
    expect(screen.getByTestId('passkey-send-dust')).toHaveTextContent(
      'This amount is too small to send. The minimum is 294 sats.',
    );
    expect(continueButton()).toBeDisabled();
    fireEvent.click(continueButton());
    expect(send).not.toHaveBeenCalled();

    // The user can still adjust the amount: from the minimum on, Continue prepares the payment to the bare address.
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '294' } });
    expect(screen.queryByTestId('passkey-send-dust')).not.toBeInTheDocument();
    expect(continueButton()).toBeEnabled();
    fireEvent.click(continueButton());
    const review = await screen.findByTestId('passkey-send-review');
    expect(send).toHaveBeenCalledWith(
      { destination: ADDRESS, amount: '294', feeRate: 'normal', unit: 'sats' },
      expect.any(Function),
    );
    expect(screen.queryByTestId('passkey-send-review-error')).not.toBeInTheDocument();
    expect(within(review).getByLabelText(ADDRESS)).toBeInTheDocument();
  });

  it('prepares a URI without an amount to its bare address on Check the payment, without an error', async () => {
    const send = preparingSend();
    await renderPanel(send);
    fireEvent.click(sheetContinue(enter(`bitcoin:${ADDRESS}`)));
    expect(recipientShown()).toHaveTextContent(SHORT);
    expect(screen.getByLabelText('Amount (BTC)')).toHaveValue('');
    expect(screen.queryByTestId('passkey-send-dust')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount (BTC)'), { target: { value: '0.0001' } });
    fireEvent.click(continueButton());
    await screen.findByTestId('passkey-send-review');
    expect(screen.getByRole('button', { name: 'Confirm and send' })).toBeEnabled();
    expect(screen.queryByText('The payment could not be prepared')).not.toBeInTheDocument();
    expect(send.mock.calls[0][0].destination).toBe(ADDRESS);
  });

  it('prepares an uppercase QR URI with an amount above dust to the lower-case address', async () => {
    const send = preparingSend();
    await renderPanel(send);
    fireEvent.click(
      sheetContinue(enter(`BITCOIN:${ADDRESS.toUpperCase()}?amount=0.0005&label=Shop&message=Order%201`)),
    );
    expect(recipientShown()).toHaveTextContent(SHORT);
    expect(screen.getByLabelText('Amount (BTC)')).toHaveValue('0.0005');
    expect(continueButton()).toBeEnabled();
    fireEvent.click(continueButton());
    await screen.findByTestId('passkey-send-review');
    expect(send).toHaveBeenCalledWith(
      { destination: ADDRESS, amount: '50000', feeRate: 'normal', unit: 'btc' },
      expect.any(Function),
    );
  });

  it('keeps an amount the user typed before when the URI names none, and replaces Send everything with its amount', async () => {
    await renderPanel();
    fireEvent.click(sheetContinue(enter(P2PKH)));
    fireEvent.change(screen.getByLabelText('Amount (BTC)'), { target: { value: '0.001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(sheetContinue(enter(`bitcoin:${P2TR}`)));
    expect(screen.getByLabelText('Amount (BTC)')).toHaveValue('0.001');
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(sheetContinue(enter(`bitcoin:${P2TR}?amount=0.00000329`)));
    // P2TR: 329 sats are below its 330-sat limit.
    expect(screen.getByLabelText('Amount (BTC)')).toHaveValue('0.00000329');
    expect(screen.getByTestId('passkey-send-dust')).toHaveTextContent('The minimum is 0.0000033 BTC.');
  });

  it.each([
    ['not an address', 'This is not a valid Bitcoin address.'],
    ['bc1q84wf0uejehvl5yd8dgk8sjhqlk2ffu5t82247w', 'This is not a valid Bitcoin address.'],
    ['bitcoin:tb1qyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zjuhu9x?amount=1', 'This address belongs to another Bitcoin network.'],
    ['lightning:lnbc10u1p3xyz', 'This is a Lightning payment request. This wallet sends Bitcoin on-chain only.'],
    [
      'bitcoin:?lightning=lnbc10u1p3xyz',
      'This is a Lightning payment request. This wallet sends Bitcoin on-chain only.',
    ],
    [`bitcoin:${ADDRESS}?req-pop=1`, 'This payment request needs something this wallet does not support.'],
    [`bitcoin:${ADDRESS}?amount=abc`, 'This payment request is not valid.'],
  ])('refuses %s at the field and keeps the amount step closed', async (text, reason) => {
    const send = jest.fn();
    await renderPanel(send, 'mainnet');
    const dialog = enter(text);
    expect(within(dialog).getByTestId('passkey-send-address-error')).toHaveTextContent(reason);
    expect(within(dialog).getByLabelText('Bitcoin address')).toHaveAttribute('aria-invalid', 'true');
    expect(sheetContinue(dialog)).toBeDisabled();
    fireEvent.click(sheetContinue(dialog));
    expect(screen.queryByTestId('passkey-send-amount')).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('a BIP21 recipient pasted or scanned', () => {
  const previous = {
    clipboard: Object.getOwnPropertyDescriptor(navigator, 'clipboard'),
    detector: Object.getOwnPropertyDescriptor(globalThis, 'BarcodeDetector'),
    devices: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices'),
    raf: window.requestAnimationFrame,
    cancel: window.cancelAnimationFrame,
  };
  afterEach(() => {
    if (previous.clipboard) Object.defineProperty(navigator, 'clipboard', previous.clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
    if (previous.detector) Object.defineProperty(globalThis, 'BarcodeDetector', previous.detector);
    else Reflect.deleteProperty(globalThis, 'BarcodeDetector');
    if (previous.devices) Object.defineProperty(navigator, 'mediaDevices', previous.devices);
    else Reflect.deleteProperty(navigator, 'mediaDevices');
    window.requestAnimationFrame = previous.raf;
    window.cancelAnimationFrame = previous.cancel;
  });

  function clipboard(text: string): void {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: jest.fn().mockResolvedValue(text) },
    });
  }

  it('takes the bare address and the amount of a pasted URI, and names an invalid one on the scanner', async () => {
    FeatureFlags.walletBtcAmount = false;
    clipboard('Bitcoin:bc1q84wf0uejehvl5yd8dgk8sjhqlk2ffu5t82247w?amount=1');
    await renderPanel(preparingSend(), 'mainnet');
    fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
    expect(await screen.findByTestId('passkey-send-recipient-invalid')).toHaveTextContent(
      'This is not a valid Bitcoin address.',
    );
    expect(screen.queryByTestId('passkey-send-amount')).not.toBeInTheDocument();

    clipboard(`  ${FIXTURE_URI}\n`);
    fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
    await screen.findByTestId('passkey-send-amount');
    expect(recipientShown()).toHaveTextContent(SHORT);
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('100');
    expect(screen.getByTestId('passkey-send-dust')).toHaveTextContent('The minimum is 294 sats.');
    expect(continueButton()).toBeDisabled();

    // Change goes back to the scanner without the old reason.
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.queryByTestId('passkey-send-recipient-invalid')).not.toBeInTheDocument();
  });

  it('keeps scanning after a QR code that is no payable recipient and takes the next uppercase BIP21 code', async () => {
    const detect = jest
      .fn()
      .mockResolvedValueOnce([{ rawValue: 'lightning:LNBC10U1P3XYZ' }])
      .mockResolvedValueOnce([{ rawValue: `BITCOIN:${ADDRESS.toUpperCase()}?AMOUNT=0.001` }]);
    class Detector {
      detect = detect;
    }
    let nextFrame: FrameRequestCallback | undefined;
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [{ stop: jest.fn() }] }) },
    });
    window.requestAnimationFrame = jest.fn((callback: FrameRequestCallback) => {
      nextFrame = callback;
      return 5;
    });
    window.cancelAnimationFrame = jest.fn();
    const send = preparingSend();
    await renderPanel(send, 'mainnet');
    expect(await screen.findByTestId('passkey-send-recipient-invalid')).toHaveTextContent(
      'This is a Lightning payment request. This wallet sends Bitcoin on-chain only.',
    );
    expect(screen.getByTestId('passkey-send-scan')).toBeInTheDocument();
    await waitFor(() => expect(nextFrame).toBeDefined());
    await act(async () => nextFrame?.(0));
    await screen.findByTestId('passkey-send-amount');
    expect(recipientShown()).toHaveTextContent(SHORT);
    expect(screen.getByLabelText('Amount (BTC)')).toHaveValue('0.001');
    fireEvent.click(continueButton());
    await screen.findByTestId('passkey-send-review');
    expect(send.mock.calls[0][0]).toEqual({ destination: ADDRESS, amount: '100000', feeRate: 'normal', unit: 'btc' });
  });

  it('takes a paste while a refused code is in view', async () => {
    // The Lightning code stays in front of the camera: every frame reads it again.
    const detect = jest.fn().mockResolvedValue([{ rawValue: 'lightning:lnbc10u1p3xyz' }]);
    class Detector {
      detect = detect;
    }
    let nextFrame: FrameRequestCallback | undefined;
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [{ stop: jest.fn() }] }) },
    });
    window.requestAnimationFrame = jest.fn((callback: FrameRequestCallback) => {
      nextFrame = callback;
      return 6;
    });
    window.cancelAnimationFrame = jest.fn();
    let finishPaste: (text: string) => void = () => undefined;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: jest.fn(() => new Promise<string>((resolve) => (finishPaste = resolve))) },
    });
    await renderPanel(preparingSend(), 'mainnet');
    expect(await screen.findByTestId('passkey-send-recipient-invalid')).toHaveTextContent('Lightning payment request');
    await waitFor(() => expect(nextFrame).toBeDefined());

    fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
    // One more frame reads the same refused code while the clipboard is still being read.
    const frame = nextFrame as FrameRequestCallback;
    nextFrame = undefined;
    await act(async () => frame(0));
    expect(detect).toHaveBeenCalledTimes(2);
    expect(nextFrame).toBeDefined();
    expect(screen.getByTestId('passkey-send-recipient-invalid')).toBeInTheDocument();

    await act(async () => finishPaste(ADDRESS));
    await screen.findByTestId('passkey-send-amount');
    expect(recipientShown()).toHaveTextContent(SHORT);
  });
});
