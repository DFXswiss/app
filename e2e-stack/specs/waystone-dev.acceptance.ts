import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { expectDesk, installPrfAuthenticator, loginWallet, registerWallet } from './fixtures/passkey-wallet';
import { grantProblems, triplePaymentProblems, type ExplorerTx } from './fixtures/waystone-triple-witness';

/**
 * Acceptance of the Waystone network of the passkey wallet (DFXswiss/app#2283, triple identity DFXswiss/app#2314) with
 * two real wallets on the official public test network of waystone.info, as DEV runs it: the deployed app on
 * https://dev-app.dfx.swiss, wallet-api of DEV in the shared mode (DFXswiss/wallet-api#224, #231) and the triple Waystone
 * wallet of @dfx.swiss/wallet (DFXswiss/packages#392: secp256k1 + P-521 + SHRINCS stateless, key version 0xa7, the only
 * identity since the hard cut of 2026-12-20). Nothing is stubbed: the browser registers two new passkey wallets with real
 * WebAuthn ceremonies, wallet-api pays each its welcome grant on the chain, and the two wallets pay each other through
 * the wallet's own screens (the Waystone row of the one asset list of /wallet, the Network choice of /wallet/receive, the one
 * Send of /wallet/send and the common history of Testnet) with the established payment confirmation.
 *
 * The chain's own record: each grant and each payment is read back from the public explorer's API
 * (https://waystone.info/api/tx/<txid>), not from the app, and checked by fixtures/waystone-triple-witness.ts: every
 * input of a payment (A to B, B to A, and one with two inputs) carries exactly the triple witness (5973-byte signature
 * ending in SIGHASH_ALL, the 150-byte leaf script with key version 0xa7, control block c3, committed to by the address),
 * the fee on the chain is exactly the fee the device showed in its review, the change returns to the sender's own
 * address, and every amount is derived from the wallet's own coins and reviewed fees; each address received exactly one
 * grant of
 * 10000 sats from the operator, also after the reloads.
 *
 * Expert mode (switch walletExpertMode, DFXswiss/app#2315): Waystone is a network of Testnet. Each new wallet turns on
 * Settings -> Expert mode and chooses Testnet, as a visitor does; wallet-api stores the choice (GET and POST
 * /v1/wallet/settings), and each reload checks that the wallet opens on Testnet again. Testnet is the wallet's one desk
 * (DFXswiss/app#2315, owner feedback of 2026-12-20): Waystone is a row of the same asset list as every network, Receive
 * and Send are the desk's own buttons; Receive is followed by the standard Network choice of Testnet (Bitcoin Testnet
 * (Mutinynet), Waystone), or, where DEV's wallet-api offers Waystone as Testnet's one network (`networks`), no choice,
 * and the same deposit view; Send opens Waystone at once, without a choice, and Waystone's grant, transfers and payments are rows of the one
 * common history with their links to waystone.info. There is no Waystone section of its own. The coins a payment needs
 * are read from the public explorer (its UTXOs of the address), not from the app, which lists no coins.
 *
 * Why not the harness: the harness's DEV relying party (fixtures/hosted-wallet.ts) runs wallet-api of DEV against the
 * harness's own Bitcoin regtest chain, which is no Waystone node and has no operator reserve; the shared mode, the
 * welcome grant and a P2MR payment need the Waystone network itself. No fully isolated Waystone node path exists yet.
 *
 * Opt-in only. This file runs in no default run and in no CI job: it is no spec of the harness (its name ends in
 * `.acceptance.ts`, which neither the `chromium` project nor the route-coverage listing of harness specs takes), and
 * playwright.config.ts adds the one project that matches it, `waystone-dev`, only for a run of
 * scripts/waystone-dev-acceptance.mjs. Run it by hand, from a
 * machine that reaches the internet, after the app with this change is deployed to DEV, from the repository root:
 *
 *   npm run e2e:waystone-dev
 *
 * Tier guard: the target is the constant DEV origin; no variable points it elsewhere. The run checks the host after the
 * first load and on every page it checks, and the shared mode right after each registration, before any payment. It
 * creates two fresh wallets of its own and touches no other account.
 *
 * What it leaves: nothing but the result and, once each is confirmed on the chain, the five public transaction IDs (the
 * two welcome grants and the three payments), named in the test's annotations and printed once, for an independent check
 * on the public explorer. The project records no trace, video or screenshot, writes no HTML report, copies no failure
 * prompt, and its output directory (where Playwright may still write a failure's page snapshot) lies in the run's own
 * fresh temporary directory, which the script removes when Playwright ends. No session, key, recovery word or token is read into the
 * test, written or logged; the passkeys live in the virtual authenticators of two browser contexts closed at the end.
 *
 * Until the deployment it is unexecuted; a green run of it is the acceptance, a skipped or absent run proves nothing.
 */

