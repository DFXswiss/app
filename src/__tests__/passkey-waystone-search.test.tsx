// A search for the edges of the call budget of Waystone (WAYSTONE_CALL_BUDGET, util/waystone-wallet.ts): several windows of
// one browser, each with its own copy of the real hook and the real adapter, against a model of wallet-api's limiter, are
// driven through random sequences of everything that can happen to them, and after every single timer the five rules below
// must hold. Each run is fixed by its seed, which a failure names; nothing is random from outside.
//
//   (i)   While a pushed change is owed, there is room beyond the reserve and reads get answers, a read goes out within
//         one second.
//   (ii)  The app never refuses a start or a read of the user while the model has room for it.
//   (iii) The work of the app alone never makes the model answer 429, nor takes the room of a start and a payment.
//   (iv)  While reads get no answer, one view sends at most one a second.
//   (v)   Nothing is left over once all windows are closed, and nothing spins.
//
// Two things a count in the browser cannot know are told apart by the model: calls that arrived without an answer, and
// calls of windows that were all closed since. They are in `unknown` and are taken out where a rule speaks of the app.
// The tab is hidden and the network lost for all windows at once: they share the document of the test.

// One React for all windows: the one the test itself loads first, with its import below.
jest.mock('react', () => {
  const shared = globalThis as unknown as { waystoneReact?: unknown };
  shared.waystoneReact ??= jest.requireActual('react');
  return shared.waystoneReact;
});
const mockWorld = { online: true, stream: true };
jest.mock('../components/home/wallet/passkey-offline', () => ({ isOnline: () => mockWorld.online }));
jest.mock('../components/home/wallet/passkey-live', () => ({
  ...jest.requireActual('../components/home/wallet/passkey-live'),
  useLiveStreamRuns: () => mockWorld.stream,
}));
jest.mock('../contexts/settings.context', () => ({ useSettingsContext: () => ({}) }));
jest.mock('../components/home/wallet/passkey-wallet-features', () => ({
  isWalletFeatureEnabled: () => true,
  useWalletFeature: () => true,
  loadedWalletConfig: () => ({ features: { waystoneRegtest: true } }),
  refreshWalletFeatures: () => Promise.resolve(),
}));
jest.mock('../components/home/wallet/passkey-host', () => ({ walletEnvForHost: () => 'dev' }));
jest.mock('../config/feature-flags', () => ({ FEATURE_ENVIRONMENT: 'dev', FeatureFlags: {} }));
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ waystoneConfirmation: () => () => Promise.resolve({ signature: 'confirmation' }) }),
}));
jest.mock('../components/home/wallet/passkey-transfer', () => ({}));
jest.mock('../components/home/wallet/passkey-copy', () => ({}));
jest.mock('../components/home/wallet/passkey-submit', () => ({}));
jest.mock('../components/home/wallet/passkey-error-text', () => ({}));
jest.mock('../components/home/wallet/passkey-wallet-page', () => ({}));
jest.mock('@dfx.swiss/core', () => ({ isWalletNetworkEnabled: () => true }));
jest.mock('@dfx.swiss/react', () => ({}));
type MockApi = Record<
  'waystoneLiveAccount' | 'waystoneLiveAddress' | 'waystoneLivePrepare' | 'waystoneLiveSubmit',
  (request?: unknown) => Promise<unknown>
