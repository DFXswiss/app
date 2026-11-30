import { credentialBytes, credentialIdText, sameBytes } from '../components/home/wallet/passkey-bytes';

describe('credentialBytes', () => {
  it('decodes base64url without padding, including the url-safe characters', () => {
    expect(Array.from(credentialBytes('AQID'))).toEqual([1, 2, 3]);
    expect(Array.from(credentialBytes('AQ'))).toEqual([1]);
    expect(Array.from(credentialBytes('-_-_'))).toEqual([251, 255, 191]);
    expect(Array.from(credentialBytes(''))).toEqual([]);
  });
});

describe('credentialIdText', () => {
  it('encodes base64url without padding and with the url-safe characters', () => {
    expect(credentialIdText(new Uint8Array([1, 2, 3]))).toBe('AQID');
    expect(credentialIdText(new Uint8Array([1]))).toBe('AQ');
    expect(credentialIdText(new Uint8Array([251, 255, 191]))).toBe('-_-_');
    expect(credentialIdText(new Uint8Array([]))).toBe('');
  });

  it('round-trips with credentialBytes', () => {
    const bytes = new Uint8Array([0, 62, 63, 127, 128, 254, 255]);
    expect(Array.from(credentialBytes(credentialIdText(bytes)))).toEqual(Array.from(bytes));
  });
});

describe('sameBytes', () => {
  it('is true only for equal length and equal content', () => {
    expect(sameBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(sameBytes(new Uint8Array([]), new Uint8Array([]))).toBe(true);
    expect(sameBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2]))).toBe(false);
    expect(sameBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(sameBytes(new Uint8Array([9, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(false);
  });
});
