import jsQR from 'jsqr';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';

interface DetectedBarcode {
  rawValue: string;
}

interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>;
}

type BarcodeDetectorCtor = (new (options?: { formats?: string[] }) => BarcodeDetectorLike) & {
  getSupportedFormats?: () => Promise<string[]>;
};

export type QrDecoder = (video: HTMLVideoElement) => Promise<string | undefined>;

// jsQR reads at most one frame per interval, scaled down to this many pixels on its longer side: enough for a QR code
// held in front of the camera, and light enough for a phone.
export const JSQR_INTERVAL_MS = 200;
export const JSQR_MAX_SIDE = 640;

// jsQR over the pixels of a frame. A pure function over an array of pixels; it opens no connection.
export function jsqrDecoder(
  createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas'),
  now: () => number = () => Date.now(),
): QrDecoder {
  const canvas = createCanvas();
  let last: number | undefined;
  return async (video) => {
    const time = now();
    if (last !== undefined && time - last < JSQR_INTERVAL_MS) return undefined;
    last = time;
    const scale = Math.min(1, JSQR_MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    if (!width || !height) return undefined;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return undefined;
    context.drawImage(video, 0, 0, width, height);
    const code = jsQR(context.getImageData(0, 0, width, height).data, width, height);
    return code && code.data.trim() !== '' ? code.data : undefined;
  };
}

// Reads a QR code from the current frame of `video`: with the browser's BarcodeDetector where it reports `qr_code`
// among its supported formats (Chromium), else with jsQR (Safari, Firefox, and a detector without QR codes). A detector
// that still refuses QR codes while reading (`NotSupportedError`) hands over to jsQR for good. Both decode on this
// device only. What a code holds, also a private key, stays in memory.
export async function qrDecoder(fallback: QrDecoder = jsqrDecoder()): Promise<QrDecoder> {
  const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  let detector: BarcodeDetectorLike | undefined;
  try {
    const formats = (await Detector?.getSupportedFormats?.()) ?? [];
    if (Detector !== undefined && formats.includes('qr_code')) detector = new Detector({ formats: ['qr_code'] });
  } catch {
    // A detector that cannot say or build what it reads: jsQR reads the frame instead.
  }
  if (detector === undefined) return fallback;
  const reader = detector;
  let unsupported = false;
  return async (video) => {
    if (unsupported) return fallback(video);
    try {
      return (await reader.detect(video)).find((code) => code.rawValue.trim() !== '')?.rawValue;
    } catch (error) {
      if ((error as { name?: unknown } | undefined)?.name !== 'NotSupportedError') throw error;
      unsupported = true;
      return fallback(video);
    }
  };
}

type CameraState = 'starting' | 'live' | 'denied' | 'unavailable';

const CAMERA_TEXT: Record<CameraState, string> = {
  starting: 'Starting the camera…',
  live: 'Hold the QR code in front of the camera.',
  denied: 'The camera is not allowed. Allow it in the browser settings, or paste the text instead.',
  unavailable: 'This browser cannot use the camera here. Paste the text instead.',
};

// The camera stage of the wallet import: the first QR code read is handed to `onResult`, and the camera stops.
export default function PasskeyQrScan({
  onResult,
  onCancel,
}: {
  onResult: (text: string) => void;
  onCancel: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const video = useRef<HTMLVideoElement>(null);
  const result = useRef(onResult);
  result.current = onResult;
  const [state, setState] = useState<CameraState>('starting');

  useEffect(() => {
    let alive = true;
    let stream: MediaStream | undefined;
    let frameId: number | undefined;
    const stop = () => {
      alive = false;
      if (frameId !== undefined) cancelAnimationFrame(frameId);
      stream?.getTracks().forEach((track) => track.stop());
    };
    const devices = navigator.mediaDevices;
    if (devices?.getUserMedia === undefined) {
      setState('unavailable');
      return stop;
    }
    devices.getUserMedia({ video: { facingMode: 'environment' } }).then(
      (media) => {
        if (!alive) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        const element = video.current as HTMLVideoElement;
        try {
          element.srcObject = media;
        } catch {
          // A browser that refuses the stream on the element can still hand its frames to the detector.
        }
        void Promise.resolve(element.play()).catch(() => undefined);
        setState('live');
        void qrDecoder().then((decode) => {
          const frame = async (): Promise<void> => {
            let found: string | undefined;
            try {
              found = await decode(element);
            } catch {
              // A failed frame does not close a camera that can read the next one.
            }
            if (!alive) return;
            if (found !== undefined) {
              stop();
              result.current(found);
              return;
            }
            frameId = requestAnimationFrame(() => void frame());
          };
          if (alive) void frame();
        });
      },
      (error: unknown) => {
        // A refused permission can be allowed in the browser settings. A missing or busy camera, an insecure page or a
        // permissions policy of the page (SecurityError) cannot: the user can only paste instead.
        const name = (error as { name?: unknown } | undefined)?.name;
        if (alive) setState(name === 'NotAllowedError' ? 'denied' : 'unavailable');
      },
    );
    return stop;
  }, []);

  const failed = state === 'denied' || state === 'unavailable';
  return (
    <div>
      <div className="relative aspect-square w-full overflow-hidden rounded-[16px] bg-dfxBlue-800">
        <video
          ref={video}
          data-testid="passkey-qr-scan"
          autoPlay
          muted
          playsInline
          className={`h-full w-full object-cover${state === 'live' ? '' : ' invisible'}`}
        />
      </div>
      <p
        role={failed ? 'alert' : 'status'}
        className={`mt-3 text-sm leading-[1.43] ${failed ? 'text-dfxRedBlue-400' : 'text-dfxBlue-400'}`}
      >
        {t(CAMERA_TEXT[state])}
      </p>
      <button
        className="mt-5 min-h-[52px] w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
        onClick={onCancel}
      >
        {t('Back')}
      </button>
    </div>
  );
}