/**
 * The networks of Testnet as DEV's wallet-api offers them: `networks` of GET /v1/wallet/config, read from the answer the
 * deployed app itself loads (newWallet), never assumed. Bitcoin Testnet (Mutinynet) is one of them only where its entry
 * BitcoinMutinynet is true, Waystone only where Waystone is; the run follows the state it finds.
 */
let TESTNET_NETWORKS: string[] = [];

function testnetNetworksOf(config: unknown): string[] {
  const networks = (config as { networks?: Record<string, unknown> } | null)?.networks ?? {};
  return [
    ...(networks.BitcoinMutinynet === true ? ['mutinynet'] : []),
    ...(networks.Waystone === true ? ['waystone'] : []),
  ];
}

const DEV_ORIGIN = 'https://dev-app.dfx.swiss';
const DEV_HOST = 'dev-app.dfx.swiss';

/** The esplora API of the public explorer the wallet links (WAYSTONE_EXPLORER_URL); read only. */
const EXPLORER_API = 'https://waystone.info/api';

/** Blocks on the public test network take minutes; the welcome grant waits for the operator's signer as well. */
const CHAIN_WAIT_MS = 30 * 60_000;

/** The welcome grant (DFXswiss/wallet-api#224, WELCOME_GRANT_SATS). The fee of each payment is read from its review. */
const GRANT_SATS = 10_000;

/**
 * The two first payments, A to B and B to A. wallet-api's fee of a triple payment is its exact vsize at 1 sat/vB
 * (DFXswiss/wallet-api#231: 1670 sats for one input, about 3250 for two), so each wallet keeps two coins of about 4000
 * sats afterwards: enough for the later payment that needs both of them (one sat more than the larger coin, plus the
 * fee of two inputs).
 */
const TO_B_SATS = 4_000;
const TO_A_SATS = 4_000;

const TXID = /^[0-9a-f]{64}$/;

type Wallet = { name: 'A' | 'B'; context: BrowserContext; page: Page };

/** The public transaction IDs the run names at its end, each only once it is confirmed. */
const confirmed: { what: string; txid: string }[] = [];

function optedIn(): void {
  if (process.env.E2E_WAYSTONE_DEV_ACCEPTANCE !== '1') {
    throw new Error('The Waystone DEV acceptance runs only through scripts/waystone-dev-acceptance.mjs.');
  }
}

function onDev(page: Page): void {
  expect(new URL(page.url()).hostname, 'the run stays on the DEV host').toBe(DEV_HOST);
}

/** The Waystone row of the wallet's one asset list. */
function waystoneRow(page: Page): Locator {
  return page.locator('[data-testid="passkey-asset-row"][data-network="waystone"]');
}

/**
 * The rows of Waystone in the common history of Testnet, each a link of its transaction on waystone.info: `kind` is
 * welcomeGrant, received, change or payment; `status` queued or confirmed (rejected for a payment).
 */
async function historyRows(page: Page, kind?: string, status?: string): Promise<Locator> {
  const history = page.getByRole('region', { name: 'History' });
  // The history shows five rows until Show more lists all of them.
  const more = history.getByRole('button', { name: 'Show more', exact: true });
  if (await more.isVisible()) await more.click();
  let selector = '[data-testid="passkey-history-link"][data-network="waystone"]';
  if (kind) selector += `[data-kind="${kind}"]`;
  if (status) selector += `[data-status="${status}"]`;
  return history.locator(selector);
}

