import { WalletLoginTimings } from './wallet-login-attempt';
import { WalletLoginErrorKind } from './wallet-login-error';
import { WalletFamily, WalletSource } from './injected-wallets';
import { WALLET_LOGIN_PHASES, WalletLoginPhase } from './wallet-login-phase';

// One record per login attempt with a browser wallet, for the aggregate monitoring of the login (switch
// walletLoginMetrics; DFXswiss/front-api answers POST /v1/telemetry/wallet-login and checks the same allowlist). Every
// field is an allowlisted value, a bucketed count or a rounded duration: no address, no signature, no session, no
// wallet name the wallet chose, no raw error text, no user agent string and no id other than the random id of the
// attempt itself, which links nothing beyond that one attempt.

export const WALLET_LOGIN_METRIC_VERSION = 1;

export type WalletLoginOutcome = 'success' | WalletLoginErrorKind;

export enum BrowserFamily {
  CHROME = 'chrome',
  EDGE = 'edge',
  FIREFOX = 'firefox',
  SAFARI = 'safari',
  OPERA = 'opera',
  BRAVE = 'brave',
  SAMSUNG = 'samsung',
  OTHER = 'other',
}

export interface WalletLoginMetric {
  v: number;
  attemptId: string;
  outcome: WalletLoginOutcome;
  // the phase the attempt ended in
  phase: WalletLoginPhase;
  // milliseconds per phase, rounded to 10 ms and capped at the longest deadline
  timings: WalletLoginTimings;
  walletFamily: WalletFamily;
  walletSource: WalletSource;
  // the number of injected wallets found, 0 to 5 (5 means five or more)
  walletCount: number;
  browserFamily: BrowserFamily;
  // the major version of the browser, 0 when unknown
  browserVersion: number;
  mobile: boolean;
  // `login` signs in, `connect` adds the wallet to a signed-in account
  flow: 'login' | 'connect';
  // the number of the attempt on this screen, 0 for the first, at most 5
  retry: number;
  // the stable code of a DFX API error (upper case letters, digits and underscores), else absent
  apiCode?: string;
}

export interface WalletLoginMetricInput {
  attemptId: string;
  outcome: WalletLoginOutcome;
  phase: WalletLoginPhase;
  timings: WalletLoginTimings;
  walletFamily?: WalletFamily;
  walletSource?: WalletSource;
  walletCount: number;
  userAgent: string;
  mobile: boolean;
  isConnect: boolean;
  retry: number;
  apiCode?: string;
}

const MAX_TIMING = 600_000;

const BROWSERS: [RegExp, BrowserFamily][] = [
  [/SamsungBrowser\/(\d+)/, BrowserFamily.SAMSUNG],
  [/Edg(?:e|A|iOS)?\/(\d+)/, BrowserFamily.EDGE],
  [/(?:OPR|Opera)\/(\d+)/, BrowserFamily.OPERA],
  [/Brave\/(\d+)/, BrowserFamily.BRAVE],
  [/(?:Firefox|FxiOS)\/(\d+)/, BrowserFamily.FIREFOX],
  [/(?:Chrome|CriOS)\/(\d+)/, BrowserFamily.CHROME],
  [/Version\/(\d+)[^ ]* (?:Mobile\/\S+ )?Safari\//, BrowserFamily.SAFARI],
];

/** The family and major version of the browser, read from its user agent; the user agent itself is never sent. */
export function browserOf(userAgent: string): { family: BrowserFamily; version: number } {
  for (const [pattern, family] of BROWSERS) {
    const match = pattern.exec(userAgent);
    if (match) return { family, version: Math.min(Number(match[1]), 999) };
  }
  return { family: BrowserFamily.OTHER, version: 0 };
}

function clamp(value: number, max: number): number {
  return Math.max(0, Math.min(max, Math.floor(value)));
}

function roundedTimings(timings: WalletLoginTimings): WalletLoginTimings {
  const rounded: WalletLoginTimings = {};
  for (const phase of WALLET_LOGIN_PHASES) {
    const value = timings[phase];
    if (typeof value === 'number' && Number.isFinite(value))
      rounded[phase] = Math.round(clamp(value, MAX_TIMING) / 10) * 10;
  }
  return rounded;
}

/**
 * The outcome as the record names it. front-api accepts the outcomes of version 1 only (DFXswiss/front-api,
 * docs/wallet-login-metrics.md); an unreachable DFX API is an API failure there, recorded without an API code, and a
 * request the wallet has not authorized is `unknown`, as it was before it had a kind of its own.
 */
export function recordedOutcome(outcome: WalletLoginOutcome): WalletLoginOutcome {
  if (outcome === WalletLoginErrorKind.UNREACHABLE) return WalletLoginErrorKind.API;
  if (outcome === WalletLoginErrorKind.UNAUTHORIZED) return WalletLoginErrorKind.UNKNOWN;
  return outcome;
}

export function buildWalletLoginMetric(input: WalletLoginMetricInput): WalletLoginMetric {
  const browser = browserOf(input.userAgent);
  const metric: WalletLoginMetric = {
    v: WALLET_LOGIN_METRIC_VERSION,
    attemptId: /^[0-9a-f]{16}$/.test(input.attemptId) ? input.attemptId : '0'.repeat(16),
    outcome: recordedOutcome(input.outcome),
    phase: input.phase,
    timings: roundedTimings(input.timings),
    walletFamily: input.walletFamily ?? WalletFamily.OTHER,
    walletSource: input.walletSource ?? WalletSource.LEGACY,
    walletCount: clamp(input.walletCount, 5),
    browserFamily: browser.family,
    browserVersion: browser.version,
    mobile: input.mobile,
    flow: input.isConnect ? 'connect' : 'login',
    retry: clamp(input.retry, 5),
  };
  if (input.apiCode && /^[A-Z][A-Z0-9_]{1,63}$/.test(input.apiCode)) metric.apiCode = input.apiCode;
  return metric;
}

/** Sends the record and forgets it: a failure of the metrics never reaches the login. */
export function sendWalletLoginMetric(
  metric: WalletLoginMetric,
  send: (data: WalletLoginMetric) => Promise<unknown>,
): void {
  try {
    send(metric).catch(() => undefined);
  } catch {
    // the record is lost; the login goes on
  }
}
