/**
 * Unit test of what a failed test of a run on a real environment keeps about its page (fixtures/failure-evidence.ts).
 * It needs no stack, no browser and no page: a stand-in window takes the history recorder, a stand-in page the
 * recording and the reading at the end, so it runs in the project `coverage-gate` with the light checks
 * (playwright.config.ts) as well as in a full run. The same against a real browser: environment-run.spec.ts.
 *
 * The rule it pins: the evidence holds no text that can be data. Covered: an address keeps the origin of the run, the
 * fixed route segments of its path, the parameter names the app knows and the value of `lang` and `route` only (no
 * other origin, no id, secret or name in the path, no other value, no bare parameter, no user name, password or
 * fragment); a heading is written only when it is a text of the translation files without a placeholder, and every
 * other heading (a name, an amount, a file name) is counted; an error is one of the fixed reasons and never its text;
 * the repository's own route list and translation files are read; the recorder in the page reports every push, replace
 * and popstate with the address right after it, leaves the page's own call, result and error untouched, stays silent in
 * a frame and survives a missing or failing report function, also as the text the page gets; the recording takes only
 * what it knows from the page, keeps the first and the newest navigations within its limit and counts the rest; the
 * evidence of a page names the address Playwright holds and the one the page reads, also when they differ, and its
 * picture, and says why for a page that is closed or does not answer; the file stays within its limit; and the log
 * lines carry the same. And of the probe of a page (a stand-in DevTools session): a request without an end is listed
 * with the browser's events and nothing else of them, one that ended is not; a page that does not answer gets the
 * stack of its script (address, line and column, never the name of a function) and the processor
 * time of the renderers, an answering page neither; a stop nobody asked for is resumed; and an answer the browser
 * refused is kept with a fixed reason while the command, its result and its error pass unchanged.
 */

import { EventEmitter } from 'events';
import { expect, test } from '@playwright/test';
import {
  APP_PARAMS,
  BUILD_SCRIPT,
  ERROR_CODES,
  EVIDENCE_REMOVED,
  evidenceRecords,
  evidenceStatus,
  evidenceTest,
  evidenceUrl,
  FIRST_NAVIGATIONS,
  fitEvidence,
  FixedTexts,
  HISTORY_BINDING,
  historyRecorderSource,
  installHistoryRecorder,
  known,
  MAX_NAVIGATIONS,
  MAX_SCRIPTS,
  NavigationRecorder,
  notKeptNote,
  OTHER_ERROR,
  OTHER_ORIGIN,
  OTHER_SCRIPT,
  pageEvidence,
  PageProbe,
  RefusedFulfils,
  rendererCpu,
  REQUESTS_WRITTEN,
  routeWords,
  scriptAddress,
  stackFrames,
  TEST_STATUSES,
  UNKNOWN_TITLE,
  UNREADABLE_ADDRESS,
  fulfilRefusal,
  MAX_REFUSALS,
  watchFulfils,
  watchNavigations,
  type EvidencePage,
  type FailureEvidence,
  type HistoryWindow,
  type Known,
  type WatchedPage,
} from './fixtures/failure-evidence';

const APP = 'https://app.example';
const R = EVIDENCE_REMOVED;
/** A value that must never reach the evidence. */
const SECRET = 'planted-secret-value';
/** Headings as the app shows them with data: a person, a file, an amount, an account. */
const DATA_HEADINGS = [
  'Erika Mustermann',
  `statement-${SECRET}.pdf`,
  "CHF 12'500.00",
  'CH93 0076 2011 6238 5295 7',
  'Hello Erika',
  'Hello {{name}}',
];

/** What the stand-in repository knows: a few routes and a few texts, one of them with a placeholder. */
const KNOWS: Known = {
  words: routeWords([
    '/',
    '/account',
    '/buy',
    '/connect',
    '/kyc',
    '/login/key-pair',
    '/mail-login',
    '/tx/:id/:secret/assign',
    '/wallet/tx/:txid',
    '/compliance/*',
  ]),
  origins: new Set([APP, 'https://api.example']),
  app: APP,
  languages: new Set(['en', 'de', 'fr']),
  texts: new FixedTexts([
    {
      'general/actions': { Continue: 'Weiter', 'Hello {{name}}': 'Hallo {{name}}' },
      screens: { home: { 'Connect your wallet': 'Verbinde dein Wallet' }, buy: { Buy: 'Kaufen' } },
    },
    { 'general/actions': { Continue: 'Continuer' } },
  ]),
};

// ---------------------------------------------------------------------------------------------------------------------
// A stand-in window with a history, as a single-page app uses it
// ---------------------------------------------------------------------------------------------------------------------

interface Report {
  kind: string;
  href: string;
  at: number;
  idx: number | null;
  length: number;
  threw: string | null;
  stack: string | null;
}

class StandInWindow extends EventEmitter {
  top: unknown = this;
  location = { href: `${APP}/login/key-pair?feature=Agent` };
  calls: string[] = [];
  private entries: Array<{ state: unknown; href: string }> = [{ state: null, href: this.location.href }];
  private at = 0;
  history = {
    state: null as unknown,
    length: 1,
    pushState: (state: unknown, _title: string, url: string): string => {
      if (url.includes('refused')) throw Object.assign(new Error('refused by the browser'), { name: 'SecurityError' });
      this.calls.push(`pushState ${url}`);
      this.entries.splice(this.at + 1);
      this.entries.push({ state, href: new URL(url, this.location.href).href });
      this.at += 1;
      this.show();
      return 'the result of pushState';
    },
    replaceState: (state: unknown, _title: string, url: string): void => {
      this.calls.push(`replaceState ${url}`);
      this.entries[this.at] = { state, href: new URL(url, this.location.href).href };
      this.show();
    },
  };

  private show(): void {
    this.location.href = this.entries[this.at].href;
    this.history.state = this.entries[this.at].state;
    this.history.length = this.entries.length;
  }

  addEventListener(type: string, listener: () => void): void {
    this.on(type, listener);
  }

  back(): void {
    this.at -= 1;
    this.show();
    this.emit('popstate');
  }

  window(): HistoryWindow {
    return this as unknown as HistoryWindow;
  }
}

function recorded(): { win: StandInWindow; reports: Report[] } {
  const win = new StandInWindow();
  const reports: Report[] = [];
  (win as unknown as Record<string, unknown>)[HISTORY_BINDING] = (report: Report) => {
    reports.push(report);
    return Promise.resolve();
  };
  installHistoryRecorder(win.window(), HISTORY_BINDING);
  return { win, reports };
}

