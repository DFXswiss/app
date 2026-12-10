// The Trezor hook against the installed Trezor Connect 10 itself (ESM, transformed by Jest; see transformIgnorePatterns
// in package.json), not a stand-in: its Suite Web popup, hidden bootstrap frame and message channels run as shipped.
// Only Trezor Suite Web on the other side of `postMessage` is played by this test (`suiteWeb` below), and the browser
// window the popup opens in is a plain object, so nothing leaves the test.
//
// It pins which answer of Connect 10 is a user cancel: a closed popup answers `Method_Interrupted`, while a blocked
// popup or a failed bootstrap frame or handshake answers the call that opened it with `Handshake_Error`. Connect 10 also
// answers *other* pending calls with `Method_Interrupted` when an open fails or a new call takes over the popup, which is
// why the hook runs one call at a time.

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

import { renderHook } from '@testing-library/react';
import TrezorConnect, { CORE_CALL, ERRORS, POPUP } from '@trezor/connect-web';
import { BitcoinAddressType } from '../config/key-path';
import { WalletType } from '../contexts/wallet.context';
import { isUserCancel, TrezorError, useTrezor } from '../hooks/wallets/trezor.hook';
import { AbortError } from '../util/abort-error';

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
    // Why the hook runs one call at a time: this answer looks like a closed popup, although nobody closed anything.
    const { open } = play({});
    const connect = await freshConnect();

    const first = getAddress(connect);
    await new Promise((resolve) => setTimeout(resolve, 50));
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
  afterEach(() => TrezorConnect.dispose());

  it('shows a blocked popup as an error, not as a cancel', async () => {
    play({ blocked: true });
    await TrezorConnect.init({ manifest, coreMode: 'suite-web' });
    const { result: hook } = renderHook(() => useTrezor());

    const error = await hook.current.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT).catch((e) => e);

    expect(error).not.toBeInstanceOf(AbortError);
    expect(error.message).toBe('Trezor not connected: popup-blocked');
  });

  it('runs overlapping calls one after another, so one call never interrupts the other', async () => {
    let answered = 0;
    play({
      onCall: (reply) =>
        setTimeout(() => reply({ payload: { success: true, payload: { signature: `signature-${++answered}` } } }), 30),
    });
    await TrezorConnect.init({ manifest, coreMode: 'suite-web' });
    const { result: hook } = renderHook(() => useTrezor());

    const first = hook.current.signMessage('one', WalletType.TREZOR_BTC, 0, 0, BitcoinAddressType.NATIVE_SEGWIT);
    const second = hook.current.signMessage('two', WalletType.TREZOR_BTC, 0, 1, BitcoinAddressType.NATIVE_SEGWIT);

    await expect(first).resolves.toBe('signature-1');
    await expect(second).resolves.toBe('signature-2');
  });
});
