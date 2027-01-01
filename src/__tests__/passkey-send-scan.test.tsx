jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn(), isCopying: false }) }));
jest.mock('../components/payment/qr-code', () => ({ QrBasic: () => null }));
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPayment: () => undefined }));
jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  bitcoinOutputScript: jest.requireActual('@dfx.swiss/wallet').bitcoinOutputScript,
}));
jest.mock('jsqr', () => ({ __esModule: true, default: jest.fn(() => null) }));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import jsQR from 'jsqr';
import PasskeyWalletPage from '../components/home/wallet/passkey-wallet-page';
import {
  bindCameraSurface,
  cameraHeaderStyle,
  cameraSurfaceStyle,
  PasskeySendPanel,
  type SendInput,
  type SendProgress,
  type SendReview,
} from '../components/home/wallet/passkey-transfer';
import { FeatureFlags } from '../config/feature-flags';

// The scanner cases reach the amount step in sats only (switch walletBtcAmount off);
// passkey-send-amount-unit.test.tsx covers the amount step with it on.
const btcAmountDefault = FeatureFlags.walletBtcAmount;
beforeAll(() => {
  FeatureFlags.walletBtcAmount = false;
});
afterAll(() => {
  FeatureFlags.walletBtcAmount = btcAmountDefault;
});

const loadFees = () => Promise.resolve({ rates: { fast: 3, normal: 2, slow: 1 } });
const send = jest.fn();
// Valid regtest addresses (P2WPKH and P2TR): the panel checks what is scanned, pasted or entered against the
// wallet's network.
const ADDR = 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202';
const SHORT_ADDR = 'bcrt1qqqqq…qqdku202';
const LATE_ADDR = 'bcrt1pqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqm3usuw';
const LATE_SHORT = 'bcrt1pqqqq…qqm3usuw';

function descriptors() {
  return {
    detector: Object.getOwnPropertyDescriptor(globalThis, 'BarcodeDetector'),
    devices: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices'),
    clipboard: Object.getOwnPropertyDescriptor(navigator, 'clipboard'),
    srcObject: Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject'),
    raf: window.requestAnimationFrame,
    cancel: window.cancelAnimationFrame,
  };
}

// A video with a frame of 640×480 and a canvas whose pixels jsQR (mocked) reads; jsdom has neither.
function withVideoFrame(run: () => Promise<void>): () => Promise<void> {
  return async () => {
    const readyState = jest.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
    const width = jest.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640);
    const height = jest.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(480);
    const getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: jest.fn(),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    } as unknown as RenderingContext);
    try {
      await run();
    } finally {
      readyState.mockRestore();
      width.mockRestore();
      height.mockRestore();
      getContext.mockRestore();
      (jsQR as unknown as jest.Mock).mockReset().mockReturnValue(null);
    }
  };
}

