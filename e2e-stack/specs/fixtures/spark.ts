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
 *
 * In the glass design (switch walletGlassDesign) the wallet has no invoice form. It receives at its Spark address or its
 * Lightning address, and the simulator pays neither from outside: its faucet pays only an invoice the wallet asked for
 * itself, and nothing outside its process reaches its LNURL server. So the counterparts of a glass wallet, the one that
 * pays it (`receiveFromFaucet`) and the one whose invoices it pays, show the same build in the look without glass
 * (`sparkPage`), which has the form. While wallet-api offers Lightning but not Spark, no counterpart can pay a glass
 * wallet; the test then asks for the faucet's invoice with the wallet's own session (`requestFaucetInvoice`).
 */

import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import QRCode from 'qrcode';
import { testSwitch } from './feature-switches';
import { allowHostedNames, ensureLocalBuildPage, HOSTED, HOSTED_RESOLVER_ARGS } from './hosted-wallet';
import { isolateFromExternalHosts } from './index';
import {
  chooseDeskAction,
  expectDesk,
  leaveToDesk,
  glassOn,
  installPrfAuthenticator,
  markWithoutGlass,
  registerWallet,
  SIGN_IN,
  type VirtualPasskeyDevice,
} from './passkey-wallet';
import { fakeCameraArgs } from './qr-camera';
import { type LnurlServer, standInLnurlServer } from './third-party';
import { walletAccountOfCredential, walletApiGet, walletApiPost, walletDb } from './wallet-api';

/** The wallet-api of the DEV build, whose sync service runs the Spark simulator. */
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
  return answer.body as Awaited<ReturnType<typeof sparkConfig>>;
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

/**
 * Serves the DEV build to `page` with its switch walletGlassDesign off: the scripts arrive as built but for that value.
 * The context blocks service workers, so the app shell's worker does not answer with the scripts as built.
 */
async function serveWithoutGlass(page: Page): Promise<void> {
  const origin = await sparkOrigin();
  markWithoutGlass(page);
  await page.route(
    (url) => url.origin === origin && /^\/static\/js\/.*\.js$/.test(url.pathname),
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/("?walletGlassDesign"?:)(?:true|!0)/g, '$1false');
      await route.fulfill({ response, body });
    },
  );
}

/**
 * A page of a new browser context on the DEV build's hosts, with the third-party stand-in and the API recorded; with
 * `withoutGlass` in the look without glass, for the counterpart of a glass wallet (top of this file).
 */
export async function sparkPage(
  browser: Browser,
  withoutGlass = false,
): Promise<{ context: BrowserContext; page: Page; requests: SparkWalletPage['requests']; lnurlServer: LnurlServer }> {
  const switchOff = withoutGlass && testSwitch('walletGlassDesign');
  const context = await browser.newContext(switchOff ? { serviceWorkers: 'block' } : {});
  const page = await context.newPage();
  await isolateFromExternalHosts(page);
  await allowHostedNames(page);
  if (switchOff) await serveWithoutGlass(page);
  const lnurlServer = await standInLnurlServer(page);
  return { context, page, requests: recordApiAnswers(page), lnurlServer };
}

/** Opens /wallet of the DEV build and waits for its sign-in. */
export async function openSparkWallet(page: Page): Promise<void> {
  await page.goto(`${await sparkOrigin()}/wallet?lang=en`);
  await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
}

/**
 * A new passkey wallet of the DEV build in a browser context of its own, its Spark session open (the desk shows the
 * Lightning balance, sparkBalanceShown). Two of them are two devices with two accounts. `withoutGlass`: `sparkPage`.
 */
