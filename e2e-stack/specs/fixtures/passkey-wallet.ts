import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import {
  ensurePasskeyPage,
  PASSKEY_PAGE_ORIGIN,
  refusePromptBeforeClick,
  SIGN_IN,
} from '../passkey-virtual-authenticator';
import { followSwitch, SWITCH_ANNOTATION } from './feature-switches';
import { walletApiConfig, type WalletApiConfigEnv } from './wallet-api';

/**
 * The passkey wallet against the real wallet-api (compose.yml). These helpers drive the screens the way a
 * visitor does; they plant no session and answer no request. What they set up is the device: a Chromium
 * virtual authenticator with the PRF extension, so registration and login run real WebAuthn ceremonies and the
 * wallet derives its seed from a real PRF output.
 *
 * Use them for the passkey wallet only. `installVirtualPasskey` (passkey-virtual-authenticator.ts) stays for the
 * specs that never reach wallet-api: it adds a fixed PRF result in the page, which a wallet-api run does not need.
 */

export { PASSKEY_PAGE_ORIGIN, SIGN_IN };

export type StoredPasskey = {
  credentialId: string;
  isResidentCredential: boolean;
  rpId?: string;
  privateKey: string;
  userHandle?: string;
  signCount: number;
  userName?: string;
  userDisplayName?: string;
};

export type VirtualPasskeyDevice = {
  readonly authenticatorId: string;
  /** The passkeys the device holds (the private key never leaves the test). */
  passkeys(): Promise<StoredPasskey[]>;
  /** The base64url credential id of the only passkey; fails unless there is exactly one. */
  onlyCredentialId(): Promise<string>;
  /** Puts a passkey on this device, for example one wallet-api never registered. */
  addPasskey(passkey: Omit<StoredPasskey, 'signCount'> & { signCount?: number }): Promise<void>;
  /** Removes every passkey of the device. */
  clear(): Promise<void>;
  /**
   * Whether the device confirms the user from now on (default true). Off, every ceremony fails as when the visitor
   * cancels the browser's passkey dialog (NotAllowedError), and no passkey is created; a ceremony that requires user
   * verification fails the same way, as a cancelled passkey prompt does.
   */
  setUserVerified(verified: boolean): Promise<void>;
  /**
   * Whether the device answers a ceremony by itself (default true, `automaticPresenceSimulation`). Off, a ceremony
   * waits for the user's presence, as an open passkey dialog does, and stays open until the page aborts it.
   */
  setPresence(present: boolean): Promise<void>;
  /**
   * With `true` the device answers the next ceremonies with the user-verified flag cleared although it ran them: an
   * assertion a relying party that requires user verification refuses (a failed ceremony on the server's side).
   */
  setBadUserVerification(bad: boolean): Promise<void>;
  /**
   * The base64url credential ids of every passkey a ceremony created on this device since it was installed, in order
   * (Chromium's `WebAuthn.credentialAdded`), also of a passkey removed afterwards (the wallet package drops a passkey
   * that holds no wallet).
   */
  createdCredentialIds(): string[];
};

