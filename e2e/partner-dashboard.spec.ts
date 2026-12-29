import { Buffer } from 'node:buffer';
import { expect, Page, Route, test } from './visual/fixtures';

type Scenario =
  | 'data'
  | 'empty'
  | 'incomplete'
  | 'error'
  | 'loading'
  | 'session-expired'
  | 'not-registered'
  | 'failed'
  | 'signal-off'
  | 'signal-absent';
type WalletMode = 'installed' | 'missing' | 'connection-rejected' | 'signature-pending' | 'signature-rejected';

const COMPANY_ADDRESS = '0x1111111111111111111111111111111111111111';
const TOKEN = `header.${Buffer.from(JSON.stringify({ role: 'ClientCompany' })).toString('base64url')}.signature`;
const BOOTSTRAP: Record<string, unknown> = {
  '/v1/language': [
    { id: 1, name: 'Deutsch', symbol: 'DE', foreignName: 'Deutsch', enable: true },
    { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    { id: 3, name: 'Français', symbol: 'FR', foreignName: 'Français', enable: true },
    { id: 4, name: 'Italiano', symbol: 'IT', foreignName: 'Italiano', enable: true },
  ],
  '/v1/fiat': [],
  '/v1/asset': [],
  '/v1/bankAccount': [],
  '/v1/country': [],
  '/v1/setting/infoBanner': {},
};
const VALUES = {
  CHF: { volume: '12345.67', buy: '10000.00', sell: '2345.67', average: '2057.61' },
  EUR: { volume: '4567.89', buy: '4000.00', sell: '567.89', average: '761.32' },
  USD: { volume: '8765.43', buy: '7000.00', sell: '1765.43', average: '1460.91' },
} as const;

function summaryBuckets(granularity: 'day' | 'week' | 'month', buy: string, sell: string, total: string) {
  const bucket = (from: string, to: string, populated: boolean) => ({
    from,
    to,
    volume: populated ? { buy, sell, total } : { buy: '0.00', sell: '0.00', total: '0.00' },
    transactions: populated ? { buy: 4, sell: 2, swap: 1, total: 7 } : { buy: 0, sell: 0, swap: 0, total: 0 },
  });
  if (granularity === 'week') {
    return [
      bucket('2026-11-15T23:00:00.000Z', '2026-11-22T22:59:59.999Z', false),
      bucket('2026-11-22T23:00:00.000Z', '2026-11-29T22:59:59.999Z', false),
      bucket('2026-11-29T23:00:00.000Z', '2026-12-06T22:59:59.999Z', true),
    ];
  }
  if (granularity === 'month') {
    return [
      bucket('2026-09-30T22:00:00.000Z', '2026-10-31T22:59:59.999Z', false),
      bucket('2026-10-31T23:00:00.000Z', '2026-11-30T22:59:59.999Z', false),
      bucket('2026-11-30T23:00:00.000Z', '2026-12-31T22:59:59.999Z', true),
    ];
  }
  return [bucket('2026-12-07T23:00:00.000Z', '2026-12-08T22:59:59.999Z', true)];
}

function summary(url: URL, scenario: Scenario) {
  const currency = (
    ['CHF', 'EUR', 'USD'].includes(url.searchParams.get('currency') ?? '') ? url.searchParams.get('currency') : 'CHF'
  ) as keyof typeof VALUES;
  const granularity = (
    ['day', 'week', 'month'].includes(url.searchParams.get('granularity') ?? '')
      ? url.searchParams.get('granularity')
      : 'day'
  ) as 'day' | 'week' | 'month';
  const days = Number(url.searchParams.get('days') ?? 30);
  const empty = scenario === 'empty';
  const values = VALUES[currency];
  const from =
    days === 365 ? '2025-12-08T23:00:00.000Z' : days === 90 ? '2026-09-09T22:00:00.000Z' : '2026-11-08T23:00:00.000Z';
  return {
    from,
    to: '2026-12-08T12:00:00.000Z',
    currency,
    granularity,
    volume: empty ? '0.00' : values.volume,
    transactions: empty ? 0 : 7,
    averageVolume: empty ? '0.00' : values.average,
    incompleteAmounts: scenario === 'incomplete' ? 2 : 0,
    assets: empty ? [] : [{ key: 'BTC', volume: values.volume, transactions: 6 }],
    fiats: empty ? [] : [{ key: currency, volume: values.volume, transactions: 6, currency }],
    blockchains: empty ? [] : [{ key: 'Bitcoin', volume: values.volume, transactions: 6 }],
    paymentMethods: empty ? [] : [{ key: 'bank-transfer', volume: values.volume, transactions: 6 }],
    buckets: empty ? [] : summaryBuckets(granularity, values.buy, values.sell, values.volume),
  };
}

async function json(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installWallet(page: Page, mode: WalletMode): Promise<void> {
  if (mode === 'missing') return;
  await page.addInitScript(
    ({ address, holdSignature, rejectConnection, rejectSignature }) => {
      const provider = {
        isMetaMask: true,
        on: () => undefined,
        request: async ({ method }: { method: string }) => {
          if (method === 'eth_accounts') return rejectConnection ? [] : [address];
          if (method === 'eth_requestAccounts') {
            if (rejectConnection) throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
            return [address];
          }
          if (method === 'personal_sign') {
            if (rejectSignature) throw Object.assign(new Error('Signature rejected'), { code: 4001 });
            if (holdSignature) {
              return new Promise<string>((resolve) => {
                void resolve;
              });
            }
            return `0x${'1'.repeat(130)}`;
          }
          if (method === 'eth_chainId') return '0x1';
          if (method === 'net_version') return '1';
          throw new Error(`Unexpected wallet method ${method}`);
        },
      };
      Object.defineProperty(window, 'ethereum', { configurable: true, value: provider });
    },
    {
      address: COMPANY_ADDRESS,
      holdSignature: mode === 'signature-pending',
      rejectConnection: mode === 'connection-rejected',
      rejectSignature: mode === 'signature-rejected',
    },
  );
}

async function installRoutes(page: Page, scenario: Scenario): Promise<() => void> {
  let releaseLoading = () => undefined;
  const loading = new Promise<void>((resolve) => {
    releaseLoading = resolve;
  });
  await page.route(/\/v[12]\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname: path } = url;
    const method = request.method();
    if (method === 'GET' && path in BOOTSTRAP) return json(route, BOOTSTRAP[path]);
    // AuthApi.getCompanyChallenge of the SDK: GET auth/challenge?address=… answers { challenge }.
    if (method === 'GET' && path === '/v1/auth/challenge') {
      return scenario === 'not-registered'
        ? json(route, { statusCode: 400, message: 'Not registered' }, 400)
        : json(route, { challenge: 'visual challenge' });
    }
    // The company sign-in carries the API's signal (DFXswiss/backend, payment-summary-access.ts): granted, off, or absent
    // as an API without the feature answers.
    if (method === 'POST' && path === '/v1/auth/signIn') {
      if (scenario === 'failed') return json(route, { statusCode: 500, message: 'Visual sign-in error' }, 500);
      if (scenario === 'signal-absent') return json(route, { accessToken: TOKEN }, 201);
      return json(
        route,
        { accessToken: TOKEN, capabilities: { canViewPaymentSummary: scenario !== 'signal-off' } },
        201,
      );
    }
    if (method === 'GET' && path === '/v2/kyc/client/payments/summary') {
      if (scenario === 'loading') await loading;
      if (scenario === 'error') return json(route, { statusCode: 500, message: 'Visual error' }, 500);
      if (scenario === 'session-expired') return json(route, { statusCode: 401, message: 'Expired' }, 401);
      return json(route, summary(url, scenario));
    }
    if (method === 'POST' && path === '/v1/log/clientError') return json(route, {}, 201);
    return json(route, { error: `Unexpected ${method} ${path}` }, 501);
  });
  return releaseLoading;
}

