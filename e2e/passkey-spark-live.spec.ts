import { expect, imagesLoaded, test, type Locator, type Page } from './visual/fixtures';
import { portfolioAnswer, type PortfolioFixture } from './helpers/passkey-portfolio';
import { chooseDeskAction, openSettingsAtRest, waitForGlassRest } from './helpers/passkey-spec';
import {
  fulfillJson,
  openDesk,
  openSettingsGroup,
  registerThroughGuidance,
  WALLET_NETWORK_IDS,
  walletNetworks,
  type DeskAccountOptions,
} from './helpers/passkey-wallet';

// The Spark wallet of the open DFX Web Wallet on wallet-api's live events (passkey-live.ts, passkey-spark-live.ts) and
// its comparison with the Spark network (passkey-spark-refresh.ts). Each case that measures sends one event into the
// page's own stream and takes the time until the screen shows the change, in the page, up to the next frame. Every
// single value is written to the output of the run ("event to screen"); none of them fails a case, since no test judges
// a time (CONTRIBUTING.md, "Heavy tests and response times").
//
// What is real: the app with the stream reader, the hook of @dfx.swiss/react and the rendering. What is not: wallet-api.
// The stream is a ReadableStream the spec feeds behind `fetch`, the session of the device is the handbook's
// (window.__dfxHandbookSpark), whose reads answer at once, and the comparison is answered by page.route. A measured time
// is therefore the app's share; the network and wallet-api come on top.

test.describe.configure({ mode: 'parallel' });
test.use({ viewport: { width: 390, height: 844 } });

const T0 = '2026-12-01T10:00:00.000Z';
const NEW_API = { liveUpdates: true, sparkRefresh: true };

interface Payment {
  id: string;
  direction: 'in' | 'out';
  kind: 'lightning' | 'spark';
  status: 'pending' | 'completed' | 'failed';
  amountSats: number;
  feeSats: number;
  time: string;
  invoice: string | null;
  address: string | null;
  description: string | null;
}
interface Refresh {
  id: string;
  status: 'running' | 'done' | 'failed';
  requestedAt: string;
  finishedAt: string | null;
  errorCode: string | null;
}
// What wallet-api holds, as the reads of the page answer it.
interface Held {
  balanceSats: number;
  incoming: { count: number; amountSats: number } | null;
  payments: Payment[];
  refresh: Refresh | null;
}
interface Live {
  held: Held;
  // Reads of the state so far, and the streams opened.
  reads: number;
  streams: number;
  readyAt: number;
  send: (event: string, data: object) => void;
  close: () => void;
}
type LiveWindow = Window & { __sparkLive: Live };

// What the screen must show: `text` in an element of this test id, or anywhere. `gone`: it must show no more.
interface Shown {
  testId?: string;
  text: string;
  gone?: boolean;
}

function payment(patch: Partial<Payment>): Payment {
  return {
    id: '0b7c2d1e-3a4f-4b5c-8d6e-7f8091a2b3c4',
    direction: 'in',
    kind: 'spark',
    status: 'completed',
    amountSats: 700,
    feeSats: 0,
    time: T0,
    invoice: null,
    address: null,
    description: 'Coffee',
    ...patch,
  };
}

async function installWalletApi(page: Page, held: Held): Promise<void> {
  await page.addInitScript((initial: Held) => {
    const live: Live = {
      held: initial,
      reads: 0,
      streams: 0,
      readyAt: 0,
      send: () => undefined,
      close: () => undefined,
    };
    (window as unknown as LiveWindow).__sparkLive = live;
    const original = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.endsWith('/v1/wallet/events')) return original(input, init);
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => {
          live.streams += 1;
          live.send = (event, data) =>
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          live.close = () => controller.close();
          init?.signal?.addEventListener('abort', () => {
            try {
              controller.error(new DOMException('Aborted', 'AbortError'));
            } catch {
              // The stream had ended already.
            }
          });
          live.readyAt = performance.now();
          live.send('ready', {});
        },
      });
      return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    };
    const session = {
      sessionState: { status: 'running', attempt: 0 },
      on: () => () => undefined,
      state: () => {
        live.reads += 1;
        const { balanceSats, incoming, refresh } = live.held;
        return Promise.resolve({
          session: null,
          wallet: { status: 'idle', errorCode: null, balanceSats, syncedAt: '2026-12-01T10:00:00.000Z', incoming },
          refresh,
        });
      },
      payments: (query: { offset?: number } = {}) =>
        Promise.resolve({ payments: query.offset ? [] : live.held.payments }),
      sends: () => Promise.resolve({ sends: [] }),
      receive: (request: { method: string }) =>
        Promise.resolve({
          id: '5d0c7a52-7a0f-4a0e-9c53-2f1d8e3b6a11',
          method: request.method,
          amountSats: null,
          amountFiat: null,
          rate: null,
          description: null,
          status: 'ready',
          paymentRequest: `sparkrt1pgss${'9qxpqysgqumsaedlu'.repeat(3)}xk7sz8`,
          errorCode: null,
          invoiceExpiresAt: null,
          paid: null,
          paidAt: null,
          paymentId: null,
          createdAt: '2026-12-01T10:00:00.000Z',
          updatedAt: '2026-12-01T10:00:01.000Z',
        }),
    };
    (window as unknown as { __dfxHandbookSpark?: unknown }).__dfxHandbookSpark = session;
  }, held);
}

