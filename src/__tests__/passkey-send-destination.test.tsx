jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string | number>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => (values?.[key] === undefined ? match : String(values[key]))),
  }),
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn(), isCopying: false }) }));
jest.mock('@dfx.swiss/react-components', () => ({ CopyButton: () => null }));
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => undefined }));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  // The recipient field checks a Bitcoin address with the package's own script check, as in passkey-transfer.test.tsx.
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));

// The binding to the scanned text has its own tests (passkey-scanned-destination.test.ts with the real package); here
// it answers the device's read of an honest answer unless a test scripts it.
const mockBind = jest.fn();
jest.mock('../components/home/wallet/passkey-scanned-destination', () => ({
  DESTINATION_NOT_SCANNED:
    'The server named another destination than the code you scanned. Nothing was paid. Please scan the code again.',
  bindScannedDestination: (
    input: string,
    answer: { kind: string; normalized: string; amountSats?: number },
    network?: string,
  ) =>
    mockBind(input, answer, network) ?? {
      paid: { kind: answer.kind, address: answer.normalized },
      ...(answer.kind === 'bitcoinAddress' && answer.amountSats !== undefined
        ? { uriAmountSats: answer.amountSats }
        : {}),
    },
  scannedReceiver: (paid: { address: string }) => paid.address,
}));

import type { WalletDestination } from '@dfx.swiss/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { shortMiddle } from '../components/home/wallet/passkey-bitcoin';
import {
  SEND_FALLBACK_HINT,
  SEND_FALLBACK_REASONS,
  SEND_FALLBACK_TITLE,
  type SendFallbackReason,
  SEND_ON_CHAIN,
  SEND_ON_CHAIN_HINT,
  AMOUNT_FROM_CODE,
  BITCOIN_PAYMENT_KEPT,
  DESTINATION_CHECKING,
  DESTINATION_REFUSED,
  DESTINATION_UNSUPPORTED,
  PAY_WITH_LIGHTNING,
  PasskeySendPanel,
  type SendFees,
} from '../components/home/wallet/passkey-transfer';
import { useLightningBack } from '../components/home/wallet/passkey-send-back';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import { FeatureFlags } from '../config/feature-flags';

// The cases reach the amount step in sats only (switch walletBtcAmount off); the last block runs with it on.
const btcAmountDefault = FeatureFlags.walletBtcAmount;
beforeEach(() => {
  FeatureFlags.walletBtcAmount = false;
});
afterAll(() => {
  FeatureFlags.walletBtcAmount = btcAmountDefault;
});

// The send page with wallet-api's destination check: the scanned, pasted or typed text goes to wallet-api, and its
// answer decides the path. Without the check (wallet-api's feature off) the page takes the text as it is.

const ADDR = `bcrt1q${'q'.repeat(38)}`;
// A regtest address with a valid checksum, for the recipient field without the check (it reads the address itself).
const VALID_ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const INVOICE = `lnbcrt210u1p${'q'.repeat(120)}`;
const FEES: SendFees = { rates: { fast: 9, normal: 4, slow: 1 } };

type Panel = Parameters<typeof PasskeySendPanel>[0];
type Check = NonNullable<Panel['checkDestination']>;
type Lightning = NonNullable<Panel['lightning']>;

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const bitcoin = (patch: Partial<WalletDestination> = {}): WalletDestination => ({
  kind: 'bitcoinAddress',
  family: 'bitcoin',
  normalized: ADDR,
  blockchain: 'BitcoinRegtest',
  ...patch,
});
const invoice: WalletDestination = {
  kind: 'bolt11',
  family: 'spark',
  normalized: INVOICE,
  amountSats: 21000,
  expiresAt: '2026-12-01T11:00:00.000Z',
};

// wallet-api's refusal as the package hands it on (ApiException with userMessage and retryable).
function refusal(code: string, userMessage: string, statusCode = 400): Error {
  return Object.assign(new Error(code), { statusCode, code, userMessage, retryable: false });
}

const lightningView: Lightning = (destination, back) => (
  <div data-testid="lightning-view" data-destination={destination?.normalized ?? 'kept'}>
    <button type="button" onClick={back}>
      Back to scan
    </button>
  </div>
);

async function renderPanel(extra: Partial<Panel> = {}) {
  const send = jest.fn();
  const view = render(
    <PasskeySendPanel loadFees={async () => FEES} send={send} onDone={jest.fn()} network="regtest" {...extra} />,
  );
  await act(async () => undefined);
  return { ...view, send };
}

async function rerenderPanel(view: Awaited<ReturnType<typeof renderPanel>>, extra: Partial<Panel>): Promise<void> {
  view.rerender(
    <PasskeySendPanel loadFees={async () => FEES} send={view.send} onDone={jest.fn()} network="regtest" {...extra} />,
  );
  await act(async () => undefined);
}

function typeDestination(text: string, label = 'Bitcoin address'): void {
  fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
  const dialog = screen.getByRole('dialog', { name: 'Enter address' });
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value: text } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
}

