import { randomBytes } from 'crypto';
import { expect, test, type Locator, type Page, type Response } from '@playwright/test';
import { withDescriptorChecksum } from './bip84';
import { installBitBox02Hid } from './bitbox02-hid';
import type { BitBox02Relay } from './bitbox02-relay';
import type { Screen } from './bitbox02-screens';
import { Display, simulator, type SimulatorName } from './bitbox02-simulators';
import { emailLoginOn } from './email-login';
import { allowHostedNames, ensureLocalBuildPage } from './hosted-wallet';
import {
  btcOf,
  createWallet,
  ENV,
  fillAmount,
  followAppSwitch,
  listValue,
  outbox,
  passwordWalletOn,
  preparedPayments,
  reviewFeeSats,
  WALLET_PASSWORD,
  walletApiFeatureOn,
  type Outbox,
  type Prepared,
} from './passkey-send-flow';
import {
  closeReopenedSettings,
  expectDesk,
  expectNoSettingsEntry,
  glassOn,
  openSettingsGroup,
  SEND_RECIPIENT_LABEL,
  sendAmountStep,
  sendContinue,
  walletPage,
  type VirtualPasskeyDevice,
} from './passkey-wallet';
import {
  bitcoinRpc,
  blockCount,
  FUNDING_WALLET,
  mempoolTxids,
  mineBlocks,
  payTo,
  receivedSats,
  SATS_PER_BTC,
} from './regtest';
import { expectUnknownPage, recordRequests } from './switch-off';
import { waitFor, waitForChainTip } from './wallet-api';
import { refusePromptBeforeClick } from '../passkey-virtual-authenticator';

/**
 * A device account of /wallet/hardware: one BitBox02 (a firmware simulator, fixtures/bitbox02-simulators.ts) beside an
 * open wallet, on the isolated loc build (http://localhost:3005) against wallet-api of DEV's profile, the only one of
 * the harness that has `walletManagement` and `hardwareWallets` on. Used by hardware-wallet.spec.ts,
 * hardware-account.spec.ts and hardware-account-send.spec.ts.
 *
 * A case follows the app switch and both features of wallet-api, and the two fields of the wallet list the page follows
 * (`receive`, `device`). Where wallet-api carries neither, `addAccount` proves that the page then is the page without the
 * functions behind them (PW-OFF-014), and the case ends there.
 *
 * The node is the judge of every address, balance and payment: NodeAccount watches the same descriptor in Bitcoin Core.
 * All cases of a run share the simulators and so their accounts; a case reads the node for what it expects next and
 * assumes no index and no balance.
 */

/** How the wallet beside the device was opened. Every flow runs with the first two, every send also with the third. */
export type Session = 'prf' | 'password' | 'email';
export const SESSIONS: readonly Session[] = ['prf', 'password'];
export const SEND_SESSIONS: readonly Session[] = ['prf', 'password', 'email'];

export const NOT_AVAILABLE = 'Hardware wallets are not available for this wallet right now.';
export const OFFLINE = 'Your own-key wallets are not available offline.';
export const FOREIGN_DEVICE = 'This BitBox02 does not belong to this account.';
export const DEVICE_FAILED = 'The device did not answer. Unlock it, open the Bitcoin app and try again.';
export const SIGN_CHECK_REFUSED = 'This payment can no longer be signed. Nothing was sent. Please start it again.';
export const PAYMENT_EXPIRED = 'This payment has expired. Nothing was sent. Please start it again.';
export const PROOF_REQUIRED = 'This wallet is not confirmed for this account. Confirm it with its key to send.';
export const PAYMENT_PENDING = 'A payment of this wallet is not final yet. Please try again later.';
export const ADDRESS_MOVED = 'The previous address was used. This is your new address.';
export const ONLY_DEVICE_PROVES = 'Only the check on the device of this account proves this address.';
export const SCANNING = 'This account has no address yet. Try again in a moment.';

/** The confirmation of a payment lives this long on the stacks (WALLET_CONFIRMATION_LIFETIME_SECONDS, compose.yml). */
export const CONFIRMATION_LIFETIME_MS = 60_000;
/** The request of a key proof lives this long (WALLET_KEY_PROOF_LIFETIME_SECONDS, compose.yml). */
export const PROOF_LIFETIME_MS = 120_000;

