// The Trezor hook against the installed Trezor Connect 10 itself (ESM, transformed by Jest; see transformIgnorePatterns
// in package.json), not a stand-in: its Suite Web popup, hidden bootstrap frame and message channels run as shipped.
// Only Trezor Suite Web on the other side of `postMessage` is played by this test (`suiteWeb` below), and the browser
// window the popup opens in is a plain object, so nothing leaves the test.
//
// It pins which answer of Connect 10 is a user cancel: a closed popup answers `Method_Interrupted`, while a blocked
// popup or a failed bootstrap frame or handshake answers the call that opened it with `Handshake_Error`. Connect 10 also
// answers *other* pending calls with `Method_Interrupted` when an open fails or a new call takes over the popup, and it
// never times out a call Suite does not answer. That is why a newer hook call supersedes a pending one: the pending call
// ends as a cancel, and its late answer is ignored.

// the real Trezor Connect, which needs the encoders and the UUIDs jsdom does not provide
jest.mock('@trezor/connect-web', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  if (!globalThis.crypto?.randomUUID) {
    Object.defineProperty(globalThis, 'crypto', { value: jest.requireActual('crypto').webcrypto, configurable: true });
  }
  return jest.requireActual('@trezor/connect-web');
});

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ get: () => undefined, put: () => undefined }),
}));

jest.mock('../contexts/wallet.context', () => ({
  WalletType: { TREZOR_BTC: 'TrezorBtc', TREZOR_ETH: 'TrezorEth' },
}));

import TrezorConnect, { CORE_CALL, CORE_CALL_CANCEL, ERRORS, POPUP } from '@trezor/connect-web';
import { EventEmitter } from 'events';
import { BitcoinAddressType } from '../config/key-path';
import { WalletType } from '../contexts/wallet.context';
import { isUserCancel, TrezorError, TrezorInterface } from '../hooks/wallets/trezor.hook';
import type { AbortError as AbortErrorType } from '../util/abort-error';

type Connect = typeof TrezorConnect;
type Answer = { success: boolean; payload?: { address: string }; error?: TrezorError };

interface Message {
  type: string;
  id?: string;
  channel: { here: string; peer: string };
}

const SUITE_WEB = 'https://suite.trezor.io';
const BOOTSTRAP = '@trezor/connect-bootstrap-iframe';
const POPUP_PEER = '@trezor/connect-popup';
const manifest = { appName: 'DFX Services', email: 'support@dfx.swiss', appUrl: 'http://localhost' };
const path = "m/84'/0'/0'/0/0";

interface SuiteWeb {
  // the browser blocks the popup (window.open answers null)
  blocked?: boolean;
  // the hidden bootstrap frame does not load as Suite Web (its origin reads as "null")
  frameBlocked?: boolean;
  // the bootstrap frame refuses the handshake with this error, as Suite Web does
  bootstrapError?: string;
  // Suite Web's answer to a call (`reply`) or a notice of the popup (`notify`); without one the call stays open
  onCall?: (reply: (data: object) => void, notify: (data: object) => void) => void;
}

