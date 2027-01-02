/**
 * Staff page /support/debug (useDebugQueryGuard, switch debugQuery): a structured query typed as JSON goes to the real
 * POST /v1/support/debug, and the page shows the API's rows or its error message.
 *
 * The harness opens the endpoint (`!SupportDebug` in DISABLED_PROCESSES of the api service in compose.yml). The case for the switched-off endpoint writes
 * the API's `disabledProcess` setting as its starting state and restores it afterwards (reality declaration in
 * docs/test-architecture.md). SuperAdmin has no harness wallet; the role list of the guard is covered by the unit test
 * src/__tests__/support-staff-guard.test.tsx.
 */

import type { Page } from '@playwright/test';
import {
  apiPost,
  createUser,
  expect,
  gotoWithSession,
  loginAs,
  normPath,
  openScreen,
  queryOne,
  queryRows,
  test,
  withDb,
} from './fixtures';
import { cleanupCreatedData } from './fixtures/factories';
import { testSwitch } from './fixtures/feature-switches';
import type { TestRole } from './fixtures/auth';
import { followSwitch } from './fixtures/follow-switch';
import { staffPagesOn } from './fixtures/staff-pages';
import { expectUnknownPage } from './fixtures/switch-off';

const PATH = '/support/debug';

function isDebugRequest(url: string, method: string): boolean {
  return method === 'POST' && new URL(url).pathname.endsWith('/v1/support/debug');
}

async function run(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Run' }).click();
}

async function expectRedirectedFromRoot(page: Page, message: string): Promise<void> {
  if (followSwitch('rootLoginRedirect')) {
    await expect.poll(() => normPath(new URL(page.url()).pathname), { message, timeout: 15000 }).toBe('/account');
  } else {
    await expect.poll(() => normPath(new URL(page.url()).pathname), { message, timeout: 15000 }).toBe('/');
  }
}

/** The answer of the API to a query, sent directly; polls while the process map is changing. */
async function debugStatus(jwt: string): Promise<number> {
  let status = 0;
  await apiPost(
    'support/debug',
    { table: 'asset', select: [{ kind: 'column', column: 'id' }], limit: 1 },
    {
      jwt,
      expectOk: false,
      onStatus: (s) => (status = s),
    },
  );
  return status;
}

test.describe.configure({ mode: 'serial' });