test.describe('an address in the evidence', () => {
  test('keeps the origin of the run and the fixed route segments of its path, and removes every other segment', () => {
    expect(evidenceUrl(`${APP}/buy`, KNOWS)).toBe(`${APP}/buy`);
    expect(evidenceUrl(`${APP}/`, KNOWS)).toBe(`${APP}/`);
    expect(evidenceUrl(`${APP}/login/key-pair`, KNOWS)).toBe(`${APP}/login/key-pair`);
    // An id, a secret, a name or a token in the path is a value of the route, never a fixed segment.
    expect(evidenceUrl(`${APP}/tx/4711/${SECRET}/assign`, KNOWS)).toBe(`${APP}/tx/${R}/${R}/assign`);
    expect(evidenceUrl(`${APP}/wallet/tx/0xabc${SECRET}`, KNOWS)).toBe(`${APP}/wallet/tx/${R}`);
    expect(evidenceUrl(`${APP}/compliance/user/Erika%20Mustermann`, KNOWS)).toBe(`${APP}/compliance/${R}/${R}`);
    const token = 'eyJhbGciOiJIUzI1NiJ9.eyJhIjoxfQ.c2ln';
    expect(evidenceUrl(`${APP}/mail-login/${token}/done`, KNOWS)).toBe(`${APP}/mail-login/${R}/${R}`);
    // The name of a value of a route is no segment (`:id`), and a fixed segment is compared as it is written.
    expect(evidenceUrl(`${APP}/tx/:id/BUY`, KNOWS)).toBe(`${APP}/tx/${R}/${R}`);
    const long = Array.from({ length: 15 }, () => SECRET).join('/');
    const removed = Array.from({ length: 12 }, () => R).join('/');
    expect(evidenceUrl(`${APP}/${long}`, KNOWS)).toBe(`${APP}/${removed}/(3 more)`);
  });

  test('keeps no other origin: a host can carry a name', () => {
    expect(evidenceUrl(`https://${SECRET}.elsewhere.example/buy`, KNOWS)).toBe(`${OTHER_ORIGIN}/buy`);
    expect(evidenceUrl(`http://app.example/buy`, KNOWS)).toBe(`${OTHER_ORIGIN}/buy`);
    expect(evidenceUrl(`${APP}:8443/buy`, KNOWS)).toBe(`${OTHER_ORIGIN}/buy`);
    // Without anything known, nothing of an address is written but its shape.
    expect(evidenceUrl(`${APP}/buy?lang=de&route=/buy`)).toBe(`${OTHER_ORIGIN}/${R}?lang=${R}&route=${R}`);
  });

  test('keeps of the query the names the app knows and the value of lang and route only', () => {
    expect(evidenceUrl(`${APP}/buy?feature=Agent`, KNOWS)).toBe(`${APP}/buy?feature=${R}`);
    expect(evidenceUrl(`${APP}/buy?lang=de&route=/wallet/tx&feature=Agent`, KNOWS)).toBe(
      `${APP}/buy?lang=de&route=/wallet/tx&feature=${R}`,
    );
    expect(evidenceUrl(`${APP}/buy?route=%2Fconnect`, KNOWS)).toBe(`${APP}/buy?route=/connect`);
    // Every name the app knows keeps its name and loses its value, whatever the value is.
    for (const name of APP_PARAMS.filter((param) => param !== 'lang' && param !== 'route')) {
      for (const value of [SECRET, 'Erika', 'CH9300762011623852957', 'de', '/buy', '1']) {
        expect(evidenceUrl(`${APP}/account?${name}=${value}`, KNOWS), name).toBe(`${APP}/account?${name}=${R}`);
      }
    }
    // A value of lang that is no language the app has is removed, also one of two letters: its form says nothing.
    expect(evidenceUrl(`${APP}/buy?lang=FR`, KNOWS)).toBe(`${APP}/buy?lang=fr`);
    for (const value of [SECRET, 'deu', 'd1', '', 'Erika%20Mustermann', 'zz', 'Xq', 'it']) {
      expect(evidenceUrl(`${APP}/buy?lang=${value}`, KNOWS), value).toBe(`${APP}/buy?lang=${R}`);
    }
    // A value of route that is no path of fixed segments is removed too.
    for (const value of [SECRET, 'buy', `/tx/${SECRET}`, '/buy/', 'https://elsewhere.example/buy', '/buy?x=1', '']) {
      const address = `${APP}/buy?route=${encodeURIComponent(value)}`;
      expect(evidenceUrl(address, KNOWS), value).toBe(`${APP}/buy?route=${R}`);
    }
  });

  test('keeps nothing of a name the app does not know, a bare parameter, a user name, a password or a fragment', () => {
    for (const name of ['token', 'code', 'otp', 'key', 'user', SECRET, 'Erika', 'x1', 'Lang', 'feature%20x']) {
      expect(evidenceUrl(`${APP}/kyc?${name}=${SECRET}`, KNOWS), name).toBe(`${APP}/kyc?${R}=${R}`);
    }
    expect(evidenceUrl(`${APP}/kyc?${SECRET}`, KNOWS)).toBe(`${APP}/kyc?${R}`);
    expect(evidenceUrl(`${APP}/kyc?lang`, KNOWS)).toBe(`${APP}/kyc?${R}`);
    expect(evidenceUrl(`https://user:${SECRET}@app.example/buy#${SECRET}`, KNOWS)).toBe(`${APP}/buy`);
    expect(evidenceUrl(`${APP}/buy?feature=Agent#session=${SECRET}`, KNOWS)).toBe(`${APP}/buy?feature=${R}`);
    const many = Array.from({ length: 25 }, (_value, index) => `p${index}=${SECRET}`).join('&');
    expect(evidenceUrl(`${APP}/buy?${many}`, KNOWS)).not.toContain(SECRET);
    expect(evidenceUrl(`${APP}/buy?${many}`, KNOWS)).toContain('(5 more)');
  });

  test('keeps only a known scheme of another kind of address and nothing of a text that is none', () => {
    expect(evidenceUrl('about:blank', KNOWS)).toBe('about:blank');
    expect(evidenceUrl(`data:text/html,${SECRET}`, KNOWS)).toBe(`data:${R}`);
    expect(evidenceUrl(`blob:${APP}/${SECRET}`, KNOWS)).toBe(`blob:${R}`);
    expect(evidenceUrl(`javascript:void('${SECRET}')`, KNOWS)).toBe(`javascript:${R}`);
    expect(evidenceUrl(`erika-mustermann:${SECRET}`, KNOWS)).toBe(`${R}:${R}`);
    for (const none of [`not an address ${SECRET}`, '', undefined, null, 7, { href: SECRET }]) {
      expect(evidenceUrl(none, KNOWS)).toBe(UNREADABLE_ADDRESS);
    }
  });

  test('no data text of an address is ever written, whatever is known', () => {
    const addresses = [
      `${APP}/tx/${SECRET}/${SECRET}/assign?session=${SECRET}&${SECRET}=1&lang=${SECRET}&route=/${SECRET}#${SECRET}`,
      `https://${SECRET}.example/${SECRET}?${SECRET}`,
      `https://${SECRET}:${SECRET}@app.example/buy`,
      `${SECRET}://${SECRET}`,
      `data:${SECRET}`,
    ];
    for (const address of addresses) {
      expect(evidenceUrl(address, KNOWS), address).not.toContain(SECRET);
      expect(evidenceUrl(address), address).not.toContain(SECRET);
    }
  });

  test("the address of a script is written only for a script file of the app's build the app's origin delivered", () => {
    // The files the build makes: the entry, the runtime and a chunk by its number, each with its eight hex digits.
    const files = ['main.0a1b2c3d.js', 'runtime-main.deadbeef.js', '417.0a1b2c3d.chunk.js', '7.ffffffff.js'];
    const recorder = new NavigationRecorder();
    for (const file of files) {
      expect(recorder.delivered(`${APP}/static/js/${file}`, 200, 'application/javascript')).toBe(true);
      expect(recorder.delivered(`https://api.example/static/js/${file}`, 200, 'application/javascript')).toBe(true);
    }
    for (const file of files) {
      const script = `${APP}/static/js/${file}`;
      expect(BUILD_SCRIPT.test(`/static/js/${file}`), file).toBe(true);
      expect(scriptAddress(script, APP, recorder.scripts), file).toBe(script);
      // Exactly the delivered address: the same file with a query or a fragment is another address.
      expect(scriptAddress(`${script}?token=${SECRET}`, APP, recorder.scripts), file).toBe(OTHER_SCRIPT);
      expect(scriptAddress(`${script}#${SECRET}`, APP, recorder.scripts), file).toBe(OTHER_SCRIPT);
      expect(scriptAddress(`${script}?`, APP, recorder.scripts), file).toBe(OTHER_SCRIPT);
      // The same file on another origin, also the API's and also when it was delivered there, or with no app of the
      // run known, is no file of the build.
      expect(scriptAddress(`https://api.example/static/js/${file}`, APP, recorder.scripts), file).toBe(OTHER_SCRIPT);
      expect(scriptAddress(`https://${SECRET}.example/static/js/${file}`, APP, recorder.scripts), file).toBe(
        OTHER_SCRIPT,
      );
      expect(scriptAddress(script, null, recorder.scripts), file).toBe(OTHER_SCRIPT);
      // And without a delivery nothing is known.
      expect(scriptAddress(script, APP), file).toBe(OTHER_SCRIPT);
    }
    // A data text in the form of a file name, a folder or a script is no file of the build: nothing of it is written.
    const planted = [
      `${APP}/assets/erika-mustermann.js`,
      `${APP}/static/js/erika-mustermann.js`,
      `${APP}/static/js/erika.0a1b2c3d.chunk.js`,
      `${APP}/static/js/main.${SECRET}.js`,
      `${APP}/static/js/main.0a1b2c3d.js/${SECRET}`,
      `${APP}/static/js/Erika.Mustermann.1980-01-01.js`,
      `${APP}/erika/mustermann/ch9300762011623852957/main.0a1b2c3d.js`,
      `${APP}/static/js/4170000.0a1b2c3d.chunk.js`,
      `${APP}/static/js/417.0A1B2C3D.chunk.js`,
      `${APP}/tx/${SECRET}`,
      `${APP}/`,
      `blob:${APP}/${SECRET}`,
      `file:///home/erika/main.0a1b2c3d.js`,
      SECRET,
    ];
    for (const address of planted) {
      // Not even when the page was answered such an address as a script: it is no file of the build.
      expect(recorder.delivered(address, 200, 'application/javascript'), address).toBe(false);
      expect(scriptAddress(address, APP, recorder.scripts), address).toBe(OTHER_SCRIPT);
    }
  });

  test("an address in the form of a build file on the app's origin that nobody delivered is not written", () => {
    const recorder = new NavigationRecorder();
    const delivered = `${APP}/static/js/main.0a1b2c3d.js`;
    expect(recorder.delivered(delivered, 200, 'application/javascript; charset=utf-8')).toBe(true);
    // Eight hex digits and a chunk number can be anything a page likes to put there: only a delivery makes them known.
    const unknown = [
      `${APP}/static/js/main.deadbeef.js`,
      `${APP}/static/js/main.19800101.js`,
      `${APP}/static/js/198001.0a1b2c3d.js`,
      `${APP}/static/js/417.0a1b2c3d.chunk.js`,
      `${APP}/static/js/runtime-main.0a1b2c3d.js`,
    ];
    for (const address of unknown) {
      expect(BUILD_SCRIPT.test(new URL(address).pathname), address).toBe(true);
      expect(scriptAddress(address, APP, recorder.scripts), address).toBe(OTHER_SCRIPT);
    }
    const stack = ['Error', '    at History.pushState (<anonymous>:20:17)']
      .concat([delivered, ...unknown].map((address, index) => `    at f (${address}:${index + 1}:7)`))
      .join('\n');
    expect(stackFrames(stack, APP, recorder.scripts)).toEqual([
      `${delivered}:1:7`,
      ...unknown.map((_address, index) => `${OTHER_SCRIPT}:${index + 2}:7`),
    ]);
    expect(JSON.stringify(stackFrames(stack, APP, recorder.scripts))).not.toContain('19800101');
  });

  test('an address answered with a page, with an error or with no script is not delivered and not written', () => {
    const recorder = new NavigationRecorder();
    const script = `${APP}/static/js/417.0a1b2c3d.chunk.js`;
    const none: Array<[unknown, unknown]> = [
      // The page an app's host answers in place of a missing file.
      [200, 'text/html; charset=utf-8'],
      [200, 'text/html'],
      [200, 'text/plain'],
      [200, 'application/json'],
      [200, 'application/javascript-but-not'],
      [200, ''],
      [200, undefined],
      [404, 'application/javascript'],
      [301, 'application/javascript'],
      [304, 'application/javascript'],
      [500, 'text/javascript'],
      [0, 'text/javascript'],
      ['200', 'text/javascript'],
      [undefined, 'text/javascript'],
    ];
    for (const [status, type] of none) {
      expect(recorder.delivered(script, status, type), `${String(status)} ${String(type)}`).toBe(false);
    }
    expect([...recorder.scripts]).toEqual([]);
    expect(scriptAddress(script, APP, recorder.scripts)).toBe(OTHER_SCRIPT);
    // An address that is none, or one with a query, a fragment or a user name, is not taken either.
    for (const address of [undefined, null, 7, '', SECRET, `${script}?v=${SECRET}`, `${script}#${SECRET}`]) {
      expect(recorder.delivered(address, 200, 'text/javascript'), String(address)).toBe(false);
    }
    const withUser = `https://${SECRET}:x@app.example/static/js/417.0a1b2c3d.chunk.js`;
    expect(recorder.delivered(withUser, 200, 'text/javascript')).toBe(false);
    expect([...recorder.scripts]).toEqual([]);
    // The same address answered as a script, in any spelling of a script's content type, is delivered and written.
    for (const type of ['text/javascript', 'Application/JavaScript; charset=UTF-8', ' application/x-javascript ']) {
      const one = new NavigationRecorder();
      expect(one.delivered(script, 200, type), type).toBe(true);
      expect(scriptAddress(script, APP, one.scripts), type).toBe(script);
    }
  });

  test('a page keeps a fixed number of delivered scripts; a further one is not taken and not written', () => {
    const recorder = new NavigationRecorder();
    const file = (index: number): string => `${APP}/static/js/${index}.0a1b2c3d.chunk.js`;
    for (let index = 0; index < MAX_SCRIPTS; index += 1) {
      expect(recorder.delivered(file(index), 200, 'text/javascript'), String(index)).toBe(true);
    }
    expect(recorder.scripts.size).toBe(MAX_SCRIPTS);
    expect(recorder.delivered(file(MAX_SCRIPTS), 200, 'text/javascript')).toBe(false);
    expect(recorder.delivered(file(MAX_SCRIPTS + 1), 200, 'text/javascript')).toBe(false);
    expect(recorder.scripts.size).toBe(MAX_SCRIPTS);
    // One it has already is still known, and delivered again it takes no further place.
    expect(recorder.delivered(file(0), 200, 'text/javascript')).toBe(true);
    expect(recorder.scripts.size).toBe(MAX_SCRIPTS);
    expect(scriptAddress(file(MAX_SCRIPTS - 1), APP, recorder.scripts)).toBe(file(MAX_SCRIPTS - 1));
    expect(scriptAddress(file(MAX_SCRIPTS), APP, recorder.scripts)).toBe(OTHER_SCRIPT);
  });
});

