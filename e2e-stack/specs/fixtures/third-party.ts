/**
 * A third-party LNURL server for the Lightning cases (specs/spark-lightning.spec.ts): a Lightning address or an
 * LNURL-pay of a host that is not the DFX API, whose pay request and invoice the device fetches itself from the browser
 * (owner decision D2). The harness runs no such server: it stands in for one inside the browser of the case, as a route
 * of the page (`standInLnurlServer`), the way the harness replaces every external provider. wallet-api and its sync
 * service never ask it.
 *
 * Its invoices are BOLT11 invoices on Bitcoin mainnet (`lnbc`), the network the shapes of wallet-api's Spark simulator
 * have, with the description hash of the server's metadata (LUD-06), signed by a test key of this file. The simulator
 * pays an invoice that none of its wallets issued to its simulated external sink at once (wallet-api
 * `docs/sync-service.md`, "Spark simulator"), so the proof of a payment is wallet-api's send row and the invoice this
 * server issued.
 *
 * What it does not show: the browser's CORS check. Chromium applies none to an answer of a route
 * (`route.fulfill`): an answer without `Access-Control-Allow-Origin` reaches the page all the same. So no case here
 * proves how the app ends when a real server's CORS refuses the device's request.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { utils } from 'ethers';

/** The host of the stand-in: a public name over https on the default port, as the device asks only such a server. */
export const MERCHANT_HOST = 'merchant.e2e.test';

/** An invoice the stand-in issued: the name of its pay request (`shop` or `plain`), the invoice and its sats. */
export type IssuedInvoice = { name: string; invoice: string; sats: number };

/** A request of the device the stand-in answered: path and status. */
export type ThirdPartyRequest = { host: string; path: string; status: number };

export type LnurlServer = {
  /** Every request of the device the stand-in answered, in order. */
  readonly requests: ThirdPartyRequest[];
  /** Every invoice it issued, in order. */
  readonly invoices: IssuedInvoice[];
};

// ---------------------------------------------------------------------------------------------------------------------
// BOLT11 on Bitcoin mainnet (BOLT #11), signed by the test key of this file
// ---------------------------------------------------------------------------------------------------------------------

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
/** The test key of the stand-in's Lightning node: a fixed play key, it holds and signs nothing else. */
const NODE_KEY = new utils.SigningKey(`0x${'42'.repeat(32)}`);

function polymod(values: number[]): number {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i += 1) if ((top >> i) & 1) chk ^= GEN[i];
  }
  return chk;
}

/** bech32 (BIP-173, no length limit, as BOLT #11 has none) of five-bit `words` with the prefix `hrp`. */
export function bech32Encode(hrp: string, words: number[]): string {
  const expanded = [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
  const mod = polymod([...expanded, ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >> (5 * (5 - i))) & 31);
  return `${hrp}1${[...words, ...checksum].map((w) => CHARSET[w]).join('')}`;
}

/** Bytes as five-bit words, the last one padded with zero bits. */
function toWords(bytes: Uint8Array): number[] {
  const words: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc = ((acc << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >> bits) & 31);
    }
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  return words;
}

/** Five-bit words as bytes, the last one padded with zero bits (the signed data of BOLT #11). */
function wordsToBytes(words: number[]): Buffer {
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const word of words) {
    acc = ((acc << 5) | word) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  if (bits > 0) bytes.push((acc << (8 - bits)) & 0xff);
  return Buffer.from(bytes);
}

/** A non-negative integer as big-endian five-bit words, at least `minWords` long. */
function intWords(value: number, minWords = 1): number[] {
  const words: number[] = [];
  let rest = value;
  while (rest > 0 || words.length < minWords) {
    words.unshift(rest % 32);
    rest = Math.floor(rest / 32);
  }
  return words;
}

function tagged(tag: number, data: number[]): number[] {
  return [tag, ...intWords(data.length, 2), ...data];
}

const sha256 = (data: string | Buffer): Buffer => createHash('sha256').update(data).digest();

/**
 * A BOLT11 invoice on Bitcoin mainnet over `sats` (in nano-bitcoin, `10n` is one sat), with a new payment hash and
 * secret, the description hash of `metadata` (LUD-06) or the plain `description`, running out after `expirySeconds`,
 * signed by the test key of this file.
 */
