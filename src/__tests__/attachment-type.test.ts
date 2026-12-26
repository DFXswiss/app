import { toAttachment } from 'src/util/attachment-type';

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d];

function file(bytes: number[] | string, name: string, type: string): File {
  return new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name, { type });
}

describe('toAttachment', () => {
  it.each([
    ['PDF', PDF, 'doc.pdf', 'application/pdf', 'application/pdf'],
    ['JPEG', JPEG, 'photo.jpg', 'image/jpeg', 'image/jpeg'],
    ['PNG', PNG, 'image.png', 'image/png', 'image/png'],
    ['PNG with a wrong type', PNG, 'image.pdf', 'application/pdf', 'image/png'],
    ['JPEG with an empty type', JPEG, 'photo', '', 'image/jpeg'],
    ['PDF with an unrelated type', PDF, 'doc.txt', 'text/plain', 'application/pdf'],
  ])('accepts a %s and declares the detected type', async (_label, bytes, name, type, expected) => {
    const original = file(bytes, name, type);

    const attachment = await toAttachment(original);

    expect(attachment).toBeInstanceOf(File);
    expect(attachment?.name).toBe(name);
    expect(attachment?.type).toBe(expected);
    expect(attachment?.size).toBe(original.size);
  });

  it.each([
    ['an HTML file named x.png', '<!DOCTYPE html><html><body>x</body></html>', 'x.png', 'image/png'],
    ['an SVG file named x.png', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'x.png', 'image/png'],
    ['a text file named x.pdf', 'plain text', 'x.pdf', 'application/pdf'],
    ['an empty file', [], 'empty.png', 'image/png'],
    ['a file shorter than the PNG signature', PNG.slice(0, 7), 'short.png', 'image/png'],
    ['a file shorter than the PDF signature', PDF.slice(0, 4), 'short.pdf', 'application/pdf'],
    ['a file shorter than the JPEG signature', JPEG.slice(0, 2), 'short.jpg', 'image/jpeg'],
  ])('refuses %s', async (_label, bytes, name, type) => {
    await expect(toAttachment(file(bytes, name, type))).resolves.toBeUndefined();
  });

  it('refuses a file that cannot be read', async () => {
    const read = jest.spyOn(FileReader.prototype, 'readAsArrayBuffer').mockImplementation(function (this: FileReader) {
      this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>);
    });

    await expect(toAttachment(file(PNG, 'image.png', 'image/png'))).resolves.toBeUndefined();

    read.mockRestore();
  });
});
