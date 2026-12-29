import jsQR from 'jsqr';

export interface DetectedBarcode {
  rawValue: string;
}

export interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>;
}

export type BarcodeDetectorCtor = (new (options?: { formats?: string[] }) => BarcodeDetectorLike) & {
  getSupportedFormats?: () => Promise<string[]>;
};

// Reads the text of a QR code in the current frame of a video: undefined when the frame shows none, null when no frame
// could be read, which says nothing about a code.
export type QrDecoder = (video: HTMLVideoElement) => Promise<string | undefined | null>;

// jsQR reads at most one frame per interval, scaled down to this many pixels on its longer side: enough for a QR code
// held in front of the camera, and light enough for a phone.
export const JSQR_INTERVAL_MS = 200;
export const JSQR_MAX_SIDE = 640;

// HTMLMediaElement.HAVE_CURRENT_DATA: the video has a frame to draw.
export const HAVE_CURRENT_DATA = 2;

// The first code with text; a code that holds only blanks is no result.
export function firstQrText(codes: DetectedBarcode[]): string | undefined {
  return codes.find((code) => code.rawValue.trim() !== '')?.rawValue;
}

// jsQR over the pixels of one frame, drawn on a canvas of this page. It decodes on this device and opens no connection.
// Until the next frame is read, the answer of the last one holds.
export function jsqrDecoder(
  createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas'),
  now: () => number = () => Date.now(),
): QrDecoder {
  let canvas: HTMLCanvasElement | undefined;
  let last: number | undefined;
  let seen: string | undefined | null = null;
  return async (video) => {
    if (video.readyState < HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) return null;
    const time = now();
    if (last !== undefined && time - last < JSQR_INTERVAL_MS) return seen;
    last = time;
    seen = null;
    const scale = Math.min(1, JSQR_MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    canvas ??= createCanvas();
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(video, 0, 0, width, height);
    const code = jsQR(context.getImageData(0, 0, width, height).data, width, height);
    seen = code ? firstQrText([{ rawValue: code.data }]) : undefined;
    return seen;
  };
}

// The QR reader of the camera: the browser's BarcodeDetector where it reads QR codes (Chromium on Android, ChromeOS and
// macOS), else jsQR (Safari, Firefox, Chrome on Windows and Linux, and webviews). A detector that names its formats
// without `qr_code`, or that cannot be built, leaves the frames to jsQR; one that refuses QR codes while reading
// (`NotSupportedError`) hands over to jsQR for good. Both read on this device only.
export async function qrDecoder(
  Detector: BarcodeDetectorCtor | undefined,
  fallback: QrDecoder = jsqrDecoder(),
): Promise<QrDecoder> {
  let detector: BarcodeDetectorLike | undefined;
  if (Detector !== undefined) {
    try {
      const formats = Detector.getSupportedFormats === undefined ? undefined : await Detector.getSupportedFormats();
      if (formats === undefined || formats.includes('qr_code')) detector = new Detector({ formats: ['qr_code'] });
    } catch {
      // A detector that cannot say or build what it reads: jsQR reads the frames instead.
    }
  }
  if (detector === undefined) return fallback;
  const reader = detector;
  let native = true;
  return async (video) => {
    if (native) {
      try {
        return firstQrText(await reader.detect(video));
      } catch (error) {
        if ((error as { name?: unknown } | null)?.name !== 'NotSupportedError') throw error;
        native = false;
      }
    }
    return fallback(video);
  };
}
