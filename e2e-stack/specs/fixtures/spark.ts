/**
 * Lightning and Spark of the passkey wallet on the DEV pair of the harness, where wallet-api's sync service runs
 * wallet-api's Spark simulator (`wallet-sync-dev`, compose.yml, the test-only entrypoint `sync-hermetic`): the DEV build
 * of the app, the camera that shows a QR code rendered as an image, the steps on the wallet's screens, the play money of
 * the simulator's faucet, and the rows wallet-api in DEV wrote for an account.
 *
 * The simulator (wallet-api `docs/sync-service.md`, "Spark simulator: a test double only") has the shapes of mainnet:
 * Spark addresses `spark1…` and BOLT11 invoices `lnbc…`. It pays a Spark address and a BOLT11 invoice of another of its
 * wallets inside its ledger, any other BOLT11 invoice at once to a simulated external sink, and an invoice described
 * `faucet` (at most 100 000 sats) at the wallet's next sync from a simulated external payer. A receiver's payment counts
 * once its wallet's next sync claims it on its device, so a wallet that receives keeps its page open.
 */

import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import QRCode from 'qrcode';
import { allowHostedNames, ensureLocalBuildPage, HOSTED, HOSTED_RESOLVER_ARGS } from './hosted-wallet';
import { isolateFromExternalHosts } from './index';
import {
  expectDesk,
  followLightningMode,
  installPrfAuthenticator,
  openManualRecipient,
  registerWallet,
  SEND_RECIPIENT_LABEL,
  type VirtualPasskeyDevice,
} from './passkey-wallet';
import { fakeCameraArgs } from './qr-camera';
import { type LnurlServer, standInLnurlServer } from './third-party';
import { walletAccountOfCredential, walletApiGet, walletApiPost, walletDb } from './wallet-api';

/**
 * The build and wallet-api pair of Lightning and Spark: the DEV pair, the only one whose sync service runs the Spark
 * simulator (`wallet-sync-dev`; e2e-stack/README.md, "Spark in DEV"). It is the pair of the simulator, not a position:
 * the DEV build carries the switch set of the run like every build of the harness, and every case reads what this
 * wallet-api offers (its spark family and networks, destination check, LNURL lookup and features) at runtime, records it
 * and follows it, proving the off behaviour where it is off (spark-lightning.spec.ts).
 */
export const SPARK_ENV = 'dev';
/** The description that has the simulator's faucet pay an invoice (wallet-api `simulator-invoices.ts`). */
export const FAUCET = 'faucet';

export const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The DEV build of the app on http://localhost, as passkey-email.spec.ts opens it. */
export async function sparkOrigin(): Promise<string> {
  return ensureLocalBuildPage(SPARK_ENV);
}

/** wallet-api in DEV: its config, read before a case decides what it can run. */
export async function sparkConfig(): Promise<{
  families?: Record<string, unknown>;
  features?: Record<string, unknown>;
  networks?: Record<string, unknown>;
}> {
  const answer = await walletApiGet('/v1/wallet/config', SPARK_ENV);
  if (answer.status !== 200) throw new Error(`GET /v1/wallet/config of wallet-api ${SPARK_ENV}: HTTP ${answer.status}`);
  return answer.body as {
    families?: Record<string, unknown>;
    features?: Record<string, unknown>;
    networks?: Record<string, unknown>;
  };
}

/**
 * Whether the app opens the Spark session on the build of SPARK_ENV (sparkOn of passkey-spark.tsx: wallet-api's spark
 * family with the network Spark or Lightning), without recording it: for a hook that decides what to set up.
 */
export async function sparkSessionOffered(): Promise<boolean> {
  const { families, networks } = await sparkConfig();
  return families?.spark === true && (networks?.Spark === true || networks?.Lightning === true);
}

/**
 * Follows the Lightning mode of wallet-api in SPARK_ENV for the running case (followLightningMode: the spark family and
 * the networks Spark and Lightning, each recorded as `wallet-api:<name>=on|off`). Returns true while the app opens the
 * Spark session.
 */
export async function followSparkSession(): Promise<boolean> {
  return followLightningMode(await sparkConfig());
}

/**
 * The off position of the Spark session on `wallet` (a wallet of the build of SPARK_ENV, its desk shown), as the app
 * defines it while wallet-api's config has no spark family with the network Spark or Lightning (CONTRIBUTING.md, Spark
 * and Lightning in the passkey wallet): the desk shows no Lightning row, Send's manual recipient field takes a Bitcoin
 * address only, and the page sent no request to wallet-api's Spark routes. The app counts the Spark session off until
 * its own GET /v1/wallet/config has answered, so the checks start only once the page holds an answer 200 of it
 * (recorded from the page's start, recordApiAnswers), as the Waystone off proof does.
 */