/**
 * The name of the button that connects a device over USB. The glass design shows "USB" and names the device in it;
 * without a device this answers the name of any of them, for the page before one is chosen.
 */
export function connectWithUsb(device?: string): string | RegExp {
  if (!glassOn()) return 'Connect with USB';
  return device ? `Connect ${device} with USB` : /^Connect .+ with USB$/;
}

export const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const withoutSpaces = (text: string): string => text.replace(/\s/g, '');
/** The amount of a screen, for example `0.01000000 RBTC`, in sats. */
const screenSats = (amount: string): number => Math.round(Number.parseFloat(amount) * SATS_PER_BTC);
/** The texts of the prompts among `screens`. */
export const prompts = (screens: Screen[]): string[] =>
  screens.filter(({ type }) => type === 'confirm').map(({ fields }) => fields.BODY);

/** The answer of wallet-api to a registration, as far as the cases read it. */
export interface RegisteredWallet {
  id: string;
  descriptor: string;
  receive?: { index: number; address: string } | null;
  receiveMissing?: string | null;
  device?: { bound: boolean };
}

/** The account of a descriptor `…/<0;1>/*` as Bitcoin Core knows it: a watch-only wallet with public keys alone. */
export class NodeAccount {
  /** Above every index a run of the suite reaches in one account. */
  private static readonly RANGE = 600;

  private constructor(
    private readonly wallet: string,
    private readonly chains: readonly [string[], string[]],
  ) {}

  static async watch(descriptor: string): Promise<NodeAccount> {
    const [body] = descriptor.split('#');
    const ofChain = (chain: string) => withDescriptorChecksum(body.replace(/<0;1>|\{0,1\}/, chain));
    const range = [0, NodeAccount.RANGE];
    const [receive, change] = await Promise.all(
      ['0', '1'].map((chain) => bitcoinRpc<string[]>('deriveaddresses', [ofChain(chain), range])),
    );
    const wallet = `e2e-device-${randomBytes(4).toString('hex')}`;
    // No private keys, blank. A payment still in the mempool is read with a block of its own.
    await bitcoinRpc('createwallet', [wallet, true, true]);
    await mineBlocks();
    const imported = await bitcoinRpc<{ success: boolean; error?: { message: string } }[]>(
      'importdescriptors',
      [['0', '1'].map((chain) => ({ desc: ofChain(chain), timestamp: 0, range }))],
      wallet,
    );
    expect(imported, 'the node watches both chains of the account').toEqual([
      expect.objectContaining({ success: true }),
      expect.objectContaining({ success: true }),
    ]);
    return new NodeAccount(wallet, [receive, change]);
  }

  address(chain: 0 | 1, index: number): string {
    return this.chains[chain][index];
  }

  isChange(address: string): boolean {
    return this.chains[1].includes(address);
  }

  /** The index after the highest receive address a transaction of the chain or the mempool pays. */
  async nextIndex(): Promise<number> {
    const [entries, pool] = await Promise.all([
      bitcoinRpc<{ address?: string; category: string; confirmations: number; txid: string }[]>(
        'listtransactions',
        ['*', 100_000, 0],
        this.wallet,
      ),
      mempoolTxids(),
    ]);
    const paid = new Set(
      entries
        .filter(({ confirmations, txid }) => confirmations > 0 || pool.includes(txid))
        .filter(({ category }) => category === 'receive')
        .map(({ address }) => address),
    );
    return this.chains[0].reduce((next, address, index) => (paid.has(address) ? index + 1 : next), 0);
  }

  /** The transactions of the account on the node. */
  async transactions(): Promise<number> {
    const entries = await bitcoinRpc<{ txid: string }[]>('listtransactions', ['*', 100_000, 0], this.wallet);
    return new Set(entries.map(({ txid }) => txid)).size;
  }

  async nextAddress(): Promise<string> {
    return this.address(0, await this.nextIndex());
  }

