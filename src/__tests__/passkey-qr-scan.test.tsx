const mockJsQR = jest.fn();
jest.mock('jsqr', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockJsQR(...args),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PasskeyQrScan from '../components/home/wallet/passkey-qr-scan';

type Scope = { BarcodeDetector?: unknown };
const scope = globalThis as Scope;

// A BarcodeDetector as the Shape Detection API describes it: the formats it reads come from getSupportedFormats.
function detector(detect: jest.Mock, formats: string[] | (() => Promise<string[]>) = ['qr_code', 'ean_13']) {
  const Detector = jest.fn(function BarcodeDetector(this: unknown, options: unknown) {
    expect(options).toEqual({ formats: ['qr_code'] });
    return { detect };
  });
  return Object.assign(Detector, {
    getSupportedFormats: typeof formats === 'function' ? formats : () => Promise.resolve(formats),
  });
}

describe('PasskeyQrScan', () => {
  const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  let play: jest.SpyInstance;
  let frames: Array<() => void>;

  function setMediaDevices(value: unknown): void {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value });
  }

  function stream() {
    const track = { stop: jest.fn() };
    return { track, media: { getTracks: () => [track] } as unknown as MediaStream };
  }

  beforeEach(() => {
    frames = [];
    let requested = 0;
    play = jest.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(() => callback(0));
      requested += 1;
      return requested;
    });
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete scope.BarcodeDetector;
    if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
    else Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  async function nextFrame(): Promise<void> {
    await act(async () => {
      frames.shift()?.();
    });
  }

  it('says when the browser has no camera access and goes back', () => {
    setMediaDevices(undefined);
    const onCancel = jest.fn();
    render(<PasskeyQrScan onResult={jest.fn()} onCancel={onCancel} />);
    expect(screen.getByRole('alert')).toHaveTextContent('This browser cannot use the camera here.');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('says when the camera is not allowed', async () => {
    setMediaDevices({ getUserMedia: jest.fn().mockRejectedValue(new DOMException('refused', 'NotAllowedError')) });
    render(<PasskeyQrScan onResult={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Starting the camera…');
    expect(await screen.findByRole('alert')).toHaveTextContent('The camera is not allowed.');
  });

  it.each([
    ['a missing camera', new DOMException('none', 'NotFoundError')],
    ['a busy camera', new DOMException('busy', 'NotReadableError')],
    ['an insecure page or a permissions policy', new DOMException('policy', 'SecurityError')],
    ['no error object', undefined],
  ])('says the camera cannot be used for %s', async (_case, error) => {
    setMediaDevices({ getUserMedia: jest.fn().mockRejectedValue(error) });
    render(<PasskeyQrScan onResult={jest.fn()} onCancel={jest.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('This browser cannot use the camera here.');
  });

  it('hands over the first code it reads and stops the camera', async () => {
    const { track, media } = stream();
    const getUserMedia = jest.fn().mockResolvedValue(media);
    setMediaDevices({ getUserMedia });
    const detect = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('frame failed'))
      .mockResolvedValueOnce([{ rawValue: 'bc1qscanned' }]);
    scope.BarcodeDetector = detector(detect);
    const onResult = jest.fn();
    play.mockImplementation(() => Promise.reject(new Error('autoplay blocked')));

    render(<PasskeyQrScan onResult={onResult} onCancel={jest.fn()} />);
    expect(await screen.findByText('Hold the QR code in front of the camera.')).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' } });
    const element = screen.getByTestId('passkey-qr-scan') as HTMLVideoElement & { srcObject: unknown };
    expect(element.srcObject).toBe(media);
    expect(element).not.toHaveClass('invisible');

    await waitFor(() => expect(frames).toHaveLength(1));
    await nextFrame();
    await nextFrame();
    expect(onResult).toHaveBeenCalledWith('bc1qscanned');
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(2);
    expect(frames).toHaveLength(0);
  });

  it('reads with the shared jsQR decoder when the browser has no BarcodeDetector', async () => {
    const { track, media } = stream();
    setMediaDevices({ getUserMedia: jest.fn().mockResolvedValue(media) });
    jest.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(320);
    jest.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(240);
    jest.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: jest.fn(),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    } as unknown as RenderingContext);
    mockJsQR.mockReturnValue({ data: 'xpub-from-jsqr' });
    const onResult = jest.fn();
    try {
      render(<PasskeyQrScan onResult={onResult} onCancel={jest.fn()} />);
      await waitFor(() => expect(onResult).toHaveBeenCalledWith('xpub-from-jsqr'));
      expect(mockJsQR).toHaveBeenCalledWith(expect.any(Uint8ClampedArray), 320, 240);
      expect(track.stop).toHaveBeenCalledTimes(1);
    } finally {
      mockJsQR.mockReset();
    }
  });

  it('keeps reading when the browser refuses the stream on the video element', async () => {
    const { media } = stream();
    setMediaDevices({ getUserMedia: jest.fn().mockResolvedValue(media) });
    scope.BarcodeDetector = detector(jest.fn().mockResolvedValue([{ rawValue: 'zpub-read' }]));
    const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      configurable: true,
      set() {
        throw new TypeError('not a MediaStream');
      },
    });
    const onResult = jest.fn();
    try {
      render(<PasskeyQrScan onResult={onResult} onCancel={jest.fn()} />);
      await waitFor(() => expect(onResult).toHaveBeenCalledWith('zpub-read'));
    } finally {
      if (descriptor) Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', descriptor);
      else Reflect.deleteProperty(HTMLMediaElement.prototype, 'srcObject');
    }
  });

  it('stops a camera that opens after the stage closed', async () => {
    const { track, media } = stream();
    let open: (value: MediaStream) => void = () => undefined;
    setMediaDevices({ getUserMedia: () => new Promise((resolve) => (open = resolve)) });
    const view = render(<PasskeyQrScan onResult={jest.fn()} onCancel={jest.fn()} />);
    view.unmount();
    await act(async () => open(media));
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('reads no frame when the stage closed while the decoder was chosen', async () => {
    const { track, media } = stream();
    setMediaDevices({ getUserMedia: jest.fn().mockResolvedValue(media) });
    let list: (formats: string[]) => void = () => undefined;
    const detect = jest.fn();
    scope.BarcodeDetector = detector(detect, () => new Promise((resolve) => (list = resolve)));
    const view = render(<PasskeyQrScan onResult={jest.fn()} onCancel={jest.fn()} />);
    await screen.findByText('Hold the QR code in front of the camera.');
    view.unmount();
    await act(async () => list(['qr_code']));
    expect(detect).not.toHaveBeenCalled();
    expect(frames).toHaveLength(0);
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('ignores a refusal that arrives after the stage closed', async () => {
    let refuse: (reason: unknown) => void = () => undefined;
    setMediaDevices({ getUserMedia: () => new Promise((_resolve, reject) => (refuse = reject)) });
    const view = render(<PasskeyQrScan onResult={jest.fn()} onCancel={jest.fn()} />);
    view.unmount();
    await act(async () => refuse(new Error('late')));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('drops a code read after the stage closed and stops the camera on close', async () => {
    const { track, media } = stream();
    setMediaDevices({ getUserMedia: jest.fn().mockResolvedValue(media) });
    let read: (value: unknown) => void = () => undefined;
    const detect = jest.fn(() => new Promise((resolve) => (read = resolve)));
    scope.BarcodeDetector = detector(detect);
    const onResult = jest.fn();
    const view = render(<PasskeyQrScan onResult={onResult} onCancel={jest.fn()} />);
    await screen.findByText('Hold the QR code in front of the camera.');
    await waitFor(() => expect(detect).toHaveBeenCalled());
    view.unmount();
    expect(track.stop).toHaveBeenCalledTimes(1);
    await act(async () => read([{ rawValue: 'late' }]));
    expect(onResult).not.toHaveBeenCalled();
  });
});
