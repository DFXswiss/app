/**
 * A WalletConnect peer wallet for the full-stack specs. It stands in for the two external providers behind a
 * WalletConnect connection: the WalletConnect relay (wss://relay.walletconnect.org), which the page reaches through
 * `page.routeWebSocket`, and the wallet app on the other end of the session, which answers in the test process. The
 * frontend keeps its real WalletConnect SDK (EthereumProvider, UniversalProvider, SignClient, Core) and its real
 * wagmi connector; the API and the database stay real.
 *
 * The stand-in speaks the WalletConnect v2 protocol the SDK speaks: the relay's JSON-RPC (`irn_subscribe`,
 * `irn_publish`, `irn_subscription` and the custom publish of `wc_proposeSession`), and the sign protocol on top of
 * it (`wc_sessionPropose`, `wc_sessionSettle`, `wc_sessionRequest`, `wc_sessionEvent`, `wc_sessionUpdate`,
 * `wc_sessionDelete`), encrypted
 * as the SDK encrypts it: X25519 key agreement, HKDF-SHA256 and ChaCha20-Poly1305 in envelopes of type 0. The wallet
 * reads the pairing URI the way a person passes it to a wallet app, from the copy button next to the QR code.
 *
 * Its chain node is a stand-in as well (`answerChainRequests`): the requests the SDK and wagmi send to a chain's RPC
 * URL (gas estimate, fee data, `eth_call`) get fixed answers, as there is no chain in the stack.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto';
import type { Page, Request, Route, WebSocketRoute } from '@playwright/test';
import { ethers } from 'ethers';
import type { WalletAnswer } from './injected-wallet';

/** The WalletConnect relay the SDK connects to (core's default relay URL, also the legacy .com host). */
export const WALLET_CONNECT_RELAY = /^wss:\/\/relay\.walletconnect\.(org|com)(\/|\?|$)/;

/** WalletConnect's own code for a request the user rejected in the wallet (getSdkError('USER_REJECTED')). */
export const WALLET_CONNECT_REJECTION = { code: 5000, message: 'User rejected.' };

const ENVELOPE_TYPE_0 = 0;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const SESSION_EXPIRY_SECONDS = 7 * 24 * 3600;

/** The methods and events the wallet approves in its session (the ones EthereumProvider asks for). */
const SESSION_METHODS = [
  'eth_sendTransaction',
  'personal_sign',
  'eth_signTypedData',
  'eth_signTypedData_v4',
  'wallet_switchEthereumChain',
  'wallet_addEthereumChain',
];
const SESSION_EVENTS = ['chainChanged', 'accountsChanged'];

interface JsonRpcRequest {
  id: number;
  jsonrpc: '2.0';
  method: string;
  params: unknown;
}

interface JsonRpcResult {
  id: number;
  jsonrpc: '2.0';
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** A client of the relay: the page's WebSocket or the wallet in the test process. */
interface RelayClient {
  deliver: (topic: string, message: string) => void;
}

/**
 * The relay: topics, their subscribers, and the messages no other subscriber has received yet. A message waits for a
 * subscriber, as the real relay keeps it, because the SDK publishes the session proposal before the wallet pairs and
 * the wallet settles the session before the page has subscribed to its topic. A message never goes back to its
 * sender. A page load (and a reload) is a new client; its WebSocket closing ends its subscriptions.
 */
class Relay {
  private readonly subscribers = new Map<string, Set<RelayClient>>();
  private readonly waiting = new Map<string, { message: string; sender: RelayClient }[]>();

  subscribe(client: RelayClient, topic: string): void {
    const set = this.subscribers.get(topic) ?? new Set<RelayClient>();
    set.add(client);
    this.subscribers.set(topic, set);
    const queued = this.waiting.get(topic) ?? [];
    const left = queued.filter(({ message, sender }) => {
      if (sender === client) return true;
      client.deliver(topic, message);
      return false;
    });
    this.waiting.set(topic, left);
  }

  unsubscribe(client: RelayClient, topic: string): void {
    this.subscribers.get(topic)?.delete(client);
  }

  drop(client: RelayClient): void {
    for (const set of this.subscribers.values()) set.delete(client);
  }

