jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text, locale: 'en' }),
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn(), isCopying: false }) }));
jest.mock('../components/payment/qr-code', () => ({ QrBasic: () => null }));
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));
jest.mock('jsqr', () => ({ __esModule: true, default: jest.fn(() => null) }));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PasskeyRecipientCapture, SEND_RECIPIENT_TEXTS } from '../components/home/wallet/passkey-transfer';
import { ADD_WALLET_TEXTS } from '../components/home/wallet/passkey-wallets-sheet';

// The recipient field of Send as Add wallet uses it: inside a sheet (`contained`), with a field of several lines, the
// texts of a wallet and three tiles. Send's own use (the page, four tiles, the Enter sheet) is tested through
// PasskeySendPanel in passkey-send-scan.test.tsx. The camera and the clipboard are replaced; a green run does not prove a
// real camera.

function descriptors() {
  return {
    detector: Object.getOwnPropertyDescriptor(globalThis, 'BarcodeDetector'),
    devices: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices'),
    clipboard: Object.getOwnPropertyDescriptor(navigator, 'clipboard'),
    raf: window.requestAnimationFrame,
    cancel: window.cancelAnimationFrame,
  };
}

function restore(previous: ReturnType<typeof descriptors>): void {
  if (previous.detector) Object.defineProperty(globalThis, 'BarcodeDetector', previous.detector);
  else Reflect.deleteProperty(globalThis, 'BarcodeDetector');
  if (previous.devices) Object.defineProperty(navigator, 'mediaDevices', previous.devices);
  else Reflect.deleteProperty(navigator, 'mediaDevices');
  if (previous.clipboard) Object.defineProperty(navigator, 'clipboard', previous.clipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
  window.requestAnimationFrame = previous.raf;
  window.cancelAnimationFrame = previous.cancel;
}

function field(onSelect = jest.fn()) {
  return render(
    <PasskeyRecipientCapture
      contained
      multiline
      texts={ADD_WALLET_TEXTS}
      tileColumns={3}
      onSelect={onSelect}
      tiles={<button type="button">Choose type</button>}
    />,
  );
}

describe('the recipient field inside a sheet (Add wallet)', () => {
  let previous: ReturnType<typeof descriptors>;
  beforeEach(() => {
    previous = descriptors();
  });
  afterEach(() => restore(previous));

  it('gives the camera its own height and shows three tiles with the texts of a wallet', async () => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    field();
    expect(await screen.findByRole('status')).toHaveTextContent('QR scanning is not available in this browser.');
    const surface = screen.getByTestId('passkey-send-camera');
    expect(surface).toHaveClass('passkey-camera-surface', 'h-[min(560px,70dvh)]');
    const tiles = screen.getByRole('button', { name: 'Paste' }).parentElement as HTMLElement;
    expect(tiles).toHaveClass('grid-cols-3');
    expect(tiles).not.toHaveClass('grid-cols-4');
    expect(screen.getByRole('button', { name: 'Choose type' })).toBeInTheDocument();
  });

  it.each([
    [false, 'QR scanning needs a secure connection (HTTPS). Paste or enter the wallet instead.'],
    [undefined, 'QR scanning is not available in this browser.'],
  ])('names the wallet when the page cannot scan (secure context %s)', async (secure, text) => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    const context = Object.getOwnPropertyDescriptor(globalThis, 'isSecureContext');
    Object.defineProperty(globalThis, 'isSecureContext', { configurable: true, value: secure });
    try {
      field();
      expect(await screen.findByRole('status')).toHaveTextContent(text);
    } finally {
      if (context) Object.defineProperty(globalThis, 'isSecureContext', context);
      else Reflect.deleteProperty(globalThis, 'isSecureContext');
    }
  });

  it('names the wallet when no camera is found or the camera is not allowed', async () => {
    const getUserMedia = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('none'), { name: 'NotFoundError' }))
      .mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    const first = field();
    expect(await screen.findByRole('status')).toHaveTextContent(
      'No camera was found. Paste or enter the wallet instead.',
    );
    first.unmount();
    field();
    expect(await screen.findByText('Camera access is off')).toBeInTheDocument();
    expect(
      screen.getByText('Allow the camera to scan a QR code, or paste or enter the wallet instead.'),
    ).toBeInTheDocument();
  });

  it('hands on a code the camera reads and stops the camera', async () => {
    const stop = jest.fn();
    const detect = jest.fn().mockResolvedValue([{ rawValue: '  bcrt1qread  ' }]);
    class Detector {
      static getSupportedFormats = () => Promise.resolve(['qr_code']);
      detect = detect;
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) },
    });
    window.requestAnimationFrame = jest.fn(() => 1);
    window.cancelAnimationFrame = jest.fn();
    const onSelect = jest.fn();
    field(onSelect);
    expect(await screen.findByText('Point the camera at the QR code of a wallet')).toBeInTheDocument();
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    expect(onSelect.mock.calls[0][0].trim()).toBe('bcrt1qread');
    expect(stop).toHaveBeenCalled();
  });

  it('says that the clipboard is empty in the words of a wallet', async () => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: jest.fn().mockResolvedValue('   ') },
    });
    const onSelect = jest.fn();
    field(onSelect);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Paste' })));
    const notice = screen.getByTestId('passkey-send-paste-invalid');
    expect(notice).toHaveTextContent('Nothing to paste');
    expect(notice).toHaveTextContent('Copy an address, a key or recovery words first, or enter it by hand.');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('shows Enter in place of the camera, with a masked-free field of several lines, and goes back to the camera', async () => {
    const getUserMedia = jest.fn().mockRejectedValue(Object.assign(new Error('none'), { name: 'NotFoundError' }));
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    const onSelect = jest.fn();
    field(onSelect);
    await screen.findByRole('status');
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));

    // No second dialog above the sheet: the field replaces the camera.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-send-camera')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Enter wallet' })).toBeInTheDocument();
    const entry = screen.getByLabelText('Address, key, descriptor or recovery words');
    expect(entry.tagName).toBe('TEXTAREA');
    expect(entry).toHaveFocus();
    expect(entry).toHaveAttribute('autocomplete', 'off');
    expect(entry).toHaveAttribute('spellcheck', 'false');
    expect(entry).toHaveAttribute('data-1p-ignore', 'true');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByTestId('passkey-send-camera')).toBeInTheDocument();
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    fireEvent.change(screen.getByLabelText('Address, key, descriptor or recovery words'), {
      target: { value: '  word one\nword two  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onSelect).toHaveBeenCalledWith('word one\nword two');
  });

  it('keeps a value the host refuses with its reason, at the field of several lines and after a paste', async () => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: jest.fn().mockResolvedValue('refused text') },
    });
    const onSelect = jest.fn();
    const check = (value: string) => (value.startsWith('refused') ? 'This is not a valid Bitcoin address.' : undefined);
    render(<PasskeyRecipientCapture contained multiline texts={ADD_WALLET_TEXTS} onSelect={onSelect} check={check} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Paste' })));
    expect(screen.getByTestId('passkey-send-recipient-invalid')).toHaveTextContent(
      'This is not a valid Bitcoin address.',
    );
    expect(onSelect).not.toHaveBeenCalled();

    // Enter clears the notice; the field says the reason while it is typed and keeps Continue off.
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    expect(screen.queryByTestId('passkey-send-recipient-invalid')).not.toBeInTheDocument();
    const entry = screen.getByLabelText('Address, key, descriptor or recovery words');
    fireEvent.change(entry, { target: { value: 'refused words' } });
    const reason = screen.getByTestId('passkey-send-address-error');
    expect(reason).toHaveAttribute('aria-live', 'polite');
    expect(reason).toHaveTextContent('This is not a valid Bitcoin address.');
    expect(entry).toHaveAttribute('aria-invalid', 'true');
    expect(entry).toHaveAttribute('aria-describedby', 'passkey-send-address-error passkey-send-address-hint');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    fireEvent.change(entry, { target: { value: 'taken words' } });
    expect(reason).toBeEmptyDOMElement();
    expect(reason).toHaveClass('sr-only');
    expect(entry).not.toHaveAttribute('aria-invalid');
    expect(entry).toHaveAttribute('aria-describedby', 'passkey-send-address-hint');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onSelect).toHaveBeenCalledWith('taken words');
  });

  it.each([
    [true, 'passkey-camera-panel', 'passkey-camera-surface'],
    [false, 'passkey-camera-surface', 'passkey-camera-panel'],
  ])('is a panel of its page only where it is inline (%s)', async (inline, kind, other) => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    render(<PasskeyRecipientCapture contained inline={inline} texts={ADD_WALLET_TEXTS} onSelect={jest.fn()} />);
    const surface = await screen.findByTestId('passkey-send-camera');
    expect(surface).toHaveClass(kind, 'h-[min(560px,70dvh)]');
    expect(surface).not.toHaveClass(other);
  });

  it("keeps Send's texts and its Enter sheet without contained", async () => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    render(<PasskeyRecipientCapture onSelect={jest.fn()} />);
    await screen.findByRole('status');
    expect(screen.getByTestId('passkey-send-camera')).not.toHaveClass('h-[min(560px,70dvh)]');
    expect(screen.getByRole('button', { name: 'Paste' }).parentElement).toHaveClass('grid-cols-4');
    fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
    expect(screen.getByRole('dialog', { name: SEND_RECIPIENT_TEXTS.manualTitle })).toBeInTheDocument();
    expect(screen.getByLabelText('Bitcoin address').tagName).toBe('INPUT');
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    // Without a check of the host there is no reason region.
    expect(screen.queryByTestId('passkey-send-address-error')).not.toBeInTheDocument();
  });
});
