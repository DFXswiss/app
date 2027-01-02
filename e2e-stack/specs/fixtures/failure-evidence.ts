/**
 * What a failed test of a run on a real environment (playwright.environments.config.ts) keeps about the page it ended
 * on, besides the request log and Playwright's own screenshot: where the main frame went and when, seen from outside
 * (Playwright's `framenavigated`, which also reports navigations inside one document) and from inside the page
 * (`history.pushState`, `history.replaceState` and `popstate`, each with the address the page had right after it), the
 * address the page itself reads at the end (`location.href`), the headings it shows, and a screenshot.
 *
 * A passing test pays only for the recording in memory: nothing is read from the page, no file of the repository is
 * read and nothing is written. Only fixtures/environment.ts uses this file; its rules are proven on their own by
 * failure-evidence.unit.spec.ts.
 *
 * What the evidence may hold: no text that can be data. The file and the log lines stay, and a page shows data in
 * every place a text can stand, so a text of the page is written only when it is a fixed text the repository knows,
 * and everything else leaves a fixed marker or a count:
 *
 * - An address (evidenceUrl): the origin only when it is the app's or the API's of the run, else OTHER_ORIGIN; of the
 *   path each segment that is a fixed segment of a route of src/App.tsx, every other segment (an id, a secret, a name)
 *   REMOVED; of the query the name of a parameter the app knows (APP_PARAMS) and the value only of `lang` (a language
 *   the app has) and of `route` (a path of fixed route segments), every other name and value REMOVED; never a user
 *   name, a password or a fragment. An address of another scheme keeps a known scheme only.
 * - A heading: only a text of the app's translation files without a placeholder (FixedTexts: the English texts, which
 *   are the keys, and their translations); every other visible heading is counted (`headings_unknown`), never written.
 * - A stack frame of a history call: the script's address only when the app's own origin of the run delivered exactly
 *   this address to the page in this run as a script file of the build (an ok answer with a script's content type,
 *   BUILD_SCRIPT, at most MAX_SCRIPTS per page), else OTHER_SCRIPT, with line and column as numbers; never the name of
 *   the function, which nothing here can compare with anything known.
 * - A stack frame of a page that no longer answers (PageProbe.stacks): the script's address by the same rule, line and
 *   column, and the name of the function only where the script is such a delivered file of the build, so the name is a
 *   text of that file; never a scope, a variable or a value.
 * - A request without an end, or one that failed (PageProbe): its method out of a fixed list, its address as every
 *   address, and of each event of the browser its name, the time, the status and the browser's own name of a network
 *   error; never a header, a body, a cookie or what started it.
 * - An answer of the guard the browser refused (RefusedFulfils): the time and one of FULFIL_REFUSALS.
 * - An error: one of the fixed reasons of this file, never the text of the error. The name of an error a history call
 *   threw: one of ERROR_NAMES, else OTHER_ERROR.
 * - The name of the test: the path of its spec file and each title that stands in that file as it is written, else
 *   UNKNOWN_TITLE (evidenceTest); its status: one of Playwright's (evidenceStatus).
 * - Never a document title, a request or response body, a header, a cookie or the page's storage.
 *
 * So every field is a number, a time, a value of a fixed list of this file, a text compared with what the repository
 * or the run knows, or a marker; no field is kept because of its form alone.
 *
 * The screenshot is a picture of the page and shows what the page shows, as Playwright's own does
 * (e2e-stack/README.md, "Screenshots"); it is a file of the run's output folder, never a line of the log.
 *
 * A listed module (ALLOWED_LOCAL_MODULES of test-environments.ts): it listens to a page it is given (its navigations,
 * and of its answers the address, the status and the content type, never a body or another header), reads its address
 * and headings and takes a picture of it, and reads the route list and the translation files of the repository. Through
 * a DevTools session the guard hands it, it listens to the browser's events about the page's requests and scripts, and
 * for a page that no longer answers it asks the page's main thread for the constant `1` (keeping only whether an answer
 * came) and stops the page's script to read its stack and lets it go on. It sends no
 * request, routes nothing and writes no file but that picture.
 *
 * A passing test pays for the DevTools session of each page (the debugger and the network events enabled, their
 * events kept in memory within fixed limits): a page whose script no longer returns can be stopped only when its
 * debugger was enabled before.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { Page } from '@playwright/test';
import { extractAppRoutes, resolveAppSourcePath } from './routes';

export const EVIDENCE_REMOVED = '[removed]';
export const UNREADABLE_ADDRESS = '[no address]';
/** Stands for the origin of an address that is neither the app's nor the API's of the run. */
export const OTHER_ORIGIN = '[other origin]';
/** Stands for the name of an error that is none of ERROR_NAMES. */
export const OTHER_ERROR = 'other error';

/**
 * The query parameters the app knows by name (urlParamsToRemove of src/contexts/app-handling.context.tsx, and
 * `feature`, `route` and `personal-iban`). Only such a name stays in an address; a name the app does not know can be
 * anything, also a value someone sent without a name of its own.
 */
export const APP_PARAMS: readonly string[] = [
  'account-type',
  'address',
  'amount-in',
  'amount-out',
  'asset-in',
  'asset-out',
  'assets',
  'auto-start',
  'balances',
  'bank-account',
  'blockchain',
  'blockchains',
  'borderless',
  'city',
  'country',
  'external-transaction-id',
  'feature',
  'first-name',
  'flags',
  'headless',
  'hide-target-selection',
  'house-number',
  'invite',
  'lang',
  'last-name',
  'mail',
  'mode',
  'organization-city',
  'organization-country',
  'organization-house-number',
  'organization-name',
  'organization-street',
  'organization-zip',
  'payment-method',
  'personal-iban',
  'phone',
  'pubkey',
  'recommendation-code',
  'redirect',
  'redirect-uri',
  'refcode',
  'route',
  'session',
  'signature',
  'special-code',
  'street',
  'trezor-connect-src',
  'type',
  'wallet',
  'wallets',
  'zip',
];
/** The schemes an address of another kind keeps; any other scheme is REMOVED too. */
const KNOWN_SCHEMES: readonly string[] = [
  'about:',
  'blob:',
  'chrome-error:',
  'chrome:',
  'data:',
  'file:',
  'javascript:',
];
/** The names of the errors a history call throws; the name comes from the page, so only these are written. */
export const ERROR_NAMES: readonly string[] = [
  'DataCloneError',
  'Error',
  'InvalidStateError',
  'RangeError',
  'SecurityError',
  'TypeError',
];
/** Stands for the address of a script that is no script file of the app's build on the app's origin of the run. */
export const OTHER_SCRIPT = '[other script]';
/**
 * The script files of the app's build (react-scripts: `static/js/[name].[contenthash:8].js` for an entry and
 * `static/js/[name].[contenthash:8].chunk.js` for a chunk; scripts/build.sh makes the runtime a file of its own): the
 * entry `main`, the runtime `runtime-main` and a chunk by its number, each with the eight hex digits of its content
 * (specs/fixtures/pages-host.ts and specs/pwa-main-app.spec.ts name the same files). A chunk with a name of its own and
 * a file of another build (the widget's `v<version>-chunks`) are OTHER_SCRIPT.
 */
