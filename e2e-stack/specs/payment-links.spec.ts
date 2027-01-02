/**
 * Payment Links / payment-routes / invoice E2E.
 *
 * Owns six App.tsx routes:
 *   /routes, /pl, /pl/assign, /pl/pos, /pl/result, /invoice
 * (/payment-link belongs to shared/payment-link-pages.spec.ts, which holds its only case.)
 *
 * Browser drives the real frontend; Postgres proves writes where the UI mutates data.
 * Payment-link creation via the UI is intentionally blocked for EVM wallets (no Lightning
 * active address) — covered as the real hidden-button behaviour; links are seeded via the
 * SQL factory instead.
 */

import type { Page, Request } from '@playwright/test';
import { ethers } from 'ethers';
import { followSwitch } from './fixtures/follow-switch';
import { emitWalletEvent, injectWallet, type WalletAnswer } from './fixtures/injected-wallet';
import {
  apiDelete,
  apiGet,
  autofill,
  cleanupCreatedData,
  createBuy,
  createPaymentLink,
  createSell,
  createUser,
  expect,
  fulfillRealResponseAfterGate,
  normPath,
  openScreen,
  openToAnonymousInvoices,
  PARTNER_RETURN_URI,
  queryOne,
  queryRows,
  test,
  TEST_IBAN,
  trackRow,
  waitForRow,
} from './fixtures';
import { recordCopiedTexts } from './fixtures/wallet-connect';

// ---------------------------------------------------------------------------
// Types & helpers
// ---------------------------------------------------------------------------

interface PaymentLinkPaymentDto {
  id: number | string;
  status: string;
  amount: number;
  currency?: string | { name?: string };
  externalId?: string;
}

interface PaymentLinkDto {
  id: string;
  routeId: number | string;
  status: string;
  mode: string;
  lnurl: string;
  url?: string;
  externalId?: string;
  label?: string;
  payment?: PaymentLinkPaymentDto | null;
}

// ---------------------------------------------------------------------------
// Minimal bech32 encoder (BIP-173), matching src/util/lnurl.ts's `Lnurl.encode` exactly
// (HRP "LNURL", uppercased output). Used to build an lnurl for a link whose row a test inserts
// itself (/pl/assign) and for links to a foreign host (SEC-080).
// ---------------------------------------------------------------------------

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

function bech32Polymod(values: number[]): number {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) {
      if ((b >> i) & 1) chk ^= GEN[i];
    }
  }
  return chk;
}

function bech32HrpExpand(hrpRaw: string): number[] {
  // Checksum is always computed over the lowercase HRP per BIP-173, regardless of the case the
  // caller (or the final uppercased LNURL output) uses.
  const hrp = hrpRaw.toLowerCase();
  const ret: number[] = [];
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) >> 5);
  ret.push(0);
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) & 31);
  return ret;
}

function bech32CreateChecksum(hrp: string, data: number[]): number[] {
  const values = [...bech32HrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0];
  const mod = bech32Polymod(values) ^ 1;
  const ret: number[] = [];
  for (let p = 0; p < 6; p++) ret.push((mod >> (5 * (5 - p))) & 31);
  return ret;
}

function bech32ToWords(bytes: Buffer): number[] {
  let acc = 0;
  let bits = 0;
  const ret: number[] = [];
  const maxv = (1 << 5) - 1;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      ret.push((acc >> bits) & maxv);
    }
  }
  if (bits > 0) ret.push((acc << (5 - bits)) & maxv);
  return ret;
}

/** Bech32-encode `url` as an LNURL, same as the frontend's `Lnurl.encode`. */
function lnurlEncode(url: string): string {
  const data = bech32ToWords(Buffer.from(url, 'utf8'));
  const combined = [...data, ...bech32CreateChecksum('lnurl', data)];
  let ret = 'lnurl1';
  for (const d of combined) ret += BECH32_CHARSET[d];
  return ret.toUpperCase();
}

/** A host outside DFX that a link sender controls (SEC-080). Nothing in the harness serves it. */
const FOREIGN_ORIGIN = 'https://attacker.example';

/**
 * Records every request the page makes to FOREIGN_ORIGIN and aborts it, so the list is the proof
 * that the page never asked that host; nothing is answered in place of the API.
 */
async function recordForeignRequests(page: Page): Promise<string[]> {
  const seen: string[] = [];
  await page.route(`${FOREIGN_ORIGIN}/**`, (route) => {
    seen.push(route.request().url());
    return route.abort();
  });
  return seen;
}

/**
 * The long polls of a pending payment: the API holds each for one to two minutes until the payment
 * changes (`/lnurlp/wait/` of src/contexts/payment-link.context.tsx, `paymentLink/payment/wait` of
 * src/contexts/payment-link-pos.context.tsx), and the app asks again after a short pause. So
 * `networkidle` does not come before the API ends the first of them.
 */
const LONG_POLLS = ['/lnurlp/wait/', '/paymentLink/payment/wait'];

interface PageRequests {
  open: Set<Request>;
  /** When the last of these requests started or ended. */
  lastChange: number;
}

const pageRequests = new WeakMap<Page, PageRequests>();

/** Follows the requests of the page from its first one on, apart from the long polls. */
function trackRequests(page: Page): void {
  const requests: PageRequests = { open: new Set(), lastChange: Date.now() };
  const isLongPoll = (request: Request) => LONG_POLLS.some((path) => request.url().includes(path));
  page.on('request', (request) => {
    if (isLongPoll(request)) return;
    requests.open.add(request);
    requests.lastChange = Date.now();
  });
  const settle = (request: Request) => {
    if (requests.open.delete(request)) requests.lastChange = Date.now();
  };
  page.on('requestfinished', settle);
  page.on('requestfailed', settle);
  pageRequests.set(page, requests);
}

test.beforeEach(({ page }) => trackRequests(page));

/**
 * `networkidle` without the long polls: the page has loaded, and for 500 ms no other request was
 * open, started or ended. A page this file did not track waits for `networkidle` itself.
 */
async function waitForNetworkQuiet(page: Page): Promise<void> {
  const requests = pageRequests.get(page);
  if (!requests) return page.waitForLoadState('networkidle');

  await page.waitForLoadState('load');
  while (requests.open.size > 0 || Date.now() - requests.lastChange < 500) {
    await page.waitForTimeout(100);
  }
}

/** Wait until the app has left a loading spinner (best-effort) and pathname is stable. */
async function waitForPublicPath(page: Page, expectedPath: string, timeout = 20000): Promise<void> {
  await waitForNetworkQuiet(page);
  const spinner = page.locator('[role="status"], .animate-spin').first();
  if ((await spinner.count()) > 0) {
    await spinner.waitFor({ state: 'detached', timeout: 15000 }).catch(() => {
      /* spinner may remain on purpose (e.g. /pl/pos without lightning) */
    });
  }
  await expect
    .poll(() => normPath(new URL(page.url()).pathname), {
      message: `expected pathname ${expectedPath}`,
      timeout,
    })
    .toBe(normPath(expectedPath));
}

/**
 * Route ids on /routes come from independent per-table sequences (buy, deposit_route), so a
 * buy id and a sell id can collide on a fresh stack (both may legitimately be "1"). Scope the
 * "Route <id>" text lookup to its section heading ("Buy" / "Sell" / "Swap") to disambiguate.
 */
async function routeVisibleInSection(page: Page, heading: string, idText: string): Promise<void> {
  const card = page
    .locator('h2', { hasText: heading })
    .locator('xpath=following-sibling::div')
    .filter({ hasText: idText })
    .first();
  await expect(card).toBeVisible();
}

/** The card "Route <id>" of the Sell section, scoped to its heading like routeVisibleInSection. */
function sellCard(page: Page, idText: string) {
  return page
    .locator('h2', { hasText: 'Sell' })
    .locator('xpath=following-sibling::div')
    .filter({ hasText: idText })
    .first();
}

/** Fetch the PaymentLinkDto (with real server-computed lnurl) for a factory-created link. */
async function fetchPaymentLinkDto(jwt: string, uniqueId: string, paymentLinkId: number): Promise<PaymentLinkDto> {
  // Prefer list endpoint then match — linkId query accepts uniqueId or numeric id depending on API.
  const listedRaw = await apiGet<PaymentLinkDto[] | PaymentLinkDto>('paymentLink', { jwt });
  const listed: PaymentLinkDto[] = Array.isArray(listedRaw) ? listedRaw : listedRaw ? [listedRaw] : [];
  const fromList = listed.find(
    (l) =>
      l.id === uniqueId ||
      l.id === String(paymentLinkId) ||
      (l.externalId != null && (l.externalId === uniqueId || l.externalId.includes(uniqueId))) ||
      String(l.id).toLowerCase() === uniqueId.toLowerCase(),
  );
  if (fromList?.lnurl) return fromList;

  try {
    const byUnique = await apiGet<PaymentLinkDto>(`paymentLink?linkId=${encodeURIComponent(uniqueId)}`, { jwt });
    if (byUnique?.lnurl) return byUnique;
  } catch {
    /* fall through */
  }

  const byNumeric = await apiGet<PaymentLinkDto>(`paymentLink?linkId=${paymentLinkId}`, { jwt });
  if (!byNumeric?.lnurl) {
    throw new Error(
      `Could not resolve lnurl for payment link uniqueId=${uniqueId} id=${paymentLinkId}. ` +
        `List size=${listed.length}`,
    );
  }
  return byNumeric;
}

// ---------------------------------------------------------------------------
// EVM payment with the quote's own address (in-app wallet, pay to address)
// ---------------------------------------------------------------------------

/**
 * A payment link whose quote the API prices and hands EVM payment details for: the API's lnurlp forwarder routes a link
 * id with the `pl_` prefix only (LnUrlForwardService.PAYMENT_LINK_PREFIX), which the factory's link id already carries
 * (its route also has the label row a payment-link answer reads). `standards` replaces the link's standards (default:
 * OpenCryptoPay only). Returns the `lightning=` parameter of the pay page.
 */
async function payableLink(
  tag: string,
  standards?: string[],
): Promise<{ lightning: string; paymentId: number; uniqueId: string; paymentLinkId: number; ownerJwt: string }> {
  const user = await createUser({ tag, language: 'EN', kycLevel: 30, completePersonalData: true });
  const pl = await createPaymentLink(user.jwt, { tag, amount: 10, label: `e2e-${tag}` });
  if (!pl.paymentId || !pl.routeId) throw new Error('payableLink: the factory created no payment or route');

  const uniqueId = pl.uniqueId;
  await queryRows(`UPDATE payment_link SET config = $1 WHERE id = $2`, [
    standards ? JSON.stringify({ standards }) : null,
    pl.paymentLinkId,
  ]);

  return {
    lightning: lnurlEncode(`http://localhost:3000/v1/lnurlp/${uniqueId}`),
    paymentId: pl.paymentId,
    uniqueId,
    paymentLinkId: pl.paymentLinkId,
    ownerJwt: user.jwt,
  };
}

/** A new pending payment of the link, written the way the payment-link factory writes one. */
async function createPaymentLinkPayment(paymentLinkId: number, tag: string): Promise<number> {
  const fiat = await queryOne<{ id: number }>(`SELECT id FROM fiat WHERE name = 'CHF' LIMIT 1`);
  if (!fiat) throw new Error('CHF fiat not seeded');
  const row = await queryOne<{ id: number }>(
    `INSERT INTO payment_link_payment
       ("linkId", "uniqueId", status, amount, "currencyId", mode, "expiryDate", "txCount", "isConfirmed")
     VALUES ($1, $2, 'Pending', 10, $3, 'Single', $4, 0, false) RETURNING id`,
    [
      paymentLinkId,
      `plp_${tag}`
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '')
        .slice(0, 32),
      fiat.id,
      new Date(Date.now() + 24 * 60 * 60 * 1000),
    ],
  );
  if (!row) throw new Error('createPaymentLinkPayment: no row');
  trackRow('payment_link_payment', row.id);
  return row.id;
}

/**
 * The pool of per-quote EVM addresses is filled by the API's minute job (PaymentEvmAddressService.refillPool) and an
 * address is handed out only after it has been stored for 60 seconds, so a fresh stack needs up to about two minutes
 * before the first EVM quote gets its address.
 */
async function waitForAssignableEvmAddress(): Promise<void> {
  await expect
    .poll(
      async () =>
        (
          await queryOne<{ n: number }>(
            `SELECT COUNT(*)::int AS n FROM payment_evm_address
             WHERE "quoteId" IS NULL AND created <= now() - interval '70 seconds'`,
          )
        )?.n ?? 0,
      { message: 'the API fills its pool of EVM payment addresses', timeout: 200_000, intervals: [5_000] },
    )
    .toBeGreaterThan(0);
}

/** The per-quote EVM address the API assigned to the quote `quoteUniqueId`, or undefined. */
async function addressOfQuote(quoteUniqueId: string): Promise<string | undefined> {
  const row = await queryOne<{ address: string }>(
    `SELECT a.address FROM payment_evm_address a JOIN payment_quote q ON q.id = a."quoteId" WHERE q."uniqueId" = $1`,
    [quoteUniqueId],
  );
  return row?.address;
}

/**
 * Asserts that a pay request answer carries a quote for the pending payment of `amount`: a priced Ethereum method and
 * the BTC amount of the LNURL fields, which PaymentLinkService.createPayRequest requires of every quote. The factory's
 * link is on a sell route, for which the API offers only the chains a sale may start on (`sellBlockchains` of the
 * backend); its `loc` configuration leaves Lightning out there, so the quote need not list a Lightning method.
 */
async function expectPayRequestWithQuote(response: { json: () => Promise<unknown> }, amount: number): Promise<void> {
  const body = (await response.json()) as {
    quote?: { id?: string };
    requestedAmount?: { amount?: number };
    minSendable?: number;
    maxSendable?: number;
    transferAmounts?: { method: string; available?: boolean; assets: { asset: string; amount?: number | string }[] }[];
  };
  expect(body.quote?.id, 'the pay request carries a quote').toBeTruthy();
  expect(Number(body.requestedAmount?.amount)).toBe(amount);
  expect(body.minSendable, 'the BTC amount of the LNURL fields').toBeGreaterThan(0);
  expect(body.maxSendable).toBe(body.minSendable);
  const ethereum = body.transferAmounts?.find((transfer) => transfer.method === 'Ethereum');
  expect(ethereum?.available, 'the quote offers Ethereum').toBe(true);
  expect(ethereum?.assets.length).toBeGreaterThan(0);
  for (const { asset, amount: assetAmount } of ethereum?.assets ?? []) {
    expect(Number(assetAmount), `the quote prices ${asset}`).toBeGreaterThan(0);
  }
}