  publish(sender: RelayClient, topic: string, message: string): void {
    const receivers = [...(this.subscribers.get(topic) ?? [])].filter((client) => client !== sender);
    if (!receivers.length) {
      this.waiting.set(topic, [...(this.waiting.get(topic) ?? []), { message, sender }]);
      return;
    }
    for (const client of receivers) client.deliver(topic, message);
  }
}

let relayMessageId = Date.now() * 1000;
function nextRelayId(): number {
  relayMessageId += 1;
  return relayMessageId;
}

/** Connects one WebSocket of the page (one page load) to the relay: answers its JSON-RPC like the real relay. */
function servePageSocket(relay: Relay, socket: WebSocketRoute): void {
  const client: RelayClient = {
    deliver: (topic, message) => {
      // after the answer to the request that subscribed, as the real relay sends it
      setTimeout(() => {
        const subscription = {
          id: nextRelayId(),
          jsonrpc: '2.0',
          method: 'irn_subscription',
          params: {
            id: sha256Hex(Buffer.from(topic, 'utf8')),
            data: { topic, message, publishedAt: Date.now(), tag: 0 },
          },
        };
        try {
          socket.send(JSON.stringify(subscription));
        } catch {
          // the page has gone (a reload): its successor subscribes again
        }
      }, 0);
    },
  };

  socket.onMessage((raw) => {
    const payload = JSON.parse(String(raw)) as JsonRpcRequest | JsonRpcResult;
    if (!('method' in payload)) return; // the page's acknowledgement of an irn_subscription
    const params = (payload.params ?? {}) as Record<string, unknown>;
    let result: unknown = true;
    switch (payload.method) {
      case 'irn_subscribe':
        result = sha256Hex(Buffer.from(String(params.topic), 'utf8'));
        relay.subscribe(client, String(params.topic));
        break;
      case 'irn_batchSubscribe':
        result = (params.topics as string[]).map((topic) => sha256Hex(Buffer.from(topic, 'utf8')));
        for (const topic of params.topics as string[]) relay.subscribe(client, topic);
        break;
      case 'irn_unsubscribe':
        relay.unsubscribe(client, String(params.topic));
        break;
      case 'irn_batchUnsubscribe':
        for (const { topic } of (params.subscriptions as { topic: string }[] | undefined) ?? []) {
          relay.unsubscribe(client, topic);
        }
        break;
      case 'irn_publish':
        relay.publish(client, String(params.topic), String(params.message));
        break;
      case 'irn_batchFetchMessages':
        result = { messages: [], hasMore: false };
        break;
      // SignClient 2.26 publishes the session proposal with this custom relay method, without subscribing to the
      // pairing topic itself: the relay subscribes the proposer to it, for the wallet's answer, and hands the
      // encrypted proposal to the wallet
      case 'wc_proposeSession':
        relay.subscribe(client, String(params.pairingTopic));
        relay.publish(client, String(params.pairingTopic), String(params.sessionProposal));
        break;
      default:
        break;
    }
    socket.send(JSON.stringify({ id: payload.id, jsonrpc: '2.0', result }));
  });
  socket.onClose(() => relay.drop(client));
}

function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function encrypt(symKey: Buffer, payload: unknown): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('chacha20-poly1305', symKey, iv, { authTagLength: TAG_LENGTH });
  const sealed = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([Buffer.from([ENVELOPE_TYPE_0]), iv, sealed]).toString('base64');
}

function decrypt(symKey: Buffer, message: string): unknown {
  const bytes = Buffer.from(message, 'base64');
  if (bytes[0] !== ENVELOPE_TYPE_0)
    throw new Error(`WalletConnect stand-in: envelope type ${bytes[0]} is not supported`);
  const iv = bytes.subarray(1, 1 + IV_LENGTH);
  const sealed = bytes.subarray(1 + IV_LENGTH);
  const decipher = createDecipheriv('chacha20-poly1305', symKey, iv, { authTagLength: TAG_LENGTH });
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG_LENGTH));
  const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_LENGTH)), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

function rawPublicKey(key: KeyObject): Buffer {
  return Buffer.from(String(key.export({ format: 'jwk' }).x), 'base64url');
}

