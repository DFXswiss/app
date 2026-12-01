import { expect, Page, Route, test } from '@playwright/test';

/**
 * Visual regression for the admin newsletter screens (/dashboard/newsletter and /dashboard/newsletter/:key): the
 * list, the analytics of a sent newsletter with every number measured, and a newsletter that is not sent yet, whose
 * delivery and spam reports are not measured and whose consent is not stored.
 *
 * Auth is a synthetic Admin JWT and every API read is mocked with synthetic numbers. A green run proves the screens
 * render these answers. It does not prove production auth or that the API returns these shapes; the full-stack test
 * e2e-stack/specs/dashboard-newsletter.spec.ts checks the screens against the real API.
 */

function jwt(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 1,
    user: 1,
    role: 'Admin',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}.synthetic`;
}

const SENT = 'customer-update-2026-11';
const NEW = 'product-news-2026-12';

const NEWSLETTERS = [
  { key: SENT, status: 'Completed' },
  { key: NEW, status: 'NotStarted' },
];

const INFO: Record<string, unknown> = {
  [SENT]: {
    key: SENT,
    status: 'Completed',
    mailsPerMinute: 60,
    recipients: { total: 1000, pending: 0, sending: 0, sent: 968, failed: 4, skipped: 28 },
  },
  [NEW]: {
    key: NEW,
    status: 'NotStarted',
    recipients: { total: 0, pending: 0, sending: 0, sent: 0, failed: 0, skipped: 0 },
  },
};

const ANALYTICS: Record<string, unknown> = {
  [SENT]: {
    key: SENT,
    firstSentAt: '2026-11-20T08:00:00.000Z',
    lastSentAt: '2026-11-20T08:17:00.000Z',
    aggregatedAt: null,
    delivery: {
      measured: true,
      sent: 968,
      delivered: 949,
      deliveryRate: 0.9804,
      softBounces: 6,
      hardBounces: 13,
      bounceRate: 0.0196,
      pending: 0,
    },
    opens: {
      unique: 512,
      total: 801,
      openRate: 0.5395,
      uniqueByClient: { human: 287, appleProxy: 171, googleProxy: 48, otherProxy: 6 },
      overTime: [190, 96, 54, 31, 22, 18, 12, 9, 7, 6, 5, 4, 3, 2, 4, 1, 0, 2].map((uniqueOpens, hour) => ({
        hour,
        uniqueOpens,
      })),
    },
    clicks: {
      unique: 121,
      total: 164,
      clickToOpenRate: 0.2363,
      links: [
        { url: 'https://dfx.swiss/en/news', label: 'Read the update', total: 118, unique: 97, clickToOpenRate: 0.1895 },
        { url: 'https://dfx.swiss/en/faq', label: 'FAQ', total: 46, unique: 31, clickToOpenRate: 0.0605 },
      ],
    },
    unsubscribes: { count: 7, rate: 0.0074 },
    optionalMailOptOuts: { count: 4, rate: 0.0042 },
    spamReports: { measured: true, count: 1 },
  },
  [NEW]: {
    key: NEW,
    firstSentAt: null,
    lastSentAt: null,
    aggregatedAt: null,
    delivery: {
      measured: false,
      sent: 0,
      delivered: 0,
      deliveryRate: null,
      softBounces: 0,
      hardBounces: 0,
      bounceRate: null,
      pending: 0,
    },
    opens: {
      unique: 0,
      total: 0,
      openRate: null,
      uniqueByClient: { human: 0, appleProxy: 0, googleProxy: 0, otherProxy: 0 },
      overTime: [],
    },
    clicks: { unique: 0, total: 0, clickToOpenRate: null, links: [] },
    unsubscribes: { count: 0, rate: null },
    optionalMailOptOuts: { count: 0, rate: null },
    spamReports: { measured: false, count: null },
  },
};

const PREFLIGHT: Record<string, unknown> = {
  [SENT]: {
    addresses: 1051,
    hardBounced: 21,
    unsubscribed: 15,
    invalidAddress: 6,
    optedOut: 9,
    recipients: 1000,
    requiredNotice: false,
    consentStored: true,
    withoutConsent: 0,
  },
  [NEW]: {
    addresses: 1050,
    hardBounced: 34,
    unsubscribed: 0,
    invalidAddress: 6,
    optedOut: 0,
    recipients: 1010,
    requiredNotice: true,
    consentStored: false,
    withoutConsent: null,
  },
};

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installRoutes(page: Page): Promise<void> {
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== 'GET') return route.continue();
    if (['/v1/language', '/v1/fiat', '/v1/asset', '/v1/bankAccount', '/v1/country'].includes(path)) {
      return json(route, []);
    }
    if (path === '/v1/setting/infoBanner') return json(route, null);
    if (path === '/v1/newsletter') return json(route, NEWSLETTERS);

    const match = path.match(/^\/v1\/newsletter\/([^/]+)(?:\/(analytics|preflight))?$/);
    if (match) {
      const key = decodeURIComponent(match[1]);
      const source = match[2] === 'analytics' ? ANALYTICS : match[2] === 'preflight' ? PREFLIGHT : INFO;
      return json(route, source[key]);
    }
    await route.continue();
  });

  await page.route('**/v2/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/v2/user') {
      return json(route, {
        id: 1,
        activeAddress: { address: '0x0000000000000000000000000000000000000001', wallet: 'DFX' },
        addresses: [],
        kyc: { level: 50, status: 'Completed' },
        language: { id: 1, name: 'English', symbol: 'EN' },
      });
    }
    await route.continue();
  });
}

const shot = { fullPage: true, maxDiffPixels: 1000, animations: 'disabled' as const };

test.describe('Newsletter analytics - Visual Regression Tests', () => {
  // The send times are shown in the browser's zone, so the zone is pinned for a stable baseline.
  test.use({ timezoneId: 'Europe/Zurich', locale: 'en-US' });

  // The app scrolls inside its own container, so a full-page capture only shows the viewport: the viewport is as
  // high as the analytics report, preflight included.
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 2800 });
    await installRoutes(page);
  });

  async function open(page: Page, path: string, ready: string): Promise<void> {
    await page.goto(`${path}?session=${encodeURIComponent(jwt())}&lang=en`);
    await page.waitForLoadState('networkidle');
    await expect(page.getByText(ready).first()).toBeVisible();
    await page.waitForTimeout(500);
  }

  test('list', async ({ page }) => {
    await open(page, '/dashboard/newsletter', SENT);
    await expect(page).toHaveScreenshot('newsletter-01-list.png', shot);
  });

  test('analytics of a sent newsletter', async ({ page }) => {
    await open(page, `/dashboard/newsletter/${SENT}`, 'Addresses');
    await expect(page.getByText('Later')).toBeVisible();
    await expect(page).toHaveScreenshot('newsletter-02-analytics.png', shot);
  });

  test('newsletter not sent yet, not measured, consent not stored', async ({ page }) => {
    await open(page, `/dashboard/newsletter/${NEW}`, 'Addresses');
    await expect(page.getByText('Not stored')).toBeVisible();
    await expect(page.getByText(/legally required notice/)).toBeVisible();
    await expect(page).toHaveScreenshot('newsletter-03-not-sent.png', shot);
  });
});