const IN_APP_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 MetaMaskMobile/7.40.0';
const PAYER = '0x00000000000000000000000000000000000E2E01';
// the account the API's loc chain stand-in answers with no token and no coin (LOC_EMPTY_ACCOUNT of the backend),
// checksummed as the wallet names it
const EMPTY_ACCOUNT = ethers.utils.getAddress('0x00000000000000000000000000000000000e2e00');
const SENT_TX_HASH = `0x${'5e'.repeat(32)}`;
const ERC20 = new ethers.utils.Interface(['function transfer(address to, uint256 amount)']);

interface WalletTransaction {
  chainId: string;
  from: string;
  to: string;
  data: string;
  value: string;
}

interface InAppWallet {
  /** the chain the wallet is on, as eth_chainId answers it */
  chainId: string;
  /** the wallet's account (default PAYER, which the stand-in funds) */
  account?: string;
  /** what eth_requestAccounts answers instead of the account (a request the wallet is still processing) */
  accountAnswer?: () => WalletAnswer;
  /** what eth_sendTransaction answers, also later (a wallet dialog the visitor leaves open) */
  sendAnswer: () => WalletAnswer | Promise<WalletAnswer>;
  /** the transactions the page asked the wallet to send */
  sent: WalletTransaction[];
}

/**
 * The wallet of an in-app wallet browser (MetaMask mobile), an external provider: the account and the chain the test
 * sets, and the answer to eth_sendTransaction the test chooses. The API reads the balances and builds the transaction;
 * the wallet only names its account and chain and sends what it is handed.
 */
async function injectInAppWallet(page: Page, wallet: InAppWallet): Promise<void> {
  await injectWallet(page, (method, params) => {
    switch (method) {
      case 'eth_requestAccounts':
        return wallet.accountAnswer?.() ?? { result: [wallet.account ?? PAYER] };
      case 'eth_accounts':
        return { result: [wallet.account ?? PAYER] };
      case 'eth_chainId':
        return { result: wallet.chainId };
      case 'net_version':
        return { result: String(parseInt(wallet.chainId, 16)) };
      case 'eth_sendTransaction':
        wallet.sent.push(params[0] as WalletTransaction);
        return wallet.sendAnswer();
      default:
        return { error: { code: 4200, message: `Unsupported method ${method}` } };
    }
  });
}

/** Whether `response` is the API's answer for the in-app wallet: of the tap on Pay (`send`) or of the wallet check. */
function isWalletAnswer(response: { url: () => string }, send: boolean): boolean {
  const url = response.url();
  return url.includes('/v1/lnurlp/wallet/') && url.includes('send=true') === send;
}