/** The session key of a WalletConnect session: HKDF-SHA256 over the X25519 secret, as @walletconnect/utils derives it. */
function sessionKey(privateKey: KeyObject, peerPublicKeyHex: string): Buffer {
  const publicKey = createPublicKey({
    key: { kty: 'OKP', crv: 'X25519', x: Buffer.from(peerPublicKeyHex, 'hex').toString('base64url') },
    format: 'jwk',
  });
  const shared = diffieHellman({ privateKey, publicKey });
  return Buffer.from(hkdfSync('sha256', shared, Buffer.alloc(0), Buffer.alloc(0), 32));
}

/** What the wallet decides; each answer is the user's choice in the wallet app. */
export interface PeerWalletChoice {
  /** The chains (EIP-155 ids) the wallet approves in the session, in the order it lists them; the first is active. */
  chains: number[];
  /** The answer to `personal_sign`; undefined signs the message with the wallet's key. */
  sign?: () => WalletAnswer | undefined;
  /** The answer to `eth_sendTransaction`. */
  sendTransaction?: (transaction: Record<string, unknown>) => WalletAnswer;
  /** The answer to `wallet_switchEthereumChain` (asked only for a chain the session does not list). */
  switchChain?: () => WalletAnswer;
  /** The answer to `wallet_addEthereumChain`. */
  addChain?: () => WalletAnswer;
}

/** A request the page sent to the wallet through the session. */
export interface PeerWalletRequest {
  method: string;
  params: unknown[];
  chainId: string;
}

/**
 * The wallet app on the other end of the session: it pairs with the URI the page shows, approves the session for the
 * chains of `choice` with `wallet`'s address, answers the session requests and can send session events.
 */
export class PeerWallet implements RelayClient {
  /** The session requests the page sent, in order. */
  readonly requests: PeerWalletRequest[] = [];
  private readonly keys = new Map<string, Buffer>();
  private readonly keyPair = generateKeyPairSync('x25519');
  private sessionTopic?: string;
  private nextId = Date.now() * 1000 + 500;

  constructor(
    private readonly relay: Relay,
    readonly wallet: { address: string; privateKey: string },
    readonly choice: PeerWalletChoice,
  ) {}

  /** Pairs with a `wc:` URI, as a wallet app does after scanning the QR code. */
  pair(uri: string): void {
    const match = /^wc:([0-9a-f]{64})@2\?(.*)$/.exec(uri);
    if (!match) throw new Error(`WalletConnect stand-in: not a pairing URI: ${uri}`);
    const symKey = new URLSearchParams(match[2]).get('symKey');
    if (!symKey) throw new Error(`WalletConnect stand-in: the pairing URI has no symKey: ${uri}`);
    this.keys.set(match[1], Buffer.from(symKey, 'hex'));
    this.relay.subscribe(this, match[1]);
  }

  /** Whether the wallet holds a session. */
  get hasSession(): boolean {
    return this.sessionTopic !== undefined;
  }

  /** The methods of the session requests the page sent. */
  methods(): string[] {
    return this.requests.map(({ method }) => method);
  }

  /**
   * Sends a session event, for example `chainChanged` after the user switched the network in the wallet. `chainId` is
   * the event's scope, which the page accepts only for a chain of the session; the data of a `chainChanged` may name
   * any chain, also one outside the session.
   */
  emit(name: string, data: unknown, chainId: number): void {
    this.send(this.requireSession(), {
      id: this.id(),
      jsonrpc: '2.0',
      method: 'wc_sessionEvent',
      params: { event: { name, data }, chainId: `eip155:${chainId}` },
    });
  }

  /**
   * Replaces the session's chains (`wc_sessionUpdate`), as a wallet app does after it added a chain the session did
   * not list: from then on the page may send requests on those chains.
   */
  updateSession(chains: number[]): void {
    this.send(this.requireSession(), {
      id: this.id(),
      jsonrpc: '2.0',
      method: 'wc_sessionUpdate',
      params: { namespaces: this.namespaces(chains) },
    });
  }

  /** Ends the session in the wallet, as a user does with "Disconnect" in the wallet app. */
  disconnect(): void {
    const topic = this.requireSession();
    this.send(topic, {
      id: this.id(),
      jsonrpc: '2.0',
      method: 'wc_sessionDelete',
      params: { code: 6000, message: 'User disconnected.' },
    });
    this.sessionTopic = undefined;
  }