function restore(previous: ReturnType<typeof descriptors>): void {
  if (previous.detector) Object.defineProperty(globalThis, 'BarcodeDetector', previous.detector);
  else Reflect.deleteProperty(globalThis, 'BarcodeDetector');
  if (previous.devices) Object.defineProperty(navigator, 'mediaDevices', previous.devices);
  else Reflect.deleteProperty(navigator, 'mediaDevices');
  if (previous.clipboard) Object.defineProperty(navigator, 'clipboard', previous.clipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
  if (previous.srcObject) Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', previous.srcObject);
  window.requestAnimationFrame = previous.raf;
  window.cancelAnimationFrame = previous.cancel;
}

describe('passkey send camera and paste', () => {
  it('shows the blocked-camera alert and keeps Paste and Enter available without browser support', async () => {
    const previous = descriptors();
    Reflect.deleteProperty(globalThis, 'BarcodeDetector');
    Reflect.deleteProperty(navigator, 'mediaDevices');
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      const unavailable = await screen.findByRole('status');
      expect(unavailable).toHaveTextContent('QR scanning is not available in this browser.');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Allow camera' })).not.toBeInTheDocument();
      const stage = screen.getByTestId('passkey-send-camera').firstElementChild as HTMLElement;
      expect(stage).toHaveClass('overflow-hidden', '[container-type:size]');
      expect(stage).not.toHaveClass('overflow-y-auto');
      expect(screen.getByRole('button', { name: 'Paste' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Contacts' })).toBeDisabled();
    } finally {
      restore(previous);
    }
  });

  it('shows the same usable fallback when camera permission is denied', async () => {
    const previous = descriptors();
    class Detector {
      detect = jest.fn().mockResolvedValue([]);
    }
    const getUserMedia = jest
      .fn()
      .mockRejectedValueOnce(new Error('denied'))
      .mockResolvedValueOnce({ getTracks: () => [{ stop: jest.fn() }] });
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      expect(await screen.findByText('Camera access is off')).toBeInTheDocument();
      expect(
        screen.getByText('Allow the camera to scan a QR code, or paste or enter the address below.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText('QR scanning is not available in this browser.')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-send-radial')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: 'Allow camera' }));
      expect(await screen.findByTestId('passkey-send-scan')).toBeInTheDocument();
      expect(getUserMedia).toHaveBeenCalledTimes(2);
    } finally {
      restore(previous);
    }
  });

  test.each(['media devices', 'getUserMedia'] as const)('falls back when %s support is missing', async (missing) => {
    const previous = descriptors();
    class Detector {
      detect = jest.fn().mockResolvedValue([]);
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    if (missing === 'media devices') Reflect.deleteProperty(navigator, 'mediaDevices');
    else Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {} });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      expect(await screen.findByRole('status')).toHaveTextContent('QR scanning is not available in this browser.');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Allow camera' })).not.toBeInTheDocument();
      expect(screen.queryByText('Camera access is off')).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-send-radial')).not.toBeInTheDocument();
    } finally {
      restore(previous);
    }
  });

  test.each(['resolved play', 'rejected play', 'throwing play'] as const)(
    'starts the camera immediately with %s',
    async (playCase) => {
      const previous = descriptors();
      const stop = jest.fn();
      const play = jest.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => {
        if (playCase === 'throwing play') throw new Error('autoplay');
        return playCase === 'resolved play' ? Promise.resolve() : Promise.reject(new Error('autoplay'));
      });
      class Detector {
        detect = jest.fn().mockResolvedValue([]);
      }
      Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) },
      });
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: jest.fn().mockResolvedValue('   ') },
      });
      window.requestAnimationFrame = jest.fn(() => 7);
      try {
        const view = render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
        const video = await screen.findByTestId('passkey-send-scan');
        const radial = screen.getByTestId('passkey-send-radial');
        expect(video).toBeVisible();
        expect(video).toHaveClass('object-cover', 'z-0');
        expect(radial.compareDocumentPosition(video) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
          Node.DOCUMENT_POSITION_FOLLOWING,
        );
        const finder = screen.getByTestId('passkey-send-finder');
        expect(finder).toHaveClass('top-1/2');
        expect(finder).not.toHaveClass('top-[46%]');
        expect(finder.parentElement).toHaveClass('overflow-hidden');
        expect(finder.parentElement).not.toHaveClass('[@container(max-height:440px)]:!static');
        expect(finder).toHaveStyle({ boxShadow: '0 0 0 999px rgba(0, 0, 0, 0.35)' });
        const hint = screen.getByText('Point the camera at a Bitcoin QR code');
        expect(hint).toHaveClass('bottom-4', 'passkey-camera-hint');
        expect(hint).not.toHaveClass('top-0');
        fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
        const notice = await screen.findByRole('alert');
        expect(notice).toHaveTextContent('No Bitcoin address to paste');
        expect(notice).toHaveTextContent('Copy a Bitcoin address first, or enter it by hand.');
        expect(notice).not.toHaveTextContent('The clipboard is empty.');
        expect(notice.closest('[data-testid="passkey-send-scan-notice"]')).not.toBeNull();
        expect(notice.parentElement).not.toBe(video.parentElement);
        expect(screen.getByRole('button', { name: 'Paste' }).parentElement).toHaveClass('grid-cols-4');
        expect(screen.getByRole('button', { name: 'Paste' }).parentElement).not.toHaveClass('mt-auto');
        expect(play).toHaveBeenCalled();
        view.unmount();
        expect(stop).toHaveBeenCalled();
      } finally {
        play.mockRestore();
        restore(previous);
      }
    },
  );

  it('moves to the amount stage after a scan and stops the camera', async () => {
    const previous = descriptors();
    const stop = jest.fn();
    class Detector {
      detect(): Promise<{ rawValue: string }[]> {
        return Promise.resolve([{ rawValue: '' }, { rawValue: 'bcrt1qyysjzgfpyysjzgfpyysjzgfpyysjzgfpp3g5ee' }]);
      }
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      expect(await screen.findByText('bcrt1qyysj…fpp3g5ee')).toBeInTheDocument();
      expect(screen.getByLabelText('Amount (sats)')).toBeVisible();
      expect(stop).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('passkey-send-scan')).not.toBeInTheDocument();
    } finally {
      restore(previous);
    }
  });

  it('recovers from a failed detection frame on the next animation frame', async () => {
    const previous = descriptors();
    const detect = jest
      .fn()
      .mockRejectedValueOnce(new Error('frame'))
      .mockResolvedValueOnce([{ rawValue: 'bcrt1qyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zs4w3j0' }]);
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
      return 4;
    });
    window.cancelAnimationFrame = jest.fn();
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      await waitFor(() => expect(nextFrame).toBeDefined());
      await act(async () => nextFrame?.(0));
      expect(await screen.findByText('bcrt1qyg3z…3zs4w3j0')).toBeInTheDocument();
      expect(detect).toHaveBeenCalledTimes(2);
      expect(window.cancelAnimationFrame).toHaveBeenCalledWith(4);
    } finally {
      restore(previous);
    }
  });

  it('keeps scanning after a whitespace-only QR payload', async () => {
    const previous = descriptors();
    const detect = jest
      .fn()
      .mockResolvedValueOnce([{ rawValue: '   ' }])
      .mockResolvedValueOnce([{ rawValue: 'bcrt1qyv3jxgeryv3jxgeryv3jxgeryv3jxger390scw' }]);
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
      return 8;
    });
    window.cancelAnimationFrame = jest.fn();
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      await waitFor(() => expect(nextFrame).toBeDefined());
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      await act(async () => nextFrame?.(0));
      expect(await screen.findByText('bcrt1qyv3j…er390scw')).toBeInTheDocument();
      expect(detect).toHaveBeenCalledTimes(2);
    } finally {
      restore(previous);
    }
  });

  it('ignores a late detection after unmount and stops the camera', async () => {
    const previous = descriptors();
    let finish: (codes: { rawValue: string }[]) => void = () => undefined;
    const detect = jest.fn(
      () =>
        new Promise<{ rawValue: string }[]>((resolve) => {
          finish = resolve;
        }),
    );
    const stop = jest.fn();
    class Detector {
      detect = detect;
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) },
    });
    window.requestAnimationFrame = jest.fn(() => 8);
    window.cancelAnimationFrame = jest.fn();
    try {
      const view = render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      await waitFor(() => expect(detect).toHaveBeenCalledTimes(1));
      view.unmount();
      await act(async () => finish([{ rawValue: 'late' }]));
      expect(screen.queryByText('late')).not.toBeInTheDocument();
      expect(stop).toHaveBeenCalledTimes(1);
    } finally {
      restore(previous);
    }
  });

  it('ignores a delayed scan while manual entry is open and resumes scanning after it closes', async () => {
    const previous = descriptors();
    let finish: (codes: { rawValue: string }[]) => void = () => undefined;
    const detect = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<{ rawValue: string }[]>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValue([]);
    const stop = jest.fn();
    class Detector {
      detect = detect;
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    const getUserMedia = jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      await waitFor(() => expect(detect).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      const dialog = screen.getByRole('dialog', { name: 'Enter address' });
      await act(async () => finish([{ rawValue: 'bcrt1qysjzgfpyysjzgfpyysjzgfpyysjzgfpy34g4lj' }]));
      expect(dialog).toBeInTheDocument();
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
      expect(await screen.findByTestId('passkey-send-scan')).toBeVisible();
    } finally {
      restore(previous);
    }
  });

  it('cancels a queued frame on unmount and ignores it if the browser still invokes it', async () => {
    const previous = descriptors();
    const detect = jest.fn().mockResolvedValue([]);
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
      return 8;
    });
    window.cancelAnimationFrame = jest.fn();
    try {
      const view = render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      await waitFor(() => expect(nextFrame).toBeDefined());
      view.unmount();
      expect(window.cancelAnimationFrame).toHaveBeenCalledWith(8);
      await act(async () => nextFrame?.(0));
      expect(detect).toHaveBeenCalledTimes(1);
    } finally {
      restore(previous);
    }
  });

  it('stops a late camera stream when Paste already advanced the flow', async () => {
    const previous = descriptors();
    let resolveMedia: (media: MediaStream) => void = () => undefined;
    const media = new Promise<MediaStream>((resolve) => {
      resolveMedia = resolve;
    });
    const stop = jest.fn();
    class Detector {
      detect = jest.fn().mockResolvedValue([]);
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn().mockReturnValue(media) },
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: jest.fn().mockResolvedValue(ADDR) },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      expect(await screen.findByText(SHORT_ADDR)).toBeInTheDocument();
      await act(async () => resolveMedia({ getTracks: () => [{ stop }] } as unknown as MediaStream));
      expect(stop).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('passkey-send-scan')).not.toBeInTheDocument();
    } finally {
      restore(previous);
    }
  });

  it('ignores a late camera rejection after Paste already advanced the flow', async () => {
    const previous = descriptors();
    let rejectMedia: (error: Error) => void = () => undefined;
    const media = new Promise<MediaStream>((_resolve, reject) => {
      rejectMedia = reject;
    });
    class Detector {
      detect = jest.fn().mockResolvedValue([]);
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn().mockReturnValue(media) },
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: jest.fn().mockResolvedValue(ADDR) },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      expect(await screen.findByLabelText('Amount (sats)')).toBeVisible();
      await act(async () => rejectMedia(new Error('denied')));
      expect(screen.getByLabelText('Amount (sats)')).toBeVisible();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText('QR scanning is not available in this browser.')).not.toBeInTheDocument();
    } finally {
      restore(previous);
    }
  });

  it(
    'scans with jsQR when the browser has no BarcodeDetector (Safari, Firefox, Chrome on Windows and Linux)',
    withVideoFrame(async () => {
      const previous = descriptors();
      const stop = jest.fn();
      const assigned: unknown[] = [];
      const media = { getTracks: () => [{ stop }] };
      Reflect.deleteProperty(globalThis, 'BarcodeDetector');
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: jest.fn().mockResolvedValue(media) },
      });
      Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
        configurable: true,
        get: () => null,
        set: (value: unknown) => {
          assigned.push(value);
        },
      });
      (jsQR as unknown as jest.Mock).mockReturnValue({ data: 'bcrt1qy5jj2ff9y5jj2ff9y5jj2ff9y5jj2ff9s9f54n' });
      try {
        render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
        expect(await screen.findByText('bcrt1qy5jj…f9s9f54n')).toBeInTheDocument();
        expect(screen.getByLabelText('Amount (sats)')).toBeVisible();
        expect(screen.queryByText('QR scanning is not available in this browser.')).not.toBeInTheDocument();
        expect(jsQR).toHaveBeenCalledWith(expect.any(Uint8ClampedArray), 640, 480);
        expect(assigned[0]).toBe(media);
        expect(stop).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('passkey-send-scan')).not.toBeInTheDocument();
      } finally {
        restore(previous);
      }
    }),
  );

  it(
    'scans with jsQR when the barcode detector cannot be built',
    withVideoFrame(async () => {
      const previous = descriptors();
      const tracks = [{ stop: jest.fn() }, { stop: jest.fn() }];
      let scanned = 0;
      class Detector {
        constructor() {
          throw new Error('qr_code unsupported');
        }
        detect(): Promise<{ rawValue: string }[]> {
          scanned += 1;
          return Promise.resolve([{ rawValue: 'bcrt1qycnzvf3xycnzvf3xycnzvf3xycnzvf3xpp0379' }]);
        }
      }
      Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => tracks }) },
      });
      (jsQR as unknown as jest.Mock).mockReturnValue({ data: 'bcrt1qyunjwfe8yunjwfe8yunjwfe8yunjwfe8q3ws5y' });
      try {
        render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
        expect(await screen.findByText('bcrt1qyunj…e8q3ws5y')).toBeInTheDocument();
        expect(screen.queryByText('bcrt1qycnz…3xpp0379')).not.toBeInTheDocument();
        expect(scanned).toBe(0);
        expect(tracks[0]?.stop).toHaveBeenCalledTimes(1);
        expect(tracks[1]?.stop).toHaveBeenCalledTimes(1);
      } finally {
        restore(previous);
      }
    }),
  );

  it('says that QR scanning needs a secure connection on a page without HTTPS', async () => {
    const previous = descriptors();
    const secure = Object.getOwnPropertyDescriptor(globalThis, 'isSecureContext');
    Object.defineProperty(globalThis, 'isSecureContext', { configurable: true, value: false });
    Reflect.deleteProperty(navigator, 'mediaDevices');
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      expect(await screen.findByRole('status')).toHaveTextContent(
        'QR scanning needs a secure connection (HTTPS). Paste or enter the address below.',
      );
      expect(screen.queryByText('QR scanning is not available in this browser.')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Allow camera' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Paste' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
    } finally {
      if (secure) Object.defineProperty(globalThis, 'isSecureContext', secure);
      else Reflect.deleteProperty(globalThis, 'isSecureContext');
      restore(previous);
    }
  });

  test.each(['NotFoundError', 'OverconstrainedError'])('says that no camera was found on %s', async (name) => {
    const previous = descriptors();
    const getUserMedia = jest.fn().mockRejectedValue(Object.assign(new Error('no camera'), { name }));
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      expect(await screen.findByRole('status')).toHaveTextContent(
        'No camera was found. Paste or enter the address below.',
      );
      expect(screen.queryByText('Camera access is off')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Allow camera' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('passkey-send-radial')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Paste' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
    } finally {
      restore(previous);
    }
  });

  it('stops a camera that opened while the QR reader was still being chosen', async () => {
    const previous = descriptors();
    let resolveFormats: (formats: string[]) => void = () => undefined;
    const stop = jest.fn();
    const detect = jest.fn().mockResolvedValue([]);
    class Detector {
      static getSupportedFormats = () =>
        new Promise<string[]>((resolve) => {
          resolveFormats = resolve;
        });
      detect = detect;
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    const getUserMedia = jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: jest.fn().mockResolvedValue(ADDR) },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      expect(await screen.findByText(SHORT_ADDR)).toBeInTheDocument();
      await act(async () => resolveFormats(['qr_code']));
      expect(stop).toHaveBeenCalledTimes(1);
      expect(detect).not.toHaveBeenCalled();
      expect(screen.queryByTestId('passkey-send-scan')).not.toBeInTheDocument();
    } finally {
      restore(previous);
    }
  });

  it('preserves the camera screen on missing or rejected clipboard access', async () => {
    const previous = descriptors();
    Reflect.deleteProperty(navigator, 'clipboard');
    try {
      const view = render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      expect(screen.getByText('Paste is not available in this browser.')).toBeInTheDocument();

      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {} });
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      expect(screen.getAllByText('Paste is not available in this browser.')).toHaveLength(1);

      view.unmount();
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: jest.fn().mockRejectedValue(new Error('denied')) },
      });
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      expect(await screen.findByText('Paste is not available in this browser.')).toBeInTheDocument();
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
    } finally {
      restore(previous);
    }
  });

  it('ignores delayed clipboard text after a manual destination is selected', async () => {
    const previous = descriptors();
    let finishPaste: (text: string) => void = () => undefined;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: jest.fn(
          () =>
            new Promise<string>((resolve) => {
              finishPaste = resolve;
            }),
        ),
      },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: ADDR } });
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await act(async () => finishPaste(LATE_ADDR));
      expect(screen.getByText(SHORT_ADDR)).toBeInTheDocument();
      expect(screen.queryByText(LATE_SHORT)).not.toBeInTheDocument();
    } finally {
      restore(previous);
    }
  });

  it('ignores a delayed clipboard rejection after manual entry opens', async () => {
    const previous = descriptors();
    let rejectPaste: (error: Error) => void = () => undefined;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: jest.fn(
          () =>
            new Promise<string>((_resolve, reject) => {
              rejectPaste = reject;
            }),
        ),
      },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      await act(async () => rejectPaste(new Error('late denial')));
      expect(screen.getByRole('dialog', { name: 'Enter address' })).toBeInTheDocument();
      expect(screen.queryByText('Paste is not available in this browser.')).not.toBeInTheDocument();
    } finally {
      restore(previous);
    }
  });

  it('keeps the camera screen and reports an empty clipboard', async () => {
    const previous = descriptors();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: jest.fn().mockResolvedValue('   ') },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      const notice = await screen.findByRole('alert');
      expect(notice).toHaveTextContent('No Bitcoin address to paste');
      expect(notice).toHaveTextContent('Copy a Bitcoin address first, or enter it by hand.');
      expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    } finally {
      restore(previous);
    }
  });

  it('continues detection even when assigning srcObject throws', async () => {
    const previous = descriptors();
    class Detector {
      detect = jest.fn().mockResolvedValue([{ rawValue: 'bcrt1q9q5zs2pg9q5zs2pg9q5zs2pg9q5zs2pg0fuysa' }]);
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [{ stop: jest.fn() }] }) },
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      configurable: true,
      get: () => null,
      set: () => {
        throw new Error('unsupported');
      },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" />);
      expect(await screen.findByText('bcrt1q9q5z…pg0fuysa')).toBeInTheDocument();
    } finally {
      restore(previous);
    }
  });
});

