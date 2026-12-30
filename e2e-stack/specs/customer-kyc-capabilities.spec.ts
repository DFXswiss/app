/**
 * Customer KYC gates E2E — the screens follow the API's decisions on /v2/user (capabilities screeningNoticeRequired,
 * canRecommend, requestLimitIncrease, createSupportTicket) and the facts of the KYC answer (contactDataComplete,
 * personalDataComplete of GET /v2/kyc), not KYC level numbers of their own.
 *
 * Runs against the full stack (real frontend, NestJS API, Postgres; external HTTP mocked). Each case reads the
 * capability or fact from the real API for an account at a KYC level on either side of the API's threshold and checks
 * that the screen shows exactly what the API says.
 */

import { apiGet, apiPut, expect, gotoWithSession, loginAs, normPath, openScreen, queryRows, test } from './fixtures';
import { cleanupCreatedData, createUser } from './fixtures/factories';

interface KycDataFacts {
  contactDataComplete?: unknown;
  personalDataComplete?: unknown;
}

function apiBase(): string {
  return process.env.E2E_API_URL ?? 'http://api:3000';
}

/** The facts of the KYC info answer (GET /v2/kyc with the account's KYC code), as the KYC screens read them. */
async function kycFactsOf(jwt: string): Promise<KycDataFacts> {
  const user = await apiGet<{ kyc?: { hash?: string } }>('user', { jwt, version: 'v2' });
  const code = user.kyc?.hash;
  if (!code) throw new Error('GET /v2/user answered no kyc.hash');
  const res = await fetch(`${apiBase()}/v2/kyc`, { headers: { Accept: 'application/json', 'x-kyc-code': code } });
  if (!res.ok) throw new Error(`GET /v2/kyc failed: HTTP ${res.status} — ${await res.text()}`);
  return (await res.json()) as KycDataFacts;
}

/**
 * createUser always sets a mail, which completes the account's contact step; this takes the mail away again and opens
 * that step, as an account without a mail has it. A completed step would let the KYC flow go on past the contact form.
 */
async function clearMail(userDataId: number): Promise<void> {
  await queryRows(`UPDATE user_data SET mail = NULL WHERE id = $1`, [userDataId]);
  await queryRows(
    `UPDATE kyc_step SET status = 'InProgress', result = NULL WHERE "userDataId" = $1 AND name = 'ContactData'`,
    [userDataId],
  );
}

function pathOf(page: { url(): string }): string {
  return normPath(new URL(page.url()).pathname);
}

interface CustomerCapabilities {
  screeningNoticeRequired?: unknown;
  canRecommend?: unknown;
  requestLimitIncrease?: { available?: unknown; missingPrerequisite?: unknown };
  createSupportTicket?: { available?: unknown };
}

const SANCTION_NOTICE =
  'Note: Your account is not verified. Your transaction will only be processed if you do not have the same name as a sanctioned or politically exposed person.';

async function capabilitiesOf(jwt: string): Promise<CustomerCapabilities> {
  const user = await apiGet<{ capabilities?: CustomerCapabilities }>('user', { jwt, version: 'v2' });
  return user.capabilities ?? {};
}