// Plays Trezor Suite Web for Connect 10: the popup window, the hidden bootstrap frame and their answers.
function suiteWeb({ blocked, frameBlocked, bootstrapError, onCall }: SuiteWeb) {
  const popup = { location: { href: '' }, postMessage: jest.fn(), close: jest.fn(), focus: jest.fn() };
  const open = jest.spyOn(window, 'open').mockReturnValue(blocked ? null : (popup as unknown as Window));
  const send = (data: object) => window.dispatchEvent(new MessageEvent('message', { origin: SUITE_WEB, data }));

  const receive = (message: Message) =>
    setTimeout(() => {
      const from = { here: message.channel.peer, peer: message.channel.here };
      if (message.type === 'channel-handshake-request') {
        if (from.here === BOOTSTRAP && bootstrapError) {
          send({ type: 'channel-handshake-error', error: bootstrapError, channel: from });
          return;
        }
        send({ type: 'channel-handshake-confirm', channel: from });
        if (from.here === POPUP_PEER) send({ type: POPUP.CORE_LOADED, channel: from });
      } else if (message.type === CORE_CALL) {
        onCall?.(
          (data) => send({ ...data, id: message.id, channel: from }),
          (data) => send({ ...data, channel: from }),
        );
      }
    });

  // The bootstrap frame Connect adds: a frame of another origin (reading its location throws), unless it is blocked.
  const observer = new MutationObserver(() => {
    const frame = document.getElementById('trezor-connect-bootstrap') as HTMLIFrameElement | null;
    if (!frame || frame.dataset.played) return;
    frame.dataset.played = 'true';
    const location = frameBlocked ? { origin: 'null' } : undefined;
    Object.defineProperty(frame, 'contentWindow', {
      value: {
        get location() {
          if (location) return location;
          throw new DOMException('Blocked a frame with another origin', 'SecurityError');
        },
        postMessage: receive,
      },
    });
    setTimeout(() => frame.onload?.(new Event('load')));
  });
  observer.observe(document.body, { childList: true });

  return { popup, open, stop: () => observer.disconnect() };
}

// A fresh Connect 10 (module state, popup manager and bootstrap frame of its own) on Suite Web.
async function freshConnect(): Promise<Connect> {
  jest.resetModules();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connect: Connect = require('@trezor/connect-web').default;
  await connect.init({ manifest, coreMode: 'suite-web' });
  return connect;
}

const getAddress = (connect: Connect) => connect.getAddress({ path, showOnTrezor: false }) as Promise<Answer>;

