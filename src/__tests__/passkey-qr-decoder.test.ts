// eslint-disable-next-line @typescript-eslint/no-var-requires
const QRCode = require('qr.js/lib/QRCode');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ErrorCorrectLevel = require('qr.js/lib/ErrorCorrectLevel');

import {
  firstQrText,
  JSQR_INTERVAL_MS,
  JSQR_MAX_SIDE,
  jsqrDecoder,
  qrDecoder,
  type BarcodeDetectorCtor,
  type QrDecoder,
} from '../components/home/wallet/passkey-qr-decoder';

const URI = 'bitcoin:bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq?amount=0.001';

// The pixels of a QR code of `text` (RGBA), `scale` pixels per module with a quiet zone of four modules.
function qrPixels(text: string, scale = 4): { data: Uint8ClampedArray; side: number } {
  const qr = new QRCode(-1, ErrorCorrectLevel.M);
  qr.addData(text);
  qr.make();
  const modules: boolean[][] = qr.modules;
  const side = (modules.length + 8) * scale;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const offset = (((y + 4) * scale + dy) * side + (x + 4) * scale + dx) * 4;
          data[offset] = data[offset + 1] = data[offset + 2] = 0;
        }
      }
    }),
  );
  return { data, side };
}

function video(width: number, height: number, readyState = 4): HTMLVideoElement {
  return { videoWidth: width, videoHeight: height, readyState } as unknown as HTMLVideoElement;
}

// A canvas whose 2D context returns `pixels` for every frame and records what was drawn.
function canvasWith(pixels: Uint8ClampedArray | undefined) {
  const drawn: unknown[][] = [];
  const read: unknown[][] = [];
  const options: unknown[] = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext: (_kind: string, settings: unknown) => {
      options.push(settings);
      if (pixels === undefined) return null;
      return {
        drawImage: (...args: unknown[]) => drawn.push(args),
        getImageData: (...args: unknown[]) => {
          read.push(args);
          return { data: pixels };
        },
      };
    },
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, drawn, read, options };
}

