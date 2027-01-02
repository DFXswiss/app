import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page, Route } from '@playwright/test';
import {
  bytesToHex,
  decodeP2mrAddress,
  hexToBytes,
  p2mrAddress,
  p2mrScriptPubKey,
  serializeRawTx,
  type RawTx,
} from '@dfx.swiss/waystone';
import { BITCOIN_ONLY, fulfillJson as fulfillPlainJson, type WalletConfigFixture } from './passkey-wallet';

// The Waystone network of Testnet in the visual gate (passkey-expert-mode.spec.ts).
//
// The app offers Waystone only on the DEV host itself (src/util/waystone-wallet.ts, waystoneEnvironmentAllowed: a DEV
// or test build on dev-app.dfx.swiss), a strict rule this test keeps: the page is opened on https://dev-app.dfx.swiss,
// and serveDevHost answers every request to that origin from the gate's own dev server (localhost:3001), so the page
// runs the local test build under the DEV host name. Nothing reaches a deployed environment: the gate's proxy refuses
// every host outside localhost (playwright.config.ts), the DEV origin never leaves the test, and the wallet-api routes
// are answered here as everywhere in the gate.
//
// The Waystone routes of wallet-api are answered from the address the device registers, each answer with the rules
// generation (`rulesVersion: 3`) or, for a wallet-api that does not offer it yet, without it (`generation`): the device
// derives its triple key from the desk's fixed seed (WaystoneTripleWallet of @dfx.swiss/wallet), so the address is the
// same in every run, and these fixtures build every answer from its public key by the standard waystone.info alone
// defines (https://waystone.info/standard/). A prepared payment is a
// real unsigned transaction of the device's own coins, so the package's check passes, it signs on the device with all
// three keys (the SHRINCS signature in the page's WASM) and checks every witness; the submit answers its txid. wallet-api's
// payment confirmation (transactionPasskeyConfirmation) is off in this config, so the gate answers no confirmation
// without a ceremony; the unit tests of passkey-waystone.tsx cover the gate.

/** The DEV host, as the app and its wallet package name it. */
export const DEV_ORIGIN = 'https://dev-app.dfx.swiss';
/** The gate's dev server (playwright.config.ts, webServer). */
const LOCAL_ORIGIN = 'http://localhost:3001';

// How often a read (GET or HEAD) of the dev server is tried again after its connection broke. Playwright's fetch reuses
// idle keep-alive connections, and the dev server closes an idle one after a few seconds: a read sent on a connection the
// server is just closing ends in ECONNRESET (seen in the gate for a lazy chunk in /static/js/ and for the passkey card's
// /images/berge.jpg, release #2236 visual shard 8). A browser repeats such a read by itself; a read changes nothing on the
// dev server, so it is tried again here as well. Only ECONNRESET is tried again (Playwright's maxRetries), never another
// error and never a request that is no read.
const READ_RETRIES = 2;

/** A request that only reads from the dev server and may be sent again. */
function isRead(method: string): boolean {
  return method === 'GET' || method === 'HEAD';
}

/**
 * Serves the page of the DEV host from the gate's own dev server: every request to DEV_ORIGIN is fetched from
 * localhost:3001 with the same path and query and answered with that response. Every request of that origin needs this
 * route: the DEV host is never reached, so only the dev server can answer it. Only the dev server is reached: the app's
 * API calls go to their own address, which the specs answer, never to this origin. A read is tried up to READ_RETRIES
 * more times when its connection was reset; nothing else is tried again, and the timeouts are Playwright's own. No
 * redirect is followed, and a redirect answer fails the request, so the page never leaves localhost through it. A read
 * the page started can still run when the test ends (the passkey card's background picture, which no step waits for):
 * every spec that calls this (passkey-expert-mode.spec.ts) removes the page's routes with `page.unrouteAll({ behavior:
 * 'ignoreErrors' })` after each test, so the close of its context does not throw that read's fetch or fulfill into the
 * finished test. The dev server's live-reload socket on the DEV host is answered in the page and never connected.
 */
export async function serveDevHost(page: Page): Promise<void> {
  await page.route(
    (url) => url.origin === DEV_ORIGIN,
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const headers = { ...request.headers() };
      delete headers.host;
      delete headers.origin;
      delete headers.referer;
      const response = await route.fetch({
        url: `${LOCAL_ORIGIN}${url.pathname}${url.search}`,
        headers,
        maxRedirects: 0,
        maxRetries: isRead(request.method()) ? READ_RETRIES : 0,
      });
      // A redirect names its target in Location; a 304 of a cached asset names none and is answered as it is.
      if (response.headers().location !== undefined) {
        throw new Error(`the dev server redirected ${url.pathname}; the DEV host serves only the local dev server`);
      }
      await route.fulfill({ response });
    },
  );
  await page.routeWebSocket(
    (url) => url.host === new URL(DEV_ORIGIN).host,
    () => undefined,
  );
}