>;
// The calls the package makes: a read in account(), a read and the registration in address(), and prepare, read,
// confirmation (whose check reads again) and submit in send().
jest.mock('@dfx.swiss/wallet', () => ({
  WaystoneTripleWallet: {
    open: async ({ api, confirmPayment }: { api: MockApi; confirmPayment: (payment: unknown) => Promise<unknown> }) => {
      const call = async (name: keyof MockApi) => {
        try {
          return await api[name]({ publicKey: 'own' });
        } catch (cause) {
          throw Object.assign(new Error('refused'), { code: 'waystone-request-failed', cause });
        }
      };
      return {
        account: () => call('waystoneLiveAccount'),
        address: async () => {
          await call('waystoneLiveAccount');
          return call('waystoneLiveAddress');
        },
        send: async () => {
          await call('waystoneLivePrepare');
          await call('waystoneLiveAccount');
          await confirmPayment({});
          return call('waystoneLiveSubmit');
        },
        dispose: () => undefined,
      };
    },
  },
}));
// The row of each read the page asks for, noted on the client it is sent with; the wallet stays the same object.
jest.mock('../util/waystone-wallet', () => {
  const actual = jest.requireActual('../util/waystone-wallet');
  return {
    ...actual,
    openWaystoneWallet: (options: {
      api: { asks: (row: string) => void; answered: (row: string, answer: unknown) => void };
    }) => {
      const opened = actual.openWaystoneWallet(options);
      const { account } = opened.wallet;
      opened.wallet.account = async (row: string) => {
        options.api.asks(row);
        const answer = await account(row);
        options.api.answered(row, answer);
        return answer;
      };
      const { address } = opened.wallet;
      opened.wallet.address = async () => {
        const answer = await address();
        options.api.answered('address', answer);
        return answer;
      };
      return opened;
    },
  };
});

import 'react';
import { act, renderHook } from '@testing-library/react';
import type { OpenPasskey } from '../components/home/wallet/passkey-session';
import type { WaystoneWallet } from '../util/waystone-wallet';

jest.setTimeout(120_000);

const HOUR_MS = 3_600_000;
const READS = 600;
const WRITES = 120;
// The last two found a message, and a wait wallet-api named, that were under way while the device slept.
const SEEDS = [1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 1013, 1167];
const STEPS = 250;
const EDGES = 3;

// mulberry32: a small generator whose whole state is its seed.
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type Row = 'push' | 'pushStart' | 'open' | 'user' | 'payment' | 'startEnd' | 'focus' | 'timer' | 'repeat';
const STARTS: readonly string[] = ['pushStart', 'open', 'repeat'];
const USER: readonly string[] = ['open', 'user', 'payment'];

interface ModelCall {
  kind: 'read' | 'write';
  user: boolean;
  sentAt: number;
  // When wallet-api counted it, and whether the windows that are open cannot know that.
  countedAt?: number;
  unknown?: boolean;
  endedAt?: number;
  view: View;
}

// One window with the one view of Waystone in it.
interface View {
  name: string;
  live: { publishLiveVersion: (polled?: boolean, waystone?: boolean, pushed?: boolean) => void };
  // Looks at the clock of the device, as every call, message and timer of the window does.
  clock: () => void;
  state: () => {
    wallet?: WaystoneWallet;
    phase: { step: string };
    retry: () => void;
    follow: (wallet: WaystoneWallet) => void;
  };
  close: () => void;
  closedAt?: number;
  // The row of the read asked for now, and of the running start.
  row: Row;
  start: Row;
  // Whether a start of the app runs, and since when.
  starting?: number;
  running: number;
  paying: boolean;
  // The newest pushed change that no answer covers yet, and the newest refusal that is not only a lost read.
  owed?: number;
  failedAt: number;
  limitedUntil: number;
  // Since when rule (i) expects a read.
  dueSince?: number;
  lostRead?: { sentAt: number; endedAt: number };
}

type Mode = 'ok' | 'lost' | 'unheard' | 'gateway' | 'nodeDown';

class Browser {
  private readonly random: () => number;
  private calls: ModelCall[] = [];
  private readonly channels = new Set<{ onmessage: ((event: { data: unknown }) => void) | null; view?: View }>();
  private opening?: View;
  // The time that really passed, whatever the clock of the device says.
  private now = 0;
  private lastAnswerAt = -1;
  private quick = false;
  private opened = 0;
  private delivered = 0;
  private readonly log: string[] = [];
  // The first rule that was broken. One that breaks inside a call would else only look like a call that failed.
  private broken?: Error;
  views: View[] = [];
  mode: Mode = 'ok';
  hidden = false;
  reads = 0;
  // How often each rule had something to say.
  readonly checked = { i: 0, ii: 0, iii: 0, iv: 0 };

