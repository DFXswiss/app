// SEC-073: customer file bytes, not the declared content type, decide whether a file gets a blob: URL
// of the app origin. Only PDF and raster images do; SVG, HTML and everything else are download-only.

import {
  createFilePreview,
  INLINE_PREVIEW_TYPES,
  isInlinePreviewType,
  normalizeContentType,
  NO_PREVIEW_TYPE,
  sniffInlineType,
} from 'src/util/safe-file-preview';

function ascii(text: string): number[] {
  return Array.from(Buffer.from(text, 'latin1'));
}

function isoBox(brand: string): number[] {
  return [0x00, 0x00, 0x00, 0x18, ...ascii('ftyp'), ...ascii(brand), 0x00, 0x00, 0x00, 0x00];
}

const SVG_WITH_SCRIPT = ascii('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.domain)</script></svg>');

describe('sniffInlineType', () => {
  it.each([
    ['PDF', ascii('%PDF-1.7\n'), 'application/pdf'],
    ['PNG', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00], 'image/png'],
    ['JPEG', [0xff, 0xd8, 0xff, 0xe1], 'image/jpeg'],
    ['GIF87a', ascii('GIF87a...'), 'image/gif'],
    ['GIF89a', ascii('GIF89a...'), 'image/gif'],
    ['WebP', [...ascii('RIFF'), 0x24, 0x00, 0x00, 0x00, ...ascii('WEBPVP8 ')], 'image/webp'],
    ['HEIC', isoBox('heic'), 'image/heic'],
    ['HEIC (hevc brand)', isoBox('hevc'), 'image/heic'],
    ['HEIF', isoBox('mif1'), 'image/heif'],
  ])('recognises %s', (_name, bytes, type) => {
    expect(sniffInlineType(bytes)).toBe(type);
    expect(INLINE_PREVIEW_TYPES).toContain(type);
  });

  it.each([
    ['an SVG with script', SVG_WITH_SCRIPT],
    ['an SVG with an XML declaration', ascii('<?xml version="1.0"?><svg onload="alert(1)"/>')],
    ['HTML', ascii('<!doctype html><script>alert(1)</script>')],
    ['a PDF signature that is not at the start', ascii(' %PDF-1.7')],
    ['RIFF that is not WebP', [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WAVE')]],
    ['an ISO box of another brand (MP4)', isoBox('isom')],
    ['an ISO box cut off before its brand', [0x00, 0x00, 0x00, 0x18, ...ascii('ftyp'), ...ascii('he')]],
    ['a truncated PNG signature', [0x89, 0x50, 0x4e]],
    ['empty content', []],
  ])('rejects %s', (_name, bytes) => {
    expect(sniffInlineType(bytes)).toBeUndefined();
  });
});

describe('isInlinePreviewType', () => {
  it.each(['application/pdf', 'Image/JPEG', 'image/png; charset=binary', ' image/heic '])('allows %s', (type) => {
    expect(isInlinePreviewType(type)).toBe(true);
  });

  it.each(['image/svg+xml', 'IMAGE/SVG+XML;charset=utf-8', 'text/html', 'application/xhtml+xml', 'text/xml', ''])(
    'refuses "%s"',
    (type) => {
      expect(isInlinePreviewType(type)).toBe(false);
    },
  );

  // A Blob drops such a type to '' and a navigated untyped blob is sniffed: never trim onto the allowlist
  it.each(['image/png\n', 'image/jpeg\t', 'application/pdf\r', '\u00a0image/png', 'image/png\u0000', 'image/pngé'])(
    'refuses %j, whose blob would be untyped',
    (type) => {
      expect(isInlinePreviewType(type)).toBe(false);
      expect(new Blob([], { type }).type).toBe('');
    },
  );

  it('normalizes parameters and case', () => {
    expect(normalizeContentType(' Image/SVG+XML ; charset=utf-8')).toBe('image/svg+xml');
  });
});

describe('createFilePreview', () => {
  const blobs: Blob[] = [];

  beforeEach(() => {
    blobs.length = 0;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: (blob: Blob) => {
        blobs.push(blob);
        return `blob:${blobs.length}`;
      },
    });
  });

  it('creates a blob URL with the sniffed type, never the declared one', () => {
    const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02];

    expect(createFilePreview(jpeg)).toEqual({ url: 'blob:1', contentType: 'image/jpeg' });
    expect(blobs.map((blob) => blob.type)).toEqual(['image/jpeg']);
    expect(blobs[0].size).toBe(jpeg.length);
  });

  it('accepts a Uint8Array', () => {
    expect(createFilePreview(new Uint8Array(ascii('%PDF-1.4')))).toEqual({
      url: 'blob:1',
      contentType: 'application/pdf',
    });
  });

  it('creates no blob URL for an SVG with script', () => {
    expect(createFilePreview(SVG_WITH_SCRIPT)).toEqual({ contentType: NO_PREVIEW_TYPE });
    expect(blobs).toHaveLength(0);
  });
});