/** wallet-api's config for these tests: Bitcoin only, its Waystone switch on, the payment confirmation off. */
export const WAYSTONE_CONFIG: WalletConfigFixture = {
  ...BITCOIN_ONLY,
  // The two networks of Testnet, which the launch configuration leaves off.
  networks: { ...BITCOIN_ONLY.networks, BitcoinMutinynet: true, Waystone: true },
  features: { waystoneRegtest: true },
};

// Fixed transaction IDs of the history (64 hexadecimal characters, as wallet-api's node answers them).
const GRANT_TXID = '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b';
const RECEIVED_TXID = '0e3e2357e806b6cdb1f70b54c3a3a17b6714ee1f0e68bebb44a74b1efd512098';
const PAYMENT_TXID = '9b0fc92260312ce44e74ef369f5c66bbb85848f2eddd5a7a1cde251e54ccfdd5';
const QUEUED_TXID = '999e1c837c76a1b7fbb7e57baf87b309960f5ffefbf2a9b95dd890602272f644';

/** The stable address of the device, as the fixtures computed it from its registration. */
interface OwnOutput {
  address: string;
  scriptPubKey: string;
  leafScript: string;
  controlBlock: string;
}

// The values of the wallet profile, read from the pinned copy of the standard (src/__fixtures__/waystone-standard, its
// commit and SHA-256 in pin.json), so the fixtures hold no copy of their own.
const STANDARD = JSON.parse(
  readFileSync(path.join(__dirname, '../../src/__fixtures__/waystone-standard/sources.json'), 'utf8'),
) as {
  rulesVersion: number;
  merkle: { leafTag: string };
  leafVersion: string;
  keyTypes: { id: string; publicKeyBytes: number; signatureBytes: number }[];
  walletProfile: {
    keyType: string;
    scriptPrefix: string;
    scriptSuffix: string;
    scriptBytes: number;
    hashType: string;
    witness: string[];
  };
};
const PROFILE = STANDARD.walletProfile;
const TRIPLE_KEY = STANDARD.keyTypes.find(({ id }) => id === PROFILE.keyType);
if (!TRIPLE_KEY) throw new Error(`the pinned Waystone standard has no key type ${PROFILE.keyType}`);
const LEAF_VERSION = Number(STANDARD.leafVersion);
const TRIPLE_KEY_TYPE = Number(PROFILE.keyType);
const TRIPLE_KEY_BYTES = TRIPLE_KEY.publicKeyBytes;
const TRIPLE_SIGNATURE_BYTES = TRIPLE_KEY.signatureBytes;
const TRIPLE_SCRIPT_BYTES = PROFILE.scriptBytes;
/** The one hash type of wallet-api's payments (SIGHASH_ALL). */
const SIGHASH_ALL = Number(PROFILE.hashType);
/** wallet-api's own name of the triple key; the standard does not define it. */
const TRIPLE_KEY_NAME = 'secp256k1+secp521r1+shrincs';

function sha256(...parts: Uint8Array[]): Uint8Array {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
}

/**
 * The device's output of its triple key, from the key it registers, by the wallet profile of
 * https://waystone.info/standard/ and not by the package the device uses. Any other key, also one of an earlier
 * generation, is refused, as wallet-api refuses it.
 */
function ownOutput(publicKey: string): OwnOutput {
  const key = hexToBytes(publicKey);
  if (key.length !== TRIPLE_KEY_BYTES || key[0] !== TRIPLE_KEY_TYPE) {
    throw new Error(`the device registered a key of ${key.length} bytes and type ${key[0]}, not the triple key`);
  }
  const script = new Uint8Array([...hexToBytes(PROFILE.scriptPrefix), ...key, ...hexToBytes(PROFILE.scriptSuffix)]);
  const tag = sha256(new TextEncoder().encode(STANDARD.merkle.leafTag));
  const merkleRoot = sha256(tag, tag, new Uint8Array([LEAF_VERSION, script.length]), script);
  return {
    address: p2mrAddress(merkleRoot, 'regtest'),
    scriptPubKey: bytesToHex(p2mrScriptPubKey(merkleRoot)),
    leafScript: bytesToHex(script),
    controlBlock: bytesToHex(new Uint8Array([LEAF_VERSION])),
  };
}