  constructor(readonly seed: number) {
    this.random = generator(seed);
    // The ids of the windows and the spread of the page's own waits are drawn too, from a stream of their own.
    jest.spyOn(Math, 'random').mockImplementation(generator(seed + 1_000_000));
    const browser = this; // eslint-disable-line @typescript-eslint/no-this-alias
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      configurable: true,
      writable: true,
      value: class {
        onmessage: ((event: { data: unknown }) => void) | null = null;
        view = browser.opening;
        constructor() {
          browser.channels.add(this);
        }
        postMessage(data: unknown): void {
          // A window that is closed says nothing any more, also not how its last calls ended.
          if (!browser.channels.has(this)) return;
          const copy = JSON.stringify(data);
          for (const other of browser.channels) {
            // Late and out of order: each message takes its own time.
            if (other === this) continue;
            setTimeout(() => {
              browser.delivered += 1;
              other.onmessage?.({ data: JSON.parse(copy) });
            }, browser.pick(101));
          }
        }
      },
    });
  }

  pick(below: number): number {
    return Math.floor(this.random() * below);
  }

  chance(share: number): boolean {
    return this.random() < share;
  }

  private fail(rule: string, text: string): never {
    this.broken ??= new Error(
      `rule (${rule}) broken, seed ${this.seed}, at ${this.now} ms: ${text}\n${this.log.slice(-25).join('\n')}`,
    );
    throw this.broken;
  }

  note(text: string): void {
    this.log.push(`${this.now} ${text}`);
  }

  // wallet-api's sliding hour of one kind: `known` without what the windows cannot know.
  private counted(kind: 'read' | 'write', known: boolean, slack = 0): number {
    return this.calls.filter(
      (call) =>
        call.kind === kind &&
        call.countedAt !== undefined &&
        call.countedAt > this.now - HOUR_MS - slack &&
        !(known && call.unknown),
    ).length;
  }

  // What the windows may take for running: calls on their way, or whose end another window hears of only in a moment.
  private underway(kind: 'read' | 'write'): number {
    return this.calls.filter((call) => {
      if (call.kind !== kind || this.now >= call.sentAt + 60_000 + 500) return false;
      if (call.view.closedAt !== undefined && (call.endedAt ?? Infinity) >= call.view.closedAt) return true;
      return call.endedAt === undefined || (this.now < call.endedAt + 300 && call.countedAt === undefined);
    }).length;
  }

  // What starts of the app may still reserve, those of closed windows for their minute.
  private reserved(except?: View): number {
    return [...this.all].filter((view) => {
      if (view === except || view.starting === undefined) return false;
      return this.now < view.starting + 60_000 + 500;
    }).length;
  }
  private readonly all = new Set<View>();

  private async call(view: View, kind: 'read' | 'write', answer: () => unknown): Promise<unknown> {
    try {
      if (!this.broken) return await this.answer(view, kind, answer);
    } catch (error) {
      if (!this.broken) throw error;
    }
    // Once a rule is broken nothing is answered any more, and `flush` ends the run.
    if (this.quick) throw this.broken;
    return new Promise<never>(() => undefined);
  }

  private async answer(view: View, kind: 'read' | 'write', answer: () => unknown): Promise<unknown> {
    const row = view.row === 'startEnd' ? view.start : view.row;
    const user = view.paying || USER.includes(row);
    const call: ModelCall = { kind, user, sentAt: this.now, view };
    this.calls.push(call);
    view.running += 1;
    if (kind === 'read') {
      this.reads += 1;
      if (!user && view.lostRead && this.lastAnswerAt < view.lostRead.endedAt - 300) {
        this.checked.iv += 1;
        const gap = this.now - view.lostRead.sentAt;
        if (gap < 1_000) this.fail('iv', `${view.name} reads again ${gap} ms after a read that got no answer`);
      }
    }
    const mode = mockWorld.online ? this.mode : 'lost';
    const odd = this.quick || this.random() >= 0.03 ? undefined : this.pick(5);
    const wait = async (ms: number) => {
      if (!this.quick) await new Promise<void>((resolve) => setTimeout(resolve, ms));
    };
    const end = (status?: { statusCode: number; code?: string; retryAfter?: number }, lost = false): void => {
      view.running -= 1;
      call.endedAt = this.now;
      if (!lost) this.lastAnswerAt = this.now;
      if (kind === 'read') view.lostRead = lost ? { sentAt: call.sentAt, endedAt: this.now } : undefined;
      if (!lost && !status && kind === 'read' && view.owed !== undefined && call.sentAt >= view.owed)
        view.owed = undefined;
      if ((status && !lost) || (lost && kind === 'write')) view.failedAt = this.now;
      if (status?.retryAfter) view.limitedUntil = this.now + status.retryAfter * 1_000;
      if (status || lost) throw Object.assign(new Error('call'), status ?? { statusCode: 0 });
    };
    await wait(20 + this.pick(60));
    if (mode === 'lost' || mode === 'gateway') {
      await wait(this.pick(1_500));
      return end(mode === 'gateway' ? { statusCode: 502 } : undefined, true);
    }
    // Before the count: the session, the switches, the types.
    if (odd === 0) return end({ statusCode: 401 });
    if (odd === 1) return end({ statusCode: 403 });
    if (odd === 2) return end({ statusCode: 400, code: 'BadRequest' });
    const limit = kind === 'read' ? READS : WRITES;
    const before = this.counted(kind, false);
    if (before >= limit) {
      if (!user) this.judge(kind, call, 1);
      const oldest = Math.min(
        ...this.calls
          .filter((other) => other.kind === kind && (other.countedAt ?? -Infinity) > this.now - HOUR_MS)
          .map((other) => other.countedAt as number),
      );
      const retryAfter = Math.ceil((oldest + HOUR_MS - this.now) / 1000);
      return end({ statusCode: 429, code: 'WaystoneRateLimited', retryAfter });
    }
    call.countedAt = this.now;
    if (view.closedAt !== undefined && this.views.length === 0) call.unknown = true;
    if (!user) this.judge(kind, call, 0);
    await wait(this.pick(60));
    if (mode === 'unheard') {
      call.unknown = true;
      return end(undefined, true);
    }
    if (odd === 3) return end({ statusCode: 403, code: 'WaystoneRegtestUnavailable' });
    if (kind === 'write' && mode === 'nodeDown') return end({ statusCode: 503, code: 'WaystoneNodeUnavailable' });
    end();
    return answer();
  }

  // Rule (iii), for a call of the app that arrived: beyond 590 and 113 at most one call of each of 4 other windows, not
  // counting what the user did meanwhile. `refused`: a 429, which adds nothing to the count.
  private judge(kind: 'read' | 'write', call: ModelCall, refused: number): void {
    this.checked.iii += 1;
    const ofUser = this.calls.filter(
      (other) =>
        other.kind === kind && other.user && !other.unknown && (other.countedAt ?? -Infinity) >= call.sentAt - 60_000,
    ).length;
    const most = (kind === 'read' ? READS - 6 : WRITES - 3) + ofUser;
    const used = this.counted(kind, true) + refused;
    if (used > most) this.fail('iii', `a ${kind} of the app in ${call.view.name} (${call.view.row}) is number ${used}`);
  }

  async open(): Promise<void> {
    this.opened += 1;
    const view: View = {
      name: `window ${this.opened}`,
      live: { publishLiveVersion: () => undefined },
      clock: () => undefined,
      state: () => ({ phase: { step: 'hidden' }, retry: () => undefined, follow: () => undefined }),
      close: () => undefined,
      row: 'open',
      start: 'open',
      running: 0,
      paying: false,
      failedAt: -1,
      limitedUntil: -1,
    };
    this.note(`${view.name} opens`);
    this.all.add(view);
    const account = () => ({
      rulesVersion: 3,
      mode: 'shared',
      address: this.seed % 3 === 0 ? null : 'bcrt1zown',
      utxos: [],
      payments: [],
      incoming: [],
      welcomeGrant: null,
      node: { status: this.mode === 'nodeDown' ? 'unavailable' : 'ok', height: 1 },
    });
    const queued = { rulesVersion: 3, paymentId: 'p', txid: 't', status: 'queued', confirmedTxid: 't' };
    const api = {
      waystoneLiveAccount: () => this.call(view, 'read', account),
      waystoneLiveAddress: () =>
        this.call(view, 'write', () => ({ rulesVersion: 3, address: 'bcrt1zown', welcomeGrant: null })),
      waystoneLivePrepare: () => this.call(view, 'write', () => ({ rulesVersion: 3 })),
      waystoneLiveSubmit: () => this.call(view, 'write', () => queued),
      asks: (row: Row) => {
        view.row = row;
        if (STARTS.includes(row)) view.start = row;
        if (row === 'pushStart' || row === 'repeat') view.starting = this.now;
      },
      answered: (row: Row | 'address', answer: { kind: string; code?: string }) => this.answered(view, row, answer),
    };
    this.opening = view;
    let hook!: typeof import('../components/home/wallet/passkey-waystone');
    jest.isolateModules(() => {
      hook = jest.requireActual('../components/home/wallet/passkey-waystone');
      view.live = jest.requireMock('../components/home/wallet/passkey-live');
      view.clock = jest.requireMock('../util/waystone-wallet').waystoneNow;
    });
    const session = {
      token: 'token',
      credentialId: 'cred',
      bitcoinNetwork: 'regtest',
      keys: { wiped: false },
      accountId: 'account',
    } as unknown as OpenPasskey;
    await act(async () => {
      const rendered = renderHook(() => hook.useWaystone(session, api));
      view.state = () => rendered.result.current as unknown as ReturnType<View['state']>;
      view.close = rendered.unmount;
    });
    (view.state() as unknown as { registerReview: (handler: () => Promise<void>) => void }).registerReview(
      async () => undefined,
    );
    this.opening = undefined;
    this.views.push(view);
    await this.flush();
  }

  // Rule (ii): what the app answered to the user without a call.
  private answered(view: View, row: Row | 'address', answer: { kind: string; code?: string }): void {
    // The app sends no registration to a node that is down: such a start was refused, and has the pace of one.
    if (answer.code === 'waystone-node-unavailable') view.failedAt = this.now;
    if (row === 'address') return;
    const held = answer.code === 'waystone-read-budget';
    if (row === 'startEnd' || held || answer.kind === 'error') view.starting = undefined;
    if (!USER.includes(row)) return;
    this.checked.ii += 1;
    if (!held) return;
    const needed = row === 'open' ? 3 : 1;
    const reads = this.counted('read', true, 500) + this.underway('read') + needed;
    const writes = row === 'open' ? this.counted('write', true, 500) + this.underway('write') + 1 : 0;
    if (reads <= READS && writes <= WRITES)
      this.fail('ii', `${view.name} is refused ${row} at ${reads - needed} reads`);
  }

  private async flush(): Promise<void> {
    await act(async () => {
      for (let step = 0; step < 25; step += 1) await Promise.resolve();
    });
    if (this.broken) throw this.broken;
  }

  // Lets time pass timer by timer, and looks at every window after each.
  async pass(ms: number): Promise<void> {
    const from = Date.now();
    const began = this.now;
    let reached = false;
    setTimeout(() => {
      reached = true;
    }, ms);
    // Messages between the windows are as many as the calls they tell of; only other timers can spin.
    const messages = this.delivered;
    let fired = 0;
    while (!reached) {
      await act(async () => {
        jest.advanceTimersToNextTimer();
        this.now = began + (Date.now() - from);
      });
      await this.flush();
      this.look();
      fired += 1;
      const own = fired - (this.delivered - messages);
      if (own > 2_000 + ms / 2) this.fail('v', `${own} timers in ${ms} ms`);
    }
  }

  // Rule (i).
  private look(): void {
    for (const view of this.views) {
      const { step } = view.state().phase;
      const ready = step === 'ready';
      const needed = ready ? 1 : 3;
      const reads = this.counted('read', true, 500) + this.underway('read') + 3 * this.reserved(view) + needed;
      const writes = this.counted('write', true, 500) + this.underway('write') + this.reserved(view) + 1;
      const due =
        view.owed !== undefined &&
        view.owed > view.failedAt &&
        this.now >= view.limitedUntil &&
        step !== 'stopped' &&
        mockWorld.online &&
        !this.hidden &&
        (this.mode === 'ok' || this.mode === 'nodeDown') &&
        view.running === 0 &&
        reads <= READS - 10 &&
        (ready || writes <= WRITES - 7);
      if (!due) {
        view.dueSince = undefined;
        continue;
      }
      this.checked.i += 1;
      view.dueSince ??= this.now;
      const waited = this.now - view.dueSince;
      if (waited > 1_000)
        this.fail('i', `${view.name} (${step}) owes a change for ${waited} ms at ${reads - needed} reads`);
    }
  }

  push(): void {
    this.note('a change is pushed');
    for (const view of this.views) {
      if (this.hidden || !mockWorld.online) continue;
      view.owed = this.now;
      act(() => view.live.publishLiveVersion(false, true, true));
    }
  }

  // The focus, or the return of the tab or the network.
  refresh(): void {
    for (const view of this.views) act(() => view.live.publishLiveVersion(false, true, false));
  }

  show(visible: boolean): void {
    this.note(visible ? 'the tab shows' : 'the tab hides');
    this.hidden = !visible;
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: visible ? 'visible' : 'hidden',
    });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    if (visible) this.refresh();
  }

  connect(online: boolean): void {
    this.note(online ? 'online' : 'offline');
    mockWorld.online = online;
    if (online) this.refresh();
  }

  answers(mode: Mode): void {
    this.note(`wallet-api: ${mode}`);
    this.mode = mode;
  }

  // Changes pushed twice a second, each of them read.
  async storm(changes: number): Promise<void> {
    for (let change = 0; change < changes; change += 1) {
      this.push();
      await this.pass(500);
    }
  }

  // An hour that is used up to the last reads right after windows opened while reads were lost: what a new window asks the
  // others for is then on its way together with the ends of their calls, and one read too many in the count shows.
  async edge(): Promise<void> {
    this.sleep(HOUR_MS + 60_000);
    if (!mockWorld.online) this.connect(true);
    if (this.hidden) this.show(true);
    this.answers('ok');
    if (this.views.length === 0) await this.open();
    await this.pass(40_000);
    this.answers('lost');
    for (let round = 0; round < 4; round += 1) {
      this.push();
      await this.pass(1 + this.pick(1_200));
      if (this.views.length > 2) this.closeWindow(this.views[1 + this.pick(this.views.length - 1)]);
      await this.open();
      await this.pass(1 + this.pick(150));
    }
    this.answers('ok');
    await this.use(this.views[0], 578 + this.pick(12));
    this.push();
    await this.pass(3_000);
  }

  // Calls of the user that take no time, so that an hour is soon nearly used.
  async use(view: View, total: number): Promise<void> {
    const wallet = view.state().wallet;
    if (!wallet) return;
    this.note(`${view.name} reads up to ${total}`);
    this.quick = true;
    for (let read = this.counted('read', false) + this.underway('read'); read < total; read += 1) {
      if (this.broken || this.mode !== 'ok' || !mockWorld.online) break;
      await wallet.account('user');
    }
    this.quick = false;
    await this.flush();
  }

  pay(view: View): void {
    const { wallet, phase, follow } = view.state();
    if (!wallet || phase.step !== 'ready' || view.paying) return;
    this.note(`${view.name} pays`);
    view.paying = true;
    void wallet.send({ destination: 'bcrt1zdest', amountSats: 2_000 }).then((answer) => {
      view.paying = false;
      if (answer.kind === 'ok' && view.closedAt === undefined) act(() => follow(wallet));
    });
  }

  tryAgain(view: View): void {
    const { wallet, phase, retry } = view.state();
    if (!wallet || phase.step === 'stopped') return;
    this.note(`${view.name}: Try again`);
    act(() => retry());
  }

  closeWindow(view: View): void {
    this.note(`${view.name} closes`);
    act(() => view.close());
    view.closedAt = this.now;
    this.views = this.views.filter((other) => other !== view);
    for (const channel of this.channels) if (channel.view === view) this.channels.delete(channel);
    // What a closed window had under way may be counted without anybody hearing of it, and with the last window all goes.
    for (const call of this.calls) {
      if (this.views.length === 0 || (call.view === view && call.endedAt === undefined)) call.unknown = true;
    }
  }

  // A clock that is set back and a sleep are told apart only by a look at the clock between them: without one the browser
  // sees their sum, and nothing can say what it was made of (waystoneNow).
  private lookAtClocks(): void {
    for (const view of this.views) view.clock();
  }

  // The device sleeps: time passes, its clock with it, and no timer runs.
  sleep(ms: number): void {
    this.lookAtClocks();
    this.note(`the device sleeps ${ms} ms`);
    jest.setSystemTime(Date.now() + ms);
    this.now += ms;
    // Calls no rule looks at any more: they ended, and were sent and counted more than an hour and two minutes ago.
    this.calls = this.calls.filter(
      (call) =>
        call.endedAt === undefined || Math.max(call.sentAt, call.countedAt ?? 0) > this.now - HOUR_MS - 2 * 60_000,
    );
    for (const view of this.views) view.dueSince = undefined;
  }

  // The clock of the device is set back; no time passes.
  setBack(ms: number): void {
    this.lookAtClocks();
    this.note(`the clock is set back ${ms} ms`);
    jest.setSystemTime(Date.now() - ms);
  }

  async end(): Promise<void> {
    for (const view of [...this.views]) this.closeWindow(view);
    await this.pass(5_000);
    // React leaves microtasks behind that the fake timers count; run those, no timer.
    jest.runAllTicks();
    if (jest.getTimerCount() > 0) this.fail('v', `${jest.getTimerCount()} timers are left`);
    const { reads } = this;
    await this.pass(HOUR_MS);
    if (this.reads !== reads) this.fail('v', 'a closed window reads');
  }
}

