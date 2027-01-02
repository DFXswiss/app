/**
 * Stand-in for Trezor Suite, the external program Trezor Connect 10 (@trezor/connect-web) runs every Trezor call in. It is
 * mocked like a provider: the frontend, the real Trezor Connect 10 in the page, the API and the database stay real.
 *
 * - Suite desktop: Connect calls `ws://127.0.0.1:21335/connect-ws`. `serveSuiteDesktop` answers that WebSocket in the
 *   page (page.routeWebSocket, so no socket leaves the browser) with the keys of a test seed: addresses, address lists
 *   and message signatures in the formats a Trezor returns, which the API verifies, and public keys (`getPublicKey`)
 *   for the hardware wallet signer of the passkey wallet, which wallet-api receives as an account key.
 * - Suite Web: without Suite desktop, Connect opens the Suite Web popup and its hidden bootstrap frame on
 *   https://suite.trezor.io. `serveSuiteWebRefusingHandshake` answers that frame the way Suite Web does when it cannot
 *   start (`channel-handshake-error`, here `storage-access-denied`).
 */
import type { Page, Route, WebSocketRoute } from '@playwright/test';
import { ethers } from 'ethers';
import { segwitV0Address, testnetPublicKey } from './bip84';

/** The seed of the stand-in Trezor: the public development mnemonic, so its addresses are new to the harness. */
export const TREZOR_TEST_MNEMONIC = 'test test test test test test test test test test test junk';

const SUITE_DESKTOP = 'ws://127.0.0.1:21335/connect-ws';
const SUITE_WEB = 'https://suite.trezor.io';
const BOOTSTRAP = '@trezor/connect-bootstrap-iframe';
const CONNECT_WEB = '@trezor/connect-web';

function node(path: string): ethers.utils.HDNode {
  return ethers.utils.HDNode.fromMnemonic(TREZOR_TEST_MNEMONIC).derivePath(path);
}

/** The native SegWit (P2WPKH) address of a BIP-84 path: `bc1q…` for coin type 0, `bcrt1q…` of regtest for 1. */
export function trezorBitcoinAddress(path: string): string {
  const prefix = path.startsWith("m/84'/0'/") ? 'bc' : path.startsWith("m/84'/1'/") ? 'bcrt' : undefined;
  if (!prefix) throw new Error(`trezorBitcoinAddress: only BIP-84 paths of mainnet and regtest, got ${path}`);
  const hash160 = ethers.utils.arrayify(ethers.utils.ripemd160(ethers.utils.sha256(node(path).publicKey)));
  return segwitV0Address(prefix, hash160);
}

/** The Ethereum address of a BIP-44 path. */
export function trezorEthereumAddress(path: string): string {
  return ethers.utils.computeAddress(node(path).publicKey);
}

function varint(length: number): Uint8Array {
  if (length < 0xfd) return Uint8Array.of(length);
  return Uint8Array.of(0xfd, length & 0xff, length >> 8);
}

/**
 * A Bitcoin message signature as a Trezor returns it for a native SegWit address: base64 of a compact recoverable
 * signature over the Bitcoin signed-message hash, header byte 39 + recovery id (BIP-137, P2WPKH).
 */
export function trezorBitcoinSignature(path: string, message: string): string {
  const text = ethers.utils.toUtf8Bytes(message);
  const prefix = ethers.utils.toUtf8Bytes('\x18Bitcoin Signed Message:\n');
  const digest = ethers.utils.sha256(ethers.utils.sha256(ethers.utils.concat([prefix, varint(text.length), text])));
  const signature = new ethers.utils.SigningKey(node(path).privateKey).signDigest(digest);
  const bytes = ethers.utils.concat([[39 + signature.recoveryParam], signature.r, signature.s]);
  return Buffer.from(bytes).toString('base64');
}