// waits until Suite Web has received `count` calls
async function waitForCalls(calls: () => number, count: number) {
  for (let i = 0; i < 100 && calls() < count; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(calls()).toBe(count);
}

// The socket of Connect's WebSocket client (@trezor/websocket-client) to Suite desktop.
type DesktopSocket = EventEmitter & { readyState: number; send: (raw: string) => void; close: () => void };

// Plays Trezor Suite desktop behind Connect's local WebSocket: it answers the handshake and pings at once, answers a call
// as `onCall` says (`call` counts from 1) and, like Suite desktop, never answers a cancel (`core-call-cancel`).
function suiteDesktop(onCall: (reply: (answer: object) => void, call: number) => void) {
  const received: string[] = [];
  let calls = 0;
  const socket = Object.assign(new EventEmitter(), { readyState: 0 }) as DesktopSocket;
  socket.send = (raw: string) => {
    const message = JSON.parse(raw) as { id: string; type: string };
    received.push(message.type);
    const reply = (answer: object) =>
      setTimeout(() => socket.emit('message', JSON.stringify({ id: message.id, ...answer })));
    if (message.type === CORE_CALL) onCall(reply, ++calls);
    else if (message.type !== CORE_CALL_CANCEL) reply({ success: true, payload: {} });
  };
  socket.close = () => {
    if (socket.readyState !== 1) return;
    socket.readyState = 3;
    socket.emit('close');
  };
  setTimeout(() => {
    socket.readyState = 1;
    socket.emit('open');
  });
  return { socket, received, calls: () => calls, closed: () => socket.readyState !== 1 };
}

// The real timers, kept before a test fakes them: they let the promises of the code under test run between two steps.
const realSetTimeout = global.setTimeout;
const tick = () => new Promise((resolve) => realSetTimeout(resolve, 0));

// Moves fake time forward in steps of 100 ms, letting the code under test run after each step.
async function advance(ms: number) {
  for (let passed = 0; passed < ms; passed += 100) {
    jest.advanceTimersByTime(100);
    await tick();
  }
}

async function advanceUntil(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await advance(100);
  expect(done()).toBe(true);
}

// Waits for a promise while fake time moves on (at most 10 s of it).
async function withTimers<T>(promise: Promise<T>): Promise<T> {
  let settled = false;
  promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  for (let i = 0; i < 100 && !settled; i++) await advance(100);
  return promise;
}

let stopSuiteWeb: (() => void) | undefined;

function play(suite: SuiteWeb) {
  const played = suiteWeb(suite);
  stopSuiteWeb = played.stop;
  return played;
}

afterEach(() => {
  stopSuiteWeb?.();
  stopSuiteWeb = undefined;
  document.getElementById('trezor-connect-bootstrap')?.remove();
  jest.restoreAllMocks();
});

describe('Trezor Connect 10 on Suite Web', () => {
  it('answers a call through the popup and its bootstrap frame', async () => {
    const { popup } = play({
      onCall: (reply) => reply({ payload: { success: true, payload: { address: 'bc1q-first' } } }),
    });
    const connect = await freshConnect();

    await expect(getAddress(connect)).resolves.toMatchObject({ success: true, payload: { address: 'bc1q-first' } });
    expect(popup.location.href).toMatch(/^https:\/\/suite\.trezor\.io\/web\/connect-popup\/bootstrap\.html\?/);
  });

  it('answers a popup the user closes with Method_Interrupted, a cancel', async () => {
    // Suite Web sends this notice when the user closes its popup
    play({ onCall: (_reply, notify) => notify({ type: POPUP.CLOSED }) });
    const connect = await freshConnect();

    const result = await getAddress(connect);

    expect(result).toEqual({ success: false, error: { message: 'Popup closed', code: 'Method_Interrupted' } });
    expect(isUserCancel(result.error as TrezorError)).toBe(true);
  });

  it.each([
    ['the browser blocks the popup', { blocked: true }, 'popup-blocked'],
    ['the bootstrap frame of Suite Web does not load', { frameBlocked: true }, 'iframe-blocked'],
    ['Suite Web refuses the handshake', { bootstrapError: 'storage-access-denied' }, 'storage-access-denied'],
  ])('answers the call with Handshake_Error, no cancel, when %s', async (_case, suite, message) => {
    play(suite);
    const connect = await freshConnect();

    const result = await getAddress(connect);

    expect(result).toEqual({ success: false, error: { message, code: 'Handshake_Error' } });
    expect(result).not.toHaveProperty('payload');
    expect(isUserCancel(result.error as TrezorError)).toBe(false);
  });

  it('answers a pending call with Method_Interrupted when an overlapping call cannot open the popup', async () => {
    // Why the hook ignores a superseded call: this answer looks like a closed popup, although nobody closed anything.
    // Suite Web holds every call without an answer, so the first one is still pending when the second one comes
    let calls = 0;
    const { open } = play({ onCall: () => (calls += 1) });
    const connect = await freshConnect();

    const first = getAddress(connect);
    // not a fixed time: on a loaded machine the popup of the first call may not be open yet after any fixed delay
    await waitForCalls(() => calls, 1);
    open.mockReturnValue(null);
    const second = getAddress(connect);

    await expect(second).resolves.toEqual({
      success: false,
      error: { message: 'popup-blocked', code: 'Handshake_Error' },
    });
    await expect(first).resolves.toEqual({
      success: false,
      error: { message: 'Popup closed', code: 'Method_Interrupted' },
    });
  });

  it('names a closed popup or Suite, a refused permission and a cancel with the codes the hook treats as a cancel', () => {
    for (const code of ['Method_Interrupted', 'Method_PermissionsNotGranted', 'Method_Cancel'] as const) {
      const error = ERRORS.serializeError(ERRORS.TypedError(code));

      expect({ code, cancel: isUserCancel(error) }).toEqual({ code, cancel: true });
    }
    for (const code of ['Handshake_Error', 'Browser_LocalNetworkPermissionMissing', 'Device_Disconnected'] as const) {
      const error = ERRORS.serializeError(ERRORS.TypedError(code));

      expect({ code, cancel: isUserCancel(error) }).toEqual({ code, cancel: false });
    }
  });
});

describe('the Trezor hook on Connect 10', () => {
  // A fresh Connect 10 with the hook and the React it renders with, loaded together, so no popup state of an earlier
  // case leaks in.
  // `desktop`: the socket Connect opens to Suite desktop (its WebSocket client of this module load is given this one).
  async function freshHook(coreMode: 'suite-web' | 'auto' = 'suite-web', desktop?: DesktopSocket) {
    jest.resetModules();
    /* eslint-disable @typescript-eslint/no-var-requires */
    if (desktop) {
      const { WebsocketClient } = require('@trezor/websocket-client');
      jest.spyOn(WebsocketClient.prototype, 'initWebsocket').mockImplementation(() => desktop);
    }
    const connect: Connect = require('@trezor/connect-web').default;
    const { renderHook } = require('@testing-library/react/pure');
    const { useTrezor } = require('../hooks/wallets/trezor.hook');
    const { AbortError } = require('../util/abort-error');
    /* eslint-enable @typescript-eslint/no-var-requires */
    await connect.init({ manifest, coreMode });
    const hook: TrezorInterface = renderHook(() => useTrezor()).result.current;
    return { hook, AbortError: AbortError as typeof AbortErrorType };
  }

  const btc = (hook: TrezorInterface) => hook.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT);

  describe('on Suite desktop', () => {
    afterEach(() => jest.useRealTimers());

    it('a retry behind a call Suite desktop leaves open still gets its answer more than 20 seconds later', async () => {
      // Suite desktop leaves the first call open (its dialog stays unanswered) and answers the retry only after 25 s.
      // Connect gives every message without its own deadline 20 s; a message Suite never answers (as a cancel would
      // be) ends every call waiting on the socket and closes it.
      jest.useFakeTimers('modern');
      let answerRetry: (answer: object) => void = () => undefined;
      const desktop = suiteDesktop((reply, call) => {
        if (call === 2) answerRetry = reply;
        if (call === 3) reply({ success: true, payload: { signature: 'btc-signature' } });
      });
      const { hook, AbortError } = await withTimers(freshHook('auto', desktop.socket));

      const first = btc(hook);
      await advanceUntil(() => desktop.calls() === 1);
      const retry = btc(hook);
      await expect(first).rejects.toBeInstanceOf(AbortError);
      await advanceUntil(() => desktop.calls() === 2);

      await advance(25000);
      answerRetry({ success: true, payload: { address: 'bc1q-retry' } });

      await expect(withTimers(retry)).resolves.toBe('bc1q-retry');
      await expect(
        withTimers(hook.signMessage('message', WalletType.TREZOR_BTC, 0, 0, BitcoinAddressType.NATIVE_SEGWIT)),
      ).resolves.toBe('btc-signature');
      expect(desktop.closed()).toBe(false);
      expect(desktop.received).not.toContain(CORE_CALL_CANCEL);
    });
  });

  it('shows a blocked popup as an error, not as a cancel', async () => {
    play({ blocked: true });
    const { hook, AbortError } = await freshHook();

    const error = await btc(hook).catch((e) => e);

    expect(error).not.toBeInstanceOf(AbortError);
    expect(error.message).toBe('Trezor not connected: popup-blocked');
  });

  it('a retry behind a call Suite never answers opens a new popup and succeeds; the first call ends as a cancel', async () => {
    // Suite leaves the first call unanswered (the user left the Suite tab open) and answers the retry
    let calls = 0;
    const { open } = play({
      onCall: (reply) => {
        calls += 1;
        if (calls > 1) reply({ payload: { success: true, payload: { address: 'bc1q-retry' } } });
      },
    });
    const { hook, AbortError } = await freshHook();

    const first = btc(hook);
    await waitForCalls(() => calls, 1);
    const retry = btc(hook);

    await expect(first).rejects.toBeInstanceOf(AbortError);
    await expect(retry).resolves.toBe('bc1q-retry');
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('a blocked popup on the retry is still shown as an error; the first call ends as a cancel', async () => {
    let calls = 0;
    const { open } = play({ onCall: () => (calls += 1) });
    const { hook, AbortError } = await freshHook();

    const first = btc(hook);
    await waitForCalls(() => calls, 1);
    open.mockReturnValue(null);
    const retry = btc(hook);

    await expect(first).rejects.toBeInstanceOf(AbortError);
    const error = await retry.catch((e) => e);
    expect(error).not.toBeInstanceOf(AbortError);
    expect(error.message).toBe('Trezor not connected: popup-blocked');
  });
});
