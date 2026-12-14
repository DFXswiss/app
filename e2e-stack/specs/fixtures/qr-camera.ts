import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';

/**
 * The camera of the device for a QR scan: Chromium's own fake capture device, which plays a video file as the camera
 * (`--use-file-for-fake-video-capture`), with the permission prompt answered as a visitor who allows the camera
 * (`--use-fake-ui-for-media-stream`). The page gets a real MediaStream and decodes its frames itself; nothing in the page
 * is replaced. The file is a Y4M video whose every frame shows one QR code of `text`.
 *
 * Chromium reads the file when it starts, so a spec writes it before its browser launches (at module load) and passes
 * `fakeCameraArgs(file)` as launch arguments with `test.use`.
 */

const WIDTH = 640;
const HEIGHT = 480;
// Frames per second of the file; Chromium loops it.
const FPS = 10;
const FRAMES = 10;

/** A Y4M (4:2:0) video of `text` as a black-on-white QR code in the middle of every frame. */
export function qrVideo(text: string): Buffer {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const size = modules.size;
  // Four modules of quiet zone on each side, as the QR standard asks.
  const scale = Math.floor(Math.min(WIDTH, HEIGHT) / (size + 8));
  const left = Math.floor((WIDTH - size * scale) / 2);
  const top = Math.floor((HEIGHT - size * scale) / 2);
  const luma = Buffer.alloc(WIDTH * HEIGHT, 0xff);
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (!modules.get(row, column)) continue;
      for (let y = 0; y < scale; y += 1) {
        luma.fill(
          0x00,
          (top + row * scale + y) * WIDTH + left + column * scale,
          (top + row * scale + y) * WIDTH + left + (column + 1) * scale,
        );
      }
    }
  }
  // No colour: both chroma planes at their middle value.
  const chroma = Buffer.alloc((WIDTH / 2) * (HEIGHT / 2) * 2, 0x80);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, chroma]);
  const header = Buffer.from(`YUV4MPEG2 W${WIDTH} H${HEIGHT} F${FPS}:1 Ip A1:1 C420jpeg\n`);
  return Buffer.concat([header, ...Array.from({ length: FRAMES }, () => frame)]);
}

/** Writes the video of `text` to a file of this process and returns its path. */
export function writeQrVideo(name: string, text: string): string {
  const file = join(tmpdir(), `${name}-${process.pid}.y4m`);
  writeFileSync(file, qrVideo(text));
  return file;
}

/** The launch arguments of a Chromium whose camera shows `file` and whose visitor allows the camera. */
export function fakeCameraArgs(file: string): string[] {
  return [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${file}`,
  ];
}