  deliver(topic: string, message: string): void {
    const key = this.keys.get(topic);
    if (!key) return;
    const payload = decrypt(key, message) as JsonRpcRequest | JsonRpcResult;
    void this.onPayload(topic, payload).catch((error) => console.error('WalletConnect stand-in:', error));
  }

  private async onPayload(topic: string, payload: JsonRpcRequest | JsonRpcResult): Promise<void> {
    if (!('method' in payload)) return; // the page's answer to the settlement or to an event
    const params = payload.params as Record<string, unknown>;
    switch (payload.method) {
      case 'wc_sessionPropose':
        return this.approve(topic, payload.id, params);
      case 'wc_sessionRequest': {
        const { request, chainId } = params as { request: { method: string; params?: unknown[] }; chainId: string };
        const call = { method: request.method, params: request.params ?? [], chainId };
        this.requests.push(call);
        const answer = await this.answer(call);
        return this.send(topic, { id: payload.id, jsonrpc: '2.0', ...answer });
      }
      case 'wc_sessionDelete':
        if (topic === this.sessionTopic) this.sessionTopic = undefined;
        return this.send(topic, { id: payload.id, jsonrpc: '2.0', result: true });
      default:
        // wc_sessionPing, wc_sessionExtend, wc_pairingPing and the like
        return this.send(topic, { id: payload.id, jsonrpc: '2.0', result: true });
    }
  }

  /** Approves a proposal: the answer on the pairing topic, then the settlement on the new session topic. */
  private approve(pairingTopic: string, proposalId: number, proposal: Record<string, unknown>): void {
    const proposer = proposal.proposer as { publicKey: string };
    const symKey = sessionKey(this.keyPair.privateKey, proposer.publicKey);
    const sessionTopic = sha256Hex(symKey);
    this.keys.set(sessionTopic, symKey);
    this.relay.subscribe(this, sessionTopic);
    this.sessionTopic = sessionTopic;

    const publicKey = rawPublicKey(this.keyPair.publicKey).toString('hex');
    this.send(pairingTopic, {
      id: proposalId,
      jsonrpc: '2.0',
      result: { relay: { protocol: 'irn' }, responderPublicKey: publicKey },
    });

    this.send(sessionTopic, {
      id: this.id(),
      jsonrpc: '2.0',
      method: 'wc_sessionSettle',
      params: {
        relay: { protocol: 'irn' },
        namespaces: this.namespaces(this.choice.chains),
        requiredNamespaces: proposal.requiredNamespaces ?? {},
        optionalNamespaces: proposal.optionalNamespaces ?? {},
        sessionProperties: proposal.sessionProperties,
        controller: {
          publicKey,
          metadata: {
            name: 'E2E WalletConnect wallet',
            description: 'The stand-in for a wallet app',
            url: 'https://wallet.e2e.test',
            icons: [],
          },
        },
        expiry: Math.floor(Date.now() / 1000) + SESSION_EXPIRY_SECONDS,
        pairingTopic,
      },
    });
  }

  /** The session's namespaces for `chains`: the wallet's address on each of them, the methods and events it allows. */
  private namespaces(chains: number[]): Record<string, unknown> {
    const caipChains = chains.map((chain) => `eip155:${chain}`);
    return {
      eip155: {
        chains: caipChains,
        accounts: caipChains.map((chain) => `${chain}:${this.wallet.address}`),
        methods: SESSION_METHODS,
        events: SESSION_EVENTS,
      },
    };
  }

  private async answer({ method, params }: PeerWalletRequest): Promise<WalletAnswer> {
    switch (method) {
      case 'personal_sign': {
        const refusal = this.choice.sign?.();
        if (refusal) return refusal;
        const data = String(params[0]);
        const message = ethers.utils.isHexString(data) ? ethers.utils.arrayify(data) : data;
        return { result: await new ethers.Wallet(this.wallet.privateKey).signMessage(message) };
      }
      case 'eth_sendTransaction':
        return (
          this.choice.sendTransaction?.(params[0] as Record<string, unknown>) ?? { error: WALLET_CONNECT_REJECTION }
        );
      case 'wallet_switchEthereumChain':
        return this.choice.switchChain?.() ?? { result: null };
      case 'wallet_addEthereumChain':
        return this.choice.addChain?.() ?? { result: null };
      default:
        return { error: { code: 5101, message: `Unsupported method ${method}` } };
    }
  }