/** A primary action of the desk itself (Receive, Send). */
function deskAction(page: Page, name: 'Receive' | 'Send'): Locator {
  return page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name, exact: true });
}

/**
 * Back from a page of the desk to /wallet: the page was opened from the desk, so history leads back to it. The Waystone
 * row opens anew there; this waits until it is ready in the shared mode again.
 */
async function backToDesk(page: Page): Promise<void> {
  await page.goBack();
  await expectDesk(page);
  await expectShared(page);
}

/** On /wallet itself: a Receive or Send page the run left open goes back to the desk. */
async function onHome(page: Page): Promise<void> {
  if (new URL(page.url()).pathname.replace(/\/$/, '') !== '/wallet') await backToDesk(page);
}

/**
 * Settings -> Expert mode -> Testnet, as a visitor does: each choice shows as made only once wallet-api stored it, and
 * the home page then shows the networks of Testnet.
 */
async function enterTestnet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('group', { name: 'Expert mode' }).getByRole('button', { name: 'On', exact: true }).click();
  const network = sheet.getByRole('group', { name: 'Network' });
  await network.getByRole('button', { name: 'Testnet', exact: true }).click({ timeout: 60_000 });
  await expect(network.getByRole('button', { name: 'Testnet', exact: true })).toHaveAttribute('aria-pressed', 'true', {
    timeout: 60_000,
  });
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expectTestnet(page);
}

/**
 * The desk on Testnet: the account's mode as wallet-api stores it. The one asset list names exactly Testnet's networks,
 * the one Testnet notice shows once, and there is no Waystone section of its own.
 */
async function expectTestnet(page: Page): Promise<void> {
  await expect(page.getByTestId('passkey-testnet-notice')).toHaveCount(1, { timeout: 60_000 });
  const rows = page.getByRole('region', { name: 'Your assets' }).getByTestId('passkey-asset-row');
  await expect(rows).toHaveCount(TESTNET_NETWORKS.length);
  expect(await rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-network')))).toEqual(
    TESTNET_NETWORKS,
  );
  await expect(page.getByTestId('waystone')).toHaveCount(0);
}

/**
 * The Network choice of Testnet on Receive (Send has none), where Testnet offers more than one network: it names them in order
 * and Waystone is chosen. Where Waystone is Testnet's only network the page shows no choice and opens it at once.
 */
async function chooseWaystone(page: Page): Promise<void> {
  const network = page.getByRole('group', { name: 'Network' });
  if (TESTNET_NETWORKS.length === 1) {
    await expect(page.getByTestId('passkey-deposit-network')).toHaveText(/^Waystone/, { timeout: 120_000 });
    await expect(network).toHaveCount(0);
    return;
  }
  await expect(network).toBeVisible({ timeout: 120_000 });
  await expect(network.getByRole('button')).toHaveText(['Bitcoin Testnet (Mutinynet)', 'Waystone']);
  await network.getByRole('button', { name: 'Waystone' }).click();
}

/**
 * Brings the wallet's page to the front before it is asked anything: Waystone reads the account only while its page is
 * visible (document.visibilityState), and two wallets run side by side.
 */
async function front(wallet: Wallet): Promise<Page> {
  await wallet.page.bringToFront();
  await expect.poll(() => wallet.page.evaluate(() => document.visibilityState)).toBe('visible');
  await onHome(wallet.page);
  return wallet.page;
}

/** Waystone's row in the shared mode: ready, before anything else is asserted. */
async function expectShared(page: Page): Promise<void> {
  onDev(page);
  await expect(waystoneRow(page)).toHaveAttribute('data-state', 'ready', { timeout: 120_000 });
  // The row names its asset and network as every row does: the asset Bitcoin, Waystone only as its network caption, no
  // promotional subtitle.
  await expect(waystoneRow(page).getByTestId('passkey-asset-name')).toHaveText(/^BitcoinWaystone$/);
}