/** An Ethereum message signature as a Trezor returns it: personal_sign, hex without `0x`. */
async function trezorEthereumSignature(path: string, message: string): Promise<string> {
  const signature = await new ethers.Wallet(node(path).privateKey).signMessage(message);
  return signature.slice(2);
}

/** The master fingerprint of the test seed, as Connect answers fingerprints: a 32-bit number. */
export function trezorMasterFingerprint(): number {
  return Number(ethers.utils.HDNode.fromMnemonic(TREZOR_TEST_MNEMONIC).fingerprint);
}

const HARDENED = 0x80000000;

/**
 * Connect's answer to `getPublicKey` (an `HDNodeResponse`): the public node of `path`, serialized for `coin` (a `tpub`
 * for `regtest` and `test`, else an `xpub`, as for Bitcoin, which `_v9_compat` without a coin means), `fingerprint` the
 * parent's fingerprint and no `rootFingerprint`, so the signer asks for `m/0'` to learn the master fingerprint.
 */
export function trezorPublicKey(path: string, coin?: string): Record<string, unknown> {
  const derived = node(path);
  const xpub = derived.neuter().extendedKey;
  const indexes = path
    .split('/')
    .slice(1)
    .map((part) => (part.endsWith("'") ? (Number(part.slice(0, -1)) | HARDENED) >>> 0 : Number(part)));
  return {
    path: indexes,
    serializedPath: path,
    childNum: derived.index >>> 0,
    xpub: coin === 'regtest' || coin === 'test' ? testnetPublicKey(xpub) : xpub,
    chainCode: derived.chainCode.slice(2),
    publicKey: derived.publicKey.slice(2),
    fingerprint: Number(derived.parentFingerprint),
    depth: derived.depth,
  };
}

type Params = {
  method: string;
  path?: string;
  coin?: string;
  bundle?: { path: string }[];
  message?: string;
};
type Answer = { success: true; payload: unknown } | { success: false; error: { message: string; code: string } };

async function answerCall({ method, path, coin, bundle, message }: Params): Promise<Answer> {
  const address = (p: string) => (method === 'getAddress' ? trezorBitcoinAddress(p) : trezorEthereumAddress(p));

  switch (method) {
    case 'getPublicKey':
      return { success: true, payload: trezorPublicKey(path as string, coin) };
    case 'getAddress':
    case 'ethereumGetAddress':
      if (bundle) return { success: true, payload: bundle.map((b) => ({ path: b.path, address: address(b.path) })) };
      return { success: true, payload: { path, address: address(path as string) } };
    case 'signMessage':
      return {
        success: true,
        payload: {
          address: trezorBitcoinAddress(path as string),
          signature: trezorBitcoinSignature(path as string, message as string),
        },
      };
    case 'ethereumSignMessage':
      return {
        success: true,
        payload: {
          address: trezorEthereumAddress(path as string),
          signature: await trezorEthereumSignature(path as string, message as string),
        },
      };
    default:
      return { success: false, error: { message: `Unexpected method ${method}`, code: 'Failure_UnknownCode' } };
  }
}

// The answer of Trezor Connect when the user closes the Suite dialog (or the Suite Web popup) during a call.
const CLOSED: Answer = { success: false, error: { message: 'Popup closed', code: 'Method_Interrupted' } };

/**
 * How long the user takes in `slow` mode to confirm a call in Suite: longer than the 20 seconds Trezor Connect gives a
 * message on this socket that has no deadline of its own (a cancel, for example), after which Connect rejects every
 * call still waiting and closes the socket.
 */
export const SLOW_CONFIRM_MS = 25000;

