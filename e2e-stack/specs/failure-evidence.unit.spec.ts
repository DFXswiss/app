/**
 * Unit test of what a failed test of a run on a real environment keeps about its page (fixtures/failure-evidence.ts).
 * It needs no stack, no browser and no page: a stand-in window takes the history recorder, a stand-in page the
 * recording and the reading at the end, so it runs in the project `coverage-gate` with the light checks
 * (playwright.config.ts) as well as in a full run. The same against a real browser: environment-run.spec.ts.
 *
 * Covered: an address keeps origin, path and the harmless parameters only (no value of any other parameter, no bare
 * parameter, no user name, password or fragment, no token in the path); the recorder in the page reports every push,
 * replace and popstate with the address right after it, leaves the page's own call, result and error untouched, stays
 * silent in a frame and survives a missing or failing report function, also as the text the page gets; the recording
 * takes only what it knows from the page, keeps the first and the newest navigations within its limit and counts the
 * rest; the evidence of a page names the address Playwright holds and the one the page reads, also when they differ,
 * its visible headings redacted and cut, and its picture, and says why for a page that is closed or does not answer;
 * the file stays within its limit; and the log lines carry the same.
 */

import { EventEmitter } from 'events';
import { expect, test } from '@playwright/test';
import {
  EVIDENCE_REMOVED,
  evidenceRecords,
  evidenceText,
  evidenceUrl,
  FIRST_NAVIGATIONS,
  fitEvidence,
  HISTORY_BINDING,
  historyRecorderSource,
  installHistoryRecorder,
  MAX_NAVIGATIONS,
  NavigationRecorder,
  pageEvidence,
  stackFrames,
  UNREADABLE_ADDRESS,
  watchNavigations,
  type EvidencePage,
  type FailureEvidence,
  type HistoryWindow,
  type WatchedPage,
} from './fixtures/failure-evidence';

