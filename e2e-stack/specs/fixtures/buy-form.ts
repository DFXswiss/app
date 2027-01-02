/**
 * The controls of the page /buy in the app's own design (src/components/buy/). Inside other pages and brands the page
 * keeps its earlier look, and /buy/info has that look everywhere; neither is read here.
 */

import { expect, type Locator, type Page } from '@playwright/test';

/** The amount the customer pays. */
export function spendAmountInput(page: Page): Locator {
  return page.getByRole('spinbutton', { name: 'You spend', exact: true });
}

/** The amount the customer gets; the label ends in "about" while the rate is no fixed one. */
export function getAmountInput(page: Page): Locator {
  return page.getByRole('spinbutton', { name: /^You get/ });
}

/** What an amount counts, at the right of its field. */
export function amountUnit(amount: Locator): Locator {
  return amount.locator('xpath=ancestor::div[following-sibling::span][1]/following-sibling::span[1]');
}

/** The asset the customer buys. */
export function assetSelect(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Asset', exact: true });
}

/** The address that receives the asset. */
export function addressSelect(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Target address', exact: true });
}

// Two to four currencies are segments side by side, more of them a list that opens.
function currencyControls(page: Page): { segments: Locator; list: Locator } {
  return {
    segments: page.getByRole('radiogroup', { name: 'Currency', exact: true }),
    list: page.getByRole('combobox', { name: 'Currency', exact: true }),
  };
}

/** The choice of the currency, whichever of its two forms the page shows. */
export function currencyChoice(page: Page): Locator {
  const { segments, list } = currencyControls(page);
  return segments.or(list);
}

/** The names a closed list offers: the first line of each entry. The list is closed again, and nothing is chosen. */
async function namesOfList(select: Locator): Promise<string[]> {
  await select.click();
  const options = select.page().getByRole('option');
  await expect(options.first()).toBeVisible();
  const names = await options.evaluateAll((entries) =>
    entries.map((entry) => (entry as HTMLElement).innerText.trim().split('\n')[0].trim()),
  );
  await select.click();
  await expect(options).toHaveCount(0);
  return names;
}

/** The assets the page offers. */
export function offeredAssets(page: Page): Promise<string[]> {
  return namesOfList(assetSelect(page));
}

/** The currencies the page offers. */
export async function offeredCurrencies(page: Page): Promise<string[]> {
  const { segments, list } = currencyControls(page);
  await expect(currencyChoice(page)).toBeVisible();
  if (await list.isVisible()) return namesOfList(list);
  return segments.getByRole('radio').evaluateAll((radios) => radios.map((radio) => (radio as HTMLInputElement).value));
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
