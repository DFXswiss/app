// utils.ts imports @dfx.swiss/react, which Jest cannot load as an ES module
jest.mock('@dfx.swiss/react', () => ({}));

import { isKnownReturnTarget } from '../util/return-target';

describe('isKnownReturnTarget', () => {
  it.each([
    'dfxtaro://?wallet-id=w1',
    'dfxtaro:',
    'dfxtaro://any/path?x=1',
    'bitcoindfx://',
    'bitcoindfx:any/path?x=1',
    'deuro-wallet://dfx/callback',
    'deuro-wallet://dfx/callback?status=done',
    'frankencoin-wallet://dfx/callback',
    'frankencoin-wallet://dfx/callback?status=done',
    'https://deep.edge.app/redirect/payment/dfx/',
    'https://deep.edge.app/redirect/payment/dfx/order?id=1',
    'https://deep.edge.app:443/redirect/payment/dfx/',
    'https://app.coinsnap.io/',
    'https://app.coinsnap.io',
    'https://app.coinsnap.io/any/path?x=1',
    'http://localhost:3001/x',
    'http://127.0.0.1:3001/x',
  ])('accepts the known return target %s', (uri) => {
    expect(isKnownReturnTarget(uri)).toBe(true);
  });

  it.each([
    'DFXTARO://?wallet-id=w1',
    'BitcoinDFX:any',
    'DEURO-WALLET://DFX/callback',
    'Frankencoin-Wallet://Dfx/callback',
    'HTTPS://DEEP.EDGE.APP/redirect/payment/dfx/',
    'https://App.Coinsnap.IO/',
  ])('accepts the upper-case scheme and host variant %s', (uri) => {
    expect(isKnownReturnTarget(uri)).toBe(true);
  });

  it.each([
    'https://example.com/',
    'https://partner.example/return/',
    'https://app.dfx.swiss/',
    'mywallet://callback',
    'bitcoin:bc1q0000000000000000000000000000000000000000',
    'dfxtaro2://',
    'xdfxtaro://',
  ])('refuses the unlisted target %s', (uri) => {
    expect(isKnownReturnTarget(uri)).toBe(false);
  });

  it.each([
    'https://deep.edge.app.evil.example/redirect/payment/dfx/',
    'https://deep.edge.app@evil.example/redirect/payment/dfx/',
    'https://evil.example/?x=https://deep.edge.app/redirect/payment/dfx/',
    'https://evil.example/https://deep.edge.app/redirect/payment/dfx/',
    'https://deep.edge.app/redirect/payment/dfxx/',
    'https://deep.edge.app/redirect/payment/dfx',
    'https://deep.edge.app/redirect/payment/DFX/',
    'https://deep.edge.app/redirect/payment/dfx/../../other/',
    'https://deep.edge.app/redirect/payment/dfx/%2e%2e/%2e%2e/other/',
    'https://deep.edge.app/',
    'https://sub.deep.edge.app/redirect/payment/dfx/',
    'https://edge.app/redirect/payment/dfx/',
    'https://deep.edge.app:8443/redirect/payment/dfx/',
    'https://user@deep.edge.app/redirect/payment/dfx/',
    'https://user:pass@deep.edge.app/redirect/payment/dfx/',
    'https://:pass@deep.edge.app/redirect/payment/dfx/',
    'http://deep.edge.app/redirect/payment/dfx/',
    'https://app.coinsnap.io.evil.example/',
    'https://app.coinsnap.io@evil.example/',
    'https://evil.example\\@app.coinsnap.io/',
    'https://evil.app.coinsnap.io/',
    'https://coinsnap.io/',
    'https://app.coinsnap.io:8443/',
    'https://user@app.coinsnap.io/',
    'HTTPS://DEEP.EDGE.APP.EVIL.EXAMPLE/redirect/payment/dfx/',
    'HTTPS://APP.COINSNAP.IO.EVIL.EXAMPLE/',
    'deuro-wallet://evil/callback',
    'deuro-wallet://dfx/other',
    'deuro-wallet://dfx/callback/more',
    'deuro-wallet://dfx:1/callback',
    'deuro-wallet://user@dfx/callback',
    'deuro-wallet://user:pass@dfx/callback',
    'deuro-wallet://:pass@dfx/callback',
    'deuro-wallet:dfx/callback',
    'frankencoin-wallet://evil/callback',
    'frankencoin-wallet://dfx/CALLBACK',
    'deuro-wallet.evil://dfx/callback',
  ])('refuses the look-alike %s', (uri) => {
    expect(isKnownReturnTarget(uri)).toBe(false);
  });

  it.each(['javascript:alert(1)', 'data:text/html,x', 'http://evil.com', 'http://localhost@evil.com', '', 'not a uri'])(
    'refuses the unsafe or unparsable value %s',
    (uri) => {
      expect(isKnownReturnTarget(uri)).toBe(false);
    },
  );
});