  /** Everything the account holds, unconfirmed payments included. */
  async balance(): Promise<number> {
    const { mine } = await bitcoinRpc<{ mine: Record<'trusted' | 'untrusted_pending' | 'immature', number> }>(
      'getbalances',
      [],
      this.wallet,
    );
    return Math.round((mine.trusted + mine.untrusted_pending + mine.immature) * SATS_PER_BTC);
  }
}

/** The outputs of a transaction on the node. */
async function outputs(txid: string): Promise<{ address: string; sats: number }[]> {
  const { vout } = await bitcoinRpc<{ vout: { value: number; scriptPubKey: { address: string } }[] }>(
    'getrawtransaction',
    [txid, 1],
  );
  return vout.map(({ value, scriptPubKey }) => ({
    address: scriptPubKey.address,
    sats: Math.round(value * SATS_PER_BTC),
  }));
}

/** Mines a block and waits until the sync service of wallet-api read it. */
export async function mine(): Promise<void> {
  await mineBlocks();
  await waitForChainTip(await blockCount(), 60_000, ENV);
}

/** Pays each of `addresses` `sats` in one transaction of the funding wallet. */
export async function payMany(addresses: string[], sats: number): Promise<string> {
  const amounts = Object.fromEntries(addresses.map((address) => [address, sats / SATS_PER_BTC]));
  return bitcoinRpc<string>('sendmany', ['', amounts], FUNDING_WALLET);
}

/** Replaces an unconfirmed payment of the funding wallet by one that pays `sats` to `elsewhere` instead. */
export async function replacePayment(txid: string, elsewhere: string, sats: number): Promise<string> {
  const replaced = await bitcoinRpc<{ txid: string }>(
    'bumpfee',
    [txid, { fee_rate: 60, outputs: [{ [elsewhere]: sats / SATS_PER_BTC }] }],
    FUNDING_WALLET,
  );
  return replaced.txid;
}

/** The wallet of an e-mail address and a password on the isolated loc build, as a visitor creates it. */
async function createEmailWallet(page: Page): Promise<{ accountId: string; origin: string }> {
  await allowHostedNames(page);
  // The prompt /wallet opens by itself is refused; the choice it rests on offers the e-mail sign-in.
  await refusePromptBeforeClick(page);
  const origin = await ensureLocalBuildPage(ENV);
  await page.goto(`${origin}/wallet?lang=en`);
  await page.getByRole('button', { name: 'Use e-mail and password' }).click({ timeout: 30_000 });
  // The glass design keeps the button of the choice behind the e-mail sheet: the one of the sheet is the last.
  await page.getByRole('button', { name: 'Create a new wallet' }).last().click();
  await page.getByLabel('E-mail address').fill(`e2e-device-${randomBytes(6).toString('hex')}@example.com`);
  await page.getByLabel('Password', { exact: true }).fill(WALLET_PASSWORD);
  await page.getByLabel('Confirm password').fill(WALLET_PASSWORD);
  await page.getByLabel('Wallet name').fill('E2E device account');
  const registered = page.waitForResponse((response) => response.url().endsWith('/v1/wallet/email/register'));
  await page.getByRole('button', { name: 'Create wallet' }).click();
  const answer = await registered;
  expect(answer.status()).toBeLessThan(300);
  const { accountId } = (await answer.json()) as { accountId: string };
  await expectDesk(page);
  return { accountId, origin };
}

const isRegistration = (response: Response): boolean =>
  response.request().method() === 'POST' && new URL(response.url()).pathname === '/v1/wallet/wallets/xpub';

/** What a payment showed and did. */
export interface SentPayment {
  txid: string;
  recipient: string;
  amount: number;
  fee: number;
  change: string | undefined;
}

/** An open wallet on /wallet/hardware, with one USB cable for a BitBox02. */
export class DeviceDesk {
  /** Every request of the page to the wallet routes, as `METHOD /path`. */
  readonly requests: string[];
  /** The payments of the wallet account that went out, all of this page. */
  private submitted = 0;

  private constructor(
    readonly page: Page,
    readonly relay: BitBox02Relay,
    readonly session: Session,
    readonly accountId: string,
    readonly origin: string,
    readonly passkey: VirtualPasskeyDevice | undefined,
  ) {
    this.requests = recordRequests(page, ['/v1/wallet/wallets']);
  }