export const BUILD_SCRIPT = /^\/static\/js\/(?:main|runtime-main|\d{1,6})\.[0-9a-f]{8}(?:\.chunk)?\.js$/;
/**
 * At most this many delivered script addresses are kept per page (NavigationRecorder.delivered). Beyond it a further
 * address is not taken, so a frame of such a script is OTHER_SCRIPT.
 */
export const MAX_SCRIPTS = 300;
/** The content types of an answer that is a script; an answer of another type (a page in place of a file) is none. */
const SCRIPT_TYPES: readonly string[] = [
  'application/ecmascript',
  'application/javascript',
  'application/x-javascript',
  'text/ecmascript',
  'text/javascript',
];
/** Stands for a title of a test that does not stand in its spec file as it is written (a title made at run time). */
export const UNKNOWN_TITLE = '[title]';
/** The states Playwright gives a test. */
export const TEST_STATUSES: readonly string[] = ['passed', 'failed', 'timedOut', 'skipped', 'interrupted'];
/** The codes of a file system error the note on stderr names; any other error is `an error`. */
export const ERROR_CODES: readonly string[] = [
  'EACCES',
  'EDQUOT',
  'EIO',
  'EMFILE',
  'ENOENT',
  'ENOSPC',
  'EPERM',
  'EROFS',
];
const SEGMENTS_LIMIT = 12;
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
const STACK_FRAMES = 6;
/** How long reading the page's state, and taking its picture, may take: a page that no longer answers holds no end. */
export const STATE_LIMIT_MS = 3_000;
export const SCREENSHOT_LIMIT_MS = 5_000;

// ---------------------------------------------------------------------------------------------------------------------
// What the repository knows: the fixed texts and the fixed route segments of the app
// ---------------------------------------------------------------------------------------------------------------------

function sameText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * The fixed texts of the app: every text of its translation files that has no placeholder. The app translates by the
 * English text (src/translations/index.ts: English shows the keys), so a key with a text as its value is a fixed text
 * and so is that value; a key with an object as its value is a group of texts and no text. A text with a placeholder
 * (`{{name}}`) is shown with data in it and is not fixed. A heading is compared without regard to case and spacing (a
 * style may show it in capitals), and what is written is the text of the file, never the text of the page.
 */
export class FixedTexts {
  private readonly texts = new Map<string, string>();

  constructor(catalogs: readonly unknown[] = []) {
    for (const catalog of catalogs) this.take(catalog, 0);
  }

  private add(text: string): void {
    if (text.includes('{{') || text.includes('}}')) return;
    const same = sameText(text);
    if (same !== '' && !this.texts.has(same)) this.texts.set(same, text.replace(/\s+/g, ' ').trim());
  }

  private take(node: unknown, depth: number): void {
    if (node === null || typeof node !== 'object' || Array.isArray(node) || depth > 6) return;
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string') {
        this.add(key);
        this.add(value);
      } else this.take(value, depth + 1);
    }
  }

  get size(): number {
    return this.texts.size;
  }

  /** The fixed text `raw` is, as the translation files write it; null for every other text. */
  match(raw: unknown): string | null {
    return typeof raw === 'string' ? (this.texts.get(sameText(raw)) ?? null) : null;
  }
}

/** The fixed segments of the routes of an App.tsx (`wallet`, `tx`, `assign`), without the segments that take a value. */
export function routeWords(routes: Iterable<string>): Set<string> {
  const words = new Set<string>();
  for (const route of routes) {
    for (const segment of route.split('/')) {
      if (segment !== '' && !segment.startsWith(':') && !segment.includes('*')) words.add(segment);
    }
  }
  return words;
}

/** What an address and a heading are compared with. */
export interface Known {
  /** The fixed segments of the app's routes. */
  words: ReadonlySet<string>;
  /** The origins of the run: the app's and the API's. */
  origins: ReadonlySet<string>;
  /** The origin of the app of the run, whose build files a stack frame may name; null when the run names none. */
  app: string | null;
  /** The languages the app has: English, whose texts are the keys, and each language with a translation file. */
  languages: ReadonlySet<string>;
  texts: FixedTexts;
}

/** Knows nothing: every origin, path segment, language, script and heading is unknown. */
export const NOTHING_KNOWN: Known = {
  words: new Set(),
  origins: new Set(),
  app: null,
  languages: new Set(),
  texts: new FixedTexts(),
};

