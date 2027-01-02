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
 * lines carry the same.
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
  NavigationRecorder,
  notKeptNote,
  OTHER_ERROR,
  OTHER_ORIGIN,
  OTHER_SCRIPT,
  pageEvidence,
  routeWords,
  scriptAddress,
  stackFrames,
  TEST_STATUSES,
  UNKNOWN_TITLE,
  UNREADABLE_ADDRESS,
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

  test("the address of a script is written only for a script file of the app's build on the app's origin", () => {
    // The files the build makes: the entry, the runtime and a chunk by its number, each with its eight hex digits.
    for (const file of ['main.0a1b2c3d.js', 'runtime-main.deadbeef.js', '417.0a1b2c3d.chunk.js', '7.ffffffff.js']) {
      const script = `${APP}/static/js/${file}`;
      expect(BUILD_SCRIPT.test(`/static/js/${file}`), file).toBe(true);
      expect(scriptAddress(script, APP), file).toBe(script);
      expect(scriptAddress(`${script}?token=${SECRET}#${SECRET}`, APP), file).toBe(script);
      // The same file on another origin, also the API's, or with no app of the run known, is no file of the build.
      expect(scriptAddress(`https://api.example/static/js/${file}`, APP), file).toBe(OTHER_SCRIPT);
      expect(scriptAddress(`https://${SECRET}.example/static/js/${file}`, APP), file).toBe(OTHER_SCRIPT);
      expect(scriptAddress(script), file).toBe(OTHER_SCRIPT);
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
    for (const address of planted) expect(scriptAddress(address, APP), address).toBe(OTHER_SCRIPT);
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
    const taken = recorder.fromPage(
      {
        kind: 'pushState',
        href: `${APP}/tx/${SECRET}?feature=Agent&session=${SECRET}#${SECRET}`,
        at: NOW - 5,
        idx: 3,
        length: 4,
        threw: null,
        stack: `Error\n    at History.pushState (<anonymous>:20:17)\n    at push (${APP}/static/js/main.0a1b2c3d.js?v=${SECRET}:1:2345)\n    at ${APP}/static/js/417.deadbeef.chunk.js:9:87`,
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
        stack: [`${APP}/static/js/main.0a1b2c3d.js:1:2345`, `${APP}/static/js/417.deadbeef.chunk.js:9:87`],
      },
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
    const frames = stackFrames(stack, APP);
    // The caller of the history call is the first frame kept; a line without a script address is left out.
    expect(frames).toEqual([
      `${main}:1:100`,
      `${main}:1:200`,
      `${chunk}:9:87`,
      `${OTHER_SCRIPT}:3:4`,
      `${OTHER_SCRIPT}:0:1`,
      `${OTHER_SCRIPT}:1:1`,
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
    const frames = stackFrames(stack, APP);
    expect(frames).toEqual(names.map((_name, index) => `${main}:${index + 1}:7`));
    for (const word of ['Erika', 'erika', 'Mustermann', 'mustermann', 'CH93', 'planted', 'Object']) {
      expect(JSON.stringify(frames), word).not.toContain(word);
    }
    // Line and column are digits only; a frame whose line or column is anything else is no frame.
    const strange = `Error\n  at wrapper (x:1:1)\n  at f (${main}:1e3:7)\n  at f (${main}:12:${SECRET})\n  at f (${main}:12:34)`;
    expect(stackFrames(strange, APP)).toEqual([`${main}:12:34`]);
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
    for (const word of ['Erika', 'Mustermann', SECRET, 'statement', "12'500", 'CH93', '0076', 'Hello', 'someone', 'xxx']) {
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
});