// A camera that reads one code per frame, as in the scan cases of passkey-transfer.test.tsx.
function withCamera(codes: string[]): { frame: () => Promise<void>; restore: () => void } {
  const previousDetector = Object.getOwnPropertyDescriptor(globalThis, 'BarcodeDetector');
  const previousDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  const previousRaf = window.requestAnimationFrame;
  const previousCancel = window.cancelAnimationFrame;
  const detect = jest.fn(() => Promise.resolve(codes.length > 0 ? [{ rawValue: codes.shift() as string }] : []));
  let nextFrame: FrameRequestCallback | undefined;
  class Detector {
    detect = detect;
  }
  Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [{ stop: jest.fn() }] }) },
  });
  window.requestAnimationFrame = jest.fn((callback: FrameRequestCallback) => {
    nextFrame = callback;
    return 7;
  });
  window.cancelAnimationFrame = jest.fn();
  return {
    frame: async () => {
      await act(async () => nextFrame?.(0));
    },
    restore: () => {
      if (previousDetector) Object.defineProperty(globalThis, 'BarcodeDetector', previousDetector);
      else Reflect.deleteProperty(globalThis, 'BarcodeDetector');
      if (previousDevices) Object.defineProperty(navigator, 'mediaDevices', previousDevices);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
      window.requestAnimationFrame = previousRaf;
      window.cancelAnimationFrame = previousCancel;
    },
  };
}

function withClipboard(text: string): () => void {
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { readText: jest.fn().mockResolvedValue(text) },
  });
  return () => {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous);
    else Reflect.deleteProperty(navigator, 'clipboard');
  };
}

describe('send page without the destination check (feature off in wallet-api)', () => {
  it('takes the Bitcoin recipient as the field reads it and asks wallet-api nothing', async () => {
    const raw = `bitcoin:${VALID_ADDR}?amount=0.0001`;
    const { send } = await renderPanel();

    typeDestination(raw);

    // The amount page at once, with the bare address and the amount of the URI as the recipient field reads them
    // (recipientOf), and no note that wallet-api read the amount: wallet-api was not asked.
    expect(await screen.findByText(shortMiddle(VALID_ADDR))).toBeInTheDocument();
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('10000');
    expect(screen.queryByTestId('passkey-send-amount-from-code')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-send-checking')).not.toBeInTheDocument();

    send.mockReturnValue(new Promise(() => undefined));
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        { destination: VALID_ADDR, amount: '15000', feeRate: 'fast' },
        expect.any(Function),
      ),
    );
  });

  it('keeps the texts that name Bitcoin', async () => {
    const camera = withCamera([]);
    const restoreClipboard = withClipboard('   ');
    try {
      await renderPanel();
      await waitFor(() => expect(screen.getByText('Point the camera at a Bitcoin QR code')).toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      const notice = await screen.findByTestId('passkey-send-paste-invalid');
      expect(notice).toHaveTextContent('No Bitcoin address to paste');
      expect(notice).toHaveTextContent('Copy a Bitcoin address first, or enter it by hand.');
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      const dialog = screen.getByRole('dialog', { name: 'Enter address' });
      expect(within(dialog).getByLabelText('Bitcoin address')).toBeInTheDocument();
      expect(within(dialog).getByText('Starts with bcrt1.')).toBeInTheDocument();
    } finally {
      camera.restore();
      restoreClipboard();
    }
  });

  it('shows a Lightning payment view only with the destination check', async () => {
    // Without the check nothing can name the Spark family: the view is never asked for, and the field refuses an
    // invoice as no Bitcoin recipient.
    const lightning = jest.fn(lightningView);
    await renderPanel({ lightning });

    typeDestination(INVOICE, 'Address or invoice');

    expect(lightning).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Enter address' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
  });
});

