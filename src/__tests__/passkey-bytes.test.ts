import { credentialBytes } from '../components/home/wallet/passkey-bytes';

describe('credentialBytes', () => {
  it('decodes base64url without padding, including the url-safe characters', () => {
    expect(Array.from(credentialBytes('AQID'))).toEqual([1, 2, 3]);
    expect(Array.from(credentialBytes('AQ'))).toEqual([1]);
    expect(Array.from(credentialBytes('-_-_'))).toEqual([251, 255, 191]);
    expect(Array.from(credentialBytes(''))).toEqual([]);
  });
});