describe('jsqrDecoder', () => {
  it('reads a Bitcoin QR code from the pixels of a frame', async () => {
    const { data, side } = qrPixels(URI);
    const { canvas, drawn, read, options } = canvasWith(data);
    const create = jest.fn(() => canvas);
    const decode = jsqrDecoder(create, () => 1000);
    const frame = video(side, side);
    await expect(decode(frame)).resolves.toBe(URI);
    expect(create).toHaveBeenCalledTimes(1);
    expect(drawn).toEqual([[frame, 0, 0, side, side]]);
    expect(read).toEqual([[0, 0, side, side]]);
    expect(options).toEqual([{ willReadFrequently: true }]);
    expect(canvas.width).toBe(side);
    expect(canvas.height).toBe(side);
  });

  it('finds nothing in a frame without a code, and nothing in a code that holds only blanks', async () => {
    const blank = new Uint8ClampedArray(200 * 200 * 4).fill(255);
    await expect(
      jsqrDecoder(
        () => canvasWith(blank).canvas,
        () => 0,
      )(video(200, 200)),
    ).resolves.toBeUndefined();
    const { data, side } = qrPixels('   ');
    await expect(
      jsqrDecoder(
        () => canvasWith(data).canvas,
        () => 0,
      )(video(side, side)),
    ).resolves.toBeUndefined();
  });

  it('scales a large frame down to its longer side and keeps the aspect ratio', async () => {
    const { canvas, drawn } = canvasWith(new Uint8ClampedArray(JSQR_MAX_SIDE * 360 * 4).fill(255));
    const frame = video(1920, 1080);
    await jsqrDecoder(
      () => canvas,
      () => 0,
    )(frame);
    expect(canvas.width).toBe(JSQR_MAX_SIDE);
    expect(canvas.height).toBe(360);
    expect(drawn).toEqual([[frame, 0, 0, JSQR_MAX_SIDE, 360]]);
  });

  it('reads at most one frame per interval and reuses its canvas', async () => {
    const { data, side } = qrPixels(URI);
    const { canvas, read } = canvasWith(data);
    const create = jest.fn(() => canvas);
    let time = 0;
    const decode = jsqrDecoder(create, () => time);
    await expect(decode(video(side, side))).resolves.toBe(URI);
    // The frames in between are left out, which is no answer that they show no code.
    time = JSQR_INTERVAL_MS - 1;
    await expect(decode(video(side, side))).resolves.toBe(false);
    time = JSQR_INTERVAL_MS;
    await expect(decode(video(side, side))).resolves.toBe(URI);
    expect(read).toHaveLength(2);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('waits for a frame: no data yet, or no size yet', async () => {
    const create = jest.fn(() => canvasWith(new Uint8ClampedArray(4)).canvas);
    const decode = jsqrDecoder(create, () => 0);
    await expect(decode(video(640, 480, 1))).resolves.toBeNull();
    await expect(decode(video(0, 480))).resolves.toBeNull();
    await expect(decode(video(640, 0))).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('reads as soon as the video has its current frame (HAVE_CURRENT_DATA)', async () => {
    const { data, side } = qrPixels(URI);
    await expect(
      jsqrDecoder(
        () => canvasWith(data).canvas,
        () => 0,
      )(video(side, side, 2)),
    ).resolves.toBe(URI);
  });

  it('reads no frame when the canvas has no 2D context', async () => {
    const { canvas, options } = canvasWith(undefined);
    await expect(
      jsqrDecoder(
        () => canvas,
        () => 0,
      )(video(100, 100)),
    ).resolves.toBeNull();
    expect(options).toHaveLength(1);
  });

  it('draws on a canvas of this page and reads the clock by default', async () => {
    const getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const now = jest.spyOn(Date, 'now').mockReturnValue(5);
    try {
      await expect(jsqrDecoder()(video(10, 10))).resolves.toBeNull();
      expect(getContext).toHaveBeenCalledWith('2d', { willReadFrequently: true });
      expect(now).toHaveBeenCalled();
    } finally {
      getContext.mockRestore();
      now.mockRestore();
    }
  });
});

describe('firstQrText', () => {
  it('takes the first code with text', () => {
    expect(firstQrText([])).toBeUndefined();
    expect(firstQrText([{ rawValue: ' ' }])).toBeUndefined();
    expect(firstQrText([{ rawValue: '' }, { rawValue: 'a' }, { rawValue: 'b' }])).toBe('a');
  });
});

describe('qrDecoder', () => {
  const frame = video(10, 10);

  function detectorClass(
    detect: jest.Mock,
    formats?: () => Promise<string[]>,
  ): { Detector: BarcodeDetectorCtor; built: unknown[] } {
    const built: unknown[] = [];
    class Detector {
      constructor(options?: unknown) {
        built.push(options);
      }
      detect = detect;
    }
    if (formats) Object.assign(Detector, { getSupportedFormats: formats });
    return { Detector: Detector as unknown as BarcodeDetectorCtor, built };
  }

  it('reads with jsQR when the browser has no BarcodeDetector', async () => {
    const fallback: QrDecoder = jest.fn().mockResolvedValue('jsqr');
    expect(await qrDecoder(undefined, fallback)).toBe(fallback);
  });

  it('reads with jsQR by default', async () => {
    const decode = await qrDecoder(undefined);
    await expect(decode(video(0, 0))).resolves.toBeNull();
  });

  it('uses a detector that reads QR codes, also one that does not name its formats', async () => {
    const detect = jest.fn().mockResolvedValue([{ rawValue: '' }, { rawValue: 'native' }]);
    const fallback = jest.fn();
    const named = detectorClass(detect, () => Promise.resolve(['ean_13', 'qr_code']));
    await expect((await qrDecoder(named.Detector, fallback))(frame)).resolves.toBe('native');
    expect(named.built).toEqual([{ formats: ['qr_code'] }]);
    const unnamed = detectorClass(detect);
    await expect((await qrDecoder(unnamed.Detector, fallback))(frame)).resolves.toBe('native');
    expect(unnamed.built).toEqual([{ formats: ['qr_code'] }]);
    expect(detect).toHaveBeenCalledWith(frame);
    expect(fallback).not.toHaveBeenCalled();
  });

  it('reads with jsQR when the detector does not read QR codes or cannot say or build what it reads', async () => {
    const fallback: QrDecoder = jest.fn().mockResolvedValue('jsqr');
    const noQr = detectorClass(jest.fn(), () => Promise.resolve(['ean_13']));
    expect(await qrDecoder(noQr.Detector, fallback)).toBe(fallback);
    expect(noQr.built).toEqual([]);
    const silent = detectorClass(jest.fn(), () => Promise.reject(new Error('formats')));
    expect(await qrDecoder(silent.Detector, fallback)).toBe(fallback);
    class Broken {
      constructor() {
        throw new Error('qr_code unsupported');
      }
    }
    expect(await qrDecoder(Broken as unknown as BarcodeDetectorCtor, fallback)).toBe(fallback);
  });

  it('hands over to jsQR for good when the detector refuses QR codes while reading', async () => {
    const refused = Object.assign(new Error('no qr'), { name: 'NotSupportedError' });
    const detect = jest
      .fn()
      .mockRejectedValueOnce(refused)
      .mockResolvedValue([{ rawValue: 'native' }]);
    const fallback = jest.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second');
    const decode = await qrDecoder(detectorClass(detect).Detector, fallback);
    await expect(decode(frame)).resolves.toBe('first');
    await expect(decode(frame)).resolves.toBe('second');
    expect(detect).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledWith(frame);
  });

  it('passes on any other failure of a frame and keeps the detector', async () => {
    const detect = jest
      .fn()
      .mockRejectedValueOnce(new Error('frame'))
      .mockRejectedValueOnce(null)
      .mockResolvedValue([{ rawValue: 'native' }]);
    const fallback = jest.fn();
    const decode = await qrDecoder(detectorClass(detect).Detector, fallback);
    await expect(decode(frame)).rejects.toThrow('frame');
    await expect(decode(frame)).rejects.toBeNull();
    await expect(decode(frame)).resolves.toBe('native');
    expect(fallback).not.toHaveBeenCalled();
  });
});