/** The folder of the app's translation files: the copy of the tests image, or this checkout. */
function translationsDir(): string | undefined {
  const candidates = [
    '/work/app-source/languages',
    path.join(__dirname, '../../../src/translations/languages'),
    path.join(process.cwd(), 'src/translations/languages'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

let knownOfTheRepository: Pick<Known, 'words' | 'texts' | 'languages'> | undefined;

function originOfAddress(address: string | undefined): string | null {
  try {
    return address === undefined ? null : new URL(address).origin;
  } catch {
    return null;
  }
}

/**
 * What the repository knows, read once and only when a test failed: the fixed route segments of src/App.tsx, and the
 * fixed texts and the languages of src/translations/languages (a language is a file `<two letters>.json` there, and
 * English, whose texts are the keys). A part that cannot be read knows nothing, so nothing of the page is written for
 * it; it never fails the test. `runAddresses` are the addresses of the run, the app's first and then the API's.
 */
export function known(runAddresses: readonly string[]): Known {
  if (!knownOfTheRepository) {
    let words = new Set<string>();
    let texts = new FixedTexts();
    const languages = new Set<string>();
    try {
      words = routeWords(extractAppRoutes(resolveAppSourcePath()));
    } catch {
      // No route list: every path segment is unknown.
    }
    try {
      const dir = translationsDir();
      const files = dir ? fs.readdirSync(dir).filter((file) => /^[a-z]{2}\.json$/.test(file)) : [];
      texts = new FixedTexts(files.map((file) => JSON.parse(fs.readFileSync(path.join(dir as string, file), 'utf8'))));
      if (files.length > 0) languages.add('en');
      for (const file of files) languages.add(file.slice(0, 2));
    } catch {
      // No translation files: every heading and every language is unknown.
    }
    knownOfTheRepository = { words, texts, languages };
  }
  const origins = new Set<string>();
  for (const address of runAddresses) {
    const origin = originOfAddress(address);
    if (origin !== null) origins.add(origin);
  }
  return { ...knownOfTheRepository, origins, app: originOfAddress(runAddresses[0]) };
}

// ---------------------------------------------------------------------------------------------------------------------
// An address
// ---------------------------------------------------------------------------------------------------------------------

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return '';
  }
}

function originOf(url: URL, origins: ReadonlySet<string>): string {
  return origins.has(url.origin) ? url.origin : OTHER_ORIGIN;
}

/** A path of fixed route segments (`/wallet/tx`), as the value of `route`; null for every other text. */
function fixedPath(value: string, words: ReadonlySet<string>): string | null {
  if (!value.startsWith('/')) return null;
  const segments = value.split('/').slice(1);
  if (segments.length > SEGMENTS_LIMIT) return null;
  if (value === '/') return value;
  return segments.every((segment) => words.has(segment)) ? value : null;
}

/**
 * An address as the evidence may hold it (the head of this file): the origin of the run or OTHER_ORIGIN, the fixed
 * route segments of its path, the parameter names the app knows, the value of `lang` and `route` only when it is a
 * language the app has or a path of fixed route segments, and REMOVED for everything else; no user name, password or
 * fragment.
 */
export function evidenceUrl(raw: unknown, knows: Known = NOTHING_KNOWN): string {
  if (typeof raw !== 'string' || raw === '') return UNREADABLE_ADDRESS;
  if (raw === 'about:blank') return raw;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return UNREADABLE_ADDRESS;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return `${KNOWN_SCHEMES.includes(url.protocol) ? url.protocol : `${EVIDENCE_REMOVED}:`}${EVIDENCE_REMOVED}`;
  }
  const segments = url.pathname.split('/').filter((segment) => segment !== '');
  const shown = segments.slice(0, SEGMENTS_LIMIT).map((segment) => {
    const decoded = safeDecode(segment);
    return knows.words.has(decoded) ? decoded : EVIDENCE_REMOVED;
  });
  if (segments.length > SEGMENTS_LIMIT) shown.push(`(${segments.length - SEGMENTS_LIMIT} more)`);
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
    if (!APP_PARAMS.includes(name)) return `${EVIDENCE_REMOVED}=${EVIDENCE_REMOVED}`;
    let kept: string | null = null;
    if (name === 'lang') kept = knows.languages.has(value.toLowerCase()) ? value.toLowerCase() : null;
    if (name === 'route') kept = fixedPath(value, knows.words);
    return `${name}=${kept ?? EVIDENCE_REMOVED}`;
  });
  if (parts.length > PARAMS_LIMIT) params.push(`(${parts.length - PARAMS_LIMIT} more)`);
  return `${originOf(url, knows.origins)}/${shown.join('/')}${params.length > 0 ? `?${params.join('&')}` : ''}`;
}

const NO_SCRIPTS: ReadonlySet<string> = new Set();

/**
 * The address of a script file of a build as the run can know it: origin and path of an address that has the form of
 * such a file (BUILD_SCRIPT) and neither a query nor a fragment nor a user name; null for every other address.
 */
function buildScript(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.search !== '' || url.hash !== '' || url.username !== '' || url.password !== '') return null;
  if (raw.includes('?') || raw.includes('#')) return null;
  return BUILD_SCRIPT.test(url.pathname) ? `${url.origin}${url.pathname}` : null;
}

/**
 * The address of a script in a stack frame: written only when the app's own origin of the run delivered exactly this
 * address to the page in this run as a script (`delivered`, NavigationRecorder.delivered). Every other address
 * (another origin, a file nobody delivered, a file answered with a page, an address with a query) is OTHER_SCRIPT:
 * nothing of it is written. So what is written is an address the run itself saw, never one kept for its form.
 */
