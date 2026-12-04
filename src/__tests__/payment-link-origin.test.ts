const mockApi = { url: 'http://localhost:3000', version: 'v1' };

jest.mock('src/config/api', () => ({
  get Api() {
    return mockApi;
  },
}));

import { InvalidPaymentLink, isDfxPaymentUrl } from 'src/util/payment-link-origin';

describe('isDfxPaymentUrl', () => {
  beforeEach(() => {
    mockApi.url = 'http://localhost:3000';
  });

  it('names the error the payment-link pages show', () => {
    expect(InvalidPaymentLink).toBe('Invalid payment link');
  });

  it.each([
    'http://localhost:3000/v1/lnurlp/pl_1',
    'http://localhost:3000/v1/lnurlp/cb/pl_1?quote=q',
    'https://dfx.swiss/pl',
    'https://api.dfx.swiss/v1/lnurlp/pl_1',
    'https://dev.api.dfx.swiss/v1/lnurlp/pl_1',
    'https://API.DFX.SWISS/v1/lnurlp/pl_1',
  ])('accepts %s', (value) => {
    expect(isDfxPaymentUrl(value)).toBe(true);
  });

  it.each([
    ['a foreign host', 'https://evil.example.org/v1/lnurlp/pl_1'],
    ['another port of the API host', 'http://localhost:3001/v1/lnurlp/pl_1'],
    ['another host behind the API port', 'http://api:3000/v1/lnurlp/pl_1'],
    ['a look-alike name', 'https://evil-dfx.swiss/pl'],
    ['a suffix trick', 'https://dfx.swiss.evil.example.org/pl'],
    ['a fragment trick', 'https://evil.example.org/#.dfx.swiss'],
    ['credentials before a foreign host', 'https://api.dfx.swiss@evil.example.org/pl'],
    ['credentials before a DFX host', 'https://user:pass@api.dfx.swiss/pl'],
    ['credentials before the API host', 'http://user@localhost:3000/pl'],
    ['plain HTTP on dfx.swiss', 'http://api.dfx.swiss/v1/lnurlp/pl_1'],
    ['a protocol-relative value', '//api.dfx.swiss/pl'],
    ['a relative path', '/v1/lnurlp/pl_1'],
    ['an empty value', ''],
    ['a value without a host', 'data:application/json,{}'],
  ])('rejects %s', (_, value) => {
    expect(isDfxPaymentUrl(value)).toBe(false);
  });

  it('accepts only dfx.swiss over HTTPS when the API address is missing or has no host', () => {
    for (const apiUrl of ['', 'data:application/json,{}']) {
      mockApi.url = apiUrl;

      expect(isDfxPaymentUrl('https://api.dfx.swiss/v1/lnurlp/pl_1')).toBe(true);
      expect(isDfxPaymentUrl('data:application/json,{}')).toBe(false);
      expect(isDfxPaymentUrl('http://localhost:3000/v1/lnurlp/pl_1')).toBe(false);
    }
  });
});