/**
 * The fee wallet-api sets for a payment of the triple key with `inputs` inputs: the exact virtual size of the signed
 * payment with two P2MR outputs at 1 sat/vB, every witness exactly signature, leaf script and control block, at least
 * 1000 sats. 1670 sats for one input.
 */
export function tripleFeeSats(inputs: number): number {
  const compactSize = (value: number) => (value < 0xfd ? 1 : 3);
  const outputs = 2;
  const base = 4 + compactSize(inputs) + inputs * 41 + compactSize(outputs) + outputs * (8 + 1 + 34) + 4;
  const element = (bytes: number) => compactSize(bytes) + bytes;
  const elements: Record<string, number> = {
    signature: TRIPLE_SIGNATURE_BYTES,
    script: TRIPLE_SCRIPT_BYTES,
    controlBlock: 1,
  };
  const witnessPerInput = PROFILE.witness.reduce(
    (sum, name) => sum + element(elements[name]),
    compactSize(PROFILE.witness.length),
  );
  const vsize = Math.ceil((base * 4 + 2 + inputs * witnessPerInput) / 4);
  return Math.max(1000, vsize);
}

/** The txid of a transaction: double SHA-256 of its serialization without witnesses, in display order. */
function txidOf(tx: RawTx): string {
  const once = createHash('sha256').update(serializeRawTx(tx, false)).digest();
  return Buffer.from(createHash('sha256').update(once).digest()).reverse().toString('hex');
}

export type WaystoneGrantFixture = 'confirmed' | 'pending' | 'failed' | 'retired';

/** The address of an earlier generation of the account, the address of a retired grant. */
const EARLIER_ADDRESS = p2mrAddress(hexToBytes('33'.repeat(32)), 'regtest');

/** How the Waystone routes answer; the test may change it between two steps (the next answer follows it). */
export interface WaystoneFixture {
  // `shared` (default) or another mode of wallet-api's account answer.
  mode: 'shared' | 'isolated';
  // The rules generation wallet-api names in its answers (default: `rulesVersion` of the standard), or none: a wallet-api
  // that does not offer it yet.
  generation: number | undefined;
  // The welcome grant of the account: confirmed with two coins and a history (default), pending (a new wallet without
  // coins), failed, or retired (paid to an earlier address of the account: the current address has no coins and nothing
  // received).
  grant: WaystoneGrantFixture;
  // The node of wallet-api's account answer.
  node: 'ok' | 'unavailable';
  // How the account read answers: as above, a 500 (the server does not answer), 429 WaystoneRateLimited (the calls of
  // the account's hour are used), or no answer at all.
  account: 'ok' | 'error' | 'limited' | 'hold';
  // How the registration answers: as wallet-api does, 409 WaystoneStableAddressLocked, 400 WaystoneKeyTypeRetired
  // (wallet-api refuses the key of the wallet), or no answer at all.
  address: 'ok' | 'locked' | 'key-refused' | 'hold';
  // How prepare answers: a payment of the own coins, or 422 WaystoneInsufficientFunds.
  prepare: 'ok' | 'insufficient';
  // How submit answers: queued with the txid of the signed payment, 409 WaystonePrepareStale (the
  // prepare was not made from the account's current key), no answer until `release` is called, or an answer of the server
  // in front of wallet-api without its code (502), which leaves open whether the payment was sent.
  submit: 'ok' | 'stale' | 'hold' | 'unknown';
}

export interface WaystoneRoutes {
  fixture: WaystoneFixture;
  /** The address the device registered, once it did. */
  own: () => string | undefined;
  /** The requests the page made to these routes, as method and last path segment, in order. */
  requests: string[];
  /** Answers a held submit. */
  release: () => void;
}

/**
 * Answers wallet-api's Waystone routes (`/v1/wallet/waystone/regtest/live/*`) before the desk routes. Called after
 * openDesk, so these routes take precedence over the desk's (Playwright tries the newest route first).
 */
