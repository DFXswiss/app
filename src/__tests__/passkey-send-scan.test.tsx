jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: jest.fn(), isCopying: false }) }));
jest.mock('../components/payment/qr-code', () => ({ QrBasic: () => null }));
jest.mock(
  '@dfx.swiss/wallet',
  () => ({
    RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev.app.dfx.swiss', stg: 'stg.app.dfx.swiss', loc: 'localhost' },
  }),
  { virtual: true },
);

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PasskeySendPanel } from '../components/home/wallet/passkey-transfer';

const loadFees = () => Promise.resolve({ rates: { fast: 3, normal: 2, slow: 1 } });
const send = jest.fn();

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
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Camera access is blocked. Allow it in your browser settings or choose another way below.',
      );
      expect(screen.getByText('QR scanning is not available in this browser.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Paste' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
    } finally {
      restore(previous);
    }
  });

  it('shows the same usable fallback when camera permission is denied', async () => {
    const previous = descriptors();
    class Detector {
      detect = jest.fn().mockResolvedValue([]);
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn().mockRejectedValue(new Error('denied')) },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      expect(await screen.findByRole('alert')).toHaveTextContent('Camera access is blocked.');
      expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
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
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      expect(await screen.findByRole('alert')).toHaveTextContent('Camera access is blocked.');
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
      window.requestAnimationFrame = jest.fn(() => 7);
      try {
        const view = render(<PasskeySendPanel loadFees={loadFees} send={send} />);
        expect(await screen.findByTestId('passkey-send-scan')).toBeVisible();
        expect(play).toHaveBeenCalled();
        view.unmount();
        expect(stop).toHaveBeenCalled();
      } finally {
        play.mockRestore();
        restore(previous);
      }
    },
  );

  it('moves to the amount stage with the exact scanned destination and stops the camera', async () => {
    const previous = descriptors();
    const stop = jest.fn();
    class Detector {
      detect(): Promise<{ rawValue: string }[]> {
        return Promise.resolve([{ rawValue: '' }, { rawValue: 'bcrt1qscanned-address-value' }]);
      }
    }
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      expect(await screen.findByText(/bcrt1qscann/)).toBeInTheDocument();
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
      .mockResolvedValueOnce([{ rawValue: 'bcrt1qretry' }]);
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
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      await waitFor(() => expect(nextFrame).toBeDefined());
      await act(async () => nextFrame?.(0));
      expect(await screen.findByText('bcrt1qretry')).toBeInTheDocument();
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
      .mockResolvedValueOnce([{ rawValue: 'bcrt1qnext' }]);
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
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      await waitFor(() => expect(nextFrame).toBeDefined());
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      await act(async () => nextFrame?.(0));
      expect(await screen.findByText('bcrt1qnext')).toBeInTheDocument();
      expect(detect).toHaveBeenCalledTimes(2);
    } finally {
      restore(previous);
    }
  });

  it('ignores a late detection after unmount and cancels the scheduled frame', async () => {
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
      const view = render(<PasskeySendPanel loadFees={loadFees} send={send} />);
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
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      await waitFor(() => expect(detect).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      const dialog = screen.getByRole('dialog', { name: 'Enter recipient' });
      await act(async () => finish([{ rawValue: 'bcrt1qlate-scan' }]));
      expect(dialog).toBeInTheDocument();
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
      expect(await screen.findByTestId('passkey-send-scan')).toBeVisible();
    } finally {
      restore(previous);
    }
  });

  it('ignores a delayed scan while the address book is open and resumes scanning after it closes', async () => {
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
      render(
        <PasskeySendPanel
          loadFees={loadFees}
          send={send}
          addressBook={{ entries: [], save: jest.fn() }}
        />,
      );
      await waitFor(() => expect(detect).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByRole('button', { name: 'Address book' }));
      const dialog = screen.getByRole('dialog', { name: 'Address book' });
      await act(async () => finish([{ rawValue: 'bcrt1qlate-scan' }]));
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
      const view = render(<PasskeySendPanel loadFees={loadFees} send={send} />);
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
      value: { readText: jest.fn().mockResolvedValue('bcrt1qpasted') },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      expect(await screen.findByText('bcrt1qpasted')).toBeInTheDocument();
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
      value: { readText: jest.fn().mockResolvedValue('bcrt1qpasted') },
    });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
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

  it('stops the camera if detector support disappears before the video effect starts', async () => {
    const previous = descriptors();
    let resolveMedia: (media: MediaStream) => void = () => undefined;
    const media = new Promise<MediaStream>((resolve) => {
      resolveMedia = resolve;
    });
    const stop = jest.fn();
    class Detector {
      detect = jest.fn().mockResolvedValue([]);
    }
    const getUserMedia = jest.fn().mockReturnValue(media);
    Object.defineProperty(globalThis, 'BarcodeDetector', { configurable: true, value: Detector });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    try {
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
      Reflect.deleteProperty(globalThis, 'BarcodeDetector');
      await act(async () => resolveMedia({ getTracks: () => [{ stop }] } as unknown as MediaStream));
      expect(await screen.findByRole('alert')).toHaveTextContent('Camera access is blocked.');
      expect(stop).toHaveBeenCalledTimes(1);
    } finally {
      restore(previous);
    }
  });

  it('preserves the camera screen on missing or rejected clipboard access', async () => {
    const previous = descriptors();
    Reflect.deleteProperty(navigator, 'clipboard');
    try {
      const view = render(<PasskeySendPanel loadFees={loadFees} send={send} />);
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
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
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
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      fireEvent.change(screen.getByLabelText('Address or payment request'), { target: { value: 'bcrt1qmanual' } });
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await act(async () => finishPaste('bcrt1qlate-paste'));
      expect(screen.getByText('bcrt1qmanual')).toBeInTheDocument();
      expect(screen.queryByText('bcrt1qlate-paste')).not.toBeInTheDocument();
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
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      fireEvent.click(screen.getByRole('button', { name: 'Enter' }));
      await act(async () => rejectPaste(new Error('late denial')));
      expect(screen.getByRole('dialog', { name: 'Enter recipient' })).toBeInTheDocument();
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
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('The clipboard is empty.'));
      expect(screen.getByRole('button', { name: 'Enter' })).toBeEnabled();
      expect(screen.queryByLabelText('Amount (sats)')).not.toBeInTheDocument();
    } finally {
      restore(previous);
    }
  });

  it('continues detection even when assigning srcObject throws', async () => {
    const previous = descriptors();
    class Detector {
      detect = jest.fn().mockResolvedValue([{ rawValue: 'bcrt1qassignment' }]);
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
      render(<PasskeySendPanel loadFees={loadFees} send={send} />);
      expect(await screen.findByText('bcrt1qassignment')).toBeInTheDocument();
    } finally {
      restore(previous);
    }
  });
});