async function open(
  page: Page,
  scenario: Scenario = 'data',
  options: { signIn?: boolean; wallet?: WalletMode } = {},
): Promise<() => void> {
  await page.clock.setFixedTime(new Date('2026-12-08T12:00:00.000Z'));
  await installWallet(page, options.wallet ?? 'installed');
  const release = await installRoutes(page, scenario);
  await page.goto('/partner-dashboard?lang=en');
  if (options.signIn !== false) {
    await page.getByRole('button', { name: 'Sign in with wallet' }).click();
    if (scenario !== 'session-expired') {
      await expect(page.getByTestId('wallet-partner-dashboard-root')).toBeVisible({ timeout: 15000 });
    }
  }
  return release;
}

async function screenshot(page: Page, name: string): Promise<void> {
  await expect.poll(() => page.evaluate(() => Array.from(document.images).every((image) => image.complete))).toBe(true);
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot(name, { fullPage: true, animations: 'disabled' });
}

async function selectSummary(
  page: Page,
  testId: string,
  selection: { days: number; currency: string; granularity: string },
  kpiVolume: string,
): Promise<void> {
  const control = page.getByTestId(testId);
  const loaded = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.request().method() === 'GET' &&
      url.pathname === '/v2/kyc/client/payments/summary' &&
      url.searchParams.get('days') === String(selection.days) &&
      url.searchParams.get('currency') === selection.currency &&
      url.searchParams.get('granularity') === selection.granularity
    );
  });
  await control.click();
  expect((await loaded).status()).toBe(200);
  await expect(page.getByTestId('dashboard-loading')).toBeHidden();
  await expect(control).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('kpi-volume')).toContainText(kpiVolume);
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 720 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test.describe(`WalletPartner dashboard ${viewport.name}`, () => {
    test.beforeEach(async ({ page }) => page.setViewportSize(viewport));
    const shot = (state: string) => `partner-dashboard-${viewport.name}-${state}.png`;

    test('signed out', async ({ page }) => {
      await open(page, 'data', { signIn: false });
      await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toBeVisible();
      await screenshot(page, shot('01-signed-out'));
    });

    // The page is always light: the same shot as without the stored choice.
    test('signed out with the dark theme stored', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('dfx.srv.darkMode', 'true'));
      await open(page, 'data', { signIn: false });
      await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toBeVisible();
      await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/);
      await screenshot(page, shot('01-signed-out'));
    });

    test('signed in with CHF data', async ({ page }) => {
      await open(page);
      await expect(page.getByTestId('kpi-volume')).toContainText('12,345.67 CHF');
      await screenshot(page, shot('02-chf'));
    });

    test('EUR', async ({ page }) => {
      await open(page);
      await selectSummary(page, 'currency-eur', { days: 30, currency: 'EUR', granularity: 'day' }, '4,567.89 EUR');
      await screenshot(page, shot('03-eur'));
    });

    test('empty period', async ({ page }) => {
      await open(page, 'empty');
      await expect(page.getByTestId('dashboard-empty')).toBeVisible();
      await screenshot(page, shot('04-empty'));
    });

    test('incomplete amounts notice', async ({ page }) => {
      await open(page, 'incomplete');
      await expect(page.getByTestId('incomplete-amounts-notice')).toContainText('2 completed payments');
      await screenshot(page, shot('05-incomplete'));
    });

    test('summary error', async ({ page }) => {
      await open(page, 'error');
      await expect(page.getByTestId('dashboard-error')).toBeVisible();
      await screenshot(page, shot('06-error'));
    });

    test('USD', async ({ page }) => {
      await open(page);
      await selectSummary(page, 'currency-usd', { days: 30, currency: 'USD', granularity: 'day' }, '8,765.43 USD');
      await screenshot(page, shot('07-usd'));
    });

    test('week granularity', async ({ page }) => {
      await open(page);
      await selectSummary(
        page,
        'granularity-week',
        { days: 30, currency: 'CHF', granularity: 'week' },
        '12,345.67 CHF',
      );
      await screenshot(page, shot('08-week'));
    });

    test('month granularity', async ({ page }) => {
      await open(page);
      await selectSummary(
        page,
        'granularity-month',
        { days: 30, currency: 'CHF', granularity: 'month' },
        '12,345.67 CHF',
      );
      await screenshot(page, shot('09-month'));
    });

    test('transactions metric', async ({ page }) => {
      await open(page);
      await page.getByRole('tab', { name: 'Transactions' }).click();
      await expect(page.getByRole('heading', { name: 'Transaction history' })).toBeVisible();
      await screenshot(page, shot('10-transactions'));
    });

    test('volume table', async ({ page }) => {
      await open(page);
      await page.getByRole('button', { name: 'Show as table' }).click();
      await expect(page.getByRole('table', { name: 'Volume over time' })).toBeVisible();
      await screenshot(page, shot('11-volume-table'));
    });

    test('transactions table', async ({ page }) => {
      await open(page);
      await page.getByRole('tab', { name: 'Transactions' }).click();
      await page.getByRole('button', { name: 'Show as table' }).click();
      await expect(page.getByRole('table', { name: 'Transaction history' })).toBeVisible();
      await screenshot(page, shot('12-transactions-table'));
    });

    test('365 days', async ({ page }) => {
      await open(page);
      await selectSummary(page, 'period-365', { days: 365, currency: 'CHF', granularity: 'day' }, '12,345.67 CHF');
      await screenshot(page, shot('13-period-365'));
    });

    test('loading', async ({ page }) => {
      const release = await open(page, 'loading');
      await expect(page.getByTestId('dashboard-loading')).toBeVisible();
      await screenshot(page, shot('14-loading'));
      release();
    });

    test('session expired', async ({ page }) => {
      await open(page, 'session-expired');
      await expect(page.getByRole('alert')).toHaveText('Session expired. Please sign in again.');
      await screenshot(page, shot('15-session-expired'));
    });

    test('no wallet', async ({ page }) => {
      await open(page, 'data', { signIn: false, wallet: 'missing' });
      await page.getByRole('button', { name: 'Sign in with wallet' }).click();
      await expect(page.getByRole('alert')).toHaveText(
        'No browser wallet found. Install MetaMask or a compatible wallet.',
      );
      await screenshot(page, shot('16-no-wallet'));
    });

    test('address not registered', async ({ page }) => {
      await open(page, 'not-registered', { signIn: false });
      await page.getByRole('button', { name: 'Sign in with wallet' }).click();
      await expect(page.getByRole('alert')).toHaveText('This address is not linked to a WalletPartner account.');
      await screenshot(page, shot('17-not-registered'));
    });

    test('signature rejected', async ({ page }) => {
      await open(page, 'data', { signIn: false, wallet: 'signature-rejected' });
      await page.getByRole('button', { name: 'Sign in with wallet' }).click();
      await expect(page.getByRole('alert')).toHaveText('Signature rejected.');
      await screenshot(page, shot('18-signature-rejected'));
    });

    test('sign-in failed', async ({ page }) => {
      await open(page, 'failed', { signIn: false });
      await page.getByRole('button', { name: 'Sign in with wallet' }).click();
      await expect(page.getByRole('alert')).toHaveText('Sign-in failed. Please try again.');
      await screenshot(page, shot('19-sign-in-failed'));
    });

    test('90 days', async ({ page }) => {
      await open(page);
      await selectSummary(page, 'period-90', { days: 90, currency: 'CHF', granularity: 'day' }, '12,345.67 CHF');
      await screenshot(page, shot('20-period-90'));
    });

    test('sign-in pending', async ({ page }) => {
      await open(page, 'data', { signIn: false, wallet: 'signature-pending' });
      const signIn = page.getByRole('button', { name: 'Sign in with wallet' });
      await signIn.click();
      await expect(signIn).toBeDisabled();
      await expect(signIn).toHaveAttribute('aria-busy', 'true');
      await screenshot(page, shot('21-sign-in-pending'));
    });

    test('connection rejected', async ({ page }) => {
      await open(page, 'data', { signIn: false, wallet: 'connection-rejected' });
      await page.getByRole('button', { name: 'Sign in with wallet' }).click();
      await expect(page.getByRole('alert')).toHaveText(
        'Wallet connection rejected. Approve the connection in your wallet to sign in.',
      );
      await screenshot(page, shot('22-connection-rejected'));
    });

    // The app scrolls inside the layout's container, not the page, so a full-page screenshot ends with the first screen:
    // on a phone the breakdowns below it need their own state, scrolled to the end.
    if (viewport.name === 'mobile') {
      test('scrolled to the payment methods', async ({ page }) => {
        await open(page);
        const paymentMethods = page.getByTestId('bars-payment-methods');
        await expect(paymentMethods).toContainText('Bank transfer');
        await page.locator('.dfx-wallet-scroll').evaluate((container) => {
          container.scrollTop = container.scrollHeight;
        });
        await expect(paymentMethods).toBeInViewport();
        await screenshot(page, shot('23-payment-methods'));
      });
    }
  });
}