export interface SuiteDesktop {
  /**
   * `answer`: Suite answers every call; `close`: the user closes the Suite dialog of the next call; `slow`: the user
   * leaves the Suite dialog of the next call open for good and confirms each later call after SLOW_CONFIRM_MS; `hold`:
   * Suite answers every call but keeps each signature open until the test confirms it with `confirmSignature`.
   */
  mode: 'answer' | 'close' | 'slow' | 'hold';
  /** The Connect methods Suite was asked for, in order, with the path or the number of bundled paths. */
  calls: string[];
  /** The types of the messages Connect sent besides calls (handshakes, pings, cancels), in order. */
  notices: string[];
  /** Whether Connect closed the socket. */
  closed: boolean;
  /** In `hold` mode: confirms the signature Suite was asked for as the `index`-th (from 0), whenever the test says. */
  confirmSignature: (index: number) => Promise<void>;
}

/**
 * Answers Connect's WebSocket to Suite desktop in this page. Like Suite desktop, it answers the handshake and pings and
 * never answers a cancel (`core-call-cancel`): Suite desktop only passes a cancel on to its window.
 */
export async function serveSuiteDesktop(page: Page, mode: SuiteDesktop['mode'] = 'answer'): Promise<SuiteDesktop> {
  // the signatures `hold` keeps open, in the order Suite was asked for them
  const heldSignatures: (() => Promise<void>)[] = [];
  const suite: SuiteDesktop = {
    mode,
    calls: [],
    notices: [],
    closed: false,
    confirmSignature: async (index) => {
      const confirm = heldSignatures[index];
      if (!confirm) throw new Error(`Suite holds no signature ${index}`);
      await confirm();
    },
  };
  let held = false;

  await page.routeWebSocket(SUITE_DESKTOP, (ws: WebSocketRoute) => {
    ws.onClose(() => {
      suite.closed = true;
    });
    ws.onMessage(async (raw) => {
      const request = JSON.parse(String(raw)) as { id: string; type: string; payload?: Params };
      const reply = (data: object) => ws.send(JSON.stringify({ id: request.id, ...data }));

      if (request.type !== 'iframe-call') {
        suite.notices.push(request.type);
        if (request.type !== 'core-call-cancel') reply({ success: true, payload: {} });
        return;
      }

      const params = request.payload as Params;
      suite.calls.push(`${params.method} ${params.bundle ? `${params.bundle.length} paths` : params.path}`);
      if (suite.mode === 'close') {
        suite.mode = 'answer';
        reply(CLOSED);
        return;
      }
      if (suite.mode === 'hold' && (params.method === 'signMessage' || params.method === 'ethereumSignMessage')) {
        heldSignatures.push(async () => reply(await answerCall(params)));
        return;
      }
      if (suite.mode === 'slow') {
        if (!held) {
          held = true;
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, SLOW_CONFIRM_MS));
      }
      reply(await answerCall(params));
    });
  });

  return suite;
}

/** The bootstrap page of the stand-in Suite Web: it refuses the handshake of Connect's hidden frame. */
const REFUSING_BOOTSTRAP = `<!doctype html><html><body><script>
  window.addEventListener('message', function (event) {
    var message = event.data;
    if (window.parent === window || !message || message.type !== 'channel-handshake-request') return;
    event.source.postMessage(
      { type: 'channel-handshake-error', error: 'storage-access-denied', channel: { here: '${BOOTSTRAP}', peer: '${CONNECT_WEB}' } },
      event.origin,
    );
  });
</script></body></html>`;

/**
 * Answers Suite Web on https://suite.trezor.io (the popup and its hidden bootstrap frame) for this page and the popups it
 * opens, refusing the handshake. Returns the Suite Web URLs that were requested.
 */
export async function serveSuiteWebRefusingHandshake(page: Page): Promise<string[]> {
  const requested: string[] = [];
  const answer = async (route: Route) => {
    requested.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'text/html', body: REFUSING_BOOTSTRAP });
  };
  // the page fixture answers every outside host itself; a page route added later is asked first, and the context
  // route covers the popup window Connect opens
  await page.route(`${SUITE_WEB}/**`, answer);
  await page.context().route(`${SUITE_WEB}/**`, answer);
  return requested;
}