export async function expectSparkSessionOff(wallet: SparkWalletPage): Promise<void> {
  const { page } = wallet;
  await expect
    .poll(
      () =>
        wallet.requests.some(
          (entry) => entry.method === 'GET' && entry.path.endsWith('/v1/wallet/config') && entry.status === 200,
        ),
      { message: "the page's own GET /v1/wallet/config answered 200", timeout: 60_000 },
    )
    .toBe(true);
  await expectDesk(page);
  await expect(page.getByTestId('passkey-spark-sats')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const { field } = await openManualRecipient(page, SPARK_ENV);
  await expect(field).toHaveAccessibleName(SEND_RECIPIENT_LABEL.bitcoin);
  await backToDesk(page);
  expect(wallet.requests.filter((entry) => entry.path.startsWith('/v1/wallet/spark/'))).toEqual([]);
}

/**
 * Whether wallet-api in DEV has its LNURL lookup on (`walletLookups.lnurl`, which `GET /v1/wallet/config` does not
 * name): its lookup route refuses before the session is checked, with 403 `LookupDisabled` (or `WalletFamilyDisabled`)
 * while it is off, and asks for the session (401) while it is on. The request carries no session and creates nothing.
 */
export async function sparkLookupsOn(): Promise<boolean> {
  const answer = await walletApiPost('/v1/wallet/lnurl/lookups', {}, SPARK_ENV);
  if (answer.status === 401) return true;
  const code = (answer.body as { code?: unknown } | null)?.code;
  if (answer.status === 403 && (code === 'LookupDisabled' || code === 'WalletFamilyDisabled')) return false;
  throw new Error(`POST /v1/wallet/lnurl/lookups of wallet-api ${SPARK_ENV}: HTTP ${answer.status} ${String(code)}`);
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
 * The launch arguments of a browser whose camera is the file of this process (white at first) and which resolves the
 * hosted names of the DEV build to tls-edge. A spec passes them with `test.use({ launchOptions })` at the top level of
 * its file.
 */
export function sparkBrowserArgs(): string[] {
  clearCamera();
  return [...fakeCameraArgs(CAMERA), ...HOSTED_RESOLVER_ARGS];
}

// ---------------------------------------------------------------------------------------------------------------------
// The wallet's screens
// ---------------------------------------------------------------------------------------------------------------------

const digits = (text: string | null): number => Number((text ?? '').replace(/[^0-9]/g, ''));

export type SparkWalletPage = {
  context: BrowserContext;
  page: Page;
  device: VirtualPasskeyDevice;
  /** The account wallet-api in DEV keeps for the passkey of this page. */
  accountId: string;
  /** Every answer of the DEV build's API host (front-api-dev behind tls-edge) this page got. */
  requests: { status: number; method: string; path: string }[];
  /** The third-party LNURL server this page's device reaches (a stand-in, fixtures/third-party.ts). */
  lnurlServer: LnurlServer;
};

/** Records every answer of the DEV build's API host on `page`. */
export function recordApiAnswers(page: Page): SparkWalletPage['requests'] {
  const requests: SparkWalletPage['requests'] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.hostname === HOSTED[SPARK_ENV].apiHost) {
      requests.push({ status: response.status(), method: response.request().method(), path: url.pathname });
    }
  });
  return requests;
}

/** A page of a new browser context on the DEV build's hosts, with the third-party stand-in and the API recorded. */
export async function sparkPage(
  browser: Browser,
): Promise<{ context: BrowserContext; page: Page; requests: SparkWalletPage['requests']; lnurlServer: LnurlServer }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await isolateFromExternalHosts(page);
  await allowHostedNames(page);
  const lnurlServer = await standInLnurlServer(page);
  return { context, page, requests: recordApiAnswers(page), lnurlServer };
}

/** Opens /wallet of the DEV build and waits for the passkey login form. */
export async function openSparkWallet(page: Page): Promise<void> {
  await page.goto(`${await sparkOrigin()}/wallet?lang=en`);
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
}

/**
 * A new passkey wallet of the DEV build in a browser context of its own, its Spark session open (the desk shows the
 * Lightning row), or with `session` false a wallet whose desk is shown without one (wallet-api offers no Spark session).
 * Two of them are two devices with two accounts.
 */