// What the layout puts around a screen: the wallet design, the page heading, the width and the padding.
function layoutOf(page: Page) {
  return page.locator('#app-root').evaluate((root) => {
    const content = root.querySelector('.dfx-layout-content');
    return {
      wallet: root.getAttribute('data-dfx-wallet'),
      shell: root.classList.contains('dfx-wallet-shell'),
      heading: root.querySelector('.dfx-wallet-page-heading')?.textContent ?? null,
      width: content?.getAttribute('data-dfx-width') ?? null,
      padding: content?.getAttribute('data-dfx-padding') ?? null,
    };
  });
}

// Without the API's signal the page answers like an unknown path: no statistics, no summary request, no error of its
// own (CONTRIBUTING.md, "No app pull request waits for the backend").
for (const scenario of ['signal-off', 'signal-absent'] as const) {
  test(`WalletPartner dashboard answers like an unknown path when the signal is ${scenario.slice(7)}`, async ({
    page,
  }) => {
    const summaryRequests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/v2/kyc/client/payments/summary') summaryRequests.push(request.url());
    });
    await open(page, scenario, { signIn: false });
    const signedIn = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/v1/auth/signIn',
    );
    await page.getByRole('button', { name: 'Sign in with wallet' }).click();
    expect((await signedIn).status()).toBe(201);

    await expect(page.getByRole('heading', { name: 'Oh, sorry, something went wrong' })).toBeVisible();
    // the page stays on its path like an unknown one; the app strips `lang` from every address once it has initialised
    // (urlParamsToRemove in src/contexts/app-handling.context.tsx), before or after this assertion
    await expect(page).toHaveURL(/\/partner-dashboard(?:\?|$)/u);
    await expect(page.getByTestId('wallet-partner-dashboard-root')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(summaryRequests).toEqual([]);

    // the same screen in the same layout as a path the app does not know
    const layout = await layoutOf(page);
    await page.goto('/partner-dashboard-unknown?lang=en');
    await expect(page.getByRole('heading', { name: 'Oh, sorry, something went wrong' })).toBeVisible();
    expect(layout).toEqual(await layoutOf(page));
  });
}
