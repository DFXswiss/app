/**
 * The browser half of the run mode on a real environment (playwright.environments.config.ts), proven against a local
 * stand-in with a test-only configuration (fixtures/environment-stand-in.ts), never against dev, stg or prd. The
 * half without a browser is test-environments.unit.spec.ts, which the light checks run.
 *
 * Covered, in a child run of specs/environment-checks/browser.check.ts:
 * - the spec cannot switch the guard off (page.route, context.unrouteAll, a CDP session, another browser or a context
 *   without the guard throw);
 * - the page's write, its request to another host, a redirect to an address outside the list (in the first hop, and in
 *   the second hop after an allowed one), its service worker and its WebSocket are blocked before they leave: neither
 *   the stand-in nor the address on no list gets them, and the run fails naming them;
 * - the allowed requests pass and are logged one line each with the times the guard measured (connection, waiting
 *   for the first byte, download, total), also every hop of an allowed redirect, which the guard follows itself, a
 *   request above SLOW_MS marked slow, the query token removed; console errors and warnings are logged;
 * - a blocked error report of the app names what it reports, redacted, without the account or the stack;
 * - the failed test keeps its screenshot, and no trace is recorded.
 * And in a child run of specs/environment-checks/internals.check.ts: Playwright's internals (`_innerFetch`,
 * `_channel`) and unlisted members of the fixtures throw, and the stand-in receives nothing.
 * And in a child run of specs/environment-checks/expect-message.check.ts: a failed expect on a locator keeps
 * Playwright's own message (it writes the locator with String(locator)).
 * And in child runs of specs/environment-checks/answered.check.ts: a read of answeredByGuard (test-only configurations)
 * is answered with an empty 200 and never sent; without the entry it is blocked.
 * And in child runs of specs/environment-checks/page-write.check.ts: a page's POST that the list names is blocked in a run
 * that only reads (as on stg and prd) and never reaches the stand-in, while a run that may write (as on dev) sends it.
 * And in child runs of specs/environment-checks/credential-redirect.check.ts: the guard refuses the redirect of a request
 * that carries a credential, a second server on the list gets nothing, and the run fails with the reason and without the
 * value; the same redirect of a request without a credential is followed.
 * And in child runs of specs/environment-checks/answer-origin.check.ts: the checks of fixtures/master-data.ts and
 * fixtures/test-customer.ts take no answer of another origin, none behind a redirect, and none to a request for the
 * assets without its query.
 * And in a child run of specs/environment-checks/trickle-browser.check.ts: a page read whose answer keeps trickling is
 * ended at the guard's limit for the whole request (a short one, requestLimitMs of the test-only configuration),
 * logged `timed_out` and aborted in the browser, and the stand-in sees its connection closed.
 * And in a child run of specs/environment-checks/cut-script.check.ts: a page script whose answer breaks off in its body
 * is failed by the guard's own client, logged `failed` with Node's error code, when the guard took it, how long it ran
 * and how many bytes had arrived, and the browser reports the abort as net::ERR_FAILED.
 * And in a child run of specs/environment-checks/failure-evidence.check.ts: a failed test keeps the navigations of its
 * page's main frame (as Playwright reports them and as the page reports its own history calls and popstate), the address
 * the page reads itself, its headings and a picture, in its log and in its evidence file, with no text that can be
 * data: a heading only when it is a fixed text of the app, of an address only the fixed route segments and the known
 * parameter names, never a title; a passed test keeps nothing (fixtures/failure-evidence.ts).
 * And in a child run of specs/environment-checks/challenge-redirect.check.ts: a company challenge the guard received
 * through any redirect, also a round trip A -> B -> A back to the address asked, carries the final address in the
 * guard's header, and the test wallet gives it no signature, while the same challenge answered directly is signed, also
 * when the server planted the guard's header itself (the guard removes it).
 * And the run's wallet (fixture `runWallet`): its rules on their own (fixtures/run-wallet.ts: the registration budget
 * of the 5-minute slots, the marker decision, the texts of a refused wallet-api call), and in child runs of
 * specs/environment-checks/run-wallet.check.ts against a stand-in wallet (startWalletStandIn below): one registration
 * and one opening for all tests of a run, the wallet brought back to its desk inside the app, every request and console
 * line of the shared page in the log of the test that ran when it ended (between two tests: the next test, after the
 * last: the end of the worker), each once, a live-update stream open beyond the guard's limit that holds no test and
 * fails nothing, and no request in flight counted unchecked; a refused register/finish fails the creating test at once with method,
 * path, status, code and Retry-After, and the next worker creates no second wallet; a run of an odd slot creates none.
 *
 * Needs a browser (Chromium), no stack, no database and no API: it runs in the chromium project with the other specs.
 * Owns no route. What the test plants: nothing.
 */

import { spawn } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { expect, test } from '@playwright/test';
import {
  runStandIn,
  STAND_IN_ACCOUNT_ID,
  STAND_IN_COMMIT,
  STAND_IN_SECRET,
  standInReads,
  startStandIn,
  type ListSource,
  type StandIn,
} from './fixtures/environment-stand-in';
import { EVIDENCE_FILE, type FailureEvidence } from './fixtures/failure-evidence';
import {
  budgetSkipReason,
  creationCall,
  failedCreationCall,
  markerDecision,
  parseRunWalletMarker,
  readMarkerFile,
  RouteWatch,
  refusedCreationCall,
  RUN_STARTED_AT_ENV,
  runStartedAt,
  untilRouted,
  WALLET_SLOT_MS,
  walletSlotOpen,
  type RunWalletMarker,
} from './fixtures/run-wallet';
import { HELD_REASON, heldRecord, REQUEST_KEYS, type AllowedRequest } from './fixtures/test-environments';

function pathsBelow(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? pathsBelow(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
}

function filesBelow(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? filesBelow(path.join(dir, entry.name)) : [entry.name]));
}