describe('send page with the destination check', () => {
  it('asks wallet-api about the typed text and pays a Bitcoin answer with its normalized address', async () => {
    const answer = deferred<WalletDestination>();
    const checkDestination: Check = jest.fn(() => answer.promise);
    const { send } = await renderPanel({ checkDestination });

    typeDestination(`  BITCOIN:${ADDR.toUpperCase()}  `);

    // The text goes to wallet-api as typed (trimmed by the field, as before); meanwhile nothing else can be entered.
    expect(checkDestination).toHaveBeenCalledTimes(1);
    expect(checkDestination).toHaveBeenCalledWith(`BITCOIN:${ADDR.toUpperCase()}`);
    expect(screen.getByTestId('passkey-send-checking')).toHaveTextContent(DESTINATION_CHECKING);
    expect(screen.getByRole('button', { name: 'Paste' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enter' })).toBeDisabled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();

    await act(async () => answer.resolve(bitcoin()));

    expect(screen.getByText(shortMiddle(ADDR))).toBeInTheDocument();
    expect(screen.getByLabelText('Amount (sats)')).toHaveValue('');
    expect(screen.queryByTestId('passkey-send-amount-from-code')).not.toBeInTheDocument();
    send.mockReturnValue(new Promise(() => undefined));
    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '15000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({ destination: ADDR, amount: '15000', feeRate: 'fast' }, expect.any(Function)),
    );
  });

  // Finding #1 of the security review: the on-chain fallback of a BIP-21 code takes the device's own address and
  // amount, and an answer that names another one than the code is refused.
  it("pays the device's own read of the code and refuses an answer that names another destination", async () => {
    mockBind.mockReturnValueOnce({ paid: { kind: 'bitcoinAddress', address: ADDR }, uriAmountSats: 7000 });
    const checkDestination: Check = jest.fn().mockResolvedValueOnce(bitcoin());
    const { send } = await renderPanel({ checkDestination, network: 'regtest' });
    typeDestination(`bitcoin:${ADDR}?amount=0.00007`);
    expect(await screen.findByLabelText('Amount (sats)')).toHaveValue('7000');
    expect(mockBind).toHaveBeenCalledWith(`bitcoin:${ADDR}?amount=0.00007`, bitcoin(), 'regtest');
    send.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({ destination: ADDR, amount: '7000', feeRate: 'fast' }, expect.any(Function)),
    );
  });

  it('refuses an answer that does not name the scanned destination, and offers no payment', async () => {
    mockBind.mockImplementation(() => {
      throw Object.assign(new Error('mismatch'), { code: 'spark-destination-mismatch' });
    });
    const checkDestination: Check = jest.fn().mockResolvedValue(bitcoin());
    const { send } = await renderPanel({ checkDestination });
    typeDestination(ADDR);
    expect(
      await screen.findByText(
        'The server named another destination than the code you scanned. Nothing was paid. Please scan the code again.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it('prefills the amount wallet-api read from the code and says where it comes from, until the user changes it', async () => {
    const checkDestination: Check = jest.fn().mockResolvedValue(bitcoin({ amountSats: 10000 }));
    const { send } = await renderPanel({ checkDestination });

    typeDestination(`bitcoin:${ADDR}?amount=0.0001`);
    const amount = await screen.findByLabelText('Amount (sats)');

    expect(amount).toHaveValue('10000');
    expect(screen.getByTestId('passkey-send-amount-from-code')).toHaveTextContent(AMOUNT_FROM_CODE);
    send.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({ destination: ADDR, amount: '10000', feeRate: 'fast' }, expect.any(Function)),
    );
  });

  it('drops the note once the amount is edited or everything is sent', async () => {
    const checkDestination: Check = jest.fn().mockResolvedValue(bitcoin({ amountSats: 10000 }));
    await renderPanel({ checkDestination });
    typeDestination(ADDR);
    await screen.findByTestId('passkey-send-amount-from-code');

    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    expect(screen.queryByTestId('passkey-send-amount-from-code')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    expect(screen.getByTestId('passkey-send-amount-from-code')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Amount (sats)'), { target: { value: '12000' } });
    expect(screen.queryByTestId('passkey-send-amount-from-code')).not.toBeInTheDocument();
  });

  it('replaces "send everything" by the amount of the next code, and keeps a typed amount for a code without one', async () => {
    const checkDestination = jest
      .fn<ReturnType<Check>, Parameters<Check>>()
      .mockResolvedValueOnce(bitcoin())
      .mockResolvedValueOnce(bitcoin({ amountSats: 777 }))
      .mockResolvedValueOnce(bitcoin());
    await renderPanel({ checkDestination });

    typeDestination(ADDR);
    await screen.findByLabelText('Amount (sats)');
    fireEvent.click(screen.getByRole('button', { name: 'Send everything' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    typeDestination('second');
    expect(await screen.findByLabelText('Amount (sats)')).toHaveValue('777');

    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    typeDestination('third');
    // No amount in the third answer: the field keeps what it held and no longer says it comes from the code.
    expect(await screen.findByLabelText('Amount (sats)')).toHaveValue('777');
    expect(screen.queryByTestId('passkey-send-amount-from-code')).not.toBeInTheDocument();
  });

  it("shows wallet-api's sentence for a refused destination, never its code, and lets the user try another text", async () => {
    const checkDestination = jest
      .fn<ReturnType<Check>, Parameters<Check>>()
      .mockRejectedValueOnce(refusal('DestinationUnrecognized', 'This is neither an address nor an invoice.'))
      .mockResolvedValueOnce(bitcoin());
    await renderPanel({ checkDestination });

    typeDestination('hello');
    const notice = await screen.findByTestId('passkey-send-destination-error');

    expect(notice).toHaveTextContent(DESTINATION_REFUSED);
    expect(notice).toHaveTextContent('This is neither an address nor an invoice.');
    expect(notice).not.toHaveTextContent('DestinationUnrecognized');
    expect(screen.queryByTestId('passkey-send-checking')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();

    typeDestination(ADDR);
    // The earlier refusal does not stay beside the new check.
    expect(screen.queryByTestId('passkey-send-destination-error')).not.toBeInTheDocument();
    expect(await screen.findByLabelText('Amount (sats)')).toBeInTheDocument();
  });

  it.each([
    ['a rate limit', refusal('DestinationRateLimited', 'Too many checks. Please wait a moment.', 429)],
    ['an expired invoice', refusal('DestinationExpired', 'This invoice has expired. Ask for a new one.')],
    ['another network', refusal('DestinationOtherNetwork', 'This destination belongs to another network.')],
    ['an unsupported destination', refusal('DestinationUnsupported', 'This wallet cannot pay this destination.')],
  ])('shows the sentence of %s as wallet-api sent it', async (_name, error) => {
    await renderPanel({ checkDestination: jest.fn().mockRejectedValue(error) });
    typeDestination('text');

    const notice = await screen.findByTestId('passkey-send-destination-error');
    expect(notice).toHaveTextContent((error as unknown as { userMessage: string }).userMessage);
    expect(notice).not.toHaveTextContent((error as unknown as { code: string }).code);
  });

  it("shows the wallet's sentence for the code of an answer of wallet-api without one", async () => {
    const error = Object.assign(new Error('WalletFeatureDisabled'), { statusCode: 403, code: 'WalletFeatureDisabled' });
    await renderPanel({ checkDestination: jest.fn().mockRejectedValue(error) });
    typeDestination('text');

    const notice = await screen.findByTestId('passkey-send-destination-error');
    expect(notice).toHaveTextContent('This part of the wallet is not available right now. Please try again later.');
    expect(notice).not.toHaveTextContent('WalletFeatureDisabled');
  });

  it('hands a Spark answer to the Lightning view and comes back to the camera from it', async () => {
    const checkDestination: Check = jest.fn().mockResolvedValue(invoice);
    const lightning = jest.fn(lightningView);
    const scrollRef = { current: document.createElement('div') };
    const { send } = await renderPanel({ checkDestination, lightning, scrollRef });

    typeDestination(INVOICE, 'Address or invoice');
    const view = await screen.findByTestId('lightning-view');

    expect(view).toHaveAttribute('data-destination', INVOICE);
    expect(lightning).toHaveBeenLastCalledWith(invoice, expect.any(Function));
    const stage = screen.getByTestId('passkey-send-lightning');
    expect(stage).toContainElement(view);
    // The page scrolls: no frame of the send steps sets a height, which would cut off a payment longer than the screen.
    expect(stage).not.toHaveAttribute('style');
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Back to scan' }));
    expect(screen.queryByTestId('lightning-view')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
  });

  // The six inputs of the one send field (BOLT11, Lightning address, LNURL-pay, OpenCryptoPay link, BIP-21 with
  // lightning=, Spark address) are classified by wallet-api alone (its destination check, test/destination of
  // wallet-api); the page follows the family of the answer. Every Spark answer goes to the Lightning view unchanged.
  it.each<[string, string, WalletDestination]>([
    ['a BOLT11 invoice', INVOICE, invoice],
    [
      'a Lightning address',
      'bob@api.dfx.swiss',
      {
        kind: 'lightningAddress',
        family: 'spark',
        normalized: 'https://api.dfx.swiss/.well-known/lnurlp/bob',
        address: 'bob@api.dfx.swiss',
      },
    ],
    [
      'an LNURL-pay',
      'LNURL1DP68GURN8GHJ7',
      { kind: 'lnurlPay', family: 'spark', normalized: 'https://api.dfx.swiss/v1/lnurlp/pl_1' },
    ],
    [
      'an OpenCryptoPay link',
      'https://app.dfx.swiss/pl?lightning=LNURL1DP68GURN8GHJ7',
      { kind: 'lnurlPay', family: 'spark', normalized: 'https://api.dfx.swiss/v1/lnurlp/pl_1' },
    ],
    [
      'a BIP-21 URI with lightning=',
      `bitcoin:${ADDR}?amount=0.0001&lightning=LNURL1DP68GURN8GHJ7`,
      {
        kind: 'lnurlPay',
        family: 'spark',
        normalized: 'https://api.dfx.swiss/v1/lnurlp/pl_1',
        amountSats: 10000,
        amountSource: 'uri',
      },
    ],
    ['a Spark address', 'sparkrt1pexample', { kind: 'sparkAddress', family: 'spark', normalized: 'sparkrt1pexample' }],
  ])('hands %s to the Lightning view as wallet-api answered it', async (_name, input, answer) => {
    const checkDestination: Check = jest.fn().mockResolvedValue(answer);
    const lightning = jest.fn(lightningView);
    const { send } = await renderPanel({ checkDestination, lightning });

    typeDestination(input, 'Address or invoice');
    await screen.findByTestId('lightning-view');

    expect(checkDestination).toHaveBeenCalledWith(input);
    expect(lightning).toHaveBeenLastCalledWith(answer, expect.any(Function));
    expect(screen.queryByTestId('passkey-send-on-chain')).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  // OpenCryptoPay: the view is there only while wallet-api's feature is on (passkey-desk.test.tsx).
  describe('an OpenCryptoPay link', () => {
    const LINK = 'https://api.dfx.swiss/v1/lnurlp/pl_1';
    const link = (family: 'spark' | 'bitcoin') =>
      ({ kind: 'lnurlPay', family, normalized: LINK, resolver: 'service', openCryptoPay: true }) as WalletDestination;
    const openCryptoPay: NonNullable<Panel['openCryptoPay']> = ({ input, receiver, destination }, back) => (
      <div data-testid="ocp-view" data-input={input} data-receiver={receiver} data-family={destination.family}>
        <button type="button" onClick={back}>
          Back to scan
        </button>
      </div>
    );

    it.each(['spark', 'bitcoin'] as const)('opens its view for the family %s and comes back', async (family) => {
      const onFit = jest.fn();
      const checkDestination: Check = jest.fn().mockResolvedValue(link(family));
      await renderPanel({
        checkDestination,
        openCryptoPay,
        onFit,
        scrollRef: { current: document.createElement('div') },
      });
      typeDestination('lightning:LNURL1TEST');
      const view = await screen.findByTestId('ocp-view');
      // The page scrolls, as for a Lightning payment: no frame of the send steps sets a height.
      const stage = screen.getByTestId('passkey-send-ocp');
      expect(stage).toContainElement(view);
      expect(stage).not.toHaveAttribute('style');
      expect(view).toHaveAttribute('data-input', 'lightning:LNURL1TEST');
      expect(view).toHaveAttribute('data-receiver', LINK);
      expect(view).toHaveAttribute('data-family', family);
      expect(onFit).not.toHaveBeenCalledWith(true);
      fireEvent.click(screen.getByRole('button', { name: 'Back to scan' }));
      expect(screen.queryByTestId('ocp-view')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Paste' })).toBeInTheDocument();
    });

    it('is paid over Lightning as any payment link without the view', async () => {
      const checkDestination: Check = jest.fn().mockResolvedValue(link('spark'));
      await renderPanel({ checkDestination, lightning: lightningView });
      typeDestination('lightning:LNURL1TEST', 'Address or invoice');
      expect(await screen.findByTestId('lightning-view')).toBeInTheDocument();
    });

    it('keeps the way of every other payment link while the view is there', async () => {
      const checkDestination: Check = jest.fn().mockResolvedValue({ ...link('spark'), openCryptoPay: undefined });
      await renderPanel({ checkDestination, lightning: lightningView, openCryptoPay });
      typeDestination('lightning:LNURL1TEST', 'Address or invoice');
      expect(await screen.findByTestId('lightning-view')).toBeInTheDocument();
      expect(screen.queryByTestId('ocp-view')).not.toBeInTheDocument();
    });
  });

  it('labels a plain Bitcoin address as on-chain while the wallet also pays Lightning', async () => {
    const checkDestination: Check = jest.fn().mockResolvedValue(bitcoin());
    const lightning = jest.fn(lightningView);
    await renderPanel({ checkDestination, lightning });

    typeDestination(ADDR, 'Address or invoice');
    await screen.findByLabelText('Amount (sats)');

    expect(screen.getByTestId('passkey-send-on-chain')).toHaveTextContent(`${SEND_ON_CHAIN} ${SEND_ON_CHAIN_HINT}`);
    expect(lightning).not.toHaveBeenCalled();
  });

  // Owner decision of 2026-12-17: the Bitcoin address of a code whose Lightning part cannot be paid is never paid
  // silently. wallet-api answers it as the on-chain `fallback` with the reason; the amount step and "Check the payment"
  // say that it goes on-chain, not over Lightning, and the review shows the on-chain fee the user confirms.
  it.each<[SendFallbackReason | string, string]>([
    ['expired', SEND_FALLBACK_REASONS.expired],
    ['otherNetwork', SEND_FALLBACK_REASONS.otherNetwork],
    ['hostNotAllowed', SEND_FALLBACK_REASONS.hostNotAllowed],
    ['unsupported', SEND_FALLBACK_REASONS.unsupported],
    ['unrecognized', SEND_FALLBACK_REASONS.unrecognized],
    ['somethingNew', SEND_FALLBACK_REASONS.unsupported],
  ])(
    'labels the on-chain fallback of a code whose Lightning part is not paid (%s), up to the confirmation',
    async (reason, sentence) => {
      const checkDestination: Check = jest
        .fn()
        .mockResolvedValue(bitcoin({ amountSats: 10000, fallback: { from: 'lightning', reason } } as never));
      const lightning = jest.fn(lightningView);
      const review = { destination: ADDR, amount: 10000, fee: 141, feeRate: 4, change: 1 };
      const send = jest.fn(async (_input: unknown, confirm: (r: unknown) => Promise<boolean>) => {
        await confirm(review);
        return { txid: 'a'.repeat(64) };
      });
      await renderPanel({ checkDestination, lightning, send } as never);

      typeDestination(`bitcoin:${ADDR}?amount=0.0001&lightning=lnurl1x`, 'Address or invoice');
      const notice = await screen.findByTestId('passkey-send-fallback');
      expect(notice).toHaveAttribute(
        'data-reason',
        SEND_FALLBACK_REASONS[reason as SendFallbackReason] ? reason : 'unsupported',
      );
      expect(notice).toHaveTextContent(SEND_FALLBACK_TITLE);
      expect(notice).toHaveTextContent(sentence);
      expect(notice).toHaveTextContent(SEND_FALLBACK_HINT);
      // The fallback replaces the plain on-chain label: one clear sentence, not two.
      expect(screen.queryByTestId('passkey-send-on-chain')).not.toBeInTheDocument();
      expect(lightning).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      const reviewed = await screen.findByTestId('passkey-send-review');
      expect(within(reviewed).getByTestId('passkey-send-review-fallback')).toHaveTextContent(
        `${SEND_FALLBACK_TITLE} ${sentence}`,
      );
      // The on-chain fee is on the confirmation the user gives.
      expect(reviewed).toHaveTextContent('141 sats');
    },
  );

  it('shows no fallback for an address without one, and drops it with the next code', async () => {
    const checkDestination = jest
      .fn<ReturnType<Check>, Parameters<Check>>()
      .mockResolvedValueOnce(bitcoin({ fallback: { from: 'lightning', reason: 'expired' } } as never))
      .mockResolvedValueOnce(bitcoin())
      .mockResolvedValueOnce(bitcoin({ fallback: { from: 'other', reason: 'expired' } } as never));
    await renderPanel({ checkDestination, lightning: lightningView });

    typeDestination(ADDR, 'Address or invoice');
    expect(await screen.findByTestId('passkey-send-fallback')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    typeDestination('second', 'Address or invoice');
    await screen.findByLabelText('Amount (sats)');
    expect(screen.queryByTestId('passkey-send-fallback')).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-send-on-chain')).toBeInTheDocument();
    // A fallback of anything but the Lightning part is no fallback this app knows.
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    typeDestination('third', 'Address or invoice');
    await screen.findByLabelText('Amount (sats)');
    expect(screen.queryByTestId('passkey-send-fallback')).not.toBeInTheDocument();
  });

  it('needs no on-chain label in a wallet without Lightning, where every payment is on-chain', async () => {
    const checkDestination: Check = jest.fn().mockResolvedValue(bitcoin());
    await renderPanel({ checkDestination });

    typeDestination(ADDR);
    await screen.findByLabelText('Amount (sats)');

    expect(screen.queryByTestId('passkey-send-on-chain')).not.toBeInTheDocument();
  });

  it('shows a Spark answer as unsupported while the wallet has no Lightning, and tries nothing', async () => {
    const checkDestination: Check = jest.fn().mockResolvedValue(invoice);
    const { send } = await renderPanel({ checkDestination });

    typeDestination(INVOICE);
    const notice = await screen.findByTestId('passkey-send-destination-error');

    expect(notice).toHaveTextContent(DESTINATION_UNSUPPORTED);
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it('shows a family this app does not know as unsupported, also with Lightning', async () => {
    const checkDestination: Check = jest
      .fn()
      .mockResolvedValue({ kind: 'onchainEvm', family: 'evm', normalized: '0x1' });
    const lightning = jest.fn(lightningView);
    await renderPanel({ checkDestination, lightning });

    typeDestination('0x1', 'Address or invoice');

    expect(await screen.findByTestId('passkey-send-destination-error')).toHaveTextContent(DESTINATION_UNSUPPORTED);
    expect(lightning).not.toHaveBeenCalled();
  });

  it('names no family in its texts while both can be paid', async () => {
    const camera = withCamera([]);
    const restoreClipboard = withClipboard('   ');
    try {
      await renderPanel({ checkDestination: jest.fn(), lightning: lightningView });
      await waitFor(() => expect(screen.getByText('Point the camera at a QR code')).toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      const notice = await screen.findByTestId('passkey-send-paste-invalid');
      expect(notice).toHaveTextContent('Nothing to paste');
      expect(notice).toHaveTextContent('Copy an address or an invoice first, or enter it by hand.');
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      const dialog = screen.getByRole('dialog', { name: 'Enter address' });
      expect(within(dialog).getByLabelText('Address or invoice')).toBeInTheDocument();
      expect(within(dialog).queryByText('Starts with bcrt1.')).not.toBeInTheDocument();
    } finally {
      camera.restore();
      restoreClipboard();
    }
  });

  it('asks wallet-api about a scanned and about a pasted text as well', async () => {
    const camera = withCamera(['lightning:scanned']);
    const restoreClipboard = withClipboard('  pasted text  ');
    const checkDestination = jest
      .fn<ReturnType<Check>, Parameters<Check>>()
      .mockRejectedValueOnce(refusal('DestinationUnrecognized', 'Not recognised.'))
      .mockResolvedValueOnce(bitcoin());
    try {
      await renderPanel({ checkDestination });
      await waitFor(() => expect(checkDestination).toHaveBeenCalledWith('lightning:scanned'));
      expect(await screen.findByTestId('passkey-send-destination-error')).toHaveTextContent('Not recognised.');
      // The refused scan starts the camera again.
      await waitFor(() => expect(screen.getByTestId('passkey-send-scan')).toBeInTheDocument());

      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      await waitFor(() => expect(checkDestination).toHaveBeenLastCalledWith('pasted text'));
      expect(await screen.findByLabelText('Amount (sats)')).toBeInTheDocument();
    } finally {
      camera.restore();
      restoreClipboard();
    }
  });

  it('ignores the answer to a text the page no longer waits for', async () => {
    const answer = deferred<WalletDestination>();
    const failure = deferred<WalletDestination>();
    const first = await renderPanel({ checkDestination: () => answer.promise });
    typeDestination(ADDR);
    first.unmount();
    await act(async () => answer.resolve(bitcoin()));

    const second = await renderPanel({ checkDestination: () => failure.promise });
    typeDestination(ADDR);
    second.unmount();
    await act(async () => failure.reject(refusal('DestinationUnrecognized', 'late')));

    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    expect(screen.queryByText('late')).not.toBeInTheDocument();
  });
});

describe('send page that continues a Lightning payment', () => {
  it('opens on the Lightning view without a destination and without starting the camera', async () => {
    const camera = withCamera([]);
    try {
      const lightning = jest.fn((destination: WalletDestination | undefined, back: () => void): ReactNode =>
        lightningView(destination, back),
      );
      await renderPanel({ checkDestination: jest.fn(), lightning, lightningResume: true });

      expect(screen.getByTestId('lightning-view')).toHaveAttribute('data-destination', 'kept');
      expect(lightning).toHaveBeenLastCalledWith(undefined, expect.any(Function));
      expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();

      // Back from it is the camera page.
      fireEvent.click(screen.getByRole('button', { name: 'Back to scan' }));
      await waitFor(() => expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('lightning-view')).not.toBeInTheDocument();
    } finally {
      camera.restore();
    }
  });

  it('opens on the camera when the wallet has no Lightning view', async () => {
    await renderPanel({ lightningResume: true });

    expect(screen.queryByTestId('passkey-send-lightning')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
  });

  it('opens the Lightning view once it is there, when the page was opened for the unfinished payments before the wallet knew its configuration', async () => {
    const lightning = jest.fn((destination: WalletDestination | undefined, back: () => void): ReactNode =>
      lightningView(destination, back),
    );
    const view = await renderPanel({ checkDestination: jest.fn(), lightningResume: true });
    expect(screen.queryByTestId('lightning-view')).not.toBeInTheDocument();

    await rerenderPanel(view, { checkDestination: jest.fn(), lightning, lightningResume: true });
    expect(screen.getByTestId('lightning-view')).toHaveAttribute('data-destination', 'kept');

    // Once: Back leads to the camera page, and a new render does not open the view again.
    fireEvent.click(screen.getByRole('button', { name: 'Back to scan' }));
    await rerenderPanel(view, {
      checkDestination: jest.fn(),
      lightning: (d, b) => lightningView(d, b),
      lightningResume: true,
    });
    expect(screen.queryByTestId('lightning-view')).not.toBeInTheDocument();
  });

  it('does not leave a step of a Bitcoin payment for the unfinished payments', async () => {
    const lightning = (destination: WalletDestination | undefined, back: () => void): ReactNode =>
      lightningView(destination, back);
    const view = await renderPanel({ checkDestination: () => Promise.resolve(bitcoin()), lightningResume: true });
    typeDestination(ADDR);
    expect(await screen.findByLabelText('Amount (sats)')).toBeInTheDocument();

    await rerenderPanel(view, { checkDestination: () => Promise.resolve(bitcoin()), lightning, lightningResume: true });
    expect(screen.queryByTestId('lightning-view')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Amount (sats)')).toBeInTheDocument();
  });

  const openHint = (show: () => void): ReactNode => (
    <button type="button" onClick={show}>
      Unfinished payment
    </button>
  );

  it('shows the hint of an unfinished Lightning payment on the camera page and opens the Lightning view without a destination from it', async () => {
    const camera = withCamera([]);
    try {
      const lightning = jest.fn((destination: WalletDestination | undefined, back: () => void): ReactNode =>
        lightningView(destination, back),
      );
      await renderPanel({ checkDestination: jest.fn(), lightning, lightningOpen: openHint });
      await waitFor(() => expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('lightning-view')).not.toBeInTheDocument();
      // The hint is one of the notices of the camera page, not a tile.
      expect(
        within(screen.getByTestId('passkey-send-scan-notice')).getByRole('button', { name: 'Unfinished payment' }),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Unfinished payment' }));

      expect(screen.getByTestId('lightning-view')).toHaveAttribute('data-destination', 'kept');
      expect(lightning).toHaveBeenLastCalledWith(undefined, expect.any(Function));
      // The camera page is gone with its hint.
      expect(screen.queryByRole('button', { name: 'Unfinished payment' })).not.toBeInTheDocument();
    } finally {
      camera.restore();
    }
  });

  it('lets a destination check that is still on its way change nothing once the hint was followed', async () => {
    const answer = deferred<WalletDestination>();
    const lightning = jest.fn((destination: WalletDestination | undefined, back: () => void): ReactNode =>
      lightningView(destination, back),
    );
    await renderPanel({ checkDestination: () => answer.promise, lightning, lightningOpen: openHint });
    typeDestination(ADDR, 'Address or invoice');
    expect(screen.getByTestId('passkey-send-checking')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Unfinished payment' }));
    await act(async () => answer.resolve(bitcoin()));

    expect(screen.getByTestId('lightning-view')).toHaveAttribute('data-destination', 'kept');
    expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
  });

  it('shows no such hint in a wallet without a Lightning view', async () => {
    await renderPanel({ lightningOpen: openHint });

    expect(screen.queryByRole('button', { name: 'Unfinished payment' })).not.toBeInTheDocument();
  });

  // A Bitcoin payment that may have been sent stays on Send. Lightning spends none of its coins and stays reachable.
  describe('with a kept Bitcoin payment that may have been sent', () => {
    const progress = {
      status: 'failed',
      input: { destination: ADDR, amount: '15000', feeRate: 'normal' },
      review: { destination: ADDR, amount: 15000, fee: 282, feeRate: 2, change: 1 },
      error: 'The payment may have been sent.',
      failure: Object.assign(new Error('no answer'), { code: 'submit-unknown', prepared: {}, signed: {} }),
    } as unknown as NonNullable<Panel['progress']>;
    const answers = (answer: WalletDestination): Check => jest.fn().mockResolvedValue(answer);
    const kept = (extra: Partial<Panel> = {}): Partial<Panel> => ({
      progress,
      resubmit: jest.fn(),
      checkDestination: answers(invoice),
      lightning: lightningView,
      ...extra,
    });
    const expectKept = () => {
      expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
      expect(screen.queryByTestId('lightning-view')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    };
    const back = () => fireEvent.click(screen.getByRole('button', { name: 'Back to scan' }));
    const payWithLightning = () => fireEvent.click(screen.getByRole('button', { name: PAY_WITH_LIGHTNING }));

    it('pays an invoice from the kept payment and comes back to it', async () => {
      const { send } = await renderPanel(kept());
      expectKept();
      payWithLightning();
      typeDestination(INVOICE, 'Address or invoice');
      expect(await screen.findByTestId('lightning-view')).toHaveAttribute('data-destination', INVOICE);
      back();
      expectKept();
      expect(send).not.toHaveBeenCalled();
    });

    it('reaches the unfinished Lightning payments from the kept payment', async () => {
      await renderPanel(kept({ lightningOpen: openHint }));
      expectKept();
      fireEvent.click(screen.getByRole('button', { name: 'Unfinished payment' }));
      expect(screen.getByTestId('lightning-view')).toHaveAttribute('data-destination', 'kept');
      back();
      expectKept();
    });

    it('opens on the unfinished Lightning payments when they were asked for, with the kept payment behind them', async () => {
      await renderPanel(kept({ lightningResume: true }));
      expect(screen.getByTestId('lightning-view')).toHaveAttribute('data-destination', 'kept');
      back();
      expectKept();
    });

    it('opens them as well once the wallet knows its configuration', async () => {
      const view = await renderPanel(kept({ lightning: undefined, lightningResume: true }));
      expectKept();
      await rerenderPanel(view, kept({ lightningResume: true }));
      expect(screen.getByTestId('lightning-view')).toHaveAttribute('data-destination', 'kept');
      back();
      expectKept();
    });

    it('takes no Bitcoin destination, with and without the destination check', async () => {
      const view = await renderPanel(kept({ checkDestination: answers(bitcoin()) }));
      payWithLightning();
      typeDestination(ADDR, 'Address or invoice');
      expect(await screen.findByTestId('passkey-send-destination-error')).toHaveTextContent(BITCOIN_PAYMENT_KEPT);
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();

      // The destination check was switched off meanwhile.
      await rerenderPanel(view, kept({ checkDestination: undefined }));
      typeDestination(VALID_ADDR, 'Address or invoice');
      expect(await screen.findByTestId('passkey-send-destination-error')).toHaveTextContent(BITCOIN_PAYMENT_KEPT);
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      expect(view.send).not.toHaveBeenCalled();
    });

    // The view of an OpenCryptoPay link offers Bitcoin as well, so the link is paid over Lightning or not at all.
    it('never opens the view of an OpenCryptoPay link, which also pays with Bitcoin', async () => {
      const link = (family: 'spark' | 'bitcoin') =>
        ({
          kind: 'lnurlPay',
          family,
          normalized: 'https://api.dfx.swiss/v1/lnurlp/pl_1',
          resolver: 'service',
          openCryptoPay: true,
        }) as WalletDestination;
      const openCryptoPay = jest.fn(() => <div data-testid="ocp-view" />);
      const view = await renderPanel(kept({ checkDestination: answers(link('bitcoin')), openCryptoPay }));
      payWithLightning();
      typeDestination('lightning:LNURL1TEST', 'Address or invoice');
      expect(await screen.findByTestId('passkey-send-destination-error')).toHaveTextContent(BITCOIN_PAYMENT_KEPT);

      await rerenderPanel(view, kept({ checkDestination: answers(link('spark')), openCryptoPay }));
      typeDestination('lightning:LNURL1TEST', 'Address or invoice');
      expect(await screen.findByTestId('lightning-view')).toBeInTheDocument();
      back();
      expectKept();
      expect(openCryptoPay).not.toHaveBeenCalled();
    });

    it('leads the Back of the page header from the camera to the kept payment, and from there off the page', async () => {
      const onBack = jest.fn();
      render(
        <PasskeyWalletPage title="Send" onBack={onBack}>
          <PasskeySendPanel
            loadFees={async () => FEES}
            send={jest.fn()}
            onDone={jest.fn()}
            onLeave={onBack}
            network="regtest"
            {...kept()}
          />
        </PasskeyWalletPage>,
      );
      await act(async () => undefined);
      payWithLightning();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[0]);
      expectKept();
      expect(onBack).not.toHaveBeenCalled();
      fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[0]);
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    it.each<[string, Partial<Panel>]>([
      ['a Lightning view', { lightning: undefined, lightningOpen: openHint }],
      ['the destination check', { checkDestination: undefined }],
    ])('offers no Lightning payment without %s', async (_name, extra) => {
      await renderPanel(kept(extra));
      expectKept();
      expect(screen.queryByRole('button', { name: PAY_WITH_LIGHTNING })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Unfinished payment' })).not.toBeInTheDocument();
    });
  });
});

describe('send page with the destination check and the amount in BTC (switch walletBtcAmount on)', () => {
  beforeEach(() => {
    FeatureFlags.walletBtcAmount = true;
  });

  it('shows the sats wallet-api read from the code in the unit of the field and sends the same sats', async () => {
    const checkDestination: Check = jest.fn().mockResolvedValue(bitcoin({ amountSats: 10000 }));
    const { send } = await renderPanel({ checkDestination });

    typeDestination(`bitcoin:${ADDR}?amount=0.0001`);
    const amount = await screen.findByLabelText('Amount (BTC)');

    expect(amount).toHaveValue('0.0001');
    expect(screen.getByTestId('passkey-send-amount-from-code')).toHaveTextContent(AMOUNT_FROM_CODE);
    send.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ destination: ADDR, amount: '10000' }),
        expect.any(Function),
      ),
    );
  });

  it('no longer says that the amount comes from the code once it is changed by hand', async () => {
    const checkDestination: Check = jest.fn().mockResolvedValue(bitcoin({ amountSats: 10000 }));
    await renderPanel({ checkDestination });
    typeDestination(`bitcoin:${ADDR}?amount=0.0001`);
    const amount = await screen.findByLabelText('Amount (BTC)');
    expect(screen.getByTestId('passkey-send-amount-from-code')).toBeInTheDocument();

    fireEvent.change(amount, { target: { value: '0.0002' } });
    expect(screen.queryByTestId('passkey-send-amount-from-code')).not.toBeInTheDocument();
  });
});

// The Back of the page header while the Lightning view shows: the view takes it over (passkey-send-back.ts), so a
// payment it holds open is ended by the view before the camera opens; a view that took nothing over goes back to the
// camera as before.
describe('the page header Back of the Lightning view', () => {
  function TakesBack({ back }: { back: () => void }): JSX.Element {
    useLightningBack(back);
    return <div data-testid="lightning-view">view</div>;
  }

  async function renderInPage(lightning: Lightning): Promise<void> {
    const checkDestination: Check = jest.fn().mockResolvedValue(invoice);
    render(
      <PasskeyWalletPage title="Send" onBack={jest.fn()}>
        <PasskeySendPanel
          loadFees={async () => FEES}
          send={jest.fn()}
          onDone={jest.fn()}
          network="regtest"
          checkDestination={checkDestination}
          lightning={lightning}
        />
      </PasskeyWalletPage>,
    );
    await act(async () => undefined);
    typeDestination(INVOICE, 'Address or invoice');
    await screen.findByTestId('lightning-view');
  }

  function headerBack(): void {
    fireEvent.click(screen.getAllByRole('button', { name: 'Back' })[0]);
  }

  it('runs the Back of the view, which decides when the camera opens', async () => {
    const viewBack = jest.fn();
    await renderInPage(() => <TakesBack back={viewBack} />);

    headerBack();

    expect(viewBack).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('lightning-view')).toBeInTheDocument();
  });

  it('goes back to the camera when the view took nothing over', async () => {
    await renderInPage((destination, back) => lightningView(destination, back));

    headerBack();

    await waitFor(() => expect(screen.queryByTestId('lightning-view')).not.toBeInTheDocument());
  });
});