// The comparison route of wallet-api: what the next request answers, and how many arrived.
interface Comparison {
  requests: number;
  // The newest comparison it named.
  last: Refresh;
  answer: 'running' | 'done' | { status: number; body: Record<string, unknown> };
}

async function openHome(
  page: Page,
  {
    features = NEW_API,
    held = {},
    account,
    answer = 'done',
    merged,
    portfolio = 'registryOff',
  }: {
    features?: Record<string, boolean>;
    // By default wallet-api has its registry off: a home without the asset list. It names no balance, and its Lightning
    // notice says that a comparison runs.
    portfolio?: PortfolioFixture;
    held?: Partial<Held>;
    account?: DeskAccountOptions;
    answer?: Comparison['answer'];
    // The entries of wallet-api's merged history; absent, it is off and the Lightning payments are a list of their own.
    merged?: object[];
  } = {},
): Promise<Comparison> {
  await installWalletApi(page, { balanceSats: 21000, incoming: null, payments: [], refresh: null, ...held });
  const comparison: Comparison = {
    requests: 0,
    last: { id: 'r0', status: 'done', requestedAt: T0, finishedAt: T0, errorCode: null },
    answer,
  };
  let addresses = 0;
  page.on('requestfinished', (request) => {
    if (request.method() !== 'PUT' || !new URL(request.url()).pathname.endsWith('/wallet/addresses')) return;
    if ((request.postData() ?? '').includes('"spark"')) addresses += 1;
  });
  await openDesk(page, 'unlocked', true, {
    config: {
      families: { bitcoin: true, evm: false, spark: true },
      sparkNetwork: 'regtest',
      networks: walletNetworks(...WALLET_NETWORK_IDS),
      features,
    },
    sparkAccount: true,
    account,
    portfolio,
  });
  // After the routes of the desk, so that it answers before them.
  await page.route('**/v1/wallet/spark/refresh', (route) => {
    comparison.requests += 1;
    if (typeof comparison.answer === 'object') {
      return fulfillJson(route, comparison.answer.body, comparison.answer.status);
    }
    const requestedAt = new Date(Date.parse(T0) + comparison.requests * 1000).toISOString();
    comparison.last = {
      id: `r${comparison.requests}`,
      status: comparison.answer,
      requestedAt,
      finishedAt: comparison.answer === 'done' ? requestedAt : null,
      errorCode: null,
    };
    return fulfillJson(route, { refresh: comparison.last, joined: false }, 202);
  });
  if (merged) {
    await page.route(
      (url) => url.pathname.endsWith('/v1/wallet/history'),
      (route) => fulfillJson(route, { entries: merged, nextCursor: null }),
    );
  }
  await registerThroughGuidance(page);
  // Once by the sign-in of the package, once by the desk's own address sync: no late answer reaches a picture.
  await expect.poll(() => addresses, { timeout: 30000 }).toBeGreaterThanOrEqual(2);
  return comparison;
}

const COMPARING = 'Comparing with the Spark network…';
const notice = (page: Page): Locator => page.getByTestId('passkey-spark-notice');
// No home names the Lightning balance (21000 sats unless a case holds another): balances go by asset, never by network.
async function expectNoBalance(page: Page, sats = 21000): Promise<void> {
  await expect(page.getByTestId('passkey-spark-balance')).toHaveCount(0);
  await expect(page.getByText(`${sats} sats`)).toHaveCount(0);
}
const live = (page: Page): Promise<Pick<Live, 'reads' | 'streams'>> =>
  page.evaluate(() => {
    const { reads, streams } = (window as unknown as LiveWindow).__sparkLive;
    return { reads, streams };
  });