test.describe('Run mode in the browser (local stand-in)', () => {
  let standIn: StandIn;

  test.beforeAll(async () => {
    standIn = await startStandIn();
  });

  test.afterAll(async () => {
    await standIn.close();
  });

  test('blocks what is not on the list, logs every request and keeps the screenshot of the failure', async () => {
    test.setTimeout(180_000);
    const result = await runStandIn({ standIn, specs: { 'browser.check.ts': true } });

    // The page itself saw every refused request refused (the check's own assertion passed) ...
    const testLine = result.lines.find((line) => line.type === 'test');
    expect(String(testLine?.error), result.stderr).toContain('The request guard of stand-in stopped requests');
    // ... and the run failed on them, naming each.
    expect(result.status, result.stderr).toBe(1);
    const run = result.lines.find((line) => line.type === 'run');
    expect(run?.result).toBe('failed');
    const problems = (run?.problems as string[]).join('\n');
    const outside = standIn.outside.url;
    expect(problems).toContain(`blocked POST ${standIn.url}/v1/write`);
    // A blocked error report of the app names what it reports: type, message, route and build, the message redacted
    // (mail address and token taken out); never the account or the stack.
    const report = (run?.problems as string[]).find((problem) =>
      problem.startsWith(`blocked POST ${standIn.url}/v1/log/clientError: `),
    );
    expect(report).toContain(
      '; the app reported StandInError on /swap (build stand-in-build): stand-in failure for [removed] token=[removed]',
    );
    // The account in no problem of the run at all. Its ten digits are in no address: a port has at most five.
    expect(report).not.toContain(String(STAND_IN_ACCOUNT_ID));
    expect(problems).not.toContain(String(STAND_IN_ACCOUNT_ID));
    expect(report).not.toContain('stand-in stack line');
    expect(report).not.toContain('example.com');
    expect(standIn.hits).not.toContain('POST /v1/log/clientError');
    expect(problems).toContain(`blocked GET ${outside}/elsewhere`);
    expect(problems).toContain(`blocked GET ${outside}/second-context`);
    // A redirect out of the list in the first hop, and in the second hop after an allowed one: the guard read each
    // Location itself and sent no request to it.
    expect(problems).toContain(
      `redirect 1 of GET ${standIn.url}/redirect-out, from ${standIn.url}/redirect-out to GET ${outside}/outside, which is not in the allowed requests`,
    );
    expect(problems).toContain(
      `redirect 2 of GET ${standIn.url}/redirect-two, from ${standIn.url}/redirect-out to GET ${outside}/outside, which is not in the allowed requests`,
    );
    expect(problems).toContain('WebSocket');
    // Ten redirects are followed to their answer; the eleventh is not sent.
    expect(problems).toContain(`redirect 11 of GET ${standIn.url}/redirect-n/11: more than 10 redirects`);
    expect(problems).not.toContain(`of GET ${standIn.url}/redirect-n/10:`);
    expect(standIn.hits.filter((hit) => hit === 'GET /redirect-n/0')).toEqual(['GET /redirect-n/0']);
    expect(standIn.hits.filter((hit) => hit.startsWith('GET /redirect-n/')).length, 'n/10 to n/0, n/11 to n/1').toBe(
      22,
    );

    // Nothing blocked reached the stand-in, and nothing at all reached the address on no list.
    for (const hit of ['POST /v1/write', 'GET /sw.js', 'GET /ws']) expect(standIn.hits).not.toContain(hit);
    expect(standIn.outside.hits, 'requests that reached the address on no list').toEqual([]);
    expect(standIn.hits).toEqual(
      expect.arrayContaining([
        'GET /',
        'GET /v1/read',
        'GET /v1/slow',
        'GET /redirect-in',
        'GET /redirect-out',
        'GET /redirect-chain',
        'GET /redirect-two',
      ]),
    );

    const requests = result.lines.filter((line) => line.type === 'request' && line.source === 'browser');
    for (const request of requests) expect(Object.keys(request)).toEqual(['run', 'test', ...REQUEST_KEYS]);
    const byPath = (pathname: string, timing: string): Record<string, unknown> | undefined =>
      requests.find((line) => new URL(String(line.url)).pathname === pathname && line.timing === timing);

    const page = byPath('/', 'guard');
    expect(page).toMatchObject({ method: 'GET', status: 200, outcome: 'finished' });
    for (const key of ['wait_ms', 'download_ms', 'total_ms', 'size']) expect(typeof page?.[key], key).toBe('number');
    expect(typeof page?.start).toBe('string');
    // The guard's client keeps its connections to a host open (CONNECTIONS_PER_HOST): a read on a new connection has
    // its connect time, one on a kept connection opened none and has null; the stand-in's reads used both.
    const reads = requests.filter((line) => line.timing === 'guard' && line.method === 'GET');
    for (const read of reads) expect(['number', 'object'], String(read.url)).toContain(typeof read.connect_ms);
    expect(
      reads.filter((line) => typeof line.connect_ms === 'number').length,
      'reads on a new connection',
    ).toBeGreaterThan(0);
    expect(reads.filter((line) => line.connect_ms === null).length, 'reads on a kept connection').toBeGreaterThan(0);

    // The page's own read, with its token removed (the images' redirects end at /v1/read too, in any order).
    expect(
      requests
        .filter((line) => line.timing === 'guard' && String(line.url).includes('/v1/read?'))
        .map((line) => line.url),
    ).toEqual([`${standIn.url}/v1/read?token=%5Bremoved%5D&lang=en`]);
    expect(byPath('/v1/slow', 'guard')?.slow).toBe(true);
    // Every hop of an allowed redirect is sent and measured by the guard; the browser sends none of them itself.
    expect(requests.filter((line) => line.timing === 'browser')).toEqual([]);
    expect(byPath('/redirect-chain', 'guard')).toMatchObject({
      status: 301,
      outcome: 'finished',
      reason: `redirect to ${standIn.url}/redirect-in, followed by the guard`,
    });
    expect(byPath('/redirect-in', 'guard')).toMatchObject({ status: 302, outcome: 'finished' });
    for (const key of ['wait_ms', 'download_ms', 'total_ms'])
      expect(typeof byPath('/redirect-in', 'guard')?.[key], key).toBe('number');
    expect(
      requests.filter((line) => new URL(String(line.url)).pathname === '/v1/read' && line.status === 200).length,
      'the final answers of /redirect-in and /redirect-chain, and the page read',
    ).toBeGreaterThanOrEqual(3);
    // The blocked hop is logged with its answer, the request to the address on no list never.
    expect(
      requests.find((line) => new URL(String(line.url)).pathname === '/redirect-out' && line.outcome === 'blocked'),
    ).toMatchObject({ status: 302, timing: 'guard' });
    expect(requests.filter((line) => String(line.url).startsWith(`${outside}/outside`))).toEqual([]);
    expect(requests.find((line) => String(line.url).startsWith(`${outside}/elsewhere`))).toMatchObject({
      outcome: 'blocked',
      timing: 'none',
    });
    expect(requests.find((line) => String(line.url).startsWith('ws://'))).toMatchObject({ outcome: 'blocked' });

    const consoleLines = result.lines.filter((line) => line.type === 'console');
    expect(consoleLines.map((line) => line.level)).toEqual(expect.arrayContaining(['error', 'warning']));
    // The page error, which the guard logs as `Error: <message>`, keeps no secret: everything from its first sensitive
    // name on is removed.
    expect(consoleLines.map((line) => line.text)).toContain('Error: stand-in page error otp=[removed]');
    expect(result.stdout).not.toContain(STAND_IN_SECRET);

    // The failed test keeps its screenshot; no trace is recorded.
    const kept = filesBelow(result.outputDir);
    expect(kept, `kept in ${result.outputDir}`).not.toContain('trace.zip');
    expect(
      kept.some((file) => file.endsWith('.png')),
      `a screenshot in ${result.outputDir}`,
    ).toBe(true);
    // No network log of Chromium: the guard answers every request from Node, so the browser's own log never sees why a
    // request failed; the guard's line says it (unansweredRecord).
    expect(
      kept.some((file) => file.startsWith('netlog-')),
      `no network log in ${result.outputDir}`,
    ).toBe(false);
  });

  test('a read of answeredByGuard is answered with an empty 200 and never sent, and the log names it', async () => {
    test.setTimeout(180_000);
    const outsideHost = new URL(standIn.outside.url).host;
    standIn.outside.hits.length = 0;
    const result = await runStandIn({
      standIn,
      specs: { 'answered.check.ts': true },
      answered: [{ method: 'GET', host: outsideHost, path: '/answered', why: 'a read the stand-in has no route to' }],
    });
    const run = result.lines.find((line) => line.type === 'run');
    expect(run?.problems, result.stderr).toEqual([]);
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(0);
    expect(standIn.outside.hits, 'nothing reached the outside server').toEqual([]);
    expect(
      result.lines.filter((line) => line.type === 'request' && line.url === `${standIn.outside.url}/answered`),
    ).toEqual([
      expect.objectContaining({
        source: 'browser',
        method: 'GET',
        status: 200,
        outcome: 'finished',
        reason: expect.stringContaining('answered by the guard'),
      }),
    ]);

    // Without the entry the same read is blocked, and the run fails.
    const blocked = await runStandIn({ standIn, specs: { 'answered.check.ts': true } });
    expect(blocked.status, blocked.stderr).toBe(1);
    expect(standIn.outside.hits).toEqual([]);
  });

  test('a page cannot send a write of the list in a run that only reads, and can in one that may write', async () => {
    test.setTimeout(180_000);
    const allowed: AllowedRequest[] = [
      { method: 'GET', host: standIn.host, path: '/v1/read', why: 'a read' },
      { method: 'GET', host: standIn.host, path: '/version.json', why: 'the app version' },
      { method: 'GET', host: standIn.host, path: '/version', why: 'the API version' },
      { method: 'POST', host: standIn.host, path: '/v1/auth/signIn', why: 'the sign-in' },
    ];
    const run = (readsOnly: boolean, answer: string) =>
      runStandIn({
        standIn,
        specs: { 'page-write.check.ts': true },
        allowed,
        readsOnly,
        env: { E2E_STAND_IN_EXPECTED_ANSWER: answer },
      });
    const writes = (): string[] => standIn.hits.filter((hit) => hit.startsWith('POST '));

    // As on stg and prd: the list names the sign-in, and the page's POST of it never leaves.
    standIn.hits.length = 0;
    const reads = await run(true, 'no answer');
    expect(writes(), 'writes the stand-in received').toEqual([]);
    expect(reads.status, reads.stderr).toBe(1);
    const problem =
      `blocked POST ${standIn.url}/v1/auth/signIn, a write, and a run on stand-in sends reads only: the one write its ` +
      'list may name is the claimed sign-in of the test customer, never one of a page or of another request';
    const error = String(reads.lines.find((line) => line.type === 'test')?.error);
    expect(error).toContain(problem);
    expect(error, "the check's own assertion passed").not.toContain('expect(');
    expect(reads.lines.filter((line) => line.type === 'request' && line.method === 'POST')).toEqual([
      expect.objectContaining({ source: 'browser', outcome: 'blocked', status: null, timing: 'none' }),
    ]);

    // As on dev: the list alone decides.
    const writing = await run(false, 'answered 201');
    expect(writing.status, `${writing.stderr}\n${writing.stdout}`).toBe(0);
    expect(writes()).toEqual(['POST /v1/auth/signIn']);
  });

  test('a redirect of a request that carries a credential is refused, and one without is followed', async () => {
    test.setTimeout(240_000);
    const outsideHost = new URL(standIn.outside.url).host;
    const allowed: AllowedRequest[] = [
      { method: 'GET', host: standIn.host, path: '/v1/read', why: 'a read' },
      { method: 'GET', host: standIn.host, path: '/redirect-out', why: 'a redirect to the second server' },
      { method: 'GET', host: outsideHost, path: '/outside', why: 'the second server, which this list names' },
      { method: 'GET', host: standIn.host, path: '/version.json', why: 'the app version' },
      { method: 'GET', host: standIn.host, path: '/version', why: 'the API version' },
    ];
    const run = (answer: string, credential?: string) => {
      standIn.hits.length = 0;
      standIn.outside.hits.length = 0;
      return runStandIn({
        standIn,
        specs: { 'credential-redirect.check.ts': true },
        allowed,
        env: {
          E2E_STAND_IN_EXPECTED_ANSWER: answer,
          E2E_STAND_IN_CREDENTIAL: credential,
          E2E_STAND_IN_CREDENTIAL_VALUE: STAND_IN_SECRET,
        },
      });
    };

    for (const name of ['x-kyc-code', 'Authorization']) {
      const refused = await run('no answer', name);
      // The first server answered its redirect, and the second one, although the list names it, got nothing.
      expect(standIn.hits, name).toContain('GET /redirect-out');
      expect(standIn.outside.hits, `${name}: requests the second server received`).toEqual([]);
      expect(refused.status, refused.stderr).toBe(1);
      const reason =
        `answered with a redirect (status 302), and the request carries a credential (${name.toLowerCase()}): the ` +
        'guard refuses every redirect of such a request and sent nothing further';
      const error = String(refused.lines.find((line) => line.type === 'test')?.error);
      expect(error).toContain(`blocked GET ${standIn.url}/redirect-out, ${reason}`);
      expect(error, "the check's own assertion passed").not.toContain('expect(');
      expect(
        refused.lines.filter((line) => line.type === 'request' && String(line.url).includes('/redirect-out')),
      ).toEqual([expect.objectContaining({ source: 'browser', status: 302, outcome: 'blocked', reason })]);
      // Neither the log nor the output of the run holds the value or the address the redirect named.
      for (const text of [refused.stdout, refused.stderr]) {
        expect(text).not.toContain(STAND_IN_SECRET);
        // The second server's own address: a longer port that only begins with its digits is another address.
        expect(text).not.toMatch(new RegExp(`${outsideHost.replace(/\./g, '\\.')}(?!\\d)`));
      }
    }

    const followed = await run('outside');
    expect(followed.lines.find((line) => line.type === 'run')?.problems, followed.stderr).toEqual([]);
    expect(followed.status, `${followed.stderr}\n${followed.stdout}`).toBe(0);
    expect(standIn.outside.hits).toEqual(['GET /outside']);
  });

  test('the checks of the live tests take an answer only from the tested API, directly, and to a request with its query', async () => {
    test.setTimeout(300_000);
    const allowed: AllowedRequest[] = [
      ...['/buy', '/robots.txt', '/v1/fiat', '/v1/asset', '/moved/*', '/version.json', '/version'].map((pathname) => ({
        method: 'GET',
        host: standIn.host,
        path: pathname,
        why: 'the buy page and its lists',
      })),
      ...['/v1/fiat', '/v1/asset'].map((pathname) => ({
        method: 'GET',
        host: new URL(standIn.outside.url).host,
        path: pathname,
        why: 'the lists at the second server, which is not the tested API',
      })),
    ];
    const cases: { lists: ListSource; reason?: string; assetReason?: string }[] = [
      { lists: 'direct' },
      { lists: 'outside', reason: 'an answer of the tested API' },
      { lists: 'redirected', reason: 'an answer through a redirect' },
      { lists: 'without-query', assetReason: "the app's request carries includePrivate=true" },
    ];
    try {
      for (const { lists, reason, assetReason } of cases) {
        standIn.lists = lists;
        const result = await runStandIn({
          standIn,
          specs: { 'answer-origin.check.ts': true },
          allowed,
          env: { E2E_STAND_IN_LISTS_REASON: reason, E2E_STAND_IN_ASSET_REASON: assetReason },
        });
        // The check's own assertions passed, and the guard stopped nothing: every address is on the list of the run.
        const tests = result.lines.filter((line) => line.type === 'test');
        expect(
          tests.map((line) => [line.result, line.error]),
          `${lists}\n${result.stderr}`,
        ).toEqual([
          ['passed', null],
          ['passed', null],
        ]);
        expect(result.lines.find((line) => line.type === 'run')?.problems, lists).toEqual([]);
        expect(result.status, lists).toBe(0);
      }
    } finally {
      standIn.lists = undefined;
    }
  });

  test('a page read whose answer keeps trickling is ended at the limit, logged timed_out and aborted in the browser', async () => {
    test.setTimeout(180_000);
    standIn.hits.length = 0;
    // /v1/trickle sends a byte every 100 ms; the guard's client waits 1000 ms here instead of its own 30 s.
    const result = await runStandIn({ standIn, specs: { 'trickle-browser.check.ts': true }, requestLimitMs: 1000 });
    // The page's fetch failed (the check's own assertion), and nothing else went wrong.
    expect(
      result.lines.find((line) => line.type === 'test'),
      result.stderr,
    ).toMatchObject({ result: 'passed' });
    expect(result.lines.find((line) => line.type === 'run')?.problems, result.stderr).toEqual([]);
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(0);
    expect(result.lines.filter((line) => line.type === 'request' && String(line.url).includes('/v1/trickle'))).toEqual([
      expect.objectContaining({
        source: 'browser',
        method: 'GET',
        url: `${standIn.url}/v1/trickle`,
        status: 200,
        timing: 'total-only',
        outcome: 'timed_out',
        reason: expect.stringMatching(
          /^no complete answer within 1000 ms; the guard took it at \S+ and failed it after \d+ ms: connection open, request sent, answer 200 had begun, \d+ bytes of its body had arrived$/,
        ),
      }),
    ]);
    // Sent once, and the guard closed the connection: the stand-in saw it end.
    await expect
      .poll(() => standIn.hits.filter((hit) => hit.endsWith(' /v1/trickle')))
      .toEqual(['GET /v1/trickle', 'CLOSED /v1/trickle']);
  });

  test('a page script whose answer breaks off is failed by the guard, and its line names the error, its code and how far it got', async () => {
    test.setTimeout(180_000);
    standIn.hits.length = 0;
    const result = await runStandIn({ standIn, specs: { 'cut-script.check.ts': true } });
    // The script's load failed (the check's own assertion), and nothing else went wrong.
    expect(
      result.lines.find((line) => line.type === 'test'),
      result.stderr,
    ).toMatchObject({ result: 'passed' });
    expect(result.lines.find((line) => line.type === 'run')?.problems, result.stderr).toEqual([]);
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(0);
    // The guard's own client lost the connection in the body; the line says so with Node's code, when the guard took
    // the request and how long it ran, and that 10 of the 1000 bytes had arrived.
    const lines = result.lines.filter((line) => line.type === 'request' && line.url === `${standIn.url}/v1/cut`);
    expect(lines).toEqual([
      expect.objectContaining({
        source: 'browser',
        method: 'GET',
        status: 200,
        size: 10,
        timing: 'total-only',
        outcome: 'failed',
        reason: expect.stringMatching(
          /\(code ECONNRESET(, syscall \w+)?\); the guard took it at \S+ and failed it after \d+ ms: connection open, request sent, answer 200 had begun, 10 bytes of its body had arrived$/,
        ),
      }),
    ]);
    expect(lines[0]?.start).toEqual(expect.any(String));
    expect(lines[0]?.total_ms).toEqual(expect.any(Number));
    // The browser reports the guard's abort `failed` as net::ERR_FAILED, as the script on dev did.
    expect(
      result.lines.filter((line) => line.type === 'console' && String(line.text).includes('net::ERR_FAILED')).length,
    ).toBeGreaterThanOrEqual(1);
  });

  test('a failed test keeps its navigations, its own address, its headings and a picture; a passed one keeps nothing', async () => {
    test.setTimeout(180_000);
    const result = await runStandIn({
      standIn,
      specs: { 'failure-evidence.check.ts': true },
      allowed: [
        ...standInReads(standIn.host),
        { method: 'GET', host: standIn.host, path: '/static/js/*', why: 'the script files of the stand-in build' },
      ],
    });
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(1);
    const FAILED = 'a failed test keeps where its page went and what it showed';
    const PASSED = 'a passed test keeps nothing';
    expect(result.lines.filter((line) => line.type === 'test').map((line) => [testName(line), line.result])).toEqual([
      [FAILED, 'failed'],
      [PASSED, 'passed'],
    ]);
    // The failure is the check's own; the guard and the evidence added none.
    expect(result.lines.find((line) => line.type === 'run')?.problems, result.stderr).toEqual([]);

    // One evidence file, in the output directory of the failed test, with its picture beside it.
    const files = pathsBelow(result.outputDir);
    const evidenceFiles = files.filter((file) => path.basename(file) === EVIDENCE_FILE);
    expect(evidenceFiles, `evidence files in ${result.outputDir}`).toHaveLength(1);
    const text = fs.readFileSync(evidenceFiles[0], 'utf8');
    const evidence = JSON.parse(text) as FailureEvidence;
    expect(evidence.status).toBe('failed');
    // The name of the test: its spec file and its title, both as the file has them.
    expect(evidence.test).toMatch(/^[\w/.-]*failure-evidence\.check\.ts > /);
    expect(evidence.test.split(' > ').pop()).toBe(FAILED);
    expect(evidence.pages).toHaveLength(1);
    const [page] = evidence.pages;
    // The address the page ended on: the page's own reading and Playwright's agree. An address keeps the origin of the
    // run, the fixed route segments of the app and the parameter names the app knows, and no value but a language
    // and a route: the path of the read, the name `token` and every value of `feature` are gone.
    const first = `${standIn.url}/[removed]/[removed]?[removed]=[removed]&feature=[removed]`;
    const ended = `${standIn.url}/connect?feature=[removed]&first-name=[removed]&[removed]=[removed]`;
    expect(page).toMatchObject({
      page: 1,
      frame_url: ended,
      in_page_url: ended,
      idx: 0,
      // The heading that is a fixed text of the app's translation files is written; the two that are data (a name, a
      // file name) are counted, and the hidden one is none.
      headings: ['Continue'],
      headings_unknown: 2,
      state_error: null,
      screenshot: 'failure-evidence-page-1.png',
      screenshot_error: null,
      navigations_dropped: 0,
    });
    expect(fs.statSync(path.join(path.dirname(evidenceFiles[0]), 'failure-evidence-page-1.png')).size).toBeGreaterThan(
      0,
    );
    // What the page reported itself, in its order: each call with the address it left the page on; the value of the
    // route in the pushed path, its session and its fragment are gone, and the fixed segments around it stay.
    const pushed = `${standIn.url}/tx/[removed]/assign?feature=[removed]&session=[removed]`;
    const replaced = `${standIn.url}/buy?feature=[removed]&route=/wallet/receive&lang=de`;
    expect(
      page.navigations
        .filter((entry) => entry.source !== 'framenavigated')
        .map((entry) => [entry.source, entry.url, entry.idx, entry.threw]),
    ).toEqual([
      ['pushState', pushed, 1, null],
      ['replaceState', replaced, 1, null],
      ['popstate', first, null, null],
      ['replaceState', ended, 0, null],
    ]);
    // The frames that made each call: the push came from a script file the app's origin delivered to the page as a
    // script in this run, so its address is written; the replace came from an address of the same form that was
    // answered as a page, so only the marker stands there. The frames of the test's own script have no address.
    const calls = page.navigations.filter((entry) => entry.source === 'pushState' || entry.source === 'replaceState');
    expect(calls[0].stack).toEqual([
      expect.stringMatching(
        new RegExp(`^${standIn.url.replace(/\./g, '\\.')}/static/js/main\\.0a1b2c3d\\.js:\\d+:\\d+$`),
      ),
    ]);
    expect(calls[1].stack).toEqual([expect.stringMatching(/^\[other script\]:\d+:\d+$/)]);
    expect(text).not.toContain('7.0a1b2c3d.chunk.js');
    // What Playwright saw from outside: the load and each move inside the document.
    expect(page.navigations.filter((entry) => entry.source === 'framenavigated').map((entry) => entry.url)).toEqual([
      first,
      pushed,
      replaced,
      first,
      ended,
    ]);
    for (const entry of page.navigations) expect(Number.isNaN(Date.parse(entry.time)), entry.time).toBe(false);

    // The log of the failed test carries the same: a line per navigation and one for the page.
    const navigationLines = result.lines.filter((line) => line.type === 'navigation');
    expect(navigationLines.map((line) => [testName(line), line.page, line.source, line.url])).toEqual(
      page.navigations.map((entry) => [FAILED, 1, entry.source, entry.url]),
    );
    expect(result.lines.filter((line) => line.type === 'failure-evidence')).toEqual([
      expect.objectContaining({
        page: 1,
        frame_url: ended,
        in_page_url: ended,
        headings: ['Continue'],
        headings_unknown: 2,
        screenshot: 'failure-evidence-page-1.png',
        navigations: page.navigations.length,
      }),
    ]);

    // No data text of the page reached the log or the evidence file: not the planted value of the addresses, of the
    // heading and of the title, not the name and the file name the page showed as headings, not the title, and not
    // the hidden heading.
    for (const kept of [text, result.stdout, result.stderr]) {
      const dataTexts = ['evidence-planted-value', 'Erika', 'Mustermann', 'statement-2027', 'Statement of'];
      for (const data of [...dataTexts, 'Hidden heading']) expect(kept, data).not.toContain(data);
    }
  });

  test('a failed test whose page no longer answers keeps the stack of its script, the processor time and the read without an end', async () => {
    test.setTimeout(180_000);
    const result = await runStandIn({
      standIn,
      specs: { 'silent-page.check.ts': true },
      allowed: [
        ...standInReads(standIn.host),
        { method: 'GET', host: standIn.host, path: '/static/js/*', why: 'the script files of the stand-in build' },
      ],
    });
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(1);
    const evidenceFiles = pathsBelow(result.outputDir).filter((file) => path.basename(file) === EVIDENCE_FILE);
    expect(evidenceFiles, `evidence files in ${result.outputDir}`).toHaveLength(1);
    const evidence = JSON.parse(fs.readFileSync(evidenceFiles[0], 'utf8')) as FailureEvidence;
    expect(evidence.pages).toHaveLength(1);
    const [page] = evidence.pages;
    // The page gave no answer, so nothing could be read in it.
    expect(page).toMatchObject({ state_error: 'no answer within 3000 ms', in_page_url: null, headings: null });
    // Each stop of its script found it in the function that never returns: the script file of the build the run
    // delivered and the function's line there, never its name.
    const spinning = new RegExp(`^${standIn.url.replace(/\./g, '\\.')}/static/js/main\\.0a1b2c3d\\.js:2:\\d+$`);
    // Asked directly, its main thread did not return either: the page does not merely wait for a document.
    expect(page.silent).toMatchObject({ main_thread: 'no answer', thread_limit_ms: 2000, document_waiting: null });
    expect(page.silent?.stacks).toHaveLength(3);
    for (const stack of page.silent?.stacks ?? []) expect(stack?.[0], JSON.stringify(stack)).toMatch(spinning);
    // Its renderer computes: most of the measured second is processor time.
    expect(page.silent?.cpu_sample_ms).toBe(1000);
    expect(page.silent?.renderer_cpu_ms?.[0], JSON.stringify(page.silent)).toBeGreaterThan(300);
    // The read the page started and never took the answer of: the browser reported its start and no end.
    const read = `${standIn.url}/[removed]/[removed]?feature=[removed]`;
    const open = (page.requests_without_end ?? []).filter((request) => request.url === read);
    expect(open, JSON.stringify(page.requests_without_end)).toHaveLength(1);
    expect(open[0].method).toBe('GET');
    expect(open[0].events[0].event).toBe('requestWillBeSent');
    expect(open[0].events.map((event) => event.event)).not.toContain('loadingFinished');
    // The guard answered every request and the browser refused none; the refusals were watched.
    expect(evidence.fulfils_refused).toBeUndefined();
    expect(evidence.fulfils_unwatched).toBeUndefined();
    // The log carries the same on the page's line.
    const line = result.lines.find((entry) => entry.type === 'failure-evidence');
    expect(line?.silent).toEqual(page.silent);
  });

  test('the watch of tools/page-freeze stops only the renderer of the silent page and writes no name and no value', async () => {
    test.setTimeout(180_000);
    test.skip(process.platform !== 'linux', 'the watch reads /proc');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'page-freeze-'));
    const planted = 'planted-secret-value';
    // A native debugger of this test: it notes how it was called and prints frames with arguments and values.
    const calls = path.join(dir, 'gdb-calls.txt');
    const output = [
      'Thread 2 (Thread 0x7f01 (LWP 12) "Compositor"):',
      `#0  0x00007f02 in v8::internal::(anonymous namespace)::Invoke (isolate=0x1, text="${planted}") at a.cc:1`,
      `#1  0x00007f03 in ?? () from /tmp/${planted}.so`,
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'gdb'), `#!/bin/sh\necho "$@" >> '${calls}'\ncat <<'EOF'\n${output}\nEOF\n`, {
      mode: 0o755,
    });
    // A process that looks like the renderer of another browser.
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', '--type=renderer'], {
      stdio: 'ignore',
    });
    try {
      const result = await runStandIn({
        standIn,
        specs: { 'silent-page.check.ts': true },
        allowed: [
          ...standInReads(standIn.host),
          { method: 'GET', host: standIn.host, path: '/static/js/*', why: 'the script files of the stand-in build' },
        ],
        env: {
          PATH: `${dir}:${process.env.PATH ?? ''}`,
          NODE_OPTIONS: `--require ${path.join(__dirname, '../tools/page-freeze/preload.cjs')}`,
          HANG_DIR: path.join(dir, 'hang'),
          HANG_CHECK_MS: '200',
          HANG_AFTER_MS: '1000',
          HANG_MAX_PROOFS: '1',
        },
      });
      expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(1);
      const files = pathsBelow(path.join(dir, 'hang')).filter((file) => path.basename(file).startsWith('hang-'));
      expect(files, result.stderr).toHaveLength(1);
      const text = fs.readFileSync(files[0], 'utf8');
      const proof = JSON.parse(text);
      // Only processes of the page's own browser were measured, and the one that was stopped is the page's renderer.
      const measured = proof.cpu_first_second.map((row: { pid: number }) => row.pid);
      expect(measured).not.toContain(other.pid);
      expect(measured, text).toContain(proof.page_renderer);
      expect(measured[0], 'the looping page is the busiest of its browser').toBe(proof.page_renderer);
      expect(proof.native.pid, text).toBe(proof.page_renderer);
      const called = fs.readFileSync(calls, 'utf8').trim().split('\n');
      expect(called).toHaveLength(1);
      expect(called[0]).toContain(`-p ${proof.page_renderer} `);
      // Of its output the symbols of the browser's own program, without arguments.
      expect(proof.native.stack).toEqual(['Thread 2 (LWP 12)', '#0 v8::internal::{anonymous}::Invoke', '#1 ??']);
      // Addresses and frames by the rules of the evidence: the place in the delivered script, no name.
      expect(proof.url).toBe(`${standIn.url}/[removed]/[removed]?feature=[removed]`);
      const places = (proof.javascript.stacks as Array<string[] | null>).filter((stack) => stack !== null);
      expect(places.length, text).toBeGreaterThan(0);
      for (const stack of places) expect(stack?.[0]).toMatch(/\/static\/js\/main\.0a1b2c3d\.js:2:\d+$/);
      for (const word of [planted, 'spinForEver', '/v1/read']) expect(text).not.toContain(word);
    } finally {
      other.kill('SIGKILL');
    }
  });

  test('a failed test whose page waits for its next document keeps that it waits, and is told from a script that never returns', async () => {
    test.setTimeout(180_000);
    const result = await runStandIn({ standIn, specs: { 'waiting-page.check.ts': true } });
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(1);
    const evidenceFiles = pathsBelow(result.outputDir).filter((file) => path.basename(file) === EVIDENCE_FILE);
    expect(evidenceFiles, `evidence files in ${result.outputDir}`).toHaveLength(1);
    const evidence = JSON.parse(fs.readFileSync(evidenceFiles[0], 'utf8')) as FailureEvidence;
    expect(evidence.pages).toHaveLength(1);
    const [page] = evidence.pages;
    // The page gave no answer to Playwright's read, and none when its main thread was asked directly.
    expect(page).toMatchObject({ state_error: 'no answer within 3000 ms', in_page_url: null, headings: null });
    expect(page.silent?.main_thread, JSON.stringify(page.silent)).toBe('no answer');
    // What tells it from a script that never returns: the document it waits for, no stack at any stop, and a
    // renderer that computes next to nothing.
    const document = `${standIn.url}/[removed]/[removed]`;
    expect(page.silent?.document_waiting?.url, JSON.stringify(page.silent)).toBe(document);
    expect(page.silent?.document_waiting?.waiting_ms).toBeGreaterThan(400);
    expect(page.silent?.stacks).toEqual([null, null, null]);
    expect(page.silent?.renderer_cpu_ms?.[0] ?? 0, JSON.stringify(page.silent)).toBeLessThan(300);
    // The same request is among those without an end: the browser reported its start and nothing since.
    const open = (page.requests_without_end ?? []).filter((request) => request.url === document);
    expect(open, JSON.stringify(page.requests_without_end)).toHaveLength(1);
    expect(open[0].events.map((event) => event.event)).toEqual(['requestWillBeSent']);
  });

  test('a spec reaches only the listed members of its fixtures: _innerFetch is refused and its write never leaves', async () => {
    test.setTimeout(180_000);
    standIn.hits.length = 0;
    const result = await runStandIn({ standIn, specs: { 'internals.check.ts': true } });
    expect(result.status, result.stderr).toBe(1);
    // The write through the request fixture's internal fetch never reached the stand-in.
    expect(standIn.hits.filter((hit) => hit.includes('/v1/bypass/inner-fetch'))).toEqual([]);
    const error = String(result.lines.find((line) => line.type === 'test')?.error);
    // The check's own assertions passed (each access threw), and the guard failed the test naming each one.
    expect(error).not.toContain('expect(');
    for (const blocked of [
      'APIRequestContext._innerFetch is not allowed',
      'APIRequestContext._channel is not allowed',
      'APIRequestContext.storageState is not allowed',
      'Page._channel is not allowed',
      'BrowserContext._connection is not allowed',
      'BrowserContext.exposeBinding is not allowed',
      'Browser.browserType is not allowed',
    ]) {
      expect(error).toContain(`blocked ${blocked}`);
    }
    expect(result.lines.find((line) => line.type === 'run')?.result).toBe('failed');
  });

  test('a failed expect on a locator shows its own message, not a refusal of the shield', async () => {
    test.setTimeout(180_000);
    const result = await runStandIn({ standIn, specs: { 'expect-message.check.ts': true } });
    expect(result.status, result.stderr).toBe(1);
    const error = String(result.lines.find((line) => line.type === 'test')?.error);
    // Playwright's own message, with the locator it writes through String(locator) ...
    expect(error).toContain('toBeVisible');
    expect(error).toContain("locator('#never-on-the-page')");
    // ... and no refusal in its place: the guard stopped nothing.
    expect(error).not.toContain('is not allowed');
    expect(result.lines.find((line) => line.type === 'run')?.problems).not.toEqual(
      expect.arrayContaining([expect.stringContaining('blocked')]),
    );
  });

  test('a challenge the guard received through any redirect, also a round trip, gets no signature', async () => {
    test.setTimeout(180_000);
    standIn.hits.length = 0;
    const result = await runStandIn({ standIn, specs: { 'challenge-redirect.check.ts': true } });
    // The check's own assertions passed: the direct challenges were signed, the redirected ones refused.
    expect(
      result.lines.find((line) => line.type === 'test'),
      result.stderr,
    ).toMatchObject({ result: 'passed' });
    expect(result.lines.find((line) => line.type === 'run')?.problems, result.stderr).toEqual([]);
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(0);
    // The stand-in answered every hop - direct 1, planted 1, redirect 2, round trip 3 - while the browser saw no
    // redirect (the check's own assertion): the guard followed them.
    expect(standIn.hits.filter((hit) => hit === 'GET /v1/auth/challenge')).toHaveLength(7);
  });

  test('an allowed but unchecked request line after the last test fails the run, and each request is named once', async () => {
    const result = await runStandIn({ standIn, specs: { 'unchecked-after-tests.check.ts': true } });
    // The only test passed, and the guard named no violation: the line alone must fail the run.
    expect(
      result.lines.find((line) => line.type === 'test'),
      result.stderr,
    ).toMatchObject({ result: 'passed' });
    expect(result.lines.filter((line) => line.type === 'request' && line.outcome === 'unchecked')).toEqual([
      expect.objectContaining({ test: null, method: 'GET', url: `${standIn.url}/v1/read`, outcome: 'unchecked' }),
    ]);
    const run = result.lines.find((line) => line.type === 'run');
    expect(run).toMatchObject({ result: 'failed', tests: { passed: 1 } });
    // The unfinished request has a line and a violation that says it in other words: named once, by its violation.
    expect(run?.problems).toEqual([
      `after the last test: between two tests, on the page of the run's wallet: unfinished GET ${standIn.url}/v1/delayed: still running when the context closed, no answer after 1234 ms`,
      `after the last test: unchecked GET ${standIn.url}/v1/read: the browser sent it without the guard's route`,
    ]);
    expect(result.status, result.stderr).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The run's wallet (fixture runWallet)
// ---------------------------------------------------------------------------------------------------------------------

/** A start in an even 5-minute slot of the epoch (the run creates its wallet) and one in the odd slot after it. */
const EVEN_START = WALLET_SLOT_MS * 2_000_000 + 1_234;
const ODD_START = EVEN_START + WALLET_SLOT_MS;

test.describe("The run's wallet: budget, marker and refused calls (fixtures/run-wallet.ts)", () => {
  test('a run creates its wallet only in an even 5-minute slot: at most 6 in a clock hour, 7 in a sliding hour', () => {
    expect(walletSlotOpen(EVEN_START)).toBe(true);
    expect(walletSlotOpen(ODD_START)).toBe(false);
    // The whole slot has one parity: its first and last millisecond, and a run started late in it by the timer.
    const slotStart = EVEN_START - (EVEN_START % WALLET_SLOT_MS);
    expect(walletSlotOpen(slotStart)).toBe(true);
    expect(walletSlotOpen(slotStart + WALLET_SLOT_MS - 1)).toBe(true);
    expect(walletSlotOpen(slotStart + WALLET_SLOT_MS)).toBe(false);
    // Every hour, wherever it starts, with a run every full fifth minute and some seconds of delay each.
    for (const hour of [Date.UTC(2026, 11, 28, 10), Date.UTC(2026, 11, 28, 10, 5), Date.UTC(2026, 11, 28, 23, 35)]) {
      const starts = Array.from(
        { length: 12 },
        (_, index) => hour + index * WALLET_SLOT_MS + ((index * 7_000) % 50_000),
      );
      expect(starts.filter(walletSlotOpen)).toHaveLength(6);
    }
    // wallet-api's window slides: with each run up to a minute late in its slot, a 60-minute window holds at most 7
    // registering runs, below its 10. 10:00:50, 10:10, ..., 10:50, 11:00:10 is such a window.
    const hour = 60 * 60 * 1000;
    const late = Date.UTC(2026, 11, 28, 10, 0, 50);
    expect(walletSlotOpen(late), 'the example needs an even slot at 10:00').toBe(true);
    const example = [late, ...[1, 2, 3, 4, 5].map((n) => late - 50_000 + n * 2 * WALLET_SLOT_MS), late + hour - 40_000];
    expect(example.filter(walletSlotOpen)).toHaveLength(7);
    expect(example[example.length - 1] - example[0]).toBeLessThan(hour);
    // One run per slot with delays from 0 to 59 s, over three hours: no 60-minute window holds more than 7.
    const first = Date.UTC(2026, 11, 28, 10);
    const delays: Array<(index: number) => number> = [
      (index) => (index * 37_000) % 60_000,
      (index) => (index % 2 === 0 ? 59_000 : 0),
      (index) => (index % 12 === 0 ? 59_000 : 0),
    ];
    for (const delay of delays) {
      const runs = Array.from({ length: 36 }, (_, index) => first + index * WALLET_SLOT_MS + delay(index)).filter(
        walletSlotOpen,
      );
      for (const start of runs) {
        expect(runs.filter((other) => other >= start && other < start + hour).length).toBeLessThanOrEqual(7);
      }
    }
  });

  test('the start of the run comes from its variable, and anything but epoch milliseconds stops the run', () => {
    expect(runStartedAt({ [RUN_STARTED_AT_ENV]: String(EVEN_START) })).toBe(EVEN_START);
    for (const value of [undefined, '', 'now', '-5', '0', '1.5', '12345678901234567']) {
      expect(() => runStartedAt({ [RUN_STARTED_AT_ENV]: value }), String(value)).toThrow(RUN_STARTED_AT_ENV);
    }
  });

  test('the skip of an odd slot says why, when the run started and when the next run checks it', () => {
    const start = Date.UTC(2026, 11, 28, 10, 5, 12);
    const reason = budgetSkipReason(start);
    expect(walletSlotOpen(start), 'the test needs a start in an odd slot').toBe(false);
    expect(reason).toContain('Registration budget of wallet-api');
    expect(reason).toContain('at most 10 wallets per address and hour');
    expect(reason).toContain('started at 10:05:12 UTC, in an odd slot, and creates no wallet');
    expect(reason).toContain('the next run (from 10:10 UTC) checks this function');
  });

  test('the marker: no file creates, a marker of this run never creates again and says why', () => {
    const marker = (fields: Partial<RunWalletMarker>): RunWalletMarker => ({
      run: EVEN_START,
      state: 'open',
      createdBy: 'stand-in > wallet.spec.ts > the desk',
      time: '2026-12-28T10:00:01.000Z',
      ...fields,
    });
    expect(markerDecision(false, undefined, EVEN_START)).toEqual({ create: true });
    // A readable marker of another run (an output directory the runner did not empty) is not this run's.
    expect(markerDecision(true, marker({ run: EVEN_START - 2 * WALLET_SLOT_MS }), EVEN_START)).toEqual({
      create: true,
    });

    const lost = markerDecision(true, marker({ lostIn: 'stand-in > wallet.spec.ts > the sale' }), EVEN_START);
    expect(lost.create).toBe(false);
    expect(lost.create ? '' : lost.reason).toBe(
      `The run's wallet is lost: it was created in "stand-in > wallet.spec.ts > the desk", and after ` +
        `"stand-in > wallet.spec.ts > the sale" failed, Playwright restarted the worker, which loses the page that held ` +
        `the wallet (a PRF wallet lives only in the browser context that created it). A run registers at most one ` +
        `wallet; the next run checks this function.`,
    );
    const creating = markerDecision(true, marker({ state: 'creating' }), EVEN_START);
    // A creation that never reached the desk says so: started creating, not created.
    expect(creating.create ? '' : creating.reason).toContain(
      'this run started creating its wallet in "stand-in > wallet.spec.ts > the desk", and that worker ended before',
    );
    const open = markerDecision(true, marker({}), EVEN_START);
    expect(open.create ? '' : open.reason).toContain('a test failed, and Playwright restarted the worker');

    const failed = markerDecision(
      true,
      marker({ state: 'failed', error: 'POST /v1/wallet/register/finish answered 429' }),
      EVEN_START,
    );
    expect(failed.create ? '' : failed.reason).toBe(
      `This run already tried to create its wallet in "stand-in > wallet.spec.ts > the desk", which failed: ` +
        `POST /v1/wallet/register/finish answered 429. A run registers at most one wallet; the next run checks this ` +
        `function.`,
    );
    // A malformed marker still counts as this run's: no second registration.
    const malformed = markerDecision(true, parseRunWalletMarker('{not json'), EVEN_START);
    expect(malformed.create ? '' : malformed.reason).toContain('its marker run-wallet.json is malformed');
  });

  test('only a missing marker file is no marker: anything the run cannot tell from skips without a registration', () => {
    const fail = (code: string) => () => {
      throw Object.assign(new Error(`${code}: the marker`), { code });
    };
    expect(readMarkerFile(fail('ENOENT'))).toEqual({ exists: false });
    expect(readMarkerFile(fail('EACCES'))).toEqual({ exists: true, error: 'EACCES' });
    expect(readMarkerFile(fail('EISDIR'))).toEqual({ exists: true, error: 'EISDIR' });
    expect(readMarkerFile(() => '{"state":"open"}')).toEqual({ exists: true, text: '{"state":"open"}' });

    const reasonOf = (decision: ReturnType<typeof markerDecision>): string =>
      decision.create ? 'created a second wallet' : decision.reason;
    const unreadable = readMarkerFile(fail('EACCES'));
    expect(
      reasonOf(markerDecision(unreadable.exists, parseRunWalletMarker(unreadable.text), EVEN_START, unreadable.error)),
    ).toBe(
      "The run's wallet cannot be created: its marker run-wallet.json cannot be read (EACCES), so this run cannot tell " +
        'whether it registered its wallet already, and a run registers at most one wallet. The next run checks this ' +
        'function.',
    );
    // A marker without a run start (or one that is no number) is no marker of another run.
    expect(reasonOf(markerDecision(true, parseRunWalletMarker('{"state":"open"}'), EVEN_START))).toContain(
      'its marker run-wallet.json names no run start',
    );
    expect(
      reasonOf(markerDecision(true, parseRunWalletMarker('{"run":"soon","state":"failed"}'), EVEN_START)),
    ).toContain('names no run start');
    // A run start of its own that is no time decides nothing, also without a marker file.
    for (const start of [NaN, 0, -1, 1.5]) {
      expect(reasonOf(markerDecision(false, undefined, start))).toContain(
        `the start of this run (${RUN_STARTED_AT_ENV}) is no time in epoch milliseconds`,
      );
    }
  });

  test('a marker survives its file, and a file of another shape is no marker', () => {
    const marker: RunWalletMarker = {
      run: EVEN_START,
      state: 'failed',
      createdBy: 'a test',
      time: '2026-12-28T10:00:01.000Z',
      error: 'refused',
      lostIn: 'another test',
    };
    expect(parseRunWalletMarker(JSON.stringify(marker))).toEqual(marker);
    expect(parseRunWalletMarker(undefined)).toBeUndefined();
    expect(parseRunWalletMarker('null')).toBeUndefined();
    expect(parseRunWalletMarker('{"state":"done"}')).toBeUndefined();
  });

  test('a refused call of the creation names method, path, status, code and Retry-After; a 2xx or another call none', () => {
    const api = 'https://dev.api.dfx.swiss';
    expect(creationCall(`${api}/v1/wallet/register/finish`)).toBe('/wallet/register/finish');
    expect(creationCall(`${api}/v1/wallet/authenticate/begin/?lang=en`)).toBe('/wallet/authenticate/begin');
    expect(creationCall(`${api}/v1/wallet/authenticate/finish`)).toBeUndefined();
    expect(creationCall('not an address')).toBeUndefined();

    expect(
      refusedCreationCall({ method: 'POST', url: `${api}/v1/wallet/register/finish`, status: 201, body: '{}' }),
    ).toBeUndefined();
    expect(
      refusedCreationCall({ method: 'GET', url: `${api}/v1/wallet/balances`, status: 429, body: '{}' }),
    ).toBeUndefined();
    expect(
      refusedCreationCall({
        method: 'POST',
        url: `${api}/v1/wallet/register/finish`,
        status: 429,
        body: '{"statusCode":429,"code":"RegistrationRateLimited","message":"Too many registrations"}',
        retryAfter: '1800',
      }),
    ).toBe(
      "The run's wallet could not be created: POST /v1/wallet/register/finish answered 429 RegistrationRateLimited " +
        "(Retry-After: 1800); wallet-api's registration limit (10 per address and hour) is reached.",
    );
    expect(
      refusedCreationCall({
        method: 'POST',
        url: `${api}/v1/wallet/authenticate/begin`,
        status: 503,
        body: '{"statusCode":503,"message":"backend-api unavailable"}',
      }),
    ).toBe(
      "The run's wallet could not be created: POST /v1/wallet/authenticate/begin answered 503 backend-api unavailable; " +
        'the API failed (front-api or wallet-api).',
    );
    expect(
      refusedCreationCall({ method: 'POST', url: `${api}/v1/wallet/register/begin`, status: 429, body: '<html>' }),
    ).toBe(
      "The run's wallet could not be created: POST /v1/wallet/register/begin answered 429; wallet-api's limit of sign-in " +
        'and registration challenges per address is reached.',
    );
    expect(failedCreationCall('POST', `${api}/v1/wallet/register/finish`, 'net::ERR_BLOCKED_BY_CLIENT')).toBe(
      "The run's wallet could not be created: POST /v1/wallet/register/finish got no answer (net::ERR_BLOCKED_BY_CLIENT).",
    );
    expect(failedCreationCall('GET', `${api}/v1/wallet/balances`, 'net::ERR_FAILED')).toBeUndefined();
  });

  test('a request in flight while a test of the shared page ends is not unchecked: counted only once it ended unrouted', () => {
    const watch = new RouteWatch<{ name: string }>();
    const routed = { name: 'routed' };
    const inFlight = { name: 'announced, route handler not run yet' };
    const unrouted = { name: 'finished without the route' };
    for (const request of [routed, inFlight, unrouted]) watch.seen(request);
    watch.routed(routed);
    watch.ended(routed);
    watch.ended(unrouted);
    // The end of a test while the shared context stays open: only the request that ended without the route counts.
    expect(watch.take(false)).toEqual([unrouted]);
    // The route takes the request in flight a moment later: never counted.
    watch.routed(inFlight);
    expect(watch.take(false)).toEqual([]);
    // A request that never reached the route and is still open when the context closes counts then, once.
    const stuck = { name: 'open when the context closes' };
    watch.seen(stuck);
    expect(watch.take(false)).toEqual([]);
    expect(watch.take(true)).toEqual([stuck]);
    expect(watch.take(true)).toEqual([]);
    // A context of one test (final at its end) keeps the old rule: every request the route has not seen counts.
    const once = new RouteWatch<{ name: string }>();
    const announced = { name: 'announced' };
    once.seen(announced);
    expect(once.take(true)).toEqual([announced]);
  });

  test('the end of a test waits until announced requests reached the route, at most its limit', async () => {
    // As the key pair test on dev: the test ends on /connect while the page announces the pictures of its tiles; the
    // route's handler takes them a moment later. The wait ends as soon as none is waiting, and nothing is counted. Its
    // limit here is longer than this test may run, so only the routed requests can end it.
    const watch = new RouteWatch<{ name: string }>();
    const pictures = [{ name: 'metamask.svg' }, { name: 'rabby.svg' }];
    for (const picture of pictures) watch.seen(picture);
    expect(watch.waiting()).toEqual(pictures);
    setTimeout(() => pictures.forEach((picture) => watch.routed(picture)), 100);
    const settled = await untilRouted(watch, 24 * 60 * 60_000, 10);
    expect(settled).toMatchObject({ announced: 2, left: 0 });
    expect(watch.waiting()).toEqual([]);
    expect(watch.take(true)).toEqual([]);
    // Nothing announced: no wait at all, so a test whose page is quiet pays nothing.
    expect(await untilRouted(watch, 2_000, 10)).toEqual({ announced: 0, left: 0, waitedMs: 0 });
    // A request that ended without the route is no longer waiting: it is counted, at once, by take.
    const served = { name: 'ended without the route' };
    watch.seen(served);
    watch.ended(served);
    expect(watch.waiting()).toEqual([]);
    expect(watch.take(true)).toEqual([served]);
    // One that never reaches the route ends the wait at the limit and stays counted: the wait hides nothing.
    const stuck = { name: 'never routed' };
    watch.seen(stuck);
    // The clock stands still and only this case moves it: 1 ms before the limit the wait still goes on, however many
    // steps it takes, and at the limit it ends.
    const realNow = Date.now;
    let time = 0;
    let steps = 0;
    Date.now = () => {
      steps += 1;
      return time;
    };
    try {
      let isOver = false;
      const limited = untilRouted(watch, 150, 1).then((result) => {
        isOver = true;
        return result;
      });
      time = 149;
      const taken = steps;
      while (steps < taken + 5) await new Promise((resolve) => setTimeout(resolve, 1));
      expect(isOver).toBe(false);
      time = 150;
      expect(await limited).toEqual({ announced: 1, left: 1, waitedMs: 150 });
    } finally {
      Date.now = realNow;
    }
    expect(watch.take(true)).toEqual([stuck]);
  });

  test('a request announced only as Playwright closes the context is held, not unchecked', () => {
    // As the wallet logos of /connect on dev: the wait ended with nothing waiting, then the page rendered its tiles
    // while Playwright closed the context, which runs no route handler then and holds the requests: never sent.
    const watch = new RouteWatch<{ name: string }>();
    const before = { name: 'announced before the close, never routed' };
    const endedEarly = { name: 'announced before the close, ended without the route' };
    watch.seen(before);
    watch.seen(endedEarly);
    watch.ended(endedEarly);
    watch.closing();
    const logo = { name: 'walletconnect.svg, announced after the close began' };
    const routedLate = { name: 'announced after the close began, still routed' };
    const endedLate = { name: 'announced after the close began, ended without the route' };
    for (const request of [logo, routedLate, endedLate]) watch.seen(request);
    watch.routed(routedLate);
    watch.ended(endedLate);
    // A context that stays open (take(false)) is not affected: the late request is in flight, as before.
    expect(watch.take(false)).toEqual([endedEarly, endedLate]);
    expect(watch.takeHeld()).toEqual([]);
    // At the close: what was announced before the close still counts, what ended counts, the late open one is held.
    expect(watch.take(true)).toEqual([before]);
    expect(watch.takeHeld()).toEqual([logo]);
    expect(watch.takeHeld()).toEqual([]);
    expect(watch.take(true)).toEqual([]);
    // Without closing() nothing is held: every request the route has not seen counts, as before.
    const plain = new RouteWatch<{ name: string }>();
    const announced = { name: 'announced' };
    plain.seen(announced);
    expect(plain.take(true)).toEqual([announced]);
    expect(plain.takeHeld()).toEqual([]);
  });

  test('the line of a held request names why it is no failure', () => {
    const request = {
      method: () => 'GET',
      url: () => 'https://app.example/images/wallets/walletconnect.svg',
      timing: () => ({ startTime: 1_000 }),
    };
    expect(heldRecord(request, 1_250)).toMatchObject({
      type: 'request',
      source: 'browser',
      method: 'GET',
      url: 'https://app.example/images/wallets/walletconnect.svg',
      start: new Date(1_000).toISOString(),
      wait_ms: 250,
      total_ms: null,
      slow: null,
      timing: 'none',
      outcome: 'held',
      reason: HELD_REASON,
    });
    expect(heldRecord({ ...request, timing: () => ({ startTime: -1 }) }, 1_250)).toMatchObject({
      start: null,
      wait_ms: null,
    });
  });
});

/** A wallet the stand-in serves: the steps and screens the fixture walks, with a poll while it is open. */
const WALLET_PAGE = `<!doctype html>
<html><head><title>stand-in wallet</title><link rel="icon" href="data:,"></head>
<body><main id="root">loading</main>
<script>
  const root = document.getElementById('root');
  let polls = 0;
  let timer = null;
  const post = (path) =>
    fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(
      (answer) => answer.status,
      () => 0,
    );
  function poll() {
    if (timer) return;
    // The live updates of the open wallet, as on dev (walletLiveUpdates): an event stream that never ends by itself.
    new EventSource('/v1/wallet/events');
    timer = setInterval(async () => {
      const status = await fetch('/v1/wallet/poll').then((answer) => answer.status, () => 'failed');
      polls += 1;
      console.warn('stand-in wallet poll ' + polls + ' ' + status);
      const shown = document.getElementById('polls');
      if (shown) shown.textContent = String(polls);
    }, 250);
  }
  function render() {
    const id = sessionStorage.getItem('stand-in-wallet');
    if (!id) return;
    if (location.pathname === '/wallet') {
      root.innerHTML =
        '<button type="button">Settings</button><p>wallet <span id="wallet-id"></span>, polls <span id="polls"></span></p>' +
        '<a href="/wallet/elsewhere" id="leave">Leave</a>';
      document.getElementById('wallet-id').textContent = id;
      document.getElementById('polls').textContent = String(polls);
      document.getElementById('leave').addEventListener('click', (event) => {
        event.preventDefault();
        history.pushState({ idx: 1 }, '', '/wallet/elsewhere');
        render();
      });
    } else {
      root.innerHTML = '<p>elsewhere in the wallet</p>';
    }
    poll();
  }
  window.addEventListener('popstate', render);
  (async () => {
    if (sessionStorage.getItem('stand-in-wallet')) return render();
    const begin = await post('/v1/wallet/authenticate/begin');
    if (begin !== 200) {
      root.textContent = 'The sign-in failed (' + begin + ')';
      return;
    }
    root.innerHTML =
      '<p>Do you already have a DFX Web Wallet?</p><button type="button" id="create">Create a new wallet</button>';
    document.getElementById('create').addEventListener('click', () => {
      root.innerHTML = '<label>Wallet name <input id="name"></label><button type="button" id="go">Create wallet</button>';
      document.getElementById('go').addEventListener('click', async () => {
        const first = await post('/v1/wallet/register/begin');
        const finish = first === 200 ? await post('/v1/wallet/register/finish') : first;
        if (finish !== 200) {
          root.textContent = 'The wallet could not be created (' + finish + ')';
          return;
        }
        sessionStorage.setItem('stand-in-wallet', 'w-' + Math.random().toString(36).slice(2, 10));
        render();
      });
    });
  })();
</script>
</body></html>`;

interface WalletStandIn {
  url: string;
  host: string;
  /** Every request it got, as `METHOD /path`. */
  hits: string[];
  /** ok: register/finish answers 200; limited: 429 RegistrationRateLimited with Retry-After, as wallet-api's limiter. */
  finish: 'ok' | 'limited';
  /**
   * When it last answered `/v1/wallet/streams` (epoch ms, its own clock): the last request of the first test's body of
   * run-wallet.check.ts, so a time before that test ended, whatever its fixtures took.
   */
  streamsCheckedAt: number | undefined;
  /**
   * When a test after the first released the held stream connections (`/stand-in/release`, epoch ms, its own clock):
   * from the first delivered connection on, each new connection waits for its answer until then; after it, a new
   * connection gets 204, which ends the page's stream.
   */
  releasedAt: number | undefined;
  /** The allowed list of a run against it. */
  allowed: AllowedRequest[];
  close: () => Promise<void>;
}

/** The stand-in wallet on 127.0.0.1: its page at /wallet and below, and the wallet-api calls it makes. */
async function startWalletStandIn(): Promise<WalletStandIn> {
  const stand = { finish: 'ok', streamsCheckedAt: undefined, releasedAt: undefined } as WalletStandIn;
  const hits: string[] = [];
  /** The answers of the connections held until the release, each starting its stream. */
  const held = new Set<() => void>();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://wallet');
    hits.push(`${request.method} ${url.pathname}`);
    request.resume();
    const json = (status: number, body: unknown, headers: Record<string, string> = {}): void => {
      const text = JSON.stringify(body);
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(text);
    };
    const post = request.method === 'POST';
    if (request.method === 'GET' && (url.pathname === '/wallet' || url.pathname.startsWith('/wallet/'))) {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(WALLET_PAGE);
    } else if (
      post &&
      (url.pathname === '/v1/wallet/authenticate/begin' || url.pathname === '/v1/wallet/register/begin')
    ) {
      json(200, { challenge: 'stand-in challenge' });
    } else if (post && url.pathname === '/v1/wallet/register/finish') {
      if (stand.finish === 'ok') json(200, { wallet: 'stand-in' });
      else
        json(
          429,
          { statusCode: 429, code: 'RegistrationRateLimited', message: 'Too many registrations' },
          { 'retry-after': '1800' },
        );
    } else if (request.method === 'GET' && url.pathname === '/v1/wallet/poll') json(200, { open: true });
    else if (request.method === 'GET' && url.pathname === '/v1/wallet/events' && stand.releasedAt !== undefined) {
      // After the release: 204, which ends the page's EventSource for good (it connects no more), so no stream
      // connection is open when the run closes the wallet's context and every connection the stand-in saw has its line.
      hits.push('ENDED /v1/wallet/events');
      response.writeHead(204);
      response.end();
    } else if (request.method === 'GET' && url.pathname === '/v1/wallet/events') {
      // A live-update stream that stays open far beyond the guard's limit for a whole answer (30 s): its headers after
      // 1.5 s (a connection lives that long plus the guard's window), then an event every 300 ms, never an end. From the
      // first delivered connection on until a later test releases them (/stand-in/release), a new connection gets its
      // headers only at the release: the one open when the first test ends lives past that test's end, however long
      // its teardown takes. Its close is a hit of its own.
      let timer: NodeJS.Timeout | undefined;
      let answered = false;
      const answer = (): void => {
        held.delete(answer);
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        response.write('retry: 500\n\n');
        answered = true;
        timer = setInterval(() => response.write('data: tick\n\n'), 300);
      };
      const hold = hits.includes('DELIVERED /v1/wallet/events');
      const begin = hold ? undefined : setTimeout(answer, 1_500);
      if (hold) held.add(answer);
      response.on('close', () => {
        clearTimeout(begin);
        held.delete(answer);
        clearInterval(timer);
        // A connection that ended after its answer had begun (the guard cut it, the browser had its events) is a hit of
        // its own as well, before its close.
        if (answered) hits.push('DELIVERED /v1/wallet/events');
        hits.push('CLOSED /v1/wallet/events');
      });
    } else if (request.method === 'GET' && url.pathname === '/v1/wallet/streams') {
      // For the check: how many stream connections of this run were delivered (above), and how many wait for the release.
      stand.streamsCheckedAt = Date.now();
      json(200, {
        delivered: hits.filter((hit) => hit === 'DELIVERED /v1/wallet/events').length,
        held: held.size,
      });
    } else if (request.method === 'GET' && url.pathname === '/stand-in/release') {
      // For the test after the first (outside /v1/wallet: a run without the wallet reaches nothing of it): the held
      // connections get their answer now, and every later one gets 204.
      stand.releasedAt = Date.now();
      const released = [...held];
      for (const start of released) start();
      json(200, { released: released.length });
    } else if (request.method === 'GET' && url.pathname === '/stand-in/delivered') {
      json(200, {
        delivered: hits.filter((hit) => hit === 'DELIVERED /v1/wallet/events').length,
        ended: hits.filter((hit) => hit === 'ENDED /v1/wallet/events').length,
      });
    }
    // The versions the reporter of every run reads (environment-reporter.ts, readVersions).
    else if (request.method === 'GET' && url.pathname === '/version.json') json(200, { commit: STAND_IN_COMMIT });
    else if (request.method === 'GET' && url.pathname === '/version') json(200, { commit: STAND_IN_COMMIT });
    else json(404, { message: 'not found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const why = 'the stand-in wallet of the run-wallet check';
  return Object.assign(stand, {
    url: `http://${host}`,
    host,
    hits,
    allowed: [
      { method: 'GET', host, path: '/wallet', why },
      { method: 'GET', host, path: '/wallet/*', why },
      { method: 'POST', host, path: '/v1/wallet/authenticate/begin', why },
      { method: 'POST', host, path: '/v1/wallet/register/begin', why },
      { method: 'POST', host, path: '/v1/wallet/register/finish', why },
      { method: 'GET', host, path: '/v1/wallet/poll', why },
      { method: 'GET', host, path: '/v1/wallet/events', why },
      { method: 'GET', host, path: '/v1/wallet/streams', why: 'the open stream connections the check waits for' },
      { method: 'GET', host, path: '/stand-in/release', why: 'the release of the held stream connections' },
      {
        method: 'GET',
        host,
        path: '/stand-in/delivered',
        why: 'the delivered stream connections the release waits for',
      },
      { method: 'GET', host, path: '/version.json', why: 'the app version the reporter reads' },
      { method: 'GET', host, path: '/version', why: 'the API version the reporter reads' },
    ],
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}

/** The last part of a test's title path in the log (`stand-in > run-wallet.check.ts > first: ...`). */
function testName(line: Record<string, unknown>): string | null {
  return typeof line.test === 'string' ? (line.test.split(' > ').pop() ?? null) : null;
}

const FIRST = 'first: creates the run wallet and leaves its desk inside the app';
const BETWEEN = 'between: a test without the wallet while its page keeps polling';
const SECOND = 'second: gets the same wallet at its desk without a new registration';

test.describe("The run's wallet in the run mode (stand-in wallet)", () => {
  let wallet: WalletStandIn;

  test.beforeAll(async () => {
    wallet = await startWalletStandIn();
  });

  test.afterAll(async () => {
    await wallet.close();
  });

  const runWalletCheck = (start: number) => {
    // Each run starts with nothing released: its first delivered stream connection holds the next ones again.
    wallet.streamsCheckedAt = undefined;
    wallet.releasedAt = undefined;
    return runStandIn({
      specs: { 'run-wallet.check.ts': true },
      appUrl: wallet.url,
      apiUrl: wallet.url,
      allowed: wallet.allowed,
      env: { [RUN_STARTED_AT_ENV]: String(start) },
    });
  };

  test('one wallet for the run: one registration and one opening, every request of its page logged once in its test', async () => {
    test.setTimeout(180_000);
    wallet.hits.length = 0;
    wallet.finish = 'ok';
    const result = await runWalletCheck(EVEN_START);
    const run = result.lines.find((line) => line.type === 'run');
    expect(run?.problems, result.stderr).toEqual([]);
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(0);
    const tests = result.lines.filter((line) => line.type === 'test');
    expect(tests.map((line) => [testName(line), line.result])).toEqual([
      [FIRST, 'passed'],
      [BETWEEN, 'passed'],
      [SECOND, 'passed'],
    ]);

    // One registration, one sign-in challenge and one document load of /wallet for all three tests: the second got the
    // wallet back at its desk through the app's router, without a new opening.
    expect(wallet.hits.filter((hit) => hit === 'POST /v1/wallet/register/finish')).toHaveLength(1);
    expect(wallet.hits.filter((hit) => hit === 'POST /v1/wallet/authenticate/begin')).toHaveLength(1);
    expect(wallet.hits.filter((hit) => hit.startsWith('GET /wallet'))).toEqual(['GET /wallet']);

    // The log says what became of the wallet in each test.
    const notes = result.lines.filter((line) => line.type === 'run-wallet');
    expect(notes.map((line) => [testName(line), line.event])).toEqual([
      [FIRST, 'created'],
      [SECOND, 'taken over'],
    ]);

    // Every poll the stand-in answered is one line of the guard, in the log of a test or, after the last test, of the
    // end of the worker: none is lost and none is counted twice.
    const polls = result.lines.filter(
      (line) => line.type === 'request' && String(line.url).endsWith('/v1/wallet/poll') && line.timing === 'guard',
    );
    expect(polls.length).toBe(wallet.hits.filter((hit) => hit === 'GET /v1/wallet/poll').length);
    for (const line of polls) expect([FIRST, BETWEEN, SECOND, null]).toContain(testName(line));
    expect(polls.filter((line) => testName(line) === FIRST).length).toBeGreaterThanOrEqual(2);
    // The test without the wallet logs what the shared page did while it ran: requests and console lines.
    expect(polls.filter((line) => testName(line) === BETWEEN).length).toBeGreaterThanOrEqual(1);
    const consoleLines = result.lines.filter(
      (line) => line.type === 'console' && String(line.text).startsWith('stand-in wallet poll'),
    );
    expect(consoleLines.filter((line) => testName(line) === BETWEEN).length).toBeGreaterThanOrEqual(1);
    expect(result.lines.filter((line) => line.type === 'request' && line.outcome === 'unchecked')).toEqual([]);

    // The live-update stream, open far beyond the guard's 30 s: no test waits for it. The guard ends each connection
    // after its window with the events that arrived (`finished`, never `timed_out` or `unfinished`), the page connects
    // again by itself, and every connection is one line.
    const streams = result.lines.filter(
      (line) => line.type === 'request' && String(line.url).endsWith('/v1/wallet/events'),
    );
    // No test waits for it, shown by the order of events: the first test ends with a connection the stand-in had just
    // opened and holds (the check waits for one), and that connection was still open when the test had ended, log
    // written and all; its line went to a later log, written when it ended.
    // The order needs no clock of the first test's end (Playwright 1.56 leaves a fixture with its own timeout, runWallet,
    // out of `duration_ms`, and a slow runner may take seconds for its teardown): the stand-in answers the held
    // connection only at the release, which the next test asks for, so the connection ended after that test began.
    // - before the first test's end: the stand-in's answer to the last request of its body (streamsCheckedAt);
    // - after it: the next test's `start` (the result's startTime, `_startWallTime = Date.now()` of the worker's
    //   TestInfo, playwright/lib/worker/testInfo.js, built only once the first test is over), and the release after it.
    const bodyEnded = wallet.streamsCheckedAt;
    const releasedAt = wallet.releasedAt;
    expect(bodyEnded, 'the first test asked the stand-in for its streams').toBeDefined();
    expect(releasedAt, 'the next test released the held stream connections').toBeDefined();
    const nextStart = Date.parse(String(tests[1].start));
    expect(nextStart).toBeGreaterThanOrEqual(bodyEnded ?? Infinity);
    expect(releasedAt).toBeGreaterThanOrEqual(nextStart);
    const openAtFirstEnd = streams.filter((line) => {
      const start = Date.parse(String(line.start));
      return start <= (bodyEnded ?? -Infinity) && start + Number(line.total_ms) >= (releasedAt ?? Infinity);
    });
    expect(openAtFirstEnd.length, 'a stream connection still open when the first test ended').toBeGreaterThan(0);
    for (const line of openAtFirstEnd) expect(testName(line)).not.toBe(FIRST);
    // The first test waited for a delivered connection and the page's reconnect, so there are at least two; after the
    // release the stand-in ended the stream with 204, so none was open when the run closed the wallet's context and
    // every connection the stand-in saw is one line (a connection open at that close could reach the stand-in without
    // one).
    expect(wallet.hits.filter((hit) => hit === 'DELIVERED /v1/wallet/events').length).toBeGreaterThanOrEqual(1);
    expect(streams.length).toBeGreaterThanOrEqual(2);
    expect(streams.length).toBe(wallet.hits.filter((hit) => hit === 'GET /v1/wallet/events').length);
    const ended = streams.filter((line) => line.status === 204);
    expect(ended.length, 'the 204 that ended the stream').toBe(1);
    expect(ended.length).toBe(wallet.hits.filter((hit) => hit === 'ENDED /v1/wallet/events').length);
    expect(ended[0]).toMatchObject({ timing: 'guard', outcome: 'finished' });
    for (const line of streams.filter((candidate) => candidate.status !== 204)) {
      expect(line).toMatchObject({ status: 200, timing: 'guard', outcome: 'finished' });
      expect(String(line.reason)).toContain('event stream, ended by the guard after');
      expect(Number(line.size)).toBeGreaterThan(0);
    }
    expect(
      result.lines.filter(
        (line) => line.type === 'request' && ['timed_out', 'unfinished'].includes(String(line.outcome)),
      ),
    ).toEqual([]);
    // The stand-in saw each stream connection end: the guard closed it, nothing kept it open after the run.
    await expect
      .poll(() => wallet.hits.filter((hit) => hit === 'CLOSED /v1/wallet/events').length)
      .toBe(streams.length - ended.length);
  });

  test('a refused register/finish fails the creating test at once, and the next worker creates no second wallet', async () => {
    test.setTimeout(180_000);
    wallet.hits.length = 0;
    wallet.finish = 'limited';
    const result = await runWalletCheck(EVEN_START);
    expect(result.status, result.stderr).toBe(1);
    const tests = result.lines.filter((line) => line.type === 'test');
    expect(tests.map((line) => [testName(line), line.result])).toEqual([
      [FIRST, 'failed'],
      [BETWEEN, 'passed'],
      [SECOND, 'skipped'],
    ]);
    const first = tests[0];
    expect(String(first.error)).toContain(
      "The run's wallet could not be created: POST /v1/wallet/register/finish answered 429 RegistrationRateLimited " +
        "(Retry-After: 1800); wallet-api's registration limit (10 per address and hour) is reached.",
    );
    expect(String(first.error)).toContain('No other test of this run creates a wallet');
    // At once: the refused call ended the creation, not the wait for the desk, which ends with its own message.
    expect(String(first.error)).not.toContain('did not show within');
    expect(String(first.error)).not.toContain('toBeVisible');
    expect(String(first.error)).not.toContain('Timeout');
    // The next worker (Playwright starts one after a failed test) read the marker and registered nothing.
    expect(wallet.hits.filter((hit) => hit === 'POST /v1/wallet/register/finish')).toHaveLength(1);
    const skipped = result.lines.find((line) => line.type === 'run-wallet' && testName(line) === SECOND);
    expect(skipped).toMatchObject({ event: 'skipped' });
    expect(String(skipped?.text)).toContain(`This run already tried to create its wallet in "`);
    expect(String(skipped?.text)).toContain('which failed: The run');
  });

  test('a run of an odd 5-minute slot creates no wallet: its wallet tests are skipped with the budget', async () => {
    test.setTimeout(180_000);
    wallet.hits.length = 0;
    wallet.finish = 'ok';
    const result = await runWalletCheck(ODD_START);
    expect(result.lines.find((line) => line.type === 'run')?.problems, result.stderr).toEqual([]);
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(0);
    expect(result.lines.filter((line) => line.type === 'test').map((line) => [testName(line), line.result])).toEqual([
      [FIRST, 'skipped'],
      [BETWEEN, 'passed'],
      [SECOND, 'skipped'],
    ]);
    expect(
      wallet.hits.filter((hit) => / \/(wallet|v1\/wallet)(\/|$)/.test(hit)),
      'nothing reached the wallet',
    ).toEqual([]);
    const notes = result.lines.filter((line) => line.type === 'run-wallet');
    expect(notes.map((line) => [testName(line), line.event])).toEqual([
      [FIRST, 'skipped'],
      [SECOND, 'skipped'],
    ]);
    for (const note of notes) expect(String(note.text)).toBe(budgetSkipReason(ODD_START));
  });
});
