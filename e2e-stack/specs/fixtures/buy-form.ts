/**
 * The controls of the page /buy in the app's own design (src/components/buy/). Inside other pages and brands the page
 * keeps its earlier look, and /buy/info has that look everywhere; neither is read here. The controls that are only read
 * stand in test-customer.ts, because the checks on a real environment read them too and may import listed modules only
 * (ALLOWED_LOCAL_MODULES of test-environments.ts); this file chooses entries and is not listed.
 */

import { expect, type Locator, type Page } from '@playwright/test';
import { assetSelect, currencyChoice, currencyControls } from './test-customer';

export { assetSelect, offeredAssets, offeredCurrencies, spendAmountInput } from './test-customer';

/** The amount the customer gets; the label ends in "about" while the rate is no fixed one. */
export function getAmountInput(page: Page): Locator {
  return page.getByRole('spinbutton', { name: /^You get/ });
}

/** The address that receives the asset. */
export function addressSelect(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Target address', exact: true });
}

async function chooseInList(select: Locator, name: string): Promise<void> {
  await select.click();
  await select.page().getByRole('option').filter({ hasText: name }).getByText(name, { exact: true }).first().click();
  await expect(select).toContainText(name);
}

export function chooseAsset(page: Page, name: string): Promise<void> {
  return chooseInList(assetSelect(page), name);
}

export async function chooseCurrency(page: Page, name: string): Promise<void> {
  const { segments, list } = currencyControls(page);
  await expect(currencyChoice(page)).toBeVisible();
  if (await list.isVisible()) return chooseInList(list, name);
  await segments.getByText(name, { exact: true }).click();
  await expect(segments.getByRole('radio', { name, exact: true })).toBeChecked();
}

/** A value of the payment information, by the name its copy button gives it, as "IBAN" or "Remittance info". */
export function paymentValue(page: Page, name: string): Locator {
  return page
    .getByRole('list', { name: 'Payment Information', exact: true })
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: `Copy ${name}`, exact: true }) })
    .locator('.ds-value');
}

/** The amount to transfer, which stands above the bank details. */
export function amountToTransfer(page: Page, currency: string): Locator {
  return page.getByText(`Amount in ${currency}`, { exact: true }).locator('xpath=following-sibling::p[1]/span[1]');
}

/** The line that opens the rate and the fees of the offer. */
export function rateDetails(page: Page): Locator {
  return page.getByRole('button', { name: /^Exchange rate/ });
}