test.describe('Customer KYC capabilities', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('/buy: the sanction notice follows screeningNoticeRequired', async ({ page }) => {
    test.setTimeout(180000);
    const { jwt: supportJwt } = await loginAs('Support');
    for (const kycLevel of [0, 30] as const) {
      const user = await createUser({
        tag: `kyc-cap-notice-${kycLevel}`,
        kycLevel,
        completePersonalData: true,
        language: 'EN',
      });
      const { screeningNoticeRequired } = await capabilitiesOf(user.jwt);
      expect(screeningNoticeRequired, `level ${kycLevel}`).toBe(kycLevel < 30);

      // The notice belongs to the payment details, which the API gives an account of these levels only with the
      // provisional approval of the support team; without them /buy shows the hint to verify and no notice.
      await apiPut(`support/${user.userDataId}/provisionalApproval`, { enabled: true }, { jwt: supportJwt });

      await openScreen(page, '/buy', user.jwt);
      await page.goto('/buy?asset-in=CHF&asset-out=ETH&amount-in=100&blockchain=Ethereum');
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('heading', { name: 'Payment Information' })).toBeVisible({ timeout: 45000 });
      await expect(page.getByText(SANCTION_NOTICE)).toHaveCount(screeningNoticeRequired === true ? 1 : 0);
    }
  });

  test('/account: the recommendation section follows canRecommend', async ({ page }) => {
    test.setTimeout(90000);
    for (const kycLevel of [30, 50] as const) {
      const user = await createUser({ tag: `kyc-cap-rec-${kycLevel}`, kycLevel, completePersonalData: true });
      const { canRecommend } = await capabilitiesOf(user.jwt);
      expect(canRecommend, `level ${kycLevel}`).toBe(kycLevel >= 50);

      await openScreen(page, '/account', user.jwt);
      await expect(page.getByText('Activity', { exact: true })).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole('heading', { name: 'Recommendations' })).toHaveCount(canRecommend === true ? 1 : 0);
    }
  });

  test('/support/issue: a limit request link leads to the KYC flow exactly when the API names the missing KYC', async ({
    page,
  }) => {
    test.setTimeout(90000);
    for (const kycLevel of [30, 50] as const) {
      const user = await createUser({ tag: `kyc-cap-limit-${kycLevel}`, kycLevel, completePersonalData: true });
      const { requestLimitIncrease, createSupportTicket } = await capabilitiesOf(user.jwt);
      expect(createSupportTicket?.available, 'an account with a mail may open a ticket').toBe(true);
      expect(requestLimitIncrease?.available, `level ${kycLevel}`).toBe(kycLevel >= 50);

      await openScreen(page, '/account', user.jwt);
      await page.goto('/support/issue?issue-type=LimitRequest');
      if (requestLimitIncrease?.available === true) {
        await expect(page.getByText('Issue type', { exact: true })).toBeVisible({ timeout: 15000 });
        expect(new URL(page.url()).pathname).toBe('/support/issue');
        // The link selects the limit request, and the form shows its fields.
        const issueTypeField = page.getByText('Issue type', { exact: true }).locator('xpath=../..');
        await expect(issueTypeField.locator('#dropDownButton')).toContainText('Limit increase request');
        await expect(page.getByText('Investment volume', { exact: true })).toBeVisible();
      } else {
        expect(requestLimitIncrease?.missingPrerequisite).toBe('Kyc');
        await expect.poll(() => new URL(page.url()).pathname, { timeout: 15000 }).toBe('/kyc');
      }
    }
  });

  test('/contact: the contact completion ends exactly when the KYC answer reports contactDataComplete', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const done = await createUser({ tag: 'kyc-fact-contact-10', kycLevel: 10, language: 'EN' });
    expect((await kycFactsOf(done.jwt)).contactDataComplete, 'level 10').toBe(true);
    await gotoWithSession(page, '/contact', done.jwt);
    await expect.poll(() => pathOf(page), { timeout: 15000 }).not.toBe('/contact');

    // Without a mail the contact data is not complete and the continued KYC flow asks for it on /contact.
    const open = await createUser({ tag: 'kyc-fact-contact-0', kycLevel: 0, language: 'EN' });
    await clearMail(open.userDataId);
    expect((await kycFactsOf(open.jwt)).contactDataComplete, 'level 0 without a mail').toBe(false);
    await gotoWithSession(page, '/contact', open.jwt);
    await expect(page.locator('input[name="email"]')).toBeVisible({ timeout: 25000 });
    expect(pathOf(page)).toBe('/contact');
  });

  test('/profile: the profile completion ends exactly when the KYC answer reports personalDataComplete', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const done = await createUser({
      tag: 'kyc-fact-profile-20',
      kycLevel: 20,
      language: 'EN',
      completePersonalData: true,
    });
    expect((await kycFactsOf(done.jwt)).personalDataComplete, 'level 20').toBe(true);
    await gotoWithSession(page, '/profile', done.jwt);
    await expect.poll(() => pathOf(page), { timeout: 15000 }).not.toBe('/profile');

    // The contact data is complete, the personal data is not: the continued KYC flow asks for it on /profile.
    const open = await createUser({
      tag: 'kyc-fact-profile-10',
      kycLevel: 10,
      language: 'EN',
      completePersonalData: false,
    });
    const facts = await kycFactsOf(open.jwt);
    expect(facts.contactDataComplete, 'level 10').toBe(true);
    expect(facts.personalDataComplete, 'level 10').toBe(false);
    await gotoWithSession(page, '/profile', open.jwt);
    await expect(page.getByText('Account Type', { exact: true })).toBeVisible({ timeout: 25000 });
    expect(pathOf(page)).toBe('/profile');
  });

  test('/link: an account with complete contact data goes back, one without finds no matching account', async ({
    page,
  }) => {
    test.setTimeout(90000);

    const linked = await createUser({ tag: 'kyc-fact-link-10', kycLevel: 10, language: 'EN' });
    expect((await kycFactsOf(linked.jwt)).contactDataComplete, 'level 10').toBe(true);
    await gotoWithSession(page, '/link', linked.jwt);
    await expect.poll(() => pathOf(page), { timeout: 15000 }).not.toBe('/link');

    // A level-0 account with a mail: the link continues the KYC flow, whose session completes the contact data with
    // that mail (level 10) without merging another account into this one - no account matched the mail.
    const unmatched = await createUser({ tag: 'kyc-fact-link-0', kycLevel: 0, language: 'EN' });
    expect((await kycFactsOf(unmatched.jwt)).contactDataComplete, 'level 0 before the link').toBe(false);
    await openScreen(page, '/link', unmatched.jwt);
    await expect(page.getByText('No matching account was found.', { exact: true })).toBeVisible({ timeout: 20000 });
    const after = await kycFactsOf(unmatched.jwt);
    expect(after.contactDataComplete, 'after the link').toBe(true);
    expect(after.personalDataComplete, 'after the link').toBe(false);
  });

  // The support form waits only for the mail the API asks for (createSupportTicket), whatever the KYC level: a level-0
  // account with a mail reaches the form, not the contact step.
  test('/support/issue: the ticket form follows createSupportTicket', async ({ page }) => {
    test.setTimeout(90000);

    const withMail = await createUser({ tag: 'kyc-cap-ticket-mail', kycLevel: 0, language: 'EN' });
    expect((await capabilitiesOf(withMail.jwt)).createSupportTicket?.available, 'level 0 with a mail').toBe(true);
    await openScreen(page, '/support/issue', withMail.jwt);
    await expect(page.getByText('Issue type', { exact: true })).toBeVisible({ timeout: 15000 });
    expect(pathOf(page)).toBe('/support/issue');

    const withoutMail = await createUser({ tag: 'kyc-cap-ticket-nomail', kycLevel: 0, language: 'EN' });
    await clearMail(withoutMail.userDataId);
    const { createSupportTicket } = await capabilitiesOf(withoutMail.jwt);
    expect(createSupportTicket, 'level 0 without a mail').toEqual({ available: false, missingPrerequisite: 'Email' });
    // The contact step asks for the second factor at once and moves on to /2fa, so its path is read from the navigations.
    const paths: string[] = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) paths.push(new URL(frame.url()).pathname);
    });
    await gotoWithSession(page, '/support/issue', withoutMail.jwt);
    await expect.poll(() => paths, { timeout: 15000 }).toContain('/account/mail');
  });
});
