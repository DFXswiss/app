import {
  addBankAccount,
  answer,
  dangerZone,
  eachShot,
  installSettingsApi,
  keepSavedMessage,
  menuEntry,
  openSettings,
  OPTIONAL_MAILS,
  option,
  optionalMails,
  rowMenu,
  select,
  settingsUrl,
  showDeleted,
  withoutOptionalMails,
  type SettingsApi,
  type ShotOptions,
} from './helpers/settings-page';
import { expect, test, type Page } from './visual/fixtures';

/**
 * Handbook baselines: the settings page (/settings) in the standalone app, in every state of the page itself, on a
 * phone and on a desktop, light and dark. What opens from it (delete, rename, edit, add) is in
 * settings-dialogs.spec.ts, and how it looks inside other pages in settings-embedded.spec.ts.
 *
 * The session is a synthetic unsigned JWT, every answer a synthetic fixture (helpers/settings-page.ts). The spec brings
 * the page into each state and takes its picture; it proves no function of the page
 * (e2e-stack/specs/account.spec.ts does). It also fails when the page sends a call the fixtures do not know.
 */

test.describe.configure({ mode: 'parallel' });

const PHONE_LIGHT: ShotOptions = { devices: ['phone'], themes: ['light'] };
// Opening the page calls exactly these; a display that is rebuilt adds none.
const CALLS_OF_THE_PAGE = [
  'GET /v1/asset',
  'GET /v1/bankAccount',
  'GET /v1/country',
  'GET /v1/fiat',
  'GET /v1/language',
  'GET /v1/mailPreference',
  'GET /v1/setting/infoBanner',
  'GET /v2/user',
];

async function shoot(page: Page, api: SettingsApi, name: string, options: ShotOptions = {}): Promise<void> {
  // away from the button just pressed, so no picture depends on how far its hover got
  await page.mouse.move(0, 0);
  await eachShot(page, name, options, (file) => expect(page).toHaveScreenshot(file));
  expect(api.unexpected, 'calls the fixtures do not know').toEqual([]);
}

test('the whole page, and the calls that open it', async ({ page }) => {
  const api = await openSettings(page);
  await shoot(page, api, 'whole');
  expect([...api.calls].sort()).toEqual(CALLS_OF_THE_PAGE);
});

test('without the Emails section, as in production', async ({ page }) => {
  const changed = await withoutOptionalMails(page);
  const api = await openSettings(page, { optionalMails: false });
  expect(changed(), 'values of optionalMails in the bundle').toBeGreaterThan(0);
  await expect(optionalMails(page)).toHaveCount(0);
  await shoot(page, api, 'without-emails');
  expect([...api.calls].sort()).toEqual(CALLS_OF_THE_PAGE.filter((call) => call !== 'GET /v1/mailPreference'));
});

for (const lang of ['de', 'fr', 'it'] as const) {
  test(`the whole page in ${lang}`, async ({ page }) => {
    const api = await openSettings(page, { lang, kyc: { phoneCallAccepted: true, preferredPhoneTimes: ['H9To10'] } });
    await dangerZone(page).click();
    await shoot(page, api, `whole-${lang}`, PHONE_LIGHT);
  });
}

test('empty lists', async ({ page }) => {
  const api = await openSettings(page, { banks: 'none', addresses: 'none' });
  await expect(page.getByText('No entries yet')).toHaveCount(2);
  await shoot(page, api, 'empty');
});

test('bank accounts while they load', async ({ page }) => {
  const api = await openSettings(page, { banks: 'hold' });
  await expect(rowMenu(page, 'Savings')).toBeVisible();
  await shoot(page, api, 'banks-loading');
});

test('bank accounts that could not be loaded', async ({ page }) => {
  const api = await openSettings(page, { banks: 'error' });
  await expect(rowMenu(page, 'Savings')).toBeVisible();
  await expect(addBankAccount(page)).toHaveCount(0);
  await shoot(page, api, 'banks-failed');
});

test('the choice of the language', async ({ page }) => {
  const api = await openSettings(page);
  await select(page, 'Language').click();
  await expect(option(page, /Italian/)).toBeVisible();
  await shoot(page, api, 'language-open');
});

test('a saved currency', async ({ page }) => {
  await keepSavedMessage(page);
  const api = await openSettings(page);
  await answer(page, 'EUR').click();
  await expect(page.getByTestId('settings-saved-currency')).toHaveText('Saved');
  await expect(answer(page, 'EUR')).toBeChecked();
  await shoot(page, api, 'currency-saved');
});

test('the menu of a bank account', async ({ page }) => {
  const api = await openSettings(page);
  // the second one: it is not the default, so its menu has every entry
  await rowMenu(page, 'DE 3000').click();
  await expect(menuEntry(page, 'Set default')).toBeVisible();
  await shoot(page, api, 'bank-menu');
});

test('the menu of an address', async ({ page }) => {
  const api = await openSettings(page);
  await rowMenu(page, 'Savings').click();
  await expect(menuEntry(page, 'Open Explorer')).toBeVisible();
  await shoot(page, api, 'address-menu');
});

test('the deleted addresses', async ({ page }) => {
  const api = await openSettings(page);
  await showDeleted(page).click();
  await expect(page.getByText('Old wallet', { exact: true })).toBeVisible();
  await shoot(page, api, 'deleted-addresses');
});