/** The switch debugQuery or internalPages off: the page is unreachable, no page links to it, and nothing sends a query. */
async function expectNoDebugQuery(page: Page): Promise<void> {
  const { jwt } = await loginAs('Debug');
  const queries: string[] = [];
  page.on('request', (request) => {
    if (isDebugRequest(request.url(), request.method())) queries.push(request.url());
  });
  await gotoWithSession(page, '/', jwt);
  await expectUnknownPage(page, process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test', PATH, '/e2e-no-such-page');
  await expect(page.getByRole('button', { name: 'Run' })).toHaveCount(0);
  // Only an Admin may open the sitemap; the entry beside the debug query shows that its support group has rendered.
  // The sitemap is a staff page itself: with internalPages off there is none that could link to the page.
  if (await staffPagesOn(page, 'Admin', '/sitemap')) {
    const { jwt: adminJwt } = await loginAs('Admin');
    await openScreen(page, '/sitemap', adminJwt);
    await expect(page.locator('a[href$="/templates"]')).toBeVisible({ timeout: 15000 });
    await expect(page.locator(`a[href$="${PATH}"]`)).toHaveCount(0);
  }
  expect(queries, 'queries sent to POST /v1/support/debug').toEqual([]);
}

test.describe('Support debug query', () => {
  // Every case of this file is a function of the switches debugQuery and internalPages (a staff page) in the switch set of
  // the run, recorded on each. While one is off, one case proves the page unreachable in place of the others, which are
  // then not declared, never skipped.
  test.beforeEach(() => {
    followSwitch('debugQuery');
    followSwitch('internalPages');
  });

  if (!testSwitch('debugQuery')) {
    test('/support/debug is no page of the app while the switch debugQuery is off', async ({ page }) => {
      await expectNoDebugQuery(page);
    });
    return;
  }

  if (!testSwitch('internalPages')) {
    test('/support/debug is no page of the app while the switch internalPages is off', async ({ page }) => {
      await expectNoDebugQuery(page);
    });
    return;
  }

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('/support/debug sends a customer through the root according to rootLoginRedirect', async ({ page }) => {
    const customer = await createUser({ tag: 'debug-query-customer', language: 'EN' });

    await gotoWithSession(page, PATH, customer.jwt);

    await expectRedirectedFromRoot(page, 'a customer may not open the debug query');
  });

  test('/support/debug sends a RealUnit staff member through the root according to rootLoginRedirect', async ({
    page,
  }) => {
    // RealUnit is staff, but not above Debug in the API's role hierarchy
    const { jwt } = await loginAs('RealUnit');

    await gotoWithSession(page, PATH, jwt);

    await expectRedirectedFromRoot(page, 'RealUnit may not open the debug query');
  });

  for (const role of ['Debug', 'Support', 'Compliance', 'Admin'] as TestRole[]) {
    test(`${role} runs the example query and sees the rows of the database`, async ({ page }) => {
      const { jwt } = await loginAs(role);
      const expected = await queryRows<{ id: number; uniqueName: string }>(
        'SELECT id, "uniqueName" FROM asset ORDER BY id ASC LIMIT 5',
      );
      expect(expected.length).toBeGreaterThan(0);

      await openScreen(page, PATH, jwt);
      const answer = page.waitForResponse((r) => isDebugRequest(r.url(), r.request().method()));
      await run(page);
      expect((await answer).status()).toBe(201);

      const table = page.getByRole('table', { name: 'Result' });
      // thead <th> cells map to ARIA role "cell" in this app, not "columnheader".
      await expect(table.locator('thead th')).toHaveText(['id', 'uniqueName']);
      const rows = table.locator('tbody tr');
      await expect(rows).toHaveCount(expected.length);
      for (const [index, asset] of expected.entries()) {
        await expect(rows.nth(index).getByRole('cell')).toHaveText([String(asset.id), asset.uniqueName]);
      }
      await expect(page.getByRole('alert')).toHaveCount(0);
    });
  }

  test('a filtered query shows exactly the matching row', async ({ page }) => {
    const { jwt } = await loginAs('Debug');
    const asset = await queryOne<{ id: number; uniqueName: string }>(
      'SELECT id, "uniqueName" FROM asset ORDER BY id DESC LIMIT 1',
    );
    if (!asset) throw new Error('the seed has no asset');

    await openScreen(page, PATH, jwt);
    await page.getByLabel('Query (JSON)').fill(
      JSON.stringify({
        table: 'asset',
        select: [{ kind: 'column', column: 'uniqueName', as: 'name' }],
        where: { kind: 'leaf', column: 'id', op: '=', value: asset.id },
        limit: 10,
      }),
    );
    await run(page);

    const table = page.getByRole('table', { name: 'Result' });
    await expect(table.locator('thead th')).toHaveText(['name']);
    await expect(table.locator('tbody tr')).toHaveCount(1);
    await expect(table.locator('tbody tr').getByRole('cell')).toHaveText([asset.uniqueName]);
  });

  test('a text that is not JSON is refused on the page and sends nothing', async ({ page }) => {
    const { jwt } = await loginAs('Support');
    let sent = 0;
    page.on('request', (r) => {
      if (isDebugRequest(r.url(), r.method())) sent++;
    });

    await openScreen(page, PATH, jwt);
    await page.getByLabel('Query (JSON)').fill('{ "table": "asset", ');
    await run(page);

    await expect(page.getByRole('alert')).toHaveText('The query is not valid JSON.');
    await expect(page.getByRole('table', { name: 'Result' })).toHaveCount(0);
    expect(sent).toBe(0);
  });

  test('a query the API refuses for two checks shows both checks of the API message', async ({ page }) => {
    const { jwt } = await loginAs('Support');

    await openScreen(page, PATH, jwt);
    // two failed checks: a table name the API's pattern refuses, and a limit below 1
    await page
      .getByLabel('Query (JSON)')
      .fill(JSON.stringify({ table: 'Asset', select: [{ kind: 'column', column: 'id' }], limit: 0 }));
    const answer = page.waitForResponse((r) => isDebugRequest(r.url(), r.request().method()));
    await run(page);

    const response = await answer;
    expect(response.status()).toBe(400);
    const body = (await response.json()) as { message: string[] };
    expect(Array.isArray(body.message)).toBe(true);
    expect(body.message.length).toBeGreaterThanOrEqual(2);
    expect(body.message.some((m) => m.includes('table'))).toBe(true);
    expect(body.message.some((m) => m.includes('limit'))).toBe(true);
    // @dfx.swiss/react hands the list on as one text (Error joins it with commas), and the page shows that text
    await expect(page.getByRole('alert')).toHaveText(body.message.join(','));
    await expect(page.getByRole('table', { name: 'Result' })).toHaveCount(0);
  });

  test('the endpoint switched off in the API shows "Endpoint disabled"', async ({ page }) => {
    test.setTimeout(300_000); // two waits of up to 120 s for the process map below
    const { jwt } = await loginAs('Debug');
    const before = await queryOne<{ value: string }>(`SELECT value FROM setting WHERE key = 'disabledProcess'`);

    // starting state: the API's own runtime switch lists SupportDebug (the process map is reloaded every 30 s), next
    // to the processes it lists already (scripts/up.sh), which stay off
    await withDb((client) =>
      client.query(
        `INSERT INTO setting (key, value) VALUES ('disabledProcess', $1)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify([...((before ? JSON.parse(before.value) : []) as string[]), 'SupportDebug'])],
      ),
    );
    try {
      await expect.poll(() => debugStatus(jwt), { timeout: 120000, intervals: [2500] }).toBe(403);

      await openScreen(page, PATH, jwt);
      const answer = page.waitForResponse((r) => isDebugRequest(r.url(), r.request().method()));
      await run(page);

      expect((await answer).status()).toBe(403);
      await expect(page.getByRole('alert')).toHaveText('Endpoint disabled');
      await expect(page.getByRole('table', { name: 'Result' })).toHaveCount(0);
    } finally {
      await withDb((client) =>
        before
          ? client.query(`UPDATE setting SET value = $1 WHERE key = 'disabledProcess'`, [before.value])
          : client.query(`DELETE FROM setting WHERE key = 'disabledProcess'`),
      );
      await expect.poll(() => debugStatus(jwt), { timeout: 120000, intervals: [2500] }).toBe(201);
    }
  });
});