  /**
   * A new wallet of `session` on its page /wallet/hardware. Undefined where a switch the case needs is off, after the
   * proof that the function is unreachable then; the case ends there. With `clock` the page runs on a clock the test can
   * move (`lock`).
   */
  static async open(page: Page, session: Session, options: { clock?: boolean } = {}): Promise<DeviceDesk | undefined> {
    if (session === 'password' && !(await passwordWalletOn(page))) return undefined;
    if (session === 'email' && !(await emailLoginOn(page, ENV))) return undefined;
    const relay = await installBitBox02Hid(page);
    if (options.clock) await page.clock.install();
    const wallet =
      session === 'email'
        ? { ...(await createEmailWallet(page)), device: undefined }
        : await createWallet(page, `E2E device account ${session}`, session);
    const desk = new DeviceDesk(page, relay, session, wallet.accountId, wallet.origin, wallet.device);
    const app = followAppSwitch('hardwareWallets');
    const management = await walletApiFeatureOn('walletManagement');
    if (!app) {
      await expectNoSettingsEntry(page, [/^Hardware wallets/]);
      await expectUnknownPage(page, wallet.origin, '/wallet/hardware');
      expect(desk.requests).toEqual([]);
      return undefined;
    }
    await desk.openPage();
    if (!management) {
      await desk.expectNotAvailable();
      return undefined;
    }
    await expect(page.getByRole('group', { name: 'Devices' })).toBeVisible({ timeout: 30_000 });
    return desk;
  }

  /** Settings › Security › Hardware wallets. */
  async openPage(): Promise<void> {
    await this.page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(this.page, 'Security');
    await this.page.getByRole('button', { name: /^Hardware wallets/ }).click();
    await expect(this.page).toHaveURL(/\/wallet\/hardware(\?|$)/);
    await expect(this.page.getByRole('heading', { level: 1, name: 'Hardware wallets' })).toBeVisible({
      timeout: 30_000,
    });
  }

  /** PW-OFF-012: without `walletManagement` the page says so, offers no device and asks the wallet routes for nothing. */
  async expectNotAvailable(): Promise<void> {
    await expect(this.page.getByText(NOT_AVAILABLE)).toBeVisible({ timeout: 30_000 });
    await expect(this.page.getByRole('group', { name: 'Devices' })).toHaveCount(0);
    await expect(this.page.getByRole('alert')).toHaveCount(0);
    expect(this.requests, 'requests to the wallet routes').toEqual([]);
  }

  /** Chooses a device; answers its guide, which holds the connect button and what comes of it. */
  async choose(device: 'Ledger' | 'Trezor' | 'BitBox02'): Promise<Locator> {
    await this.page.getByRole('group', { name: 'Devices' }).getByRole('button', { name: device, exact: true }).click();
    const guide = this.page.getByRole('region', { name: `Connect your ${device}` });
    await expect(guide.getByRole('button', { name: connectWithUsb(device) })).toBeVisible();
    return guide;
  }

  /** Connects a device with the button of its guide; answers the wallet wallet-api registers for its account key. */
  async register(device: 'Trezor' | 'BitBox02'): Promise<RegisteredWallet> {
    const guide = await this.choose(device);
    const answered = this.page.waitForResponse(isRegistration, { timeout: 60_000 });
    await guide.getByRole('button', { name: connectWithUsb(device) }).click();
    const answer = await answered;
    expect(answer.ok(), `wallet-api registers the account of the ${device}`).toBe(true);
    const wallet = (await answer.json()) as RegisteredWallet;
    await expect(this.account(wallet)).toBeVisible({ timeout: 30_000 });
    return wallet;
  }

  /** Moves the cable to `name`. */
  plugIn(name: SimulatorName): Display {
    const display = new Display(name);
    this.relay.plugIn(simulator(name));
    return display;
  }

  /** Holds the next request of the page at the device from the request for a key proof on. */
  async holdProof(): Promise<void> {
    await this.page.route(
      (url) => url.pathname.endsWith('/device/challenge'),
      async (route) => {
        this.relay.hold();
        await route.continue();
      },
      { times: 1 },
    );
  }

