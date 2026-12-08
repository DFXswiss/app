import jsQR from 'jsqr';
import { useEffect, useRef, useState } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';

interface DetectedBarcode {
  rawValue: string;
}

interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

export type QrDecoder = (video: HTMLVideoElement) => Promise<string | undefined>;

// Reads a QR code from the current frame of `video`: with the browser's BarcodeDetector where it reads QR codes
// (Chromium), else with jsQR over the pixels of the frame (Safari, Firefox). Both decode on this device only; jsQR is a
// pure function over an array of pixels and opens no connection. What a code holds, also a private key, stays in memory.
export function qrDecoder(createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')): QrDecoder {
  const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (Detector !== undefined) {
    try {
      const detector = new Detector({ formats: ['qr_code'] });
      return async (video) => (await detector.detect(video)).find((code) => code.rawValue.trim() !== '')?.rawValue;
    } catch {
      // A partial implementation without qr_code: jsQR reads the frame instead.
    }
  }
  const canvas = createCanvas();
  return async (video) => {
    const width = video.videoWidth;
    const height = video.videoHeight;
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
        const decode = qrDecoder();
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
        void frame();
      },
      (error: unknown) => {
        // A refused permission can be allowed in the browser; a missing or busy camera cannot.
        const name = (error as { name?: unknown } | undefined)?.name;
        if (alive) setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable');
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