async function search(seed: number): Promise<Browser> {
  mockWorld.online = true;
  mockWorld.stream = seed % 2 === 1;
  const browser = new Browser(seed);
  browser.show(true);
  await browser.open();
  await browser.pass(1_000);
  // Some runs begin with more changes than the app may read by itself in an hour, most where it gets narrow.
  if (seed % 4 === 1) await browser.storm(360);
  const fill = [0, 340, 560, 580, 586, 588, 589, 594][browser.pick(8)];
  for (let part = 1; part <= 3; part += 1) {
    await browser.use(browser.views[0], Math.round((fill * part) / 3));
    await browser.pass(1 + browser.pick(40_000));
  }
  for (let step = 0; step < STEPS; step += 1) {
    const view = browser.views[browser.pick(Math.max(1, browser.views.length))];
    const dice = browser.pick(100);
    if (dice < 34) browser.push();
    else if (dice < 40) browser.refresh();
    else if (dice < 47) {
      if (browser.views.length < 5) await browser.open();
    } else if (dice < 52) {
      if (view && browser.views.length > (browser.chance(0.1) ? 0 : 1)) browser.closeWindow(view);
    } else if (dice < 57) {
      if (view) browser.pay(view);
    } else if (dice < 61) {
      if (view) browser.tryAgain(view);
    } else if (dice < 65) browser.show(browser.hidden);
    else if (dice < 69) browser.connect(!mockWorld.online);
    else if (dice < 75) browser.answers((['lost', 'unheard', 'gateway', 'nodeDown'] as const)[browser.pick(4)]);
    else if (dice < 85) browser.answers('ok');
    else if (dice < 88) {
      if (view) await browser.use(view, 580 + browser.pick(15));
    } else if (dice < 89) browser.sleep(HOUR_MS - 30_000 + browser.pick(60_000));
    else if (dice < 91) browser.setBack(browser.pick(3 * HOUR_MS));
    // Often nothing but a moment, sometimes long enough for the timers.
    await browser.pass(1 + browser.pick(browser.chance(0.1) ? 90_000 : 1_600));
  }
  for (let edge = 0; edge < EDGES; edge += 1) await browser.edge();
  await browser.end();
  return browser;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2027-01-01T00:00:00Z'));
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  delete (document as { visibilityState?: unknown }).visibilityState;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const checked = { i: 0, ii: 0, iii: 0, iv: 0 };

it.each(SEEDS)('finds no sequence that breaks a rule, seed %i', async (seed) => {
  const browser = await search(seed);
  for (const rule of ['i', 'ii', 'iii', 'iv'] as const) checked[rule] += browser.checked[rule];
});

it('has put every rule to the test', () => {
  for (const rule of ['i', 'ii', 'iii', 'iv'] as const) expect([rule, checked[rule] > 50]).toEqual([rule, true]);
});
