/**
 * The KYC step TaxResidence (tax self-certification of the crypto AEOI / CARF), end to end: a customer declares the
 * states of tax residence in the real frontend, the real API checks them against the country settings of its database
 * and stores the self-certification, and staff see it in the review tab Steuerdomizil.
 *
 * Needs an API with the step (DFXswiss/backend#6927; its `loc` configuration has the switch `kycTaxResidence` on) and
 * the app switch `kycTaxResidence`, which the test switch set has on. The open step is the starting state and is
 * written by SQL (docs/test-architecture.md); the country settings are the ones the API's migration seeds
 * (Switzerland takes no TIN, Austria one in the format 99-999/9999).
 */

import type { Page } from '@playwright/test';
import {
  cleanupCreatedData,
  createKycStep,
  createUser,
  expect,
  gotoWithSession,
  loginAs,
  test,
  waitForMatchingRow,
} from './fixtures';
import { testSwitches } from './fixtures/feature-switches';

test.describe.configure({ mode: 'serial' });

interface StepRow {
  status: string;
  result: string | null;
}

async function chooseCountry(page: Page, index: number, name: string): Promise<void> {
  await page.getByLabel('Country of tax residence').nth(index).click();
  await page.getByRole('button', { name, exact: true }).click();
}

test.describe('KYC step TaxResidence', () => {
  test.skip(!testSwitches().kycTaxResidence, 'the switch kycTaxResidence is off in the test switch set');

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('a customer declares Switzerland and Austria with its TIN, and staff see the self-certification', async ({
    page,
  }) => {
    const user = await createUser({ country: 'CH', tag: 'tax-residence' });
    const { kycStepId } = await createKycStep(user.userDataId, { name: 'TaxResidence', status: 'InProgress' });

    await gotoWithSession(page, '/kyc?step=TaxResidence', user.jwt);
    // a step link of the own account asks before it starts
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByText('Tax residence 1', { exact: true })).toBeVisible({ timeout: 20000 });

    // Switzerland takes no TIN
    await chooseCountry(page, 0, 'Switzerland');
    await expect(page.getByLabel('Tax identification number (TIN)')).toHaveCount(0);

    // Austria takes one in its format; the form refuses another format before it sends anything
    await page.getByRole('button', { name: 'Add another country of tax residence' }).click();
    await chooseCountry(page, 1, 'Austria');
    const tin = page.getByLabel('Tax identification number (TIN)');
    await tin.fill('12345');
    await tin.blur();
    await expect(page.getByText(/The TIN does not match the format of Austria/)).toBeVisible();
    await tin.fill('12-345/6789');
    await tin.blur();

    // an account without a stored date of birth is asked for it
    const birthday = page.getByLabel('Birthday');
    if (await birthday.isVisible()) await birthday.fill('1980-01-31');

    const next = page.getByRole('button', { name: 'Next' });
    await expect(next).toBeDisabled();
    await page.getByText(/^I confirm that the information in this self-certification/).click();
    await expect(next).toBeEnabled();
    await next.click();

    const step = await waitForMatchingRow<StepRow>(
      'SELECT status, result FROM kyc_step WHERE id = $1',
      [kycStepId],
      (row) => row.status !== 'InProgress',
      30000,
    );
    const result = JSON.parse(step.result ?? '{}');
    expect(result.confirmed).toBe(true);
    expect(result.taxResidences).toEqual([
      { country: expect.objectContaining({ symbol: 'CH' }) },
      { country: expect.objectContaining({ symbol: 'AT' }), tin: '12-345/6789' },
    ]);

    // staff review the submitted self-certification
    const staff = await loginAs('Compliance');
    await gotoWithSession(page, `/compliance/user/${user.userDataId}/kyc?tab=taxResidence`, staff.jwt);
    await expect(page.getByText('Selbstauskunft')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('12-345/6789')).toBeVisible();
  });
});