function base64UrlOfBase64(value: string): string {
  return value.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * A platform authenticator with resident keys, user verification and the PRF extension (CTAP 2.1
 * hmac-secret), as a phone or laptop passkey provider. Chromium computes the PRF output itself, the same for
 * registration and every login of that passkey. With `prf: false` it is a passkey without PRF, as many password
 * managers are: the app then opens the wallet as a password account (switch passwordWallet).
 *
 * The prompt /wallet opens by itself is refused by default until the visitor's first click in the document
 * (refusePromptBeforeClick), so /wallet rests on its choice and the case signs in itself. With `promptByItself: true`
 * the browser stays as it is: a passkey on the device then opens the wallet without a click.
 */
export async function installPrfAuthenticator(
  page: Page,
  options: { prf?: boolean; promptByItself?: boolean } = {},
): Promise<VirtualPasskeyDevice> {
  if (!options.promptByItself) await refusePromptBeforeClick(page);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: options.prf ?? true,
      automaticPresenceSimulation: true,
    },
  });
  const passkeys = async (): Promise<StoredPasskey[]> =>
    ((await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials as StoredPasskey[]).map((stored) => ({
      ...stored,
      credentialId: base64UrlOfBase64(stored.credentialId),
    }));
  // Every passkey a ceremony creates, recorded as the authenticator adds it (the event carries the new credential).
  const created: string[] = [];
  (
    cdp as unknown as {
      on(
        event: 'WebAuthn.credentialAdded',
        listener: (params: { authenticatorId: string; credential: { credentialId: string } }) => void,
      ): void;
    }
  ).on('WebAuthn.credentialAdded', (params) => {
    if (params.authenticatorId === authenticatorId) created.push(base64UrlOfBase64(params.credential.credentialId));
  });
  return {
    authenticatorId,
    passkeys,
    createdCredentialIds: () => [...created],
    async onlyCredentialId() {
      const stored = await passkeys();
      expect(stored, 'the virtual authenticator holds exactly one passkey').toHaveLength(1);
      return stored[0].credentialId;
    },
    async addPasskey(passkey) {
      await cdp.send('WebAuthn.addCredential', {
        authenticatorId,
        credential: { signCount: 0, ...passkey },
      });
    },
    async clear() {
      await cdp.send('WebAuthn.clearCredentials', { authenticatorId });
    },
    async setUserVerified(verified) {
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: verified });
    },
    async setPresence(present) {
      await cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: present });
    },
    async setBadUserVerification(bad) {
      await cdp.send('WebAuthn.setResponseOverrideBits', {
        authenticatorId,
        isBogusSignature: false,
        isBadUV: bad,
        isBadUP: false,
      });
    },
  };
}

/**
 * Opens `/wallet` (or a wallet subpage) on the loc relying party and waits for the sign-in: the choice of /wallet, whose
 * own prompt the device refuses, or the login card of a subpage.
 */
export async function openWallet(page: Page, path = '/wallet'): Promise<void> {
  await ensurePasskeyPage();
  await page.goto(`${PASSKEY_PAGE_ORIGIN}${path}${path.includes('?') ? '&' : '?'}lang=en`);
  await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
}

/**
 * The sign-in at rest while wallet-api cannot be reached. The prompt /wallet opens by itself asks wallet-api for its
 * challenge first, so the error card shows, and its Back leads to the choice; every other page rests on the login card.
 */
export async function expectSignInUnreachable(page: Page): Promise<void> {
  if (/^\/wallet\/?$/.test(new URL(page.url()).pathname)) {
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('passkey-flow-back').getByRole('button', { name: 'Back', exact: true }).click();
  }
  await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 60_000 });
}

/** The question between an existing and a new wallet: at rest on /wallet already, else after Log in finds no passkey. */
export async function showChoice(page: Page): Promise<void> {
  const question = page.getByText('Do you already have a DFX Web Wallet?');
  await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
  if (!(await question.isVisible())) await page.getByRole('button', { name: 'Log in' }).click();
  await expect(question).toBeVisible({ timeout: 30_000 });
}

/**
 * The unlocked wallet desk: Settings, and Receive and Send in the desk's own Actions (a section of the desk, such as
 * Waystone's on DEV, may have buttons of the same names).
 */
export async function expectDesk(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
  const actions = page.getByRole('navigation', { name: 'Actions' });
  await expect(actions.getByRole('button', { name: 'Receive', exact: true })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
}

/**
 * Creates a new wallet the way a visitor does on a device without a passkey of this site: no prompt finds a passkey
 * (the one /wallet opens by itself, or that of Log in), the choice asks whether the visitor already has a DFX Web Wallet
 * (M-14 wording), the visitor creates a new one, names it and confirms; the browser saves a new passkey, wallet-api
 * registers it and the desk opens.
 */
export async function registerWallet(page: Page, walletName?: string): Promise<void> {
  await showChoice(page);
  await expect(page.getByRole('button', { name: 'Log in with existing wallet' })).toBeVisible();
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to your DFX Web Wallet' })).toBeVisible();
  if (walletName !== undefined) await page.getByLabel('Wallet name').fill(walletName);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expectDesk(page);
}

/**
 * Creates a new password wallet the way a visitor with a passkey without PRF does: the same steps as
 * {@link registerWallet}, then the password step ("Set your wallet password"): the password twice, without keeping
 * the wallet unlocked on this device (with `keepUnlocked`, keeping it, as the box is set by default), and the desk opens.
 */
export async function registerPasswordWallet(
  page: Page,
  walletName: string,
  password: string,
  keepUnlocked = false,
): Promise<void> {
  await showChoice(page);
  await page.getByRole('button', { name: 'Create a new wallet' }).click();
  await page.getByLabel('Wallet name').fill(walletName);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByRole('heading', { name: 'Set your wallet password' })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  if (keepUnlocked) await page.getByRole('checkbox').check();
  else await page.getByRole('checkbox').uncheck();
  await page.getByRole('button', { name: 'Set password' }).click();
  await expectDesk(page);
}

/** Logs in with the passkey the device holds and waits for the desk. */
export async function loginWallet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expectDesk(page);
}

