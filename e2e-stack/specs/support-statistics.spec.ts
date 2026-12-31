/**
 * The statistics tab of the staff Support dashboard (/support/dashboard): the API computes the ticket statistics
 * (DFXswiss/backend support-issue-statistics.ts, trend buckets by the Zurich calendar on PostgreSQL) and the screen
 * shows the periods it names, the total and the trend, and asks again when the clerk switches the period.
 *
 * Seeds tickets of today through the real API and files them under the Support department (the Support role counts
 * only that department), so today's Zurich bucket holds them in every period, and checks the
 * screen against the statistics answer the page itself received.
 */

import type { Locator, Page, Response } from '@playwright/test';
import { expect, loginAs, openScreen, test } from './fixtures';
import { apiPut } from './fixtures/api-client';
import { cleanupCreatedData, createSupportIssue, createUser } from './fixtures/factories';
import { staffPagesOn } from './fixtures/staff-pages';

interface StatisticsAnswer {
  periodDays: number;
  total: number;
  granularity: 'day' | 'month';
  trend: { key: string; count: number }[];
  periods: { days: number }[];
}

// period label -> days and the number of trend buckets the API answers for it
const PERIODS = [
  { label: '7 days', days: 7, buckets: 7 },
  { label: '30 days', days: 30, buckets: 30 },
  { label: '6 months', days: 183, buckets: 6 },
  { label: '12 months', days: 365, buckets: 12 },
] as const;

function waitForStatistics(page: Page, days?: number): Promise<Response> {
  return page.waitForResponse((res) => {
    if (res.request().method() !== 'GET') return false;
    const url = new URL(res.url());
    if (!url.pathname.endsWith('/support/issue/statistics')) return false;
    return days === undefined ? !url.searchParams.has('days') : url.searchParams.get('days') === String(days);
  });
}

// The value of the "New tickets" card (the card label, not the chart heading of the same name).
function totalCard(page: Page): Locator {
  return page
    .locator('div.uppercase')
    .filter({ hasText: /^New tickets$/ })
    .locator('xpath=following-sibling::div[1]');
}

// The bars of the trend chart; each bar names its bucket and count in its title.
function trendBars(page: Page): Locator {
  return page
    .locator('div.bg-white')
    .filter({ has: page.getByRole('heading', { name: 'New tickets', exact: true }) })
    .locator('div[title]');
}

async function barCounts(page: Page): Promise<number[]> {
  const titles = await trendBars(page).evaluateAll((bars) => bars.map((bar) => bar.getAttribute('title') ?? ''));
  return titles.map((title) => Number(title.slice(title.lastIndexOf(':') + 1)));
}

async function expectScreenShows(page: Page, answer: StatisticsAnswer, buckets: number): Promise<void> {
  expect(answer.trend).toHaveLength(buckets);
  // every counted ticket falls into a bucket: the trend sums to the total
  expect(answer.trend.reduce((sum, b) => sum + b.count, 0)).toBe(answer.total);
  // the seeded tickets of today are in the newest bucket
  expect(answer.trend[answer.trend.length - 1].count).toBeGreaterThanOrEqual(2);

  await expect(totalCard(page)).toHaveText(String(answer.total), { timeout: 15000 });
  await expect(trendBars(page)).toHaveCount(buckets);
  expect(await barCounts(page)).toEqual(answer.trend.map((b) => b.count));
}

test.describe.configure({ mode: 'serial' });

test.describe('Support dashboard statistics (staff)', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('/support/dashboard statistics tab shows the periods, the total and the trend and switches the period', async ({
    page,
  }) => {
    if (!(await staffPagesOn(page, 'Support', '/support/dashboard'))) return;
    const { jwt } = await loginAs('Support');
    for (const n of [1, 2]) {
      // One customer per ticket: the API joins a second ticket of the same customer, type and reason to the first.
      const customer = await createUser({ tag: `supstats-cust-${n}`, language: 'EN' });
      const { supportIssueId } = await createSupportIssue(customer.jwt, {
        tag: `supstats-seed-${n}`,
        type: 'GenericIssue',
        name: `Statistics seed ${n}`,
        message: `Customer message ${n} for the statistics test`,
      });
      // A customer's new ticket has no department, and the Support role's statistics count only the Support
      // department: the clerk files it there through the API, as the dashboard does.
      await apiPut(`support/issue/${supportIssueId}`, { department: 'Support' }, { jwt });
    }

    await openScreen(page, '/support/dashboard', jwt);
    await expect(page.getByRole('heading', { name: 'Your support overview' })).toBeVisible();

    // Without a chosen period the screen asks for the API's default period (12 months).
    const defaultResponse = waitForStatistics(page);
    await page.getByRole('button', { name: 'Statistics', exact: true }).click();
    const defaultAnswer = (await (await defaultResponse).json()) as StatisticsAnswer;

    expect(defaultAnswer.periodDays).toBe(365);
    expect(defaultAnswer.granularity).toBe('month');
    expect(defaultAnswer.periods.map((p) => p.days)).toEqual(PERIODS.map((p) => p.days));
    for (const { label } of PERIODS) await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '12 months', exact: true })).toHaveClass(/bg-dfxBlue-400/);
    await expectScreenShows(page, defaultAnswer, 12);

    // Switching the period asks the API for that period and shows its answer.
    for (const { label, days, buckets } of PERIODS.filter((p) => p.days !== 365)) {
      const response = waitForStatistics(page, days);
      await page.getByRole('button', { name: label, exact: true }).click();
      const answer = (await (await response).json()) as StatisticsAnswer;

      expect(answer.periodDays).toBe(days);
      expect(answer.granularity).toBe(days > 30 ? 'month' : 'day');
      await expect(page.getByRole('button', { name: label, exact: true })).toHaveClass(/bg-dfxBlue-400/);
      await expectScreenShows(page, answer, buckets);
    }
  });
});