export function scriptAddress(
  raw: string,
  app: string | null = null,
  delivered: ReadonlySet<string> = NO_SCRIPTS,
): string {
  const script = buildScript(raw);
  if (script === null || app === null || !script.startsWith(`${app}/`)) return OTHER_SCRIPT;
  return delivered.has(script) ? script : OTHER_SCRIPT;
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

/** What readPageState hands back from the page, unchecked; it stays in memory and is never written as it is. */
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
  for (let index = 0; index < nodes.length && headings.length < 50; index += 1) {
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

/** A navigation as the recorder holds it while the test runs: in memory only, with the address as it was. */
export interface RecordedNavigation {
  source: NavigationSource;
  at: number;
  href: unknown;
  idx: number | null;
  history_length: number | null;
  threw: string | null;
  stack: string | null;
}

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
  /** The name of the error a history call threw (ERROR_NAMES or OTHER_ERROR); null for a call that went through. */
  threw: string | null;
  /** The frames that made a history call, nearest first: script address (scriptAddress) with line and column. */
  stack: string[] | null;
}

function wholeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * The frames of a stack text as the evidence may hold them: without the recorder's own frame, each as
 * `<script address>:<line>:<column>`, the address a script file of the app's build that was delivered to the page in
 * this run or OTHER_SCRIPT (scriptAddress), line and column digits only, at most STACK_FRAMES. The name of the function
 * is never written: a script names its functions as it likes, and nothing here can compare such a name with anything
 * known; file, line and column find the code. A line that names no script address is left out.
 */
export function stackFrames(
  raw: unknown,
  app: string | null = null,
  delivered: ReadonlySet<string> = NO_SCRIPTS,
): string[] | null {
  if (typeof raw !== 'string' || raw === '') return null;
  const frames: string[] = [];
  // The first line is the error's own, the second the recorder's wrapper around the history call, whatever the page
  // calls the script it came with: both go by position, so the caller of the history call is never taken for it.
  for (const line of raw.split('\n').slice(2)) {
    const found = /^\s*at (?:(.*?) \(?)?((?:https?|file|blob|data):[^\s()]*?):(\d{1,9}):(\d{1,9})\)?\s*$/.exec(line);
    if (!found) continue;
    frames.push(`${scriptAddress(found[2], app, delivered)}:${found[3]}:${found[4]}`);
  }
  return frames.slice(0, STACK_FRAMES);
}

/**
 * The navigations of one page's main frame, kept in memory while its test runs: at most MAX_NAVIGATIONS, the first
 * FIRST_NAVIGATIONS and the newest of the rest, with the number it had to drop. It holds each address as it was and
 * writes nothing; only `reduced` gives what the evidence may hold.
 */
export class NavigationRecorder {
  readonly recorded: RecordedNavigation[] = [];
  dropped = 0;
  /** The script files of a build the page was delivered in this run, each as origin and path; at most MAX_SCRIPTS. */
  readonly scripts = new Set<string>();

  /**
   * An answer the page got. Its address is taken as a delivered script when the answer is ok (2xx), its content type is
   * a script's (a page answered in place of a missing file is HTML and is none) and the address has the form of a
   * script file of a build, without a query. Beyond MAX_SCRIPTS no further address is taken. True when it was taken.
   */
  delivered(url: unknown, status: unknown, contentType: unknown): boolean {
    if (typeof status !== 'number' || status < 200 || status > 299 || typeof contentType !== 'string') return false;
    if (!SCRIPT_TYPES.includes(contentType.split(';')[0].trim().toLowerCase())) return false;
    const script = buildScript(url);
    if (script === null) return false;
    if (this.scripts.has(script)) return true;
    if (this.scripts.size >= MAX_SCRIPTS) return false;
    this.scripts.add(script);
    return true;
  }

  private add(entry: RecordedNavigation): void {
    this.recorded.push(entry);
    if (this.recorded.length > MAX_NAVIGATIONS) {
      this.recorded.splice(FIRST_NAVIGATIONS, 1);
      this.dropped += 1;
    }
  }

  /** A navigation of the main frame as Playwright reports it, also one inside the document. */
  navigated(url: string, now = Date.now()): void {
    this.add({
      source: 'framenavigated',
      at: now,
      href: url,
      idx: null,
      history_length: null,
      threw: null,
      stack: null,
    });
  }

  /**
   * What the page reported through the binding. The page is not trusted: only a known kind is taken, its time is the
   * page's own only when it is a time near this process's clock, and every other field is checked here or when it is
   * reduced. False for a report that is none.
   */
  fromPage(payload: unknown, now = Date.now()): boolean {
    if (payload === null || typeof payload !== 'object') return false;
    const report = payload as Record<string, unknown>;
    if (typeof report.kind !== 'string' || !PAGE_SOURCES.includes(report.kind)) return false;
    const at = typeof report.at === 'number' && Math.abs(report.at - now) < 24 * 60 * 60 * 1000 ? report.at : now;
    this.add({
      source: report.kind as NavigationSource,
      at,
      href: typeof report.href === 'string' ? report.href.slice(0, 4096) : null,
      idx: wholeNumber(report.idx),
      history_length: wholeNumber(report.length),
      threw: typeof report.threw === 'string' ? report.threw.slice(0, 64) : null,
      stack: typeof report.stack === 'string' ? report.stack.slice(0, 4096) : null,
    });
    return true;
  }

  /** The navigations as the evidence may hold them (the head of this file). */
  reduced(knows: Known = NOTHING_KNOWN): NavigationEntry[] {
    return this.recorded.map((entry) => ({
      source: entry.source,
      time: new Date(entry.at).toISOString(),
      url: evidenceUrl(entry.href, knows),
      idx: entry.idx,
      history_length: entry.history_length,
      threw: entry.threw === null ? null : ERROR_NAMES.includes(entry.threw) ? entry.threw : OTHER_ERROR,
      stack: stackFrames(entry.stack, knows.app, this.scripts),
    }));
  }
}

/** The parts of a page the recording listens to (a Playwright page; a stand-in in the unit test). */
export type WatchedPage = Pick<Page, 'on' | 'mainFrame'>;

/**
 * Starts recording the navigations of the page's main frame as Playwright reports them, and the script files the page
 * is delivered (address, status and content type of each answer; nothing else of an answer is read). Returns the
 * recorder.
 */
export function watchNavigations(page: WatchedPage, recorder = new NavigationRecorder()): NavigationRecorder {
  page.on('framenavigated', (frame) => {
    if (frame !== page.mainFrame()) return;
    recorder.navigated(frame.url());
  });
  page.on('response', (response) => {
    try {
      recorder.delivered(response.url(), response.status(), response.headers()['content-type']);
    } catch {
      // An answer that cannot be read is no delivered script; the recording never disturbs the page.
    }
  });
  return recorder;
}

// ---------------------------------------------------------------------------------------------------------------------
// A page that no longer answers, a request without an end, and an answer the browser refused
// ---------------------------------------------------------------------------------------------------------------------

/** The parts of a DevTools session the probe uses (a Playwright CDPSession; a stand-in in the unit test). */
export interface ProbeSession {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: string, listener: (payload: unknown) => void): unknown;
}

/** How many times the script of a silent page is stopped and its stack read, and how long each stop may take. */
export const STACK_SAMPLES = 3;
export const PAUSE_LIMIT_MS = 1_000;
const STACK_GAP_MS = 150;
/** At most this many frames of a stack are written, nearest first. */
export const SILENT_STACK_FRAMES = 30;
/** Over how long the processor time of the renderer processes is measured, and how long each reading may take. */
export const CPU_SAMPLE_MS = 1_000;
const CPU_CALL_LIMIT_MS = 2_000;
const CPU_PROCESSES = 8;
/** At most this many requests without an end are followed per page, and this many written. */
export const MAX_OPEN_REQUESTS = 500;
export const REQUESTS_WRITTEN = 20;
const REQUEST_EVENTS = 12;
/** The last requests of a page that failed, with the browser's reason: at most this many are kept. */
export const FAILED_REQUESTS = 20;
/** The methods of a request the evidence names; any other is OTHER_METHOD. */
const METHODS: readonly string[] = ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT'];
export const OTHER_METHOD = 'OTHER';
/** The browser's own name of a network error (`net::ERR_ABORTED`): a name of its fixed list, never a text of a page. */
const NET_ERROR = /^net::ERR_[A-Z0-9_]{1,60}$/;
/** A function's name as a script file of the build writes it (an identifier, also `a.b`). */
const FUNCTION_NAME = /^[A-Za-z_$][\w$.]{0,63}$/;

/** One event of the browser about a request, as the evidence may hold it. */
export interface RequestEvent {
  /** The name of the event of the DevTools protocol, without its domain (`requestWillBeSent`, `responseReceived`). */
  event: string;
  /** When the test process got it. */
  time: string;
  /** The status the event names; null where it names none. */
  status: number | null;
  /** The browser's name of the error of a failed request (NET_ERROR), else OTHER_ERROR; null for every other event. */
  error: string | null;
}