test('verification call accepted', async ({ page }) => {
  const api = await openSettings(page, { kyc: { phoneCallAccepted: true, preferredPhoneTimes: ['H9To10'] } });
  await expect(select(page, 'Preferred call time')).toHaveText('09:00 - 10:00');
  await shoot(page, api, 'call-accepted');
});

test('the choice of the call times', async ({ page }) => {
  const api = await openSettings(page, { kyc: { phoneCallAccepted: true, preferredPhoneTimes: ['H9To10'] } });
  await select(page, 'Preferred call time').click();
  await expect(option(page, '15:00 - 16:00')).toBeVisible();
  await shoot(page, api, 'call-times-open');
});

test('verification call refused', async ({ page }) => {
  const api = await openSettings(page, { kyc: { phoneCallAccepted: false } });
  await expect(answer(page, "No, don't call me")).toBeChecked();
  await shoot(page, api, 'call-refused');
});

test('without the verification call', async ({ page }) => {
  const api = await openSettings(page, { kyc: { phoneCallStatus: 'Completed' } });
  await expect(page.getByText('Verification Call')).toHaveCount(0);
  await shoot(page, api, 'without-call');
});

test('optional e-mails off', async ({ page }) => {
  const api = await openSettings(page, { mails: 'off' });
  await expect(optionalMails(page)).not.toBeChecked();
  await shoot(page, api, 'emails-off');
});

test('optional e-mails while they are saved', async ({ page }) => {
  const api = await openSettings(page, { change: 'hold' });
  await optionalMails(page).click();
  await expect(page.getByTestId('optional-mails-saving')).toBeVisible();
  await shoot(page, api, 'emails-saving');
});

test('optional e-mails that could not be loaded', async ({ page }) => {
  const api = await openSettings(page, { mails: 'error' });
  await expect(page.getByRole('alert').filter({ hasText: 'Synthetic error of the API' })).toBeVisible();
  await shoot(page, api, 'emails-load-error');
});

test('optional e-mails that could not be saved', async ({ page }) => {
  const api = await openSettings(page, { change: 'error' });
  await optionalMails(page).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Synthetic error of the API' })).toBeVisible();
  await shoot(page, api, 'emails-save-error');
});

test('the open danger zone', async ({ page }) => {
  const api = await openSettings(page);
  await dangerZone(page).click();
  await expect(page.getByRole('button', { name: 'Delete account' })).toBeVisible();
  await shoot(page, api, 'danger-zone');
});

test('the special code of a link above the page', async ({ page }) => {
  const api = await installSettingsApi(page);
  await page.goto(settingsUrl({ params: '&special-code=HANDBOOK-CODE' }));
  await expect(page.getByTestId('special-code-confirmation')).toBeVisible({ timeout: 30_000 });
  await expect(optionalMails(page)).toBeVisible();
  await shoot(page, api, 'special-code');
});

// --- With the keyboard alone --- //

/** The control that has the focus, by the beginning of its name. */
async function expectFocus(page: Page, name: string): Promise<void> {
  await expect(page.locator(':focus')).toHaveAccessibleName(
    new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
  );
}

/** Opens the menu of the address and goes to an entry of it, `steps` below the first one. */
async function openWithKeys(page: Page, entry: string, steps: number): Promise<void> {
  await rowMenu(page, 'Savings').focus();
  await page.keyboard.press('Enter');
  await expectFocus(page, 'Copy');
  for (let step = 0; step < steps; step++) await page.keyboard.press('ArrowDown');
  await expectFocus(page, entry);
}

test('the Tab key goes through the page in the order it is read', async ({ page }) => {
  await openSettings(page);
  await select(page, 'Language').focus();
  for (const name of [
    'Language',
    'CHF',
    'Add bank account',
    'Actions for Salary account',
    'Actions for DE 3000',
    'Connect your wallet',
    'Actions for DFX Bitcoin',
    'Actions for Savings',
    'Show deleted addresses',
    'Yes, call me',
    OPTIONAL_MAILS,
    'Danger Zone',
  ]) {
    await expectFocus(page, name);
    await page.keyboard.press('Tab');
  }

  // the line of the danger zone opens it, and its row comes next
  await dangerZone(page).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expectFocus(page, 'Delete account');
});

test('the arrow keys choose in a segmented choice and in a select', async ({ page }) => {
  await openSettings(page);
  await answer(page, 'CHF').focus();
  await page.keyboard.press('ArrowRight');
  await expect(answer(page, 'EUR')).toBeChecked();
  await expectFocus(page, 'EUR');

  await select(page, 'Language').focus();
  await page.keyboard.press('Enter');
  await expect(option(page, /Italian/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(option(page, /Italian/)).toHaveCount(0);
  await expectFocus(page, 'Language');
});

test('Escape closes a menu and gives the focus back to its button', async ({ page }) => {
  await openSettings(page);
  await openWithKeys(page, 'Delete', 3);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expectFocus(page, 'Actions for Savings');
});

test('a dialog keeps the focus and gives it back to the button that led to it', async ({ page }) => {
  await openSettings(page);
  await openWithKeys(page, 'Delete', 3);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Delete address?' });
  await expect(dialog).toBeVisible();
  await expectFocus(page, 'Close');
  for (const name of ['Delete', 'Cancel', 'Close']) {
    await page.keyboard.press('Tab');
    await expectFocus(page, name);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expectFocus(page, 'Actions for Savings');
});