test.describe('the fixed texts of the app', () => {
  test('a text of the translation files without a placeholder is fixed: the English key and each translation', () => {
    for (const text of ['Continue', 'Weiter', 'Continuer', 'Connect your wallet', 'Verbinde dein Wallet', 'Buy']) {
      expect(KNOWS.texts.match(text), text).toBe(text);
    }
    // Compared without regard to case and spacing; what is written is the text of the file.
    expect(KNOWS.texts.match('  CONNECT   your\n wallet ')).toBe('Connect your wallet');
    expect(KNOWS.texts.size).toBe(7);
  });

  test('a text with a placeholder, the name of a group and every other text are not fixed', () => {
    for (const text of [...DATA_HEADINGS, 'Hallo {{name}}', 'general/actions', 'screens', 'home', '', ' ']) {
      expect(KNOWS.texts.match(text), text).toBeNull();
    }
    for (const none of [undefined, null, 7, ['Continue'], { text: 'Continue' }]) {
      expect(KNOWS.texts.match(none)).toBeNull();
    }
    expect(new FixedTexts([null, 'Continue', ['Continue'], 7]).size).toBe(0);
  });

  test("the repository's own route list and translation files are read, and only the run's origins are known", () => {
    const knows = known([`${APP}/some/path`, 'https://api.example/v1', 'no address']);
    expect([...knows.origins].sort()).toEqual(['https://api.example', APP]);
    // The app's origin is the first address of the run; with no address there is none.
    expect(knows.app).toBe(APP);
    expect(known([]).app).toBeNull();
    expect(known(['no address', APP]).app).toBeNull();
    // The languages: English, whose texts are the keys, and each translation file.
    expect([...knows.languages].sort()).toEqual(['de', 'en', 'fr', 'it']);
    expect(evidenceUrl(`${APP}/buy?lang=it&feature=Agent`, knows)).toBe(`${APP}/buy?lang=it&feature=${R}`);
    expect(evidenceUrl(`${APP}/buy?lang=zz`, knows)).toBe(`${APP}/buy?lang=${R}`);
    // src/App.tsx: fixed segments, never the name of a value.
    for (const word of ['buy', 'connect', 'login', 'key-pair', 'wallet', 'tx', 'assign']) {
      expect(knows.words.has(word), word).toBe(true);
    }
    expect([...knows.words].filter((word) => word.startsWith(':') || word.includes('*') || word === '')).toEqual([]);
    // src/translations/languages: the English key and its translation, and no text with a placeholder.
    expect(knows.texts.match('Continue')).toBe('Continue');
    expect(knows.texts.match('weiter')).toBe('Weiter');
    expect(knows.texts.size).toBeGreaterThan(500);
    for (const text of DATA_HEADINGS) expect(knows.texts.match(text), text).toBeNull();
    expect(evidenceUrl(`${APP}/wallet/tx/${SECRET}?feature=Agent`, knows)).toBe(`${APP}/wallet/tx/${R}?feature=${R}`);
  });
});

test.describe('the history recorder in the page', () => {
  test('reports each push, replace and popstate with the address the page has right after it', () => {
    const { win, reports } = recorded();
    const before = Date.now();
    win.history.pushState({ idx: 1, key: 'a' }, '', '/?feature=Agent');
    win.history.pushState({ idx: 2, key: 'b' }, '', '/buy?feature=Agent');
    win.history.pushState({ idx: 3, key: 'c' }, '', '/connect?feature=Agent');
    win.history.replaceState({ idx: 3, key: 'c' }, '', '/connect?feature=Agent&lang=en');
    win.back();
    expect(reports.map((report) => [report.kind, report.href, report.idx, report.length])).toEqual([
      ['pushState', `${APP}/?feature=Agent`, 1, 2],
      ['pushState', `${APP}/buy?feature=Agent`, 2, 3],
      ['pushState', `${APP}/connect?feature=Agent`, 3, 4],
      ['replaceState', `${APP}/connect?feature=Agent&lang=en`, 3, 4],
      ['popstate', `${APP}/buy?feature=Agent`, 2, 4],
    ]);
    for (const report of reports) {
      expect(report.at).toBeGreaterThanOrEqual(before);
      expect(report.at).toBeLessThanOrEqual(Date.now());
      expect(report.threw).toBeNull();
    }
    // A call carries the stack that made it, a popstate none.
    expect(reports[0].stack).toContain('failure-evidence.unit.spec');
    expect(reports[4].stack).toBeNull();
  });

  test("leaves the page's own call untouched: its arguments, its result and its error", () => {
    const { win, reports } = recorded();
    expect(win.history.pushState({ idx: 1 }, '', '/buy')).toBe('the result of pushState');
    expect(win.calls).toEqual(['pushState /buy']);
    let thrown: unknown;
    try {
      win.history.pushState({ idx: 2 }, '', '/refused');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ name: 'SecurityError', message: 'refused by the browser' });
    // The refused call is reported too, with the address the page kept.
    expect(reports.map((report) => [report.kind, report.href, report.threw])).toEqual([
      ['pushState', `${APP}/buy`, null],
      ['pushState', `${APP}/buy`, 'SecurityError'],
    ]);
  });

  test('never disturbs the page: no report function, one that throws, one whose answer never comes', () => {
    const missing = new StandInWindow();
    installHistoryRecorder(missing.window(), HISTORY_BINDING);
    expect(missing.history.pushState(null, '', '/buy')).toBe('the result of pushState');
    missing.back();

    for (const send of [
      () => {
        throw new Error('the binding is gone');
      },
      () => Promise.reject(new Error('the context closed')),
      () => undefined,
    ]) {
      const win = new StandInWindow();
      (win as unknown as Record<string, unknown>)[HISTORY_BINDING] = send;
      installHistoryRecorder(win.window(), HISTORY_BINDING);
      expect(win.history.pushState(null, '', '/buy')).toBe('the result of pushState');
      win.history.replaceState(null, '', '/connect');
      win.back();
      expect(win.calls).toEqual(['pushState /buy', 'replaceState /connect']);
    }
  });

  test('reports nothing from a frame inside the page', () => {
    const win = new StandInWindow();
    const reports: unknown[] = [];
    win.top = { another: 'window' };
    (win as unknown as Record<string, unknown>)[HISTORY_BINDING] = (report: unknown) => reports.push(report);
    installHistoryRecorder(win.window(), HISTORY_BINDING);
    win.history.pushState(null, '', '/buy');
    win.back();
    expect(reports).toEqual([]);
    expect(win.calls).toEqual(['pushState /buy']);
  });

  test('works as the text the page gets, which names nothing outside itself', () => {
    const win = new StandInWindow();
    const reports: Report[] = [];
    (win as unknown as Record<string, unknown>).__report = (report: Report) => reports.push(report);
    const source = historyRecorderSource('__report');
    expect(source.endsWith('(window, "__report");')).toBe(true);
    // Run with nothing in scope but `window`, as the page runs it.
    new Function('window', `"use strict"; ${source}`)(win);
    win.history.pushState({ idx: 1 }, '', '/buy?feature=Agent');
    win.back();
    expect(reports.map((report) => [report.kind, report.href])).toEqual([
      ['pushState', `${APP}/buy?feature=Agent`],
      ['popstate', `${APP}/login/key-pair?feature=Agent`],
    ]);
  });
});