export async function installWaystoneRoutes(page: Page, patch: Partial<WaystoneFixture> = {}): Promise<WaystoneRoutes> {
  const requests: string[] = [];
  const fixture: WaystoneFixture = {
    mode: 'shared',
    generation: STANDARD.rulesVersion,
    grant: 'confirmed',
    node: 'ok',
    account: 'ok',
    address: 'ok',
    prepare: 'ok',
    submit: 'ok',
    ...patch,
  };
  let own: OwnOutput | undefined;
  let prepared: { prepareId: string; txid: string } | undefined;
  let releaseSubmit: () => void = () => undefined;
  const submitHeld = new Promise<void>((resolve) => (releaseSubmit = resolve));
  const never = new Promise<void>(() => undefined);

  const grantOf = (address: string): Record<string, unknown> => {
    if (fixture.grant === 'pending') {
      return {
        status: 'pending',
        amountSats: 10000,
        address,
        txid: null,
        height: null,
        confirmations: 0,
        reason: null,
      };
    }
    if (fixture.grant === 'retired') {
      return {
        status: 'confirmed',
        amountSats: 10000,
        address: EARLIER_ADDRESS,
        txid: GRANT_TXID,
        height: 101,
        confirmations: 6,
        reason: null,
        retired: true,
      };
    }
    if (fixture.grant === 'failed') {
      return {
        status: 'failed',
        amountSats: 10000,
        address,
        txid: null,
        height: null,
        confirmations: null,
        reason: 'The operator reserve is empty.',
      };
    }
    return {
      status: 'confirmed',
      amountSats: 10000,
      address,
      txid: GRANT_TXID,
      height: 101,
      confirmations: 6,
      reason: null,
    };
  };

  const coins = (): { txid: string; vout: number; amountSats: number; height: number; confirmations: number }[] =>
    fixture.grant === 'confirmed'
      ? [
          { txid: GRANT_TXID, vout: 0, amountSats: 10000, height: 101, confirmations: 6 },
          { txid: RECEIVED_TXID, vout: 1, amountSats: 3000, height: 105, confirmations: 2 },
        ]
      : [];

  const account = (address: string): Record<string, unknown> => {
    const confirmed = fixture.grant === 'confirmed';
    const utxos = coins();
    return {
      address,
      keyType: TRIPLE_KEY_NAME,
      balanceSats: utxos.reduce((sum, coin) => sum + coin.amountSats, 0),
      utxos,
      faucet: { remaining: 0, nextAt: null, requests: [] },
      payments: confirmed
        ? [
            {
              id: 'payment-1',
              txid: PAYMENT_TXID,
              status: 'confirmed',
              blockHash: 'ab'.repeat(32),
              height: 104,
              reason: null,
              createdAt: '2026-12-18T10:00:00.000Z',
            },
            {
              id: 'payment-2',
              txid: QUEUED_TXID,
              status: 'queued',
              blockHash: null,
              height: null,
              reason: null,
              createdAt: '2026-12-18T11:00:00.000Z',
            },
          ]
        : [],
      node: { status: fixture.node, height: fixture.node === 'ok' ? 106 : null },
      explorerUrl: 'https://waystone.info/',
      mode: fixture.mode,
      welcomeGrant: grantOf(address),
      incoming: confirmed
        ? [
            { txid: RECEIVED_TXID, vout: 1, amountSats: 3000, height: 105, confirmations: 2, kind: 'received' },
            { txid: GRANT_TXID, vout: 0, amountSats: 10000, height: 101, confirmations: 6, kind: 'welcomeGrant' },
          ]
        : [],
    };
  };

  await page.route('**/v1/wallet/waystone/regtest/live/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
    requests.push(`${method} ${path.split('/').pop()}`);
    // Every answer 200 of wallet-api names its rules generation; one that does not offer this generation names none, and
    // an error names its code only (docs/waystone-rules.md of wallet-api, "The contract of the live path").
    const fulfillJson = (to: Route, answer: Record<string, unknown>, status = 200) =>
      fulfillPlainJson(
        to,
        status === 200 && fixture.generation ? { ...answer, rulesVersion: fixture.generation } : answer,
        status,
      );

    if (method === 'POST' && path.endsWith('/address')) {
      if (fixture.address === 'hold') return never;
      if (fixture.address === 'key-refused') {
        return fulfillJson(
          route,
          { statusCode: 400, code: 'WaystoneKeyTypeRetired', message: 'WaystoneKeyTypeRetired' },
          400,
        );
      }
      if (fixture.address === 'locked') {
        return fulfillJson(
          route,
          { statusCode: 409, code: 'WaystoneStableAddressLocked', message: 'WaystoneStableAddressLocked' },
          409,
        );
      }
      own = ownOutput(String(body.publicKey));
      if (own.address !== body.address) throw new Error('the device registered another address than its key gives');
      return fulfillJson(route, {
        address: own.address,
        scriptPubKey: own.scriptPubKey,
        keyType: TRIPLE_KEY_NAME,
        welcomeGrant: grantOf(own.address),
      });
    }

    if (method === 'GET' && path.endsWith('/account')) {
      if (fixture.account === 'hold') return never;
      if (fixture.account === 'error') {
        return fulfillJson(route, { statusCode: 500, message: 'Internal server error' }, 500);
      }
      if (fixture.account === 'limited') {
        return fulfillJson(
          route,
          { statusCode: 429, code: 'WaystoneRateLimited', message: 'WaystoneRateLimited', retryAfter: 1_800 },
          429,
        );
      }
      // Before a registration wallet-api names no address (the device registers its stable one first).
      if (!own) {
        return fulfillJson(route, {
          ...account(''),
          address: null,
          keyType: null,
          balanceSats: 0,
          utxos: [],
          payments: [],
          incoming: [],
          welcomeGrant: null,
        });
      }
      return fulfillJson(route, account(own.address));
    }

    if (method === 'POST' && path.endsWith('/prepare')) {
      if (!own) throw new Error('prepare before the registration');
      const amountSats = Number(body.amountSats);
      // As wallet-api prepares a payment of the triple key: the largest coins first, at most eight, until the amount
      // and the fee of the inputs taken so far are covered; the fee is that of the chosen inputs, the change the rest.
      const spent: ReturnType<typeof coins> = [];
      let sum = 0;
      for (const coin of [...coins()].sort((a, b) => b.amountSats - a.amountSats)) {
        if ((spent.length > 0 && sum >= amountSats + tripleFeeSats(spent.length)) || spent.length === 8) break;
        spent.push(coin);
        sum += coin.amountSats;
      }
      const feeSats = tripleFeeSats(Math.max(spent.length, 1));
      if (fixture.prepare === 'insufficient' || sum < amountSats + feeSats) {
        return fulfillJson(
          route,
          { statusCode: 422, code: 'WaystoneInsufficientFunds', message: 'WaystoneInsufficientFunds' },
          422,
        );
      }
      const changeSats = sum - amountSats - feeSats;
      const destination = p2mrScriptPubKey(decodeP2mrAddress(String(body.destination)).merkleRoot);
      const tx: RawTx = {
        version: 2,
        inputs: spent.map((coin) => ({
          txid: hexToBytes(coin.txid).reverse(),
          vout: coin.vout,
          scriptSig: new Uint8Array(0),
          sequence: 0xfffffffd,
          witness: [],
        })),
        outputs: [
          { amount: BigInt(amountSats), script: destination },
          ...(changeSats > 0 ? [{ amount: BigInt(changeSats), script: hexToBytes(own.scriptPubKey) }] : []),
        ],
        lockTime: 0,
      };
      prepared = { prepareId: 'waystone-prepare-1', txid: txidOf(tx) };
      return fulfillJson(route, {
        prepareId: prepared.prepareId,
        unsignedTx: bytesToHex(serializeRawTx(tx, false)),
        prevouts: spent.map((coin) => ({ amountSats: coin.amountSats, scriptPubKey: own?.scriptPubKey })),
        inputs: spent.map((_, index) => ({
          index,
          leafScript: own?.leafScript,
          controlBlock: own?.controlBlock,
        })),
        hashType: SIGHASH_ALL,
        keyVersion: TRIPLE_KEY_TYPE,
        feeSats,
        changeSats,
        expiresAt: '2026-12-18T12:10:00.000Z',
      });
    }

    if (method === 'POST' && path.endsWith('/submit')) {
      if (!prepared) throw new Error('submit before prepare');
      if (fixture.submit === 'stale') {
        return fulfillJson(
          route,
          { statusCode: 409, code: 'WaystonePrepareStale', message: 'WaystonePrepareStale' },
          409,
        );
      }
      if (fixture.submit === 'unknown') return fulfillJson(route, { message: 'Bad Gateway' }, 502);
      if (fixture.submit === 'hold') await submitHeld;
      return fulfillJson(route, { paymentId: 'payment-3', txid: prepared.txid, status: 'queued' });
    }

    return fulfillJson(route, { statusCode: 404, code: 'NotFound', message: 'Not mocked' }, 404);
  });

  return { fixture, own: () => own?.address, requests, release: () => releaseSubmit() };
}

/**
 * A Waystone address of another wallet, the destination of the payments: a regtest P2MR address of a fixed merkle root.
 * Only its address is used; nothing is ever signed for it.
 */
export const WAYSTONE_DESTINATION = p2mrAddress(hexToBytes('22'.repeat(32)), 'regtest');