/** A request of a page with the events the browser reported about it. */
export interface RequestEvents {
  method: string;
  /** The address of the request (evidenceUrl). */
  url: string;
  events: RequestEvent[];
}

interface FollowedRequest {
  method: unknown;
  url: unknown;
  events: RequestEvent[];
  /** The request of a navigation: it loads a document of the page or of a frame in it. */
  document: boolean;
  started: number;
}

/**
 * A navigation whose document has not come: its address (evidenceUrl) and for how long it has been waited for. It can be
 * the document of a frame inside the page, which does not keep the page from answering; the address tells.
 */
export interface DocumentWaiting {
  url: string;
  waiting_ms: number;
}

/** How long the main thread of a silent page may take for the direct question (PageProbe.mainThread). */
export const THREAD_LIMIT_MS = 2_000;

/**
 * The answer of a page's main thread to the direct question: `answered` (the thread runs scripts), `no answer` (within
 * THREAD_LIMIT_MS: the thread does not return, or the page waits for a document and the browser holds the question
 * back), `failed` (the browser refused the question) or `not asked` (no DevTools session of the page).
 */
export type MainThread = 'answered' | 'no answer' | 'failed' | 'not asked';

/**
 * What a page that no longer answers is doing. How to read it: a `document_waiting` with next to no processor time and
 * no stack is a page that waits for its next document (its script runs on, only the questions do not reach it); stacks
 * with processor time near `cpu_sample_ms` are a script that does not return, and name where.
 */
export interface SilentPage {
  /** Asked first, before anything stops the script (MainThread). */
  main_thread: MainThread;
  thread_limit_ms: number;
  /** The navigation whose document has not come (PageProbe.documentWaiting); null when there is none. */
  document_waiting: DocumentWaiting | null;
  /**
   * The stack of the page's script, read STACK_SAMPLES times by stopping it (nearest frame first, each
   * `<script address>:<line>:<column>` with the function's name behind it where the script is a file of the build); null
   * for a stop that got no answer: then no script was running. A stack means the page's script runs, and names where.
   */
  stacks: Array<string[] | null>;
  /**
   * The processor time of each renderer process of the browser over `cpu_sample_ms`, in ms, the busiest first; null
   * when the browser gave none. About `cpu_sample_ms` means a process that computes without a pause, about 0 one that
   * waits.
   */
  renderer_cpu_ms: number[] | null;
  cpu_sample_ms: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/**
 * Follows one page through a DevTools session of its own, in memory, for the evidence of a failed test:
 *
 * - the requests that have no end yet, each with the events the browser reported about it (name, time, status), and the
 *   last requests that failed, with the browser's name of the error. Of an event nothing else is kept: no header, no
 *   body, no cookie, no initiator; the address stays in memory as it was and is written only reduced (evidenceUrl);
 * - the page's script, which it can stop to read its stack (`stacks`). The debugger is enabled with the page, because a
 *   page whose script no longer returns answers a stop only when the debugger was enabled before: enabled while the
 *   script loops, neither the enabling nor the stop gets an answer. Of a frame the script's address, line and column
 *   are read and the function's name; never a scope, a variable or a value (the frames are not asked for them).
 *
 * A stop nobody asked for here (a `debugger` statement of a page) is resumed at once, so the probe never holds a page,
 * unless the guard itself stops the page (keepPauses). It never throws.
 */
export class PageProbe {
  private session: ProbeSession | undefined;
  private readonly scriptsById = new Map<string, string>();
  private readonly open = new Map<string, FollowedRequest>();
  private readonly failed: FollowedRequest[] = [];
  private waiting: ((frames: unknown) => void) | undefined;
  private keeps = false;
  /** Requests that were not followed because MAX_OPEN_REQUESTS were open. */
  notFollowed = 0;

  /** Listens to `session` and enables its debugger and its network events. True when both were enabled. */
  async start(session: ProbeSession): Promise<boolean> {
    try {
      session.on('Debugger.scriptParsed', (payload) => this.scriptParsed(record(payload)));
      session.on('Debugger.paused', (payload) => this.paused(session, record(payload)));
      session.on('Network.requestWillBeSent', (payload) => this.sent(record(payload)));
      session.on('Network.requestServedFromCache', (payload) => this.event('requestServedFromCache', record(payload)));
      session.on('Network.responseReceived', (payload) => this.event('responseReceived', record(payload)));
      session.on('Network.responseReceivedExtraInfo', (payload) =>
        this.event('responseReceivedExtraInfo', record(payload)),
      );
      session.on('Network.loadingFinished', (payload) => this.ended(record(payload), null));
      session.on('Network.loadingFailed', (payload) => this.ended(record(payload), record(payload).errorText ?? ''));
      await session.send('Debugger.enable');
      await session.send('Network.enable');
      this.session = session;
      return true;
    } catch {
      return false;
    }
  }

  /** From now on a stop of the page stays: the guard stops the page itself (the run's wallet before it closes). */
  keepPauses(): void {
    this.keeps = true;
  }

  private scriptParsed(payload: Record<string, unknown>): void {
    const { scriptId, url } = payload;
    if (typeof scriptId !== 'string' || this.scriptsById.size >= MAX_SCRIPTS) return;
    const script = buildScript(url);
    if (script !== null) this.scriptsById.set(scriptId, script);
  }

  private paused(session: ProbeSession, payload: Record<string, unknown>): void {
    const waiting = this.waiting;
    this.waiting = undefined;
    if (waiting) waiting(payload.callFrames);
    else if (!this.keeps) void session.send('Debugger.resume').catch(() => undefined);
  }

  private at(name: string, status: unknown, error: string | null = null): RequestEvent {
    return { event: name, time: new Date().toISOString(), status: wholeNumber(status), error };
  }

  private sent(payload: Record<string, unknown>): void {
    const id = payload.requestId;
    if (typeof id !== 'string') return;
    const request = record(payload.request);
    let followed = this.open.get(id);
    if (!followed) {
      if (this.open.size >= MAX_OPEN_REQUESTS) {
        this.notFollowed += 1;
        return;
      }
      // The request of a navigation carries the identifier of the document it loads.
      const document = payload.type === 'Document' && payload.loaderId === id;
      followed = { method: request.method, url: request.url, events: [], document, started: Date.now() };
      this.open.set(id, followed);
    } else if (followed.events.length < REQUEST_EVENTS) {
      // The same request again is its redirect: the answer that sent it on, then the new address.
      followed.events.push(this.at('redirect', record(payload.redirectResponse).status));
      followed.method = request.method;
      followed.url = request.url;
    }
    if (followed.events.length < REQUEST_EVENTS) followed.events.push(this.at('requestWillBeSent', null));
  }

