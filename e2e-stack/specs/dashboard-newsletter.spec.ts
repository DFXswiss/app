/**
 * Newsletter analytics screens (useAdminGuard: Admin only).
 *
 * Routes claimed (registry/realunit-dashboard.ts → this file): /dashboard/newsletter and
 * /dashboard/newsletter/:key.
 *
 * Newsletters are defined in the API's code, so the list is never empty, and nothing in this file
 * writes newsletter rows: the admin walks from the dashboard to the list and into one newsletter,
 * and every number on the screen is checked against what the real API answers for the same admin
 * at that moment (status, recipient counts, delivery, opens, clicks, unsubscribes, spam reports and
 * the dry-run preflight).
 */

import type { Locator, Page } from '@playwright/test';
import { apiGet, expect, loginAs, normPath, openScreen, gotoWithSession, test } from './fixtures';

interface NewsletterListEntry {
  key: string;
  status: string;
}

interface NewsletterInfo {
  key: string;
  status: string;
  mailsPerMinute?: number;
  remainingLimit?: number;
  recipients: { total: number; pending: number; sending: number; sent: number; failed: number; skipped: number };
}

interface NewsletterPreflight {
  addresses: number;
  hardBounced: number;
  unsubscribed: number;
  invalidAddress: number;
  optedOut: number;
  recipients: number;
  requiredNotice: boolean;
  consentStored: boolean;
  withoutConsent: number | null;
}

interface NewsletterAnalytics {
  delivery: {
    measured: boolean;
    sent: number;
    delivered: number;
    deliveryRate: number | null;
    softBounces: number;
    hardBounces: number;
    bounceRate: number | null;
    pending: number;
  };
  opens: {
    unique: number;
    total: number;
    openRate: number | null;
    uniqueByClient: { human: number; appleProxy: number; googleProxy: number; otherProxy: number };
    overTime: { hour: number; uniqueOpens: number }[];
  };
  clicks: {
    unique: number;
    total: number;
    clickToOpenRate: number | null;
    links: { url: string; label: string; total: number; unique: number; clickToOpenRate: number | null }[];
  };
  unsubscribes: { count: number; rate: number | null };
  optionalMailOptOuts: { count: number; rate: number | null };
  spamReports: { measured: boolean; count: number | null };
}

const STATUS_TEXT: Record<string, string> = {
  NotStarted: 'Not started',
  Running: 'Running',
  Stopped: 'Stopped',
  Completed: 'Completed',
};

const rate = (value: number | null): string => (value === null ? '–' : `${(value * 100).toFixed(1)}%`);

function section(page: Page, title: string): Locator {
  return page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: title, exact: true }) });
}

function stat(container: Locator, label: string): Locator {
  return container.locator(`xpath=.//dt[normalize-space()="${label}"]/following-sibling::dd[1]`);
}

async function expectStats(container: Locator, values: Record<string, string | number>): Promise<void> {
  for (const [label, value] of Object.entries(values)) {
    await expect(stat(container, label), label).toHaveText(String(value));
  }
}