// The wallet rests: its stream is open, it has read the Spark wallet, and its first comparison has ended.
async function expectAtRest(page: Page): Promise<void> {
  await expect.poll(async () => (await live(page)).reads).toBeGreaterThan(0);
  await expect.poll(async () => (await live(page)).streams).toBe(1);
  // The load that `ready` started waits 250 ms (LIVE_DEBOUNCE_MS); an event during it would share it and look too fast.
  await page.waitForTimeout(1_000);
  await expect(notice(page)).toHaveCount(0);
  await expectNoBalance(page);
}

/**
 * Changes what wallet-api holds, tells it (`by`: one event of the kinds `kinds`, or the end of the stream, whose next one
 * begins with `ready`) and measures until the screen shows it.
 */
async function measure(
  page: Page,
  name: string,
  change: Partial<Held>,
  expected: Shown,
  by: 'event' | 'reconnect' = 'event',
  kinds: string[] = ['spark'],
): Promise<void> {
  const taken = await page.evaluate(
    ({ change, expected, by, kinds }) =>
      new Promise<{ total: number; afterReady: number }>((resolve, reject) => {
        const { __sparkLive: spark } = window as unknown as LiveWindow;
        const shown = (): boolean => {
          const elements: Element[] = expected.testId
            ? Array.from(document.querySelectorAll(`[data-testid="${expected.testId}"]`))
            : [document.body];
          const found = elements.some((element) => (element.textContent ?? '').includes(expected.text));
          return expected.gone ? !found : found;
        };
        const verb = expected.gone ? 'disappear' : 'show';
        if (shown()) {
          reject(new Error(`"${expected.text}" did ${verb} before the event`));
          return;
        }
        const limit = setTimeout(() => {
          observer.disconnect();
          reject(new Error(`"${expected.text}" did not ${verb} within 15 s`));
        }, 15_000);
        const observer = new MutationObserver(() => {
          if (!shown()) return;
          observer.disconnect();
          clearTimeout(limit);
          requestAnimationFrame(() => {
            const now = performance.now();
            resolve({ total: now - started, afterReady: now - spark.readyAt });
          });
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
        Object.assign(spark.held, change);
        const started = performance.now();
        if (by === 'event') spark.send('changed', { kinds });
        else spark.close();
      }),
    { change, expected, by, kinds },
  );
  const text =
    by === 'event'
      ? `${taken.total.toFixed(1)} ms`
      : `${taken.total.toFixed(1)} ms after the loss, ${taken.afterReady.toFixed(1)} ms after ready`;
  console.log(`event to screen: ${name}: ${text}`);
  test.info().annotations.push({ type: 'event to screen', description: `${name}: ${text}` });
}

async function reloadData(page: Page): Promise<Locator> {
  await openSettingsAtRest(page);
  await openSettingsGroup(page, 'Help');
  await page.getByRole('button', { name: 'Reload data' }).click();
  return page.getByRole('dialog', { name: 'Settings' });
}

test.describe('Spark wallet on live events', () => {
  test('shows a received Spark transfer while it is incoming, and then in the payments', async ({ page }) => {
    await openHome(page);
    await expectAtRest(page);
    await measure(
      page,
      'received Spark transfer, incoming',
      { incoming: { count: 1, amountSats: 700 } },
      { testId: 'passkey-spark-incoming', text: '700 sats' },
    );
    // Its amount is the one of the event; the home still names no balance.
    await expectNoBalance(page);
    await imagesLoaded(page);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-spark-incoming.png', { fullPage: true });

    await measure(
      page,
      'received Spark transfer, credited',
      { incoming: null, balanceSats: 21700, payments: [payment({})] },
      { testId: 'passkey-spark-payment', text: '700 sats' },
    );
    await expect(page.getByTestId('passkey-spark-incoming')).toHaveCount(0);
    await expect(page.getByTestId('passkey-spark-payment')).toHaveCount(1);
    await expectNoBalance(page, 21700);
  });

  test('shows a Lightning payment and the change of its status', async ({ page }) => {
    await openHome(page);
    await expectAtRest(page);
    const lightning = { kind: 'lightning', amountSats: 1500, invoice: 'lnbcrt15u1ptest', status: 'pending' } as const;
    await measure(
      page,
      'received Lightning payment',
      { balanceSats: 22500, payments: [payment(lightning)] },
      { testId: 'passkey-spark-payment', text: '1500 sats' },
    );
    await measure(
      page,
      'status change of a payment',
      { payments: [payment({ ...lightning, status: 'completed' })] },
      { testId: 'passkey-spark-payment', text: 'Completed' },
    );
  });

  test('shows a payment made elsewhere with the same seed', async ({ page }) => {
    await openHome(page);
    await expectAtRest(page);
    await measure(
      page,
      'payment made elsewhere with the same seed',
      { balanceSats: 18990, payments: [payment({ direction: 'out', amountSats: 2000, feeSats: 10 })] },
      { testId: 'passkey-spark-payment', text: '2000 sats' },
    );
    await expectNoBalance(page, 18990);
  });

  test('shows a Lightning payment in the merged history on its event', async ({ page }) => {
    const merged: object[] = [];
    await openHome(page, { features: { ...NEW_API, dfxHistory: true }, merged });
    await expectAtRest(page);
    // wallet-api writes the entry of the merged history itself and names it with the kind `history`.
    merged.push({
      id: 's-0b7c2d1e',
      kind: 'receive',
      state: 'completed',
      time: T0,
      legs: [{ assetId: 'Spark:BTC', amount: '0.00001', direction: 'in' }],
      fiatLegs: [],
      fees: [],
      paymentMethod: null,
    });
    await measure(
      page,
      'Lightning payment in the merged history (kind history)',
      {},
      { text: '+0.00001 BTC' },
      'event',
      ['history'],
    );
    await expect(page.getByTestId('passkey-spark-payment')).toHaveCount(0);
  });

  test('reads nothing by a timer while the stream works', async ({ page }) => {
    await openHome(page);
    await expectAtRest(page);
    const { reads } = await live(page);
    // Longer than the 15 s after which the wallet reads without a stream.
    await page.waitForTimeout(18_000);
    expect(await live(page)).toEqual({ reads, streams: 1 });
  });

  test('opens a lost stream again and shows what it missed', async ({ page }) => {
    test.setTimeout(120_000);
    await openHome(page);
    await expectAtRest(page);
    const missed = payment({ amountSats: 100 });
    // A stream lost right after it opened waits its first delay, at most a second.
    await measure(
      page,
      'stream lost shortly after it opened',
      { balanceSats: 21100, payments: [missed] },
      { testId: 'passkey-spark-payment', text: '100 sats' },
      'reconnect',
    );
    // One that worked for more than 30 s is opened again at once.
    await page.waitForTimeout(31_000);
    await measure(
      page,
      'stream lost after it had worked for 31 s',
      {
        balanceSats: 21350,
        payments: [payment({ id: '1c8d3e2f-4b50-4c6d-9e7f-8091a2b3c4d5', amountSats: 250 }), missed],
      },
      { testId: 'passkey-spark-payment', text: '250 sats' },
      'reconnect',
    );
  });
});

test.describe('Comparison of the Spark wallet with the Spark network', () => {
  test('starts when the wallet opens and shows that it runs until its end arrives', async ({ page }) => {
    const comparison = await openHome(page, { answer: 'running' });
    await expect(notice(page).getByRole('status')).toHaveText(COMPARING);
    expect(comparison.requests).toBe(1);
    await expect.poll(async () => (await live(page)).reads).toBeGreaterThan(0);
    await expect.poll(async () => (await live(page)).streams).toBe(1);
    await expectNoBalance(page);
    // As expectAtRest: the load that `ready` started has ended.
    await page.waitForTimeout(1_000);
    await imagesLoaded(page);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-spark-comparing.png', { fullPage: true });
    await measure(
      page,
      'comparison done, started by opening the wallet',
      { refresh: { ...comparison.last, status: 'done', finishedAt: T0 } },
      { testId: 'passkey-spark-notice', text: COMPARING, gone: true },
    );
    await expect(notice(page)).toHaveCount(0);
  });

  test('says nothing on a home with the asset list while it runs', async ({ page }) => {
    const comparison = await openHome(page, { portfolio: 'lightning', answer: 'running' });
    await expect(page.getByTestId('passkey-asset-value')).toContainText('0.001715 BTC');
    await expect.poll(() => comparison.requests).toBe(1);
    await page.waitForTimeout(1_000);
    await expect(notice(page)).toHaveCount(0);
    await expect(page.getByText(COMPARING)).toHaveCount(0);
  });

  test('runs for Reload data once however often it is asked, until its end arrives', async ({ page }) => {
    const comparison = await openHome(page);
    await expectAtRest(page);
    comparison.answer = 'running';
    const settings = await reloadData(page);
    await expect(settings.getByText(COMPARING)).toBeVisible();
    // The click scrolls only as far as the button needs; the picture is to show the whole line below it.
    await settings.getByText(COMPARING).scrollIntoViewIfNeeded();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-settings-comparing.png');
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(settings.getByText(COMPARING)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload data' })).toBeEnabled();
    // One when the wallet opened, one for both clicks.
    expect(comparison.requests).toBe(2);
    await measure(
      page,
      'comparison done, asked for with Reload data',
      { refresh: { ...comparison.last, status: 'done', finishedAt: T0 } },
      { text: 'Data reloaded.' },
    );
  });

  test('says that the limit of the account is reached, and that a comparison failed', async ({ page }) => {
    const comparison = await openHome(page);
    await expectAtRest(page);
    comparison.answer = {
      status: 429,
      body: { statusCode: 429, code: 'SparkRefreshRateLimited', message: 'SparkRefreshRateLimited', retryAfter: 42 },
    };
    const settings = await reloadData(page);
    await expect(
      settings.getByText('The wallet was compared with the Spark network too often. Try again in 42 seconds.'),
    ).toBeVisible();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-settings-compare-limit.png');

    comparison.answer = 'running';
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(settings.getByText(COMPARING)).toBeVisible();
    await measure(
      page,
      'comparison failed',
      { refresh: { ...comparison.last, status: 'failed', finishedAt: T0, errorCode: 'no-session' } },
      { text: 'The comparison with the Spark network failed. Please try again in a moment.' },
    );
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-settings-compare-failed.png');
  });

  test('says that a comparison took too long, in words of its own', async ({ page }) => {
    const comparison = await openHome(page);
    await expectAtRest(page);
    comparison.answer = 'running';
    const settings = await reloadData(page);
    await expect(settings.getByText(COMPARING)).toBeVisible();
    // wallet-api ends a comparison that got no end in its time with this code; the page's own deadline names the same.
    await measure(
      page,
      'comparison took too long',
      { refresh: { ...comparison.last, status: 'failed', finishedAt: T0, errorCode: 'timeout' } },
      { text: 'The comparison with the Spark network took too long. Please try again in a moment.' },
    );
    await settings
      .getByText('The comparison with the Spark network took too long. Please try again in a moment.')
      .scrollIntoViewIfNeeded();
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-settings-compare-timeout.png');
  });

  test('shows a comparison another device of the account started', async ({ page }) => {
    await openHome(page);
    await expectAtRest(page);
    const other: Refresh = { id: 'other', status: 'running', requestedAt: T0, finishedAt: null, errorCode: null };
    const requestedAt = '2026-12-01T11:00:00.000Z';
    await measure(
      page,
      'comparison of another device, running',
      { refresh: { ...other, requestedAt } },
      { testId: 'passkey-spark-notice', text: COMPARING },
    );
    await measure(
      page,
      'comparison of another device, done',
      { refresh: { ...other, requestedAt, status: 'done', finishedAt: requestedAt } },
      { testId: 'passkey-spark-notice', text: COMPARING, gone: true },
    );
  });
});

test.describe('Spark wallet with an older wallet-api', () => {
  test('reads every 15 s and reloads without a comparison, as before', async ({ page }) => {
    const comparison = await openHome(page, { features: {} });
    await expect.poll(async () => (await live(page)).reads).toBeGreaterThan(0);
    await expectNoBalance(page);
    const { reads } = await live(page);
    await expect.poll(async () => (await live(page)).reads, { timeout: 20_000 }).toBeGreaterThan(reads);
    const settings = await reloadData(page);
    await expect(settings.getByText('Data reloaded.', { exact: true })).toBeVisible();
    expect(comparison.requests).toBe(0);
    expect((await live(page)).streams).toBe(0);
  });

  test('says nothing of a route that is missing, and reads every 15 s again although the stream is open', async ({
    page,
  }) => {
    const comparison = await openHome(page, {
      answer: { status: 404, body: { statusCode: 404, code: 'NotFound', message: 'Not found' } },
    });
    await expectAtRest(page);
    const settings = await reloadData(page);
    await expect(settings.getByText('Data reloaded.', { exact: true })).toBeVisible();
    expect(comparison.requests).toBe(1);
    const { reads } = await live(page);
    await expect.poll(async () => (await live(page)).reads, { timeout: 20_000 }).toBeGreaterThan(reads);
    expect((await live(page)).streams).toBe(1);
  });
});

test.describe('Incoming payments on the other views', () => {
  const INCOMING = { incoming: { count: 1, amountSats: 700 } };

  test('shows them below the asset list while wallet-api names them, and in the row of Bitcoin with the portfolio', async ({
    page,
  }) => {
    const comparison = await openHome(page, { portfolio: 'lightning' });
    // wallet-api's holding, which is not the sum of its parts in the fixture (150 000 sats on Bitcoin and 21 000 on
    // Spark); the home has no Lightning row of its own.
    await expect(page.getByTestId('passkey-asset-value')).toContainText('0.001715 BTC');
    await expectNoBalance(page);
    await expect.poll(async () => (await live(page)).streams).toBe(1);
    await expect.poll(() => comparison.requests).toBe(1);
    // As expectAtRest: the load that `ready` started has ended.
    await page.waitForTimeout(1_000);
    const incoming = page.getByTestId('passkey-spark-incoming');
    await measure(page, 'received Spark transfer below the asset list, incoming', INCOMING, {
      testId: 'passkey-spark-incoming',
      text: '700 sats',
    });
    await imagesLoaded(page);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-home-spark-incoming.png', { fullPage: true });

    // Credited: wallet-api names it as incoming no more, and its portfolio does not hold it yet (the known defect in
    // docs/passkey-wallet.md). The payment is in the list of payments.
    await measure(
      page,
      'received Spark transfer below the asset list, credited, in the payments',
      { incoming: null, balanceSats: 21700, payments: [payment({})] },
      { testId: 'passkey-spark-payment', text: '700 sats' },
    );
    await expect(incoming).toHaveCount(0);
    await expect(page.getByTestId('passkey-asset-value')).toContainText('0.001715 BTC');

    // wallet-api has computed the portfolio with it, and says so.
    await page.route(
      (url) => url.pathname.endsWith('/v1/wallet/portfolio'),
      (route) => {
        const answer = JSON.stringify(portfolioAnswer(new URL(route.request().url()), 'lightning'));
        return fulfillJson(route, JSON.parse(answer.replace(/"21000"/g, '"21700"').replace(/"171500"/g, '"172200"')));
      },
    );
    await measure(
      page,
      'received Spark transfer in the row of Bitcoin (kind portfolio)',
      {},
      { testId: 'passkey-asset-value', text: '0.001722 BTC' },
      'event',
      ['portfolio'],
    );
  });

  test('shows them on the welcome view of an empty wallet', async ({ page }) => {
    // With Lightning on, only the merged history tells that the wallet has no payment yet.
    await openHome(page, {
      features: { ...NEW_API, dfxHistory: true },
      held: { balanceSats: 0 },
      account: { empty: true },
      merged: [],
      portfolio: 'empty',
    });
    await expect(page.getByTestId('passkey-welcome')).toBeVisible();
    await expect.poll(async () => (await live(page)).streams).toBe(1);
    await measure(page, 'first payment on the welcome view', INCOMING, {
      testId: 'passkey-spark-incoming',
      text: '700 sats',
    });
    await imagesLoaded(page);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-welcome-spark-incoming.png', { fullPage: true });
  });

  test('shows them under the Spark address on Receive', async ({ page }) => {
    await openHome(page);
    await expectAtRest(page);
    await chooseDeskAction(page, 'Receive');
    const receive = page.getByRole('region', { name: 'Receive' });
    await receive.getByRole('button', { name: 'Spark', exact: true }).click();
    await expect(receive.getByTestId('passkey-network-spark')).toBeVisible();
    await expect(receive.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', /^sparkrt1/);
    await measure(page, 'payment while its Spark address shows', INCOMING, {
      testId: 'passkey-spark-incoming',
      text: '700 sats',
    });
    await imagesLoaded(page);
    await waitForGlassRest(page);
    await expect(page).toHaveScreenshot('passkey-receive-spark-incoming.png', { fullPage: true });
  });
});
