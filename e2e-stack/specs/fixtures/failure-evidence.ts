/**
 * What a failed test of a run on a real environment (playwright.environments.config.ts) keeps about the page it ended
 * on, besides the request log and Playwright's own screenshot: where the main frame went and when, seen from outside
 * (Playwright's `framenavigated`, which also reports navigations inside one document) and from inside the page
 * (`history.pushState`, `history.replaceState` and `popstate`, each with the address the page had right after it), the
 * address the page itself reads at the end (`location.href`), the headings it shows, and a screenshot.
 *
 * A passing test pays only for the recording in memory: nothing is read from the page and nothing is written. Only
 * fixtures/environment.ts uses this file; its rules are proven on their own by failure-evidence.unit.spec.ts.
 *
 * What the evidence may hold. An address is kept as origin, path and the query parameters of EVIDENCE_PARAMS with a
 * short plain value; every other parameter keeps its name only, a parameter without `=` (a bare token) not even that,
 * and user name, password and fragment are dropped (evidenceUrl). So no session, signature, invite or one-time code of
 * an address reaches it. Never a request or response body, a header, a cookie or the page's storage. A heading is a
 * text the page shows: it is redacted like every text of the log, mail addresses and IBANs are taken out, and it is
 * cut. The screenshot shows the page, as Playwright's own does (e2e-stack/README.md, "Screenshots").
 *
 * A listed module (ALLOWED_LOCAL_MODULES of test-environments.ts): it listens to a page it is given, reads its address
 * and headings and takes a picture of it. It sends no request, routes nothing and writes no file but that picture.
 */

import type { Page } from '@playwright/test';
import { redactText } from './test-environments';

/** The query parameters whose value stays in the evidence: switches of the app's own links, never a credential. */
export const EVIDENCE_PARAMS: readonly string[] = ['feature', 'route', 'lang', 'mode'];
/** A value that stays: a short word or path, so a credential in a listed parameter is dropped all the same. */
const PLAIN_VALUE = /^[A-Za-z0-9_.\/-]{1,64}$/;
/** A parameter name that stays: a short identifier. */
const PLAIN_NAME = /^[A-Za-z][A-Za-z0-9_.\[\]-]{0,39}$/;
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)?/g;
export const EVIDENCE_REMOVED = '[removed]';
export const UNREADABLE_ADDRESS = '[no address]';
const PATH_LIMIT = 300;
const PARAMS_LIMIT = 20;

/** The name of the function the page reports its history changes through (exposed on the context by the guard). */
export const HISTORY_BINDING = '__dfxE2eHistoryChange';
/** At most this many navigations are kept per page: the first FIRST_NAVIGATIONS and the newest of the rest. */
export const MAX_NAVIGATIONS = 300;
export const FIRST_NAVIGATIONS = 50;
/** At most this many pages of a failed test are read and photographed. */
export const MAX_PAGES = 4;
/** At most this many bytes the evidence file of one test holds (fitEvidence). */
export const EVIDENCE_LIMIT_BYTES = 256 * 1024;
/** The evidence file of a failed test, in the test's output directory, beside its screenshots. */
export const EVIDENCE_FILE = 'failure-evidence.json';
const HEADINGS_LIMIT = 10;
const HEADING_LIMIT = 120;
const STACK_FRAMES = 6;
/** How long reading the page's state, and taking its picture, may take: a page that no longer answers holds no end. */
export const STATE_LIMIT_MS = 3_000;
export const SCREENSHOT_LIMIT_MS = 5_000;

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return text;
  }
}

/**
 * An address as the evidence may hold it: origin and path, the parameters of EVIDENCE_PARAMS with a short plain value,
 * every other parameter by name only, a bare parameter not at all; no user name, password or fragment. An address of
 * another scheme keeps its scheme only, a text that is no address nothing.
 */