test.describe('Newsletter analytics', () => {
  test('plain User role is denied the newsletter screens and the newsletter API', async ({ page }) => {
    const { jwt } = await loginAs('User');

    for (const target of ['/dashboard/newsletter', '/dashboard/newsletter/any-key']) {
      await gotoWithSession(page, target, jwt);
      await page.waitForLoadState('networkidle');
      await expect
        .poll(() => normPath(new URL(page.url()).pathname), { message: `User must leave ${target}`, timeout: 15000 })
        .not.toBe(normPath(target));
    }

    let status: number | undefined;
    await apiGet('newsletter', { jwt, expectOk: false, onStatus: (s) => (status = s) });
    expect(status, 'GET /v1/newsletter must reject a plain User role').toBe(403);
  });

  test('admin opens a newsletter from the dashboard and sees the numbers of the API', async ({ page }) => {
    const { jwt } = await loginAs('Admin');
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    const list = await apiGet<NewsletterListEntry[]>('newsletter', { jwt });
    expect(list.length, 'the API defines at least one newsletter in code').toBeGreaterThan(0);
    const [first] = list;

    // dashboard → list
    await openScreen(page, '/dashboard', jwt);
    await page.getByText('Newsletter', { exact: true }).click();
    await expect.poll(() => normPath(new URL(page.url()).pathname)).toBe('/dashboard/newsletter');

    for (const entry of list) {
      const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: entry.key, exact: true }) });
      await expect(row).toContainText(STATUS_TEXT[entry.status]);
    }

    // list → one newsletter
    const path = `newsletter/${encodeURIComponent(first.key)}`;
    await page.getByRole('cell', { name: first.key, exact: true }).click();
    await expect
      .poll(() => normPath(new URL(page.url()).pathname))
      .toBe(`/dashboard/newsletter/${encodeURIComponent(first.key)}`);
    await expect(section(page, 'Preflight (dry run)').locator('dt').first()).toBeVisible({ timeout: 30000 });

    const [info, analytics, preflight] = await Promise.all([
      apiGet<NewsletterInfo>(path, { jwt }),
      apiGet<NewsletterAnalytics>(`${path}/analytics`, { jwt }),
      apiGet<NewsletterPreflight>(`${path}/preflight`, { jwt }),
    ]);

    const header = section(page, info.key);
    await expectStats(header, {
      Status: STATUS_TEXT[info.status],
      'Mails per minute': info.mailsPerMinute ?? '–',
      'Remaining limit': info.remainingLimit ?? '–',
      Total: info.recipients.total,
      'Not yet sent': info.recipients.pending,
      Sending: info.recipients.sending,
      Sent: info.recipients.sent,
      Failed: info.recipients.failed,
      Skipped: info.recipients.skipped,
    });

    const { delivery, opens, clicks, unsubscribes, spamReports } = analytics;
    const measured = (value: string | number) => (delivery.measured ? value : 'Not measured');
    await expectStats(section(page, 'Delivery'), {
      Sent: delivery.sent,
      Delivered: measured(delivery.delivered),
      'Delivery rate': measured(rate(delivery.deliveryRate)),
      'Still pending': measured(delivery.pending),
      'Soft bounces': measured(delivery.softBounces),
      'Hard bounces': measured(delivery.hardBounces),
      'Bounce rate': measured(rate(delivery.bounceRate)),
    });

    const opensSection = section(page, 'Opens');
    await expectStats(opensSection, {
      'Open rate': rate(opens.openRate),
      'Unique opens': opens.unique,
      'Total opens': opens.total,
      Human: opens.uniqueByClient.human,
      'Apple proxy': opens.uniqueByClient.appleProxy,
      'Google proxy': opens.uniqueByClient.googleProxy,
      'Other proxy': opens.uniqueByClient.otherProxy,
    });
    await expect(opensSection).toContainText('Apple Mail Privacy Protection, Gmail image proxy');
    if (opens.overTime.length === 0) await expect(opensSection).toContainText('No opens yet');
    else
      await expect(
        opensSection.getByRole('list', { name: 'Unique opens over time' }).getByRole('listitem'),
      ).toHaveCount(Math.min(opens.overTime.length, 12) + (opens.overTime.length > 12 ? 1 : 0));

    const clicksSection = section(page, 'Clicks');
    await expectStats(clicksSection, {
      'Click-to-open rate': rate(clicks.clickToOpenRate),
      'Unique clicks': clicks.unique,
      'Total clicks': clicks.total,
    });
    if (clicks.links.length === 0) await expect(clicksSection).toContainText('No links');
    for (const link of clicks.links) {
      const row = clicksSection.getByRole('row').filter({ hasText: link.url });
      await expect(row.getByRole('cell')).toHaveText([
        link.url,
        link.label,
        String(link.total),
        String(link.unique),
        rate(link.clickToOpenRate),
      ]);
    }

    await expectStats(section(page, 'Unsubscribes and spam reports'), {
      Unsubscribes: unsubscribes.count,
      'Unsubscribe rate': rate(unsubscribes.rate),
      'Unsubscribed from all e-mails': analytics.optionalMailOptOuts.count,
      'Rate unsubscribed from all e-mails': rate(analytics.optionalMailOptOuts.rate),
      'Spam reports': spamReports.measured && spamReports.count !== null ? spamReports.count : 'Not measured',
    });

    const preflightSection = section(page, 'Preflight (dry run)');
    await expectStats(preflightSection, {
      Addresses: preflight.addresses,
      'Hard bounced': preflight.hardBounced,
      Unsubscribed: preflight.unsubscribed,
      'Unsubscribed from all e-mails': preflight.optedOut,
      'Invalid address': preflight.invalidAddress,
      Recipients: preflight.recipients,
      'Without consent': preflight.withoutConsent ?? (preflight.consentStored ? '–' : 'Not stored'),
    });
    expect(
      preflight.addresses,
      'addresses = recipients + invalid address + hard bounced + unsubscribed + opted out',
    ).toBe(
      preflight.recipients +
        preflight.invalidAddress +
        preflight.hardBounced +
        preflight.unsubscribed +
        preflight.optedOut,
    );
    await expect(preflightSection.getByText(/legally required notice/)).toHaveCount(preflight.requiredNotice ? 1 : 0);

    expect(pageErrors, `uncaught pageerror: ${pageErrors.join('; ')}`).toEqual([]);
  });
});