  private send(topic: string, payload: JsonRpcRequest | JsonRpcResult): void {
    const key = this.keys.get(topic);
    if (!key) throw new Error(`WalletConnect stand-in: no key for topic ${topic}`);
    this.relay.publish(this, topic, encrypt(key, payload));
  }

  private requireSession(): string {
    if (!this.sessionTopic) throw new Error('WalletConnect stand-in: the wallet holds no session');
    return this.sessionTopic;
  }

  private id(): number {
    this.nextId += 1;
    return this.nextId;
  }
}

/**
 * Installs the stand-in relay for `page` and returns the wallet app that pairs through it. Every WebSocket the page
 * opens to the WalletConnect relay, also after a reload, reaches this relay; nothing reaches the real one.
 */
export async function installWalletConnect(
  page: Page,
  wallet: { address: string; privateKey: string },
  choice: PeerWalletChoice,
): Promise<PeerWallet> {
  const relay = new Relay();
  await page.routeWebSocket(WALLET_CONNECT_RELAY, (socket) => servePageSocket(relay, socket));
  return new PeerWallet(relay, wallet, choice);
}

/**
 * Records what the page copies to the clipboard (the copy button next to a QR code uses `copy-to-clipboard`, which
 * copies the text it selects). Returns the copied texts, in order.
 */
export async function recordCopiedTexts(page: Page): Promise<string[]> {
  const copied: string[] = [];
  await page.exposeFunction('e2eRecordCopy', (text: string) => {
    copied.push(text);
  });
  await page.addInitScript(() => {
    // capture phase: the library stops the event on its own element
    window.addEventListener(
      'copy',
      () => {
        const text = window.getSelection()?.toString();
        if (text) void (window as unknown as { e2eRecordCopy: (t: string) => Promise<void> }).e2eRecordCopy(text);
      },
      true,
    );
  });
  // copy-to-clipboard falls back to a prompt with the text when the browser refuses to copy
  page.on('dialog', (dialog) => {
    if (dialog.type() === 'prompt' && dialog.defaultValue()) copied.push(dialog.defaultValue());
    void dialog.dismiss().catch(() => undefined);
  });
  return copied;
}

/**
 * Pairs `peer` with the URI the WalletConnect login shows: waits for "Scan with your wallet", copies the URI with the
 * copy button on the QR code, as a visitor passes it to a wallet app, and hands it to the wallet.
 */
export async function pairFromConnectScreen(page: Page, peer: PeerWallet, copied: string[]): Promise<void> {
  const heading = page.getByRole('heading', { name: 'Scan with your wallet' });
  await heading.waitFor({ timeout: 30000 });
  await heading.locator('xpath=following-sibling::div[1]').locator('button').first().click();
  const uri = await waitForValue(() => copied.find((text) => text.startsWith('wc:')), 10000, 'the copied pairing URI');
  peer.pair(uri);
}

async function waitForValue<T>(read: () => T | undefined, timeoutMs: number, what: string): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`WalletConnect stand-in: ${what} did not arrive within ${timeoutMs} ms`);
}

/** What the chain stand-in answers `eth_call` with: `decimals()` and `transfer(...)` of an ERC-20 token. */
export interface ChainAnswers {
  /** The decimals every token reports. */
  tokenDecimals: number;
}

const DECIMALS_SELECTOR = '0x313ce567';
const TRANSFER_SELECTOR = '0xa9059cbb';
// Multicall3's aggregate3((address target, bool allowFailure, bytes callData)[])
const AGGREGATE3_SELECTOR = '0x82ad56cb';
const AGGREGATE3_INPUT = ['tuple(address target, bool allowFailure, bytes callData)[]'];
const AGGREGATE3_OUTPUT = ['tuple(bool success, bytes returnData)[]'];
const STACK_HOSTS = new Set(['localhost', '127.0.0.1']);

/**
 * Answers the JSON-RPC requests the page sends to a chain node outside the stack (the chains' public RPC URLs of the
 * wagmi config, and the WalletConnect RPC): the stand-in for the chain node, an external provider. Only POSTs with a
 * JSON-RPC body to a host outside the stack are answered; every other request falls through to the earlier routes
 * (isolateFromExternalHosts). Returns the methods asked, in order.
 */