describe('passkey send camera when the payment ends', () => {
  const INPUT: SendInput = { destination: ADDR, amount: '15000', feeRate: 'normal' };
  const REVIEW: SendReview = { destination: ADDR, amount: 15000, fee: 141, feeRate: 2, change: 84859 };
  const SUBMITTING: SendProgress = { status: 'submitting', input: INPUT, review: REVIEW };
  const endings = [
    ['succeeds', { status: 'done', input: INPUT, review: REVIEW, result: { txid: 'ended-tx' } }],
    ['fails', { status: 'failed', input: INPUT, review: REVIEW, error: 'Broadcast failed' }],
  ] as const;

  function page(progress: SendProgress): JSX.Element {
    return (
      <PasskeyWalletPage title="Send" onBack={jest.fn()}>
        <PasskeySendPanel loadFees={loadFees} send={send} onDone={jest.fn()} network="regtest" progress={progress} />
      </PasskeyWalletPage>
    );
  }

  // The page's Back: while the payment submits, the panel's own Back is disabled.
  function pageBack(): void {
    const back = screen
      .getAllByRole('button', { name: 'Back' })
      .find((button) => !(button as HTMLButtonElement).disabled);
    fireEvent.click(back as HTMLElement);
  }

  // Back during submitting, then Back again: the payment goes on and the scanner opens again.
  function renderBackToScanner(): { end: (progress: SendProgress) => void } {
    const view = render(page(SUBMITTING));
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    pageBack();
    expect(screen.getByLabelText('Amount (sats)')).toBeVisible();
    pageBack();
    return { end: (progress) => view.rerender(page(progress)) };
  }

  async function expectEnded(progress: SendProgress): Promise<void> {
    if (progress.status === 'done') expect(await screen.findByRole('status')).toHaveTextContent('Payment sent');
    else expect(await screen.findByTestId('passkey-send-confirmed-error')).toHaveTextContent('Broadcast failed');
    expect(screen.queryByTestId('passkey-send-scan')).not.toBeInTheDocument();
  }

  test.each(endings)('stops the live camera when the payment %s', async (_label, ended) => {
    const previous = descriptors();
    const stop = jest.fn();
    const detect = jest.fn().mockResolvedValue([]);
    let nextFrame: FrameRequestCallback | undefined;
    class Detector {
      detect = detect;
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    const getUserMedia = jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    window.requestAnimationFrame = jest.fn((callback: FrameRequestCallback) => {
      nextFrame = callback;
      return 5;
    });
    window.cancelAnimationFrame = jest.fn();
    try {
      const { end } = renderBackToScanner();
      expect(await screen.findByTestId('passkey-send-scan')).toBeInTheDocument();
      await waitFor(() => expect(nextFrame).toBeDefined());
      expect(stop).not.toHaveBeenCalled();
      act(() => end(ended));
      await expectEnded(ended);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(window.cancelAnimationFrame).toHaveBeenCalledWith(5);
      const scanned = detect.mock.calls.length;
      await act(async () => nextFrame?.(0));
      expect(detect).toHaveBeenCalledTimes(scanned);
      expect(getUserMedia).toHaveBeenCalledTimes(1);
    } finally {
      restore(previous);
    }
  });

  test.each(endings)('stops a camera that opens after the payment %s', async (_label, ended) => {
    const previous = descriptors();
    let resolveMedia: (media: MediaStream) => void = () => undefined;
    const stop = jest.fn();
    const detect = jest.fn().mockResolvedValue([]);
    class Detector {
      detect = detect;
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    const getUserMedia = jest.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveMedia = resolve;
        }),
    );
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    window.requestAnimationFrame = jest.fn(() => 6);
    window.cancelAnimationFrame = jest.fn();
    try {
      const { end } = renderBackToScanner();
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
      act(() => end(ended));
      await expectEnded(ended);
      await act(async () => resolveMedia({ getTracks: () => [{ stop }] } as unknown as MediaStream));
      expect(stop).toHaveBeenCalledTimes(1);
      expect(detect).not.toHaveBeenCalled();
      expect(window.requestAnimationFrame).not.toHaveBeenCalled();
      await expectEnded(ended);
    } finally {
      restore(previous);
    }
  });

  test.each(endings)('stops a camera whose QR reader is still chosen when the payment %s', async (_label, ended) => {
    const previous = descriptors();
    let resolveFormats: (formats: string[]) => void = () => undefined;
    const stop = jest.fn();
    const detect = jest.fn().mockResolvedValue([]);
    class Detector {
      static getSupportedFormats = () =>
        new Promise<string[]>((resolve) => {
          resolveFormats = resolve;
        });
      detect = detect;
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    const getUserMedia = jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    window.requestAnimationFrame = jest.fn(() => 7);
    window.cancelAnimationFrame = jest.fn();
    try {
      const { end } = renderBackToScanner();
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
      await act(async () => undefined);
      act(() => end(ended));
      await expectEnded(ended);
      await act(async () => resolveFormats(['qr_code']));
      expect(stop).toHaveBeenCalledTimes(1);
      expect(detect).not.toHaveBeenCalled();
      expect(window.requestAnimationFrame).not.toHaveBeenCalled();
      await expectEnded(ended);
    } finally {
      restore(previous);
    }
  });

  test.each(endings)('keeps the outcome when a paste finishes after the payment %s', async (_label, ended) => {
    const previous = descriptors();
    let finishPaste: (text: string) => void = () => undefined;
    Reflect.deleteProperty(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: jest.fn(
          () =>
            new Promise<string>((resolve) => {
              finishPaste = resolve;
            }),
        ),
      },
    });
    try {
      const { end } = renderBackToScanner();
      fireEvent.click(await screen.findByRole('button', { name: 'Paste' }));
      act(() => end(ended));
      await expectEnded(ended);
      await act(async () => finishPaste(LATE_ADDR));
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      expect(screen.queryByText(LATE_SHORT)).not.toBeInTheDocument();
      await expectEnded(ended);
    } finally {
      restore(previous);
    }
  });
});

