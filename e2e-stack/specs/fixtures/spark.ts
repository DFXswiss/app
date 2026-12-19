/**
 * Lightning and Spark of the passkey wallet in a run with the local Spark network (compose.spark.yml,
 * spark/README.md): Alice, the counterparty of the cases; the camera that shows a QR code rendered as an image; the
 * steps on the wallet's screens; and the rows wallet-api wrote for an account.
 *
 * Alice is the second Lightning node of the network, with a channel to the node of the Spark service provider (SSP).
 * She pays the wallet's invoices and issues the invoices the wallet pays. The tests container has no Docker, so it
 * reaches her node through her control service (spark/images/alice).
 */

import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { Client } from 'pg';
import QRCode from 'qrcode';
import { isolateFromExternalHosts } from './index';
import {
  expectDesk,
  installPrfAuthenticator,
  openWallet,
  registerWallet,
  type VirtualPasskeyDevice,
} from './passkey-wallet';
import { fakeCameraArgs } from './qr-camera';
import { allowLnurlServers, LNURL_SERVER_RESOLVER_ARGS, type ThirdPartyRequest } from './third-party';
import { walletAccountOfCredential, walletDb } from './wallet-api';

const ALICE_URL = process.env.E2E_SPARK_ALICE_URL ?? 'http://spark-alice:8080';
const OPERATOR_PG_URL =
  process.env.E2E_SPARK_OPERATOR_PG_URL ?? 'postgres://postgres:postgres@spark-postgres:5432/sparkoperator_0';

export const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------------------------------------------------
// Alice
// ---------------------------------------------------------------------------------------------------------------------