export function mainnetInvoice(options: {
  sats: number;
  metadata?: string;
  description?: string;
  expirySeconds?: number;
}): string {
  const hrp = `lnbc${options.sats * 10}n`;
  const description =
    options.metadata !== undefined
      ? tagged(23, toWords(sha256(options.metadata)))
      : tagged(13, toWords(Buffer.from(options.description ?? '', 'utf8')));
  const words = [
    ...intWords(Math.floor(Date.now() / 1000), 7),
    ...tagged(1, toWords(randomBytes(32))),
    ...tagged(16, toWords(randomBytes(32))),
    ...description,
    ...tagged(6, intWords(options.expirySeconds ?? 3600)),
    ...tagged(24, intWords(18)),
    // var_onion_optin (bit 8) and payment_secret (bit 14), as every invoice of today carries them.
    ...tagged(5, intWords((1 << 14) | (1 << 8))),
  ];
  const digest = sha256(Buffer.concat([Buffer.from(hrp, 'utf8'), wordsToBytes(words)]));
  const signature = NODE_KEY.signDigest(digest);
  const signed = Buffer.concat([
    Buffer.from(utils.arrayify(signature.r)),
    Buffer.from(utils.arrayify(signature.s)),
    Buffer.from([signature.recoveryParam]),
  ]);
  return bech32Encode(hrp, [...words, ...toWords(signed)]);
}

/** LNURL (LUD-01) of a URL: bech32 with the prefix `lnurl`, upper case as merchants print it. */
export function lnurlEncode(url: string): string {
  return bech32Encode('lnurl', toWords(Buffer.from(url, 'utf8'))).toUpperCase();
}

// ---------------------------------------------------------------------------------------------------------------------
// The stand-in server
// ---------------------------------------------------------------------------------------------------------------------

const PAY_REQUEST = /^\/(?:\.well-known\/lnurlp|lnurlp)\/([a-z0-9]+)$/;
const CALLBACK = /^\/lnurlp\/([a-z0-9]+)\/callback$/;

/**
 * Lets the device of `page` reach a third-party LNURL server on `MERCHANT_HOST`: the Lightning address
 * `shop@merchant.e2e.test` (`/.well-known/lnurlp/shop`) and the plain LNURL-pay `/lnurlp/plain`. Each pay request names
 * a callback on the same origin; each callback issues a new invoice over the asked amount with the description hash of
 * that pay request's metadata. Answers carry `Access-Control-Allow-Origin: *`, as a server the device may read.
 * Registered after `isolateFromExternalHosts`, so it is asked first for this host.
 */
export async function standInLnurlServer(page: Page): Promise<LnurlServer> {
  const server: LnurlServer = { requests: [], invoices: [] };
  await page.route(
    (url) => url.hostname === MERCHANT_HOST,
    async (route) => {
      const url = new URL(route.request().url());
      const answer = (status: number, body: unknown) => {
        server.requests.push({ host: url.hostname, path: url.pathname, status });
        return route.fulfill({
          status,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify(body),
        });
      };
      const metadata = (name: string) => JSON.stringify([['text/plain', `E2E merchant ${name}`]]);
      const payRequest = PAY_REQUEST.exec(url.pathname);
      if (url.protocol === 'https:' && payRequest) {
        const name = payRequest[1];
        return answer(200, {
          tag: 'payRequest',
          callback: `https://${MERCHANT_HOST}/lnurlp/${name}/callback`,
          minSendable: 1_000,
          maxSendable: 100_000_000,
          metadata: metadata(name),
        });
      }
      const callback = CALLBACK.exec(url.pathname);
      const msat = Number(url.searchParams.get('amount'));
      if (url.protocol === 'https:' && callback && Number.isInteger(msat) && msat >= 1_000 && msat % 1_000 === 0) {
        const name = callback[1];
        const sats = msat / 1_000;
        const invoice = mainnetInvoice({ sats, metadata: metadata(name) });
        server.invoices.push({ name, invoice, sats });
        return answer(200, { pr: invoice, routes: [] });
      }
      return answer(404, { status: 'ERROR', reason: 'not found' });
    },
  );
  return server;
}
