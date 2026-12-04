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
    'http://LOCALHOST:3000/v1/lnurlp/pl_1',
  ])('accepts %s on the API origin', (value) => {
    expect(isDfxPaymentUrl(value)).toBe(true);
  });

  it.each([
    ['a foreign host', 'https://evil.example.org/v1/lnurlp/pl_1'],
    ['another port of the API host', 'http://localhost:3001/v1/lnurlp/pl_1'],
    ['another host behind the API port', 'http://api:3000/v1/lnurlp/pl_1'],
    ['HTTPS on the API host and port', 'https://localhost:3000/v1/lnurlp/pl_1'],
    ['a DFX host that is not the API of this build', 'https://api.dfx.swiss/v1/lnurlp/pl_1'],
    ['the DFX website', 'https://dfx.swiss/pl'],
    ['a look-alike name', 'https://evil-dfx.swiss/pl'],
    ['a suffix trick', 'https://localhost.evil.example.org:3000/pl'],
    ['a fragment trick', 'https://evil.example.org/#localhost:3000'],
    ['credentials before a foreign host', 'http://localhost:3000@evil.example.org/pl'],
    ['credentials before the API host', 'http://user@localhost:3000/pl'],
    ['a blob of the API origin', 'blob:http://localhost:3000/0b7c6c5e-6f43-4b8e-9a4f-2d1b8e1f0a11'],
    ['a protocol-relative value', '//localhost:3000/pl'],
    ['a relative path', '/v1/lnurlp/pl_1'],
    ['an empty value', ''],
    ['a value without a host', 'data:application/json,{}'],
  ])('rejects %s', (_, value) => {
    expect(isDfxPaymentUrl(value)).toBe(false);
  });

  describe('with the production API', () => {
    beforeEach(() => {
      mockApi.url = 'https://api.dfx.swiss';
    });

    it.each(['https://api.dfx.swiss/v1/lnurlp/pl_1', 'https://API.DFX.SWISS:443/v1/lnurlp/cb/pl_1'])(
      'accepts %s',
      (value) => {
        expect(isDfxPaymentUrl(value)).toBe(true);
      },
    );

    it.each([
      ['the dev API', 'https://dev.api.dfx.swiss/v1/lnurlp/pl_1'],
      ['the staging API', 'https://stg.api.dfx.swiss/v1/lnurlp/pl_1'],
      ['the DFX website', 'https://dfx.swiss/pl'],
      ['another port', 'https://api.dfx.swiss:8443/v1/lnurlp/pl_1'],
      ['plain HTTP', 'http://api.dfx.swiss/v1/lnurlp/pl_1'],
      ['a blob of the API origin', 'blob:https://api.dfx.swiss/0b7c6c5e-6f43-4b8e-9a4f-2d1b8e1f0a11'],
      ['credentials', 'https://user:pass@api.dfx.swiss/pl'],
    ])('rejects %s', (_, value) => {
      expect(isDfxPaymentUrl(value)).toBe(false);
    });
  });

  it.each([
    ['missing', ''],
    ['without a host', 'data:application/json,{}'],
    ['a blob', 'blob:https://api.dfx.swiss/0b7c6c5e-6f43-4b8e-9a4f-2d1b8e1f0a11'],
  ])('accepts nothing when the API address is %s', (_, apiUrl) => {
    mockApi.url = apiUrl;

    expect(isDfxPaymentUrl('https://api.dfx.swiss/v1/lnurlp/pl_1')).toBe(false);
    expect(isDfxPaymentUrl('http://localhost:3000/v1/lnurlp/pl_1')).toBe(false);
    expect(isDfxPaymentUrl('data:application/json,{}')).toBe(false);
  });
});
