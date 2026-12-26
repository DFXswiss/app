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

// A leading ftyp box: size, 'ftyp', major brand, minor version, compatible brands, then whatever follows
function isoBox(major: string, compatible: string[] = [], trailing: string[] = []): number[] {
  const size = 16 + 4 * compatible.length;
  return [
    ...[size >>> 24, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff],
    ...ascii('ftyp'),
    ...ascii(major),
    0x00,
    0x00,
    0x00,
    0x00,
    ...compatible.flatMap(ascii),
    ...trailing.flatMap(ascii),
  ];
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
    ['HEIC (heix major brand)', isoBox('heix'), 'image/heic'],
    ['HEIF', isoBox('mif1'), 'image/heif'],
    // Phones write a still HEIC with major brand mif1 and heic among the compatible brands
    ['a still HEIC behind major brand mif1', isoBox('mif1', ['mif1', 'heic']), 'image/heic'],
    ['a still image with a sequence major brand and a still compatible brand', isoBox('hevc', ['heic']), 'image/heic'],
    ['a still HEIF with a sequence major brand', isoBox('msf1', ['mif1']), 'image/heif'],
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
    ['an ISO box of another brand (MP4)', isoBox('isom', ['isom', 'mp41'])],
    // Image sequences without a still brand are download only
    ['a HEVC image sequence', isoBox('hevc', ['msf1', 'hevc'])],
    ['a HEVX image sequence', isoBox('hevx')],
    ['a HEIF image sequence', isoBox('msf1', ['msf1'])],
    // A still brand after the end of the ftyp box is not a compatible brand
    ['a still brand behind the box end', isoBox('hevc', ['msf1'], ['heic'])],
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

  it('types a crafted file with a still-image ftyp box as HEIC, never as a scriptable type', () => {
    const crafted = [...isoBox('mif1', ['heic']), ...ascii('<svg onload="alert(1)"/>')];

    expect(createFilePreview(crafted)).toEqual({ url: 'blob:1', contentType: 'image/heic' });
    expect(blobs.map((blob) => blob.type)).toEqual(['image/heic']);
  });

  it('creates no blob URL for a HEVC image sequence', () => {
    expect(createFilePreview(isoBox('hevc', ['msf1']))).toEqual({ contentType: NO_PREVIEW_TYPE });
    expect(blobs).toHaveLength(0);
  });

  it('creates no blob URL for an SVG with script', () => {
    expect(createFilePreview(SVG_WITH_SCRIPT)).toEqual({ contentType: NO_PREVIEW_TYPE });
    expect(blobs).toHaveLength(0);
  });
});