export function evidenceUrl(raw: unknown): string {
  if (typeof raw !== 'string' || raw === '') return UNREADABLE_ADDRESS;
  if (raw === 'about:blank') return raw;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return UNREADABLE_ADDRESS;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return `${url.protocol}${EVIDENCE_REMOVED}`;
  const path = url.pathname.replace(JWT, EVIDENCE_REMOVED);
  const parts = url.search
    .slice(1)
    .split('&')
    .filter((part) => part !== '');
  const params = parts.slice(0, PARAMS_LIMIT).map((part) => {
    const at = part.indexOf('=');
    // A parameter without `=` is a value without a name (`?<token>`): nothing of it stays.
    if (at === -1) return EVIDENCE_REMOVED;
    const name = safeDecode(part.slice(0, at));
    const value = safeDecode(part.slice(at + 1));
    if (!PLAIN_NAME.test(name)) return `${EVIDENCE_REMOVED}=${EVIDENCE_REMOVED}`;
    return `${name}=${EVIDENCE_PARAMS.includes(name) && PLAIN_VALUE.test(value) ? value : EVIDENCE_REMOVED}`;
  });
  if (parts.length > PARAMS_LIMIT) params.push(`(${parts.length - PARAMS_LIMIT} more)`);
  const shownPath = path.length > PATH_LIMIT ? `${path.slice(0, PATH_LIMIT)}(cut)` : path;
  return `${url.origin}${shownPath}${params.length > 0 ? `?${params.join('&')}` : ''}`;
}

/** A text the page shows, as the evidence may hold it: redacted, without mail addresses and IBANs, one line, cut. */
export function evidenceText(raw: unknown, limit = HEADING_LIMIT): string {
  const text = redactText(String(raw ?? ''))
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[A-Za-z]{2,}/g, EVIDENCE_REMOVED)
    .replace(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,3})?\b/g, EVIDENCE_REMOVED)
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > limit ? `${text.slice(0, limit)}(cut)` : text;
}

// ---------------------------------------------------------------------------------------------------------------------
// Inside the page
// ---------------------------------------------------------------------------------------------------------------------

/** The parts of a window the history recorder uses (a browser window; a stand-in in the unit test). */
export interface HistoryWindow {
  top?: unknown;
  location: { href: string };
  history: {
    state: unknown;
    length: number;
    pushState: (...args: unknown[]) => unknown;
    replaceState: (...args: unknown[]) => unknown;
  };
  addEventListener: (type: string, listener: () => void, capture?: boolean) => void;
}

/**
 * Runs in the page, before any of its scripts (historyRecorderSource): reports every `history.pushState`,
 * `history.replaceState` and `popstate` of the top window through the function `binding`, with the page's own clock, the
 * address the page has right after it (`location.href`), the router's position (`history.state.idx`, a number), the
 * length of the history and, for a call, the stack that made it. The page's call goes through unchanged: its result and
 * its error are the browser's own, and nothing the recorder does can fail it. Self-contained, because the page gets its
 * text: it names nothing outside its own body.
 */
export function installHistoryRecorder(win: HistoryWindow, binding: string): void {
  // Frames inside the page report nothing: the evidence is about the main frame.
  if (win.top !== undefined && win.top !== null && win.top !== win) return;
  const report = function (kind: string, threw: string | null, stack: string | null): void {
    try {
      const send = (win as unknown as Record<string, unknown>)[binding];
      if (typeof send !== 'function') return;
      const state = win.history.state as { idx?: unknown } | null;
      const sent = send({
        kind: kind,
        href: String(win.location.href).slice(0, 4096),
        at: Date.now(),
        idx: state !== null && typeof state === 'object' && typeof state.idx === 'number' ? state.idx : null,
        length: win.history.length,
        threw: threw,
        stack: stack,
      }) as { catch?: (handler: () => void) => void } | undefined;
      // The answer of the binding is of no use to the page; one that never comes (the context closed) is no error.
      if (sent && typeof sent.catch === 'function') sent.catch(function () {});
    } catch (error) {
      // The recorder never disturbs the page.
    }
  };
  const wrap = function (kind: 'pushState' | 'replaceState'): void {
    const original = win.history[kind];
    if (typeof original !== 'function') return;
    win.history[kind] = function (this: unknown) {
      let threw: string | null = null;
      let stack: string | null = null;
      try {
        stack = String(new Error().stack || '').slice(0, 4096);
      } catch (error) {
        stack = null;
      }
      try {
        // eslint-disable-next-line prefer-rest-params
        return original.apply(this, arguments as unknown as unknown[]);
      } catch (error) {
        const named = error as { name?: unknown } | null;
        threw = String((named && named.name) || 'error').slice(0, 64);
        throw error;
      } finally {
        report(kind, threw, stack);
      }
    };
  };
  wrap('pushState');
  wrap('replaceState');
  win.addEventListener(
    'popstate',
    function () {
      report('popstate', null, null);
    },
    true,
  );
}