/** A new wallet on its own device (browser context and virtual authenticator with PRF), registered as a visitor does. */
async function newWallet(browser: Browser, name: 'A' | 'B', run: string): Promise<Wallet> {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  await installPrfAuthenticator(page);
  // The config answer the app loads once the wallet is open: its `networks` name Testnet's networks.
  const config = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/v1/wallet/config'),
    { timeout: 5 * 60_000 },
  );
  await page.goto(`${DEV_ORIGIN}/wallet?lang=en`);
  onDev(page);
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 60_000 });
  await registerWallet(page, `Waystone ${name} ${run}`);
  TESTNET_NETWORKS = testnetNetworksOf(await (await config).json());
  expect(TESTNET_NETWORKS, "DEV's wallet-api offers Waystone").toContain('waystone');
  await enterTestnet(page);
  const wallet: Wallet = { name, context, page };
  await expectShared(await front(wallet));
  return wallet;
}

/** After a reload: the login form or the desk, whichever the page shows, then the desk. */
async function afterReload(page: Page): Promise<void> {
  const login = page.getByText('Log in with your passkey');
  const desk = page.getByRole('button', { name: 'Settings' });
  await expect(login.or(desk).first()).toBeVisible({ timeout: 60_000 });
  if (await login.isVisible()) await loginWallet(page);
  await expectDesk(page);
  onDev(page);
  // Expert mode with Testnet lives on wallet-api, not on the device: the reloaded wallet reads it again.
  await expectTestnet(page);
}

async function confirmedBalance(wallet: Wallet, sats: number): Promise<void> {
  const page = await front(wallet);
  await expect(waystoneRow(page).getByTestId('passkey-asset-balance')).toHaveText(`${sats} sats`, {
    timeout: CHAIN_WAIT_MS,
  });
  await expect(waystoneRow(page)).not.toContainText('not confirmed yet');
}

/**
 * The sats of each confirmed coin of an address, from the public explorer (esplora's UTXOs of the address): the app
 * lists no coins, and the chain is the record the payments are checked against anyway.
 */
async function coinsOf(address: string): Promise<number[]> {
  const response = await fetch(`${EXPLORER_API}/address/${address}/utxo`);
  expect(response.ok, `the explorer lists the coins of ${address}`).toBe(true);
  const utxos = (await response.json()) as { value: number; status?: { confirmed?: boolean } }[];
  return utxos.filter((utxo) => utxo.status?.confirmed === true).map((utxo) => utxo.value);
}

/** The txid of an explorer link of waystone.info (`https://waystone.info/tx/<txid>`). */
async function txidOf(link: Locator): Promise<string> {
  const href = (await link.getAttribute('href')) ?? '';
  const match = /^https:\/\/waystone\.info\/tx\/([0-9a-f]{64})$/.exec(href);
  expect(match, 'an explorer link of waystone.info').not.toBeNull();
  return (match as RegExpExecArray)[1];
}

/**
 * Checks the deposit view of Waystone on the wallet's Receive page (QR code and Copy), goes back to /wallet and returns
 * its address.
 */
async function checkDeposit(page: Page): Promise<string> {
  await expect(page.getByTestId('passkey-deposit-network')).toHaveText(/^Waystone/, { timeout: 120_000 });
  const card = page.getByTestId('passkey-receive-address');
  await expect(card).toHaveAttribute('aria-label', /^bcrt1z[02-9ac-hj-np-z]+$/, { timeout: 120_000 });
  const address = (await card.getAttribute('aria-label')) ?? '';
  await expect(page.getByTestId('passkey-receive-qr').locator('svg, canvas, img').first()).toBeVisible();
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByTestId('passkey-receive-copy-status')).toHaveText('Address copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  await backToDesk(page);
  return address;
}

/**
 * The wallet's Waystone address from the desk's own Receive: Waystone (chooseWaystone), its deposit view, then back to
 * /wallet.
 */
async function receiveAddress(wallet: Wallet): Promise<string> {
  const page = await front(wallet);
  await deskAction(page, 'Receive').click();
  await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
  await chooseWaystone(page);
  return checkDeposit(page);
}