  private event(name: string, payload: Record<string, unknown>): void {
    const followed = typeof payload.requestId === 'string' ? this.open.get(payload.requestId) : undefined;
    if (!followed || followed.events.length >= REQUEST_EVENTS) return;
    followed.events.push(this.at(name, payload.statusCode ?? record(payload.response).status));
  }

  private ended(payload: Record<string, unknown>, errorText: unknown): void {
    const id = payload.requestId;
    const followed = typeof id === 'string' ? this.open.get(id) : undefined;
    if (!followed || typeof id !== 'string') return;
    this.open.delete(id);
    if (errorText === null) return;
    const error = typeof errorText === 'string' && NET_ERROR.test(errorText) ? errorText : OTHER_ERROR;
    followed.events.push(this.at('loadingFailed', null, error));
    this.failed.push(followed);
    if (this.failed.length > FAILED_REQUESTS) this.failed.shift();
  }

  private reduced(requests: readonly FollowedRequest[], knows: Known): RequestEvents[] {
    return requests.map((request) => ({
      method: typeof request.method === 'string' && METHODS.includes(request.method) ? request.method : OTHER_METHOD,
      url: evidenceUrl(request.url, knows),
      events: request.events,
    }));
  }

  /** The requests without an end, the oldest first, at most REQUESTS_WRITTEN, and how many there are. */
  withoutEnd(knows: Known = NOTHING_KNOWN): { requests: RequestEvents[]; count: number } {
    const open = [...this.open.values()];
    return { requests: this.reduced(open.slice(0, REQUESTS_WRITTEN), knows), count: open.length + this.notFollowed };
  }

  /**
   * The newest navigation whose document has not come, or null. While a page waits for its next document the browser
   * passes no DevTools command on to it, although the page's script runs on (tools/page-freeze/pending-navigation.mjs:
   * the page keeps its pace, and neither Playwright's evaluate nor `Runtime.evaluate` gets an answer). So this, not a
   * question to the page, tells a page that waits for a document from one whose script does not return.
   */
  documentWaiting(knows: Known = NOTHING_KNOWN): DocumentWaiting | null {
    const waiting = [...this.open.values()].filter((request) => request.document).pop();
    return waiting ? { url: evidenceUrl(waiting.url, knows), waiting_ms: Date.now() - waiting.started } : null;
  }

  /** The last requests that failed, the oldest first. */
  failedRequests(knows: Known = NOTHING_KNOWN): RequestEvents[] {
    return this.reduced(this.failed, knows);
  }

  private frames(raw: unknown, app: string | null, delivered: ReadonlySet<string>): string[] {
    const frames: string[] = [];
    for (const entry of Array.isArray(raw) ? raw.slice(0, SILENT_STACK_FRAMES) : []) {
      const frame = record(entry);
      const location = record(frame.location);
      const script = typeof location.scriptId === 'string' ? this.scriptsById.get(location.scriptId) : undefined;
      const address = script === undefined ? OTHER_SCRIPT : scriptAddress(script, app, delivered);
      const line = (wholeNumber(location.lineNumber) ?? 0) + 1;
      const column = (wholeNumber(location.columnNumber) ?? 0) + 1;
      // The name of a function is written only for a script file of the build the run delivered: there it is a text
      // of that file. A script of another origin, or one made at run time, can name a function after anything.
      const name = frame.functionName;
      const named = address !== OTHER_SCRIPT && typeof name === 'string' && FUNCTION_NAME.test(name) ? ` ${name}` : '';
      frames.push(`${address}:${line}:${column}${named}`);
    }
    return frames;
  }

  /**
   * Whether the page's main thread runs a script when asked directly: the value `1`, evaluated through the DevTools
   * session itself within `limitMs`, so nothing of Playwright stands between the question and the page. An answer
   * means the thread returns and only Playwright's read did not get through. No answer has two causes, which
   * documentWaiting and the processor time tell apart: the thread does not return, or the page waits for a document.
   * Nothing of the answer is kept but that it came.
   */
  async mainThread(limitMs = THREAD_LIMIT_MS): Promise<MainThread> {
    const session = this.session;
    if (!session) return 'not asked';
    try {
      await within(session.send('Runtime.evaluate', { expression: '1', returnByValue: true }), limitMs);
      return 'answered';
    } catch (error) {
      return error instanceof OverLimit ? 'no answer' : 'failed';
    }
  }