test.describe('Payment links: EVM payment to the own address of the quote', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('pay to address: the Ethereum payment details name the address the API assigned to this quote', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await waitForAssignableEvmAddress();
    const link = await payableLink('pl-p2a', ['OpenCryptoPay', 'PayToAddress']);

    await page.goto(`/pl?lightning=${encodeURIComponent(link.lightning)}`);
    await waitForPublicPath(page, '/pl');

    const details = page.waitForResponse(
      (response) => response.url().includes('/v1/lnurlp/cb/') && response.url().includes('method=Ethereum'),
      { timeout: 60_000 },
    );
    // the standards sit in the collapsed payment details
    await page.getByText('Payment details', { exact: true }).click({ timeout: 30_000 });
    await page
      .getByRole('button', { name: /OpenCryptoPay\.io/ })
      .first()
      .click({ timeout: 30_000 });
    await page.getByRole('button', { name: /^Ethereum address/ }).click({ timeout: 30_000 });
    const response = await details;
    expect(response.status()).toBe(200);

    const { uri } = (await response.json()) as { uri: string };
    const quote = new URL(response.url()).searchParams.get('quote') as string;
    const [, payTo] = /[?&]address=(0x[0-9a-fA-F]{40})/.exec(uri) ?? [];
    expect(uri.startsWith('ethereum:'), 'an EIP-681 payment URI').toBe(true);
    expect(uri).toContain('@1/');
    expect(payTo, 'the URI pays an address of its own').toBeTruthy();
    expect((await addressOfQuote(quote))?.toLowerCase()).toBe(payTo.toLowerCase());

    // the page shows that address, shortened in the middle to the width of the page: what it shows of its start and
    // its end is the start and the end of the assigned address
    const shownAddress = page
      .getByText(new RegExp(`^${payTo.slice(0, 8)}[0-9a-fA-F]*(\\.\\.\\.)?[0-9a-fA-F]*${payTo.slice(-6)}$`))
      .first();
    await expect(shownAddress).toBeVisible();
    const [shownStart, shownEnd = ''] = ((await shownAddress.textContent()) ?? '').split('...');
    expect(payTo.startsWith(shownStart)).toBe(true);
    expect(payTo.endsWith(shownEnd)).toBe(true);
    await expect(page.getByText('Ethereum', { exact: true }).first()).toBeVisible();

    // the QR code holds the OpenCryptoPay link, so with the switch on the page shows none for this standard
    const qrRows = followSwitch('paymentPageQrByDevice') ? 0 : 1;
    await expect(page.getByText('QR Code', { exact: true })).toHaveCount(qrRows);
    await expect(page.getByText(/scan the QR-Code/i)).toHaveCount(0);

    // no other quote holds it
    const holders = await queryRows<{ quoteId: number }>(
      `SELECT "quoteId" FROM payment_evm_address WHERE lower(address) = lower($1)`,
      [payTo],
    );
    expect(holders).toHaveLength(1);
  });

  // Here and not with the other cases of the QR code, which need a wallet: the stack seeds no wallet app.
  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('without a listed wallet the pay page leads to the QR code in the payment details', async ({ page }) => {
      test.setTimeout(420_000);
      const byDevice = followSwitch('paymentPageQrByDevice');
      // the API lists the wallet of an earlier run of this file for up to five minutes
      await expect
        .poll(async () => (await apiGet<unknown[]>('paymentLink/walletApp')).length, {
          message: 'the API lists no wallet',
          timeout: 330_000,
          intervals: [5_000],
        })
        .toBe(0);
      const link = await payableLink('pl-qr-no-wallet');

      await page.goto(`/pl?lightning=${encodeURIComponent(link.lightning)}`);

      const inDetails = page.getByText('The QR code of this payment is in the payment details.', { exact: true });
      const scan = page.getByText('Scan the QR-Code with a compatible app to complete the payment.', { exact: true });
      await expect(byDevice ? inDetails : scan).toBeVisible({ timeout: 30_000 });
      await expect(byDevice ? scan : inDetails).toHaveCount(0);
      await page.getByText('Payment details', { exact: true }).click();
      await expect(page.getByText('QR Code', { exact: true })).toBeVisible();
    });
  });

  // The payment expires after a day, so the API ends the first wait after about 110 s with `Pending`
  // (PAYMENT_WAIT_MAX_SECONDS of the backend). Both pages wait at the same time, so the case takes that long once.
  test('the pay page and the point of sale wait on for a payment the API still answers as pending, and show its end', async ({
    page,
    context,
  }) => {
    test.setTimeout(300_000);
    const link = await payableLink('pl-wait-on');
    const key = `e2e-key-${link.uniqueId}`;
    await queryRows(`UPDATE payment_link SET config = $1 WHERE id = $2`, [
      JSON.stringify({ accessKeys: [key] }),
      link.paymentLinkId,
    ]);

    const terminal = await context.newPage();
    trackRequests(terminal);
    const lightning = encodeURIComponent(link.lightning);
    const pages = [
      { shown: page, wait: '/v1/lnurlp/wait/', path: `/pl?lightning=${lightning}` },
      { shown: terminal, wait: '/v1/paymentLink/payment/wait', path: `/pl/pos?lightning=${lightning}&key=${key}` },
    ];

    await Promise.all(
      pages.map(async ({ shown, wait, path }) => {
        const firstWait = shown.waitForResponse((response) => response.url().includes(wait), { timeout: 180_000 });
        await shown.goto(path);
        const first = await firstWait;
        expect(first.status()).toBe(200);
        const answer = (await first.json()) as { status?: string; payment?: { status: string } };
        expect(answer.payment?.status ?? answer.status).toBe('Pending');

        const next = await shown.waitForRequest((request) => request.url().includes(wait), { timeout: 30_000 });
        expect(next.url()).toBe(first.url());
      }),
    );
    await expect(terminal.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();

    await apiDelete(`paymentLink/payment?linkId=${link.paymentLinkId}`, { jwt: link.ownerJwt });
    await expect(page.getByText('CANCELLED', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(terminal.getByRole('button', { name: 'Create Payment', exact: true })).toBeVisible({
      timeout: 30_000,
    });
  });

  // The API decides how the in-app wallet pays (the chain check, the asset and balance, the sent state); the page only
  // names the wallet's account and chain, has the wallet send the API's transaction, reports its hash and shows the
  // answer. The API's loc chain stand-in answers every balanceOf with one million tokens (none for EMPTY_ACCOUNT) and
  // knows no transaction the wallet sends, so a coin payment and a reverted, misdirected or foreign-account
  // transaction are proven by the unit tests of both repositories, not here.
  test.describe('in-app wallet browser', () => {
    test.use({ userAgent: IN_APP_USER_AGENT });

    const PAYABLE = /^Complete this payment using [\d.]+ \S+ on Ethereum\.$/;
    const REPORT_AGAIN = 'Report the payment again';
    const SENT_NOTICE = 'Payment sent, waiting for its confirmation.';

    async function openPayPage(page: Page, tag: string, wallet: InAppWallet, offered = true) {
      await waitForAssignableEvmAddress();
      const link = await payableLink(tag);
      await injectInAppWallet(page, wallet);
      await page.goto(`/pl?lightning=${encodeURIComponent(link.lightning)}`);
      if (offered) await expect(page.getByText(PAYABLE)).toBeVisible({ timeout: 30_000 });
      return link;
    }

    /**
     * The in-app wallet reports the API recorded for the quotes of the payment `paymentId`: the rows of the append-only
     * table payment_quote_wallet_report (a refused report keeps its row, with refusedDate).
     */
    async function walletReportsOfPayment(paymentId: number): Promise<number> {
      const row = await queryOne<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM payment_quote_wallet_report r
         JOIN payment_quote q ON q.id = r."quoteId"
         WHERE q."paymentId" = $1`,
        [paymentId],
      );
      return row?.n ?? 0;
    }

    /** The rows of payment_quote_wallet_report for the quotes of the payment `paymentId`, oldest first. */
    async function walletReportRows(paymentId: number) {
      return queryRows<{ txId: string; account: string; provenDate: Date | null; refusedDate: Date | null }>(
        `SELECT r."txId", r.account, r."provenDate", r."refusedDate" FROM payment_quote_wallet_report r
         JOIN payment_quote q ON q.id = r."quoteId"
         WHERE q."paymentId" = $1
         ORDER BY r.id`,
        [paymentId],
      );
    }

    /** That the payment `paymentId` holds exactly one report of the payer's transfer, not yet proven and not refused. */
    async function expectOneUnprovenReport(paymentId: number): Promise<void> {
      expect(await walletReportRows(paymentId)).toEqual([
        { txId: SENT_TX_HASH, account: PAYER.toLowerCase(), provenDate: null, refusedDate: null },
      ]);
    }

    /** The report of the wallet's transfer the page holds in the session store, or null. */
    async function heldReport(page: Page): Promise<Record<string, string> | null> {
      const stored = await page.evaluate(() => window.sessionStorage.getItem('dfx.paymentLinkReport'));
      return stored ? (JSON.parse(stored) as Record<string, string>) : null;
    }

    // The API records every report of the account unless its node shows that it cannot be the account's transfer. Its
    // loc chain stand-in knows no transaction the injected wallet answers, so the report is recorded unproven (the API
    // checks it again later), and the API answers Sent for it: the page shows the payment as sent.
    test('sends exactly the transaction the API builds, reports it with the account and shows it sent, also after a reload', async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const wallet: InAppWallet = { chainId: '0x1', sent: [], sendAnswer: () => ({ result: SENT_TX_HASH }) };
      const link = await openPayPage(page, 'pl-inapp-sent', wallet);
      const pay = page.getByRole('button', { name: 'Pay', exact: true });
      const reportAgain = page.getByRole('button', { name: REPORT_AGAIN, exact: true });

      const tap = page.waitForResponse((r) => isWalletAnswer(r, true));
      const report = page.waitForResponse((r) => r.url().includes('/v1/lnurlp/tx/'));
      await pay.click();

      const tapResponse = await tap;
      expect(tapResponse.status()).toBe(200);
      const answer = (await tapResponse.json()) as { state: string; amount: number; transaction: WalletTransaction };
      expect(answer.state).toBe('Payable');
      const reportResponse = await report;
      const reportUrl = new URL(reportResponse.url());
      const quote = reportUrl.searchParams.get('quote') as string;
      const quoteAddress = await addressOfQuote(quote);
      expect(quoteAddress, 'the API assigned the quote its own address').toBeTruthy();

      // the wallet got the API's transaction unchanged: the dEURO contract moves the amount to the quote's own address;
      // it carries no gas price, the wallet sets the fee
      const dEuro = await queryOne<{ chainId: string }>(
        `SELECT "chainId" FROM asset WHERE "uniqueName" = 'Ethereum/dEURO'`,
      );
      expect(wallet.sent).toEqual([answer.transaction]);
      const { transaction } = answer;
      expect(transaction.chainId).toBe('0x1');
      expect(transaction.from.toLowerCase()).toBe(PAYER.toLowerCase());
      expect(transaction.to.toLowerCase()).toBe(dEuro?.chainId.toLowerCase());
      expect(ethers.BigNumber.from(transaction.value).isZero()).toBe(true);
      for (const feeField of ['gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas']) {
        expect(transaction).not.toHaveProperty(feeField);
        expect(wallet.sent[0]).not.toHaveProperty(feeField);
      }
      const [to, amount] = ERC20.decodeFunctionData('transfer', transaction.data);
      expect((to as string).toLowerCase()).toBe(quoteAddress?.toLowerCase());
      // dEURO has 18 decimals
      expect(Number(ethers.utils.formatUnits(amount as ethers.BigNumber, 18))).toBeCloseTo(answer.amount, 6);

      // the report carries the hash and the account; the API records it, unproven, as the account's report
      expect(reportResponse.status()).toBe(200);
      expect(reportUrl.searchParams.get('tx')).toBe(SENT_TX_HASH);
      expect(reportUrl.searchParams.get('method')).toBe('Ethereum');
      expect(reportUrl.searchParams.get('account')?.toLowerCase()).toBe(PAYER.toLowerCase());

      // the API answers Sent: the payment shows as sent, no second transfer, no hash held
      const sentNotice = page.getByText(SENT_NOTICE, { exact: true });
      await expect(sentNotice).toBeVisible({ timeout: 30_000 });
      await expect(pay).toHaveCount(0);
      await expect(reportAgain).toHaveCount(0);
      expect(await heldReport(page)).toBeNull();
      await expectOneUnprovenReport(link.paymentId);

      // a reload: the API answers Sent again, nothing is reported again
      const reports: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/v1/lnurlp/tx/')) reports.push(request.url());
      });
      const reloaded = page.waitForResponse((r) => isWalletAnswer(r, false));
      await page.reload();
      expect(await (await reloaded).json()).toMatchObject({ state: 'Sent' });
      await expect(sentNotice).toBeVisible({ timeout: 30_000 });
      await expect(pay).toHaveCount(0);
      expect(reports).toHaveLength(0);
      expect(wallet.sent).toHaveLength(1);
      expect(await heldReport(page)).toBeNull();
      await expectOneUnprovenReport(link.paymentId);
    });

    test('ends a transfer the visitor cancels in the wallet without an error or a report, and pays on the next tap', async ({
      page,
    }) => {
      test.setTimeout(300_000);
      let cancel = true;
      const wallet: InAppWallet = {
        chainId: '0x1',
        sent: [],
        sendAnswer: () =>
          cancel
            ? { error: { code: 4001, message: 'MetaMask Tx Signature: User denied transaction signature.' } }
            : { result: SENT_TX_HASH },
      };
      await openPayPage(page, 'pl-inapp-cancel', wallet);
      const reports: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/v1/lnurlp/tx/')) reports.push(request.url());
      });
      const pay = page.getByRole('button', { name: 'Pay', exact: true });
      const reportAgain = page.getByRole('button', { name: REPORT_AGAIN, exact: true });

      await pay.click();
      await expect.poll(() => wallet.sent.length, { timeout: 30_000 }).toBe(1);

      // no error, nothing reported or held, the payment stays open
      await expect(pay).toBeEnabled({ timeout: 30_000 });
      await expect(page.getByText(/User denied transaction signature/)).toHaveCount(0);
      await expect(reportAgain).toHaveCount(0);
      expect(reports).toHaveLength(0);
      expect(await heldReport(page)).toBeNull();

      // the visitor pays after all
      cancel = false;
      const report = page.waitForResponse((r) => r.url().includes('/v1/lnurlp/tx/'));
      await pay.click();
      expect((await report).status()).toBe(200);
      await expect(page.getByText(SENT_NOTICE, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(pay).toHaveCount(0);
      await expect(reportAgain).toHaveCount(0);
      expect(wallet.sent).toHaveLength(2);
    });

    // The API refuses a report with 400 for every transaction that cannot pay the quote. Its loc chain stand-in knows no
    // browser transaction, so the refusal reachable here is the invalid transaction id; the page shows every refusal
    // alike, with the API's message, and offers Pay again.
    test('shows the message of a refused report and pays on the next tap', async ({ page }) => {
      test.setTimeout(300_000);
      // the first answer is no transaction hash (the API refuses it), the second one is
      let hash = '0x5e5e';
      const wallet: InAppWallet = { chainId: '0x1', sent: [], sendAnswer: () => ({ result: hash }) };
      const link = await openPayPage(page, 'pl-inapp-refused', wallet);
      const pay = page.getByRole('button', { name: 'Pay', exact: true });
      const reportAgain = page.getByRole('button', { name: REPORT_AGAIN, exact: true });

      const refused = page.waitForResponse((r) => r.url().includes('/v1/lnurlp/tx/'));
      await pay.click();
      const refusedResponse = await refused;
      expect(refusedResponse.status()).toBe(400);
      const { message } = (await refusedResponse.json()) as { message: string };
      expect(message, 'the refusal names its reason').toBeTruthy();

      const refusal = page.getByText(message, { exact: true });
      await expect(refusal).toBeVisible();
      await expect(pay).toBeVisible();
      await expect(reportAgain).toHaveCount(0);
      expect(await heldReport(page)).toBeNull();
      // the refusal recorded no report of the payer that is not refused
      expect((await walletReportRows(link.paymentId)).filter((row) => !row.refusedDate)).toEqual([]);

      hash = SENT_TX_HASH;
      const accepted = page.waitForResponse((r) => r.url().includes('/v1/lnurlp/tx/'));
      await pay.click();
      expect((await accepted).status()).toBe(200);

      await expect(page.getByText(SENT_NOTICE, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(refusal).toHaveCount(0);
      await expect(pay).toHaveCount(0);
      expect(wallet.sent).toHaveLength(2);
      expect((await walletReportRows(link.paymentId)).filter((row) => !row.refusedDate)).toEqual([
        { txId: SENT_TX_HASH, account: PAYER.toLowerCase(), provenDate: null, refusedDate: null },
      ]);
    });

    // A report that never reaches the API (here answered with 503 by the browser itself, in place of a lost request)
    // leaves the page holding the wallet's hash: it reports the same transfer again, never a second one.
    test('offers to report a lost report again instead of Pay, and shows the payment sent once the API has it', async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const wallet: InAppWallet = { chainId: '0x1', sent: [], sendAnswer: () => ({ result: SENT_TX_HASH }) };
      const link = await openPayPage(page, 'pl-inapp-lost-report', wallet);
      const pay = page.getByRole('button', { name: 'Pay', exact: true });
      const reportAgain = page.getByRole('button', { name: REPORT_AGAIN, exact: true });
      const reports: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/v1/lnurlp/tx/')) reports.push(request.url());
      });
      await page.route(
        (url) => url.pathname.includes('/v1/lnurlp/tx/'),
        (route) =>
          route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 503, message: 'Service Unavailable' }),
          }),
        { times: 1 },
      );

      await pay.click();

      await expect(page.getByText('Service Unavailable', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(reportAgain).toBeVisible();
      await expect(pay).toHaveCount(0);
      expect(reports).toHaveLength(1);
      expect(await walletReportsOfPayment(link.paymentId)).toBe(0);

      const report = page.waitForResponse((r) => r.url().includes('/v1/lnurlp/tx/'));
      await reportAgain.click();
      const reportResponse = await report;
      expect(reportResponse.status()).toBe(200);
      expect(reports).toHaveLength(2);
      expect(reports[1]).toBe(reports[0]);
      expect(new URL(reportResponse.url()).searchParams.get('tx')).toBe(SENT_TX_HASH);

      // the report reached the API, which records it and answers Sent: the hash is no longer held
      await expect(page.getByText(SENT_NOTICE, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('Service Unavailable', { exact: true })).toHaveCount(0);
      await expect(reportAgain).toHaveCount(0);
      await expect(pay).toHaveCount(0);
      expect(await heldReport(page)).toBeNull();
      await expectOneUnprovenReport(link.paymentId);
      expect(wallet.sent).toHaveLength(1);
    });

    test('shows a wallet error of a tap with Pay, and pays on the next tap', async ({ page }) => {
      test.setTimeout(300_000);
      let fail = true;
      const wallet: InAppWallet = {
        chainId: '0x1',
        sent: [],
        sendAnswer: () =>
          fail ? { error: { code: -32603, message: 'insufficient funds for gas' } } : { result: SENT_TX_HASH },
      };
      const link = await openPayPage(page, 'pl-inapp-wallet-error', wallet);
      const pay = page.getByRole('button', { name: 'Pay', exact: true });
      const reports: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/v1/lnurlp/tx/')) reports.push(request.url());
      });

      await pay.click();

      // the wallet refused to send on the payment the page shows: its error, Pay again, nothing reported or held
      const walletError = page.getByText('insufficient funds for gas', { exact: true });
      await expect(walletError).toBeVisible({ timeout: 30_000 });
      await expect(pay).toBeEnabled();
      await expect(page.getByText(PAYABLE)).toBeVisible();
      expect(reports).toHaveLength(0);
      expect(await heldReport(page)).toBeNull();
      expect(await walletReportsOfPayment(link.paymentId)).toBe(0);

      // the next tap pays: the wallet sends the API's transaction, the API records the report and answers Sent
      fail = false;
      const tap = page.waitForResponse((r) => isWalletAnswer(r, true));
      const report = page.waitForResponse((r) => r.url().includes('/v1/lnurlp/tx/'));
      await pay.click();
      const { transaction } = (await (await tap).json()) as { transaction: WalletTransaction };
      expect((await report).status()).toBe(200);
      expect(wallet.sent).toHaveLength(2);
      expect(wallet.sent[1]).toEqual(transaction);
      await expect(page.getByText(SENT_NOTICE, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(walletError).toHaveCount(0);
      await expect(pay).toHaveCount(0);
      await expectOneUnprovenReport(link.paymentId);
    });

    test('drops the wallet error of a tap when the wallet switches its account or network', async ({ page }) => {
      test.setTimeout(300_000);
      const wallet: InAppWallet = {
        chainId: '0x1',
        sent: [],
        sendAnswer: () => ({ error: { code: -32603, message: 'insufficient funds for gas' } }),
      };
      await openPayPage(page, 'pl-inapp-wallet-error-switch', wallet);
      const walletError = page.getByText('insufficient funds for gas', { exact: true });

      await page.getByRole('button', { name: 'Pay', exact: true }).click();
      await expect(walletError).toBeVisible({ timeout: 30_000 });

      // the visitor switches the wallet's network: the new check decides what the page shows
      wallet.chainId = '0xa86a';
      const switched = page.waitForResponse((r) => isWalletAnswer(r, false), { timeout: 30_000 });
      await emitWalletEvent(page, 'chainChanged', '0xa86a');
      expect(await (await switched).json()).toMatchObject({ state: 'UnsupportedBlockchain' });
      await expect(page.getByText('Selected blockchain is not supported', { exact: true })).toBeVisible({
        timeout: 30_000,
      });
      await expect(walletError).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Pay', exact: true })).toHaveCount(0);

      // and back, by its account: the new check offers Pay, still without the old error
      wallet.chainId = '0x1';
      const back = page.waitForResponse((r) => isWalletAnswer(r, false), { timeout: 30_000 });
      await emitWalletEvent(page, 'accountsChanged', [PAYER]);
      expect(await (await back).json()).toMatchObject({ state: 'Payable' });
      await expect(page.getByText(PAYABLE)).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Pay', exact: true })).toBeVisible();
      await expect(walletError).toHaveCount(0);
      expect(wallet.sent).toHaveLength(1);
    });

    // A wallet rejects a second request while an earlier one is still open in it, with English text only: the page shows
    // the hint to confirm or close that request instead of the wallet's text.
    const PENDING_HINT = 'Please confirm or close the pending request in your wallet.';

    test('shows the pending-request hint when the wallet is still processing the account request, without Pay', async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const wallet: InAppWallet = {
        chainId: '0x1',
        sent: [],
        accountAnswer: () => ({ error: { code: -32603, message: 'Already processing unlock. Please wait.' } }),
        sendAnswer: () => ({ result: SENT_TX_HASH }),
      };
      const checks: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/v1/lnurlp/wallet/')) checks.push(request.url());
      });
      await openPayPage(page, 'pl-inapp-pending-account', wallet, false);

      await expect(page.getByText(PENDING_HINT, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('Already processing unlock. Please wait.')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Pay', exact: true })).toHaveCount(0);
      // without an account the page asks the API nothing for the wallet
      expect(checks).toHaveLength(0);
      expect(wallet.sent).toHaveLength(0);
    });

    test('shows the pending-request hint of a tap with Pay while the wallet is still processing a transfer', async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const wallet: InAppWallet = {
        chainId: '0x1',
        sent: [],
        sendAnswer: () => ({
          error: { code: -32603, message: 'Already processing eth_sendTransaction. Please wait.' },
        }),
      };
      const link = await openPayPage(page, 'pl-inapp-pending-send', wallet);
      const pay = page.getByRole('button', { name: 'Pay', exact: true });

      await pay.click();

      await expect(page.getByText(PENDING_HINT, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('Already processing eth_sendTransaction. Please wait.')).toHaveCount(0);
      // nothing was sent: Pay stays for the next tap, and nothing is reported or held
      await expect(pay).toBeEnabled();
      expect(wallet.sent).toHaveLength(1);
      expect(await heldReport(page)).toBeNull();
      expect(await walletReportsOfPayment(link.paymentId)).toBe(0);
    });

    test('shows that a wallet without funds cannot pay, and offers Pay once the wallet switches to a funded account', async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const wallet: InAppWallet = {
        chainId: '0x1',
        account: EMPTY_ACCOUNT,
        sent: [],
        sendAnswer: () => ({ result: SENT_TX_HASH }),
      };
      const checked = page.waitForResponse((r) => isWalletAnswer(r, false), { timeout: 30_000 });
      await openPayPage(page, 'pl-inapp-insufficient', wallet, false);
      const checkedResponse = await checked;
      expect(new URL(checkedResponse.url()).searchParams.get('account')).toBe(EMPTY_ACCOUNT);
      expect(await checkedResponse.json()).toMatchObject({ state: 'InsufficientBalance', blockchain: 'Ethereum' });

      const insufficient = page.getByText(
        'Your wallet does not hold enough funds for this payment on its current network.',
        { exact: true },
      );
      const pay = page.getByRole('button', { name: 'Pay', exact: true });
      await expect(insufficient).toBeVisible({ timeout: 30_000 });
      await expect(pay).toHaveCount(0);

      // the visitor switches the wallet to the funded account, which reports it
      wallet.account = PAYER;
      const rechecked = page.waitForResponse((r) => isWalletAnswer(r, false), { timeout: 30_000 });
      await emitWalletEvent(page, 'accountsChanged', [PAYER]);
      expect(new URL((await rechecked).url()).searchParams.get('account')?.toLowerCase()).toBe(PAYER.toLowerCase());
      await expect(page.getByText(PAYABLE)).toBeVisible({ timeout: 30_000 });
      await expect(pay).toBeVisible();
      await expect(insufficient).toHaveCount(0);
      expect(wallet.sent).toHaveLength(0);
    });

    test('shows the message of a wallet check the API refuses, without Pay', async ({ page }) => {
      test.setTimeout(300_000);
      const wallet: InAppWallet = { chainId: '0x0', sent: [], sendAnswer: () => ({ result: SENT_TX_HASH }) };
      const checked = page.waitForResponse((r) => isWalletAnswer(r, false), { timeout: 30_000 });
      await openPayPage(page, 'pl-inapp-invalid-chain', wallet, false);
      const checkedResponse = await checked;
      expect(new URL(checkedResponse.url()).searchParams.get('chain')).toBe('0');
      expect(checkedResponse.status()).toBe(400);
      const { message } = (await checkedResponse.json()) as { message: string };
      expect(message).toMatch(/invalid chain/i);

      await expect(page.getByText(message, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Pay', exact: true })).toHaveCount(0);
      expect(wallet.sent).toHaveLength(0);
    });

    test('offers no Pay while the wallet is on a chain that is no payment-link chain, and pays once it is switched back', async ({
      page,
    }) => {
      test.setTimeout(300_000);
      // Avalanche C-Chain (43114) is no payment-link chain at all, so the API answers UnsupportedBlockchain whatever
      // EVM chains the quote offers
      const wallet: InAppWallet = { chainId: '0xa86a', sent: [], sendAnswer: () => ({ result: SENT_TX_HASH }) };
      const checked = page.waitForResponse((r) => isWalletAnswer(r, false), { timeout: 30_000 });
      await openPayPage(page, 'pl-inapp-network', wallet, false);
      const checkedResponse = await checked;
      expect(new URL(checkedResponse.url()).searchParams.get('chain')).toBe('43114');
      expect(await checkedResponse.json()).toMatchObject({ state: 'UnsupportedBlockchain' });

      const unsupported = page.getByText('Selected blockchain is not supported', { exact: true });
      const pay = page.getByRole('button', { name: 'Pay', exact: true });
      await expect(unsupported).toBeVisible({ timeout: 30_000 });
      await expect(pay).toHaveCount(0);
      expect(wallet.sent).toHaveLength(0);

      // the visitor switches the wallet back to Ethereum, which reports it
      wallet.chainId = '0x1';
      await emitWalletEvent(page, 'chainChanged', '0x1');
      await expect(page.getByText(PAYABLE)).toBeVisible({ timeout: 30_000 });
      await expect(unsupported).toHaveCount(0);

      const report = page.waitForResponse((r) => r.url().includes('/v1/lnurlp/tx/'));
      await pay.click();
      expect((await report).status()).toBe(200);
      await expect(page.getByText(SENT_NOTICE, { exact: true })).toBeVisible({ timeout: 30_000 });
      expect(wallet.sent).toHaveLength(1);
      expect(wallet.sent[0].chainId).toBe('0x1');
    });

    test("offers the link's next payment again once the merchant cancelled the paid one, and drops the held hash", async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const wallet: InAppWallet = { chainId: '0x1', sent: [], sendAnswer: () => ({ result: SENT_TX_HASH }) };
      const link = await openPayPage(page, 'pl-inapp-ended', wallet);
      const reportAgain = page.getByRole('button', { name: REPORT_AGAIN, exact: true });

      // the report is lost on its way (answered with 503 by the browser itself), so the page holds the hash
      await page.route(
        (url) => url.pathname.includes('/v1/lnurlp/tx/'),
        (route) =>
          route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ statusCode: 503, message: 'Service Unavailable' }),
          }),
        { times: 1 },
      );
      await page.getByRole('button', { name: 'Pay', exact: true }).click();
      await expect(reportAgain).toBeVisible({ timeout: 30_000 });
      expect(await heldReport(page)).toMatchObject({ tx: SENT_TX_HASH });

      // the merchant cancels the payment the transfer was sent for (the API's own cancel), so it ends unpaid
      await apiDelete(`paymentLink/payment?linkId=${link.paymentLinkId}`, { jwt: link.ownerJwt });
      await expect(page.getByText('CANCELLED', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(reportAgain).toHaveCount(0, { timeout: 30_000 });
      await expect.poll(() => heldReport(page), { timeout: 30_000 }).toBeNull();

      // the link's next payment can be paid again from the same page
      const next = await createPaymentLinkPayment(link.paymentLinkId, `${link.uniqueId}-next`);
      await expect(page.getByRole('button', { name: 'Pay', exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(reportAgain).toHaveCount(0);
      expect(wallet.sent).toHaveLength(1);
      expect(await walletReportsOfPayment(next)).toBe(0);
    });

    test('marks nothing on the next payment when the wallet sends after the merchant cancelled the paid one', async ({
      page,
    }) => {
      test.setTimeout(300_000);
      let release: (answer: WalletAnswer) => void = () => undefined;
      const wallet: InAppWallet = {
        chainId: '0x1',
        sent: [],
        sendAnswer: () => new Promise<WalletAnswer>((resolve) => (release = resolve)),
      };
      const link = await openPayPage(page, 'pl-inapp-replaced', wallet);
      const pay = page.getByRole('button', { name: 'Pay', exact: true });

      // the visitor taps Pay and leaves the wallet dialog open
      await pay.click();
      await expect.poll(() => wallet.sent.length, { timeout: 30_000 }).toBe(1);

      // meanwhile the merchant cancels the payment, and the link gets its next one
      await apiDelete(`paymentLink/payment?linkId=${link.paymentLinkId}`, { jwt: link.ownerJwt });
      await expect(page.getByText('CANCELLED', { exact: true })).toBeVisible({ timeout: 30_000 });
      const next = await createPaymentLinkPayment(link.paymentLinkId, `${link.uniqueId}-next`);
      await expect(page.getByText(PAYABLE)).toBeVisible({ timeout: 60_000 });

      // the visitor confirms the transfer of the cancelled payment: the page reports it, and the next payment stays
      // open, without the answer of that report and without holding its hash
      const report = page.waitForResponse((r) => r.url().includes('/v1/lnurlp/tx/'), { timeout: 30_000 });
      const answer = page.waitForResponse((r) => isWalletAnswer(r, false), { timeout: 30_000 });
      release({ result: SENT_TX_HASH });
      await report;
      expect(await (await answer).json()).toMatchObject({ state: 'Payable' });
      await expect(pay).toBeEnabled({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: REPORT_AGAIN, exact: true })).toHaveCount(0);
      await expect(page.locator('p.text-dfxRed-100')).toHaveCount(0);
      expect(await heldReport(page)).toBeNull();
      expect(await walletReportsOfPayment(next)).toBe(0);
    });

    test('shows no wallet error that arrives after the merchant replaced the payment', async ({ page }) => {
      test.setTimeout(300_000);
      let release: (answer: WalletAnswer) => void = () => undefined;
      const wallet: InAppWallet = {
        chainId: '0x1',
        sent: [],
        sendAnswer: () => new Promise<WalletAnswer>((resolve) => (release = resolve)),
      };
      const link = await openPayPage(page, 'pl-inapp-late-error', wallet);
      const pay = page.getByRole('button', { name: 'Pay', exact: true });

      await pay.click();
      await expect.poll(() => wallet.sent.length, { timeout: 30_000 }).toBe(1);
      await apiDelete(`paymentLink/payment?linkId=${link.paymentLinkId}`, { jwt: link.ownerJwt });
      await expect(page.getByText('CANCELLED', { exact: true })).toBeVisible({ timeout: 30_000 });
      await createPaymentLinkPayment(link.paymentLinkId, `${link.uniqueId}-next`);
      await expect(page.getByText(PAYABLE)).toBeVisible({ timeout: 60_000 });

      // the wallet finally answers the old payment's transfer with an error
      release({ error: { code: -32603, message: 'insufficient funds for gas' } });
      await expect(pay).toBeEnabled({ timeout: 30_000 });
      await expect(page.getByText(/insufficient funds/)).toHaveCount(0);
      await expect(page.getByText(PAYABLE)).toBeVisible();
    });
  });
});

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

test.describe.configure({ mode: 'serial' });

test.describe('Payment links / routes / invoice', () => {
  // The stack seeds no wallet app, and the API keeps its list for five minutes. So the wallet the payer chooses on /pl is
  // written before the first case, and waitForPayWallet waits until the API lists it.
  const payWallet = `E2E Pay Wallet ${Date.now()}`;

  test.beforeAll(async () => {
    const row = await queryOne<{ id: number }>(
      `INSERT INTO wallet_app (name, "iconUrl", "deepLink", blockchains, recommended, active)
       VALUES ($1, $2, 'e2e-pay-wallet:', 'Ethereum', true, true) RETURNING id`,
      [payWallet, `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"/>')}`],
    );
    trackRow('wallet_app', row?.id);
  });

  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  async function waitForPayWallet(): Promise<void> {
    await expect
      .poll(async () => (await apiGet<{ name: string }[]>('paymentLink/walletApp')).map(({ name }) => name), {
        message: 'the API lists the wallet written for this run',
        timeout: 330_000,
        intervals: [5_000],
      })
      .toContain(payWallet);
  }

  // =========================================================================
  // /routes
  // =========================================================================

  // /routes without a session: shared/payment-link-pages.spec.ts.

  test('/routes: empty user sees empty-state copy', async ({ page }) => {
    // GET /v1/route leaves out `swap` while swap is off (loc); the payment routes context of @dfx.swiss/react
    // (1.12.0-beta.6, DFXswiss/packages#317) reads a list it leaves out as no routes.
    const user = await createUser({ tag: 'pl-routes-empty', language: 'EN', kycLevel: 30, completePersonalData: true });

    await openScreen(page, '/routes', user.jwt);

    await expect(page.getByText('You have no payment routes yet', { exact: true })).toBeVisible();
    // Title is layout-level copy for this screen.
    await expect(page.getByText('Payment routes', { exact: true }).first()).toBeVisible();
  });

  test('/routes: buy, sell, payment link and pending payment appear; Create Payment Link stays hidden', async ({
    page,
  }) => {
    const user = await createUser({ tag: 'pl-routes-mixed', language: 'EN', kycLevel: 30, completePersonalData: true });
    const buy = await createBuy(user.jwt);
    const { sellId } = await createSell(user.jwt, { blockchain: 'Ethereum' });
    const pl = await createPaymentLink(user.jwt, {
      tag: 'pl-routes-mixed',
      amount: 18.5,
      label: 'e2e-routes-pl-label',
    });

    // DB preconditions for what the list should surface.
    await waitForRow(`SELECT id FROM buy WHERE id = $1`, [buy.buyId]);
    await waitForRow(`SELECT id FROM deposit_route WHERE id = $1 AND type = 'Sell'`, [sellId]);
    await waitForRow(`SELECT id, status FROM payment_link WHERE id = $1`, [pl.paymentLinkId]);
    expect(pl.paymentId, 'factory should create a pending payment_link_payment').toBeTruthy();
    const paymentRow = await waitForRow<{ id: number; amount: number; status: string }>(
      `SELECT id, amount, status FROM payment_link_payment WHERE id = $1`,
      [pl.paymentId],
    );
    expect(paymentRow.status).toBe('Pending');
    expect(Number(paymentRow.amount)).toBe(18.5);

    await openScreen(page, '/routes', user.jwt);

    // Buy + sell route cards (title is "Route <id>" — numeric id is language-stable).
    await routeVisibleInSection(page, 'Buy', `Route ${buy.buyId}`);
    await routeVisibleInSection(page, 'Sell', `Route ${sellId}`);
    // The Ethereum sell route has its deposit, so its card names the deposit blockchain.
    await expect(sellCard(page, `Route ${sellId}`)).toContainText('Ethereum');
    // The payment link's own Lightning route is no sell card: the API's loc configuration keeps Lightning out of its
    // sell chains (`sellBlockchains`), so GET /v1/route lists it only under the payment links below.
    if (pl.routeId) {
      const sellSection = page.locator('h2', { hasText: 'Sell' }).locator('xpath=following-sibling::div');
      await expect(sellSection.getByText(`Route ${pl.routeId}`, { exact: true })).toHaveCount(0);
    }

    // Payment Links section + card content unique to this screen.
    await expect(page.getByRole('heading', { name: 'Payment Links', exact: true })).toBeVisible();
    await expect(page.getByText('e2e-routes-pl-label', { exact: true })).toBeVisible();
    if (pl.routeId) {
      await expect(page.getByText(`Payment route ${pl.routeId}`, { exact: true })).toBeVisible();
    }
    await expect(page.getByText('Active', { exact: true }).first()).toBeVisible();

    // Expand the payment-link collapsible so the nested "Payment" row's summary status
    // mounts into the DOM. The nested row's amount detail is only revealed once
    // expandedPaymentLinkId targets it (set by other app flows, e.g. after a label rename),
    // so the collapsed summary status ("Pending") is the stable UI signal that the payment
    // surfaced under its link — the amount itself is proven against the DB below.
    await page.getByText('e2e-routes-pl-label', { exact: true }).click();
    await expect(page.getByText('Pending', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    // The DB row is still the source of truth for the amount.
    expect(pl.paymentId).toBeTruthy();
    const uiPayment = await queryOne<{ id: number; amount: number }>(
      `SELECT id, amount FROM payment_link_payment WHERE id = $1`,
      [pl.paymentId],
    );
    expect(Number(uiPayment?.amount)).toBe(18.5);

    // EVM wallets never expose Lightning on the active address — Create Payment Link must stay hidden.
    // That is the real product behaviour, not a harness gap (see test-data.md: no Lightning seed).
    const createPlBtn = page.locator('button', { hasText: 'Create Payment Link' });
    await expect(createPlBtn).toBeHidden();
  });

  test('/routes: Download QR code names the file after the account and the external ID, every space replaced', async ({
    page,
  }) => {
    const user = await createUser({ tag: 'pl-routes-qr', language: 'EN', kycLevel: 30, completePersonalData: true });
    // an external ID with several spaces and capitals; the suffix keeps it apart from earlier runs
    const suffix = Date.now().toString(36);
    const pl = await createPaymentLink(user.jwt, {
      tag: 'pl-routes-qr',
      label: 'e2e-routes-qr-label',
      externalId: `E2E Shop Till ${suffix}`,
    });
    await waitForRow(`SELECT id FROM payment_link WHERE id = $1`, [pl.paymentLinkId]);
    const { accountId } = await apiGet<{ accountId: number }>('user', { jwt: user.jwt, version: 'v2' });

    await openScreen(page, '/routes', user.jwt);
    await page.getByText('e2e-routes-qr-label', { exact: true }).click();

    const download = page.waitForEvent('download');
    await page.getByText('Download QR code', { exact: true }).click();
    const filename = (await download).suggestedFilename();

    // `<account>_<external ID>` in lower case with every space replaced; the browser may add the extension
    expect(filename.replace(/\.png$/, '')).toBe(`${accountId}_e2e_shop_till_${suffix}`);
  });

  // The API keeps what the merchant enters for a link in payment_link.config as JSON, the recipient's country as its
  // symbol under recipient.address.country (backend payment-link.service.ts update -> updatePaymentLinkInternal ->
  // getMergedConfig / configToString: `JSON.stringify(config)`).
  test('/routes: Edit recipient shows the hint for an unknown country and stores one autofilled in French', async ({
    page,
  }) => {
    const user = await createUser({
      tag: 'pl-routes-recipient',
      language: 'EN',
      kycLevel: 30,
      completePersonalData: true,
    });
    const pl = await createPaymentLink(user.jwt, { tag: 'pl-routes-recipient', label: 'e2e-routes-recipient-label' });
    await waitForRow(`SELECT id FROM payment_link WHERE id = $1`, [pl.paymentLinkId]);

    await openScreen(page, '/routes', user.jwt);
    await page.getByText('e2e-routes-recipient-label', { exact: true }).click();
    // the owner's view shows the account's own data as the recipient; the row opens with its chevron
    await page.getByText('Recipient', { exact: true }).first().locator('xpath=..').getByRole('img').click();
    await page.getByRole('button', { name: 'Edit recipient', exact: true }).click();

    const country = page.locator('input[name="country"]');
    await expect(country).toBeVisible({ timeout: 15000 });
    await autofill(country, 'Allemagn');
    await expect(page.getByText('Please select a country from the list', { exact: true })).toBeVisible();

    await autofill(country, 'Allemagne');
    await expect(page.getByText('Please select a country from the list', { exact: true })).toHaveCount(0);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeEnabled({ timeout: 15000 });
    const stored = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname.startsWith('/v1/paymentLink'),
    );
    await save.click();
    expect((await stored).ok()).toBe(true);
    await expect(country).toBeHidden({ timeout: 15000 });

    await expect
      .poll(
        async () => {
          const row = await queryOne<{ config: string | null }>(`SELECT config FROM payment_link WHERE id = $1`, [
            pl.paymentLinkId,
          ]);
          return row?.config
            ? (JSON.parse(row.config) as { recipient?: { address?: { country?: string } } }).recipient?.address?.country
            : null;
        },
        { timeout: 15000, message: 'payment_link.config must carry the recipient country after Save' },
      )
      .toBe('DE');
  });

  test('/routes: a refused default configuration save stays in its form with the error, the next save is stored', async ({
    page,
  }) => {
    const user = await createUser({
      tag: 'pl-routes-config',
      language: 'EN',
      kycLevel: 30,
      completePersonalData: true,
    });
    await createPaymentLink(user.jwt, { tag: 'pl-routes-config', label: 'e2e-routes-config-label' });
    const storedConfig = async () =>
      (
        await queryOne<{ paymentLinksConfig: string | null }>(
          `SELECT "paymentLinksConfig" FROM user_data WHERE id = $1`,
          [user.userDataId],
        )
      )?.paymentLinksConfig ?? null;
    const before = await storedConfig();

    await openScreen(page, '/routes', user.jwt);
    // the row opens with its chevron, not with its text
    await page.getByText('Default configuration', { exact: true }).locator('xpath=..').getByRole('img').click();
    // with the switch on, "No" leaves the QR code of the payment page to the payer's device, and the setting says so
    const [shown, absent] = followSwitch('paymentPageQrByDevice')
      ? ['Always show QR code', 'Display QR code']
      : ['Display QR code', 'Always show QR code'];
    await expect(page.getByText(shown, { exact: true })).toBeVisible();
    await expect(page.getByText(absent, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit configuration', exact: true }).click();
    await expect(page.getByText(shown, { exact: true })).toBeVisible();
    // the payment timeout is the only number field of the form, which replaces the list while it is open
    const timeout = page.getByRole('spinbutton');
    await expect(timeout).toBeVisible();

    // The API refuses the first save. No request the API itself refuses for a valid form is known to this test, so the
    // answer is injected for this one request only; every other request reaches the real API
    // (docs/test-architecture.md, reality declaration).
    const message = 'E2E refused configuration';
    let refused = 0;
    await page.route('**/v1/paymentLink/config', async (route) => {
      if (route.request().method() !== 'PUT' || refused > 0) return route.fallback();
      refused++;
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 400, message, error: 'Bad Request' }),
      });
    });

    // not the default of the API (120 seconds), which the API does not store
    await timeout.fill('240');
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeEnabled({ timeout: 15000 });
    await save.click();

    // the form stays open with the typed value and the error, and nothing was stored
    await expect(page.getByText(message, { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(timeout).toHaveValue('240');
    expect(refused).toBe(1);
    expect(await storedConfig()).toBe(before);

    // the next save reaches the real API, closes the form and is stored
    const stored = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/v1/paymentLink/config',
    );
    await save.click();
    expect((await stored).ok()).toBe(true);
    await expect(timeout).toBeHidden({ timeout: 15000 });
    await expect(page.getByText(message, { exact: true })).toHaveCount(0);
    await expect(page.getByText('Default configuration', { exact: true })).toBeVisible();
    await expect
      .poll(async () => JSON.parse((await storedConfig()) ?? '{}').paymentTimeout, { timeout: 15000 })
      .toBe(240);
  });

  // =========================================================================
  // /pl
  // =========================================================================

  // /pl without a link and without a session: shared/payment-link-pages.spec.ts.

  test('/pl: valid lightning param renders merchant display from a real payment link', async ({ page }) => {
    const user = await createUser({ tag: 'pl-pay-view', language: 'EN', kycLevel: 30, completePersonalData: true });
    const externalId = 'e2e-pl-view-x';
    const pl = await createPaymentLink(user.jwt, {
      tag: 'pl-pay-view',
      amount: 22,
      label: 'e2e-pl-view',
      externalId,
    });

    // API contract check: GET /paymentLink must expose a real bech32 lnurl for the link (this is
    // what the "Payment Links" list on /routes turns into the `?lightning=` param). Navigating the
    // browser to that lnurl is exercised separately below (see the test "/pl: the real lightning=
    // URL from GET /paymentLink now resolves through the tests-container forwarder"): the API bakes
    // the lnurl from Config.url(), which under ENVIRONMENT=loc resolves to `http://localhost:<port>`
    // (see api/src/config/config.ts `url()`) -- the tests image runs a socat forwarder on
    // 127.0.0.1:3000 to the real api service, so the browser process, which runs inside that same
    // container, resolves `localhost:3000` correctly too. Not a harness limitation anymore.
    const dto = await fetchPaymentLinkDto(user.jwt, pl.uniqueId, pl.paymentLinkId);
    expect(dto.lnurl, 'API must return a bech32 lnurl for the link').toBeTruthy();

    const dbLink = await waitForRow<{ id: number; status: string; uniqueId: string }>(
      `SELECT id, status, "uniqueId" AS "uniqueId" FROM payment_link WHERE id = $1`,
      [pl.paymentLinkId],
    );
    expect(dbLink.status).toBe('Active');

    // Render /pl through the ad-hoc invoice params instead (same PaymentLinkProvider /
    // fetchPayRequest code path, reachable via Api.url which IS correctly wired to
    // http://api:3000 in this harness). Matching externalId + amount + currency makes
    // PaymentLinkService.createInvoice return this exact existing link instead of creating a
    // new one (see payment-link.service.ts createInvoice `matchingLink` branch). The browser has no
    // session, so the API serves these params only while the owner is open to anonymous invoices;
    // without that it refuses with 403 before it looks at the link.
    await openToAnonymousInvoices(user.userDataId);
    const payRequest = page.waitForResponse(
      (response) => response.url().includes('/paymentLink/payment') && response.request().method() === 'GET',
    );
    await page.goto(`/pl?routeId=${pl.routeId}&externalId=${encodeURIComponent(externalId)}&amount=22&currency=CHF`);
    await waitForPublicPath(page, '/pl');

    // The answer this case is about, not any refusal: PaymentLinkService.createPayRequest finds the
    // link and its pending payment and builds a quote with a method the API can settle and the BTC
    // amount it requires (the processes BuyFiatOutput and Lightning are on in compose.yml).
    const payResponse = await payRequest;
    expect(payResponse.status(), 'GET /paymentLink/payment must answer with a quote').toBe(200);
    await expectPayRequestWithQuote(payResponse, 22);

    // The pending payment with its quote shows the payment details, not the "no payment" tile.
    await expect(page.getByText('Payment details', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('NO PAYMENT ACTIVE', { exact: true })).toHaveCount(0);

    // The DB row stays the pending payment the quote was built for.
    if (pl.paymentId) {
      const pay = await queryOne<{ amount: number; status: string }>(
        `SELECT amount, status FROM payment_link_payment WHERE id = $1`,
        [pl.paymentId],
      );
      expect(Number(pay?.amount)).toBe(22);
      expect(pay?.status).toBe('Pending');
    }
  });

  test('/pl: the real lightning= URL from GET /paymentLink now resolves through the tests-container forwarder', async ({
    page,
  }) => {
    // Previously fixme'd: LightningHelper.createLnurlp/createEncodedLnurlp build the lnurl from
    // Config.url(), which under ENVIRONMENT=loc is hardcoded to `http://localhost:<port>`
    // (api/src/config/config.ts `url()`) -- correct for a single-machine local dev setup, and
    // unreachable from a browser in a separate container. The tests image now runs a socat
    // forwarder on 127.0.0.1:3000 -> the real api service (commit "Forward localhost:3000 to the
    // api service in the tests container"), so the browser process -- which runs inside that same
    // container -- resolves `localhost:3000` correctly too. This is the actual, unmodified value
    // GET /paymentLink hands out, exercised exactly as a real partner integration would use it
    // (Lnurl.prependLnurl(link.lnurl) on /routes), not a self-built substitute.
    const user = await createUser({ tag: 'pl-real-lnurl', language: 'EN', kycLevel: 30, completePersonalData: true });
    const pl = await createPaymentLink(user.jwt, { tag: 'pl-real-lnurl', amount: 19, label: 'e2e-real-lnurl' });
    const dto = await fetchPaymentLinkDto(user.jwt, pl.uniqueId, pl.paymentLinkId);
    expect(dto.lnurl, 'API must return a bech32 lnurl for the link').toBeTruthy();

    const payRequest = page.waitForResponse(
      (response) => response.url().includes('/lnurlp/') && response.request().method() === 'GET',
    );
    await page.goto(`/pl?lightning=${encodeURIComponent(dto.lnurl)}`);
    await waitForPublicPath(page, '/pl');

    // GET /lnurlp/:id of a payment link answers with the quote of its pending payment.
    const payResponse = await payRequest;
    expect(payResponse.status(), 'GET /lnurlp/:id must answer with a quote').toBe(200);
    await expectPayRequestWithQuote(payResponse, 19);

    // No "Failed to fetch" anymore -- the real lnurl resolves, and the page shows the same pending
    // payment as the invoice-param test above, not a network error.
    await expect(page.getByText('Failed to fetch', { exact: false })).toHaveCount(0);
    await expect(page.getByText('Payment details', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('NO PAYMENT ACTIVE', { exact: true })).toHaveCount(0);

    if (pl.paymentId) {
      const pay = await queryOne<{ amount: number; status: string }>(
        `SELECT amount, status FROM payment_link_payment WHERE id = $1`,
        [pl.paymentId],
      );
      expect(Number(pay?.amount)).toBe(19);
      expect(pay?.status).toBe('Pending');
    }
  });

  // The switch paymentPageQrByDevice: on, the device decides where the QR code of a payment is, and `displayQr` of the
  // link makes it large on every device; off, `displayQr` alone decides and the page always asks to scan.
  test.describe('/pl: the QR code of a payment', () => {
    const SCAN = 'Scan the QR-Code with a compatible app to complete the payment.';
    const CHOOSE_WALLET = 'Choose your wallet to open the payment.';
    // the QR code is the only framed drawing of the page
    const qrCode = (page: Page) => page.locator('div.rounded-md > svg.rounded-sm');
    const qrRow = (page: Page) => page.getByText('QR Code', { exact: true });

    async function openPayment(page: Page, tag: string, displayQr?: boolean): Promise<void> {
      await waitForPayWallet();
      const link = await payableLink(tag);
      if (displayQr !== undefined) {
        await queryRows(`UPDATE payment_link SET config = $1 WHERE id = $2`, [
          JSON.stringify({ displayQr }),
          link.paymentLinkId,
        ]);
      }
      const answer = page.waitForResponse(
        (response) => response.url().includes(`/lnurlp/${link.uniqueId}`) && response.request().method() === 'GET',
      );
      await page.goto(`/pl?lightning=${encodeURIComponent(link.lightning)}`);
      const payResponse = await answer;
      expect(payResponse.status()).toBe(200);
      await expectPayRequestWithQuote(payResponse, 10);
      expect(((await payResponse.json()) as { displayQr?: boolean }).displayQr ?? false).toBe(displayQr ?? false);
      await waitForPublicPath(page, '/pl');
      await expect(page.getByText(payWallet, { exact: true })).toBeVisible({ timeout: 20_000 });
    }

    // the rows of the payment details exist only while they are open
    async function openDetails(page: Page): Promise<void> {
      await page.getByText('Payment details', { exact: true }).click();
      await expect(page.getByText('Payment Methods', { exact: true })).toBeVisible();
    }

    /** No large QR code: it is in its row of the payment details. */
    async function expectQrOnlyInDetails(page: Page): Promise<void> {
      await expect(qrCode(page)).toHaveCount(0);
      await openDetails(page);
      await qrRow(page).locator('xpath=..').getByRole('img').click();
      await expect(qrCode(page)).toBeVisible();
    }

    /** The large QR code, and no second one in the payment details. */
    async function expectLargeQr(page: Page): Promise<void> {
      await expect(qrCode(page)).toBeVisible();
      await openDetails(page);
      await expect(qrRow(page)).toHaveCount(0);
    }

    test('a desktop shows it large, without a setting of the merchant', async ({ page }) => {
      test.setTimeout(420_000);
      const byDevice = followSwitch('paymentPageQrByDevice');
      await openPayment(page, 'pl-qr-desktop');

      await expect(page.getByText(SCAN, { exact: true })).toBeVisible();
      await expect(page.getByText(CHOOSE_WALLET, { exact: true })).toHaveCount(0);
      if (byDevice) await expectLargeQr(page);
      else await expectQrOnlyInDetails(page);
    });

    test('at the counter without a payment the sentence names no QR code', async ({ page }) => {
      const byDevice = followSwitch('paymentPageQrByDevice');
      const link = await payableLink('pl-qr-counter');
      await apiDelete(`paymentLink/payment?linkId=${link.paymentLinkId}`, { jwt: link.ownerJwt });

      await page.goto(`/pl?lightning=${encodeURIComponent(link.lightning)}`);

      const counter = byDevice
        ? 'Tell the cashier that you want to pay with crypto to start the payment.'
        : 'Tell the cashier that you want to pay with crypto and then scan the QR-Code with a compatible app to complete the payment.';
      await expect(page.getByText(counter, { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(/scan the QR-Code/i)).toHaveCount(byDevice ? 0 : 1);
      await expect(qrCode(page)).toHaveCount(0);
    });

    test.describe('on a phone', () => {
      test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

      test('the page leads to the wallet choice, and the payment details keep the QR code', async ({ page }) => {
        test.setTimeout(420_000);
        const byDevice = followSwitch('paymentPageQrByDevice');
        await openPayment(page, 'pl-qr-phone');

        await expect(page.getByText(byDevice ? CHOOSE_WALLET : SCAN, { exact: true })).toBeVisible();
        await expect(page.getByText(byDevice ? SCAN : CHOOSE_WALLET, { exact: true })).toHaveCount(0);
        await expectQrOnlyInDetails(page);
      });

      test('it is large when the merchant always shows it', async ({ page }) => {
        test.setTimeout(420_000);
        followSwitch('paymentPageQrByDevice'); // both positions show the same
        await openPayment(page, 'pl-qr-always', true);

        await expect(page.getByText(SCAN, { exact: true })).toBeVisible();
        await expect(page.getByText(CHOOSE_WALLET, { exact: true })).toHaveCount(0);
        await expectLargeQr(page);
      });
    });
  });

  // SEC-080: whoever sends a ?lightning= link chooses the address it decodes to. The page loads a
  // pay request only from the origin of the API it is built against, never from another one.
  // Ci only: the page shows "Invalid payment link" with ErrorHint, which reports every error it shows to the API
  // (POST /v1/log/clientError), a write.
  test('/pl: a lightning= link to a foreign host is refused without a request to that host', async ({ page }) => {
    const foreignRequests = await recordForeignRequests(page);

    await page.goto(`/pl?lightning=${encodeURIComponent(lnurlEncode(`${FOREIGN_ORIGIN}/pay`))}`);
    await waitForPublicPath(page, '/pl');

    await expect(page.getByText('Invalid payment link', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Example Merchant AG', { exact: false })).toHaveCount(0);
    expect(foreignRequests).toEqual([]);
    expect(await page.evaluate(() => window.sessionStorage.getItem('dfx.paymentLinkApiUrl'))).toBeNull();
  });

  test('/pl: a foreign address restored from the session is refused without a request to that host', async ({
    page,
  }) => {
    const foreignRequests = await recordForeignRequests(page);
    await page.addInitScript(
      (value) => window.sessionStorage.setItem('dfx.paymentLinkApiUrl', value),
      `${FOREIGN_ORIGIN}/pay`,
    );

    await page.goto('/pl');
    await waitForPublicPath(page, '/pl');

    await expect(page.getByText('Invalid payment link', { exact: true })).toBeVisible({ timeout: 20000 });
    expect(foreignRequests).toEqual([]);
    expect(await page.evaluate(() => window.sessionStorage.getItem('dfx.paymentLinkApiUrl'))).toBeNull();
  });

  // The place API is stubbed: a green run does not prove that it returns this shop. The API answers the merchant info
  // for a route the case labels SPAR. The case follows the switch sparPlaceDetails in the switch set of the run,
  // recorded on the case (src/components/payment/spar-place-map.tsx): on, the map asks for shopType=SPAR and shows the
  // address and the description of a shop; off, it asks for shopName=SPAR and shows neither.
  test('/pl: merchant SPAR shows the location list from the place API', async ({ page }) => {
    const details = followSwitch('sparPlaceDetails');
    const placesQuery = details ? '/map/places?shopType=SPAR&country=CH' : '/map/places?shopName=SPAR&country=CH';
    const otherQuery = details ? '/map/places?shopName=SPAR&country=CH' : '/map/places?shopType=SPAR&country=CH';

    // The API answers the merchant info only for an active Lightning route whose owner has publicMerchantInfo, which
    // DFX staff set and no customer endpoint writes. Without that answer the page shows its error, not the locations.
    const user = await createUser({ tag: 'pl-spar', language: 'EN', kycLevel: 30, completePersonalData: true });
    const { routeId } = await createPaymentLink(user.jwt, { tag: 'pl-spar', label: 'e2e-pl-spar' });
    await queryRows(`UPDATE route SET label = 'SPAR' WHERE id = (SELECT "routeId" FROM deposit_route WHERE id = $1)`, [
      routeId,
    ]);
    await queryRows(`UPDATE user_data SET "paymentLinksConfig" = $1 WHERE id = $2`, [
      JSON.stringify({ publicMerchantInfo: true }),
      user.userDataId,
    ]);
    const merchantInfo = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname.endsWith('/v1/paymentLink/merchant') &&
        url.searchParams.get('route') === 'SPAR' &&
        response.request().method() === 'GET'
      );
    });

    const seen: string[] = [];
    await page.route('https://api.opencryptopay.io/map/**', (route) => {
      const url = route.request().url();
      seen.push(url);
      const swissSpar = url.includes(placesQuery);
      const body = swissSpar
        ? {
            places: [
              {
                name: 'SPAR Zürich',
                description: 'Pay with Bitcoin at the checkout.',
                shopType: 'SPAR',
                shopName: 'SPAR',
                street: 'Bahnhofstrasse',
                houseNumber: '1',
                postalCode: '8001',
                city: 'Zürich',
                country: 'CH',
                category: 'grocery',
                lat: 47.37,
                lon: 8.54,
              },
            ],
          }
        : {};
      return route.fulfill({
        status: swissSpar ? 200 : 500,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });
    });

    // Outbound HTTP in this harness never reaches the map style host, so that
    // request stays open and networkidle waits out the test timeout. The
    // location list does not depend on tiles.
    await page.route('https://tiles.openfreemap.org/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: 8, sources: {}, layers: [] }),
      }),
    );

    const places = page.waitForResponse((response) => response.url().includes(placesQuery) && response.ok());
    await page.goto('/pl?merchant=SPAR&lang=en');
    await expect
      .poll(() => normPath(new URL(page.url()).pathname), {
        message: 'expected pathname /pl',
        timeout: 20000,
      })
      .toBe('/pl');
    expect((await merchantInfo).status()).toBe(200);
    await places;

    await expect(page.getByText('LOCATIONS', { exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Country' })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Shop' })).toHaveCount(0);
    await expect(page.getByText('The location list could not be loaded.', { exact: true })).toHaveCount(0);
    await expect(page.getByText('No locations published yet.', { exact: true })).toHaveCount(0);
    expect(seen.some((url) => url.includes('/map/filters'))).toBe(false);
    expect(seen.some((url) => url.includes(placesQuery))).toBe(true);
    expect(seen.some((url) => url.includes(otherQuery))).toBe(false);

    if (!details) {
      // Off: the pin and its popup name the shop only, without its address and description.
      await page.getByRole('button', { name: 'SPAR Zürich', exact: true }).click();
      const popup = page.locator('.maplibregl-popup');
      await expect(popup.getByText('SPAR Zürich', { exact: true })).toBeVisible();
      await expect(popup.getByText('Bahnhofstrasse 1, 8001 Zürich', { exact: true })).toHaveCount(0);
      await expect(popup.getByText('Pay with Bitcoin at the checkout.', { exact: true })).toHaveCount(0);
      return;
    }
    await page.getByRole('button', { name: 'SPAR Zürich, Bahnhofstrasse 1, 8001 Zürich', exact: true }).click();
    const popup = page.locator('.maplibregl-popup');
    await expect(popup.getByText('SPAR Zürich', { exact: true })).toBeVisible();
    await expect(popup.getByText('Bahnhofstrasse 1, 8001 Zürich', { exact: true })).toBeVisible();
    await expect(popup.getByText('Pay with Bitcoin at the checkout.', { exact: true })).toBeVisible();
  });

  // =========================================================================
  // /pl/assign
  // =========================================================================

  // /pl/assign without a pending pay request: shared/payment-link-pages.spec.ts.

  // SEC-068 (DFXswiss/backend#6701): the anonymous PUT /v1/paymentLink/assign identifies the blank by the
  // random uniqueId of its QR code in the body ({ uniqueId, publicName }); the query's externalLinkId only
  // narrows the lookup. A blank printed without an externalId (NULL) is therefore assignable too: its
  // "not assigned" answer carries `"externalId": null`, and the app must then send no externalLinkId at
  // all (a literal `externalLinkId=null` would narrow to no link and answer 404).
  for (const withExternalId of [true, false]) {
    test(
      withExternalId
        ? '/pl/assign: blank Lightning link with externalId is assigned by its uniqueId, narrowed by externalId'
        : '/pl/assign: blank Lightning link without externalId (NULL) is assigned by its uniqueId alone',
      async ({ page }) => {
        // The "not assigned" -> /pl/assign redirect requires a payment_link whose status is
        // PaymentLinkStatus.UNASSIGNED (api/src/subdomains/core/payment-link/services/
        // payment-link.service.ts handleNoPendingPayment) with no pending payment. No application
        // API ever creates a link in that status (grepped the whole payment-link service: UNASSIGNED
        // is only ever read/checked, never written) -- these are pre-provisioned out-of-band (e.g.
        // printed terminal QR codes), so the row is built directly with raw SQL here, mirroring the
        // shape createPaymentLink's factory already uses for its synthetic Lightning deposit.
        //
        // Two more real preconditions were found empirically (both reproduced directly against the
        // API with curl, independent of Playwright):
        // - The Sell route's optional `Route.label` relation (Sell.route, nullable: true in
        //   sell.entity.ts) must be a real row: PaymentLinkService.createDefaultErrorResponse reads
        //   `paymentLink.route.route.label` with no null guard, so any Sell route without one --
        //   which is only a route built by hand with SQL like this one (the API's createSell and
        //   the createPaymentLink factory write it) -- crashes any payment-link error response (not assigned / payment
        //   complete / no pending payment) with `500 Cannot read properties of null (reading
        //   'label')` instead of the intended 4xx. That looks like a genuine null-safety gap in the
        //   application, not a harness limitation; a base `route` row is inserted here purely to
        //   route around it and reach the intended 400.
        // - assignPaymentLink does not reuse the link's current route: it looks up
        //   `getPaymentRoutesForPublicName(dto.publicName)` (deposit-route.service.ts), which matches
        //   `user.userData.paymentLinksName === publicName` -- an account-level "public name"
        //   configured separately from anything the assign form itself submits. The test user's
        //   `paymentLinksName` is set to the same value the form will submit so the lookup finds
        //   this test's own route.
        //
        // Reaching the screen needs a `lightning=` URL on the API origin the bundle is built against.
        // Since this row is inserted directly, its uniqueId is fully controlled, so it is given the
        // `pl_` prefix the GET /v1/lnurlp/:id forwarder requires (LnUrlForwardService.PAYMENT_LINK_PREFIX)
        // and bech32-encoded against http://localhost:3000 (see below).
        const user = await createUser({ tag: 'pl-assign', language: 'EN', kycLevel: 30, completePersonalData: true });

        const tag = `pl-assign-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
        const fiat = await queryOne<{ id: number }>(`SELECT id FROM fiat WHERE name = 'CHF' LIMIT 1`);
        if (!fiat) throw new Error('CHF fiat not seeded');

        const baseRoute = await queryOne<{ id: number }>(`INSERT INTO route (label) VALUES ($1) RETURNING id`, [
          `e2e-pl-assign-route-${tag}`,
        ]);
        if (!baseRoute) throw new Error('failed to insert base route (label)');

        const deposit = await queryOne<{ id: number }>(
          `INSERT INTO deposit (address, blockchains, "accountIndex") VALUES ($1, 'Lightning', $2) RETURNING id`,
          [`e2e-ln-${tag}`, 900000 + Math.floor(Math.random() * 90000)],
        );
        if (!deposit) throw new Error('failed to insert synthetic Lightning deposit');

        const bankData = await queryOne<{ id: number }>(
          `INSERT INTO bank_data (iban, type, active, "default", "userDataId", label)
       VALUES ($1, 'User', true, false, $2, $3) RETURNING id`,
          [`${TEST_IBAN};${tag}`, user.userDataId, `e2e-pl-assign-ba-${tag}`],
        );
        if (!bankData) throw new Error('failed to insert bank_data');

        const route = await queryOne<{ id: number }>(
          `INSERT INTO deposit_route
         (type, active, volume, "depositId", "userId", iban, "fiatId", "bankDataId", "annualVolume", "monthlyVolume", "routeId")
       VALUES ('Sell', true, 0, $1, $2, $3, $4, $5, 0, 0, $6) RETURNING id`,
          [deposit.id, user.userId, TEST_IBAN, fiat.id, bankData.id, baseRoute.id],
        );
        if (!route) throw new Error('failed to insert Lightning deposit_route for the unassigned link');

        const externalId = withExternalId ? `e2e-assign-${tag}` : null;
        const publicName = `E2EAssignOrg${tag}`.replace(/[^a-zA-Z0-9]/g, '');
        const uniqueId = `pl_${tag}`.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32);

        await queryRows(`UPDATE user_data SET "paymentLinksName" = $1 WHERE id = $2`, [publicName, user.userDataId]);

        const link = await queryOne<{ id: number }>(
          `INSERT INTO payment_link ("routeId", "uniqueId", status, mode, "webhookFailCount", label, "externalId")
       VALUES ($1, $2, 'Unassigned', 'Multiple', 0, $3, $4) RETURNING id`,
          [route.id, uniqueId, `e2e-pl-assign-${tag}`, externalId],
        );
        if (!link) throw new Error('failed to insert Unassigned payment_link');

        // The page loads a pay request only from the API it is built against (SEC-080), here
        // http://localhost:3000, which the tests-container forwarder relays to the api service.
        const lightningParam = lnurlEncode(`http://localhost:3000/v1/lnurlp/${uniqueId}`);

        try {
          // Real "not assigned" path: GET /v1/lnurlp/:id -> createPayRequest -> no pending payment
          // -> handleNoPendingPayment -> status Unassigned -> 400 "Payment link not assigned" ->
          // PaymentLinkProvider navigates to /pl/assign.
          await page.goto(`/pl?lightning=${encodeURIComponent(lightningParam)}`);
          await page.waitForLoadState('networkidle');
          await expect
            .poll(() => normPath(new URL(page.url()).pathname), {
              message: 'an Unassigned link with no pending payment should land on /pl/assign',
              timeout: 20000,
            })
            .toBe('/pl/assign');

          // Screen-specific content: the heading names the externalId, or no id at all for a NULL one.
          await expect(
            page.getByRole('heading', {
              name: externalId ? `Assign payment link '${externalId}'` : 'Assign payment link',
              exact: true,
            }),
          ).toBeVisible();
          await expect(page.getByRole('button', { name: 'Assign', exact: true })).toBeVisible();

          const publicNameInput = page.getByRole('textbox', { name: 'My organization' });
          await publicNameInput.fill(publicName);
          await publicNameInput.blur();
          await expect(page.getByRole('button', { name: 'Assign', exact: true })).toBeEnabled({ timeout: 5000 });
          const assignRequest = page.waitForRequest(
            (request) => request.method() === 'PUT' && new URL(request.url()).pathname.endsWith('/paymentLink/assign'),
          );
          await page.getByRole('button', { name: 'Assign', exact: true }).click();

          // The request the backend authenticates: the blank's uniqueId in the body, the externalId only
          // as narrowing in the query -- absent (not "null") for a blank without one.
          const request = await assignRequest;
          expect(request.postDataJSON()).toEqual({ uniqueId, publicName });
          expect(new URL(request.url()).searchParams.get('externalLinkId')).toBe(externalId);
          const response = await request.response();
          expect(response?.status()).toBe(200);

          const updated = await waitForRow<{ id: number; externalId: string | null; routeId: number; status: string }>(
            `SELECT id, "externalId" AS "externalId", "routeId" AS "routeId", status
         FROM payment_link
         WHERE id = $1 AND status = 'Active'`,
            [link.id],
            20000,
          );
          expect(updated.id).toBe(link.id);
          expect(Number(updated.routeId)).toBe(route.id);
          expect(updated.externalId).toBe(externalId);
          expect(updated.status).toBe('Active');
        } finally {
          // Manual cleanup: these rows were inserted with raw SQL or transitioned by the real assign
          // action, not through a tracked factory. Clear payment_link_payment child tables first
          // (quote / activation / crypto_input all FK to payment_link_payment.id), matching whatever
          // the real navigation and assign flow may have created against this link/route.
          const paymentIds = await queryRows<{ id: number }>(
            `SELECT plp.id FROM payment_link_payment plp
         JOIN payment_link pl ON pl.id = plp."linkId"
         WHERE pl."routeId" = $1`,
            [route.id],
          );
          const ids = paymentIds.map((p) => p.id);
          if (ids.length) {
            await queryRows(`DELETE FROM payment_quote WHERE "paymentId" = ANY($1)`, [ids]);
            await queryRows(`DELETE FROM payment_activation WHERE "paymentId" = ANY($1)`, [ids]);
            await queryRows(`DELETE FROM crypto_input WHERE "paymentLinkPaymentId" = ANY($1)`, [ids]);
          }
          await queryRows(
            `DELETE FROM payment_link_payment WHERE "linkId" IN (SELECT id FROM payment_link WHERE "routeId" = $1)`,
            [route.id],
          );
          await queryRows(`DELETE FROM payment_link WHERE "routeId" = $1`, [route.id]);
          await queryRows(`DELETE FROM deposit_route WHERE id = $1`, [route.id]);
          await queryRows(`DELETE FROM bank_data WHERE id = $1`, [bankData.id]);
          await queryRows(`DELETE FROM deposit WHERE id = $1`, [deposit.id]);
          await queryRows(`DELETE FROM route WHERE id = $1`, [baseRoute.id]);
        }
      },
    );
  }

  // =========================================================================
  // /pl/pos
  // =========================================================================

  // /pl/pos without a link: shared/point-of-sale.spec.ts.

  test('/pl/pos: unauthenticated (lightning only) shows Authenticate', async ({ page }) => {
    // Reachable now via the tests-container forwarder (commit "Forward localhost:3000 to the
    // api service in the tests container") -- uses the real, unmodified lnurl GET /paymentLink
    // hands out for a factory-created Lightning link, same as the /pl real-lnurl test above, no
    // self-built substitute or raw-SQL route setup needed anymore.
    const user = await createUser({ tag: 'pl-pos', language: 'EN', kycLevel: 30, completePersonalData: true });
    const pl = await createPaymentLink(user.jwt, { tag: 'pl-pos', amount: 15, label: 'e2e-pos' });
    const dto = await fetchPaymentLinkDto(user.jwt, pl.uniqueId, pl.paymentLinkId);
    expect(dto.lnurl, 'API must return a bech32 lnurl for the link').toBeTruthy();

    await page.goto(`/pl/pos?lightning=${encodeURIComponent(dto.lnurl)}`);
    await waitForPublicPath(page, '/pl/pos');
    await expect(page.getByText('Failed to fetch', { exact: false })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Authenticate', exact: true })).toBeVisible({ timeout: 20000 });
  });

  // Ci only: the page shows "Invalid payment link" with ErrorHint, which reports every error it shows to the API
  // (POST /v1/log/clientError), a write.
  test('/pl/pos: a lightning= link to a foreign host is refused without a request to that host', async ({ page }) => {
    const foreignRequests = await recordForeignRequests(page);

    await page.goto(`/pl/pos?lightning=${encodeURIComponent(lnurlEncode(`${FOREIGN_ORIGIN}/pay`))}&key=any`);
    await waitForPublicPath(page, '/pl/pos');

    await expect(page.getByText('Invalid payment link', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Authenticate', exact: true })).toHaveCount(0);
    expect(foreignRequests).toEqual([]);
  });

  // The terminal asks for a pending payment when it opens. The API's answer to that first question ("none") is held back
  // until the cashier has created a payment, so it arrives after the wait for the new payment has begun.
  test('/pl/pos: with an access key creates a payment and cancels it, and a late answer of the check before it ends nothing', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const link = await payableLink('pl-pos-key');
    const key = `e2e-key-${link.uniqueId}`;
    await queryRows(`UPDATE payment_link SET config = $1 WHERE id = $2`, [
      JSON.stringify({ accessKeys: [key] }),
      link.paymentLinkId,
    ]);
    await apiDelete(`paymentLink/payment?linkId=${link.paymentLinkId}`, { jwt: link.ownerJwt });

    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    let firstCheck: Request | undefined;
    let firstAnswer: { payments: unknown[] }[] | undefined;
    await page.route(
      (url) => url.pathname === '/v1/paymentLink/history' && url.searchParams.get('status') === 'Pending',
      async (route) => {
        if (route.request().method() !== 'GET' || firstCheck) return route.fallback();
        firstCheck = route.request();
        const response = await route.fetch();
        firstAnswer = await response.json();
        await released;
        await route.fulfill({ response });
      },
    );
    let waits = 0;
    page.on('request', (request) => {
      if (request.method() === 'GET' && request.url().includes('/v1/paymentLink/payment/wait')) waits += 1;
    });

    await page.goto(`/pl/pos?lightning=${encodeURIComponent(link.lightning)}&key=${key}`);
    const create = page.getByRole('button', { name: 'Create Payment', exact: true });
    const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
    await expect(create).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => firstAnswer?.flatMap(({ payments }) => payments), 'the first check').toEqual([]);

    await page.getByPlaceholder('0.00').fill('12');
    await create.click();
    await expect(cancel).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => waits, 'the terminal waits for the new payment').toBeGreaterThan(0);
    const newest = `SELECT id, status, amount FROM payment_link_payment WHERE "linkId" = $1 ORDER BY id DESC LIMIT 1`;
    const payment = await queryOne<{ id: number; status: string; amount: number }>(newest, [link.paymentLinkId]);
    expect(payment).toMatchObject({ status: 'Pending', amount: 12 });

    const lateAnswer = page.waitForEvent('requestfinished', (request) => request === firstCheck);
    release();
    await lateAnswer;
    await page.waitForTimeout(3000);
    await expect(cancel).toBeVisible();
    await expect(create).toHaveCount(0);

    await cancel.click();
    await expect(create).toBeVisible({ timeout: 30_000 });
    expect(await queryOne(newest, [link.paymentLinkId])).toEqual({ ...payment, status: 'Cancelled' });
  });

  // =========================================================================
  // /pl/result
  // =========================================================================

  // /pl/result with a status, without one and with an unknown one: shared/payment-link-pages.spec.ts.

  test('/pl/result: redirects to the redirect-uri once; opened again without it, it neither announces nor redirects', async ({
    page,
  }) => {
    const hint = page.getByText('You will be redirected to the site shortly', { exact: true });

    // The redirect follows about 2 s after the screen rendered, so nothing but the hint is waited for before it.
    await page.goto(`/pl/result?status=Completed&redirect-uri=${encodeURIComponent(PARTNER_RETURN_URI)}`, {
      waitUntil: 'commit',
    });
    await expect(hint).toBeVisible({ timeout: 15000 });
    await page.waitForURL((url) => url.href === PARTNER_RETURN_URI, { timeout: 15000 });

    // Same tab, same sessionStorage: the close gave up the redirect URI.
    await page.goto('/pl/result');
    await waitForPublicPath(page, '/pl/result');
    await expect(page.getByText(/By using this service, the outstanding claim/i)).toBeVisible();
    await expect(hint).toHaveCount(0);
    expect(await page.evaluate(() => window.sessionStorage.getItem('dfx.srv.redirectUri'))).toBeNull();

    await page.waitForTimeout(3000);
    expect(normPath(new URL(page.url()).pathname)).toBe('/pl/result');
    await expect(hint).toHaveCount(0);
  });

  // =========================================================================
  // /payment-link
  // =========================================================================

  // /payment-link and its loader redirect to /pl: shared/payment-link-pages.spec.ts, which now owns the route
  // (registry/payment-links.ts).

  // =========================================================================
  // /invoice
  // =========================================================================

  test('/invoice: valid recipient is accepted; invalid recipient shows not-recognized message', async ({ page }) => {
    const user = await createUser({ tag: 'pl-invoice', language: 'EN', kycLevel: 30, completePersonalData: true });
    // getPaymentRecipient -> DepositRouteService.getPaymentRoute requires the route's deposit
    // blockchain to be exactly Lightning (same restriction as the ad-hoc invoice endpoint used
    // by /pl/assign above) -- a plain createSell (Ethereum) route 404s here, so use a Lightning
    // route via createPaymentLink instead, same as the other Lightning-only screens in this file.
    const pl = await createPaymentLink(user.jwt, { tag: 'pl-invoice', label: 'e2e-invoice-recipient' });
    // /invoice is anonymous: since DFXswiss/backend#6213 GET /paymentLink/recipient shows a route to an anonymous
    // caller only while its owner is open to anonymous invoices, a setting DFX staff store in the account's
    // paymentLinksConfig (no customer endpoint writes it). Without it the API answers 404 for every route.
    await openToAnonymousInvoices(user.userDataId);
    // A second owner's Lightning route that is not open to anonymous invoices, for step (c).
    const hiddenUser = await createUser({
      tag: 'pl-invoice-hidden',
      language: 'EN',
      kycLevel: 30,
      completePersonalData: true,
    });
    const hidden = await createPaymentLink(hiddenUser.jwt, { tag: 'pl-invoice-hidden' });

    await page.goto('/invoice');
    await waitForPublicPath(page, '/invoice');

    // Screen-specific title + form fields.
    await expect(page.getByText('Create Invoice', { exact: true }).first()).toBeVisible();
    // StyledInput renders the HTML `name` attribute from the `autocomplete` prop, not from
    // the react-hook-form `name` prop -- `invoice.screen.tsx` sets `autocomplete="name"` on the
    // recipient field and no `autocomplete` at all on invoiceId/amount, so `input[name=...]`
    // never matches any of these three fields. Use the visible placeholder instead.
    const recipient = page.getByPlaceholder('John Doe');
    await expect(recipient).toBeVisible();
    await expect(page.getByPlaceholder('Invoice ID')).toBeVisible();
    await expect(page.getByPlaceholder('Amount')).toBeVisible();

    // (a) valid recipient — numeric Lightning route id is accepted by getPaymentRecipient.
    await recipient.fill(String(pl.routeId));
    await recipient.blur();
    // On success invoiceId/amount enable and currency prefix appears (debounced 500ms + API).
    await expect(page.getByPlaceholder('Invoice ID')).toBeEnabled({ timeout: 15000 });
    await expect(page.getByPlaceholder('Amount')).toBeEnabled({ timeout: 5000 });
    // No "not recognized" error for a real route.
    await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toHaveCount(0);

    // (b) invalid recipient
    await recipient.fill('not-a-real-recipient-e2e-xyz');
    await recipient.blur();
    await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText('not-a-real-recipient-e2e-xyz', { exact: false })).toBeVisible();
    // Fields re-disabled after failed validation.
    await expect(page.getByPlaceholder('Invoice ID')).toBeDisabled({ timeout: 10000 });

    // (c) a real Lightning route without the opt-in is not recognized either, so the lookup does not
    // reveal which route ids belong to Lightning merchants.
    await recipient.fill(String(hidden.routeId));
    await recipient.blur();
    await expect(page.locator('strong', { hasText: new RegExp(`^${hidden.routeId}$`) })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toBeVisible();
    await expect(page.getByPlaceholder('Invoice ID')).toBeDisabled({ timeout: 10000 });
  });

  // /invoice with an unknown recipient from the link (markup, i18next placeholders) and opened directly with Back:
  // shared/invoices.spec.ts.

  // The QR code a merchant prints on paper invoices (`recipient` and `pay=1`). The cases follow the switch
  // invoicePayerMode in the switch set of the run, recorded on the case: on, the page speaks to the payer; off, `pay` is
  // ignored and the page is the merchant's. Both positions lead to /pl with the checked payment.
  test('/invoice: a printed payer code leads to /pl with the checked payment and no other parameter; paid, it is refused', async ({
    page,
  }) => {
    const isPayer = followSwitch('invoicePayerMode');
    const user = await createUser({ tag: 'pl-payer', language: 'EN', kycLevel: 30, completePersonalData: true });
    const pl = await createPaymentLink(user.jwt, { tag: 'pl-payer', label: 'e2e-invoice-payer' });
    await openToAnonymousInvoices(user.userDataId);

    const invoiceNumber = `RE-${pl.routeId}`;
    const invoiceId = page.getByPlaceholder(isPayer ? 'Invoice number' : 'Invoice ID');
    const amount = page.getByPlaceholder('Amount');
    const toPayment = page.getByRole('button', { name: isPayer ? 'Continue to payment' : 'Open invoice', exact: true });
    const fillInvoice = async (): Promise<void> => {
      await expect(invoiceId).toBeEnabled({ timeout: 15000 });
      await invoiceId.fill(invoiceNumber);
      await amount.fill('22');
      await amount.blur();
    };

    // A foreign `lightning` in the opened link: /pl would resolve it before the invoice.
    const foreignRequests = await recordForeignRequests(page);
    const foreignLink = lnurlEncode(`${FOREIGN_ORIGIN}/v1/lnurlp/pl_foreign`);
    const printedCode = `/invoice?recipient=${pl.routeId}&pay=1`;
    await page.goto(`${printedCode}&lightning=${foreignLink}`);
    await waitForPublicPath(page, '/invoice');

    await expect(page.getByText(isPayer ? 'Pay invoice' : 'Create Invoice', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(isPayer ? 'Create Invoice' : 'Pay invoice', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Copy Link', exact: true })).toHaveCount(isPayer ? 0 : 1);
    await expect(page.getByPlaceholder('John Doe')).toHaveCount(isPayer ? 0 : 1);
    if (isPayer) {
      await expect(page.getByRole('group', { name: 'Merchant' })).toContainText(String(pl.routeId));
      // the page clears the foreign parameter; a reload then opens the same page
      await expect(page).toHaveURL((url) => url.search === `?recipient=${pl.routeId}&pay=1`);
      await page.reload();
      await waitForPublicPath(page, '/invoice');
      await expect(page.getByText('Pay invoice', { exact: true }).first()).toBeVisible();
    }

    await fillInvoice();
    await expect(toPayment).toBeEnabled({ timeout: 15000 });

    // The pay request /pl itself sends: the parameters it was opened with, and its own `timeout`.
    const payRequest = page.waitForResponse(
      (response) => response.url().includes('/paymentLink/payment?') && response.request().method() === 'GET',
    );
    await toPayment.click();
    await waitForPublicPath(page, '/pl');
    const payResponse = await payRequest;
    expect(payResponse.status(), 'GET /paymentLink/payment must answer with a quote').toBe(200);
    await expectPayRequestWithQuote(payResponse, 22);
    const sent = new URL(payResponse.url()).searchParams;
    expect([...sent.keys()].sort()).toEqual(['amount', 'expiryDate', 'message', 'routeId', 'timeout']);
    expect(sent.get('routeId')).toBe(String(pl.routeId));
    expect(sent.get('message')).toBe(invoiceNumber);
    expect(sent.get('amount')).toBe('22');
    await expect(page.getByText('Payment details', { exact: true })).toBeVisible({ timeout: 20000 });
    expect(foreignRequests).toEqual([]);

    // One invoice for both pages, on the route of the merchant.
    const payments = await queryRows<{ id: number; amount: number; status: string }>(
      `SELECT p.id, p.amount, p.status FROM payment_link_payment p JOIN payment_link l ON l.id = p."linkId"
       WHERE l."routeId" = $1 AND l.id <> $2`,
      [pl.routeId, pl.paymentLinkId],
    );
    expect(payments).toHaveLength(1);
    expect(Number(payments[0].amount)).toBe(22);
    expect(payments[0].status).toBe('Pending');

    // The same printed code once the invoice is paid. The harness settles no payment, so SQL writes the state.
    await queryRows(`UPDATE payment_link_payment SET status = 'Completed' WHERE id = $1`, [payments[0].id]);
    await page.goto(printedCode);
    await waitForPublicPath(page, '/invoice');
    const refusal = page.waitForResponse((response) => response.url().includes('/paymentLink/payment?'));
    await fillInvoice();
    expect((await refusal).status()).toBe(409);
    await expect(
      page.getByText(isPayer ? /This invoice is already paid or cannot be paid here/ : 'Payment complete'),
    ).toBeVisible();
    await expect(page.getByText('Payment complete')).toHaveCount(isPayer ? 0 : 1);
    await expect(toPayment).toBeDisabled();
  });

  test('/invoice: a printed payer code of an unknown merchant says so and leaves the invoice fields closed', async ({
    page,
  }) => {
    const isPayer = followSwitch('invoicePayerMode');
    await page.goto('/invoice?recipient=not-a-real-merchant-e2e&pay=1');
    await waitForPublicPath(page, '/invoice');

    await expect(page.getByText(/DFX does not know this merchant/)).toHaveCount(isPayer ? 1 : 0, { timeout: 15000 });
    await expect(page.getByText(/DFX does not recognize a recipient with the name/i)).toHaveCount(isPayer ? 0 : 1, {
      timeout: 15000,
    });
    await expect(page.getByPlaceholder(isPayer ? 'Invoice number' : 'Invoice ID')).toBeDisabled();
  });

  // The answers are those of the real API; only the delivery of the first one waits until the second one is there.
  test('/invoice: Copy Link keeps the invoice shown when an earlier answer arrives last', async ({ page }) => {
    const user = await createUser({ tag: 'pl-invoice-late', language: 'EN', kycLevel: 30, completePersonalData: true });
    const pl = await createPaymentLink(user.jwt, { tag: 'pl-invoice-late', label: 'e2e-invoice-late' });
    await openToAnonymousInvoices(user.userDataId);
    const [earlier, shown] = [`RE-${pl.routeId}-1`, `RE-${pl.routeId}-2`];

    const isCheckOf = (url: string, invoice: string): boolean =>
      url.includes('/paymentLink/payment?') && new URL(url).searchParams.get('message') === invoice;
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => isCheckOf(url.href, earlier),
      (route) => fulfillRealResponseAfterGate(route, released),
    );

    const copied = await recordCopiedTexts(page);
    await page.goto(`/invoice?recipient=${pl.routeId}`);
    await waitForPublicPath(page, '/invoice');
    const invoiceId = page.getByPlaceholder('Invoice ID');
    const copyLink = page.getByRole('button', { name: 'Copy Link', exact: true });
    await expect(invoiceId).toBeEnabled({ timeout: 15000 });

    const earlierCheck = page.waitForRequest((request) => isCheckOf(request.url(), earlier));
    await invoiceId.fill(earlier);
    await page.getByPlaceholder('Amount').fill('21');
    await earlierCheck;
    await expect(copyLink).toBeDisabled();

    await invoiceId.fill(shown);
    await expect(copyLink).toBeEnabled({ timeout: 15000 });

    const earlierAnswer = page.waitForResponse((response) => isCheckOf(response.url(), earlier));
    release();
    const late = await earlierAnswer;
    expect(late.status(), 'the held answer must be a payment the page could show').toBe(200);
    await late.finished();
    // two frames: the page has handled the late answer
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );

    await expect(copyLink).toBeEnabled();
    await copyLink.click();
    await expect.poll(() => copied.length, { timeout: 10000 }).toBe(1);
    const link = new URL(copied[0]);
    expect(link.pathname).toBe('/pl');
    expect(['routeId', 'message', 'amount'].map((key) => link.searchParams.get(key))).toEqual([
      String(pl.routeId),
      shown,
      '21',
    ]);
  });

  // Both checks get the answer of the real API; only its delivery waits.
  test('/invoice: the same entries are checked again after a change of the recipient and back', async ({ page }) => {
    const user = await createUser({
      tag: 'pl-invoice-again',
      language: 'EN',
      kycLevel: 30,
      completePersonalData: true,
    });
    const pl = await createPaymentLink(user.jwt, { tag: 'pl-invoice-again', label: 'e2e-invoice-again' });
    const other = await createPaymentLink(user.jwt, { tag: 'pl-invoice-other', label: 'e2e-invoice-other' });
    expect(other.routeId).not.toBe(pl.routeId);
    await openToAnonymousInvoices(user.userDataId);
    const invoice = `RE-${pl.routeId}-again`;

    const isCheck = (url: string): boolean =>
      url.includes('/paymentLink/payment?') && new URL(url).searchParams.get('message') === invoice;
    const releases: (() => void)[] = [];
    await page.route(
      (url) => isCheck(url.href),
      (route) => fulfillRealResponseAfterGate(route, new Promise<void>((resolve) => releases.push(resolve))),
    );
    const deliver = async (index: number): Promise<void> => {
      const answer = page.waitForResponse((response) => isCheck(response.url()));
      releases[index]();
      const response = await answer;
      expect(response.status(), 'the held answer must be a payment the page could show').toBe(200);
      await response.finished();
      // two frames: the page has handled the answer
      await page.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      );
    };

    const copied = await recordCopiedTexts(page);
    await page.goto(`/invoice?recipient=${pl.routeId}`);
    await waitForPublicPath(page, '/invoice');
    const invoiceId = page.getByPlaceholder('Invoice ID');
    const copyLink = page.getByRole('button', { name: 'Copy Link', exact: true });
    const fillEntries = async (): Promise<void> => {
      await invoiceId.fill(invoice);
      await page.getByPlaceholder('Amount').fill('21');
    };
    const changeRecipient = async ({ routeId }: typeof pl): Promise<void> => {
      const lookup = page.waitForResponse((response) => response.url().includes('/paymentLink/recipient?'));
      await page.getByPlaceholder('John Doe').fill(String(routeId));
      expect((await lookup).status()).toBe(200);
      await expect(invoiceId).toBeEnabled({ timeout: 15000 });
      await expect(invoiceId).toHaveValue('');
    };
    await expect(invoiceId).toBeEnabled({ timeout: 15000 });

    await fillEntries();
    await expect.poll(() => releases.length, { timeout: 15000 }).toBe(1);
    // the API has opened the invoice, so the second check finds it
    await waitForRow(
      `SELECT p.id FROM payment_link_payment p JOIN payment_link l ON l.id = p."linkId"
       WHERE l."routeId" = $1 AND l.id <> $2`,
      [pl.routeId, pl.paymentLinkId],
    );

    await changeRecipient(other);
    await changeRecipient(pl);
    // only a check sent after the entries are typed again counts, for exactly these entries
    const secondCheck = page.waitForRequest((request) => {
      const sent = new URL(request.url()).searchParams;
      const isOfEntries = sent.get('routeId') === String(pl.routeId) && sent.get('amount') === '21';
      return request.method() === 'GET' && isCheck(request.url()) && isOfEntries;
    });
    await fillEntries();
    await secondCheck;
    await expect.poll(() => releases.length, { timeout: 15000 }).toBe(2);

    await deliver(0);
    await expect(copyLink).toBeDisabled();
    await deliver(1);
    await expect(copyLink).toBeEnabled();

    await copyLink.click();
    await expect.poll(() => copied.length, { timeout: 10000 }).toBe(1);
    const link = new URL(copied[0]);
    expect(link.pathname).toBe('/pl');
    expect(['routeId', 'message', 'amount'].map((key) => link.searchParams.get(key))).toEqual([
      String(pl.routeId),
      invoice,
      '21',
    ]);
    expect(releases).toHaveLength(2);
  });

  // Reached from /routes by "Create Invoice", the first Back returns to /routes (with the push it stayed on /invoice).
  test('/invoice: opened from /routes by Create Invoice, the first Back returns to /routes', async ({ page }) => {
    const user = await createUser({ tag: 'pl-invoice-back', language: 'EN', kycLevel: 30, completePersonalData: true });
    await createBuy(user.jwt);

    await openScreen(page, '/routes', user.jwt);
    await page.locator('button', { hasText: 'Create Invoice' }).click();
    await waitForPublicPath(page, '/invoice');

    await page.getByRole('button', { name: 'Back' }).click();
    await waitForPublicPath(page, '/routes');
  });
});