/** The desk's own Send of Testnet, Waystone without a network choice: its steps on the Send page itself (no sheet). */
async function openSend(wallet: Wallet): Promise<Locator> {
  const page = await front(wallet);
  await deskAction(page, 'Send').click();
  await expect(page).toHaveURL(/\/wallet\/send(\?|$)/, { timeout: 30_000 });
  await expect(page.getByTestId('passkey-send-networks')).toHaveAttribute('data-network', 'waystone', {
    timeout: 120_000,
  });
  await expect(page.getByRole('group', { name: 'Network' })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  return page.getByTestId('waystone-send-inline');
}

/** Opens Send on Waystone and enters the destination by hand. */
async function sendTo(wallet: Wallet, destination: string): Promise<Locator> {
  const sheet = await openSend(wallet);
  await sheet.getByRole('button', { name: 'Enter', exact: true }).click({ timeout: 120_000 });
  await sheet.getByRole('textbox', { name: 'Waystone address' }).fill(destination);
  await sheet.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(sheet.getByTestId('waystone-send-destination')).toHaveText(destination);
  return sheet;
}

/** The sats of a review line (`<n> sats`). */
async function satsOf(line: Locator): Promise<number> {
  const match = /^(\d+) sats$/.exec((await line.innerText()).trim());
  expect(match, 'a review line in sats').not.toBeNull();
  return Number((match as RegExpExecArray)[1]);
}

/**
 * The amount step to the review of the payment the package checked: its fee as the device computed it (wallet-api sets
 * it, the package bounds it; DFXswiss/wallet-api#231, DFXswiss/packages#392), its total, and its change where the coins
 * leave no choice (`spendable`: the sats of the coins the payment must take, all of a one-coin wallet or of a payment of
 * all coins). Returns the reviewed fee, which the explorer must then show as the fee on the chain.
 */
async function reviewOf(sheet: Locator, amountSats: number, spendable?: number): Promise<number> {
  await sheet.getByLabel('Amount in sats (at least 1000)').fill(String(amountSats));
  await sheet.getByRole('button', { name: 'Continue', exact: true }).click();
  const review = sheet.getByTestId('waystone-review');
  await expect(review).toBeVisible({ timeout: 60_000 });
  const feeSats = await satsOf(sheet.getByTestId('waystone-review-fee'));
  expect(feeSats, 'the reviewed fee').toBeGreaterThan(0);
  await expect(review).toContainText(`${amountSats + feeSats} sats`);
  if (spendable !== undefined) {
    await expect(sheet.getByTestId('waystone-review-change')).toHaveText(`${spendable - amountSats - feeSats} sats`);
  }
  return feeSats;
}

/**
 * A payment from `from` to `to`, confirmed with the wallet's passkey; returns the txid the wallet confirmed (shown on its
 * result) and the fee it reviewed.
 */
async function pay(
  from: Wallet,
  to: string,
  amountSats: number,
  spendable?: number,
): Promise<{ txid: string; feeSats: number }> {
  const sheet = await sendTo(from, to);
  const feeSats = await reviewOf(sheet, amountSats, spendable);
  await sheet.getByTestId('waystone-confirm').click();
  // The result in the structure of every network's Send: Payment sent, the amount, Waiting for confirmation and the
  // whole transaction ID (also in its title).
  await expect(sheet.getByText('Payment sent', { exact: true })).toBeVisible({ timeout: 120_000 });
  await expect(sheet.getByTestId('passkey-send-done')).toContainText(`${amountSats} sats`);
  const txid = ((await sheet.getByTestId('waystone-sent-txid').getAttribute('title')) ?? '').trim();
  expect(txid).toMatch(TXID);
  // Done leads back to /wallet.
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toHaveCount(0);
  await expectDesk(from.page);
  await expectShared(from.page);
  return { txid, feeSats };
}

/**
 * Waits until the common history lists `txid` as a confirmed payment of Waystone, linked on waystone.info, and records it
 * as a public transaction ID.
 */
async function paymentConfirmed(wallet: Wallet, txid: string, what: string): Promise<void> {
  const page = await front(wallet);
  const row = page.locator(
    `[data-testid="passkey-history-link"][data-network="waystone"][data-kind="payment"][href="https://waystone.info/tx/${txid}"]`,
  );
  await expect(async () => {
    // Lists every row (Show more), then looks for the payment once it is confirmed.
    await historyRows(page);
    await expect(row).toHaveAttribute('data-status', 'confirmed');
  }).toPass({ timeout: CHAIN_WAIT_MS, intervals: [15_000] });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Block');
  expect(await txidOf(row)).toBe(txid);
  confirmed.push({ what, txid });
}

/** The explorer's record of a transaction once it is confirmed in a block. */
async function explorerTx(txid: string): Promise<ExplorerTx> {
  expect(txid).toMatch(TXID);
  let tx: ExplorerTx | undefined;
  await expect
    .poll(
      async () => {
        const response = await fetch(`${EXPLORER_API}/tx/${txid}`);
        if (!response.ok) return false;
        tx = (await response.json()) as ExplorerTx;
        return tx.txid === txid && tx.status?.confirmed === true;
      },
      { timeout: CHAIN_WAIT_MS, intervals: [15_000] },
    )
    .toBe(true);
  return tx as ExplorerTx;
}

/** The confirmed transactions of the explorer that pay `address` from inputs that are none of `own` (the grants). */
async function grantsTo(address: string, own: readonly string[]): Promise<string[]> {
  const response = await fetch(`${EXPLORER_API}/address/${address}/txs`);
  expect(response.ok, `the explorer lists the transactions of ${address}`).toBe(true);
  const txs = (await response.json()) as ExplorerTx[];
  return txs
    .filter((tx) => tx.status?.confirmed === true)
    .filter((tx) => tx.vout.some((output) => output.scriptpubkey_address === address))
    .filter((tx) => !tx.vin.some((input) => own.includes(input.prevout?.scriptpubkey_address ?? '')))
    .map((tx) => tx.txid);
}

/**
 * Checks on the explorer that `txid` is a triple payment of `from` to `to` with exactly the fee the device reviewed, and
 * says what is wrong where it is not.
 */
async function expectTriplePayment(
  txid: string,
  payment: { from: string; to: string; amountSats: number; feeSats: number; inputs?: number },
): Promise<void> {
  const tx = await explorerTx(txid);
  expect(triplePaymentProblems(tx, payment), `the explorer's record of ${txid}`).toEqual([]);
}

test.describe.configure({ mode: 'serial' });

test.describe('Waystone on DEV: two wallets on the official public test network of waystone.info', () => {
  let a: Wallet;
  let b: Wallet;
  let addressA: string;
  let addressB: string;
  // The fees the devices reviewed for the first two payments, as the chain then shows them.
  let feeAtoB = 0;
  let feeBtoA = 0;
  // The confirmed balances after the first two payments: the grant, less what each sent and its fee, plus what it got.
  const balanceA = () => GRANT_SATS - TO_B_SATS - feeAtoB + TO_A_SATS;
  const balanceB = () => GRANT_SATS + TO_B_SATS - TO_A_SATS - feeBtoA;

  test.beforeAll(() => {
    optedIn();
  });

  test.afterAll(async () => {
    await a?.context.close();
    await b?.context.close();
    // Only public transaction IDs, each confirmed on the chain, for an independent check on the explorer.
    for (const { what, txid } of confirmed) {
      test.info().annotations.push({ type: `waystone ${what}`, description: txid });
    }
    if (confirmed.length > 0) console.log(confirmed.map(({ what, txid }) => `${what}: ${txid}`).join('\n'));
  });

  test('two new wallets open /wallet in the shared mode and each gets its welcome grant once, on the chain', async ({
    browser,
  }) => {
    test.setTimeout(CHAIN_WAIT_MS + 10 * 60_000);
    const run = Date.now().toString(36);
    a = await newWallet(browser, 'A', run);
    b = await newWallet(browser, 'B', run);
    addressA = await receiveAddress(a);
    addressB = await receiveAddress(b);
    expect(addressA).not.toBe(addressB);

    for (const wallet of [a, b]) {
      // The grant is wallet-api's state; the balance counts its coin only once it is confirmed on the chain. In the
      // common history it is one row of Waystone (pending until it is an incoming output of the address), never retired
      // for a fresh wallet (a retired grant shows a row with its sentence, no amount and no link).
      const page = await front(wallet);
      await confirmedBalance(wallet, GRANT_SATS);
      await expect(async () => {
        await expect(await historyRows(page, 'welcomeGrant', 'confirmed')).toHaveCount(1);
      }).toPass({ timeout: CHAIN_WAIT_MS, intervals: [15_000] });
      const incoming = await historyRows(page, 'welcomeGrant');
      await expect(incoming).toHaveCount(1);
      await expect(incoming).toContainText('Starting test coins');
      await expect(incoming).toContainText('Block');
      await expect(incoming).toContainText('+10000 sats');
      const grantTxid = await txidOf(incoming);
      // The wallet's one coin is that grant, on the chain.
      const address = wallet === a ? addressA : addressB;
      expect(await coinsOf(address)).toEqual([GRANT_SATS]);
      confirmed.push({ what: `welcome grant ${wallet.name}`, txid: grantTxid });

      // The chain's record: one grant of 10000 sats from the operator to the fresh triple address, and no other.
      expect(grantProblems(await explorerTx(grantTxid), address, GRANT_SATS)).toEqual([]);
      expect(await grantsTo(address, [addressA, addressB])).toEqual([grantTxid]);
    }
  });

  test('a reload keeps the stable address, the balance and the one grant; Receive shows it again', async () => {
    for (const [wallet, address] of [
      [a, addressA],
      [b, addressB],
    ] as const) {
      const page = await front(wallet);
      await page.reload();
      await afterReload(page);
      await expectShared(page);
      await confirmedBalance(wallet, GRANT_SATS);
      expect(await receiveAddress(wallet)).toBe(address);
      // Back on /wallet Waystone opens anew (three calls to DEV): wait for the shared mode and the confirmed balance
      // before the history is counted. Turning Testnet off and on again pays no second grant (one per account).
      await expectShared(page);
      await confirmedBalance(wallet, GRANT_SATS);
      await expect(await historyRows(page, 'welcomeGrant')).toHaveCount(1);
    }
  });

  test('A pays B 4000 sats, B pays A 4000, each from the Send page, a triple spend with its reviewed fee', async () => {
    test.setTimeout(3 * CHAIN_WAIT_MS);
    // A holds one coin, its grant: the payment takes it, and the change is the rest after the reviewed fee.
    const toB = await pay(a, addressB, TO_B_SATS, GRANT_SATS);
    feeAtoB = toB.feeSats;
    await paymentConfirmed(a, toB.txid, 'payment A to B');
    await expectTriplePayment(toB.txid, {
      from: addressA,
      to: addressB,
      amountSats: TO_B_SATS,
      feeSats: feeAtoB,
      inputs: 1,
    });
    await confirmedBalance(a, GRANT_SATS - TO_B_SATS - feeAtoB);
    await confirmedBalance(b, GRANT_SATS + TO_B_SATS);
    const receivedByB = await historyRows(b.page, 'received');
    await expect(receivedByB).toHaveCount(1);
    expect(await txidOf(receivedByB)).toBe(toB.txid);

    // B holds two coins (10000 and 4000); wallet-api picks the largest first (DFXswiss/wallet-api#224), so the 10000
    // coin pays 4000 and the fee, and the rest comes back.
    const toA = await pay(b, addressA, TO_A_SATS, GRANT_SATS);
    feeBtoA = toA.feeSats;
    await paymentConfirmed(b, toA.txid, 'payment B to A');
    await expectTriplePayment(toA.txid, {
      from: addressB,
      to: addressA,
      amountSats: TO_A_SATS,
      feeSats: feeBtoA,
      inputs: 1,
    });
    await confirmedBalance(b, balanceB());
    await confirmedBalance(a, balanceA());

    // History: what reached each address stays listed after it was spent.
    const receivedByA = await historyRows(await front(a), 'received');
    await expect(receivedByA).toHaveCount(1);
    expect(await txidOf(receivedByA)).toBe(toA.txid);
    await expect(await historyRows(a.page, 'change')).toHaveCount(1);
    await expect(await historyRows(await front(b), 'welcomeGrant')).toHaveCount(1);
  });

  test('refuses an address of another network and an amount above the balance, and sends nothing', async () => {
    const sheet = await openSend(a);
    const page = a.page;
    await sheet.getByRole('button', { name: 'Enter', exact: true }).click({ timeout: 120_000 });
    await sheet.getByRole('textbox', { name: 'Waystone address' }).fill('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq');
    await expect(sheet.getByTestId('passkey-send-address-error')).toHaveText('This is no Waystone address (bcrt1z…).');
    await expect(sheet.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
    await backToDesk(page);

    const amountStep = await sendTo(a, addressB);
    await amountStep.getByLabel('Amount in sats (at least 1000)').fill('50000');
    await amountStep.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(amountStep.getByRole('alert')).toHaveText('The balance is too low for this amount and the fee.', {
      timeout: 60_000,
    });
    await backToDesk(page);
    await confirmedBalance(a, balanceA());
  });

  test('a cancelled review signs nothing and says how long its coins stay reserved', async () => {
    // One sat more than A's larger coin: the payment needs both of A's coins (its change and B's 4000), so the retry
    // below can only find them reserved and can never send.
    const coins = await coinsOf(addressA);
    expect(coins).toHaveLength(2);
    const sheet = await sendTo(a, addressB);
    await reviewOf(sheet, Math.max(...coins) + 1, balanceA());
    await sheet.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(sheet.getByRole('alert')).toHaveText(
      'The payment was not confirmed. Nothing was sent. Its coins stay reserved for up to 10 minutes.',
    );
    // The reserved coins: a new payment at once is refused with the same explanation, and nothing was sent.
    await sheet.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(sheet.getByRole('alert')).toHaveText(
      'Coins of this wallet are held by a payment that is prepared (for up to 10 minutes) or waiting for its block. Nothing was sent. Please try again later.',
      { timeout: 60_000 },
    );
    await backToDesk(a.page);
    await confirmedBalance(a, balanceA());
    await confirmedBalance(b, balanceB());
    await front(a);
    await expect(await historyRows(a.page, 'payment')).toHaveCount(1);
  });

  test('B pays A with both its coins: two inputs, each with its own triple witness, and the change back to B', async () => {
    test.setTimeout(CHAIN_WAIT_MS + 10 * 60_000);
    // B holds its change and A's 4000: one sat more than the larger coin needs both.
    const coins = await coinsOf(addressB);
    expect(coins).toHaveLength(2);
    const amountSats = Math.max(...coins) + 1;
    const both = await pay(b, addressA, amountSats, balanceB());
    await paymentConfirmed(b, both.txid, 'payment B to A with two inputs');
    await expectTriplePayment(both.txid, {
      from: addressB,
      to: addressA,
      amountSats,
      feeSats: both.feeSats,
      inputs: 2,
    });
    const before = { a: balanceA(), b: balanceB() };
    await confirmedBalance(b, before.b - amountSats - both.feeSats);
    await confirmedBalance(a, before.a + amountSats);
  });

  test('after a reload of both wallets each address still holds exactly one grant, on the chain and in the wallet', async () => {
    for (const [wallet, address] of [
      [a, addressA],
      [b, addressB],
    ] as const) {
      const page = await front(wallet);
      await page.reload();
      await afterReload(page);
      await expectShared(page);
      expect(await receiveAddress(wallet)).toBe(address);
      await expect(await historyRows(page, 'welcomeGrant')).toHaveCount(1);
      expect(await grantsTo(address, [addressA, addressB])).toHaveLength(1);
    }
  });
});
