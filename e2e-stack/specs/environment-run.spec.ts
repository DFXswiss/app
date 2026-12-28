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
 *   request above 100 ms marked slow, the query token removed; console errors and warnings are logged;
 * - a blocked error report of the app names what it reports, redacted, without the account or the stack;
 * - the failed test keeps its screenshot, and no trace is recorded.
 * And in a child run of specs/environment-checks/internals.check.ts: Playwright's internals (`_innerFetch`,
 * `_channel`) and unlisted members of the fixtures throw, and the stand-in receives nothing.
 * And in a child run of specs/environment-checks/expect-message.check.ts: a failed expect on a locator keeps
 * Playwright's own message (it writes the locator with String(locator)).
 * And in child runs of specs/environment-checks/answered.check.ts: a read of answeredByGuard (test-only configurations)
 * is answered with an empty 200 and never sent; without the entry it is blocked.
 * And in a child run of specs/environment-checks/trickle-browser.check.ts: a page read whose answer keeps trickling is
 * ended at the guard's limit for the whole request (a short one, requestLimitMs of the test-only configuration),
 * logged `timed_out` and aborted in the browser, and the stand-in sees its connection closed.
 * And in a child run of specs/environment-checks/challenge-redirect.check.ts: a company challenge the guard received
 * through any redirect, also a round trip A -> B -> A back to the address asked, carries the final address in the
 * guard's header, and the test wallet gives it no signature, while the same challenge answered directly is signed, also
 * when the server planted the guard's header itself (the guard removes it).
 *
 * Needs a browser (Chromium), no stack, no database and no API: it runs in the chromium project with the other specs.
 * Owns no route. What the test plants: nothing.
 */

import * as fs from 'fs';
import * as path from 'path';
import { expect, test } from '@playwright/test';
import { runStandIn, STAND_IN_SECRET, startStandIn, type StandIn } from './fixtures/environment-stand-in';
import { REQUEST_KEYS } from './fixtures/test-environments';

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
    expect(report).not.toContain('4242');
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
    for (const key of ['connect_ms', 'wait_ms', 'download_ms', 'total_ms', 'size'])
      expect(typeof page?.[key], key).toBe('number');
    expect(typeof page?.start).toBe('string');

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
    for (const key of ['connect_ms', 'wait_ms', 'download_ms', 'total_ms'])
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
        status: null,
        timing: 'none',
        outcome: 'timed_out',
        reason: 'no complete answer within 1000 ms',
      }),
    ]);
    // Sent once, and the guard closed the connection: the stand-in saw it end.
    await expect
      .poll(() => standIn.hits.filter((hit) => hit.endsWith(' /v1/trickle')))
      .toEqual(['GET /v1/trickle', 'CLOSED /v1/trickle']);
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
});