test.describe('the recording in memory', () => {
  const NOW = Date.parse('2027-01-01T18:22:33.936Z');

  test("takes a report of the page with the page's own time, and gives it out reduced", () => {
    const recorder = new NavigationRecorder();
    // What the page was delivered before: the entry and one chunk of the build.
    recorder.delivered(`${APP}/static/js/main.0a1b2c3d.js`, 200, 'application/javascript');
    recorder.delivered(`${APP}/static/js/417.deadbeef.chunk.js`, 200, 'application/javascript');
    const taken = recorder.fromPage(
      {
        kind: 'pushState',
        href: `${APP}/tx/${SECRET}?feature=Agent&session=${SECRET}#${SECRET}`,
        at: NOW - 5,
        idx: 3,
        length: 4,
        threw: null,
        stack: `Error\n    at History.pushState (<anonymous>:20:17)\n    at push (${APP}/static/js/main.0a1b2c3d.js:1:2345)\n    at ${APP}/static/js/417.deadbeef.chunk.js:9:87\n    at f (${APP}/static/js/9.0a1b2c3d.chunk.js?v=${SECRET}:2:3)`,
      },
      NOW,
    );
    expect(taken).toBe(true);
    expect(recorder.reduced(KNOWS)).toEqual([
      {
        source: 'pushState',
        time: new Date(NOW - 5).toISOString(),
        url: `${APP}/tx/${R}?feature=${R}&session=${R}`,
        idx: 3,
        history_length: 4,
        threw: null,
        stack: [
          `${APP}/static/js/main.0a1b2c3d.js:1:2345`,
          `${APP}/static/js/417.deadbeef.chunk.js:9:87`,
          `${OTHER_SCRIPT}:2:3`,
        ],
      },
    ]);
    // Another recorder (another page) was delivered nothing: it writes no script address at all.
    const other = new NavigationRecorder();
    other.fromPage({ kind: 'pushState', href: `${APP}/buy`, stack: recorder.recorded[0].stack }, NOW);
    expect(other.reduced(KNOWS)[0].stack).toEqual([
      `${OTHER_SCRIPT}:1:2345`,
      `${OTHER_SCRIPT}:9:87`,
      `${OTHER_SCRIPT}:2:3`,
    ]);
    expect(JSON.stringify(recorder.reduced(KNOWS))).not.toContain(SECRET);
    expect(JSON.stringify(recorder.reduced())).not.toContain(SECRET);
  });

  test('trusts nothing the page reports: an unknown kind, a wrong time, wrong numbers, an error name of its own', () => {
    const recorder = new NavigationRecorder();
    for (const none of [null, undefined, 'pushState', 7, {}, { kind: 'framenavigated' }, { kind: 'request' }]) {
      expect(recorder.fromPage(none, NOW)).toBe(false);
    }
    expect(recorder.recorded).toEqual([]);
    const strange = { kind: 'popstate', href: { no: 'text' }, at: 12, idx: 'three', length: -1, threw: SECRET };
    expect(recorder.fromPage({ ...strange, stack: 9 }, NOW)).toBe(true);
    expect(recorder.fromPage({ kind: 'pushState', href: `${APP}/buy`, threw: 'SecurityError' }, NOW)).toBe(true);
    expect(recorder.reduced(KNOWS)).toEqual([
      {
        source: 'popstate',
        time: new Date(NOW).toISOString(),
        url: UNREADABLE_ADDRESS,
        idx: null,
        history_length: null,
        threw: OTHER_ERROR,
        stack: null,
      },
      {
        source: 'pushState',
        time: new Date(NOW).toISOString(),
        url: `${APP}/buy`,
        idx: null,
        history_length: null,
        threw: 'SecurityError',
        stack: null,
      },
    ]);
  });

  test('keeps the frames of a stack without the recorder: a script file of the build, its line and its column', () => {
    const main = `${APP}/static/js/main.0a1b2c3d.js`;
    const chunk = `${APP}/static/js/417.deadbeef.chunk.js`;
    const stack = [
      'Error',
      '    at History.pushState (<anonymous>:20:17)',
      `    at Object.push (${main}:1:100)`,
      `    at completeNavigation (${main}?token=${SECRET}:1:200)`,
      '    at eval (eval at evaluate (:234:30), <anonymous>:3:13)',
      `    at async ${chunk}:9:87`,
      `    at handler (${APP}/user/${SECRET}.js:3:4)`,
      ...Array.from({ length: 10 }, (_value, index) => `    at f${index} (https://cdn.example/x.js:${index}:1)`),
    ].join('\n');
    const delivered = new Set([main, chunk]);
    const frames = stackFrames(stack, APP, delivered);
    // The caller of the history call is the first frame kept; a line without a script address is left out; the
    // delivered file with a query is another address.
    expect(frames).toEqual([
      `${main}:1:100`,
      `${OTHER_SCRIPT}:1:200`,
      `${chunk}:9:87`,
      `${OTHER_SCRIPT}:3:4`,
      `${OTHER_SCRIPT}:0:1`,
      `${OTHER_SCRIPT}:1:1`,
    ]);
    // Without a delivery every frame is a marker with its line and column.
    expect(stackFrames(stack, APP)?.slice(0, 3)).toEqual([
      `${OTHER_SCRIPT}:1:100`,
      `${OTHER_SCRIPT}:1:200`,
      `${OTHER_SCRIPT}:9:87`,
    ]);
    expect(stackFrames('Error\n    at History.pushState (<anonymous>:20:17)')).toEqual([]);
    expect(stackFrames('')).toBeNull();
    expect(stackFrames(undefined)).toBeNull();
  });

  test('the name of a function in a stack frame is never written, whatever it is', () => {
    const main = `${APP}/static/js/main.0a1b2c3d.js`;
    // A script names its functions as it likes: a name in the form of an identifier can be a data text all the same.
    const names = ['Erika Mustermann', 'erika.mustermann', 'Object.CH9300762011623852957', SECRET.replace(/-/g, '_')];
    const stack = ['Error', '    at History.pushState (<anonymous>:20:17)']
      .concat(names.map((name, index) => `    at ${name} (${main}:${index + 1}:7)`))
      .join('\n');
    const delivered = new Set([main]);
    const frames = stackFrames(stack, APP, delivered);
    expect(frames).toEqual(names.map((_name, index) => `${main}:${index + 1}:7`));
    for (const word of ['Erika', 'erika', 'Mustermann', 'mustermann', 'CH93', 'planted', 'Object']) {
      expect(JSON.stringify(frames), word).not.toContain(word);
    }
    // Line and column are digits only; a frame whose line or column is anything else is no frame.
    const strange = `Error\n  at wrapper (x:1:1)\n  at f (${main}:1e3:7)\n  at f (${main}:12:${SECRET})\n  at f (${main}:12:34)`;
    expect(stackFrames(strange, APP, delivered)).toEqual([`${main}:12:34`]);
  });

  test('takes the delivered scripts from the answers of the page: address, status and content type', () => {
    const page = new EventEmitter();
    const watched = Object.assign(page, { mainFrame: () => ({}) }) as unknown as WatchedPage;
    const recorder = watchNavigations(watched);
    const answer = (url: string, status: number, type: string | undefined) => ({
      url: () => url,
      status: () => status,
      headers: () => (type === undefined ? {} : { 'content-type': type }),
    });
    const main = `${APP}/static/js/main.0a1b2c3d.js`;
    const missing = `${APP}/static/js/417.0a1b2c3d.chunk.js`;
    page.emit('response', answer(main, 200, 'application/javascript'));
    // A missing chunk, answered with the app's page.
    page.emit('response', answer(missing, 200, 'text/html'));
    page.emit('response', answer(`${APP}/static/js/9.0a1b2c3d.chunk.js`, 404, 'application/javascript'));
    page.emit('response', answer(`${APP}/static/js/8.0a1b2c3d.chunk.js`, 200, undefined));
    page.emit('response', answer(`${APP}/v1/user/${SECRET}.js`, 200, 'application/javascript'));
    // An answer that cannot be read disturbs nothing.
    page.emit('response', { url: () => main, status: () => 200 });
    page.emit('response', null);
    expect([...recorder.scripts]).toEqual([main]);
    recorder.fromPage({
      kind: 'pushState',
      href: `${APP}/buy`,
      stack: `Error\n at w (x:1:1)\n at a (${main}:1:2)\n at b (${missing}:3:4)`,
    });
    expect(recorder.reduced(KNOWS)[0].stack).toEqual([`${main}:1:2`, `${OTHER_SCRIPT}:3:4`]);
  });

  test('records what Playwright reports for the main frame only', () => {
    const page = new EventEmitter();
    const main = { url: () => `${APP}/buy?feature=Agent&code=${SECRET}` };
    const child = { url: () => `${APP}/frame` };
    const watched = Object.assign(page, { mainFrame: () => main }) as unknown as WatchedPage;
    const recorder = watchNavigations(watched);
    page.emit('framenavigated', child);
    page.emit('framenavigated', main);
    const entries = recorder.reduced(KNOWS);
    expect(entries.map((entry) => [entry.source, entry.url])).toEqual([
      ['framenavigated', `${APP}/buy?feature=${R}&${R}=${R}`],
    ]);
    expect(Number.isNaN(Date.parse(entries[0].time))).toBe(false);
  });

  test('keeps the first and the newest navigations within its limit and counts what it dropped', () => {
    const recorder = new NavigationRecorder();
    const total = MAX_NAVIGATIONS + 40;
    for (let index = 0; index < total; index += 1) recorder.navigated(`${APP}/page/${index}`, NOW + index);
    expect(recorder.recorded).toHaveLength(MAX_NAVIGATIONS);
    expect(recorder.dropped).toBe(40);
    const order = recorder.recorded.map((entry) => entry.at - NOW);
    const first = Array.from({ length: FIRST_NAVIGATIONS }, (_value, index) => index);
    expect(order.slice(0, FIRST_NAVIGATIONS)).toEqual(first);
    expect(order[FIRST_NAVIGATIONS]).toBe(FIRST_NAVIGATIONS + 40);
    expect(order[order.length - 1]).toBe(total - 1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A stand-in page at the end of a failed test
// ---------------------------------------------------------------------------------------------------------------------

function standInPage(options: {
  url?: string;
  state?: unknown;
  closed?: boolean;
  evaluate?: () => Promise<unknown>;
  screenshot?: () => Promise<Buffer>;
}): { page: EvidencePage; shots: string[] } {
  const shots: string[] = [];
  const page = {
    isClosed: () => options.closed === true,
    url: () => options.url ?? `${APP}/buy?feature=Agent`,
    evaluate: options.evaluate ?? (() => Promise.resolve(options.state)),
    screenshot:
      options.screenshot ??
      ((settings: { path?: string }) => {
        shots.push(String(settings.path));
        return Promise.resolve(Buffer.alloc(0));
      }),
  } as unknown as EvidencePage;
  return { page, shots };
}

test.describe('the evidence of a page', () => {
  test('names the address Playwright holds and the one the page reads, also when they differ', async () => {
    const recorder = new NavigationRecorder();
    recorder.navigated(`${APP}/buy?feature=Agent`);
    const { page, shots } = standInPage({
      url: `${APP}/buy?feature=Agent`,
      state: {
        href: `${APP}/connect?feature=Agent&session=${SECRET}`,
        headings: ['Connect your wallet', '  CONTINUE  '],
        idx: 3,
        length: 4,
      },
    });
    const evidence = await pageEvidence(page, recorder, 1, '/tmp/out/failure-evidence-page-1.png', KNOWS);
    expect(evidence).toEqual({
      page: 1,
      frame_url: `${APP}/buy?feature=${R}`,
      in_page_url: `${APP}/connect?feature=${R}&session=${R}`,
      headings: ['Connect your wallet', 'Continue'],
      headings_unknown: 0,
      idx: 3,
      history_length: 4,
      state_error: null,
      screenshot: 'failure-evidence-page-1.png',
      screenshot_error: null,
      navigations: recorder.reduced(KNOWS),
      navigations_dropped: 0,
    });
    expect(shots).toEqual(['/tmp/out/failure-evidence-page-1.png']);
  });

  test('a heading that is data is counted and never written, not even a part of it', async () => {
    const headings = ['Buy', ...DATA_HEADINGS, 'Weiter', 'someone@example.com', 'x'.repeat(300)];
    const { page } = standInPage({ state: { href: `${APP}/account`, headings, idx: null, length: 1 } });
    const evidence = await pageEvidence(page, undefined, 1, '/tmp/out/p.png', KNOWS);
    expect(evidence.headings).toEqual(['Buy', 'Weiter']);
    expect(evidence.headings_unknown).toBe(DATA_HEADINGS.length + 2);
    const lines = evidenceRecords({ test: 't', status: 'failed', time: 'now', pages: [evidence] });
    const written = JSON.stringify(evidence) + JSON.stringify(lines);
    for (const word of [
      'Erika',
      'Mustermann',
      SECRET,
      'statement',
      "12'500",
      'CH93',
      '0076',
      'Hello',
      'someone',
      'xxx',
    ]) {
      expect(written, word).not.toContain(word);
    }
    // With no translation file known, every heading is unknown.
    const nothing = await pageEvidence(page, undefined, 1, '/tmp/out/p.png');
    expect(nothing).toMatchObject({ headings: [], headings_unknown: headings.length });
    // At most ten fixed headings are written; the unknown ones are all counted.
    const many = [...Array.from({ length: 14 }, () => 'Buy'), ...Array.from({ length: 30 }, () => 'Erika')];
    const crowded = standInPage({ state: { href: APP, headings: many } }).page;
    const full = await pageEvidence(crowded, undefined, 1, '/tmp/out/p.png', KNOWS);
    expect(full.headings).toHaveLength(10);
    expect(full.headings_unknown).toBe(30);
  });

  test('says why by a fixed reason, never by the text of the error, and keeps the rest', async () => {
    const recorder = new NavigationRecorder();
    recorder.navigated(`${APP}/buy`);
    const closed = await pageEvidence(standInPage({ closed: true }).page, recorder, 2, '/tmp/out/p.png', KNOWS);
    expect(closed).toMatchObject({
      frame_url: '[the page is closed]',
      in_page_url: null,
      headings: null,
      headings_unknown: null,
      state_error: 'the page is closed',
      screenshot: null,
      screenshot_error: 'the page is closed',
    });
    expect(closed.navigations).toHaveLength(1);

    const limits = { stateMs: 50, screenshotMs: 70 };
    const late = `page.screenshot: Timeout 70ms exceeded\n  heading "Erika ${SECRET}"`;
    const silent = standInPage({
      evaluate: () => new Promise(() => undefined),
      screenshot: () => Promise.reject(new Error(late)),
    });
    const started = Date.now();
    const evidence = await pageEvidence(silent.page, recorder, 1, '/tmp/out/p.png', KNOWS, limits);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(evidence).toMatchObject({
      frame_url: `${APP}/buy?feature=${R}`,
      in_page_url: null,
      headings: null,
      state_error: 'no answer within 50 ms',
      screenshot: null,
      screenshot_error: 'no answer within 70 ms',
    });
    expect(evidence.navigations).toHaveLength(1);

    // An error with a text of the page in it: only one of the fixed reasons is written.
    const away = 'the page or the browser went away';
    const reasons: Array<[string, string]> = [
      [`page.evaluate: Erika Mustermann ${SECRET} is not a function`, 'failed'],
      [`page.evaluate: Target page, context or browser has been closed (Erika ${SECRET})`, away],
      [`Execution context was destroyed while showing Erika ${SECRET}`, away],
    ];
    for (const [message, reason] of reasons) {
      const failing = standInPage({
        evaluate: () => Promise.reject(new Error(message)),
        screenshot: () => Promise.reject(message),
      });
      const kept = await pageEvidence(failing.page, undefined, 1, '/tmp/out/p.png', KNOWS, limits);
      expect(kept, message).toMatchObject({ state_error: reason, screenshot_error: reason });
      expect(JSON.stringify(kept)).not.toContain(SECRET);
      expect(JSON.stringify(kept)).not.toContain('Erika');
    }

    // A state that is no state: nothing of it is taken for an address or a heading.
    const strange = await pageEvidence(standInPage({ state: null }).page, undefined, 1, '/tmp/out/p.png', KNOWS);
    expect(strange).toMatchObject({ in_page_url: UNREADABLE_ADDRESS, headings: [], headings_unknown: 0 });
    expect(strange.state_error).toBeNull();
  });
});

test.describe('the name and the status of the test, and the note on stderr', () => {
  const FILE = 'shared/key-pair-new-customer.spec.ts';
  const SOURCE = [
    "test.describe('key pair', () => {",
    "  test('a fresh key pair signs the challenge and opens a new account', async () => {});",
    '  for (const customer of customers) test(`signs in ${customer.name}`, async () => {});',
    '});',
  ].join('\n');
  const TITLE = 'a fresh key pair signs the challenge and opens a new account';

  test('the name keeps the spec file and each title that stands in that file as it is written', () => {
    expect(evidenceTest([FILE, 'key pair', TITLE], FILE, SOURCE)).toBe(`${FILE} > key pair > ${TITLE}`);
    expect(evidenceTest(['', FILE, '', TITLE], FILE, SOURCE)).toBe(`${FILE} > ${TITLE}`);
  });

  test('a title made at run time, with a data text in it, is never written', () => {
    const made = `signs in Erika Mustermann ${SECRET}`;
    expect(evidenceTest([FILE, 'key pair', made], FILE, SOURCE)).toBe(`${FILE} > key pair > ${UNKNOWN_TITLE}`);
    // Without the file to compare with, or with another file than the runner read, nothing of the name is written.
    expect(evidenceTest([FILE, 'key pair', TITLE], FILE, null)).toBe(
      `${UNKNOWN_TITLE} > ${UNKNOWN_TITLE} > ${UNKNOWN_TITLE}`,
    );
    expect(evidenceTest([`erika-${SECRET}.spec.ts`, TITLE], FILE, SOURCE)).toBe(`${UNKNOWN_TITLE} > ${TITLE}`);
    expect(evidenceTest([`erika-${SECRET}.spec.ts`, made], null, SOURCE)).toBe(`${UNKNOWN_TITLE} > ${UNKNOWN_TITLE}`);
    expect(evidenceTest([], null, null)).toBe('');
  });

  test("the status is one of the runner's, and nothing else", () => {
    for (const status of TEST_STATUSES) expect(evidenceStatus(status)).toBe(status);
    expect([...TEST_STATUSES].sort()).toEqual(['failed', 'interrupted', 'passed', 'skipped', 'timedOut']);
    for (const none of [`Erika ${SECRET}`, 'Failed', '', undefined, null, 7, { status: 'failed' }]) {
      expect(evidenceStatus(none)).toBe('unknown');
    }
  });

  test('the note on stderr names a known code of a file system error and nothing of the error or the test', () => {
    for (const code of ERROR_CODES) {
      const error = Object.assign(new Error(`${code}: no room for Erika ${SECRET}`), { code });
      expect(notKeptNote(error)).toBe(`failure-evidence: not kept (${code})\n`);
    }
    const strange = [
      Object.assign(new Error(`Erika ${SECRET}`), { code: `EERIKA` }),
      Object.assign(new Error('x'), { code: `E${SECRET}` }),
      Object.assign(new Error('x'), { code: 7 }),
      new Error(`Erika Mustermann ${SECRET}`),
      `Erika ${SECRET}`,
      null,
      undefined,
    ];
    for (const error of strange) expect(notKeptNote(error)).toBe('failure-evidence: not kept (an error)\n');
  });
});

test.describe('the evidence file and the log lines', () => {
  const entry = (index: number) => ({
    source: 'pushState' as const,
    time: new Date(1_800_000_000_000 + index).toISOString(),
    url: `${APP}/buy`,
    idx: index,
    history_length: index + 1,
    threw: null,
    stack: [`${APP}/static/js/main.0a1b2c3d.js:1:${index}`],
  });
  const evidence = (navigations: number): FailureEvidence => ({
    test: 'key-pair-new-customer.spec.ts > a fresh key pair signs the challenge and opens a new account',
    status: 'failed',
    time: '2027-01-01T18:23:03.000Z',
    pages: [
      {
        page: 1,
        frame_url: `${APP}/buy?feature=${R}`,
        in_page_url: `${APP}/buy?feature=${R}`,
        headings: ['Buy'],
        headings_unknown: 2,
        idx: 3,
        history_length: 4,
        state_error: null,
        screenshot: 'failure-evidence-page-1.png',
        screenshot_error: null,
        navigations: Array.from({ length: navigations }, (_value, index) => entry(index)),
        navigations_dropped: 0,
      },
    ],
  });

  test('the file holds the whole evidence while it fits', () => {
    const whole = evidence(5);
    expect(JSON.parse(fitEvidence(whole))).toEqual(whole);
  });

  test('a file over its limit loses navigations from the middle, counted, and stays within the limit', () => {
    const whole = evidence(MAX_NAVIGATIONS);
    const limit = 16 * 1024;
    const text = fitEvidence(whole, limit);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(limit);
    const fitted = JSON.parse(text) as FailureEvidence;
    const kept = fitted.pages[0].navigations;
    expect(kept.length).toBeLessThan(MAX_NAVIGATIONS);
    expect(kept.length + fitted.pages[0].navigations_dropped).toBe(MAX_NAVIGATIONS);
    // The start and the end of the list stay.
    expect(kept[0]).toEqual(entry(0));
    expect(kept[kept.length - 1]).toEqual(entry(MAX_NAVIGATIONS - 1));
    // The evidence it was made from is unchanged.
    expect(whole.pages[0].navigations).toHaveLength(MAX_NAVIGATIONS);
    expect(whole.pages[0].navigations_dropped).toBe(0);
  });

  test('the log gets a line per navigation and one per page', () => {
    const records = evidenceRecords(evidence(2));
    expect(records).toEqual([
      { type: 'navigation', page: 1, ...entry(0) },
      { type: 'navigation', page: 1, ...entry(1) },
      {
        type: 'failure-evidence',
        page: 1,
        frame_url: `${APP}/buy?feature=${R}`,
        in_page_url: `${APP}/buy?feature=${R}`,
        headings: ['Buy'],
        headings_unknown: 2,
        idx: 3,
        history_length: 4,
        state_error: null,
        screenshot: 'failure-evidence-page-1.png',
        screenshot_error: null,
        navigations_dropped: 0,
        navigations: 2,
        time: '2027-01-01T18:23:03.000Z',
      },
    ]);
  });

  test('a refused answer is a line of its own, and stays in the file', () => {
    const refused = [{ time: '2027-01-01T18:23:02.000Z', reason: 'invalid header' }];
    const kept = { ...evidence(1), fulfils_refused: refused };
    expect(evidenceRecords(kept).pop()).toEqual({ type: 'fulfil-refused', ...refused[0] });
    expect(JSON.parse(fitEvidence(kept)).fulfils_refused).toEqual(refused);
    expect(evidenceRecords(evidence(1)).some((line) => line.type === 'fulfil-refused')).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A stand-in DevTools session: the probe of a page, the processor time of the renderers, and a refused answer
// ---------------------------------------------------------------------------------------------------------------------

const MAIN = `${APP}/static/js/main.0a1b2c3d.js`;

/** A call frame as the debugger reports it, with what the probe must never read: the scopes and their values. */
function frame(functionName: string, scriptId: string, lineNumber: number, columnNumber: number): unknown {
  return {
    callFrameId: `frame-${SECRET}`,
    functionName,
    url: `${APP}/?session=${SECRET}`,
    location: { scriptId, lineNumber, columnNumber },
    scopeChain: [{ type: 'local', object: { description: `Erika ${SECRET}` } }],
    this: { type: 'object', description: `Erika ${SECRET}` },
  };
}

class StandInSession extends EventEmitter {
  sent: string[] = [];
  /** What `Debugger.pause` does: report a stop with these frames, or nothing (a page that runs no script). */
  frames: unknown[] | null = null;
  refuse: string | null = null;
  /** Whether the main thread of the page answers the direct question (`Runtime.evaluate`). */
  threadAnswers = true;
  asked: unknown[] = [];

  send(method: string, params?: unknown): Promise<unknown> {
    this.sent.push(method);
    if (method === this.refuse) return Promise.reject(new Error(`refused ${SECRET}`));
    if (method === 'Runtime.evaluate') {
      this.asked.push(params);
      return this.threadAnswers
        ? Promise.resolve({ result: { type: 'number', value: 1, description: SECRET } })
        : new Promise(() => undefined);
    }
    if (method === 'Debugger.pause' && this.frames) {
      const callFrames = this.frames;
      setTimeout(() => this.emit('Debugger.paused', { reason: 'other', callFrames }), 5);
    }
    return Promise.resolve({});
  }
}

async function probed(): Promise<{ probe: PageProbe; session: StandInSession }> {
  const session = new StandInSession();
  const probe = new PageProbe();
  expect(await probe.start(session)).toBe(true);
  expect(session.sent).toEqual(['Debugger.enable', 'Network.enable']);
  return { probe, session };
}

/** What the browser reports about a request, with the parts the probe must never keep. */
function willBeSent(requestId: string, url: string, method = 'GET', redirectStatus?: number): unknown {
  return {
    requestId,
    request: { url, method, headers: { Authorization: `Bearer ${SECRET}`, Cookie: SECRET }, postData: SECRET },
    initiator: { type: 'script', url: `${APP}/?session=${SECRET}` },
    ...(redirectStatus === undefined
      ? {}
      : { redirectResponse: { status: redirectStatus, headers: { 'set-cookie': SECRET } } }),
  };
}

test.describe('the probe of a page', () => {
  test('lists a request without an end with the events of the browser, and nothing else of them', async () => {
    const { probe, session } = await probed();
    // One that ended, one that failed, one that got its answer but no end, one that was only sent, one redirected.
    session.emit('Network.requestWillBeSent', willBeSent('1', `${APP}/static/js/main.0a1b2c3d.js`));
    session.emit('Network.responseReceived', { requestId: '1', response: { status: 200, headers: { a: SECRET } } });
    session.emit('Network.loadingFinished', { requestId: '1' });
    session.emit('Network.requestWillBeSent', willBeSent('2', `https://api.example/v1/user/${SECRET}`));
    session.emit('Network.loadingFailed', { requestId: '2', errorText: 'net::ERR_ABORTED', canceled: true });
    session.emit(
      'Network.requestWillBeSent',
      willBeSent('3', `https://api.example/v1/kyc/${SECRET}?session=${SECRET}`),
    );
    session.emit('Network.responseReceivedExtraInfo', {
      requestId: '3',
      statusCode: 404,
      headers: { 'set-cookie': SECRET },
    });
    session.emit('Network.responseReceived', { requestId: '3', response: { status: 404, headers: { a: SECRET } } });
    session.emit('Network.requestWillBeSent', willBeSent('4', `https://other.example/${SECRET}.svg`, 'PROPFIND'));
    session.emit('Network.requestWillBeSent', willBeSent('5', `${APP}/buy`, 'POST'));
    session.emit('Network.requestWillBeSent', willBeSent('5', `${APP}/connect?session=${SECRET}`, 'GET', 302));
    session.emit('Network.loadingFailed', { requestId: '6', errorText: `Erika ${SECRET}` });
    // An event about a request that ended, or that nobody saw start, opens nothing.
    session.emit('Network.responseReceivedExtraInfo', { requestId: '1', statusCode: 200 });
    session.emit('Network.responseReceived', { requestId: '9', response: { status: 200 } });

    const { requests, count } = probe.withoutEnd(KNOWS);
    expect(count).toBe(3);
    expect(
      requests.map((request) => [request.method, request.url, request.events.map((e) => [e.event, e.status])]),
    ).toEqual([
      [
        'GET',
        `https://api.example/${R}/kyc/${R}?session=${R}`,
        [
          ['requestWillBeSent', null],
          ['responseReceivedExtraInfo', 404],
          ['responseReceived', 404],
        ],
      ],
      ['OTHER', `${OTHER_ORIGIN}/${R}`, [['requestWillBeSent', null]]],
      [
        'GET',
        `${APP}/connect?session=${R}`,
        [
          ['requestWillBeSent', null],
          ['redirect', 302],
          ['requestWillBeSent', null],
        ],
      ],
    ]);
    for (const request of requests)
      for (const e of request.events) expect(Number.isNaN(Date.parse(e.time))).toBe(false);
    const failed = probe.failedRequests(KNOWS);
    const last = (request: { events: Array<{ event: string; error: string | null }> }) => request.events.slice(-1)[0];
    expect(failed.map((request) => [request.url, last(request).event, last(request).error])).toEqual([
      [`https://api.example/${R}/${R}/${R}`, 'loadingFailed', 'net::ERR_ABORTED'],
    ]);
    expect(JSON.stringify([requests, failed])).not.toContain(SECRET);
    expect(JSON.stringify([requests, failed])).not.toContain('Erika');

    // An error text that is no name of the browser's list leaves the fixed marker.
    session.emit('Network.requestWillBeSent', willBeSent('7', `${APP}/buy`));
    session.emit('Network.loadingFailed', { requestId: '7', errorText: `Erika ${SECRET}` });
    expect(last(probe.failedRequests(KNOWS).slice(-1)[0]).error).toBe(OTHER_ERROR);
  });

  test('writes at most its limit of requests and counts the rest', async () => {
    const { probe, session } = await probed();
    for (let index = 0; index < REQUESTS_WRITTEN + 5; index += 1) {
      session.emit('Network.requestWillBeSent', willBeSent(`r${index}`, `${APP}/buy`));
    }
    const { requests, count } = probe.withoutEnd(KNOWS);
    expect(requests).toHaveLength(REQUESTS_WRITTEN);
    expect(count).toBe(REQUESTS_WRITTEN + 5);
  });

  test('stops the script of the page for its stack and lets it go on', async () => {
    const { probe, session } = await probed();
    session.emit('Debugger.scriptParsed', { scriptId: '7', url: MAIN });
    session.emit('Debugger.scriptParsed', { scriptId: '8', url: `https://other.example/static/js/main.0a1b2c3d.js` });
    session.emit('Debugger.scriptParsed', { scriptId: '9', url: `${APP}/?session=${SECRET}` });
    session.frames = [
      frame('resolveNested', '7', 1, 649104),
      frame(`Erika ${SECRET}`, '7', 1, 12),
      frame('theirs', '8', 4, 2),
      frame('inline', '9', 0, 0),
      frame('unknownScript', '77', 3, 3),
    ];
    const stacks = await probe.stacks(APP, new Set([MAIN]), 2, 200);
    const expected = [
      `${MAIN}:2:649105`,
      `${MAIN}:2:13`,
      `${OTHER_SCRIPT}:5:3`,
      `${OTHER_SCRIPT}:1:1`,
      `${OTHER_SCRIPT}:4:4`,
    ];
    expect(stacks).toEqual([expected, expected]);
    expect(JSON.stringify(stacks)).not.toContain(SECRET);
    expect(session.sent.slice(2)).toEqual(['Debugger.pause', 'Debugger.resume', 'Debugger.pause', 'Debugger.resume']);

    // A script the run did not deliver to the page is no script of the build, whatever its address looks like.
    expect((await probe.stacks(APP, new Set(), 1, 200))[0]?.[0]).toBe(`${OTHER_SCRIPT}:2:649105`);
  });

  test('writes no name of a function, whether computed, set at run time or under an address a script gives itself', async () => {
    const { probe, session } = await probed();
    // Values in the form of an identifier, as a script can put them into the name of a function.
    const computed = 'plantedSecretValue';
    const [viaComputedKey, atRunTime] = [
      { [computed]: () => undefined }[computed],
      Object.defineProperty(() => undefined, 'name', { value: `$${computed}.atRunTime` }),
    ];
    expect([viaComputedKey.name, atRunTime.name]).toEqual([computed, `$${computed}.atRunTime`]);
    session.emit('Debugger.scriptParsed', { scriptId: '7', url: MAIN, hasSourceURL: false });
    // A script made at run time that gives itself the address of the delivered file (`//# sourceURL=`).
    session.emit('Debugger.scriptParsed', { scriptId: '8', url: MAIN, hasSourceURL: true });
    session.frames = [
      frame(viaComputedKey.name, '7', 1, 10),
      frame(atRunTime.name, '7', 2, 20),
      frame(computed, '8', 3, 30),
    ];
    const stacks = await probe.stacks(APP, new Set([MAIN]), 1, 200);
    expect(stacks).toEqual([[`${MAIN}:2:11`, `${MAIN}:3:21`, `${OTHER_SCRIPT}:4:31`]]);
    expect(JSON.stringify(stacks)).not.toContain(computed);
  });

  test('a stop without an answer is no stack, and a stop nobody asked for is resumed', async () => {
    const { probe, session } = await probed();
    const started = Date.now();
    expect(await probe.stacks(APP, new Set([MAIN]), 2, 40)).toEqual([null, null]);
    expect(Date.now() - started).toBeLessThan(2_000);
    // The stop arrives after the limit, or a page stops itself: nobody waits, so the page goes on at once.
    const before = session.sent.length;
    session.emit('Debugger.paused', { reason: 'other', callFrames: [] });
    expect(session.sent.slice(before)).toEqual(['Debugger.resume']);
    // Unless the guard stops the page itself.
    probe.keepPauses();
    session.emit('Debugger.paused', { reason: 'other', callFrames: [] });
    expect(session.sent.slice(before)).toEqual(['Debugger.resume']);
  });

  test('a session that cannot be enabled leaves a probe that knows nothing and never throws', async () => {
    const session = new StandInSession();
    session.refuse = 'Debugger.enable';
    const probe = new PageProbe();
    expect(await probe.start(session)).toBe(false);
    expect(await probe.stacks(APP, new Set([MAIN]), 2, 40)).toEqual([null, null]);
    expect(probe.withoutEnd(KNOWS)).toEqual({ requests: [], count: 0 });
  });

  test('the processor time of the renderers over the sample, the busiest first', async () => {
    const readings = [
      [
        { type: 'browser', id: 1, cpuTime: 5 },
        { type: 'renderer', id: 2, cpuTime: 1.5 },
        { type: 'renderer', id: 3, cpuTime: 0.25 },
      ],
      [
        { type: 'browser', id: 1, cpuTime: 9 },
        { type: 'renderer', id: 2, cpuTime: 1.502 },
        { type: 'renderer', id: 3, cpuTime: 1.23 },
        { type: 'renderer', id: 4, cpuTime: 7 },
      ],
    ];
    const browser = { on: () => undefined, send: () => Promise.resolve({ processInfo: readings.shift() }) };
    expect(await rendererCpu(browser, 20)).toEqual([980, 2]);
    expect(await rendererCpu(undefined, 20)).toBeNull();
    const failing = { on: () => undefined, send: () => Promise.reject(new Error(SECRET)) };
    expect(await rendererCpu(failing, 20)).toBeNull();
  });

  test('a page that does not answer gets its stack and the processor time; an answering page gets neither', async () => {
    const { probe, session } = await probed();
    session.emit('Debugger.scriptParsed', { scriptId: '7', url: MAIN });
    session.emit('Network.requestWillBeSent', willBeSent('3', `https://api.example/v1/kyc/${SECRET}`));
    session.frames = [frame('resolveNested', '7', 1, 649104)];
    const recorder = new NavigationRecorder();
    expect(recorder.delivered(MAIN, 200, 'application/javascript')).toBe(true);
    const cpu = [[{ type: 'renderer', id: 2, cpuTime: 1 }], [{ type: 'renderer', id: 2, cpuTime: 1.03 }]];
    const probes = {
      page: probe,
      browser: () =>
        Promise.resolve({ on: () => undefined, send: () => Promise.resolve({ processInfo: cpu.shift() }) }),
    };
    const limits = { stateMs: 50, screenshotMs: 70, cpuMs: 30, pauseMs: 200, threadMs: 60 };
    const silent = standInPage({ evaluate: () => new Promise(() => undefined) });
    session.threadAnswers = false;
    const evidence = await pageEvidence(silent.page, recorder, 1, '/tmp/out/p.png', KNOWS, limits, probes);
    const stack = [`${MAIN}:2:649105`];
    expect(evidence.state_error).toBe('no answer within 50 ms');
    expect(evidence.silent).toEqual({
      main_thread: 'no answer',
      thread_limit_ms: 60,
      document_waiting: null,
      stacks: [stack, stack, stack],
      renderer_cpu_ms: [30],
      cpu_sample_ms: 30,
    });
    // The direct question came first, before anything stopped the script.
    expect(session.sent.slice(2, 4)).toEqual(['Runtime.evaluate', 'Debugger.pause']);
    expect(evidence.requests_without_end?.map((request) => request.url)).toEqual([`https://api.example/${R}/kyc/${R}`]);
    expect(JSON.stringify(evidence)).not.toContain(SECRET);

    // A page that answers is not stopped, and one that failed for another reason is not either.
    const before = session.sent.length;
    const answering = await pageEvidence(
      standInPage({ state: null }).page,
      recorder,
      1,
      '/tmp/out/p.png',
      KNOWS,
      limits,
      probes,
    );
    const broken = standInPage({ evaluate: () => Promise.reject(new Error('is not a function')) });
    const failed = await pageEvidence(broken.page, recorder, 1, '/tmp/out/p.png', KNOWS, limits, probes);
    expect([answering.silent, failed.silent]).toEqual([undefined, undefined]);
    expect(session.sent.slice(before)).toEqual([]);
    expect(answering.requests_without_end).toHaveLength(1);
  });

  test('a page that waits for its next document is told from a script that does not return', async () => {
    const { probe, session } = await probed();
    const limits = { stateMs: 50, screenshotMs: 70, cpuMs: 20, pauseMs: 40, threadMs: 60 };
    const waiting = standInPage({ evaluate: () => new Promise(() => undefined) });
    // The page started a navigation whose document has not come: the browser holds every question to the page back.
    const address = `${APP}/kyc/${SECRET}`;
    const navigation = { ...(willBeSent('L1', address) as object), type: 'Document', loaderId: 'L1' };
    session.emit('Network.requestWillBeSent', navigation);
    // A document of an earlier navigation that came, and a read that is open: neither is a document waited for.
    session.emit('Network.requestWillBeSent', { ...navigation, requestId: 'L0', loaderId: 'L0' });
    session.emit('Network.loadingFinished', { requestId: 'L0' });
    const read = { ...(willBeSent('5', 'https://api.example/v1/read') as object), type: 'Fetch', loaderId: 'L1' };
    session.emit('Network.requestWillBeSent', read);
    session.threadAnswers = false;
    const held = await pageEvidence(waiting.page, undefined, 1, '/tmp/out/p.png', KNOWS, limits, { page: probe });
    expect(held.silent).toEqual({
      main_thread: 'no answer',
      thread_limit_ms: 60,
      document_waiting: { url: evidenceUrl(address, KNOWS), waiting_ms: expect.any(Number) },
      stacks: [null, null, null],
      renderer_cpu_ms: null,
      cpu_sample_ms: 20,
    });
    expect(held.silent?.document_waiting?.waiting_ms).toBeLessThan(5_000);
    expect(JSON.stringify(held)).not.toContain(SECRET);
    // Once the document came, or the navigation failed, nothing is waited for.
    session.emit('Network.loadingFailed', { requestId: 'L1', errorText: 'net::ERR_TIMED_OUT' });
    expect(probe.documentWaiting(KNOWS)).toBeNull();
    expect(new PageProbe().documentWaiting(KNOWS)).toBeNull();

    // The thread itself answers although Playwright's read did not get through.
    session.threadAnswers = true;
    session.asked.length = 0;
    const evidence = await pageEvidence(waiting.page, undefined, 1, '/tmp/out/p.png', KNOWS, limits, { page: probe });
    expect(evidence.state_error).toBe('no answer within 50 ms');
    expect(evidence.silent).toEqual({
      main_thread: 'answered',
      thread_limit_ms: 60,
      document_waiting: null,
      stacks: [null, null, null],
      renderer_cpu_ms: null,
      cpu_sample_ms: 20,
    });
    // The question is the constant 1 and asks for nothing of the page; of the answer only that it came is kept.
    expect(session.asked).toEqual([{ expression: '1', returnByValue: true }]);
    expect(JSON.stringify(evidence)).not.toContain(SECRET);

    // Each answer has its own word: the thread does not return, the browser refuses the question, nobody could ask.
    session.threadAnswers = false;
    const started = Date.now();
    expect(await probe.mainThread(40)).toBe('no answer');
    expect(Date.now() - started).toBeLessThan(2_000);
    session.refuse = 'Runtime.evaluate';
    expect(await probe.mainThread(40)).toBe('failed');
    expect(await new PageProbe().mainThread(40)).toBe('not asked');
    const unasked = await pageEvidence(waiting.page, undefined, 1, '/tmp/out/p.png', KNOWS, limits, {});
    expect(unasked.silent?.main_thread).toBe('not asked');
  });
});

test.describe('an answer the browser refused', () => {
  test('is one of the fixed reasons, and an answer to a page that went away is none', () => {
    expect(fulfilRefusal(`Protocol error (Fetch.fulfillRequest): Invalid header: x-${SECRET}`)).toBe('invalid header');
    expect(fulfilRefusal('Protocol error (Fetch.fulfillRequest): Invalid InterceptionId.')).toBe('unknown request');
    expect(fulfilRefusal(`Protocol error (Fetch.fulfillRequest): ${SECRET}`)).toBe('other');
    expect(fulfilRefusal('Target page, context or browser has been closed')).toBeNull();
    expect(fulfilRefusal('Protocol error (Fetch.fulfillRequest): Session closed.')).toBeNull();
  });

  test('is kept although the command passes its result and its error on unchanged', async () => {
    class Sessions {
      calls: unknown[][] = [];
      send(method: string, params: unknown): Promise<unknown> {
        this.calls.push([method, params]);
        if (method === 'Fetch.fulfillRequest' && (params as { requestId: string }).requestId === 'refused') {
          return Promise.reject(new Error(`Protocol error (Fetch.fulfillRequest): Invalid header: x-${SECRET}`));
        }
        return Promise.resolve({ method });
      }
    }
    const refused = new RefusedFulfils();
    expect(refused.watched).toBe(false);
    expect(watchFulfils(undefined, refused)).toBe(false);
    expect(watchFulfils({}, refused)).toBe(false);
    expect(refused.watched).toBe(false);
    expect(watchFulfils(Sessions.prototype, refused)).toBe(true);
    // A second call wraps nothing twice.
    expect(watchFulfils(Sessions.prototype, refused)).toBe(true);
    expect(refused.watched).toBe(true);

    const session = new Sessions();
    const from = Date.now();
    await expect(session.send('Fetch.fulfillRequest', { requestId: 'taken' })).resolves.toEqual({
      method: 'Fetch.fulfillRequest',
    });
    await expect(session.send('Fetch.fulfillRequest', { requestId: 'refused' })).rejects.toThrow('Invalid header');
    await expect(session.send('Network.enable', { requestId: 'refused' })).resolves.toEqual({
      method: 'Network.enable',
    });
    expect(session.calls).toHaveLength(3);
    const kept = refused.since(from);
    expect(kept.map((entry) => entry.reason)).toEqual(['invalid header']);
    expect(JSON.stringify(kept)).not.toContain(SECRET);
    expect(refused.since(Date.now() + 60_000)).toEqual([]);

    for (let index = 0; index < MAX_REFUSALS + 10; index += 1) refused.add('Invalid InterceptionId.', from + index);
    expect(refused.since(0)).toHaveLength(MAX_REFUSALS);
  });
});
