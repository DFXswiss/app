// /pl?lightning= recognises the LNURL of a passkey wallet's own Lightning address only in exactly the form the Receive
// screen encodes (Lnurl.addressToPaymentLink): https://<this build's address domain>/.well-known/lnurlp/<name>.

import { LIGHTNING_ADDRESS_DOMAINS } from '@dfx.swiss/wallet';
import { walletEnvForHost } from 'src/components/home/wallet/passkey-host';
import { lightningAddressDomain, lightningAddressOfLink } from 'src/util/lightning-address-link';
import { Lnurl } from 'src/util/lnurl';

const DOMAIN = 'dfx.swiss';
const NAME = '0123456789abcdef';
const WELL_KNOWN = `https://${DOMAIN}/.well-known/lnurlp/${NAME}`;

describe('lightningAddressOfLink', () => {
  it('recognises the LNURL of the Receive QR code of a registered address', () => {
    expect(lightningAddressOfLink(Lnurl.encode(WELL_KNOWN), DOMAIN)).toBe(`${NAME}@${DOMAIN}`);
    // the exact value the Receive screen puts into the QR code
    expect(lightningAddressOfLink(Lnurl.addressToLnurl(`${NAME}@${DOMAIN}`), DOMAIN)).toBe(`${NAME}@${DOMAIN}`);
    // bech32 in lower case is the same LNURL
    expect(lightningAddressOfLink(Lnurl.encode(WELL_KNOWN).toLowerCase(), DOMAIN)).toBe(`${NAME}@${DOMAIN}`);
  });

  it.each([
    ['another host', `https://example.org/.well-known/lnurlp/${NAME}`],
    ['a look-alike host', `https://dfx.swiss.example.org/.well-known/lnurlp/${NAME}`],
    ['a look-alike host without a dot', `https://dfxswiss/.well-known/lnurlp/${NAME}`],
    ['a host that ends in the domain', `https://evildfx.swiss/.well-known/lnurlp/${NAME}`],
    ['a subdomain', `https://pay.dfx.swiss/.well-known/lnurlp/${NAME}`],
    ['the domain in upper case', `https://DFX.SWISS/.well-known/lnurlp/${NAME}`],
    ['http', `http://dfx.swiss/.well-known/lnurlp/${NAME}`],
    ['a port', `https://dfx.swiss:8443/.well-known/lnurlp/${NAME}`],
    ['the default port written out', `https://dfx.swiss:443/.well-known/lnurlp/${NAME}`],
    ['credentials', `https://user:pass@dfx.swiss/.well-known/lnurlp/${NAME}`],
    ['a user name', `https://user@dfx.swiss/.well-known/lnurlp/${NAME}`],
    ['a query', `${WELL_KNOWN}?amount=1000`],
    ['an empty query', `${WELL_KNOWN}?`],
    ['a fragment', `${WELL_KNOWN}#x`],
    ['a trailing slash', `${WELL_KNOWN}/`],
    ['another path', `https://dfx.swiss/lnurlp/${NAME}`],
    ['another well-known path', `https://dfx.swiss/.well-known/lnurlpay/${NAME}`],
    ['a deeper path', `https://dfx.swiss/.well-known/lnurlp/x/${NAME}`],
    ['a dot segment', `https://dfx.swiss/.well-known/lnurlp/../lnurlp/${NAME}`],
    ['no name', 'https://dfx.swiss/.well-known/lnurlp/'],
    ['a name too short', 'https://dfx.swiss/.well-known/lnurlp/0123456789abcde'],
    ['a name too long', 'https://dfx.swiss/.well-known/lnurlp/0123456789abcdef0'],
    ['a name in upper case', 'https://dfx.swiss/.well-known/lnurlp/0123456789ABCDEF'],
    ['a name that is no hex', 'https://dfx.swiss/.well-known/lnurlp/alice'],
    ['a name with a percent sign', 'https://dfx.swiss/.well-known/lnurlp/%30123456789abcdef'],
    ['a DFX payment link', 'https://api.dfx.swiss/v1/lnurlp/pl_1'],
  ])('refuses %s', (_case, target) => {
    expect(lightningAddressOfLink(Lnurl.encode(target), DOMAIN)).toBeUndefined();
  });

  it('refuses a parameter that is no LNURL', () => {
    expect(lightningAddressOfLink(`${NAME}@${DOMAIN}`, DOMAIN)).toBeUndefined();
    expect(lightningAddressOfLink(WELL_KNOWN, DOMAIN)).toBeUndefined();
    expect(lightningAddressOfLink('LNURL1INVALID', DOMAIN)).toBeUndefined();
    expect(lightningAddressOfLink(`lightning:${Lnurl.encode(WELL_KNOWN)}`, DOMAIN)).toBeUndefined();
    expect(lightningAddressOfLink('', DOMAIN)).toBeUndefined();
    expect(lightningAddressOfLink(null, DOMAIN)).toBeUndefined();
    expect(lightningAddressOfLink(undefined, DOMAIN)).toBeUndefined();
  });

  it('refuses every link on a build without an address domain', () => {
    expect(lightningAddressOfLink(Lnurl.encode(WELL_KNOWN), undefined)).toBeUndefined();
  });

  it("takes only this build's domain, not the domain of another environment", () => {
    expect(lightningAddressOfLink(Lnurl.encode(WELL_KNOWN), 'dev.dfx.swiss')).toBeUndefined();
    expect(
      lightningAddressOfLink(Lnurl.encode(`https://dev.dfx.swiss/.well-known/lnurlp/${NAME}`), 'dev.dfx.swiss'),
    ).toBe(`${NAME}@dev.dfx.swiss`);
  });
});

describe('lightningAddressDomain', () => {
  it('is the domain the wallet package pins for the environment of the page host, as on the Receive screen', () => {
    for (const host of ['app.dfx.swiss', 'dev-app.dfx.swiss', 'stg-app.dfx.swiss', '127.0.0.1']) {
      expect(lightningAddressDomain(host)).toBe(LIGHTNING_ADDRESS_DOMAINS[walletEnvForHost(host)] ?? undefined);
    }
    expect(lightningAddressDomain('app.dfx.swiss')).toBe('dfx.swiss');
  });

  it('is undefined on a build without an address domain', () => {
    // 127.0.0.1 is the local environment, which has no address domain
    expect(LIGHTNING_ADDRESS_DOMAINS.loc).toBeNull();
    expect(lightningAddressDomain('127.0.0.1')).toBeUndefined();
  });

  it('reads the page host by default', () => {
    expect(lightningAddressDomain()).toBe(lightningAddressDomain(window.location.hostname));
  });
});