  /**
   * Connects the BitBox02 `name`: the page registers its account and, unless the proof is held, binds it with the key
   * proof the device shows. Undefined where the wallet-api of the run carries no `device` or no `receive`, after the
   * proof of PW-OFF-014; the case ends there. `node` is the account where the case watches it already.
   */
  async addAccount(
    name: SimulatorName,
    options: { hold?: boolean; node?: NodeAccount } = {},
  ): Promise<{ wallet: RegisteredWallet; node: NodeAccount; display: Display } | undefined> {
    const deviceFeature = await walletApiFeatureOn('hardwareWallets');
    const display = this.plugIn(name);
    if (options.hold) await this.holdProof();
    const wallet = await this.register('BitBox02');
    const node = options.node ?? (await NodeAccount.watch(wallet.descriptor));
    const [receive, device] = [wallet.receive !== undefined, wallet.device !== undefined];
    for (const [field, carried] of Object.entries({ receive, device })) {
      test
        .info()
        .annotations.push({ type: 'switch', description: `wallet-api:wallets.${field}=${carried ? 'on' : 'off'}` });
    }
    if (!deviceFeature || !receive || !device) {
      await this.expectWithoutSignals(node, receive);
      return undefined;
    }
    if (options.hold) await this.relay.requestHeld();
    else await this.expectBound();
    return { wallet, node, display };
  }

