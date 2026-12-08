const mockJsQR = jest.fn();
jest.mock('jsqr', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockJsQR(...args),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PasskeyQrScan, {
  JSQR_INTERVAL_MS,
  jsqrDecoder,
  qrDecoder,
  type QrDecoder,
} from '../components/home/wallet/passkey-qr-scan';

type Scope = { BarcodeDetector?: unknown };
const scope = globalThis as Scope;

function video(width = 640, height = 480): HTMLVideoElement {
  return { videoWidth: width, videoHeight: height } as HTMLVideoElement;
}

function canvas(context: unknown) {
  return () => ({ width: 0, height: 0, getContext: jest.fn(() => context) }) as unknown as HTMLCanvasElement;
}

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

function fallback(result = 'from-jsqr') {
  return jest.fn<ReturnType<QrDecoder>, Parameters<QrDecoder>>().mockResolvedValue(result);
}

describe('qrDecoder', () => {
  afterEach(() => {
    delete scope.BarcodeDetector;
    mockJsQR.mockReset();
  });

  it('reads with the browser BarcodeDetector where it reports QR codes', async () => {
    const detect = jest
      .fn()
      .mockResolvedValueOnce([{ rawValue: '  ' }, { rawValue: 'bc1qcode' }])
      .mockResolvedValueOnce([]);
    scope.BarcodeDetector = detector(detect);
    const jsqr = fallback();
    const decode = await qrDecoder(jsqr);
    const source = video();
    await expect(decode(source)).resolves.toBe('bc1qcode');
    expect(detect).toHaveBeenCalledWith(source);
    await expect(decode(source)).resolves.toBeUndefined();
    expect(jsqr).not.toHaveBeenCalled();
  });

  it.each([
    ['there is no BarcodeDetector', undefined],
    ['the detector reports no qr_code', detector(jest.fn(), ['ean_13'])],
    ['the detector cannot list its formats', Object.assign(jest.fn(), { getSupportedFormats: undefined })],
    ['listing the formats fails', detector(jest.fn(), () => Promise.reject(new Error('no list')))],
    [
      'the detector cannot be built',
      // A plain class: the table is built before each test resets its mocks.
      class {
        static getSupportedFormats() {
          return Promise.resolve(['qr_code']);
        }

        constructor() {
          throw new TypeError('qr_code is not supported');
        }
      },
    ],
  ])('reads with jsQR when %s', async (_case, Detector) => {
    scope.BarcodeDetector = Detector;
    const jsqr = fallback();
    const decode = await qrDecoder(jsqr);
    await expect(decode(video())).resolves.toBe('from-jsqr');
    expect(jsqr).toHaveBeenCalledTimes(1);
  });

  it('hands over to jsQR for good when the detector refuses QR codes while reading', async () => {
    const detect = jest.fn().mockRejectedValue(new DOMException('no qr', 'NotSupportedError'));
    scope.BarcodeDetector = detector(detect);
    const jsqr = fallback();
    const decode = await qrDecoder(jsqr);
    await expect(decode(video())).resolves.toBe('from-jsqr');
    await expect(decode(video())).resolves.toBe('from-jsqr');
    expect(detect).toHaveBeenCalledTimes(1);
    expect(jsqr).toHaveBeenCalledTimes(2);
  });

  it('passes on any other failure of a frame', async () => {
    scope.BarcodeDetector = detector(jest.fn().mockRejectedValue(new Error('frame failed')));
    const jsqr = fallback();
    const decode = await qrDecoder(jsqr);
    await expect(decode(video())).rejects.toThrow('frame failed');
    expect(jsqr).not.toHaveBeenCalled();
  });

  it('falls back to a jsQR decoder of its own by default', async () => {
    const createElement = jest.spyOn(document, 'createElement');
    await qrDecoder();
    expect(createElement).toHaveBeenCalledWith('canvas');
    createElement.mockRestore();
  });
});

describe('jsqrDecoder', () => {
  afterEach(() => mockJsQR.mockReset());

  it('reads the pixels of a frame, at most once per interval', async () => {
    const pixels = new Uint8ClampedArray(4);
    const context = { drawImage: jest.fn(), getImageData: jest.fn(() => ({ data: pixels })) };
    let time = 1000;
    const decode = jsqrDecoder(canvas(context), () => time);
    const source = video(2, 1);
    mockJsQR.mockReturnValueOnce({ data: 'xpub-text' }).mockReturnValueOnce(null).mockReturnValueOnce({ data: ' ' });

    await expect(decode(source)).resolves.toBe('xpub-text');
    expect(context.drawImage).toHaveBeenCalledWith(source, 0, 0, 2, 1);
    expect(context.getImageData).toHaveBeenCalledWith(0, 0, 2, 1);
    expect(mockJsQR).toHaveBeenCalledWith(pixels, 2, 1);

    // Within the interval the frame is skipped.
    time += JSQR_INTERVAL_MS - 1;
    await expect(decode(source)).resolves.toBeUndefined();
    expect(mockJsQR).toHaveBeenCalledTimes(1);
    time += 1;
    await expect(decode(source)).resolves.toBeUndefined();
    time += JSQR_INTERVAL_MS;
    await expect(decode(source)).resolves.toBeUndefined();
    expect(mockJsQR).toHaveBeenCalledTimes(3);
  });

  it('scales a large frame down to 640 pixels on its longer side', async () => {
    const context = { drawImage: jest.fn(), getImageData: jest.fn(() => ({ data: new Uint8ClampedArray(4) })) };
    mockJsQR.mockReturnValue(null);
    const source = video(1920, 1080);
    await jsqrDecoder(canvas(context))(source);
    expect(context.drawImage).toHaveBeenCalledWith(source, 0, 0, 640, 360);
    expect(mockJsQR).toHaveBeenCalledWith(expect.any(Uint8ClampedArray), 640, 360);
  });

  it('reads nothing before the video has a frame or without a 2d context', async () => {
    const context = { drawImage: jest.fn(), getImageData: jest.fn() };
    await expect(jsqrDecoder(canvas(context))(video(0, 0))).resolves.toBeUndefined();
    await expect(jsqrDecoder(canvas(context))(video(10, 0))).resolves.toBeUndefined();
    await expect(jsqrDecoder(canvas(null))(video())).resolves.toBeUndefined();
    expect(context.drawImage).not.toHaveBeenCalled();
    expect(mockJsQR).not.toHaveBeenCalled();
  });

  it('builds its canvas in the document and reads the clock by default', async () => {
    const createElement = jest.spyOn(document, 'createElement');
    const now = jest.spyOn(Date, 'now');
    await jsqrDecoder()(video(0, 0));
    expect(createElement).toHaveBeenCalledWith('canvas');
    expect(now).toHaveBeenCalled();
    createElement.mockRestore();
    now.mockRestore();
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
