import {
  LEGAL_NOTICE,
  SAMPLE_IBAN,
  addBankAccount,
  answer as choice,
  dangerZone,
  eachShot,
  menuEntry,
  openSettings,
  rowMenu,
  type AddAnswer,
  type Answer,
  type SettingsApi,
  type SettingsOptions,
  type ShotOptions,
} from './helpers/settings-page';
import { expect, test, type Page } from './visual/fixtures';

/**
 * Handbook baselines: what opens from the settings page (/settings) in the standalone app: the confirmations of a
 * deletion, renaming an address, editing and adding a bank account, each at rest, while it runs and after an error, on
 * a phone and on a desktop, light and dark.
 *
 * The session and every answer are synthetic (helpers/settings-page.ts). The spec only brings each state onto the
 * screen; the functions are proven in e2e-stack/specs/account.spec.ts.
 */

test.describe.configure({ mode: 'parallel' });

const ANSWERS: { answer: Answer; state: string }[] = [
  { answer: 'ok', state: 'rest' },
  { answer: 'hold', state: 'busy' },
  { answer: 'error', state: 'error' },
];
const PHONE_LIGHT: ShotOptions = { devices: ['phone'], themes: ['light'] };
const IBAN_PLACEHOLDER = 'XX XXXX XXXX XXXX XXXX X';

async function shoot(page: Page, api: SettingsApi, name: string, options: ShotOptions = {}): Promise<void> {
  // away from the button just pressed, so no picture depends on how far its hover got
  await page.mouse.move(0, 0);
  await eachShot(page, name, { height: 'screen', ...options }, (file) => expect(page).toHaveScreenshot(file));
  expect(api.unexpected, 'calls the fixtures do not know').toEqual([]);
}

/** Presses the last button of a form or confirmation and waits for the answer it gets. */
async function press(page: Page, name: string, answer: Answer): Promise<void> {
  const sent = page.waitForRequest((request) => request.method() !== 'GET' && /\/v[12]\//.test(request.url()));
  await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
  await sent;
  if (answer === 'error') await expect(page.getByText('Synthetic error of the API')).toBeVisible();
}

const CONFIRMATIONS: { name: string; text: string | RegExp; open: (page: Page) => Promise<void> }[] = [
  {
    name: 'delete-account',
    text: LEGAL_NOTICE,
    open: async (page) => {
      await dangerZone(page).click();
      await page.getByRole('button', { name: /^Delete account/ }).click();
    },
  },
  {
    name: 'delete-address',
    text: /Are you sure you want to delete the address/,
    open: async (page) => {
      await rowMenu(page, 'Savings').click();
      await menuEntry(page, 'Delete').click();
    },
  },
  {
    name: 'delete-bank-account',
    text: /Are you sure you want to delete the bank account/,
    open: async (page) => {
      await rowMenu(page, 'DE 3000').click();
      await menuEntry(page, 'Delete').click();
    },
  },
];

for (const { name, text, open } of CONFIRMATIONS) {
  for (const { answer, state } of ANSWERS) {
    test(`${name}, ${state}`, async ({ page }) => {
      const api = await openSettings(page, { change: answer });
      await open(page);
      await expect(page.getByRole('dialog').getByText(text)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
      if (answer !== 'ok') await press(page, 'Delete', answer);
      await shoot(page, api, `${name}-${state}`);
    });
  }
}

async function openRename(page: Page, options: SettingsOptions = {}): Promise<SettingsApi> {
  const api = await openSettings(page, options);
  await rowMenu(page, 'Savings').click();
  await menuEntry(page, 'Rename').click();
  await expect(page.getByPlaceholder('Address name')).toHaveValue('Savings');
  return api;
}

for (const { answer, state } of ANSWERS) {
  test(`rename-address, ${state}`, async ({ page }) => {
    const api = await openRename(page, { change: answer });
    if (answer !== 'ok') {
      await page.getByPlaceholder('Address name').fill('Long-term savings');
      await press(page, 'Save', answer);
    }
    await shoot(page, api, `rename-address-${state}`);
  });
}

test('rename-address, without a name', async ({ page }) => {
  const api = await openRename(page);
  await page.getByPlaceholder('Address name').fill('');
  await page.getByPlaceholder('Address name').blur();
  await expect(page.getByText('Mandatory field')).toBeVisible();
  await shoot(page, api, 'rename-address-invalid');
});

async function openEdit(page: Page, options: SettingsOptions = {}): Promise<SettingsApi> {
  const api = await openSettings(page, options);
  await rowMenu(page, 'Salary account').click();
  await menuEntry(page, 'Edit').click();
  await expect(page.getByPlaceholder('Label')).toHaveValue('Salary account');
  return api;
}

for (const { answer, state } of ANSWERS) {
  test(`edit-bank-account, ${state}`, async ({ page }) => {
    const api = await openEdit(page, { change: answer });
    if (answer !== 'ok') {
      await page.getByPlaceholder('Label').fill('Savings account');
      await press(page, 'Save', answer);
    }
    await shoot(page, api, `edit-bank-account-${state}`);
  });
}

test('edit-bank-account, another currency', async ({ page }) => {
  const api = await openEdit(page);
  const currency = choice(page.getByRole('dialog'), 'USD');
  await currency.click();
  await expect(currency).toBeChecked();
  await shoot(page, api, 'edit-bank-account-currency');
});

async function openAdd(page: Page, options: SettingsOptions = {}): Promise<SettingsApi> {
  const api = await openSettings(page, options);
  await addBankAccount(page).click();
  await expect(page.getByPlaceholder(IBAN_PLACEHOLDER)).toBeVisible();
  return api;
}

test('add-bank-account, rest', async ({ page }) => {
  const api = await openAdd(page);
  await shoot(page, api, 'add-bank-account-rest');
});

for (const lang of ['de', 'fr', 'it'] as const) {
  test(`add-bank-account in ${lang}`, async ({ page }) => {
    const api = await openAdd(page, { lang });
    await shoot(page, api, `add-bank-account-${lang}`, PHONE_LIGHT);
  });
}

test('add-bank-account, an invalid IBAN', async ({ page }) => {
  const api = await openAdd(page);
  await page.getByPlaceholder(IBAN_PLACEHOLDER).fill('CH00 0000 0000 0000 0000 0');
  await page.getByPlaceholder(IBAN_PLACEHOLDER).blur();
  await expect(page.getByText('Invalid pattern')).toBeVisible();
  await shoot(page, api, 'add-bank-account-invalid');
});

const ADD_ANSWERS: { add: AddAnswer; state: string; text?: string }[] = [
  { add: 'hold', state: 'busy' },
  { add: 'error', state: 'error', text: 'Synthetic error of the API' },
  { add: 'multi-account', state: 'multi-account', text: 'This is a multi-account IBAN' },
  {
    add: 'kyc-only',
    state: 'without-wallet',
    text: 'A bank account can only be added once a wallet is linked to this account.',
  },
  { add: 'ok', state: 'done', text: 'The bank account has been added' },
];

for (const { add, state, text } of ADD_ANSWERS) {
  test(`add-bank-account, ${state}`, async ({ page }) => {
    const api = await openAdd(page, { add });
    await page.getByPlaceholder(IBAN_PLACEHOLDER).fill(SAMPLE_IBAN);
    await page.getByPlaceholder('e.g. Deutsche Bank').fill('Holiday account');
    await press(page, 'Add bank account', 'ok');
    if (text) await expect(page.getByText(text)).toBeVisible();
    await shoot(page, api, `add-bank-account-${state}`);
  });
}