const APP = 'https://app.example';
/** A value that must never reach the evidence. */
const SECRET = 'planted-secret-value';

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
  test('keeps origin, path and the harmless parameters, and only the name of every other one', () => {
    expect(evidenceUrl(`${APP}/buy?feature=Agent`)).toBe(`${APP}/buy?feature=Agent`);
    expect(evidenceUrl(`${APP}/login?lang=en&feature=Agent&route=/buy&mode=wallets`)).toBe(
      `${APP}/login?lang=en&feature=Agent&route=/buy&mode=wallets`,
    );
    expect(evidenceUrl(`${APP}/connect`)).toBe(`${APP}/connect`);
    for (const name of ['session', 'signature', 'address', 'code', 'invite', 'key', 'otp', 'redirect-uri', 'user']) {
      const reduced = evidenceUrl(`${APP}/account?feature=Agent&${name}=${SECRET}`);
      expect(reduced, name).toBe(`${APP}/account?feature=Agent&${name}=${EVIDENCE_REMOVED}`);
    }
  });

  test('drops the value of a harmless parameter that is no short plain word', () => {
    expect(evidenceUrl(`${APP}/buy?feature=${SECRET}%20with%20spaces`)).toBe(`${APP}/buy?feature=${EVIDENCE_REMOVED}`);
    expect(evidenceUrl(`${APP}/buy?feature=${'a'.repeat(65)}`)).toBe(`${APP}/buy?feature=${EVIDENCE_REMOVED}`);
    expect(evidenceUrl(`${APP}/buy?route=https://elsewhere.example/?x=${SECRET}`)).not.toContain(SECRET);
    expect(evidenceUrl(`${APP}/buy?feature=`)).toBe(`${APP}/buy?feature=${EVIDENCE_REMOVED}`);
  });

  test('keeps nothing of a bare parameter, a strange name, a user name, a password or a fragment', () => {
    expect(evidenceUrl(`${APP}/kyc?${SECRET}`)).toBe(`${APP}/kyc?${EVIDENCE_REMOVED}`);
    expect(evidenceUrl(`${APP}/kyc?${SECRET}%20x=1`)).toBe(`${APP}/kyc?${EVIDENCE_REMOVED}=${EVIDENCE_REMOVED}`);
    expect(evidenceUrl(`https://user:${SECRET}@app.example/buy#${SECRET}`)).toBe(`${APP}/buy`);
    expect(evidenceUrl(`${APP}/buy?feature=Agent#session=${SECRET}`)).toBe(`${APP}/buy?feature=Agent`);
    const many = Array.from({ length: 25 }, (_value, index) => `p${index}=${SECRET}`).join('&');
    expect(evidenceUrl(`${APP}/buy?${many}`)).not.toContain(SECRET);
    expect(evidenceUrl(`${APP}/buy?${many}`)).toContain('(5 more)');
  });

  test('takes a token out of the path and cuts a long path', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJhY2NvdW50IjoxfQ.c2lnbmF0dXJl';
    expect(evidenceUrl(`${APP}/mail-login/${jwt}/done`)).toBe(`${APP}/mail-login/${EVIDENCE_REMOVED}/done`);
    expect(evidenceUrl(`${APP}/${'a'.repeat(400)}`)).toBe(`${APP}/${'a'.repeat(299)}(cut)`);
  });

  test('keeps only the scheme of another kind of address and nothing of a text that is none', () => {
    expect(evidenceUrl('about:blank')).toBe('about:blank');
    expect(evidenceUrl(`data:text/html,${SECRET}`)).toBe(`data:${EVIDENCE_REMOVED}`);
    expect(evidenceUrl(`blob:${APP}/${SECRET}`)).toBe(`blob:${EVIDENCE_REMOVED}`);
    expect(evidenceUrl(`javascript:void('${SECRET}')`)).toBe(`javascript:${EVIDENCE_REMOVED}`);
    for (const none of [`not an address ${SECRET}`, '', undefined, null, 7, { href: SECRET }]) {
      expect(evidenceUrl(none)).toBe(UNREADABLE_ADDRESS);
    }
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

  test("takes a report of the page with the page's own time and a reduced address", () => {
    const recorder = new NavigationRecorder();
    const taken = recorder.fromPage(
      {
        kind: 'pushState',
        href: `${APP}/connect?feature=Agent&session=${SECRET}#${SECRET}`,
        at: NOW - 5,
        idx: 3,
        length: 4,
        threw: null,
        stack: `Error\n    at History.pushState (<anonymous>:20:17)\n    at push (${APP}/assets/index-abc.js?v=${SECRET}:1:2345)\n    at ${APP}/assets/buy-def.js:9:87`,
      },
      NOW,
    );
    expect(taken).toBe(true);
    expect(recorder.entries).toEqual([
      {
        source: 'pushState',
        time: new Date(NOW - 5).toISOString(),
        url: `${APP}/connect?feature=Agent&session=${EVIDENCE_REMOVED}`,
        idx: 3,
        history_length: 4,
        threw: null,
        stack: [
          `push ${APP}/assets/index-abc.js?v=${EVIDENCE_REMOVED}:1:2345`,
          `(anonymous) ${APP}/assets/buy-def.js:9:87`,
        ],
      },
    ]);
  });

  test('trusts nothing the page reports: an unknown kind, a wrong time, wrong numbers, a long error name', () => {
    const recorder = new NavigationRecorder();
    for (const none of [null, undefined, 'pushState', 7, {}, { kind: 'framenavigated' }, { kind: 'request' }]) {
      expect(recorder.fromPage(none, NOW)).toBe(false);
    }
    expect(recorder.entries).toEqual([]);
    const strange = { kind: 'popstate', href: { no: 'text' }, at: 12, idx: 'three', length: -1, threw: 'Type:Error!' };
    expect(recorder.fromPage({ ...strange, stack: 9 }, NOW)).toBe(true);
    expect(recorder.entries).toEqual([
      {
        source: 'popstate',
        time: new Date(NOW).toISOString(),
        url: UNREADABLE_ADDRESS,
        idx: null,
        history_length: null,
        threw: 'TypeError',
        stack: null,
      },
    ]);
  });

  test('keeps the frames of a stack without the recorder, each with a reduced script address', () => {
    const stack = [
      'Error',
      '    at History.pushState (<anonymous>:20:17)',
      `    at Object.push (${APP}/assets/index-abc.js:1:100)`,
      `    at completeNavigation (${APP}/assets/index-abc.js?token=${SECRET}:1:200)`,
      '    at eval (eval at evaluate (:234:30), <anonymous>:3:13)',
      `    at async ${APP}/assets/buy-def.js:9:87`,
      ...Array.from({ length: 10 }, (_value, index) => `    at f${index} (${APP}/assets/x.js:${index}:1)`),
    ].join('\n');
    const frames = stackFrames(stack);
    // The caller of the history call is the first frame kept; a line without a script address is left out.
    expect(frames).toEqual([
      `Object.push ${APP}/assets/index-abc.js:1:100`,
      `completeNavigation ${APP}/assets/index-abc.js?token=${EVIDENCE_REMOVED}:1:200`,
      `async ${APP}/assets/buy-def.js:9:87`,
      `f0 ${APP}/assets/x.js:0:1`,
      `f1 ${APP}/assets/x.js:1:1`,
      `f2 ${APP}/assets/x.js:2:1`,
    ]);
    expect(stackFrames('Error\n    at History.pushState (<anonymous>:20:17)')).toEqual([]);
    expect(stackFrames('')).toBeNull();
    expect(stackFrames(undefined)).toBeNull();
  });

  test('records what Playwright reports for the main frame only', () => {
    const page = new EventEmitter();
    const main = { url: () => `${APP}/buy?feature=Agent&code=${SECRET}` };
    const child = { url: () => `${APP}/frame` };
    const watched = Object.assign(page, { mainFrame: () => main }) as unknown as WatchedPage;
    const recorder = watchNavigations(watched);
    page.emit('framenavigated', child);
    page.emit('framenavigated', main);
    expect(recorder.entries.map((entry) => [entry.source, entry.url])).toEqual([
      ['framenavigated', `${APP}/buy?feature=Agent&code=${EVIDENCE_REMOVED}`],
    ]);
    expect(Number.isNaN(Date.parse(recorder.entries[0].time))).toBe(false);
  });

  test('keeps the first and the newest navigations within its limit and counts what it dropped', () => {
    const recorder = new NavigationRecorder();
    const total = MAX_NAVIGATIONS + 40;
    for (let index = 0; index < total; index += 1) recorder.navigated(`${APP}/page/${index}`, NOW + index);
    expect(recorder.entries).toHaveLength(MAX_NAVIGATIONS);
    expect(recorder.dropped).toBe(40);
    const paths = recorder.entries.map((entry) => Number(entry.url.split('/').pop()));
    const first = Array.from({ length: FIRST_NAVIGATIONS }, (_value, index) => index);
    expect(paths.slice(0, FIRST_NAVIGATIONS)).toEqual(first);
    expect(paths[FIRST_NAVIGATIONS]).toBe(FIRST_NAVIGATIONS + 40);
    expect(paths[paths.length - 1]).toBe(total - 1);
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
        headings: ['Connect your wallet', '  Choose a wallet\n to continue  ', ''],
        idx: 3,
        length: 4,
      },
    });
    const evidence = await pageEvidence(page, recorder, 1, '/tmp/out/failure-evidence-page-1.png');
    expect(evidence).toEqual({
      page: 1,
      frame_url: `${APP}/buy?feature=Agent`,
      in_page_url: `${APP}/connect?feature=Agent&session=${EVIDENCE_REMOVED}`,
      headings: ['Connect your wallet', 'Choose a wallet to continue'],
      idx: 3,
      history_length: 4,
      state_error: null,
      screenshot: 'failure-evidence-page-1.png',
      screenshot_error: null,
      navigations: recorder.entries,
      navigations_dropped: 0,
    });
    expect(shots).toEqual(['/tmp/out/failure-evidence-page-1.png']);
  });

  test('redacts and cuts a heading, and keeps at most ten', async () => {
    const headings = [
      `Welcome someone@example.com`,
      `Your IBAN CH93 0076 2011 6238 5295 7`,
      `token=${SECRET}`,
      'x'.repeat(300),
      ...Array.from({ length: 12 }, (_value, index) => `Heading ${index}`),
    ];
    const { page } = standInPage({ state: { href: `${APP}/account`, headings, idx: null, length: 1 } });
    const evidence = await pageEvidence(page, undefined, 1, '/tmp/out/p.png');
    expect(evidence.headings).toHaveLength(10);
    expect(evidence.headings?.slice(0, 4)).toEqual([
      `Welcome ${EVIDENCE_REMOVED}`,
      `Your IBAN ${EVIDENCE_REMOVED}`,
      `token=${EVIDENCE_REMOVED}`,
      `${'x'.repeat(120)}(cut)`,
    ]);
    expect(JSON.stringify(evidence)).not.toContain(SECRET);
    expect(evidenceText('  a\n  b  ')).toBe('a b');
  });

  test('says why for a page that is closed, does not answer or cannot be photographed, and keeps the rest', async () => {
    const recorder = new NavigationRecorder();
    recorder.navigated(`${APP}/buy`);
    const closed = await pageEvidence(standInPage({ closed: true }).page, recorder, 2, '/tmp/out/p.png');
    expect(closed).toMatchObject({
      frame_url: '[the page is closed]',
      in_page_url: null,
      headings: null,
      state_error: 'the page is closed',
      screenshot: null,
      screenshot_error: 'the page is closed',
    });
    expect(closed.navigations).toHaveLength(1);

    const silent = standInPage({
      evaluate: () => new Promise(() => undefined),
      screenshot: () => Promise.reject(new Error(`page.screenshot: Timeout exceeded\n  token=${SECRET}`)),
    });
    const limits = { stateMs: 50, screenshotMs: 50 };
    const started = Date.now();
    const evidence = await pageEvidence(silent.page, recorder, 1, '/tmp/out/p.png', limits);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(evidence).toMatchObject({
      frame_url: `${APP}/buy?feature=Agent`,
      in_page_url: null,
      headings: null,
      state_error: 'reading the page took longer than 50 ms',
      screenshot: null,
      screenshot_error: 'page.screenshot: Timeout exceeded',
    });
    expect(evidence.navigations).toHaveLength(1);

    // A state that is no state: nothing of it is taken for an address or a heading.
    const strange = await pageEvidence(standInPage({ state: null }).page, undefined, 1, '/tmp/out/p.png');
    expect(strange).toMatchObject({ in_page_url: UNREADABLE_ADDRESS, headings: [], state_error: null });
  });
});

test.describe('the evidence file and the log lines', () => {
  const entry = (index: number) => ({
    source: 'pushState' as const,
    time: new Date(1_800_000_000_000 + index).toISOString(),
    url: `${APP}/page/${index}`,
    idx: index,
    history_length: index + 1,
    threw: null,
    stack: [`push ${APP}/assets/index-abc.js:1:${index}`],
  });
  const evidence = (navigations: number): FailureEvidence => ({
    test: 'key-pair-new-customer.spec.ts > a fresh key pair signs the challenge and opens a new account',
    status: 'failed',
    time: '2027-01-01T18:23:03.000Z',
    pages: [
      {
        page: 1,
        frame_url: `${APP}/buy?feature=Agent`,
        in_page_url: `${APP}/buy?feature=Agent`,
        headings: ['Buy'],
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
        frame_url: `${APP}/buy?feature=Agent`,
        in_page_url: `${APP}/buy?feature=Agent`,
        headings: ['Buy'],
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
