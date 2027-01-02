import { expect, test, type Locator, type Page, type Route } from './visual/fixtures';
import { BTC, CHF, EUR } from './helpers/handbook-api-fixtures';
import { expectPrimaryLook } from './helpers/passkey-spec';
import { fulfillJson, openDesk, registerThroughGuidance } from './helpers/passkey-wallet';
import { readRepeats } from './helpers/read-repeats';

// Baselines of the passkey wallet's support pages (switch walletSupport, on in test.json, which this gate builds with):
// the entry in the settings (and the FAQ row that a build with the switch off keeps), the list (loading, empty, failed,
// with tickets), a new ticket with the first e-mail
// address (address, its check, a refused address, the merge mail, not confirmed yet, an address of another account
// that cannot be merged) and its account that could not be
// read, the form (empty, filled, the note of a ticket that a message joins, sending, a refused send, a refused file)
// and the chat (just sent, a conversation, closed, loading, not loaded, a message not sent), and the page while the
// wallet signs in to DFX and, in a test of its own, after that failed.
// Every state is listed in e2e/visual/passkey-catalog.json. The DFX API answers are fixtures (`page.route`): these
// shots prove how the pages render those answers, not that the DFX API gives them; e2e-stack/specs/wallet-support.spec.ts
// runs the pages against the real API. The phone sizes of the design: 390×844 and the smallest, 320×568.

test.describe.configure({ mode: 'parallel' });

const PHONE = { width: 390, height: 844 };
const SMALL = { width: 320, height: 568 };
// The DFX login text of the local API (prefix `[loc]_` of @dfx.swiss/wallet's SIGN_MESSAGE_PREFIX, its `general`
// template), as passkey-wallet-states.spec.ts answers it. Without the prefix the wallet refuses to sign it, the DFX
// sign-in fails and no support page appears.
const DFX_LOGIN_TEXT =
  '[loc]_By_signing_this_message,_you_confirm_that_you_are_the_sole_owner_of_the_provided_Blockchain_address._Your_ID:_';

type Ticket = Record<string, unknown>;
interface SupportFixture {
  mail?: string;
  tickets?: Ticket[] | 'hold' | 'fail';
  issue?: Ticket | 'hold' | 'fail';
  create?: 'hold' | 'fail' | string;
  // PUT /v2/user/mail: saved (the default), the merge mail sent, or another account that cannot be merged.
  mailAnswer?: 'saved' | 'merge' | 'taken';
  // 'fail': GET /v2/user answers 500 from now on (a test sets it after the sign-in, which reads the user too).
  userAnswer?: 'fail';
}

const MESSAGE = 'Hello, I bought Bitcoin yesterday. When will I see the purchase in the wallet?';

function ticket(uid: string, type: string, state: string, created: string, messages: unknown[] = []): Ticket {
  return { uid, type, reason: 'Other', state, created, name: type, messages };
}

const OPEN = ticket('open-1', 'GenericIssue', 'Pending', '2026-12-16T15:42:00.000Z', [
  { id: 1, author: 'Customer', message: MESSAGE, created: '2026-12-16T15:42:00.000Z' },
  {
    id: 2,
    author: 'Anna',
    message: 'Thank you for your message. Your transfer arrived today, the Bitcoin are on their way.',
    created: '2026-12-17T08:15:00.000Z',
  },
  {
    id: 3,
    author: 'Customer',
    fileName: 'receipt.pdf',
    message: 'Great, thanks. I attached the receipt.',
    created: '2026-12-17T08:21:00.000Z',
  },
]);
const CLOSED = ticket('closed-1', 'BugReport', 'Completed', '2026-12-01T17:03:00.000Z', [
  {
    id: 4,
    author: 'Customer',
    fileName: 'screenshot.png',
    message: 'After scanning, the camera stays black.',
    created: '2026-12-01T17:03:00.000Z',
  },
  {
    id: 5,
    author: 'Anna',
    message: 'Thanks for the report. The new version fixes it. Please reload the wallet once.',
    created: '2026-12-02T09:30:00.000Z',
  },
]);