  /**
   * PW-OFF-014 (and PW-OFF-013): the page of an account whose wallet carries no `device` or no `receive`. It offers no
   * proof and no send, shows no error and asks no route of these functions; without `receive` the first address of the
   * account shows.
   */
  private async expectWithoutSignals(node: NodeAccount, receive: boolean): Promise<void> {
    const { page } = this;
    await expect(page.getByRole('button', { name: 'Confirm with your BitBox02' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    await this.openReceive();
    await this.expectScannedAddress(receive ? await node.nextAddress() : node.address(0, 0));
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(this.requests.filter((request) => request.includes('/device'))).toEqual([]);
  }

  /** The open view of an account. */
  account({ id }: Pick<RegisteredWallet, 'id'>): Locator {
    return this.page.locator(`div[data-hardware-account="${id}"]`);
  }

  /** The row of an account in the list. */
  row({ id }: Pick<RegisteredWallet, 'id'>): Locator {
    return this.page.locator(`button[data-hardware-account="${id}"]`);
  }

  async openAccount(wallet: Pick<RegisteredWallet, 'id'>): Promise<void> {
    await this.row(wallet).click({ timeout: 60_000 });
    await expect(this.account(wallet)).toBeVisible();
  }

  /** The key is confirmed for this wallet account: the account can send, and the confirmation is no longer offered. */
  async expectBound(): Promise<void> {
    await expect(this.page.getByRole('button', { name: 'Send', exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(this.page.getByRole('button', { name: 'Confirm with your BitBox02' })).toHaveCount(0);
  }

  async expectWatchOnly(): Promise<void> {
    await expect(this.page.getByRole('button', { name: 'Receive', exact: true })).toBeVisible();
    await expect(this.page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
  }

  async back(): Promise<void> {
    await this.page.getByRole('button', { name: 'Back', exact: true }).first().click();
  }

  /** Back from the device selection to the desk: the glass design opens the settings again, which are closed. */
  async leave(): Promise<void> {
    await this.back();
    await closeReopenedSettings(this.page);
    await expectDesk(this.page);
  }

  async openReceive(): Promise<void> {
    await this.page.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(this.page.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible();
  }

  /** Leaves the open Receive view and opens it again, which asks wallet-api for the address. */
  async reopenReceive(): Promise<void> {
    await this.back();
    await this.openReceive();
  }

  /** Waits for the address without a reload of the page. */
  async expectAddress(address: string, timeout = 120_000): Promise<void> {
    await expect(this.page.getByTestId('passkey-receive-address')).toHaveAttribute('aria-label', address, { timeout });
  }

  /**
   * The first scan of the account has ended: the open Receive view shows `address`. The view reads nothing by itself while
   * wallet-api scans, so the visitor opens Receive again until then, also where the run has no live updates.
   */
  async expectScannedAddress(address: string): Promise<void> {
    await expect(async () => {
      await this.reopenReceive();
      await this.expectAddress(address, 5_000);
    }).toPass({ timeout: 240_000 });
  }

  /** The same with the address the node expects. */
  async expectScannedHere(node: NodeAccount): Promise<void> {
    await this.expectScannedAddress(await node.nextAddress());
  }

  /** The same from the open account, and back to it. */
  async expectScanned(node: NodeAccount): Promise<void> {
    await this.openReceive();
    await this.expectScannedHere(node);
    await this.back();
  }

  /** Whether the wallet list carries `receive`, as the page reads it when the open Receive view is opened again. */
  async listsReceive(): Promise<boolean> {
    const listed = this.page.waitForResponse(
      (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/v1/wallet/wallets',
    );
    await this.reopenReceive();
    const { items } = (await (await listed).json()) as { items: RegisteredWallet[] };
    return items.every(({ receive }) => receive !== undefined);
  }

  /** «Check on BitBox02» on the open Receive view: the device shows `address`, and the notice goes. */
  async checkOnDevice(address: string, display: Display): Promise<void> {
    const { page } = this;
    await display.shown();
    await expect(page.getByText(ONLY_DEVICE_PROVES)).toBeVisible();
    await page.getByRole('button', { name: 'Check on BitBox02' }).click();
    await expect(page.getByText('The device shows the same address.')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(ONLY_DEVICE_PROVES)).toHaveCount(0);
    expect(prompts(await display.shown()).map(withoutSpaces)).toContain(address);
  }

  /** The balance of the open account is the one the node has. */
  async expectBalance(node: NodeAccount): Promise<void> {
    await expect(this.page.getByTestId('hardware-balance')).toHaveText(`${btcOf(await node.balance())} BTC`, {
      timeout: 120_000,
    });
  }

  /** The rows of the history of the open account, all of them. */
  async historyRows(): Promise<Locator> {
    const history = this.page.getByRole('region', { name: 'History' });
    const rows = history.locator('[data-testid="passkey-history-row"], [data-testid="passkey-history-link"]');
    await expect(rows.first()).toBeVisible({ timeout: 60_000 });
    const more = history.getByRole('button', { name: 'Show more' });
    if (await more.isVisible()) await more.click();
    return rows;
  }

  /** «Remove wallet» of the open account, confirmed. */
  async remove(): Promise<void> {
    await this.page.getByRole('button', { name: 'Remove wallet' }).click();
    await this.page.getByRole('button', { name: 'Remove', exact: true }).click();
  }

  /** Pays the next address of the account with one confirmation and waits until the open account shows it. */
  async fund(node: NodeAccount, sats: number): Promise<void> {
    await payTo(await node.nextAddress(), sats);
    await mine();
    await this.expectBalance(node);
  }

  /**
   * Enters the recipient and the amount on the Send view, which this opens where the account is shown. In the glass
   * design it opens on one form with both; without it on the camera, whose sheet takes the address.
   */
  async enterPayment(recipient: string, amount: number | 'max'): Promise<void> {
    const { page } = this;
    const send = page.getByRole('button', { name: 'Send', exact: true });
    const step = sendAmountStep(page);
    const enter = page.getByRole('button', { name: 'Enter', exact: true });
    await expect(send.or(glassOn() ? step : enter)).toBeVisible({ timeout: 30_000 });
    if (await send.isVisible()) await send.click();
    // A device account pays on the chain only, so the field takes a Bitcoin address whatever wallet-api's families are.
    const address = { name: SEND_RECIPIENT_LABEL.bitcoin, exact: true };
    if (glassOn()) {
      await step.getByRole('textbox', address).fill(recipient);
      await expect(step.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', recipient);
    } else {
      await walletPage(page, 'Send').getByRole('button', { name: 'Enter', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Enter address' });
      await dialog.getByRole('textbox', address).fill(recipient);
      await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
    }
    await expect(step).toBeVisible({ timeout: 30_000 });
    if (amount === 'max') await step.getByRole('button', { name: 'Send everything' }).click();
    else await fillAmount(step, amount);
  }

  /** Continue of the amount step: the page connects the device where it holds none, and has the payment prepared. */
  async continuePayment(): Promise<void> {
    await sendContinue(sendAmountStep(this.page)).click();
  }

  /** The prepared review; while wallet-api still reads the coins of a payment, the visitor tries again. */
  async review(): Promise<Locator> {
    const { page } = this;
    const review = page.getByTestId('passkey-send-review');
    const confirm = review.getByRole('button', { name: 'Confirm and send' });
    const refused = page.getByTestId('passkey-send-review-error');
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await expect(confirm.or(refused)).toBeVisible({ timeout: 60_000 });
      if (await confirm.isVisible()) return review;
      await expect(refused).toContainText('still being synchronised');
      await pause(3_000);
      await page.getByRole('button', { name: 'Try again' }).click();
    }
    throw new Error('wallet-api still reads the account after 30 tries');
  }

  async prepare(recipient: string, amount: number | 'max'): Promise<Locator> {
    await this.enterPayment(recipient, amount);
    await this.continuePayment();
    return this.review();
  }

  /** The payment prepared last, as wallet-api keeps it. */
  async prepared(): Promise<Prepared> {
    const payment = (await preparedPayments(this.accountId)).at(-1);
    if (!payment) throw new Error('wallet-api holds no prepared payment of the account');
    return payment;
  }

  /** The password prompt of an e-mail session. */
  get prompt(): Locator {
    return this.page.getByRole('dialog', { name: 'Confirm the payment' });
  }

  async enterPassword(): Promise<void> {
    await expect(this.prompt).toBeVisible({ timeout: 90_000 });
    await this.prompt.getByLabel('Password', { exact: true }).fill(WALLET_PASSWORD);
    await this.prompt.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(this.prompt).toBeHidden({ timeout: 60_000 });
  }

  /** Whether wallet-api of the run asks for the confirmation of a payment. */
  confirmationOn(): Promise<boolean> {
    return walletApiFeatureOn('transactionPasskeyConfirmation');
  }

  /**
   * «Confirm and send» with the confirmation of the session: the passkey, which the virtual authenticator answers by
   * itself, or the password of an e-mail account; no prompt where wallet-api has the confirmation off. The payment is at
   * the device then.
   */
  async confirm(review: Locator): Promise<void> {
    const on = await this.confirmationOn();
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    if (this.session === 'email' && on) await this.enterPassword();
  }

  /** Confirms the payment on the page and keeps it at the device, which shows nothing until the relay passes it on. */
  async confirmHeld(review: Locator): Promise<Prepared> {
    const payment = await this.prepared();
    this.relay.hold();
    await this.confirm(review);
    await this.relay.requestHeld();
    await expect(this.page.getByTestId('hardware-send-device')).toBeVisible();
    return payment;
  }

  /** «Payment sent»: the payment as wallet-api keeps it and the node has it. */
  private async sent(recipient: string): Promise<SentPayment> {
    const before = this.submitted;
    this.submitted += 1;
    const done = this.page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 90_000 });
    const rows = await waitFor(
      'the payment of the device account to be broadcast',
      () => outbox(this.accountId),
      (list) => list.length === before + 1 && list[before].status === 'broadcast',
    );
    const { txid, amount, fee, destination }: Outbox = rows[before];
    expect(destination).toBe(recipient);
    const paid = await outputs(txid);
    expect(paid.filter(({ address }) => address === recipient)).toEqual([{ address: recipient, sats: Number(amount) }]);
    await done.getByRole('button', { name: 'Done' }).click();
    return {
      txid,
      recipient,
      amount: Number(amount),
      fee: Number(fee),
      change: paid.find(({ address }) => address !== recipient)?.address,
    };
  }

  /** Mines the payment: the recipient, a wallet of the node, holds the amount. */
  async expectMined({ recipient, amount }: SentPayment): Promise<void> {
    await mine();
    expect(await receivedSats(recipient, 1)).toBe(amount);
  }

  /**
   * What the device printed for a payment: one recipient with the amount and one fee, as the page showed them, and no
   * screen names the change.
   */
  static expectPrinted(screens: Screen[], { recipient, amount, fee, change }: SentPayment): void {
    const addresses = screens.filter(({ type }) => type === 'address');
    expect(addresses.map(({ fields }) => withoutSpaces(fields.ADDRESS))).toEqual([recipient]);
    expect(screenSats(addresses[0].fields.AMOUNT)).toBe(amount);
    const fees = screens.filter(({ type }) => type === 'fee');
    expect(fees.map(({ fields }) => [screenSats(fields.AMOUNT), screenSats(fields.FEE)])).toEqual([
      [amount + fee, fee],
    ]);
    if (change === undefined) return;
    const texts = screens.flatMap(({ fields }) => Object.values(fields)).map(withoutSpaces);
    expect(texts.filter((text) => text.includes(change))).toEqual([]);
  }

  /** The whole payment: prepared, confirmed, compared with the display of the device, sent and mined. */
  async send(recipient: string, amount: number | 'max', display: Display, node: NodeAccount): Promise<SentPayment> {
    const review = await this.prepare(recipient, amount);
    const payment = await this.prepared();
    const to = glassOn() ? review.getByTestId('passkey-review-to') : listValue(review, 'To');
    expect(withoutSpaces((await to.textContent()) ?? '')).toBe(recipient);
    const shown = followAppSwitch('walletBtcAmount')
      ? `${btcOf(BigInt(payment.amount))} BTC`
      : `${payment.amount} sats`;
    await expect(review).toContainText(shown);
    expect(await reviewFeeSats(review)).toBe(Number(payment.fee));
    if (amount !== 'max') expect(Number(payment.amount)).toBe(amount);
    await display.shown();
    await this.confirm(review);
    return this.finish(recipient, display, node);
  }

  /** The end of a payment the device has answered or is about to. */
  async finish(recipient: string, display: Display, node: NodeAccount): Promise<SentPayment> {
    const sent = await this.sent(recipient);
    DeviceDesk.expectPrinted(await display.shown(), sent);
    if (sent.change !== undefined) expect(node.isChange(sent.change), 'the change is the wallet’s').toBe(true);
    await this.expectMined(sent);
    return sent;
  }

  /** Nothing of `payment` went out, and wallet-api holds its coins no longer. */
  async expectReleased({ id }: Pick<Prepared, 'id'>): Promise<void> {
    await waitFor(
      'wallet-api to release the prepared payment',
      () => preparedPayments(this.accountId),
      (rows) => rows.some((row) => row.id === id && !row.live),
      90_000,
    );
    await this.expectNotSent({ id });
  }

  async expectNotSent({ id }: Pick<Prepared, 'id'>): Promise<void> {
    const row = (await preparedPayments(this.accountId)).find((entry) => entry.id === id);
    expect(row?.submitted ?? false).toBe(false);
    expect(await outbox(this.accountId)).toHaveLength(this.submitted);
  }

  /** The idle lock: the clock of the page passes its 15 minutes, then shows the real time again. */
  async lock(): Promise<void> {
    await this.page.clock.fastForward('16:00');
    await expect(this.page.getByRole('button', { name: 'Open wallet' })).toBeVisible({ timeout: 30_000 });
    await this.page.clock.setSystemTime(Date.now());
  }

  /** Opens the locked or reloaded wallet again as its owner does, then the account of the device. */
  async reopen(wallet: Pick<RegisteredWallet, 'id'>): Promise<void> {
    const { page } = this;
    await page.goto(`${this.origin}/wallet?lang=en`);
    const settings = page.getByRole('button', { name: 'Settings' });
    const password = page.getByLabel('Password', { exact: true });
    const enter = page.getByRole('button', { name: /^(Unlock|Log in|Log in with existing wallet)$/ }).first();
    await expect(async () => {
      await expect(settings.or(enter)).toBeVisible({ timeout: 10_000 });
      if (!(await settings.isVisible())) {
        if (await password.isVisible()) await password.fill(WALLET_PASSWORD);
        await enter.click();
      }
      await expect(settings).toBeVisible({ timeout: 20_000 });
    }).toPass({ timeout: 90_000 });
    await expectDesk(page);
    await this.openPage();
    await this.openAccount(wallet);
  }
}
