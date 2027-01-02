import { expect, imagesLoaded, type FrameLocator, type Locator, type Page, type Route } from '../visual/fixtures';
import { CHF, ETH, EUR, USDC, quoteFixture } from './handbook-api-fixtures';
import { fulfillInviteSwitchesOff, isInviteConfigRequest } from './invite-config';
import { swissQrSvg } from './wallet-buy-fixtures';

// The buy page (/buy) with its payment information for its visual specs: the DFX API answered from synthetic fixtures,
// the steps that bring the page into a state, and the pictures of that state. Every call the fixtures do not answer is
// collected in `unexpected`, which each spec asserts to be empty, so the page cannot gain a call unnoticed.
//
// No production data: public sample IBANs, an address of the EIP-55 examples, example.com and example.invalid.

const ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const STANDARD_IBAN = 'CH9300762011623852957';
const COLLECTION_IBAN = 'CH5604835012345678009';
// A personal IBAN of Bank Frick holds letters, which some banks refuse: the reason for the collection account.
const FRICK_IBAN = 'LI21088100002324013AA';
const YAPEAL_IBAN = 'CH3908704016075473007';

export const WITHOUT_PERSONAL_IBAN = 'Continue without personal IBAN';

/** An asset DFX does not sell, which the page explains instead of an offer. */
const EDLC = {
  ...USDC,
  id: 777,
  name: 'EDLC',
  uniqueName: 'Ethereum/EDLC',
  description: 'Edelcoin',
  category: 'Private',
};

const LANGUAGES = [
  { id: 1, name: 'German', foreignName: 'Deutsch', symbol: 'DE', enable: true },
  { id: 2, name: 'English', foreignName: 'English', symbol: 'EN', enable: true },
  { id: 3, name: 'French', foreignName: 'Français', symbol: 'FR', enable: true },
  { id: 4, name: 'Italian', foreignName: 'Italiano', symbol: 'IT', enable: true },
];

const YAPEAL_ROW = {
  id: 1,
  iban: YAPEAL_IBAN,
  currency: 'CHF',
  bank: 'Yapeal',
  active: true,
  acceptsPayments: true,
  status: 'Active',
};

/** What a request ends with: a body, a refusal with its status, or no answer at all (the page keeps waiting). */
export type Reply = { status?: number; body: unknown } | 'hold';

export interface QuoteRequest {
  amount?: number;
  exactPrice?: boolean;
  personalIbanProvider?: string;
  [name: string]: unknown;
}

export interface BuyOptions {
  /** The answer of PUT /v1/buy/paymentInfos; without it an offer that can be paid. */
  quote?: (request: QuoteRequest) => Reply;
  confirm?: Reply;
  kycLevel?: number;
  mail?: string | null;
  /** The account has an IBAN of Yapeal and may have one of Bank Frick, which it then gets by default. */
  personalIban?: boolean;
  /** Whether the API offers a personal IBAN for CHF. */
  personalIbanForChf?: boolean;
  /** GET /v1/fiat never answers. */
  holdCurrencies?: boolean;
  lang?: 'en' | 'de' | 'fr' | 'it';
  asset?: string;
  /** Further parameters of the address, for example `&borderless=true`. */
  params?: string;
}

export interface BuyApi {
  /** Every answered call, once, as `METHOD path`. */
  calls: Set<string>;
  quotes: QuoteRequest[];
  unexpected: string[];
}

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function reply(route: Route, answer: Reply): Promise<void> | undefined {
  // undefined: the request stays open
  return answer === 'hold' ? undefined : json(route, answer.body, answer.status);
}