function unsignedDfxToken(address: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    account: 7,
    user: 17,
    address,
    role: 'User',
    blockchains: ['BitcoinRegtest'],
    exp: 4102444800,
  })}.visual`;
}

function dfxUser(address: string, mail?: string): Record<string, unknown> {
  const active = { address, wallet: 'DFX', blockchains: ['BitcoinRegtest'], isCustody: false };
  return {
    id: 17,
    accountId: 7,
    activeAddress: active,
    addresses: [active],
    ...(mail ? { mail } : {}),
    // As the DFX API answers them: a ticket with an address, otherwise the address first (the page goes by these).
    capabilities: {
      canEditMail: true,
      createSupportTicket: mail ? { available: true } : { available: false, missingPrerequisite: 'Email' },
    },
    currency: CHF,
    language: { id: 2, name: 'English', symbol: 'EN', foreignName: 'English', enable: true },
    kyc: { level: 0, status: 'NA', hash: '' },
    tradingLimit: { limit: 1000, period: 'Year' },
    disabledAddresses: [],
  };
}

// The DFX API calls of the app shell that installLoginRoutes answers (languages, banner, invitation switches, the
// lists of the login page): they pass on to it.
const SHELL_CALLS = new Set([
  'GET /v1/language',
  'GET /v1/setting/infoBanner',
  'GET /v1/auth/invite/config',
  'GET /v1/auth/invite',
  'GET /v1/country',
  'GET /v1/bankAccount',
]);

// The DFX API calls of a test that no fixture answers, per page; shot() requires none.
const UNEXPECTED = new WeakMap<Page, string[]>();

// The DFX sign-in of the wallet and the support routes of the DFX API (GET/POST support/issue, GET support/issue/:uid,
// its messages, PUT the first mail). Registered after the wallet's own routes, so these answer first. As
// installDfxLink of passkey-wallet-states.spec.ts: a client error report is answered 204, every other DFX API call is
// recorded and answered 404, so a call without a fixture shows up instead of the login routes' empty list.
async function installDfxSupport(page: Page, fixture: SupportFixture): Promise<void> {
  const unexpected: string[] = [];
  UNEXPECTED.set(page, unexpected);
  let address = '';
  let mail = fixture.mail;
  let created: Ticket | undefined;
  const hold = () => new Promise<void>(() => undefined);
  await page.route(/\/v[12]\//, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path.startsWith('/v1/wallet/')) return route.fallback();
    if (method === 'GET' && path === '/v1/auth/signMessage') {
      address = url.searchParams.get('address') ?? '';
      return fulfillJson(route, { message: `${DFX_LOGIN_TEXT}${address}`, blockchains: ['BitcoinRegtest'] });
    }
    if (method === 'POST' && path === '/v1/auth')
      return fulfillJson(route, { accessToken: unsignedDfxToken(address) }, 201);
    if (method === 'GET' && path === '/v2/user') {
      if (fixture.userAnswer === 'fail') return fulfillJson(route, { statusCode: 500, message: 'Error' }, 500);
      return fulfillJson(route, dfxUser(address, mail));
    }
    if (method === 'PUT' && path === '/v2/user/mail') {
      // The DFX API's conflicts, with the code and message of its UserMailError.
      if (fixture.mailAnswer === 'merge') {
        return fulfillJson(
          route,
          {
            statusCode: 409,
            error: 'Conflict',
            code: 'ACCOUNT_MERGE_REQUESTED',
            message: 'Account already exists - account merge request sent',
          },
          409,
        );
      }
      if (fixture.mailAnswer === 'taken') {
        return fulfillJson(
          route,
          { statusCode: 409, error: 'Conflict', code: 'ACCOUNT_EXISTS', message: 'Account already exists' },
          409,
        );
      }
      mail = (request.postDataJSON() as { mail: string }).mail;
      return route.fulfill({ status: 200, body: '' });
    }
    if (method === 'GET' && path === '/v1/support/issue') {
      if (fixture.tickets === 'hold') return hold();
      if (fixture.tickets === 'fail') return fulfillJson(route, { statusCode: 500, message: 'Error' }, 500);
      return fulfillJson(route, fixture.tickets ?? []);
    }
    if (method === 'GET' && path.startsWith('/v1/support/issue/')) {
      if (fixture.issue === 'hold') return hold();
      if (fixture.issue === 'fail') return fulfillJson(route, { statusCode: 404, message: 'Not found' }, 404);
      // The ticket this page just created answers under its own uid (the chat shows only the ticket it asked for).
      if (created && path === `/v1/support/issue/${created.uid as string}`) return fulfillJson(route, created);
      return fulfillJson(route, fixture.issue ?? OPEN);
    }
    if (method === 'POST' && path === '/v1/support/issue') {
      if (fixture.create === 'hold') return hold();
      if (fixture.create === 'fail') return fulfillJson(route, { statusCode: 500, message: 'Error' }, 500);
      const body = request.postDataJSON() as { type: string; message: string; fileName?: string };
      created = ticket('new-1', body.type, 'Created', '2026-12-17T09:27:00.000Z', [
        {
          id: 9,
          author: 'Customer',
          message: body.message,
          fileName: body.fileName,
          created: '2026-12-17T09:27:00.000Z',
        },
      ]);
      return fulfillJson(route, created, 201);
    }
    if (method === 'POST' && /\/v1\/support\/issue\/[^/]+\/message$/.test(path)) {
      return fulfillJson(route, { statusCode: 500, message: 'Error' }, 500);
    }
    if (method === 'POST' && path === '/v1/historyGrant') {
      return fulfillJson(route, { id: 1, token: `dfxh_${'C'.repeat(43)}`, created: '2026-12-08T08:00:00.000Z' }, 201);
    }
    if (method === 'GET' && path === '/v1/asset') return fulfillJson(route, [{ ...BTC, blockchain: 'BitcoinRegtest' }]);
    if (method === 'GET' && path === '/v1/fiat') return fulfillJson(route, [CHF, EUR]);
    if (method === 'POST' && path === '/v1/log/clientError') return route.fulfill({ status: 204, body: '' });
    if (SHELL_CALLS.has(`${method} ${path}`)) return route.fallback();
    unexpected.push(`${method} ${path}`);
    return fulfillJson(route, { statusCode: 404, message: 'No fixture' }, 404);
  });
}

async function openWallet(page: Page, fixture: SupportFixture, size = PHONE): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-12-17T10:30:00.000Z'));
  await page.setViewportSize(size);
  await openDesk(page, 'unlocked', true);
  await installDfxSupport(page, fixture);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
}

function region(page: Page, title: string | RegExp): Locator {
  return page.getByRole('region', { name: title });
}

async function shot(page: Page, name: string): Promise<void> {
  expect(UNEXPECTED.get(page) ?? [], 'DFX API calls without a fixture').toEqual([]);
  // The pointer leaves the control it last clicked (to the top right corner, where nothing reacts to it), so every
  // shot shows the controls at rest, not in their hover colour.
  const viewport = page.viewportSize();
  if (viewport) await page.mouse.move(viewport.width - 1, 0);
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

// Settings › Support › Contact support, as a visitor opens the support.
async function openSupport(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Contact support/ }).click();
  return region(page, 'Support');
}

async function openNewTicket(page: Page): Promise<Locator> {
  const support = await openSupport(page);
  await support.getByRole('button', { name: /Create ticket/ }).click();
  return region(page, /Create ticket|E-mail address|Confirm e-mail/);
}

test.describe('Passkey wallet support', () => {
  test('shows Contact support in the settings', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com' });
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('button', { name: /Contact support/ })).toBeVisible();
    await shot(page, 'passkey-support-settings.png');
  });

  // The settings of a build with the switch walletSupport off and walletSettingsGroups on (as test.json has it): the group
  // Support keeps its FAQ row. The gate builds with walletSupport on; the runtime switch-off of
  // passkey-support-switch.ts, read only by a development or test build, takes the entry away.
  test('shows the FAQ row of the settings while the support is off', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __dfxWalletSupportOff?: boolean }).__dfxWalletSupportOff = true;
    });
    await openWallet(page, {});
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('link', { name: /Support for your questions/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Contact support/ })).toHaveCount(0);
    await shot(page, 'passkey-support-off-settings.png');
  });

  // The code of the support pages does not load (the browser aborts the requests of the app's script chunks from the
  // click on Contact support on, as a lost connection would): the page says so inside the wallet with Try again, which
  // requests the code again and shows the list. This state has no baseline, a declared visual variant without one (the
  // owner's decision: develop's visual update fails on its own country-hint tests, so no render of it can be
  // committed); the test still brings the state about and checks it.
  test('shows the support when its code could not be loaded', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: [] });
    await page.getByRole('button', { name: 'Settings' }).click();
    const chunks = /\.chunk\.js(\?|$)/;
    await page.route(chunks, (route) => route.abort('internetdisconnected'));
    await page.getByRole('button', { name: /Contact support/ }).click();
    const support = region(page, 'Support');
    await expect(support.getByRole('alert')).toHaveText('The support could not be loaded.');
    await expect(support.getByRole('button', { name: 'Try again' })).toBeVisible();
    await page.unroute(chunks);
    await support.getByRole('button', { name: 'Try again' }).click();
    await expect(support.getByText(/No tickets yet/)).toBeVisible();
  });

  test('shows the list while it loads', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: 'hold' });
    const support = await openSupport(page);
    await expect(support.getByRole('status', { name: 'Loading tickets' })).toBeVisible();
    await shot(page, 'passkey-support-loading.png');
  });

  test('shows the list without tickets', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: [] });
    const support = await openSupport(page);
    await expect(support.getByText(/No tickets yet/)).toBeVisible();
    await expect(support.getByText(/No tickets yet/)).toHaveCSS('color', 'rgb(86, 98, 120)');
    await shot(page, 'passkey-support-empty.png');
  });

  test('shows the list when it could not be loaded', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: 'fail' });
    const support = await openSupport(page);
    await expect(support.getByRole('alert')).toHaveText('Your tickets could not be loaded.');
    await shot(page, 'passkey-support-load-error.png');
  });

  for (const [size, name] of [
    [PHONE, 'passkey-support-list.png'],
    [SMALL, 'passkey-support-list-small.png'],
  ] as const) {
    test(`shows the tickets of the account (${size.width}×${size.height})`, async ({ page }) => {
      await openWallet(page, { mail: 'name@example.com', tickets: [CLOSED, OPEN] }, size);
      const support = await openSupport(page);
      await expect(support.getByRole('button', { name: /Generic issue/ })).toBeVisible();
      // The back button keeps the page gutter of the glass design.
      expect((await support.getByRole('button', { name: 'Back' }).boundingBox())?.x).toBe(16);
      await shot(page, name);
    });
  }

  // The wallet shell draws every focus ring 3px outside its control (wallet-design.css); a row of a support card keeps it
  // inside the row (wallet-transfer.css), or the card's clipped edges would hide it on a card of one row.
  test('keeps the focus ring of a card row inside the card', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: [OPEN] });
    const support = await openSupport(page);
    const row = support.getByTestId('wallet-support-tickets').getByRole('button');
    await expect(row).toHaveCount(1);
    await support.getByRole('link', { name: /Frequently asked questions/ }).focus();
    await page.keyboard.press('Tab');
    await expect(row).toBeFocused();
    const ring = await row.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        focusVisible: element.matches(':focus-visible'),
        style: style.outlineStyle,
        width: style.outlineWidth,
        offset: style.outlineOffset,
      };
    });
    expect(ring).toEqual({ focusVisible: true, style: 'solid', width: '3px', offset: '-3px' });
  });

  for (const [size, name] of [
    [PHONE, 'passkey-support-new.png'],
    [SMALL, 'passkey-support-new-small.png'],
  ] as const) {
    test(`shows a new ticket (${size.width}×${size.height})`, async ({ page }) => {
      await openWallet(page, { mail: 'name@example.com', tickets: [] }, size);
      const form = await openNewTicket(page);
      await expect(form.getByRole('radiogroup', { name: 'Issue type' })).toBeVisible();
      await shot(page, name);
    });
  }

  test('shows a new ticket when the account could not be read', async ({ page }) => {
    const fixture: SupportFixture = { mail: 'name@example.com', tickets: [] };
    await openWallet(page, fixture);
    const support = await openSupport(page);
    await expect(support.getByText(/No tickets yet/)).toBeVisible();
    // The sign-in has read the user; the page of a new ticket reads it again on arrival, and that read fails.
    fixture.userAnswer = 'fail';
    await support.getByRole('button', { name: /Create ticket/ }).click();
    const form = region(page, 'Create ticket');
    await expect(form.getByRole('alert')).toHaveText('Your account could not be loaded.');
    await expect(form.getByRole('button', { name: 'Try again' })).toBeVisible();
    await shot(page, 'passkey-support-account-error.png');
  });

  test('shows a filled ticket, its send and a refused send', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: [], create: 'fail' });
    const form = await openNewTicket(page);
    await form.getByRole('radio', { name: /Bug report/ }).click();
    // Attach file opens the browser's file chooser, as for a visitor; the message follows, so the shot shows its field
    // focused.
    const chooser = page.waitForEvent('filechooser');
    await form.getByRole('button', { name: /Attach file/ }).click();
    await (
      await chooser
    ).setFiles({
      name: 'screenshot.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      ),
    });
    await expect(form.getByText('screenshot.png')).toBeVisible();
    await form.getByRole('textbox', { name: 'Your message' }).fill(MESSAGE);
    const send = form.getByRole('button', { name: 'Send' });
    await expectPrimaryLook(send, true);
    await expect(send).toHaveCSS('border-radius', '999px');
    await expect(page.getByTestId('wallet-support-frame').locator(':scope > div + div')).toHaveCSS(
      'background-color',
      'rgb(242, 242, 247)',
    );
    await shot(page, 'passkey-support-filled.png');
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form.getByRole('alert')).toHaveText(
      'That did not work. Your message is still here, please try again.',
    );
    await expect(form.getByRole('textbox', { name: 'Your message' })).toHaveValue(MESSAGE);
    await shot(page, 'passkey-support-send-error.png');
  });

  test('shows a ticket while it is sent (320×568)', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: [], create: 'hold' }, SMALL);
    const form = await openNewTicket(page);
    await form.getByRole('textbox', { name: 'Your message' }).fill(MESSAGE);
    await form.getByRole('button', { name: 'Send' }).click();
    const sending = form.getByRole('button', { name: 'Sending…' });
    await expect(sending).toBeDisabled();
    // While it works it keeps the colour of the main button under its white spinner.
    await expectPrimaryLook(sending, true);
    await expect(sending).toHaveCSS('border-radius', '999px');
    await shot(page, 'passkey-support-sending-small.png');
  });

  test('shows the note of a ticket that the message joins and a refused file', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: [OPEN] });
    const form = await openNewTicket(page);
    await expect(form.getByText(/You already have a ticket about this/)).toBeVisible();
    const message = form.getByRole('textbox', { name: 'Your message' });
    await message.fill('One more question about my purchase.');
    await shot(page, 'passkey-support-join.png');
    const chooser = page.waitForEvent('filechooser');
    await form.getByRole('button', { name: /Attach file/ }).click();
    await (
      await chooser
    ).setFiles({
      name: 'page.png',
      mimeType: 'image/png',
      buffer: Buffer.from('<!DOCTYPE html><html></html>'),
    });
    await expect(form.getByRole('alert')).toHaveText('This file does not work. Please choose a PDF, JPG or PNG.');
    // The message is filled after the file, so the shot shows its field focused.
    await message.fill('One more question about my purchase.');
    await shot(page, 'passkey-support-file-type.png');
  });

  test('asks for the first e-mail address and checks it', async ({ page }) => {
    await openWallet(page, { tickets: [] });
    const step = await openNewTicket(page);
    const field = step.getByRole('textbox', { name: 'E-mail address' });
    await expect(field).toBeVisible();
    await shot(page, 'passkey-support-mail.png');
    await field.fill('name@example');
    await step.getByRole('button', { name: 'Next' }).click();
    await expect(step.getByRole('alert')).toHaveText('Please enter a valid e-mail address.');
    await shot(page, 'passkey-support-mail-invalid.png');
    await field.fill('name@example.com');
    await step.getByRole('button', { name: 'Next' }).click();
    await expect(step.getByText('Is this email address correct?')).toBeVisible();
    await shot(page, 'passkey-support-mail-check.png');
  });

  test('asks to confirm the mail when another DFX account has the address', async ({ page }) => {
    await openWallet(page, { tickets: [], mailAnswer: 'merge' });
    const step = await openNewTicket(page);
    await step.getByRole('textbox', { name: 'E-mail address' }).fill('name@example.com');
    await step.getByRole('button', { name: 'Next' }).click();
    await step.getByRole('button', { name: 'Confirm' }).click();
    const merge = region(page, 'Confirm e-mail');
    await expect(merge.getByRole('button', { name: 'I have confirmed' })).toBeVisible();
    await shot(page, 'passkey-support-mail-merge.png');
    await merge.getByRole('button', { name: 'I have confirmed' }).click();
    await expect(merge.getByRole('alert')).toHaveText(
      'Your e-mail address is not confirmed yet. Please click the link in our e-mail.',
    );
    await shot(page, 'passkey-support-mail-unconfirmed.png');
  });

  test('says when the address belongs to another DFX account that cannot be merged', async ({ page }) => {
    await openWallet(page, { tickets: [], mailAnswer: 'taken' });
    const step = await openNewTicket(page);
    await step.getByRole('textbox', { name: 'E-mail address' }).fill('name@example.com');
    await step.getByRole('button', { name: 'Next' }).click();
    await step.getByRole('button', { name: 'Confirm' }).click();
    await expect(step.getByRole('alert')).toHaveText(
      'This address belongs to another DFX account. Please use another address.',
    );
    await expect(step.getByRole('button', { name: 'Change' })).toBeEnabled();
    await shot(page, 'passkey-support-mail-taken.png');
  });

  for (const [size, name] of [
    [PHONE, 'passkey-support-chat.png'],
    [SMALL, 'passkey-support-chat-small.png'],
  ] as const) {
    test(`shows a conversation (${size.width}×${size.height})`, async ({ page }) => {
      await openWallet(page, { mail: 'name@example.com', tickets: [OPEN], issue: OPEN }, size);
      const support = await openSupport(page);
      await support.getByRole('button', { name: /Generic issue/ }).click();
      const chat = region(page, 'Generic issue');
      await expect(chat.getByText(/Your transfer arrived today/)).toBeVisible();
      const send = chat.getByRole('button', { name: 'Send' });
      const box = await send.boundingBox();
      expect([box?.width, box?.height]).toEqual([44, 44]);
      await expect(send).toHaveCSS('border-radius', '999px');
      await expectPrimaryLook(send, false);
      // The state of the ticket ends at the edge of the page, 16 px from the screen.
      const state = await chat.locator('.passkey-support-badge').boundingBox();
      expect(Math.round((state?.x ?? 0) + (state?.width ?? 0))).toBe(size.width - 16);
      await shot(page, name);
    });
  }

  test('shows the chat of a ticket just sent', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: [] });
    const form = await openNewTicket(page);
    await form.getByRole('textbox', { name: 'Your message' }).fill(MESSAGE);
    await form.getByRole('button', { name: 'Send' }).click();
    const chat = region(page, 'Generic issue');
    await expect(chat.getByText(/Your message has arrived/)).toBeVisible();
    const bubble = chat.getByText(MESSAGE);
    await expect(bubble).toBeVisible();
    await expect(bubble).toHaveCSS('background-color', 'rgb(30, 110, 247)');
    await expect(bubble).toHaveCSS('border-radius', '26px 26px 6px');
    await shot(page, 'passkey-support-sent.png');
  });

  test('shows a closed ticket and a message that was not sent', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: [CLOSED], issue: CLOSED });
    const support = await openSupport(page);
    await support.getByRole('button', { name: /Bug report/ }).click();
    const chat = region(page, 'Bug report');
    await expect(chat.getByText(/This ticket is closed/)).toBeVisible();
    // The badge has the gray of the quiet buttons and stands out from the ground of the title bar.
    await expect(page.getByText('Completed', { exact: true })).toHaveCSS(
      'background-color',
      'rgba(118, 118, 128, 0.12)',
    );
    await shot(page, 'passkey-support-closed.png');
    await chat.getByRole('textbox', { name: 'Message' }).fill('It happens again.');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByText('Not sent')).toBeVisible();
    await shot(page, 'passkey-support-not-sent.png');
  });

  test('shows the chat while it loads', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: [OPEN], issue: 'hold' });
    const support = await openSupport(page);
    await support.getByRole('button', { name: /Generic issue/ }).click();
    await expect(page.getByRole('status', { name: 'Loading the ticket' })).toBeVisible();
    await shot(page, 'passkey-support-chat-loading.png');
  });

  test('shows the chat when the ticket could not be loaded', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com', tickets: [OPEN], issue: 'fail' });
    const support = await openSupport(page);
    await support.getByRole('button', { name: /Generic issue/ }).click();
    await expect(page.getByText('The ticket could not be loaded.')).toBeVisible();
    await shot(page, 'passkey-support-chat-error.png');
  });

  test('shows the support while the wallet signs in to DFX', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com' });
    await page.route('**/v1/auth/signMessage*', () => undefined);
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Contact support/ }).click();
    const pending = region(page, 'Support').getByTestId('passkey-trade-pending');
    await expect(pending).toBeVisible();
    // The ring of the wallet, 32px wide, in place of the app's own spinner.
    await expect(pending.locator('> :first-child')).toBeHidden();
    const ring = await pending.evaluate((node) => {
      const { width, borderTopWidth, borderRadius } = getComputedStyle(node, '::before');
      return [width, borderTopWidth, borderRadius];
    });
    expect(ring).toEqual(['32px', '4px', '50%']);
    await shot(page, 'passkey-support-connecting.png');
  });

  test('shows the support after the DFX sign-in failed', async ({ page }) => {
    await openWallet(page, { mail: 'name@example.com' });
    await page.route('**/v1/auth/signMessage*', (route) =>
      fulfillJson(route, { statusCode: 503, message: 'Service Unavailable' }, 503),
    );
    // the fixed time of openWallet stays; the page's clock passes the waits of the repeated read
    const passRepeats = await readRepeats(page, '/v1/auth/signMessage', true);
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Contact support/ }).click();
    const failure = region(page, 'Support').getByTestId('passkey-trade-dfx').getByRole('alert');
    await passRepeats(failure);
    await expect(failure).toContainText('DFX could not be reached');
    await shot(page, 'passkey-support-dfx-error.png');
  });
});
