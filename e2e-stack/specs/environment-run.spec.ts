/**
 * The browser half of the run mode on a real environment (playwright.environments.config.ts), proven against a local
 * stand-in with a test-only configuration (fixtures/environment-stand-in.ts), never against dev, stg or prd. The
 * half without a browser is test-environments.unit.spec.ts, which the light checks run.
 *
 * Covered, in a child run of specs/environment-checks/browser.check.ts:
 * - the spec cannot switch the guard off (page.route, context.unrouteAll and a CDP session throw);
 * - the page's write, its request to another host, its redirect to an address outside the list, its service worker
 *   and its WebSocket are blocked before they leave: the stand-in never gets them, and the run fails naming them;
 * - the allowed requests pass and are logged one line each with the times the guard measured (connection, waiting
 *   for the first byte, download, total), the hop of an allowed redirect with the browser's own times, a request above
 *   100 ms marked slow, the query token removed; console errors and warnings are logged;
 * - the failed test keeps its screenshot and trace.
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

  test('blocks what is not on the list, logs every request and keeps the trace of the failure', async () => {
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
    expect(problems).toContain(`blocked POST ${standIn.url}/v1/write`);
    expect(problems).toContain('blocked GET http://localhost:1/elsewhere');
    expect(problems).toContain(`blocked GET ${standIn.url}/redirect-out`);
    expect(problems).toContain('WebSocket');

    // Nothing blocked reached the stand-in.
    for (const hit of ['POST /v1/write', 'GET /sw.js', 'GET /ws', 'GET /outside'])
      expect(standIn.hits).not.toContain(hit);
    expect(standIn.hits).toEqual(
      expect.arrayContaining(['GET /', 'GET /v1/read', 'GET /v1/slow', 'GET /redirect-in', 'GET /redirect-out']),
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

    expect(byPath('/v1/read', 'guard')?.url).toBe(`${standIn.url}/v1/read?token=%5Bremoved%5D&lang=en`);
    expect(byPath('/v1/slow', 'guard')?.slow).toBe(true);
    // The hop of the allowed redirect: the browser's own record, its times null where the browser gives none.
    const hop = byPath('/v1/read', 'browser');
    expect(hop).toMatchObject({ method: 'GET', status: 200, outcome: 'finished' });
    for (const key of ['connect_ms', 'wait_ms', 'download_ms', 'total_ms']) {
      expect(hop?.[key] === null || (typeof hop?.[key] === 'number' && (hop[key] as number) >= 0), key).toBe(true);
    }
    expect(byPath('/redirect-out', 'none')).toMatchObject({ outcome: 'blocked', status: 302 });
    expect(requests.find((line) => String(line.url).startsWith('http://localhost:1/'))).toMatchObject({
      outcome: 'blocked',
    });
    expect(requests.find((line) => String(line.url).startsWith('ws://'))).toMatchObject({ outcome: 'blocked' });

    const consoleLines = result.lines.filter((line) => line.type === 'console');
    expect(consoleLines.map((line) => line.level)).toEqual(expect.arrayContaining(['error', 'warning']));
    expect(result.stdout).not.toContain(STAND_IN_SECRET);

    // The failed test keeps its screenshot and trace.
    const kept = filesBelow(result.outputDir);
    expect(kept, `kept in ${result.outputDir}`).toEqual(expect.arrayContaining(['trace.zip']));
    expect(
      kept.some((file) => file.endsWith('.png')),
      `a screenshot in ${result.outputDir}`,
    ).toBe(true);
  });
});