export async function newSparkWallet(browser: Browser, name: string, withoutGlass = false): Promise<SparkWalletPage> {
  const { context, page, requests, lnurlServer } = await sparkPage(browser, withoutGlass);
  const device = await installPrfAuthenticator(page);
  await openSparkWallet(page);
  await registerWallet(page, name);
  await expect(sparkBalanceShown(page)).toBeVisible({ timeout: 120_000 });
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

/**
 * The amount of the asset Bitcoin in «Your assets», once wallet-api has it over all its networks (never while one of
 * them syncs). It includes the Lightning balance, which has no row of its own there (DFXswiss/wallet-api#417). On DEV's
 * profile it is that balance: the coins of the regtest chain are the asset "Test Bitcoin".
 */
function bitcoinAmount(page: Page): Locator {
  return page
    .locator('[data-testid="passkey-asset-row"][data-asset="BTC"]')
    .getByTestId('passkey-asset-value')
    .filter({ hasText: /\d BTC/ });
}

/**
 * The Lightning balance on the desk: in the row of the asset Bitcoin, or, in the glass design, the welcome view.
 * That view shows only once the desk knows that the wallet holds nothing, its Lightning balance included. A desk without
 * the asset list names no Lightning balance (balances go by asset, never by network), so nothing of this shows there.
 */
export function sparkBalanceShown(page: Page): Locator {
  const shown = bitcoinAmount(page);
  return (glassOn(page) ? shown.or(page.getByTestId('passkey-welcome')) : shown).first();
}

/** The Lightning balance of the desk in sats; none on the welcome view of an empty wallet (sparkBalanceShown). */
export async function sparkBalance(page: Page): Promise<number> {
  if (glassOn(page) && (await page.getByTestId('passkey-welcome').isVisible())) return 0;
  const text = (await sparkBalanceShown(page).textContent()) ?? '';
  const btc = /^([\d.]+) BTC/.exec(text);
  return btc ? Math.round(Number(btc[1]) * 100_000_000) : digits(text);
}

/** The value of the Lightning balance in CHF, beside the balance (sparkBalanceShown). */
export function sparkValueShown(page: Page): Locator {
  return bitcoinAmount(page)
    .filter({ hasText: /CHF\s?[0-9.,'’]+$/ })
    .first();
}

/**
 * Waits until the desk shows a Lightning balance of `expected` sats: wallet-api's sync service values it in the
 * portfolio, at most every 30 s, and the desk reads it by itself (its live updates). Only the desk shows it: on another
 * page this fails by its name after 30 s, instead of a poll that never reads a value.
 */
export async function expectSparkBalance(page: Page, expected: number, timeout = 180_000): Promise<void> {
  await expect(sparkBalanceShown(page), 'the desk shows the Lightning balance').toBeVisible({
    timeout: 30_000,
  });
  await expect.poll(() => sparkBalance(page), { timeout, intervals: [1_000] }).toBe(expected);
}

/**
 * The Lightning balance of `wallet` once it is settled, in sats: the balance wallet-api stored with a sync that ended
 * after the newest send of the account was published, shown by the desk. Right after a send the desk, and wallet-api's
 * stored balance too, may still be the one from before it: a case that counts on from its start value takes it here.
 * The sync service works on one wallet at a time, so a balance stored after a send was read after it.
 */
export async function settledSparkBalance(wallet: Pick<SparkWalletPage, 'page' | 'accountId'>): Promise<number> {
  const stored = async (): Promise<number | null> => {
    const [row] = await walletDb<{ balance: string }>(
      `SELECT w."balance_sats"::text AS balance FROM spark_wallet_state w
        WHERE w."wallet_account_id" = $1 AND w."balance_sats" IS NOT NULL
          AND w."synced_at" > coalesce((SELECT max(s."published_at") FROM spark_send_request s
                                         WHERE s."wallet_account_id" = $1), '-infinity')`,
      [wallet.accountId],
      SPARK_ENV,
    );
    return row ? Number(row.balance) : null;
  };
  // The balance the poll saw last: the one it ended on.
  const seen: { balance: number | null } = { balance: null };
  await expect
    .poll(async () => (seen.balance = await stored()), {
      message: 'wallet-api stored the Lightning balance with a sync after the newest send',
      timeout: 180_000,
      intervals: [1_000],
    })
    .not.toBeNull();
  const { balance } = seen;
  if (balance === null) throw new Error('wallet-api stored no Lightning balance after the newest send');
  await expectSparkBalance(wallet.page, balance);
  return balance;
}

/**
 * Receive -> the network page with the receive of the Spark session (PasskeySparkReceive). Where wallet-api offers the
 * network Spark, that is the page Spark, with the Lightning invoice and the Spark address; the page Lightning then shows
 * only the wallet's Lightning address (sparkMethods and networkSources of passkey-desk.tsx). Without the network Spark
 * the page Lightning carries the invoice. wallet-api in DEV offers both since DFXswiss/wallet-api#233.
 */
export async function openSparkReceive(page: Page): Promise<ReturnType<Page['getByTestId']>> {
  await openSparkNetwork(page);
  const receive = page.getByTestId('passkey-spark-receive');
  await expect(receive).toBeVisible({ timeout: 30_000 });
  return receive;
}

/** Receive -> the network Spark, or Lightning where wallet-api does not offer Spark (openSparkReceive). */
async function openSparkNetwork(page: Page): Promise<void> {
  await chooseDeskAction(page, 'Receive');
  const choice = page.getByRole('group', { name: 'Network' });
  await expect(choice).toBeVisible({ timeout: 30_000 });
  const spark = choice.getByRole('button', { name: 'Spark', exact: true });
  const network = (await spark.count()) > 0 ? spark : choice.getByRole('button', { name: 'Lightning', exact: true });
  await network.click();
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
 * there. Where wallet-api offers no Lightning, the page has no choice and asks for the address by itself. The glass design
 * always asks for it by itself and shows it in the code card, as every other address.
 */
export async function openSparkAddress(page: Page): Promise<string> {
  if (glassOn(page)) {
    await openSparkNetwork(page);
    const address = page.getByTestId('passkey-receive-card').getByTestId('passkey-receive-address');
    await expect(address).toHaveAttribute('aria-label', /^spark1/, { timeout: 120_000 });
    return (await address.getAttribute('aria-label')) ?? '';
  }
  const receive = await openSparkReceive(page);
  const choice = receive.getByRole('button', { name: 'Spark address', exact: true });
  const request = receive.getByTestId('passkey-spark-receive-request');
  // Before the Spark session is open the page shows neither.
  await expect(choice.or(request).first()).toBeVisible({ timeout: 120_000 });
  if (await choice.isVisible()) await choice.click();
  await expect(request).toBeVisible({ timeout: 120_000 });
  return (await request.getAttribute('aria-label')) ?? '';
}

/** Leaves the receive page for the desk. */
export async function leaveReceive(page: Page): Promise<void> {
  await leaveToDesk(page, page.getByRole('region', { name: 'Receive' }));
}

/** Waits until the receive page of `receive` says paid by itself. */
export async function expectReceivePaid(receive: ReturnType<Page['getByTestId']>, timeout = 180_000): Promise<void> {
  await expect(receive.getByTestId('passkey-spark-receive-paid')).toBeVisible({ timeout });
}

/** The most sats of one faucet invoice (wallet-api `SPARK_SIMULATOR_FAUCET_MAX_SATS`): the money of the payer. */
const FAUCET_MAX_SATS = 100_000;

/** The wallet that pays the glass wallets of a browser, once the faucet paid it. */
const payers = new WeakMap<Browser, Promise<SparkWalletPage>>();

function sparkPayer(browser: Browser): Promise<SparkWalletPage> {
  const known = payers.get(browser);
  if (known) return known;
  const payer = (async () => {
    const wallet = await newSparkWallet(browser, 'Lightning payer', true);
    wallet.context.once('close', keepWalletAwake(wallet.page));
    await receiveFromFaucet(wallet, FAUCET_MAX_SATS);
    return wallet;
  })();
  payers.set(browser, payer);
  payer.catch(() => payers.delete(browser));
  return payer;
}

/**
 * Asks wallet-api for an invoice over `sats` described `faucet` with the wallet session of `page`, taken from the next
 * request the page sends by itself. Only the request is the test's: the wallet's own device on `page` claims the money.
 */
async function requestFaucetInvoice(page: Page, sats: number): Promise<void> {
  const request = await page.waitForRequest(
    (sent) => new URL(sent.url()).hostname === HOSTED[SPARK_ENV].apiHost && !!sent.headers().authorization,
    { timeout: 60_000 },
  );
  const answer = await walletApiPost(
    '/v1/wallet/spark/receive',
    { method: 'bolt11', amountSats: sats, description: FAUCET },
    SPARK_ENV,
    request.headers().authorization,
  );
  if (answer.status >= 300) throw new Error(`POST /v1/wallet/spark/receive of wallet-api: HTTP ${answer.status}`);
}

/**
 * Play money for `wallet`, then back to its desk. With the invoice form: an invoice over `sats` described `faucet`, which
 * the simulator's faucet pays at the wallet's next sync, until the receive page shows it paid. In the glass design: the
 * payer (`sparkPayer`) scans the wallet's Spark address and pays `sats` to it, until wallet-api stored them as received.
 * Where wallet-api does not offer the network Spark, a glass wallet has no address the payer can pay: then the faucet
 * pays an invoice of the wallet that only the test asks for (`requestFaucetInvoice`), which needs Lightning alone.
 */
export async function receiveFromFaucet(
  wallet: Pick<SparkWalletPage, 'page' | 'accountId'>,
  sats: number,
): Promise<void> {
  const { page, accountId } = wallet;
  if (!glassOn(page)) {
    const { receive } = await createSparkInvoice(page, String(sats), 'sats', FAUCET);
    await expectReceivePaid(receive);
    await leaveReceive(page);
    return;
  }
  const received = async (): Promise<number> =>
    (await sparkPayments(accountId)).filter(
      (row) => row.direction === 'receive' && row.status === 'completed' && row.amount_sats === String(sats),
    ).length;
  const before = await received();
  if ((await sparkConfig()).networks?.Spark !== true) {
    await requestFaucetInvoice(page, sats);
    await expect.poll(received, { timeout: 180_000, intervals: [1_000] }).toBe(before + 1);
    return;
  }
  const address = await openSparkAddress(page);
  await leaveReceive(page);
  const payer = await sparkPayer(page.context().browser() as Browser);
  await showOnCamera(address);
  await scan(payer.page);
  expect((await scannedOffer(payer.page, sats)).amount).toBe(sats);
  expect((await confirmOffer(payer.page)).outcome).toBe('published');
  await backToDesk(payer.page);
  await expect.poll(received, { timeout: 180_000, intervals: [1_000] }).toBe(before + 1);
}

/** The statuses of wallet-api's destination check since the last scan of a page, for `scanState`. */
const destinationChecks = new WeakMap<Page, number[]>();

/** Send from the desk: the camera opens by itself and reads the image the case put in front of it. */
export async function scan(page: Page): Promise<void> {
  if (!destinationChecks.has(page)) {
    page.on('response', (response) => {
      if (response.request().method() !== 'POST') return;
      if (new URL(response.url()).pathname !== '/v1/wallet/destination') return;
      destinationChecks.get(page)?.push(response.status());
    });
  }
  destinationChecks.set(page, []);
  await chooseDeskAction(page, 'Send');
}

/**
 * What the page and its camera are at: whether the page checks a code it read or says that the camera is off, the
 * answers of wallet-api's destination check since the scan (none: no code was read, or its request has no answer yet),
 * whether the camera runs, its picture size and the mean brightness of its frame (255 is the white camera of
 * `clearCamera`; a code in front of it is darker), then the start of the visible text.
 */
async function scanState(page: Page): Promise<string> {
  const checks = destinationChecks.get(page) ?? [];
  const state = await page.evaluate(() => {
    const shown = (testId: string): string =>
      `${testId} ${document.querySelector(`[data-testid="${testId}"]`) ? 'shown' : 'not shown'}`;
    const steps = `${shown('passkey-send-checking')}, ${shown('passkey-send-camera-off')}`;
    const text = `text "${document.body.innerText.slice(0, 400)}"`;
    const video = document.querySelector<HTMLVideoElement>('[data-testid="passkey-send-scan"]');
    if (!video) return `${steps}; no running camera; ${text}`;
    const track = (video.srcObject as MediaStream | null)?.getVideoTracks()[0];
    const size = `${video.videoWidth}x${video.videoHeight}`;
    let brightness = 'unknown';
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 48;
    const context = canvas.getContext('2d');
    if (context && video.videoWidth > 0) {
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i];
      brightness = String(Math.round(sum / (data.length / 4)));
    }
    return (
      `${steps}; camera ${size}, brightness ${brightness}, readyState ${video.readyState}, paused ${video.paused}, ` +
      `track ${track ? `${track.readyState}${track.muted ? ' muted' : ''}` : 'none'}; ${text}`
    );
  });
  return flat(`destination checks ${checks.length > 0 ? checks.join(', ') : 'none'}; ${state}`);
}

/**
 * Waits for what a scan leads to. A camera that is refused, missing or without a picture shows no alert, so a failure
 * here names the state of the page and its camera (`scanState`).
 */
export async function expectAfterScan(page: Page, shown: Locator, timeout: number): Promise<void> {
  try {
    await expect(shown).toBeVisible({ timeout });
  } catch (error) {
    const state = await scanState(page).catch((reason) => `not readable: ${String(reason)}`);
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n\nAfter the scan: ${state}`);
  }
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
  await expectAfterScan(page, entry.or(deviceAmount).or(confirm).or(ended).first(), 90_000);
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
          .getByRole('button', { name: /^Send( or sell)?$/ })
          .or(page.getByTestId('passkey-welcome'))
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
 * or a Lightning or OpenCryptoPay view that ends without an offer, with its test id, text and code.
 */
export async function scanEnd(page: Page, timeout = 120_000): Promise<{ view: string; text: string; code?: string }> {
  const ends = page.getByTestId(
    /^passkey-spark-(lookup-failed|lookup-error|device-error|send-off|send-failed|send-not-scanned)$|^passkey-ocp-(failed|error|slow)$|^passkey-send-(fallback|on-chain)$/,
  );
  const refused = page.getByRole('alert');
  await expectAfterScan(page, ends.or(refused).first(), timeout);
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
  /** What the device asked wallet-api to pay: the destination, and the amount where the destination names none. */
  destination: string;
  amount_sats: string | null;
  status: string;
  error_code: string | null;
  /** The amount and fee of the prepared send. */
  amount_sat: string | null;
  fee_sat: string | null;
  signed_at: string | null;
  published_at: string | null;
};

/** The send requests of an account, oldest first, without their package, signature and target. */
export async function sparkSends(accountId: string): Promise<SparkSendFacts[]> {
  return walletDb<SparkSendFacts>(
    `SELECT id::text, destination, amount_sats::text, status, error_code, amount_sat::text, fee_sat::text,
            signed_at::text, published_at::text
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