async function alice<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${ALICE_URL}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Alice: ${method} ${path}: HTTP ${response.status} ${text}`);
  return JSON.parse(text) as T;
}

/** A BOLT11 invoice of Alice over `sats` (none: the payer chooses), running out after `expirySeconds` (default a day). */
export async function aliceInvoice(sats?: number, description?: string, expirySeconds?: number): Promise<string> {
  return (await alice<{ invoice: string }>('POST', '/invoice', { sats, description, expirySeconds })).invoice;
}

/** Alice pays a BOLT11 invoice; resolves once her node took the payment on. */
export async function alicePay(invoice: string): Promise<void> {
  await alice<unknown>('POST', '/pay', { invoice });
}

type AlicePayment =
  | { found: false }
  | { found: true; direction: 'INBOUND' | 'OUTBOUND'; status: 'PENDING' | 'SUCCEEDED' | 'FAILED'; sats: number | null };

/**
 * The sats Alice received for an invoice of hers: its amount once her node holds the payment as succeeded, 0 before.
 * An invoice is paid at most once, so this is the exact proof of what arrived (her channel balance is not: it also moves
 * with the fee rate of the channel, which she funds).
 */
export async function aliceReceivedSats(invoice: string): Promise<number> {
  const payment = await alice<AlicePayment>('POST', '/payment', { invoice });
  return payment.found && payment.direction === 'INBOUND' && payment.status === 'SUCCEEDED' ? (payment.sats ?? 0) : 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// The camera: a QR code rendered as a PNG image and played as Chromium's fake capture device
// ---------------------------------------------------------------------------------------------------------------------

const WIDTH = 640;
const HEIGHT = 480;
const CAMERA = join(tmpdir(), `spark-camera-${process.pid}.y4m`);

type GrayImage = { width: number; height: number; gray: Uint8Array };

/** The gray values of a PNG (8 bits per channel, gray or RGB(A), not interlaced), as `qrcode` writes it. */
export function decodePng(png: Buffer): GrayImage {
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const data: Buffer[] = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const [depth, colour, interlace] = [body[8], body[9], body[12]];
      if (depth !== 8 || interlace !== 0) throw new Error(`PNG with depth ${depth}, interlace ${interlace}`);
      channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[colour] ?? 0;
      if (!channels) throw new Error(`PNG colour type ${colour}`);
    } else if (type === 'IDAT') {
      data.push(body);
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = new Uint8Array(height * stride);
  for (let row = 0; row < height; row += 1) {
    const filter = raw[row * (stride + 1)];
    const line = raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1));
    for (let i = 0; i < stride; i += 1) {
      const left = i >= channels ? pixels[row * stride + i - channels] : 0;
      const up = row > 0 ? pixels[(row - 1) * stride + i] : 0;
      const upLeft = row > 0 && i >= channels ? pixels[(row - 1) * stride + i - channels] : 0;
      let value = line[i];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += Math.floor((left + up) / 2);
      else if (filter === 4) {
        const p = left + up - upLeft;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - upLeft)];
        value += a <= b && a <= c ? left : b <= c ? up : upLeft;
      }
      pixels[row * stride + i] = value & 0xff;
    }
  }
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const p = i * channels;
    gray[i] = channels >= 3 ? Math.round(0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2]) : pixels[p];
  }
  return { width, height, gray };
}

/** A Y4M video whose every frame shows the image in the middle of a white 640x480 frame (none: a white frame). */
export function imageVideo(image: GrayImage | undefined): Buffer {
  const luma = Buffer.alloc(WIDTH * HEIGHT, 0xff);
  if (image) {
    const scale = Math.min(1, (HEIGHT - 20) / image.height, (WIDTH - 20) / image.width);
    const w = Math.floor(image.width * scale);
    const h = Math.floor(image.height * scale);
    const left = Math.floor((WIDTH - w) / 2);
    const top = Math.floor((HEIGHT - h) / 2);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        luma[(top + y) * WIDTH + left + x] = image.gray[Math.floor(y / scale) * image.width + Math.floor(x / scale)];
      }
    }
  }
  const chroma = Buffer.alloc((WIDTH / 2) * (HEIGHT / 2) * 2, 0x80);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, chroma]);
  const header = Buffer.from(`YUV4MPEG2 W${WIDTH} H${HEIGHT} F10:1 Ip A1:1 C420jpeg\n`);
  return Buffer.concat([header, ...Array.from({ length: 10 }, () => frame)]);
}

/**
 * Renders `text` as a QR code PNG image, as a merchant's screen or sticker shows it, and puts it in front of the camera.
 * Chromium opens the file each time the page starts the camera, so a case shows its image before it opens Send.
 */
export async function showOnCamera(text: string): Promise<void> {
  const png = await QRCode.toBuffer(text, { type: 'png', errorCorrectionLevel: 'M', margin: 4, width: 420 });
  writeFileSync(CAMERA, imageVideo(decodePng(png)));
}

/** A white camera, so a scan page that opens again reads nothing. */
export function clearCamera(): void {
  writeFileSync(CAMERA, imageVideo(undefined));
}

/**
 * The launch arguments of a browser whose camera is the file of this process (white at first) and which maps the names
 * of the local third-party LNURL servers onto tls-edge. A spec passes them with `test.use({ launchOptions })` at the top
 * level of its file.
 */
export function sparkBrowserArgs(): string[] {
  clearCamera();
  return [...fakeCameraArgs(CAMERA), ...LNURL_SERVER_RESOLVER_ARGS];
}

/** LNURL (LUD-01) of a URL: bech32 with the prefix `lnurl`, upper case as the DFX API writes it. */
export function lnurlEncode(url: string): string {
  const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const polymod = (values: number[]): number => {
    const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    let chk = 1;
    for (const v of values) {
      const top = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (let i = 0; i < 5; i += 1) if ((top >> i) & 1) chk ^= GEN[i];
    }
    return chk;
  };
  const hrp = 'lnurl';
  const words: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const byte of Buffer.from(url, 'utf8')) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >> bits) & 31);
    }
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  const expanded = [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
  const mod = polymod([...expanded, ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >> (5 * (5 - i))) & 31);
  return `${hrp}1${[...words, ...checksum].map((w) => CHARSET[w]).join('')}`.toUpperCase();
}

// ---------------------------------------------------------------------------------------------------------------------
// The wallet's screens
// ---------------------------------------------------------------------------------------------------------------------

const digits = (text: string | null): number => Number((text ?? '').replace(/[^0-9]/g, ''));

export type SparkWalletPage = {
  context: BrowserContext;
  page: Page;
  device: VirtualPasskeyDevice;
  /** The account wallet-api keeps for the passkey of this page. */
  accountId: string;
  /** Every answer of the app's API address (front-api, port 3000) this page got. */
  requests: { status: number; method: string; path: string }[];
  /** Every answer of a local third-party LNURL server this page got. */
  thirdParty: ThirdPartyRequest[];
};

/** Records every answer of the app's API address (front-api) on `page`. */
export function recordApiAnswers(page: Page): SparkWalletPage['requests'] {
  const requests: SparkWalletPage['requests'] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.port === '3000') {
      requests.push({ status: response.status(), method: response.request().method(), path: url.pathname });
    }
  });
  return requests;
}

/**
 * A new passkey wallet in a browser context of its own, its Spark session open (the desk shows the Lightning row). Two
 * of them are two devices with two accounts.
 */
export async function newSparkWallet(browser: Browser, name: string): Promise<SparkWalletPage> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await isolateFromExternalHosts(page);
  const thirdParty = await allowLnurlServers(page);
  const requests = recordApiAnswers(page);
  const device = await installPrfAuthenticator(page);
  await openWallet(page);
  await registerWallet(page, name);
  await expect(page.getByTestId('passkey-spark-sats').first()).toBeVisible({ timeout: 120_000 });
  const [passkey] = await device.passkeys();
  const account = await walletAccountOfCredential(passkey.credentialId);
  if (!account) throw new Error(`wallet-api keeps no account for the passkey of the wallet ${name}`);
  return { context, page, device, accountId: account.wallet_account_id, requests, thirdParty };
}

/**
 * Keeps a wallet page from locking while a case does not touch it: the app locks a wallet after a while without
 * activity, which ends its Spark session. Moves the mouse once a minute until the returned function is called.
 */
export function keepWalletAwake(page: Page): () => void {
  let x = 20;
  const timer = setInterval(() => {
    x = x === 20 ? 40 : 20;
    void page.mouse.move(x, 20).catch(() => undefined);
  }, 60_000);
  return () => clearInterval(timer);
}

/** The sats of the Lightning row of the desk. */
export async function sparkBalance(page: Page): Promise<number> {
  return digits(await page.getByTestId('passkey-spark-sats').first().textContent());
}

/** Waits until the Lightning row of the desk shows `expected` sats (the wallet reads its balance by itself). */
export async function expectSparkBalance(page: Page, expected: number, timeout = 120_000): Promise<void> {
  await expect.poll(() => sparkBalance(page), { timeout, intervals: [500] }).toBe(expected);
}

/** Receive -> Lightning: the Lightning view of the receive page. */
export async function openSparkReceive(page: Page): Promise<ReturnType<Page['getByTestId']>> {
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await page.getByRole('button', { name: 'Lightning', exact: true }).click();
  const receive = page.getByTestId('passkey-spark-receive');
  await expect(receive).toBeVisible({ timeout: 30_000 });
  return receive;
}

/** Receive -> Lightning -> Lightning invoice over `amount` of `unit`: the invoice wallet-api answered. Stays there. */
export async function createSparkInvoice(
  page: Page,
  amount?: string,
  unit: 'sats' | 'CHF' = 'sats',
): Promise<{ invoice: string; receive: ReturnType<Page['getByTestId']> }> {
  const receive = await openSparkReceive(page);
  const form = receive.getByTestId('passkey-spark-invoice-form');
  if (!(await form.isVisible().catch(() => false))) {
    const again = receive.getByRole('button', { name: 'New invoice', exact: true });
    if (await again.isVisible().catch(() => false)) await again.click();
    else await receive.getByRole('button', { name: 'Lightning invoice', exact: true }).click();
  }
  await expect(form).toBeVisible();
  const units = form.getByTestId('passkey-spark-receive-unit');
  if (await units.isVisible().catch(() => false)) {
    await units.getByRole('button', { name: unit, exact: true }).click();
  } else {
    expect(unit, 'the receive page offers an amount in fiat').toBe('sats');
  }
  if (amount !== undefined) await form.getByRole('textbox').first().fill(amount);
  await form.getByRole('button', { name: 'Create invoice', exact: true }).click();
  const request = receive.getByTestId('passkey-spark-receive-request');
  await expect(request).toBeVisible({ timeout: 120_000 });
  return { invoice: (await request.getAttribute('aria-label')) ?? '', receive };
}

/** Receive -> Lightning -> Spark address: the address wallet-api answered. Stays there. */
export async function openSparkAddress(page: Page): Promise<string> {
  const receive = await openSparkReceive(page);
  await receive.getByRole('button', { name: 'Spark address', exact: true }).click();
  const request = receive.getByTestId('passkey-spark-receive-request');
  await expect(request).toBeVisible({ timeout: 120_000 });
  return (await request.getAttribute('aria-label')) ?? '';
}

/** Leaves the receive page for the desk. */
export async function leaveReceive(page: Page): Promise<void> {
  await page.getByRole('region', { name: 'Receive' }).getByRole('button', { name: 'Back' }).click();
  await expectDesk(page);
}

/** Funds the wallet of `page` from Alice: an invoice of the wallet over `sats`, paid by Alice, until it shows paid. */
export async function receiveFromAlice(page: Page, sats: number): Promise<void> {
  const { invoice, receive } = await createSparkInvoice(page, String(sats));
  await alicePay(invoice);
  await expect(receive.getByTestId('passkey-spark-receive-paid')).toBeVisible({ timeout: 180_000 });
  await leaveReceive(page);
}

/** Send from the desk: the camera opens by itself and reads the image the case put in front of it. */
export async function scan(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

export type SparkOffer = { amount: number; fee: number; total: number; text: string };

/** The confirm step of a Lightning payment: amount, fee and total as the screen shows them, and its whole text. */
export async function readSparkOffer(page: Page, timeout = 120_000): Promise<SparkOffer> {
  const confirm = page.getByTestId(/^passkey-spark-(send|merchant)-confirm$/);
  const ended = page.getByTestId('passkey-spark-send-failed').or(page.getByTestId('passkey-spark-send-done'));
  await expect(confirm.or(ended).first()).toBeVisible({ timeout });
  if (!(await confirm.first().isVisible())) {
    throw new Error(`no offer: the send view shows "${flat(await ended.first().innerText())}"`);
  }
  // The amount, fee and total come with the prepared send.
  await expect(confirm.first().getByText(/^Fee$/)).toBeVisible({ timeout });
  const text = flat(await confirm.first().innerText());
  const pick = (label: string): number =>
    Number((text.match(new RegExp(`${label} ([0-9][0-9'’,. ]*) sats`)) ?? [])[1]?.replace(/[^0-9]/g, ''));
  return { amount: pick('Amount'), fee: pick('Fee'), total: pick('Total'), text };
}

/**
 * A Lightning payment the scan opened: the amount where the view asks one (the entry of an invoice or Spark address
 * without an amount, or the amount step of an LNURL-pay a third-party server answers), then the offer. Not confirmed.
 */
export async function scannedOffer(page: Page, sats?: number): Promise<SparkOffer> {
  const entry = page.getByTestId('passkey-spark-send-entry');
  const deviceAmount = page.getByTestId('passkey-spark-device-amount');
  const confirm = page.getByTestId(/^passkey-spark-(send|merchant)-confirm$/);
  const ended = page.getByTestId(/^passkey-spark-(send-failed|send-off|device-error|lookup-failed|send-not-scanned)$/);
  await expect(entry.or(deviceAmount).or(confirm).or(ended).first()).toBeVisible({ timeout: 90_000 });
  const step = (await entry.isVisible()) ? entry : (await deviceAmount.isVisible()) ? deviceAmount : undefined;
  if (step) {
    if (sats !== undefined) await step.getByRole('textbox').first().fill(String(sats));
    await step.getByRole('button', { name: 'Continue', exact: true }).click();
  }
  return readSparkOffer(page);
}

/** Confirm and send on the offer on screen, then how the send view ends. */
export async function confirmOffer(page: Page, timeout = 240_000): Promise<{ outcome: string; text: string }> {
  await page
    .getByTestId(/^passkey-spark-(send|merchant)-confirm$/)
    .getByRole('button', { name: 'Confirm and send', exact: true })
    .click();
  return sparkSendEnd(page, timeout);
}

/**
 * What the send view shows once a confirmed payment has left the sending stage: the outcome of the done view
 * (`published`, `failed`, `refused`, `expired`, `unknown`, `open`, …) or `failed-view` with its code, and the text.
 */
export async function sparkSendEnd(
  page: Page,
  timeout = 240_000,
): Promise<{ outcome: string; text: string; code?: string }> {
  const done = page.getByTestId('passkey-spark-send-done');
  const failed = page.getByTestId('passkey-spark-send-failed');
  await expect(done.or(failed).first()).toBeVisible({ timeout });
  if (await done.isVisible()) {
    return { outcome: (await done.getAttribute('data-outcome')) ?? '', text: flat(await done.innerText()) };
  }
  return {
    outcome: 'failed-view',
    text: flat(await failed.innerText()),
    code: (await failed.getAttribute('data-code')) ?? undefined,
  };
}

/** Back to the desk from whatever the send view shows. */
export async function backToDesk(page: Page): Promise<void> {
  clearCamera();
  for (let i = 0; i < 6; i += 1) {
    if (
      await page
        .getByRole('button', { name: 'Settings' })
        .isVisible()
        .catch(() => false)
    ) {
      if (
        await page
          .getByRole('button', { name: 'Send', exact: true })
          .isVisible()
          .catch(() => false)
      )
        return;
    }
    const done = page.getByRole('button', { name: 'Done', exact: true }).first();
    const back = page.getByRole('button', { name: 'Back', exact: true }).first();
    if (await done.isVisible().catch(() => false)) await done.click();
    else if (await back.isVisible().catch(() => false)) await back.click();
    else await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
  }
  await expectDesk(page);
}

/**
 * The first view the scan ended on that is no offer: a refusal of the destination check on the send page (an alert),
 * or a Lightning view that ends without an offer, with its test id, text and code.
 */
export async function scanEnd(page: Page, timeout = 120_000): Promise<{ view: string; text: string; code?: string }> {
  const ends = page.getByTestId(
    /^passkey-spark-(lookup-failed|lookup-error|device-error|send-off|send-failed|send-not-scanned)$|^passkey-send-(fallback|on-chain)$/,
  );
  const refused = page.getByRole('alert');
  await expect(ends.or(refused).first()).toBeVisible({ timeout });
  if (
    await ends
      .first()
      .isVisible()
      .catch(() => false)
  ) {
    const end = ends.first();
    return {
      view: (await end.getAttribute('data-testid')) ?? '',
      text: flat(await end.innerText()),
      code: (await end.getAttribute('data-code')) ?? (await end.getAttribute('data-reason')) ?? undefined,
    };
  }
  return { view: 'alert', text: flat(await refused.first().innerText()) };
}

// ---------------------------------------------------------------------------------------------------------------------
// What wallet-api wrote
// ---------------------------------------------------------------------------------------------------------------------

export type SparkSendFacts = {
  id: string;
  status: string;
  error_code: string | null;
  amount_sat: string | null;
  fee_sat: string | null;
  signed_at: string | null;
  published_at: string | null;
};

/** The send requests of an account, oldest first, without their package, signature and target. */
export async function sparkSends(accountId: string): Promise<SparkSendFacts[]> {
  return walletDb<SparkSendFacts>(
    `SELECT id::text, status, error_code, amount_sat::text, fee_sat::text, signed_at::text, published_at::text
       FROM spark_send_request WHERE wallet_account_id = $1 ORDER BY created_at`,
    [accountId],
  );
}

/** The sends of an account that were added since it had `before` rows. */
export async function sparkSendsSince(accountId: string, before: number): Promise<SparkSendFacts[]> {
  return (await sparkSends(accountId)).slice(before);
}

/** The Lightning and Spark payments the sync service stored for an account, oldest first. */
export async function sparkPayments(
  accountId: string,
): Promise<{ direction: string; method: string; status: string; amount_sats: string }[]> {
  return walletDb(
    `SELECT direction, method, status, amount_sats::text FROM spark_payment WHERE wallet_account_id = $1
      ORDER BY paid_at, id`,
    [accountId],
  );
}

/**
 * Waits until the leaves the wallet can spend stay the same for `quietMs` (read from the first operator's own
 * database): after a receive or a send, claims and the SDK's own reorganisation of leaves go on for a while, and an
 * offer made meanwhile can name a leaf swap that no longer fits at the confirmation.
 */
export async function settleSparkLeaves(accountId: string, quietMs = 10_000, timeoutMs = 120_000): Promise<void> {
  const [session] = await walletDb<{ identity_public_key: string }>(
    `SELECT identity_public_key FROM spark_session WHERE wallet_account_id = $1`,
    [accountId],
  );
  if (!session) return;
  const started = Date.now();
  let last = '';
  let since = Date.now();
  for (;;) {
    const client = new Client({ connectionString: OPERATOR_PG_URL, ssl: false });
    await client.connect();
    let key: string;
    let pending: number;
    try {
      const rows = (
        await client.query(
          `SELECT status, count(*)::int AS count, string_agg(value::text, ',' ORDER BY value DESC) AS values
             FROM tree_nodes WHERE owner_identity_pubkey = decode($1, 'hex') GROUP BY status`,
          [session.identity_public_key],
        )
      ).rows as { status: string; count: number; values: string }[];
      key = rows.map((row) => `${row.status}:${row.values}`).join('|');
      pending = rows.filter((row) => row.status !== 'AVAILABLE').length;
    } finally {
      await client.end();
    }
    if (key !== last) {
      last = key;
      since = Date.now();
    } else if (pending === 0 && Date.now() - since >= quietMs) {
      return;
    }
    if (Date.now() - started > timeoutMs) return;
    await new Promise((resolve) => setTimeout(resolve, 2_500));
  }
}
