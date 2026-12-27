import { LIGHTNING_ADDRESS_DOMAINS } from '@dfx.swiss/wallet';
import { walletEnvForHost } from '../components/home/wallet/passkey-host';
import { Lnurl } from './lnurl';

// The name of a Lightning address the passkey wallet registers (`lightningAddressName` of @dfx.swiss/wallet): the first
// 16 lower-case hex characters of its derivation.
const ADDRESS_NAME = /^[0-9a-f]{16}$/;

// The Lightning-address domain of this build: LIGHTNING_ADDRESS_DOMAINS of @dfx.swiss/wallet for the environment of the
// page host, the same source and the same environment as the Receive screen (`lightningAddressSource` of
// wallet-client.ts). Undefined where the environment has no address domain.
export function lightningAddressDomain(hostname: string = window.location.hostname): string | undefined {
  return LIGHTNING_ADDRESS_DOMAINS[walletEnvForHost(hostname)] ?? undefined;
}

// The Lightning address `name@domain` a `/pl?lightning=` parameter stands for, when it is the LNURL the Receive screen
// puts into the QR code of the wallet's own address (Lnurl.addressToPaymentLink): exactly
// `https://<domain>/.well-known/lnurlp/<name>`, with the domain of this build and a name in the format of a registered
// address. Anything else (another or a look-alike host, a subdomain, http, a port, credentials, a query, a fragment,
// another path or name) is undefined, and so is every link on a build without an address domain. It only reads the
// text: nothing is requested and nothing tells whether the address exists.
export function lightningAddressOfLink(
  lightning: string | null | undefined,
  domain: string | undefined = lightningAddressDomain(),
): string | undefined {
  if (!lightning || !domain) return undefined;

  const decoded = Lnurl.decode(lightning);
  const prefix = `https://${domain}/.well-known/lnurlp/`;
  if (decoded === undefined || !decoded.startsWith(prefix)) return undefined;

  const name = decoded.slice(prefix.length);
  return ADDRESS_NAME.test(name) ? `${name}@${domain}` : undefined;
}
