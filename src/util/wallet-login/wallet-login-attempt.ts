import { toWalletLoginError, WalletLoginError, WalletLoginErrorKind } from './wallet-login-error';
import { API_PHASES, WalletLoginDeadlines, WalletLoginPhase } from './wallet-login-phase';

export type WalletLoginTimings = Partial<Record<WalletLoginPhase, number>>;

export interface WalletLoginAttemptOptions {
  deadlines: WalletLoginDeadlines;
  // called when the attempt enters a phase, for the screen
  onPhase?: (phase: WalletLoginPhase) => void;
  // the window whose `offline` event ends a phase that waits for the DFX API
  win?: Window;
  now?: () => number;
  id?: string;
}

/**
 * A random id of 16 hex characters. It names one attempt in the metrics and nothing else, so it needs no secret
 * randomness: without the browser's crypto API it is made with Math.random.
 */
export function newAttemptId(cryptoApi: Pick<Crypto, 'getRandomValues'> | undefined = globalThis.crypto): string {
  const bytes = new Uint8Array(8);
  if (cryptoApi?.getRandomValues) cryptoApi.getRandomValues(bytes);
  else bytes.forEach((_, i) => (bytes[i] = Math.floor(Math.random() * 256)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * One login attempt. Every step of the attempt runs through `run`, which bounds it by the deadline of its phase, ends
 * it at once when the attempt is cancelled (a cancel, a retry, another wallet, the screen closing) and when the browser
 * goes offline while it waits for the DFX API, and turns every failure into a typed `WalletLoginError`. An answer that
 * arrives after the attempt ended is never used: `run` rejects instead, so no late answer can write a session, log out
 * or navigate. The request itself cannot always be stopped (a wallet window stays open until the user closes it, and
 * the SDK takes no abort signal); `signal` aborts what takes one.
 */
export class WalletLoginAttempt {
  readonly id: string;
  readonly timings: WalletLoginTimings = {};

  private readonly controller = new AbortController();
  private readonly deadlines: WalletLoginDeadlines;
  private readonly onPhase?: (phase: WalletLoginPhase) => void;
  private readonly win?: Window;
  private readonly now: () => number;
  private ended = false;
  private failure?: WalletLoginErrorKind;
  private lastPhase?: WalletLoginPhase;

  constructor({ deadlines, onPhase, win, now, id }: WalletLoginAttemptOptions) {
    this.deadlines = deadlines;
    this.onPhase = onPhase;
    this.win = win;
    this.now = now ?? (() => Date.now());
    this.id = id ?? newAttemptId();
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** True until the attempt was cancelled or ended. */
  get isActive(): boolean {
    return !this.ended && !this.controller.signal.aborted;
  }

  /** The last phase the attempt entered; discovery before its first step. */
  get phase(): WalletLoginPhase {
    return this.lastPhase ?? WalletLoginPhase.DISCOVERY;
  }

  /** Ends the attempt: every step that still runs rejects with `cancelled`, and no later step starts. */
  cancel(): void {
    if (!this.controller.signal.aborted) this.controller.abort();
  }

  /** Ends the attempt after its last step; what still runs afterwards is ignored like after a cancel. */
  end(): void {
    this.ended = true;
    this.cancel();
  }

  /**
   * Ends the attempt with `kind` (for example a change of the wallet's account): the step that runs, and every step
   * asked for later, rejects with that kind instead of `cancelled`.
   */
  fail(kind: WalletLoginErrorKind): void {
    if (!this.isActive) return;
    this.failure = kind;
    this.cancel();
  }

  private get endKind(): WalletLoginErrorKind {
    return this.failure ?? WalletLoginErrorKind.CANCELLED;
  }

  run<T>(phase: WalletLoginPhase, task: (signal: AbortSignal) => Promise<T> | T): Promise<T> {
    if (!this.isActive) return Promise.reject(new WalletLoginError(this.endKind, phase));

    const isApiPhase = API_PHASES.includes(phase);
    const win = this.win;
    if (isApiPhase && win && !win.navigator.onLine) {
      return Promise.reject(new WalletLoginError(WalletLoginErrorKind.OFFLINE, phase));
    }

    this.lastPhase = phase;
    this.onPhase?.(phase);
    const started = this.now();
    const signal = this.controller.signal;

    return new Promise<T>((resolve, reject) => {
      let isSettled = false;

      const settle = (finish: () => void) => {
        if (isSettled) return;
        isSettled = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        win?.removeEventListener('offline', onOffline);
        this.timings[phase] = (this.timings[phase] ?? 0) + Math.max(0, this.now() - started);
        finish();
      };

      const fail = (kind: WalletLoginErrorKind) => {
        // a deadline or the loss of the network ends the whole attempt, so nothing else of it goes on
        if (kind !== WalletLoginErrorKind.CANCELLED) this.cancel();
        reject(new WalletLoginError(kind, phase));
      };

      const onAbort = () => settle(() => fail(this.endKind));
      const onOffline = () => settle(() => fail(WalletLoginErrorKind.OFFLINE));
      const timer = setTimeout(() => settle(() => fail(WalletLoginErrorKind.TIMEOUT)), this.deadlines[phase]);

      signal.addEventListener('abort', onAbort);
      if (isApiPhase) win?.addEventListener('offline', onOffline);

      let answer: Promise<T>;
      try {
        answer = Promise.resolve(task(signal));
      } catch (e) {
        answer = Promise.reject(e);
      }

      answer.then(
        (value) =>
          settle(() => {
            if (this.isActive) resolve(value);
            else reject(new WalletLoginError(this.endKind, phase));
          }),
        (e) =>
          settle(() => {
            if (!this.isActive) return reject(new WalletLoginError(this.endKind, phase));
            reject(toWalletLoginError(e, phase, win ? win.navigator.onLine : true));
          }),
      );
    });
  }
}
