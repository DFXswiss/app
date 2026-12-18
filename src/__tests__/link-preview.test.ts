import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { toWalletHtml } from '../../scripts/wallet-html';

// Every app route uses index.html or wallet.html, which is derived from it.
// Crawlers read Open Graph and Twitter metadata from these documents to build link previews.
const publicDir = path.join(__dirname, '../../public');
const template = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');

function metaContents(html: string, key: string): string[] {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const attribute = key.startsWith('og:') ? 'property' : 'name';
  const tags = document.querySelectorAll(`head meta[${attribute}="${key}"]`);
  return Array.from(tags, (tag) => tag.getAttribute('content') ?? '');
}

function inflatePngImageData(image: Buffer): Buffer {
  const imageData: Buffer[] = [];
  let offset = 8;
  let chunkType = '';

  while (offset < image.length && chunkType !== 'IEND') {
    expect(offset + 12).toBeLessThanOrEqual(image.length);
    const typeOffset = offset + 4;
    const dataOffset = offset + 8;
    const crcOffset = dataOffset + image.readUInt32BE(offset);
    expect(crcOffset + 4).toBeLessThanOrEqual(image.length);

    chunkType = image.toString('ascii', typeOffset, dataOffset);
    expect(zlib.crc32(image.subarray(typeOffset, crcOffset))).toBe(image.readUInt32BE(crcOffset));
    if (chunkType === 'IDAT') imageData.push(image.subarray(dataOffset, crcOffset));
    offset = crcOffset + 4;
  }

  expect(chunkType).toBe('IEND');
  expect(offset).toBe(image.length);
  return zlib.inflateSync(Buffer.concat(imageData));
}

describe('App link previews', () => {
  it('announces the same PNG preview image through Open Graph and Twitter', () => {
    const imageUrl = '%REACT_APP_PUBLIC_URL%/images/og-image.png';

    expect(metaContents(template, 'og:image')).toEqual([imageUrl]);
    expect(metaContents(template, 'twitter:image')).toEqual([imageUrl]);
    expect(metaContents(template, 'og:image:type')).toEqual(['image/png']);
    expect(metaContents(template, 'og:image:width')).toEqual(['1200']);
    expect(metaContents(template, 'og:image:height')).toEqual(['630']);
    expect(metaContents(template, 'og:type')).toEqual(['website']);
    expect(metaContents(template, 'og:site_name')).toEqual(['DFX.swiss']);
    expect(metaContents(template, 'twitter:card')).toEqual(['summary_large_image']);
  });

  it('uses consistent titles, descriptions and image alt text without a fixed Open Graph URL', () => {
    const title = new DOMParser().parseFromString(template, 'text/html').title;
    const description = metaContents(template, 'description');
    expect(description).toEqual([expect.stringMatching(/\S/)]);
    const altText = metaContents(template, 'og:image:alt');

    expect(title).toBe('DFX.swiss | Buy & Sell directly into your wallet');
    expect(metaContents(template, 'og:title')).toEqual([title]);
    expect(metaContents(template, 'twitter:title')).toEqual([title]);
    expect(metaContents(template, 'og:description')).toEqual(description);
    expect(metaContents(template, 'twitter:description')).toEqual(description);
    expect(altText).toEqual([
      'DFX app: Crypto straight to your wallet. Buy and sell Bitcoin and other crypto with a bank transfer in CHF or EUR. VQF member, Zug, Switzerland.',
    ]);
    expect(metaContents(template, 'twitter:image:alt')).toEqual(altText);
    expect(metaContents(template, 'og:url')).toEqual([]);
  });

  it('ships a PNG with the declared dimensions and a size below 300 KiB', () => {
    const [imageUrl] = metaContents(template, 'og:image');
    const [width] = metaContents(template, 'og:image:width');
    const [height] = metaContents(template, 'og:image:height');
    const image = fs.readFileSync(path.join(publicDir, imageUrl.replace('%REACT_APP_PUBLIC_URL%', '')));

    expect(image.subarray(0, 8)).toEqual(Buffer.from('89504e470d0a1a0a', 'hex'));
    expect(image.toString('ascii', 12, 16)).toBe('IHDR');
    expect(image.readUInt32BE(16)).toBe(Number(width));
    expect(image.readUInt32BE(20)).toBe(Number(height));
    expect(image.length).toBeLessThan(300 * 1024);
    expect(image[24]).toBe(8);
    expect(image[28]).toBe(0);

    const colorType = image[25];
    if (colorType !== 2 && colorType !== 6) throw new Error(`Expected RGB or RGBA PNG, got color type ${colorType}`);

    const bytesPerPixel = colorType === 2 ? 3 : 4;
    const rowCount = Number(height);
    const rowLength = 1 + Number(width) * bytesPerPixel;
    const imageData = inflatePngImageData(image);
    expect(imageData.length).toBe(rowCount * rowLength);

    const invalidFilterRows: number[] = [];
    for (let row = 0; row < rowCount; row++) {
      if (imageData.readUInt8(row * rowLength) > 4) invalidFilterRows.push(row);
    }
    expect(invalidFilterRows).toEqual([]);
  });

  it('preserves the preview images, Open Graph title and alt text on wallet pages', () => {
    const walletHtml = toWalletHtml(template);

    for (const key of ['og:image', 'twitter:image', 'og:title', 'og:image:alt']) {
      const contents = metaContents(template, key);
      expect(contents).toEqual([expect.stringMatching(/\S/)]);
      expect(metaContents(walletHtml, key)).toEqual(contents);
    }
  });
});