  /**
   * Stops the page's script `samples` times, each within `limitMs`, and reads its stack; the script goes on after each
   * stop. Null for a stop that got no answer (no script was running), and for every one when the probe has no session.
   */
  async stacks(
    app: string | null = null,
    delivered: ReadonlySet<string> = NO_SCRIPTS,
    samples = STACK_SAMPLES,
    limitMs = PAUSE_LIMIT_MS,
  ): Promise<Array<string[] | null>> {
    const stacks: Array<string[] | null> = [];
    for (let sample = 0; sample < samples; sample += 1) {
      const session = this.session;
      if (!session) {
        stacks.push(null);
        continue;
      }
      if (sample > 0) await sleep(STACK_GAP_MS);
      try {
        const stopped = new Promise<unknown>((resolve) => (this.waiting = resolve));
        void session.send('Debugger.pause').catch(() => undefined);
        const frames = await within(stopped, limitMs);
        stacks.push(this.frames(frames, app, delivered));
        void session.send('Debugger.resume').catch(() => undefined);
      } catch {
        // No stop within the limit. One that comes later finds nobody waiting and is resumed at once (paused).
        this.waiting = undefined;
        stacks.push(null);
      }
    }
    return stacks;
  }
}

/**
 * The processor time of each renderer process of a browser over `sampleMs`, in ms, the busiest first (at most
 * CPU_PROCESSES): two readings of the browser's own list of its processes (SystemInfo.getProcessInfo, a DevTools
 * session of the browser, which answers also while a page does not). Null when a reading failed or got no answer.
 */
export async function rendererCpu(
  browser: ProbeSession | undefined,
  sampleMs = CPU_SAMPLE_MS,
): Promise<number[] | null> {
  if (!browser) return null;
  const read = async (): Promise<Map<number, number>> => {
    const answer = record(await within(browser.send('SystemInfo.getProcessInfo'), CPU_CALL_LIMIT_MS));
    const seconds = new Map<number, number>();
    for (const entry of Array.isArray(answer.processInfo) ? answer.processInfo : []) {
      const { type, id, cpuTime } = record(entry);
      if (type === 'renderer' && typeof id === 'number' && typeof cpuTime === 'number') seconds.set(id, cpuTime);
    }
    return seconds;
  };
  try {
    const before = await read();
    await sleep(sampleMs);
    const after = await read();
    const used: number[] = [];
    for (const [id, seconds] of after) {
      const was = before.get(id);
      if (was !== undefined) used.push(Math.max(0, Math.round((seconds - was) * 1000)));
    }
    return used.sort((a, b) => b - a).slice(0, CPU_PROCESSES);
  } catch {
    return null;
  }
}

/** The reasons of a refused answer the evidence names. */
export const FULFIL_REFUSALS: readonly string[] = ['invalid header', 'unknown request', 'other'];
/** At most this many refused answers are kept per process, the newest. */
export const MAX_REFUSALS = 50;

/**
 * Why the browser refused an answer of the guard (Fetch.fulfillRequest), as one of FULFIL_REFUSALS; null for an error
 * that is no refusal (the page, the context or the browser went away while the answer was on its way). The text of the
 * error is never written.
 */
export function fulfilRefusal(message: unknown): string | null {
  const text = String(message);
  if (/closed|crashed|detached|destroyed/i.test(text)) return null;
  if (/invalid header/i.test(text)) return FULFIL_REFUSALS[0];
  if (/invalid interceptionid/i.test(text)) return FULFIL_REFUSALS[1];
  return FULFIL_REFUSALS[2];
}

/** A refused answer: when, and why (FULFIL_REFUSALS). */
export interface RefusedFulfil {
  time: string;
  reason: string;
}

/** The answers of the guard the browser refused, kept in memory: the newest MAX_REFUSALS of the process. */
export class RefusedFulfils {
  private readonly kept: Array<{ at: number; reason: string }> = [];
  /** False until watchFulfils could wrap the sending of a session: then nothing is known about refusals. */
  watched = false;

  add(message: unknown, now = Date.now()): void {
    const reason = fulfilRefusal(message);
    if (reason === null) return;
    this.kept.push({ at: now, reason });
    if (this.kept.length > MAX_REFUSALS) this.kept.shift();
  }