/** The text of the init script that installs the recorder in every document of a context. */
export function historyRecorderSource(binding = HISTORY_BINDING): string {
  return `(${installHistoryRecorder.toString()})(window, ${JSON.stringify(binding)});`;
}

/** What readPageState hands back from the page, unchecked. */
export interface RawPageState {
  href: string;
  headings: string[];
  idx: number | null;
  length: number;
}

/**
 * Runs in the page at the end of a failed test: the address the page itself reads and the headings it shows (h1 to h3
 * and role heading, in the order of the page, only those with a box and not hidden). Self-contained, like the recorder.
 */
export function readPageState(): RawPageState {
  const headings: string[] = [];
  const nodes = document.querySelectorAll('h1, h2, h3, [role="heading"]');
  for (let index = 0; index < nodes.length && headings.length < 20; index += 1) {
    const node = nodes[index] as HTMLElement;
    if (node.getClientRects().length === 0) continue;
    const style = window.getComputedStyle(node);
    if (style.visibility === 'hidden' || style.display === 'none') continue;
    const text = String(node.innerText || node.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text !== '') headings.push(text.slice(0, 400));
  }
  const state = window.history.state as { idx?: unknown } | null;
  return {
    href: String(window.location.href).slice(0, 4096),
    headings: headings,
    idx: state !== null && typeof state === 'object' && typeof state.idx === 'number' ? state.idx : null,
    length: window.history.length,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The recording in memory
// ---------------------------------------------------------------------------------------------------------------------

export type NavigationSource = 'framenavigated' | 'pushState' | 'replaceState' | 'popstate';
const PAGE_SOURCES: readonly string[] = ['pushState', 'replaceState', 'popstate'];

export interface NavigationEntry {
  /** Who saw it: Playwright from outside (`framenavigated`) or the page itself. */
  source: NavigationSource;
  /** When: the test process's clock for `framenavigated`, the page's own clock for the others (one machine). */
  time: string;
  /** Where the main frame was right after it (evidenceUrl). */
  url: string;
  /** The router's position in the history (`history.state.idx`); null where there is none or nobody read it. */
  idx: number | null;
  /** The length of the page's history; null for `framenavigated`. */
  history_length: number | null;
  /** The name of the error a history call threw; null for a call that went through. */
  threw: string | null;
  /** The frames that made a history call, nearest first: function and script address with line and column. */
  stack: string[] | null;
}

function wholeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * The frames of a stack text as the evidence may hold them: without the recorder's own frame, each as
 * `<function> <script address>:<line>:<column>`, the address reduced like every other (evidenceUrl), at most
 * STACK_FRAMES. A line that names no script address is left out.
 */
export function stackFrames(raw: unknown): string[] | null {
  if (typeof raw !== 'string' || raw === '') return null;
  const frames: string[] = [];
  // The first line is the error's own, the second the recorder's wrapper around the history call, whatever the page
  // calls the script it came with: both go by position, so the caller of the history call is never taken for it.
  for (const line of raw.split('\n').slice(2)) {
    const found = /^\s*at (?:(.*?) \(?)?((?:https?|file|blob|data):[^\s()]*?):(\d+):(\d+)\)?\s*$/.exec(line);
    if (!found) continue;
    const name = (found[1] ?? '').replace(/[^\w$.<> ]/g, '').slice(0, 60);
    frames.push(`${name === '' ? '(anonymous)' : name} ${evidenceUrl(found[2])}:${found[3]}:${found[4]}`);
  }
  return frames.slice(0, STACK_FRAMES);
}

/**
 * The navigations of one page's main frame, kept in memory while its test runs: at most MAX_NAVIGATIONS, the first
 * FIRST_NAVIGATIONS and the newest of the rest, with the number it had to drop.
 */
export class NavigationRecorder {
  readonly entries: NavigationEntry[] = [];
  dropped = 0;

  private add(entry: NavigationEntry): void {
    this.entries.push(entry);
    if (this.entries.length > MAX_NAVIGATIONS) {
      this.entries.splice(FIRST_NAVIGATIONS, 1);
      this.dropped += 1;
    }
  }

  /** A navigation of the main frame as Playwright reports it, also one inside the document. */
  navigated(url: string, now = Date.now()): void {
    this.add({
      source: 'framenavigated',
      time: new Date(now).toISOString(),
      url: evidenceUrl(url),
      idx: null,
      history_length: null,
      threw: null,
      stack: null,
    });
  }

  /**
   * What the page reported through the binding. The page is not trusted: only a known kind is taken, its address is
   * reduced, its time is the page's own only when it is a time near this process's clock, and every other field is
   * checked. False for a report that is none.
   */
  fromPage(payload: unknown, now = Date.now()): boolean {
    if (payload === null || typeof payload !== 'object') return false;
    const report = payload as Record<string, unknown>;
    if (typeof report.kind !== 'string' || !PAGE_SOURCES.includes(report.kind)) return false;
    const at = typeof report.at === 'number' && Math.abs(report.at - now) < 24 * 60 * 60 * 1000 ? report.at : now;
    this.add({
      source: report.kind as NavigationSource,
      time: new Date(at).toISOString(),
      url: evidenceUrl(report.href),
      idx: wholeNumber(report.idx),
      history_length: wholeNumber(report.length),
      threw: typeof report.threw === 'string' ? report.threw.replace(/[^\w ]/g, '').slice(0, 64) : null,
      stack: stackFrames(report.stack),
    });
    return true;
  }
}

/** The parts of a page the recording listens to (a Playwright page; a stand-in in the unit test). */
export type WatchedPage = Pick<Page, 'on' | 'mainFrame'>;

/** Starts recording the navigations of the page's main frame as Playwright reports them; returns the recorder. */
export function watchNavigations(page: WatchedPage, recorder = new NavigationRecorder()): NavigationRecorder {
  page.on('framenavigated', (frame) => {
    if (frame !== page.mainFrame()) return;
    recorder.navigated(frame.url());
  });
  return recorder;
}

// ---------------------------------------------------------------------------------------------------------------------
// At the end of a failed test
// ---------------------------------------------------------------------------------------------------------------------

export interface PageEvidence {
  /** The number of the page among the pages of the test, from 1. */
  page: number;
  /** The address Playwright holds for the main frame (`page.url()`), or why there is none. */
  frame_url: string;
  /** The address the page itself read at the end (`location.href`); null when the page did not answer. */
  in_page_url: string | null;
  /** The headings the page showed, in its order; null when the page did not answer. */
  headings: string[] | null;
  /** The router's position and the length of the history, read in the page at the end. */
  idx: number | null;
  history_length: number | null;
  /** Why the page's state could not be read; null when it was. */
  state_error: string | null;
  /** The file name of the picture, in the test's output directory; null when none could be taken. */
  screenshot: string | null;
  screenshot_error: string | null;
  navigations: NavigationEntry[];
  navigations_dropped: number;
}

/** The parts of a page the evidence reads at the end (a Playwright page; a stand-in in the unit test). */
export type EvidencePage = Pick<Page, 'isClosed' | 'url' | 'evaluate' | 'screenshot'>;

async function within<T>(work: Promise<T>, limitMs: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${what} took longer than ${limitMs} ms`)), limitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function errorLine(error: unknown): string {
  return evidenceText(String(error instanceof Error ? error.message : error).split('\n')[0], 200);
}

/**
 * The evidence of one page of a failed test: the address Playwright holds, the page's own address and headings (read
 * in the page, within STATE_LIMIT_MS), a picture at `screenshotPath` (within SCREENSHOT_LIMIT_MS) and what `recorder`
 * kept. It never throws: what could not be read says why, and the rest stays.
 */
export async function pageEvidence(
  page: EvidencePage,
  recorder: NavigationRecorder | undefined,
  index: number,
  screenshotPath: string,
  limits: { stateMs: number; screenshotMs: number } = { stateMs: STATE_LIMIT_MS, screenshotMs: SCREENSHOT_LIMIT_MS },
): Promise<PageEvidence> {
  const evidence: PageEvidence = {
    page: index,
    frame_url: UNREADABLE_ADDRESS,
    in_page_url: null,
    headings: null,
    idx: null,
    history_length: null,
    state_error: null,
    screenshot: null,
    screenshot_error: null,
    navigations: recorder ? [...recorder.entries] : [],
    navigations_dropped: recorder?.dropped ?? 0,
  };
  let closed = true;
  try {
    closed = page.isClosed();
    evidence.frame_url = closed ? '[the page is closed]' : evidenceUrl(page.url());
  } catch (error) {
    evidence.frame_url = UNREADABLE_ADDRESS;
  }
  if (closed) {
    evidence.state_error = 'the page is closed';
    evidence.screenshot_error = 'the page is closed';
    return evidence;
  }
  try {
    const raw = (await within(page.evaluate(readPageState), limits.stateMs, 'reading the page')) as RawPageState | null;
    const shown: unknown[] = raw && Array.isArray(raw.headings) ? raw.headings : [];
    evidence.in_page_url = evidenceUrl(raw?.href);
    evidence.headings = shown
      .slice(0, HEADINGS_LIMIT)
      .map((heading) => evidenceText(heading))
      .filter((heading) => heading !== '');
    evidence.idx = wholeNumber(raw?.idx);
    evidence.history_length = wholeNumber(raw?.length);
  } catch (error) {
    evidence.state_error = errorLine(error);
  }
  try {
    await within(
      page.screenshot({ path: screenshotPath, timeout: limits.screenshotMs }),
      limits.screenshotMs + 500,
      'the screenshot',
    );
    evidence.screenshot = screenshotPath.split(/[\\/]/).pop() ?? null;
  } catch (error) {
    evidence.screenshot_error = errorLine(error);
  }
  return evidence;
}

export interface FailureEvidence {
  test: string;
  status: string;
  time: string;
  pages: PageEvidence[];
}

/**
 * The evidence within `limitBytes` as JSON text: while it is larger, the page with the most navigations loses the
 * middle half of them (counted in navigations_dropped), so the start and the end of each list stay.
 */
export function fitEvidence(evidence: FailureEvidence, limitBytes = EVIDENCE_LIMIT_BYTES): string {
  const pages = evidence.pages.map((page) => ({ ...page, navigations: [...page.navigations] }));
  const text = (): string => `${JSON.stringify({ ...evidence, pages }, null, 1)}\n`;
  let json = text();
  while (Buffer.byteLength(json) > limitBytes) {
    const largest = pages.reduce((a, b) => (b.navigations.length > a.navigations.length ? b : a), pages[0]);
    if (!largest || largest.navigations.length < 4) break;
    const cut = Math.floor(largest.navigations.length / 2);
    largest.navigations.splice(Math.floor(largest.navigations.length / 4), cut);
    largest.navigations_dropped += cut;
    json = text();
  }
  return json;
}

/**
 * The lines the log of a failed test gets: one `navigation` line per kept navigation, in the order they were kept, and
 * one `failure-evidence` line per page with its addresses, headings and picture.
 */
export function evidenceRecords(evidence: FailureEvidence): Array<{ type: string } & Record<string, unknown>> {
  const records: Array<{ type: string } & Record<string, unknown>> = [];
  for (const page of evidence.pages) {
    for (const navigation of page.navigations) records.push({ type: 'navigation', page: page.page, ...navigation });
    const { navigations, ...rest } = page;
    records.push({ type: 'failure-evidence', ...rest, navigations: navigations.length, time: evidence.time });
  }
  return records;
}
