const mockJsQR = jest.fn();
jest.mock('jsqr', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockJsQR(...args),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PasskeyQrScan, { qrDecoder } from '../components/home/wallet/passkey-qr-scan';

type Scope = { BarcodeDetector?: unknown };
const scope = globalThis as Scope;

function video(width = 640, height = 480): HTMLVideoElement {
  return { videoWidth: width, videoHeight: height } as HTMLVideoElement;
}

function canvas(context: unknown) {
  return () => ({ width: 0, height: 0, getContext: jest.fn(() => context) }) as unknown as HTMLCanvasElement;
}

function detector(detect: jest.Mock) {
  return jest.fn(function BarcodeDetector(this: unknown, options: unknown) {
    expect(options).toEqual({ formats: ['qr_code'] });
    return { detect };
  });
}

describe('qrDecoder', () => {
  afterEach(() => {
    delete scope.BarcodeDetector;
    mockJsQR.mockReset();
  });

  it('reads with the browser BarcodeDetector where it exists', async () => {
    const detect = jest
      .fn()
      .mockResolvedValueOnce([{ rawValue: '  ' }, { rawValue: 'bc1qcode' }])
      .mockResolvedValueOnce([]);
    scope.BarcodeDetector = detector(detect);
    const decode = qrDecoder();
    const source = video();
    await expect(decode(source)).resolves.toBe('bc1qcode');
    expect(detect).toHaveBeenCalledWith(source);
    await expect(decode(source)).resolves.toBeUndefined();
    expect(mockJsQR).not.toHaveBeenCalled();
  });

  it('reads the pixels of the frame with jsQR without a BarcodeDetector', async () => {
    const pixels = new Uint8ClampedArray(4);
    const context = { drawImage: jest.fn(), getImageData: jest.fn(() => ({ data: pixels })) };
    const decode = qrDecoder(canvas(context));
    const source = video(2, 1);
    mockJsQR.mockReturnValueOnce({ data: 'xpub-text' }).mockReturnValueOnce(null).mockReturnValueOnce({ data: ' ' });

    await expect(decode(source)).resolves.toBe('xpub-text');
    expect(context.drawImage).toHaveBeenCalledWith(source, 0, 0, 2, 1);
    expect(context.getImageData).toHaveBeenCalledWith(0, 0, 2, 1);
    expect(mockJsQR).toHaveBeenCalledWith(pixels, 2, 1);
    await expect(decode(source)).resolves.toBeUndefined();
    await expect(decode(source)).resolves.toBeUndefined();
  });

  it('falls back to jsQR when the BarcodeDetector cannot read QR codes', async () => {
    scope.BarcodeDetector = jest.fn(() => {
      throw new Error('qr_code is not supported');
    });
    const context = { drawImage: jest.fn(), getImageData: jest.fn(() => ({ data: new Uint8ClampedArray(4) })) };
    mockJsQR.mockReturnValue({ data: 'from-jsqr' });
    await expect(qrDecoder(canvas(context))(video())).resolves.toBe('from-jsqr');
  });

  it('reads nothing before the video has a frame or without a 2d context', async () => {
    const context = { drawImage: jest.fn(), getImageData: jest.fn() };
    await expect(qrDecoder(canvas(context))(video(0, 0))).resolves.toBeUndefined();
    await expect(qrDecoder(canvas(context))(video(10, 0))).resolves.toBeUndefined();
    await expect(qrDecoder(canvas(null))(video())).resolves.toBeUndefined();
    expect(context.drawImage).not.toHaveBeenCalled();
    expect(mockJsQR).not.toHaveBeenCalled();
  });

  it('builds its canvas in the document by default', async () => {
    const createElement = jest.spyOn(document, 'createElement');
    qrDecoder();
    expect(createElement).toHaveBeenCalledWith('canvas');
    createElement.mockRestore();
  });
});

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

  it.each(['NotAllowedError', 'SecurityError'])('says when the camera is not allowed (%s)', async (name) => {
    setMediaDevices({ getUserMedia: jest.fn().mockRejectedValue(new DOMException('refused', name)) });
    render(<PasskeyQrScan onResult={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Starting the camera…');
    expect(await screen.findByRole('alert')).toHaveTextContent('The camera is not allowed.');
  });

  it.each([
    ['a missing camera', new DOMException('none', 'NotFoundError')],
    ['a busy camera', new DOMException('busy', 'NotReadableError')],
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

    await nextFrame();
    await nextFrame();
    expect(onResult).toHaveBeenCalledWith('bc1qscanned');
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(2);
    expect(frames).toHaveLength(0);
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
    scope.BarcodeDetector = detector(jest.fn(() => new Promise((resolve) => (read = resolve))));
    const onResult = jest.fn();
    const view = render(<PasskeyQrScan onResult={onResult} onCancel={jest.fn()} />);
    await screen.findByText('Hold the QR code in front of the camera.');
    view.unmount();
    expect(track.stop).toHaveBeenCalledTimes(1);
    await act(async () => read([{ rawValue: 'late' }]));
    expect(onResult).not.toHaveBeenCalled();
  });
});