export async function newSparkWallet(browser: Browser, name: string, session = true): Promise<SparkWalletPage> {
  const { context, page, requests, lnurlServer } = await sparkPage(browser);
  const device = await installPrfAuthenticator(page);
  await openSparkWallet(page);
  await registerWallet(page, name);
  if (session) await expect(page.getByTestId('passkey-spark-sats').first()).toBeVisible({ timeout: 120_000 });
  else await expectDesk(page);
  const [passkey] = await device.passkeys();
  const account = await walletAccountOfCredential(passkey.credentialId, SPARK_ENV);
  if (!account) throw new Error(`wallet-api ${SPARK_ENV} keeps no account for the passkey of the wallet ${name}`);
  return { context, page, device, accountId: account.wallet_account_id, requests, lnurlServer };
}

/**
 * Keeps a wallet page from locking while a case does not touch it: the app locks a wallet after a while without
 * activity, which ends its Spark session (and a receiver's payment is claimed only while its device is there). Moves
 * the mouse once a minute until the returned function is called.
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

/**
 * Waits until the Lightning row of the desk shows `expected` sats (the wallet reads its balance by itself). Only the
 * desk has that row: on another page this fails by its name after 30 s, instead of a poll that never reads a value.
 */
export async function expectSparkBalance(page: Page, expected: number, timeout = 180_000): Promise<void> {
  await expect(page.getByTestId('passkey-spark-sats').first(), 'the desk shows the Lightning balance').toBeVisible({
    timeout: 30_000,
  });
  await expect.poll(() => sparkBalance(page), { timeout, intervals: [1_000] }).toBe(expected);
}

/**
 * Receive -> the network page with the receive of the Spark session (PasskeySparkReceive). Where wallet-api offers the
 * network Spark, that is the page Spark, with the Lightning invoice and the Spark address; the page Lightning then shows
 * only the wallet's Lightning address (sparkMethods and networkSources of passkey-desk.tsx). Without the network Spark
 * the page Lightning carries the invoice. wallet-api in DEV offers both since DFXswiss/wallet-api#233.
 */
export async function openSparkReceive(page: Page): Promise<ReturnType<Page['getByTestId']>> {
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  const choice = page.getByRole('group', { name: 'Network' });
  await expect(choice).toBeVisible({ timeout: 30_000 });
  const spark = choice.getByRole('button', { name: 'Spark', exact: true });
  const network = (await spark.count()) > 0 ? spark : choice.getByRole('button', { name: 'Lightning', exact: true });
  await network.click();
  const receive = page.getByTestId('passkey-spark-receive');
  await expect(receive).toBeVisible({ timeout: 30_000 });
  return receive;
}

/**
 * Receive -> the Spark session's receive (openSparkReceive) -> Lightning invoice over `amount` of `unit`, with
 * `description` typed as the visitor types it: the invoice wallet-api answered. Stays there.
 */
export async function createSparkInvoice(
  page: Page,
  amount?: string,
  unit: 'sats' | 'CHF' = 'sats',
  description?: string,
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
  if (description !== undefined) await form.getByLabel('Description').fill(description);
  await form.getByRole('button', { name: 'Create invoice', exact: true }).click();
  const request = receive.getByTestId('passkey-spark-receive-request');
  await expect(request).toBeVisible({ timeout: 120_000 });
  return { invoice: (await request.getAttribute('aria-label')) ?? '', receive };
}

/**
 * Receive -> the Spark session's receive (openSparkReceive) -> Spark address: the address wallet-api answered. Stays
 * there.
 */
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

/** Waits until the receive page of `receive` says paid by itself. */
export async function expectReceivePaid(receive: ReturnType<Page['getByTestId']>, timeout = 180_000): Promise<void> {
  await expect(receive.getByTestId('passkey-spark-receive-paid')).toBeVisible({ timeout });
}

/**
 * Play money: an invoice of the wallet of `page` over `sats` described `faucet`, which the simulator's faucet pays at
 * the wallet's next sync, until the receive page shows it paid; then back to the desk.
 */
export async function receiveFromFaucet(page: Page, sats: number): Promise<void> {
  const { receive } = await createSparkInvoice(page, String(sats), 'sats', FAUCET);
  await expectReceivePaid(receive);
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
  await expect(confirm.first().getByText(/^Network fee$/)).toBeVisible({ timeout });
  const text = flat(await confirm.first().innerText());
  // The merchant view names the unit in the label too (`Amount (sats)`).
  const pick = (label: string): number =>
    Number(
      (text.match(new RegExp(`${label}(?: \\(sats\\))? ([0-9][0-9'’,. ]*) sats`)) ?? [])[1]?.replace(/[^0-9]/g, ''),
    );
  return { amount: pick('Amount'), fee: pick('Network fee'), total: pick('Total'), text };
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
// What wallet-api in DEV wrote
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
    SPARK_ENV,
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
    SPARK_ENV,
  );
}