/**
 * A group of the passkey wallet settings that opens in place: Security and Help while the switch walletSettingsGroups
 * is on, Export and the danger zone in both of its positions.
 */
export type SettingsGroup = 'Security' | 'Export' | 'Help' | 'Danger zone';

/** Every group of the settings, for a check that must see every entry (expectNoSettingsEntry). */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = ['Security', 'Export', 'Help', 'Danger zone'];

/**
 * Opens a group of the open Settings sheet, as a visitor does before using one of its entries. A group that is open
 * already, or that is an open group because the switch walletSettingsGroups is off, stays as it is.
 */
export async function openSettingsGroup(page: Page, group: SettingsGroup): Promise<void> {
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  const toggle = sheet.getByRole('button', { name: group, exact: true });
  if ((await toggle.count()) === 0) return;
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/**
 * Settings › Help › Use another passkey: ends the open wallet in this browser, also for the next load (the session a
 * reload would open is removed), and the login form shows.
 */
export async function signOutWallet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Help');
  await page.getByRole('button', { name: 'Use another passkey' }).click();
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
}

/**
 * Counts the passkey sign-ins the page starts from now on: each one asks wallet-api for its challenge
 * (`authenticate/begin`) before the browser's passkey prompt. The prompt /wallet opens by itself counts too, also when
 * the browser refuses it.
 */
export function countPasskeySignIns(page: Page): () => number {
  let signIns = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/wallet/authenticate/begin')) signIns += 1;
  });
  return () => signIns;
}

/**
 * The desk loads the wallet when it opens, when the visitor asks for it (Settings › Reload data) and through its
 * live updates: on every wallet-api event, on each `ready` of the stream, every 60 s while the stream is down, when
 * the window gets the focus and when the tab becomes visible again. A state that no event announces shows, while the
 * stream is up, only after such a load (Reload data, or a focus or a tab that becomes visible again). Reloads, as a
 * visitor would, until `shown` is visible, so a case does not depend on which of these brings it first; each round
 * waits for «Data reloaded.» and closes the sheet again.
 */
export async function reloadUntilShown(page: Page, shown: Locator, timeoutMs = 90_000): Promise<void> {
  const started = Date.now();
  for (;;) {
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
    if (await shown.isVisible()) return;
    if (Date.now() - started > timeoutMs) {
      await expect(shown, `still not shown after reloading for ${timeoutMs} ms`).toBeVisible({ timeout: 1 });
    }
    // A reload asks wallet-api for the balance history, which it allows 10 times a minute per account.
    await page.waitForTimeout(6_000);
  }
}

/**
 * Opens Settings of the open wallet with every group open, checks that it shows none of the `absent` entries (each a
 * name of a row of a switched-off feature, src/components/home/wallet/passkey-settings-sheet.tsx) while its rows that
 * need no switch show, and closes it again. The proof for a feature without a route of its own that it has no entry.
 * A closed group keeps its rows hidden, so an entry inside it would be absent for any switch: every group is opened
 * first (a group the sheet does not have, such as Security without any of its entries, is left out).
 */