export async function answerChainRequests(page: Page, stackUrls: string[], answers: ChainAnswers): Promise<string[]> {
  const hosts = new Set([...STACK_HOSTS, ...stackUrls.map((url) => new URL(url).hostname)]);
  const asked: string[] = [];
  await page.route('**/*', async (route: Route, request: Request) => {
    if (request.method() !== 'POST' || hosts.has(new URL(request.url()).hostname)) return route.fallback();
    let body: unknown;
    try {
      body = request.postDataJSON();
    } catch {
      return route.fallback();
    }
    const calls = (Array.isArray(body) ? body : [body]) as { id?: unknown; jsonrpc?: unknown; method?: unknown }[];
    if (!calls.length || calls.some((call) => call?.jsonrpc !== '2.0' || typeof call.method !== 'string')) {
      return route.fallback();
    }
    const replies = calls.map((call) => {
      asked.push(String(call.method));
      return {
        id: call.id,
        jsonrpc: '2.0',
        ...chainAnswer(call as { method: string; params?: unknown[] }, request.url(), answers),
      };
    });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(Array.isArray(body) ? replies : replies[0]),
    });
  });
  return asked;
}

function chainAnswer(
  call: { method: string; params?: unknown[] },
  url: string,
  answers: ChainAnswers,
): { result: unknown } | { error: { code: number; message: string } } {
  switch (call.method) {
    case 'eth_chainId': {
      const chain = /chainId=eip155:(\d+)/.exec(decodeURIComponent(url))?.[1];
      return { result: `0x${Number(chain ?? 1).toString(16)}` };
    }
    case 'eth_blockNumber':
      return { result: '0x1' };
    case 'eth_gasPrice':
    case 'eth_maxPriorityFeePerGas':
      return { result: '0x3b9aca00' };
    case 'eth_getTransactionCount':
      return { result: '0x0' };
    case 'eth_getBlockByNumber':
      return { result: { number: '0x1', baseFeePerGas: '0x3b9aca00', gasLimit: '0x1c9c380', timestamp: '0x0' } };
    case 'eth_estimateGas': {
      const data = String((call.params?.[0] as { data?: unknown } | undefined)?.data ?? '0x');
      return { result: data.startsWith(TRANSFER_SELECTOR) ? '0xfde8' : '0x5208' };
    }
    case 'eth_call': {
      const data = String((call.params?.[0] as { data?: unknown } | undefined)?.data ?? '0x');
      // wagmi's public client batches reads through Multicall3 (`batch.multicall` of createConfig)
      if (data.startsWith(AGGREGATE3_SELECTOR)) {
        const [calls] = ethers.utils.defaultAbiCoder.decode(AGGREGATE3_INPUT, `0x${data.slice(10)}`) as unknown as [
          [string, boolean, string][],
        ];
        const results = calls.map(([, , callData]) => {
          const result = tokenCall(callData, answers);
          return [result !== undefined, result ?? '0x'];
        });
        return { result: ethers.utils.defaultAbiCoder.encode(AGGREGATE3_OUTPUT, [results]) };
      }
      const result = tokenCall(data, answers);
      return result !== undefined ? { result } : { error: { code: 3, message: 'execution reverted' } };
    }
    default:
      return { error: { code: -32601, message: `Method ${call.method} is not answered by the chain stand-in` } };
  }
}

/** The token's answer to `decimals()` or `transfer(...)`, undefined for any other call. */
function tokenCall(data: string, answers: ChainAnswers): string | undefined {
  if (data.startsWith(DECIMALS_SELECTOR))
    return ethers.utils.defaultAbiCoder.encode(['uint8'], [answers.tokenDecimals]);
  if (data.startsWith(TRANSFER_SELECTOR)) return ethers.utils.defaultAbiCoder.encode(['bool'], [true]);
  return undefined;
}

/** The ERC-20 `transfer(to, amount)` call data a token send carries. */
export function decodeTokenTransfer(data: string): { to: string; amount: ethers.BigNumber } {
  if (!data.startsWith(TRANSFER_SELECTOR)) throw new Error(`not an ERC-20 transfer: ${data}`);
  const [to, amount] = ethers.utils.defaultAbiCoder.decode(['address', 'uint256'], `0x${data.slice(10)}`);
  return { to: String(to), amount: amount as ethers.BigNumber };
}
