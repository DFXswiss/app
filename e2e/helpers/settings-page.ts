import { expect, imagesLoaded, type FrameLocator, type Locator, type Page, type Route } from '../visual/fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './invite-config';

// The settings page (/settings) for its visual specs: the DFX API answered from synthetic fixtures, the steps that
// bring the page into a state, and the pictures of that state. Every call the fixtures do not answer is collected in
// `unexpected`, which each spec asserts to be empty, so the page cannot gain a call unnoticed.
//
// No production data: public sample IBANs, addresses of the EIP-55 and BIP-173 examples, example.com and
// example.invalid.

export const LEGAL_NOTICE =
  'Deleting your account ends our business relationship. Under Swiss law we are required to retain all data for 10 years and then permanently delete it.';
export const OPTIONAL_MAILS = 'Optional emails (newsletters, marketing, announcements, community invitations)';
export const SAMPLE_IBAN = 'CH93 0076 2011 6238 5295 7';

const ETH_ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const BTC_ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const DELETED_ADDRESS = '0x8617E340B3D01FA5F11F306F4090FD50E238070D';

const LANGUAGES = [
  { id: 1, name: 'German', foreignName: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', foreignName: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'French', foreignName: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italian', foreignName: 'Italiano', symbol: 'IT', enable: true },
];

const CURRENCIES = [
  { id: 1, name: 'CHF', buyable: true, sellable: true },
  { id: 2, name: 'EUR', buyable: true, sellable: true },
  { id: 3, name: 'USD', buyable: true, sellable: true },
];

const COUNTRIES = [
  ['CH', 'Switzerland'],
  ['DE', 'Germany'],
].map(([symbol, name], index) => ({
  id: index + 1,
  symbol,
  name,
  foreignName: name,
  locationAllowed: true,
  ibanAllowed: true,
  kycAllowed: true,
  kycOrganizationAllowed: true,
  nationalityAllowed: true,
  cardAllowed: true,
}));

const BANK_ACCOUNTS = [
  {
    id: 1,
    iban: 'CH9300762011623852957',
    label: 'Salary account',
    active: true,
    default: true,
    preferredCurrency: CURRENCIES[0],
  },
  // without a label the row is named by the country and the last four digits
  { id: 2, iban: 'DE89370400440532013000', active: true, default: false, preferredCurrency: CURRENCIES[1] },
];

const ADDRESSES = [
  {
    address: ETH_ADDRESS,
    label: 'Savings',
    wallet: 'MetaMask',
    blockchains: ['Ethereum'],
    explorerUrl: 'https://example.invalid/eth',
    isCustody: false,
  },
  {
    address: BTC_ADDRESS,
    wallet: 'DFX Bitcoin',
    blockchains: ['Bitcoin'],
    explorerUrl: 'https://example.invalid/btc',
    isCustody: false,
  },
];

const DISABLED_ADDRESSES = [
  {
    address: DELETED_ADDRESS,
    wallet: 'Old wallet',
    blockchains: ['Ethereum'],
    explorerUrl: 'https://example.invalid/old',
    isCustody: false,
  },
];

// How a request that loads or changes something ends: answered, never (the busy state) or with an error.
export type Answer = 'ok' | 'hold' | 'error';
// The answer of POST /v1/bankAccount: also the two refusals the form explains with a way out.
export type AddAnswer = Answer | 'multi-account' | 'kyc-only';

export interface SettingsOptions {
  banks?: 'two' | 'none' | 'hold' | 'error';
  addresses?: 'two' | 'none';
  kyc?: Record<string, unknown>;
  optionalMails?: boolean;
  mails?: 'on' | 'off' | 'error';
  /** PUT /v1/mailPreference, PUT and DELETE of the user, an address and a bank account. */
  change?: Answer;
  add?: AddAnswer;
  lang?: 'en' | 'de' | 'fr' | 'it';
  /** Further parameters of the address, for example `&borderless=true`. */
  params?: string;
}

export interface SettingsApi {
  /** Every answered call, once, as `METHOD path`. */
  calls: Set<string>;
  unexpected: string[];
}

const API_ERROR = { statusCode: 500, message: 'Synthetic error of the API' };