function session(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = { account: 1, user: 1, role: 'User', address: ADDRESS, blockchains: ['Ethereum'], exp: 4102444800 };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(token)}.synthetic`;
}

/** The offer for a request, with the bank details the customer transfers to. */
export function offer(request: QuoteRequest, overrides: Record<string, unknown> = {}): { body: unknown } {
  const quote = quoteFixture('buy', false, { amount: 300, ...request }, STANDARD_IBAN);
  return {
    body: {
      ...quote,
      name: 'DFX AG',
      street: 'Bahnhofstrasse',
      number: '7',
      zip: '6300',
      city: 'Zug',
      country: 'Switzerland',
      bic: 'POFICHBEXXX',
      remittanceInfo: 'AB12-CD34-EF56',
      paymentRequest: swissQrSvg(`synthetic QR-bill of ${String(quote.amount)} CHF`),
      ...overrides,
    },
  };
}

/** The answer of a quote that is refused until the customer has done something. */
export function refused(error: string): (request: QuoteRequest) => Reply {
  return (request) => offer(request, { error, isValid: false, paymentRequest: undefined });
}

/** The offer with a personal IBAN: of Bank Frick where the page asks for it, else the one the account already has. */
export function personalOffer(request: QuoteRequest, overrides: Record<string, unknown> = {}): { body: unknown } {
  if (request.personalIbanProvider !== 'Frick') {
    return offer(request, { isPersonalIban: true, bank: 'Yapeal', iban: YAPEAL_IBAN, remittanceInfo: undefined });
  }
  return offer(request, {
    isPersonalIban: true,
    bank: 'Bank Frick',
    iban: FRICK_IBAN,
    bic: 'BFRILI22XXX',
    collectionAccount: { iban: COLLECTION_IBAN, bic: 'POFICHBEXXX', bank: 'Collection Bank', sepaInstant: false },
    collectionPaymentRequest: swissQrSvg('synthetic QR-bill of the collection account'),
    ...overrides,
  });
}

function userOf({ kycLevel = 30, mail = 'buy.page@example.com', ...options }: BuyOptions): Record<string, unknown> {
  const address = {
    address: ADDRESS,
    wallet: 'DFX',
    blockchains: ['Ethereum'],
    explorerUrl: 'https://example.invalid/eth',
    isCustody: false,
  };
  return {
    id: 1,
    accountId: 1,
    activeAddress: address,
    addresses: [address],
    disabledAddresses: [],
    mail,
    currency: CHF,
    language: LANGUAGES.find(({ symbol }) => symbol.toLowerCase() === (options.lang ?? 'en')),
    kyc: { hash: '', level: kycLevel, status: kycLevel === 0 ? 'NA' : 'Completed', dataComplete: true },
    capabilities: {
      canRequestPersonalIban: options.personalIban === true,
      screeningNoticeRequired: kycLevel < 30,
      requestLimitIncrease: kycLevel >= 50 ? { available: true } : { available: false, missingPrerequisite: 'Kyc' },
      canLinkVerifiedAccount: kycLevel === 0,
    },
    tradingLimit: { limit: 1000, period: 'Month' },
  };
}

/** Answers every call of the buy page; a call it does not know gets 501 and is collected. */
export async function installBuyApi(page: Page, options: BuyOptions = {}): Promise<BuyApi> {
  const api: BuyApi = { calls: new Set(), quotes: [], unexpected: [] };
  const currencies = [{ ...CHF, personalIbanAvailable: options.personalIbanForChf !== false }, EUR];

  const loads: Record<string, Reply> = {
    '/v1/language': { body: LANGUAGES },
    '/v1/fiat': options.holdCurrencies ? 'hold' : { body: currencies },
    '/v1/asset': { body: [ETH, USDC, EDLC] },
    '/v1/country': { body: [] },
    '/v1/setting/infoBanner': { body: null },
    '/v1/bankAccount': { body: [] },
    '/v1/buy/personalIban': { body: options.personalIban ? [YAPEAL_ROW] : [] },
    '/v2/user': { body: userOf(options) },
  };

  for (const pattern of ['**/v1/**', '**/v2/**']) {
    await page.route(pattern, async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const call = `${request.method()} ${path}`;
      if (isInviteConfigRequest(route)) return fulfillInviteSwitchesOff(route);
      // the report of an error the page shows
      if (call === 'POST /v1/log/clientError') return route.fulfill({ status: 204, body: '' });
      api.calls.add(call);

      if (request.method() === 'GET' && loads[path]) return reply(route, loads[path]);
      if (call === 'PUT /v1/buy/paymentInfos') {
        const body = request.postDataJSON() as QuoteRequest;
        api.quotes.push(body);
        return reply(route, (options.quote ?? offer)(body));
      }
      // the price beside the notice of a refused quote
      if (call === 'PUT /v1/buy/quote') return reply(route, offer(request.postDataJSON() as QuoteRequest));
      if (/^PUT \/v1\/buy\/paymentInfos\/\d+\/confirm$/.test(call)) {
        return reply(route, options.confirm ?? { body: null });
      }

      api.unexpected.push(call);
      return json(route, { error: 'Unexpected test request' }, 501);
    });
  }
  return api;
}

/** The address of the buy page with a synthetic session. */
export function buyUrl({ lang = 'en', asset = 'ETH', params = '' }: BuyOptions = {}): string {
  const trade = `blockchain=Ethereum&asset-in=CHF&asset-out=${asset}`;
  return `/buy?${trade}&session=${encodeURIComponent(session())}&lang=${lang}${params}`;
}

/** Opens the page with its API. Each test then waits for what its state shows. */
export async function openBuy(page: Page, options: BuyOptions = {}): Promise<BuyApi> {
  const api = await installBuyApi(page, options);
  await page.goto(buyUrl(options));
  return api;
}

/** Opens the page and waits for an offer whose transfer can be confirmed. */
export async function openOffer(page: Page, options: BuyOptions = {}): Promise<BuyApi> {
  const api = await openBuy(page, options);
  await expect(confirmButton(page)).toBeEnabled({ timeout: 30_000 });
  return api;
}

/**
 * Marks the app as the widget, as the widget's own entry does (src/Main.widget.tsx): the gate serves only the entry of
 * the website. The mark is a variable of src/util/web-component-mode.ts in the bundle of the dev server. Returns how
 * often it was set, which the spec asserts, so a bundle of another form fails instead of showing the website.
 */
export async function asWidget(page: Page): Promise<() => number> {
  let changed = 0;
  await page.route('**/static/js/*.js', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/\b((?:let|var) webComponent = )false\b/g, (_, start: string) => {
      changed += 1;
      return `${start}true`;
    });
    await route.fulfill({ response, body });
  });
  return () => changed;
}

// --- The controls of the page --- //

type Root = Page | FrameLocator;

/** The button that tells DFX the transfer was made: the last control of the payment information, in every language. */
export function confirmButton(root: Root): Locator {
  return root.getByRole('button', {
    name: /^(Click here once|Klicke hier, sobald|Cliquez ici une fois|Fare clic qui) /,
  });
}

/** The amount that is paid, then the amount that is bought. */
export function amount(root: Root, side: 'spend' | 'get'): Locator {
  return root.getByRole('spinbutton').nth(side === 'spend' ? 0 : 1);
}

/** One of the currencies to pay with. */
export function currencyOption(page: Page, name: string): Locator {
  return page.getByRole('radiogroup', { name: 'Currency' }).getByRole('radio', { name });
}

export function assetSelect(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Asset' });
}

export function addressSelect(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Target address' });
}

/** The line that opens the fees of the offer. */
export function rateDetails(page: Page): Locator {
  return page.getByRole('button', { name: /^Exchange rate/ });
}

export function qrCodeTab(root: Root): Locator {
  return root.getByText('QR Code', { exact: true });
}

// --- The pictures --- //

const WIDTHS = { narrow: 360, phone: 390, desktop: 1280 };
export type Device = keyof typeof WIDTHS;
export type Theme = 'light' | 'dark';

export interface ShotOptions {
  devices?: Device[];
  themes?: Theme[];
  /** The page scrolls inside its own container, so a picture is the viewport: each is tall enough for its state. */
  height?: Height;
}

export const HEIGHTS = {
  whole: { narrow: 2300, phone: 2300, desktop: 1900 },
  form: { narrow: 1150, phone: 1150, desktop: 1050 },
  // the longest states: open fees, or a notice and the choice of another account
  long: { narrow: 2300, phone: 2300, desktop: 2150 },
  // what a customer sees at once; the rest of the page scrolls
  screen: { narrow: 780, phone: 844, desktop: 900 },
};
type Height = keyof typeof HEIGHTS;

/** Sets the size of a device: tall enough for the whole page or for the page without payment information, or real. */
export async function setDevice(page: Page, device: Device, height: Height = 'whole'): Promise<void> {
  await page.setViewportSize({ width: WIDTHS[device], height: HEIGHTS[height][device] });
}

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
    await setDevice(page, device, height);
    for (const theme of themes) {
      await page.evaluate((dark) => {
        for (const element of [document.documentElement, document.body]) element.classList.toggle('dark', dark);
      }, theme === 'dark');
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await imagesLoaded(page);
      const hidden = await page
        .locator('.dfx-wallet-scroll')
        .evaluate((element) => element.scrollHeight - element.clientHeight);
      if (height !== 'screen') {
        expect(hidden, `height of ${name} that the picture of a ${device} would cut off`).toBeLessThanOrEqual(0);
      }
      await take(`${name}-${device}-${theme}.png`);
    }
  }
}