function box(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  } as DOMRect;
}

function place(element: HTMLElement, left: number, top: number, width: number, height: number): void {
  element.getBoundingClientRect = () => box(left, top, width, height);
}

function withComputedPadding(run: () => void): void {
  const original = window.getComputedStyle;
  window.getComputedStyle = ((element: Element) => {
    const node = element as HTMLElement;
    const style = original(element);
    const left = node.style?.paddingLeft ?? '';
    const right = node.style?.paddingRight ?? '';
    if (style.paddingLeft === left && style.paddingRight === right) return style;
    // Detached nodes may not surface inline padding. The element's own declaration
    // still has getPropertyValue and the fixture strings, including a non-length.
    return node.style;
  }) as typeof window.getComputedStyle;
  try {
    run();
  } finally {
    window.getComputedStyle = original;
  }
}

describe('camera scrollport frame', () => {
  function framed(pad: { left: string; right: string } | undefined): {
    scroll: HTMLDivElement;
    panel: HTMLDivElement;
  } {
    const scroll = document.createElement('div');
    const column = document.createElement('div');
    const panel = document.createElement('div');
    if (pad) {
      column.className = 'p-5';
      column.style.paddingLeft = pad.left;
      column.style.paddingRight = pad.right;
    }
    scroll.appendChild(column);
    column.appendChild(panel);
    return { scroll, panel };
  }

  it('cancels layout padding when that meets the scrollport edge', () => {
    const { scroll, panel } = framed({ left: '20px', right: '20px' });
    place(scroll, 0, 0, 390, 844);
    place(panel.parentElement as HTMLElement, 20, 80, 350, 700);
    place(panel, 20, 88, 350, 100);
    withComputedPadding(() => {
      expect(cameraSurfaceStyle(scroll, panel)).toEqual({
        marginLeft: '-20px',
        width: '390px',
        height: '756px',
        maxWidth: 'none',
      });
    });
    const host = document.createElement('main');
    place(host, 20, 20, 350, 700);
    expect(cameraHeaderStyle(scroll, host)).toEqual({ marginTop: '-20px' });
    host.style.marginTop = '-20px';
    place(host, 0, 0, 350, 700);
    expect(cameraHeaderStyle(scroll, host).marginTop).toBe('-20px');
    const widget = document.createElement('div');
    place(widget, 40, 30, 390, 800);
    host.style.marginTop = '0px';
    place(host, 40, 50, 350, 700);
    expect(cameraHeaderStyle(widget, host)).toEqual({ marginTop: '-20px' });
  });

  it('keeps the card width on a wide page and leaves a 24px end inset', () => {
    const { scroll, panel } = framed({ left: '20px', right: '20px' });
    place(scroll, 0, 0, 1280, 720);
    place(panel.parentElement as HTMLElement, 360, 80, 560, 600);
    place(panel, 360, 88, 560, 100);
    withComputedPadding(() => {
      expect(cameraSurfaceStyle(scroll, panel)).toEqual({
        marginLeft: '0px',
        width: '100%',
        height: '608px',
        maxWidth: '100%',
      });
    });
    const host = document.createElement('main');
    place(host, 360, 20, 560, 640);
    expect(cameraHeaderStyle(scroll, host)).toEqual({ marginTop: '4px' });
    host.style.marginTop = '4px';
    place(host, 360, 24, 560, 640);
    expect(cameraHeaderStyle(scroll, host).marginTop).toBe('4px');
  });

  it('stays full width of its parent when the layout has no padding', () => {
    const { scroll, panel } = framed(undefined);
    place(scroll, 10, 0, 600, 700);
    place(panel.parentElement as HTMLElement, 30, 40, 560, 640);
    place(panel, 30, 88, 560, 100);
    withComputedPadding(() => {
      expect(cameraSurfaceStyle(scroll, panel)).toEqual({
        marginLeft: '0px',
        width: '100%',
        height: '612px',
        maxWidth: '100%',
      });
    });
  });

  it('does not bleed when computed padding is not a length', () => {
    const { scroll, panel } = framed({ left: 'auto', right: 'auto' });
    place(scroll, 0, 0, 390, 844);
    place(panel.parentElement as HTMLElement, 20, 80, 350, 700);
    place(panel, 20, 88, 350, 100);
    withComputedPadding(() => {
      expect(cameraSurfaceStyle(scroll, panel).width).toBe('100%');
      expect(cameraSurfaceStyle(scroll, panel).maxWidth).toBe('100%');
    });
  });

  it('uses the full parent when the scrollport is not an ancestor', () => {
    const host = document.createElement('div');
    const panel = document.createElement('div');
    host.appendChild(panel);
    const scroll = document.createElement('div');
    place(scroll, 0, 0, 390, 844);
    place(panel, 0, 900, 100, 40);
    expect(cameraSurfaceStyle(scroll, panel)).toEqual({
      marginLeft: '0px',
      width: '100%',
      height: '0px',
      maxWidth: '100%',
    });
  });

  it('keeps the full parent width when the panel is detached', () => {
    const scroll = document.createElement('div');
    const panel = document.createElement('div');
    place(scroll, 0, 0, 390, 844);
    place(panel, 0, 88, 100, 40);
    expect(cameraSurfaceStyle(scroll, panel)).toEqual({
      marginLeft: '0px',
      width: '100%',
      height: '756px',
      maxWidth: '100%',
    });
  });

  it('stops at the scrollport when no padded column is inside it', () => {
    const scroll = document.createElement('div');
    const panel = document.createElement('div');
    scroll.appendChild(panel);
    place(scroll, 0, 0, 600, 700);
    place(panel, 20, 88, 560, 100);
    expect(cameraSurfaceStyle(scroll, panel).width).toBe('100%');
  });

  it('returns a disconnected cleanup when there is nothing to measure', () => {
    expect(bindCameraSurface(null, document.createElement('div'))()).toBeUndefined();
    expect(bindCameraSurface(document.createElement('div'), null)()).toBeUndefined();
  });

  it('applies the frame once when ResizeObserver is missing', () => {
    const previous = global.ResizeObserver;
    const previousMutationObserver = global.MutationObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    Reflect.deleteProperty(global, 'MutationObserver');
    const { scroll, panel } = framed({ left: '20px', right: '20px' });
    const host = document.createElement('main');
    host.appendChild(scroll);
    place(host, 0, 20, 390, 844);
    place(scroll, 0, 0, 390, 844);
    place(panel.parentElement as HTMLElement, 20, 80, 350, 700);
    place(panel, 20, 88, 350, 100);
    Object.defineProperty(scroll, 'scrollHeight', { configurable: true, value: 844 });
    Object.defineProperty(scroll, 'clientHeight', { configurable: true, value: 844 });
    try {
      withComputedPadding(() => {
        const stop = bindCameraSurface(scroll, panel);
        expect(panel.style.width).toBe('390px');
        expect(panel.style.height).toBe('756px');
        expect(panel.style.marginBottom).toBe('0px');
        expect(host.style.marginTop).toBe('-20px');
        scroll.remove();
        stop();
        expect(host.style.marginTop).toBe('');
      });
    } finally {
      global.ResizeObserver = previous as typeof ResizeObserver;
      global.MutationObserver = previousMutationObserver as typeof MutationObserver;
    }
  });

  it('pulls the camera up by whatever still sticks out past the scrollport', () => {
    const previous = global.ResizeObserver;
    Reflect.deleteProperty(global, 'ResizeObserver');
    const { scroll, panel } = framed({ left: '20px', right: '20px' });
    place(scroll, 0, 0, 390, 844);
    place(panel.parentElement as HTMLElement, 20, 80, 350, 700);
    place(panel, 20, 88, 350, 100);
    Object.defineProperty(scroll, 'scrollHeight', { configurable: true, value: 920 });
    Object.defineProperty(scroll, 'clientHeight', { configurable: true, value: 844 });
    try {
      withComputedPadding(() => {
        const stop = bindCameraSurface(scroll, panel);
        expect(panel.style.height).toBe('756px');
        expect(panel.style.marginBottom).toBe('-76px');
        stop();
      });
    } finally {
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });

  it('follows later scrollport changes and disconnects', () => {
    const previous = global.ResizeObserver;
    const seen: Array<{
      emit: ResizeObserverCallback;
      disconnected: boolean;
      targets: Element[];
    }> = [];
    class RecordingResizeObserver {
      disconnected = false;
      targets: Element[] = [];
      constructor(readonly emit: ResizeObserverCallback) {
        seen.push(this);
      }
      observe(target: Element): void {
        this.targets.push(target);
      }
      disconnect(): void {
        this.disconnected = true;
      }
    }
    global.ResizeObserver = RecordingResizeObserver as unknown as typeof ResizeObserver;
    const { scroll, panel } = framed({ left: '20px', right: '20px' });
    const host = document.createElement('main');
    host.appendChild(scroll);
    place(host, 0, 20, 390, 844);
    place(scroll, 0, 0, 390, 844);
    place(panel.parentElement as HTMLElement, 20, 80, 350, 700);
    place(panel, 20, 88, 350, 100);
    try {
      withComputedPadding(() => {
        const stop = bindCameraSurface(scroll, panel);
        expect(panel.style.marginLeft).toBe('-20px');
        expect(host.style.marginTop).toBe('-20px');
        expect(seen).toHaveLength(1);
        expect(seen[0].targets).toEqual([scroll]);
        place(scroll, 0, 0, 390, 700);
        seen[0].emit([], seen[0] as unknown as ResizeObserver);
        expect(panel.style.height).toBe('612px');
        expect(host.style.marginTop).toBe('-20px');
        place(scroll, 0, 0, 1280, 720);
        seen[0].emit([], seen[0] as unknown as ResizeObserver);
        expect(panel.style.height).toBe('608px');
        expect(host.style.marginTop).toBe('4px');
        stop();
        expect(seen[0].disconnected).toBe(true);
        expect(host.style.marginTop).toBe('');
        const detached = document.createElement('div');
        const stopDetached = bindCameraSurface(scroll, detached);
        expect(seen[1].targets).toEqual([scroll]);
        stopDetached();
        expect(seen[1].disconnected).toBe(true);
      });
    } finally {
      global.ResizeObserver = previous as typeof ResizeObserver;
    }
  });

  it('remeasures when content above the camera moves the panel down', () => {
    const previousResizeObserver = global.ResizeObserver;
    const previousMutationObserver = global.MutationObserver;
    const observeResize = jest.fn();
    const disconnectResize = jest.fn();
    let emitMutation: MutationCallback | undefined;
    let mutationTarget: Node | undefined;
    let mutationOptions: MutationObserverInit | undefined;
    const disconnectMutation = jest.fn();
    class RecordingResizeObserver {
      observe = observeResize;
      disconnect = disconnectResize;
    }
    class RecordingMutationObserver {
      constructor(callback: MutationCallback) {
        emitMutation = callback;
      }
      observe(target: Node, options: MutationObserverInit): void {
        mutationTarget = target;
        mutationOptions = options;
      }
      disconnect = disconnectMutation;
    }
    global.ResizeObserver = RecordingResizeObserver as unknown as typeof ResizeObserver;
    global.MutationObserver = RecordingMutationObserver as unknown as typeof MutationObserver;
    const { scroll, panel } = framed({ left: '20px', right: '20px' });
    place(scroll, 0, 0, 390, 844);
    place(panel.parentElement as HTMLElement, 20, 80, 350, 700);
    place(panel, 20, 88, 350, 100);
    try {
      withComputedPadding(() => {
        const stop = bindCameraSurface(scroll, panel);
        expect(panel.style.height).toBe('756px');
        expect(observeResize).toHaveBeenCalledTimes(1);
        expect(observeResize).toHaveBeenCalledWith(scroll);
        expect(mutationTarget).toBe(panel.parentElement);
        expect(mutationOptions).toEqual({ childList: true, subtree: true, characterData: true });
        place(panel, 20, 136, 350, 100);
        emitMutation?.([], {} as MutationObserver);
        expect(panel.style.height).toBe('708px');
        stop();
        expect(disconnectResize).toHaveBeenCalledTimes(1);
        expect(disconnectMutation).toHaveBeenCalledTimes(1);
      });
    } finally {
      global.ResizeObserver = previousResizeObserver as typeof ResizeObserver;
      global.MutationObserver = previousMutationObserver as typeof MutationObserver;
    }
  });

  it('measures the mounted camera from the layout scrollport and leaves amount alone', async () => {
    const previousRect = HTMLElement.prototype.getBoundingClientRect;
    const previousObserver = global.ResizeObserver;
    let scrollHeight = 844;
    const seen: Array<{
      emit: ResizeObserverCallback;
      disconnected: boolean;
      target: Element | null;
    }> = [];
    class RecordingResizeObserver {
      disconnected = false;
      target: Element | null = null;
      constructor(readonly emit: ResizeObserverCallback) {
        seen.push(this);
      }
      observe(target: Element): void {
        this.target = target;
      }
      disconnect(): void {
        this.disconnected = true;
      }
    }
    global.ResizeObserver = RecordingResizeObserver as unknown as typeof ResizeObserver;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.dataset.testid === 'passkey-send-camera') return box(20, 88, 350, 100);
      return box(0, 0, 390, scrollHeight);
    };
    const scroll = document.createElement('div');
    scroll.className = 'p-5';
    scroll.style.paddingLeft = '20px';
    scroll.style.paddingRight = '20px';
    document.body.appendChild(scroll);
    let unmount: (() => void) | undefined;
    try {
      ({ unmount } = render(
        <PasskeySendPanel
          scrollRef={{ current: scroll }}
          loadFees={loadFees}
          send={send}
          onDone={jest.fn()}
          network="regtest"
        />,
        { container: scroll },
      ));
      const panel = screen.getByTestId('passkey-send-camera');
      expect(panel.className).toContain('sm:rounded-[20px]');
      expect(panel.className).toContain('max-sm:rounded-none');
      expect(panel.className).not.toContain('w-screen');
      expect(panel.className).not.toContain('100dvh');
      const paste = screen.getByRole('button', { name: 'Paste' });
      expect(paste.className).toContain('border-dfxGray-500');
      expect(paste.className).toContain('bg-white');
      expect(paste.className).toContain('text-dfxBlue-800');
      expect(paste.className).not.toContain('border-white/20');
      expect(paste.className).not.toContain('focus-visible:outline-white');
      expect(panel.style.width).toBe('390px');
      expect(panel.style.height).toBe('756px');
      expect(seen).toHaveLength(1);
      expect(seen[0].target).toBe(scroll);
      scrollHeight = 700;
      seen[0].emit([], seen[0] as unknown as ResizeObserver);
      expect(panel.style.height).toBe('612px');
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      const dialog = screen.getByRole('dialog', { name: 'Enter address' });
      fireEvent.change(within(dialog).getByLabelText('Bitcoin address'), {
        target: { value: ADDR },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
      expect(screen.queryByTestId('passkey-send-camera')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Amount (sats)')).toBeInTheDocument();
      expect(seen[0].disconnected).toBe(true);
    } finally {
      unmount?.();
      scroll.remove();
      HTMLElement.prototype.getBoundingClientRect = previousRect;
      global.ResizeObserver = previousObserver as typeof ResizeObserver;
    }
  });

  it('does nothing when the layout scrollport is absent', () => {
    render(
      <PasskeySendPanel
        scrollRef={{ current: null }}
        loadFees={loadFees}
        send={send}
        onDone={jest.fn()}
        network="regtest"
      />,
    );
    expect(screen.getByTestId('passkey-send-camera').style.height).toBe('');
  });
});