export async function expectNoSettingsEntry(page: Page, absent: readonly (string | RegExp)[]): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  for (const group of SETTINGS_GROUPS) await openSettingsGroup(page, group);
  await expect(page.getByRole('button', { name: 'Export recovery phrase' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Reload data' })).toBeVisible();
  for (const name of absent) {
    await expect(page.getByRole('button', { name }), `Settings shows no entry ${String(name)}`).toHaveCount(0);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Reload data' })).toHaveCount(0);
}

/** A wallet subpage: a region named after its heading. */
export function walletPage(page: Page, title: string): Locator {
  return page.getByRole('region', { name: title });
}

/**
 * Reads the 12 recovery words of the open wallet as a visitor does (Settings › Export recovery phrase, every
 * warning ticked), closes the dialog and Settings again, and returns them as one mnemonic.
 */
export async function recoveryWords(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Export');
  await page.getByRole('button', { name: 'Export recovery phrase' }).click();
  const warnings = page.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
  await expect(warnings).toHaveCount(6);
  for (const box of await warnings.all()) await box.check();
  await page.getByRole('button', { name: 'Show recovery phrase' }).click();
  const words = page.getByTestId('passkey-recovery-words').getByRole('listitem');
  await expect(words).toHaveCount(12, { timeout: 30_000 });
  const mnemonic = (await words.allInnerTexts()).map((text) => text.replace(/^\s*\d+\s*/, '').trim()).join(' ');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  return mnemonic;
}

/**
 * The address paragraph of the Receive page `receive`, showing the Bitcoin address. With more than one family on in
 * wallet-api (Bitcoin and Spark on the DEV pair), Receive asks which one first (`PasskeyReceivePanel`, no family
 * preselected): the Bitcoin chooser is pressed as a visitor does. A session change of the desk right after a reload or a
 * new tab (new token or keys) reads wallet-api's families again and hides the chooser meanwhile; it comes back with no
 * family chosen, so the visitor presses Bitcoin again until the choice holds, within the same 15 s. With a single family
 * the address shows at once. The address is shown in groups; the paragraph carries the whole address as its accessible
 * name.
 */
export async function bitcoinReceiveAddress(receive: Locator): Promise<Locator> {
  const address = receive.getByTestId('passkey-receive-address');
  const bitcoinChoice = receive.locator('button[aria-pressed]', { hasText: /^Bitcoin/ });
  await expect(address.or(bitcoinChoice).first()).toBeVisible({ timeout: 30_000 });
  if ((await bitcoinChoice.count()) > 0) {
    await expect(async () => {
      if ((await bitcoinChoice.getAttribute('aria-pressed', { timeout: 2_000 })) !== 'true') {
        await bitcoinChoice.click({ timeout: 2_000 });
      }
      await expect(bitcoinChoice).toHaveAttribute('aria-pressed', 'true', { timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
  }
  return address;
}

/** Opens Receive from the desk and returns the Bitcoin receive address it shows (bitcoinReceiveAddress). */
export async function openReceiveAddress(page: Page, network: 'regtest' | 'mainnet' = 'regtest'): Promise<string> {
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  const receive = walletPage(page, 'Receive');
  await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible();
  const address = await bitcoinReceiveAddress(receive);
  // The loc builds run BitcoinRegtest (bcrt1q); the STG and DEV builds Bitcoin mainnet (bc1q), as deployed.
  const pattern = network === 'mainnet' ? /^bc1q[02-9ac-hj-np-z]{38,58}$/ : /^bcrt1q[02-9ac-hj-np-z]{38,58}$/;
  await expect(address).toHaveAttribute('aria-label', pattern, { timeout: 30_000 });
  return (await address.getAttribute('aria-label')) ?? '';
}

/** Leaves a wallet subpage through its Back control. */
export async function backToDesk(page: Page, title: string): Promise<void> {
  await walletPage(page, title).getByRole('button', { name: 'Back' }).click();
  await expectDesk(page);
}

/**
 * Types `sats` into the amount step the way the switch walletBtcAmount offers it (fixtures/feature-switches.ts): while
 * it is on in BTC, the default unit, with the unit button beside the field; while it is off in sats, with no unit
 * button. Returns the text «Check the payment» and «Payment sent» show for the amount (`0.00015 BTC` or `15000 sats`).
 */
export async function fillSendAmount(amount: Locator, sats: number): Promise<string> {
  const unitButton = amount.getByRole('button', { name: /, switch to (sats|BTC)$/ });
  if (followSwitch('walletBtcAmount')) {
    const btc = (sats / 100_000_000).toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
    await expect(unitButton).toHaveCount(1);
    await amount.getByLabel('Amount (BTC)').fill(btc);
    return `${btc} BTC`;
  }
  await expect(amount.getByLabel('Amount (BTC)')).toHaveCount(0);
  // No unit button of any kind: the chip renders only with walletBtcAmount (walletFiatAmount needs it as well).
  await expect(amount.getByRole('button', { name: /, switch to / })).toHaveCount(0);
  await amount.getByLabel('Amount (sats)').fill(String(sats));
  return `${sats} sats`;
}

/**
 * The two labels of Send's manual recipient field (SEND_RECIPIENT_TEXTS and SEND_RECIPIENT_TEXTS_ANY of
 * src/components/home/wallet/passkey-transfer.tsx): a Bitcoin address only, or an address or an invoice while the wallet
 * also pays over Lightning.
 */
export const SEND_RECIPIENT_LABEL = Object.freeze({
  bitcoin: 'Bitcoin address',
  any: 'Address or invoice',
} as const);

const ownTrue = (table: unknown, key: string): boolean =>
  typeof table === 'object' &&
  table !== null &&
  !Array.isArray(table) &&
  Object.prototype.hasOwnProperty.call(table, key) &&
  (table as Record<string, unknown>)[key] === true;

/**
 * The label of Send's manual recipient field for a wallet-api answering `config` (GET /v1/wallet/config). Send pays over
 * Lightning, and labels the field «Address or invoice», exactly while wallet-api offers the Spark family with the network
 * Spark or Lightning (sparkOn of src/components/home/wallet/passkey-spark.tsx, which passkey-desk.tsx passes to Send);
 * otherwise the field takes a Bitcoin address. A value counts only as an own entry that is exactly `true`, as
 * isWalletNetworkEnabled of @dfx.swiss/core reads `networks`.
 */
export function sendRecipientLabel(config: unknown): string {
  const { families, networks } = (config ?? {}) as { families?: unknown; networks?: unknown };
  const lightning = ownTrue(families, 'spark') && (ownTrue(networks, 'Spark') || ownTrue(networks, 'Lightning'));
  return lightning ? SEND_RECIPIENT_LABEL.any : SEND_RECIPIENT_LABEL.bitcoin;
}

/**
 * Follows the Lightning mode of a wallet-api answering `config` (GET /v1/wallet/config) for the running case: whether
 * the app opens its Spark session and Send pays over Lightning (sendRecipientLabel; sparkOn of passkey-spark.tsx). Each
 * part of that rule is recorded on the case like every followed switch (`wallet-api:sparkFamily`,
 * `wallet-api:networkSpark`, `wallet-api:networkLightning`, each `on` or `off`; scripts/switch-report.mjs), so the run
 * lists the cases of each position. Returns true while the Lightning mode is on.
 */
export function followLightningMode(config: unknown): boolean {
  const { families, networks } = (config ?? {}) as { families?: unknown; networks?: unknown };
  for (const [name, on] of [
    ['sparkFamily', ownTrue(families, 'spark')],
    ['networkSpark', ownTrue(networks, 'Spark')],
    ['networkLightning', ownTrue(networks, 'Lightning')],
  ] as const) {
    test.info().annotations.push({ type: SWITCH_ANNOTATION, description: `wallet-api:${name}=${on ? 'on' : 'off'}` });
  }
  return sendRecipientLabel(config) === SEND_RECIPIENT_LABEL.any;
}

/**
 * On the open Send page: Enter opens the sheet «Enter address», whose one text field carries the label of the wallet-api
 * of `env` (sendRecipientLabel): «Address or invoice» while its Lightning mode is on, otherwise «Bitcoin address», the
 * off position (followLightningMode records which one the case ran). Returns the sheet and that field.
 */
export async function openManualRecipient(
  page: Page,
  env: WalletApiConfigEnv,
): Promise<{ dialog: Locator; field: Locator }> {
  const config = await walletApiConfig(env);
  const label = followLightningMode(config) ? SEND_RECIPIENT_LABEL.any : SEND_RECIPIENT_LABEL.bitcoin;
  expect(label).toBe(sendRecipientLabel(config));
  await walletPage(page, 'Send').getByRole('button', { name: 'Enter', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Enter address' });
  const field = dialog.getByRole('textbox', { name: label, exact: true });
  await expect(field).toBeVisible();
  await expect(dialog.getByRole('textbox')).toHaveCount(1);
  return { dialog, field };
}

/** Opens Send, enters the destination by hand (openManualRecipient) and returns the amount step. */
export async function openSendAmount(page: Page, destination: string, env: WalletApiConfigEnv): Promise<Locator> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const { dialog, field } = await openManualRecipient(page, env);
  await field.fill(destination);
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  const amount = page.getByTestId('passkey-send-amount');
  await expect(amount).toBeVisible();
  return amount;
}