  /** The refusals from `from` (ms) on, the oldest first. */
  since(from: number): RefusedFulfil[] {
    return this.kept
      .filter((entry) => entry.at >= from)
      .map((entry) => ({ time: new Date(entry.at).toISOString(), reason: entry.reason }));
  }
}

/**
 * Makes a refused answer visible: Playwright sends the guard's answer to the browser (Fetch.fulfillRequest) and drops
 * the browser's refusal, so `route.fulfill` resolves although the page never gets the answer and the request never
 * ends. `sessions` is the prototype of the class that sends Playwright's DevTools commands; its `send` is wrapped once,
 * passes every command, result and error on unchanged, and hands the error of a refused answer to `refused`. True when
 * it is wrapped.
 */
export function watchFulfils(sessions: unknown, refused: RefusedFulfils): boolean {
  const owner = sessions as { send?: unknown; __fulfilsWatched?: boolean } | null;
  if (owner === null || typeof owner !== 'object' || typeof owner.send !== 'function') return false;
  if (!owner.__fulfilsWatched) {
    const send = owner.send as (this: unknown, ...args: unknown[]) => unknown;
    owner.send = function (this: unknown, ...args: unknown[]): unknown {
      const result = send.apply(this, args);
      if (args[0] === 'Fetch.fulfillRequest' && result instanceof Promise) {
        result.catch((error: unknown) => refused.add(error instanceof Error ? error.message : error));
      }
      return result;
    };
    owner.__fulfilsWatched = true;
  }
  refused.watched = true;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------
// At the end of a failed test
// ---------------------------------------------------------------------------------------------------------------------

/** What the guard follows of a page and of its browser for the evidence; each part may be missing. */
export interface Probes {
  page?: PageProbe;
  /** Opens a DevTools session of the page's browser (for rendererCpu). */
  browser?: () => Promise<ProbeSession>;
}

export interface PageEvidence {
  /** The number of the page among the pages of the test, from 1. */
  page: number;
  /** The address Playwright holds for the main frame (`page.url()`), or why there is none. */
  frame_url: string;
  /** The address the page itself read at the end (`location.href`); null when the page did not answer. */
  in_page_url: string | null;
  /** The visible headings that are fixed texts of the app, in the page's order; null when the page did not answer. */
  headings: string[] | null;
  /** How many visible headings were no fixed text (a name, an amount, a file name): counted, never written. */
  headings_unknown: number | null;
  /** The router's position and the length of the history, read in the page at the end. */
  idx: number | null;
  history_length: number | null;
  /** Why the page's state could not be read, one of the fixed reasons of this file; null when it was. */
  state_error: string | null;
  /** The file name of the picture, in the test's output directory; null when none could be taken. */
  screenshot: string | null;
  screenshot_error: string | null;
  navigations: NavigationEntry[];
  navigations_dropped: number;
  /** Only for a page that gave no answer within the limit: what it is doing (SilentPage). */
  silent?: SilentPage;
  /** Only when there is one: the requests of the page without an end, with the browser's events about each. */
  requests_without_end?: RequestEvents[];
  /** How many requests have no end, when more than are written. */
  requests_without_end_count?: number;
  /** Only when there is one: the last requests of the page that failed, with the browser's name of the error. */
  requests_failed?: RequestEvents[];
}

/** The parts of a page the evidence reads at the end (a Playwright page; a stand-in in the unit test). */
export type EvidencePage = Pick<Page, 'isClosed' | 'url' | 'evaluate' | 'screenshot'>;

const PAGE_CLOSED = 'the page is closed';

class OverLimit extends Error {}

async function within<T>(work: Promise<T>, limitMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new OverLimit()), limitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Why something of the page could not be had, as one of three fixed reasons. The text of the error is never written:
 * an error of the page or of the browser can carry what the page shows.
 */
function reasonOf(error: unknown, limitMs: number): string {
  const text = String(error instanceof Error ? error.message : error);
  if (error instanceof OverLimit || /timeout/i.test(text)) return `no answer within ${limitMs} ms`;
  if (/closed|crashed|detached|destroyed/i.test(text)) return 'the page or the browser went away';
  return 'failed';
}

/**
 * The evidence of one page of a failed test: the address Playwright holds, the page's own address and headings (read
 * in the page, within STATE_LIMIT_MS), a picture at `screenshotPath` (within SCREENSHOT_LIMIT_MS) and what `recorder`
 * kept, each reduced by what `knows` (the head of this file). It never throws: what could not be read says why, and the
 * rest stays.
 */
export async function pageEvidence(
  page: EvidencePage,
  recorder: NavigationRecorder | undefined,
  index: number,
  screenshotPath: string,
  knows: Known = NOTHING_KNOWN,
  limits: { stateMs: number; screenshotMs: number; cpuMs?: number; pauseMs?: number; threadMs?: number } = {
    stateMs: STATE_LIMIT_MS,
    screenshotMs: SCREENSHOT_LIMIT_MS,
  },
  probes: Probes = {},
): Promise<PageEvidence> {
  const evidence: PageEvidence = {
    page: index,
    frame_url: UNREADABLE_ADDRESS,
    in_page_url: null,
    headings: null,
    headings_unknown: null,
    idx: null,
    history_length: null,
    state_error: null,
    screenshot: null,
    screenshot_error: null,
    navigations: recorder ? recorder.reduced(knows) : [],
    navigations_dropped: recorder?.dropped ?? 0,
  };
  let closed = true;
  try {
    closed = page.isClosed();
    evidence.frame_url = closed ? `[${PAGE_CLOSED}]` : evidenceUrl(page.url(), knows);
  } catch (error) {
    evidence.frame_url = UNREADABLE_ADDRESS;
  }
  // What the browser reported about the page's requests, also of a page that is closed: kept in memory until now.
  if (probes.page) {
    const { requests, count } = probes.page.withoutEnd(knows);
    if (requests.length > 0) evidence.requests_without_end = requests;
    if (count > requests.length) evidence.requests_without_end_count = count;
    const failed = probes.page.failedRequests(knows);
    if (failed.length > 0) evidence.requests_failed = failed;
  }
  if (closed) {
    evidence.state_error = PAGE_CLOSED;
    evidence.screenshot_error = PAGE_CLOSED;
    return evidence;
  }
  let silent = false;
  try {
    const raw = (await within(page.evaluate(readPageState), limits.stateMs)) as RawPageState | null;
    const shown: unknown[] = raw && Array.isArray(raw.headings) ? raw.headings : [];
    const fixed = shown.map((heading) => knows.texts.match(heading));
    evidence.in_page_url = evidenceUrl(raw?.href, knows);
    evidence.headings = fixed.filter((heading): heading is string => heading !== null).slice(0, HEADINGS_LIMIT);
    evidence.headings_unknown = fixed.filter((heading) => heading === null).length;
    evidence.idx = wholeNumber(raw?.idx);
    evidence.history_length = wholeNumber(raw?.length);
  } catch (error) {
    evidence.state_error = reasonOf(error, limits.stateMs);
    silent = error instanceof OverLimit;
  }
  if (silent) {
    // The page no longer answers. First the direct question to its main thread, which tells a page that waits from a
    // thread that does not return; then the processor time, while the page does what it does; then its script is
    // stopped for its stack, which would show a computing page as idle.
    const threadMs = limits.threadMs ?? THREAD_LIMIT_MS;
    const main_thread: MainThread = probes.page ? await probes.page.mainThread(threadMs) : 'not asked';
    const document_waiting = probes.page ? probes.page.documentWaiting(knows) : null;
    const cpuMs = limits.cpuMs ?? CPU_SAMPLE_MS;
    let browser: ProbeSession | undefined;
    try {
      browser = probes.browser ? await within(probes.browser(), CPU_CALL_LIMIT_MS) : undefined;
    } catch {
      browser = undefined;
    }
    const renderer_cpu_ms = await rendererCpu(browser, cpuMs);
    const stacks = probes.page
      ? await probes.page.stacks(knows.app, recorder?.scripts, STACK_SAMPLES, limits.pauseMs ?? PAUSE_LIMIT_MS)
      : [];
    evidence.silent = {
      main_thread,
      thread_limit_ms: threadMs,
      document_waiting,
      stacks,
      renderer_cpu_ms,
      cpu_sample_ms: cpuMs,
    };
  }
  try {
    await within(page.screenshot({ path: screenshotPath, timeout: limits.screenshotMs }), limits.screenshotMs + 500);
    evidence.screenshot = path.basename(screenshotPath);
  } catch (error) {
    evidence.screenshot_error = reasonOf(error, limits.screenshotMs);
  }
  return evidence;
}

export interface FailureEvidence {
  /** The spec file and the titles of the test (evidenceTest). */
  test: string;
  /** One of TEST_STATUSES, else `unknown` (evidenceStatus). */
  status: string;
  time: string;
  pages: PageEvidence[];
  /** Only when there is one: the answers of the guard the browser refused while the test ran (RefusedFulfils). */
  fulfils_refused?: RefusedFulfil[];
  /** Only when refused answers could not be watched (watchFulfils): then their absence says nothing. */
  fulfils_unwatched?: true;
}

/**
 * The name of a test as the evidence may hold it: the path of its spec file, which is `file` (the file the runner
 * read), and each of its titles that stands in the text of that file as it is written, joined by ` > `. A title made
 * at run time (out of a value) stands nowhere in the file and is UNKNOWN_TITLE, and so is every title when the file
 * cannot be read (`source` null). `titles` is the runner's title path, the file's path first.
 */
export function evidenceTest(titles: readonly string[], file: string | null, source: string | null): string {
  const written = (title: string): boolean => title !== '' && source !== null && source.includes(title);
  const parts = titles
    .filter((title) => title !== '')
    .map((title, index) => {
      if (index === 0) return source !== null && title === file ? title : UNKNOWN_TITLE;
      return written(title) ? title : UNKNOWN_TITLE;
    });
  return parts.join(' > ');
}

/** The status of a test as the evidence may hold it: one of Playwright's, else `unknown`. */
export function evidenceStatus(status: unknown): string {
  return typeof status === 'string' && TEST_STATUSES.includes(status) ? status : 'unknown';
}

/**
 * The line stderr gets when the evidence could not be kept: a fixed text and, for a file system error, its code out of
 * ERROR_CODES. Never the text of the error or the name of the test: both can name what the page showed.
 */
export function notKeptNote(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  const why = typeof code === 'string' && ERROR_CODES.includes(code) ? code : 'an error';
  return `failure-evidence: not kept (${why})\n`;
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
  for (const refused of evidence.fulfils_refused ?? []) records.push({ type: 'fulfil-refused', ...refused });
  return records;
}
