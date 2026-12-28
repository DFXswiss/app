// Customer files (KYC uploads, support attachments) are shown through blob: URLs, and a blob: URL
// belongs to the app origin. The browser renders it with the blob's type, so an image/svg+xml or
// text/html blob that staff open in a new tab ("Open image in new tab") runs its script as the app.
// The declared content type comes from the customer's upload and never decides: the bytes do. Only
// types that cannot carry script get a blob: URL; every other file is offered as a download only.

export const PDF_TYPE = 'application/pdf';
export const NO_PREVIEW_TYPE = 'application/octet-stream';

// HEIF still-image brands (ISO/IEC 23008-12). A file is a still image when one of them is the major
// brand or a compatible brand of its ftyp box. Image-sequence brands alone (hevc, hevx, hevm, hevs,
// msf1) mean a sequence the preview cannot show: download only.
const HEIC_STILL_BRANDS = ['heic', 'heix', 'heim', 'heis'];
const HEIF_STILL_BRANDS = ['mif1'];
const FTYP_BRANDS_START = 16;

export const INLINE_PREVIEW_TYPES: readonly string[] = [
  PDF_TYPE,
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/heic',
  'image/heif',
];

export interface FilePreviewSource {
  // Absent when the bytes are no inline type: the file is then only offered for download.
  url?: string;
  contentType: string;
}

function hasBytes(bytes: ArrayLike<number>, offset: number, signature: number[]): boolean {
  return signature.every((byte, i) => bytes[offset + i] === byte);
}

function hasText(bytes: ArrayLike<number>, offset: number, text: string): boolean {
  return hasBytes(
    bytes,
    offset,
    Array.from(text, (char) => char.charCodeAt(0)),
  );
}

function readText(bytes: ArrayLike<number>, offset: number, length: number): string {
  return Array.from({ length }, (_, i) => String.fromCharCode(bytes[offset + i] ?? 0)).join('');
}

// The inline type the file content really is, or undefined when it is none of them
export function sniffInlineType(bytes: ArrayLike<number>): string | undefined {
  if (hasText(bytes, 0, '%PDF-')) return PDF_TYPE;
  if (hasBytes(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (hasBytes(bytes, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (hasText(bytes, 0, 'GIF87a') || hasText(bytes, 0, 'GIF89a')) return 'image/gif';
  if (hasText(bytes, 0, 'RIFF') && hasText(bytes, 8, 'WEBP')) return 'image/webp';
  if (hasText(bytes, 4, 'ftyp')) {
    const brands = ftypBrands(bytes);
    if (brands.some((brand) => HEIC_STILL_BRANDS.includes(brand))) return 'image/heic';
    if (brands.some((brand) => HEIF_STILL_BRANDS.includes(brand))) return 'image/heif';
  }
  return undefined;
}

// Major brand (offset 8) and the compatible brands (offset 16 up to the box size) of a leading ftyp box
function ftypBrands(bytes: ArrayLike<number>): string[] {
  const boxSize = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  const end = Math.min(boxSize, bytes.length);
  const brands = [readText(bytes, 8, 4)];
  for (let offset = FTYP_BRANDS_START; offset + 4 <= end; offset += 4) brands.push(readText(bytes, offset, 4));
  return brands;
}

export function normalizeContentType(contentType: string): string {
  return contentType.split(';')[0].trim().toLowerCase();
}

// A Blob whose type has a code unit outside U+0020–U+007E gets the empty type, and a navigated
// untyped blob is MIME-sniffed (an SVG would run). Such a type is never inline, even if trimming
// would turn it into an allowed one.
const BLOB_SAFE_TYPE = /^[\x20-\x7e]*$/;

export function isInlinePreviewType(contentType: string): boolean {
  return BLOB_SAFE_TYPE.test(contentType) && INLINE_PREVIEW_TYPES.includes(normalizeContentType(contentType));
}

// The one way to turn customer file bytes into something a compliance screen can show. The blob
// carries the sniffed type, never the declared one.
export function createFilePreview(data: ArrayLike<number>): FilePreviewSource {
  const contentType = sniffInlineType(data);
  if (!contentType) return { contentType: NO_PREVIEW_TYPE };

  const url = URL.createObjectURL(new Blob([Uint8Array.from(data)], { type: contentType }));
  return { url, contentType };
}