const REFUSALS = {
  'multi-account': { statusCode: 400, code: 'MULTI_ACCOUNT_IBAN', message: 'Multi-account IBAN' },
  'kyc-only': { statusCode: 400, code: 'KYC_ONLY_ACCOUNT', message: 'KYC only account' },
};

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function session(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = { account: 1, user: 1, role: 'User', address: ETH_ADDRESS, blockchains: ['Ethereum'], exp: 4102444800 };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(token)}.synthetic`;
}

function languageOf(options: SettingsOptions): (typeof LANGUAGES)[number] | undefined {
  return LANGUAGES.find(({ symbol }) => symbol.toLowerCase() === (options.lang ?? 'en'));
}

function userOf(options: SettingsOptions): Record<string, unknown> {
  const addresses = options.addresses === 'none' ? [] : ADDRESSES;
  return {
    id: 1,
    accountId: 1,
    activeAddress: addresses[0],
    addresses,
    disabledAddresses: options.addresses === 'none' ? [] : DISABLED_ADDRESSES,
    mail: 'settings.page@example.com',
    currency: CURRENCIES[0],
    language: languageOf(options),
    kyc: { hash: '', level: 20, status: 'InProgress', dataComplete: true, ...options.kyc },
    capabilities: { screeningNoticeRequired: true },
  };
}

/** Answers every call of the settings page; a call it does not know gets 501 and is collected. */
export async function installSettingsApi(page: Page, options: SettingsOptions = {}): Promise<SettingsApi> {
  const api: SettingsApi = { calls: new Set(), unexpected: [] };
  const user = userOf(options);
  const banks = options.banks === 'none' ? [] : BANK_ACCOUNTS;

  // undefined: the request stays open
  function change(route: Route, answer: Answer | undefined, body: unknown): Promise<void> | undefined {
    if (answer === 'hold') return undefined;
    return answer === 'error' ? json(route, API_ERROR, 500) : json(route, body);
  }

  const loads: Record<string, (route: Route) => Promise<void> | undefined> = {
    '/v1/language': (route) => json(route, LANGUAGES),
    '/v1/fiat': (route) => json(route, CURRENCIES),
    '/v1/asset': (route) => json(route, []),
    '/v1/country': (route) => json(route, COUNTRIES),
    '/v1/setting/infoBanner': (route) => json(route, null),
    '/v1/bankAccount': (route) =>
      change(route, options.banks === 'hold' || options.banks === 'error' ? options.banks : 'ok', banks),
    '/v1/mailPreference': (route) =>
      change(route, options.mails === 'error' ? 'error' : 'ok', { optionalMails: options.mails !== 'off' }),
    '/v2/user': (route) => json(route, user),
  };

  for (const pattern of ['**/v1/**', '**/v2/**']) {
    await page.route(pattern, async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const method = request.method();
      const call = `${method} ${path}`;
      if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
      // the report of an error the page shows
      if (call === 'POST /v1/log/clientError') return route.fulfill({ status: 204, body: '' });
      api.calls.add(call);

      if (method === 'GET' && loads[path]) return loads[path](route);
      if (call === 'PUT /v1/mailPreference') return change(route, options.change, request.postDataJSON());
      if (call === 'PUT /v2/user') return change(route, options.change, { ...user, ...request.postDataJSON() });
      if (call === 'DELETE /v2/user' || /^(PUT|DELETE) \/v2\/user\/addresses\/[^/]+$/.test(call)) {
        return change(route, options.change, user);
      }
      if (/^PUT \/v1\/bankAccount\/\d+$/.test(call)) {
        const account = BANK_ACCOUNTS.find(({ id }) => path.endsWith(`/${id}`));
        return change(route, options.change, { ...account, ...request.postDataJSON() });
      }
      if (call === 'POST /v1/bankAccount') {
        const answer = options.add ?? 'ok';
        if (answer === 'multi-account' || answer === 'kyc-only') return json(route, REFUSALS[answer], 400);
        return change(route, answer, { ...BANK_ACCOUNTS[0], id: 3, default: false, ...request.postDataJSON() });
      }

      api.unexpected.push(call);
      return json(route, { error: 'Unexpected test request' }, 501);
    });
  }
  return api;
}

/** The address of the settings page with a synthetic session. */
export function settingsUrl(options: SettingsOptions = {}): string {
  return `/settings?session=${encodeURIComponent(session())}&lang=${options.lang ?? 'en'}${options.params ?? ''}`;
}

/** The last part of the page to appear, in every language: the button of the danger zone. */
export function dangerZone(root: Page | FrameLocator): Locator {
  return root.getByRole('button', { name: /^(Danger Zone|Gefahrenzone|Zone de danger|Zona pericolosa)$/ });
}

/** Opens the page with its API and waits until every part has loaded (or stays open on purpose). */
export async function openSettings(page: Page, options: SettingsOptions = {}): Promise<SettingsApi> {
  const api = await installSettingsApi(page, options);
  await page.goto(settingsUrl(options));
  await expect(dangerZone(page)).toBeVisible({ timeout: 30_000 });
  if (options.mails !== 'error' && options.optionalMails !== false) {
    // a switch on the standalone page, a check box where the page is embedded
    await expect(page.getByRole('switch').or(page.getByRole('checkbox'))).toBeVisible();
  }
  return api;
}

/**
 * Turns the switch `optionalMails` off in the test build, as it is in production: the visual gate builds with every
 * switch on (src/config/features/test.json), and its value is a constant of the bundle the dev server sends.
 * Returns how many values were changed, which the spec asserts, so a bundle of another form fails instead of showing
 * the section.
 */
export async function withoutOptionalMails(page: Page): Promise<() => number> {
  let changed = 0;
  await page.route('**/static/js/*.js', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/("optionalMails\\?"\s*:\s*)true/g, (_, name: string) => {
      changed += 1;
      return `${name}false`;
    });
    await route.fulfill({ response, body });
  });
  return () => changed;
}

/** Keeps the message "Saved", which goes after two seconds, long enough for its pictures. */
export async function keepSavedMessage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const start = window.setTimeout.bind(window);
    const keep = (handler: TimerHandler, delay?: number, ...args: unknown[]) =>
      start(handler, delay === 2000 ? 600_000 : delay, ...args);
    window.setTimeout = keep as typeof window.setTimeout;
  });
}

// --- The controls of the standalone page --- //

/** A select, found by its label. */
export function select(page: Page, label: string): Locator {
  return page.getByRole('combobox', { name: label });
}

/** An option of an open select. */
export function option(page: Page, name: string | RegExp): Locator {
  return page.getByRole('option', { name });
}

/** One of a few answers that stand side by side. */
export function answer(root: Page | Locator, name: string): Locator {
  return root.getByRole('radio', { name, exact: true });
}

/** The switch of the optional e-mails. */
export function optionalMails(page: Page): Locator {
  return page.getByRole('switch', { name: OPTIONAL_MAILS });
}

/** The three-dots button of a list row, found by the title of that row. */
export function rowMenu(page: Page, title: string): Locator {
  return page.getByRole('button', { name: `Actions for ${title}` });
}

/** An entry of the open menu of a row. */
export function menuEntry(page: Page, name: string): Locator {
  return page.getByRole('menuitem', { name });
}

/** The button that adds a bank account, on the page and again at the end of its form. */
export function addBankAccount(root: Page | Locator): Locator {
  return root.getByRole('button', {
    name: /^(Add bank account|Bankverbindung hinzufügen|Ajouter un compte bancaire|Aggiungi conto bancario)$/,
  });
}

/** The line that shows the deleted addresses. */
export function showDeleted(page: Page): Locator {
  return page.getByRole('button', { name: 'Show deleted addresses' });
}

// --- The pictures --- //

const DEVICES = { phone: 390, desktop: 1280 };
export type Device = keyof typeof DEVICES;
export type Theme = 'light' | 'dark';

export interface ShotOptions {
  devices?: Device[];
  themes?: Theme[];
  /** The page scrolls inside its own container, so a picture is the viewport: `whole` is tall enough for all of it. */
  height?: 'whole' | 'screen';
}

const HEIGHTS = { whole: { phone: 1900, desktop: 1500 }, screen: { phone: 844, desktop: 800 } };

/**
 * Brings one state onto every device and theme and hands each to `take`, which takes the picture. The theme is the
 * class the app itself sets on html and body (src/contexts/theme.context.tsx).
 */
export async function eachShot(
  page: Page,
  name: string,
  { devices = ['phone', 'desktop'], themes = ['light', 'dark'], height = 'whole' }: ShotOptions,
  take: (file: string) => Promise<void>,
): Promise<void> {
  for (const device of devices) {
    await page.setViewportSize({ width: DEVICES[device], height: HEIGHTS[height][device] });
    for (const theme of themes) {
      await page.evaluate((dark) => {
        for (const element of [document.documentElement, document.body]) element.classList.toggle('dark', dark);
      }, theme === 'dark');
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await imagesLoaded(page);
      await take(`${name}-${device}-${theme}.png`);
    }
  }
}
