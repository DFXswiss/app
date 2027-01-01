import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import {
  ensurePasskeyPage,
  PASSKEY_PAGE_ORIGIN,
  refusePromptBeforeClick,
  SIGN_IN,
} from '../passkey-virtual-authenticator';
import { testSwitch } from './feature-switches';
import { walletApiConfig, type WalletApiConfigEnv } from './wallet-api';
import { SET_HEADING, WALLET_NAME } from './wallet-texts';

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

/** The pages a case opened in the look without glass (`sparkPage` of fixtures/spark.ts). */
const WITHOUT_GLASS = new WeakSet<Page>();

/** Has the helpers below walk `page` the way of the look without glass. */
export function markWithoutGlass(page: Page): void {
  WITHOUT_GLASS.add(page);
}

/**
 * Whether the builds of the run show /wallet in the glass design (switch walletGlassDesign, fixtures/feature-switches.ts),
 * recorded once on the running case. The helpers below walk the way of each position: in the glass design the entries of
 * the settings are pages of their own, an empty wallet greets with a welcome view, and Send is one form.
 * With `page`, a page that shows the look without glass (`markWithoutGlass`) answers false whatever the builds show.
 */
export function glassOn(page?: Page): boolean {
  if (page && WITHOUT_GLASS.has(page)) return false;
  const on = testSwitch('walletGlassDesign');
  const description = `walletGlassDesign=${on ? 'on' : 'off'}`;
  const annotations = test.info().annotations;
  if (!annotations.some((item) => item.type === 'switch' && item.description === description)) {
    annotations.push({ type: 'switch', description });
  }
  return on;
}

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

export async function clickOfflineAction(page: Page, action: 'Receive' | 'Send'): Promise<void> {
  const actions = page.getByRole('navigation', { name: 'Actions' });
  await actions.getByRole('button', { name: action, exact: true }).click();
}

/** The heading of Send's camera page: a page of its own name in the glass design. */
export function cameraTitle(action: 'Send' | 'Senden' = 'Send', page?: Page): string {
  if (!glassOn(page)) return action;
  return action === 'Senden' ? 'Scannen' : 'Scan';
}

/** Glass design: the row of the welcome view that opens Receive (an empty wallet has no Actions). */
function welcomeTransfer(page: Page): Locator {
  return page
    .getByRole('region', { name: 'How would you like to start?' })
    .getByRole('button', { name: /^Transfer to your wallet / });
}

/** Goes to a path inside the running app as a link of the app does: no page load, so the open wallet stays open. */
async function followAppLink(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

/** The welcome view of an empty wallet offers no Send, so its page opens by its address, as a link inside the app. */
async function openSendByAddress(page: Page, action: 'Send' | 'Senden'): Promise<void> {
  await followAppLink(page, '/wallet/send');
  await expect(walletPage(page, cameraTitle(action))).toBeVisible({ timeout: 60_000 });
}

/**
 * The page of Send behind its selection: the camera, or the page itself where the wallet has no camera to show (Waystone
 * alone, or no network at all).
 */
export function sendPage(page: Page, action: 'Send' | 'Senden' = 'Send'): Locator {
  const camera = walletPage(page, cameraTitle(action, page));
  if (!glassOn(page)) return camera;
  const inline = page.getByTestId('waystone-send-inline').or(page.getByTestId('passkey-no-network'));
  return camera.or(walletPage(page, action).filter({ has: inline }));
}

export async function chooseDeskAction(page: Page, action: 'Receive' | 'Send' | 'Senden'): Promise<void> {
  const actions = page.getByRole('navigation', { name: action === 'Senden' ? 'Aktionen' : 'Actions' });
  const name = {
    Receive: /^Receive( or buy)?$/,
    Send: /^Send( or sell)?$/,
    Senden: /^Senden( oder verkaufen)?$/,
  }[action];
  const button = actions.getByRole('button', { name });
  // Where Receive offers Buy or Send offers Sell, the action opens its selection first. Send then goes to the camera.
  const choice = walletPage(page, action).locator('.passkey-action-choice');
  const opened = action === 'Receive' ? walletPage(page, action) : sendPage(page, action);
  if (glassOn(page)) {
    // Once the desk knows that the wallet is empty, the welcome view takes the place of the Actions.
    const welcome = page.getByTestId('passkey-welcome');
    let byAddress = false;
    await expect(async () => {
      if (await choice.or(opened).first().isVisible()) return;
      byAddress = action !== 'Receive' && (await welcome.isVisible());
      if (byAddress) return;
      await ((await welcome.isVisible()) ? welcomeTransfer(page) : button).click({ timeout: 2_000 });
      await expect(choice.or(opened).first()).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
    if (byAddress) return openSendByAddress(page, action as 'Send' | 'Senden');
  } else {
    await button.click();
    await expect(choice.or(opened).first()).toBeVisible();
  }
  if (await choice.isVisible()) {
    const row = { Receive: /^Receive /, Send: /^Scan QR code /, Senden: /^QR-Code scannen / }[action];
    await choice.getByRole('button', { name: row }).click();
    await expect(choice).toHaveCount(0);
  }
  await expect(opened).toBeVisible();
}

/**
 * The unlocked wallet desk: Settings, and Receive and Send in the desk's own Actions (a section of the desk, such as
 * Waystone's on DEV, may have buttons of the same names). In the glass design a wallet known to be empty shows the
 * welcome view with its way to Receive instead of the Actions.
 */
export async function expectDesk(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
  const actions = page.getByRole('navigation', { name: 'Actions' });
  const receive = actions.getByRole('button', { name: /^Receive( or buy)?$/ });
  const send = actions.getByRole('button', { name: /^Send( or sell)?$/ });
  if (!glassOn(page)) {
    await expect(receive).toBeVisible();
    await expect(send).toBeVisible();
    return;
  }
  await expect(async () => {
    if (await page.getByTestId('passkey-welcome').isVisible()) {
      await expect(welcomeTransfer(page)).toBeVisible({ timeout: 1_000 });
      return;
    }
    await expect(receive).toBeVisible({ timeout: 1_000 });
    await expect(send).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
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
  await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
  if (walletName !== undefined) await page.getByLabel(WALLET_NAME).fill(walletName);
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
  await page.getByLabel(WALLET_NAME).fill(walletName);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByRole('heading', { name: SET_HEADING })).toBeVisible({ timeout: 30_000 });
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
 * is on, Export and the danger zone in both of its positions, and Display in the glass design (walletGlassDesign).
 */
export type SettingsGroup = 'Display' | 'Security' | 'Export' | 'Help' | 'Danger zone';

/** Every group of the settings, for a check that must see every entry (expectNoSettingsEntry). */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = ['Security', 'Export', 'Help', 'Danger zone'];

/**
 * Opens a group of the open Settings sheet, as a visitor does before using one of its entries. A group that is open
 * already, or that is an open group because of the position of its switch, stays as it is.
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
 * Unfolds the history of the desk, as a visitor does before reading it: in the glass design it is one closed line at each
 * arrival (it stays open only on the way back from a transaction). Without the glass design, on a desk without a history
 * (an empty wallet) and with an open one it does nothing.
 */
export async function openHistory(page: Page): Promise<void> {
  if (!glassOn(page)) return;
  const line = page.getByRole('region', { name: 'History' }).getByRole('button', { name: 'History', exact: true });
  if ((await line.count()) === 0 || (await line.getAttribute('aria-expanded')) === 'true') return;
  await line.click();
  await expect(line).toHaveAttribute('aria-expanded', 'true');
}

/**
 * The desk loads the wallet when it opens, when the visitor asks for it (Settings › Reload data) and through its
 * live updates: on every wallet-api event, on each `ready` of the stream, every 60 s while the stream is down, when
 * the window gets the focus and when the tab becomes visible again. A state that no event announces shows, while the
 * stream is up, only after such a load (Reload data, or a focus or a tab that becomes visible again). Reloads, as a
 * visitor would, until `shown` is visible, so a case does not depend on which of these brings it first; each round
 * waits for «Data reloaded.», closes the sheet again and unfolds the history, where most of these states show.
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
    await openHistory(page);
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
  await expect(page.getByRole('button', { name: wordsEntry() })).toBeVisible({ timeout: 30_000 });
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
 * After a step of the settings was left (Done, Cancel, or Back on its first step): in the glass design the settings stand
 * open again over the desk and are closed, without it the desk shows at once.
 */
export async function closeReopenedSettings(page: Page): Promise<void> {
  const settings = page.getByRole('dialog', { name: 'Settings' });
  if (glassOn()) {
    await expect(settings).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
  }
  await expect(settings).toHaveCount(0);
}

/**
 * The step an entry of the settings opened, named by its heading: a page of its own in the glass design (`glass`), a
 * dialog over the settings without it (`sheet`, the same name when it is left out).
 */
export function settingsStep(page: Page, glass: string, sheet = glass): Locator {
  return glassOn()
    ? page.getByRole('region', { name: glass, exact: true })
    : page.getByRole('dialog', { name: sheet, exact: true });
}

/**
 * Leaves the first step of such an entry (settingsStep) with its own way back, to the desk: Back of the page in the glass
 * design, which opens the settings again, the Close at the top of the dialog without it.
 */
export async function leaveSettingsStep(page: Page, step: Locator): Promise<void> {
  await step
    .getByRole('button', { name: glassOn() ? 'Back' : 'Close', exact: true })
    .first()
    .click();
  await expect(step).toHaveCount(0);
  await closeReopenedSettings(page);
}

/** The step of Settings › Danger zone › Block passkey. */
export function blockStep(page: Page): Locator {
  return settingsStep(page, 'Block passkey');
}

/** The button of that step that blocks the passkey, once the visitor confirmed. */
export function blockButton(step: Locator): Locator {
  return step.getByRole('button', { name: glassOn() ? 'Block passkey' : 'Block', exact: true });
}

/** The entry of Settings › Export that opens the recovery words; the line of "Imported wallets" names them too. */
export function wordsEntry(): string | RegExp {
  return glassOn() ? /^Recovery words/ : 'Export recovery phrase';
}

/** The entry of Settings › Export that opens the data for other apps (switch `walletExit`). */
export function exitEntry(): RegExp {
  return glassOn() ? /^Open in another app/ : /^Open your wallet outside DFX/;
}

/** The step of the recovery words (Settings › Export › wordsEntry, or from the block step). */
export function wordsStep(page: Page): Locator {
  return settingsStep(page, 'Recovery words', 'Export recovery phrase');
}

/** The button of that step that shows the words, once every point is confirmed. */
export function showWordsButton(step: Locator): Locator {
  return step.getByRole('button', { name: glassOn() ? 'Show words' : 'Show recovery phrase', exact: true });
}

/**
 * Confirms every point before the words, one by one: five in the glass design, six without it. The words can be asked
 * for only after the last one (with a password wallet also not before its password).
 */
export async function confirmWordsPoints(step: Locator): Promise<void> {
  const points = step.getByTestId('passkey-recovery-warnings').getByRole('checkbox');
  await expect(points).toHaveCount(glassOn() ? 5 : 6);
  for (const point of await points.all()) {
    await expect(showWordsButton(step)).toBeDisabled();
    await point.check();
  }
}

/** The 12 words of the step once they were asked for: in the glass design they show only after a tap on their cover. */
export async function shownWords(step: Locator): Promise<Locator> {
  const words = step.getByTestId('passkey-recovery-words').getByRole('listitem');
  if (glassOn()) {
    const cover = step.getByRole('button', { name: 'Tap to show' });
    await expect(cover).toBeVisible({ timeout: 60_000 });
    await expect(words).toHaveCount(0);
    await cover.click();
  }
  await expect(words).toHaveCount(12, { timeout: 60_000 });
  return words;
}

/** The words of the list as one mnemonic, without their numbers. */
export async function mnemonicOf(words: Locator): Promise<string> {
  return (await words.allInnerTexts()).map((text) => text.replace(/^\s*\d+\s*/, '').trim()).join(' ');
}

/**
 * Reads the 12 recovery words of the open wallet as a visitor does (Settings › Export recovery phrase, every
 * point confirmed), leaves the step and Settings again, and returns them as one mnemonic. `password`: the password of a
 * password wallet, which the step asks for.
 */
export async function recoveryWords(page: Page, password?: string): Promise<string> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Export');
  await page.getByRole('button', { name: wordsEntry() }).click();
  const step = wordsStep(page);
  await confirmWordsPoints(step);
  if (password !== undefined) await step.getByLabel('Password', { exact: true }).fill(password);
  await showWordsButton(step).click();
  const mnemonic = await mnemonicOf(await shownWords(step));
  await step.getByRole('button', { name: 'Done' }).click();
  await expect(step).toHaveCount(0);
  await closeReopenedSettings(page);
  return mnemonic;
}

/**
 * With several families, Receive asks the visitor to choose one when opened without a network. In the glass design,
 * Receive Bitcoin opens the page with Bitcoin selected. A session change after a reload or in a new tab hides the
 * chooser while the desk reads the families again, so select Bitcoin if needed until the choice holds. With a single
 * family the address shows at once. The paragraph shows the address in groups and has the full address as its name.
 */
export async function bitcoinReceiveAddress(receive: Locator): Promise<Locator> {
  const address = receive.getByTestId('passkey-receive-address');
  const bitcoinChoice = receive.locator('button[aria-pressed]', { hasText: /^(Bitcoin|On-Chain)/ });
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
  await chooseDeskAction(page, 'Receive');
  const receive = walletPage(page, 'Receive');
  await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible();
  const address = await bitcoinReceiveAddress(receive);
  // The loc builds run BitcoinRegtest (bcrt1q); the STG and DEV builds Bitcoin mainnet (bc1q), as deployed.
  const pattern = network === 'mainnet' ? /^bc1q[02-9ac-hj-np-z]{38,58}$/ : /^bcrt1q[02-9ac-hj-np-z]{38,58}$/;
  await expect(address).toHaveAttribute('aria-label', pattern, { timeout: 30_000 });
  return (await address.getAttribute('aria-label')) ?? '';
}

/** Glass design: the open Receive page asks for `btc` with a note for the payer, until its card names the amount. */
export async function askForAmount(page: Page, btc: string, note: string): Promise<void> {
  const receive = walletPage(page, 'Receive');
  await receive.getByRole('button', { name: 'Set an amount', exact: true }).click();
  await receive.getByRole('textbox', { name: 'Amount', exact: true }).fill(btc);
  await receive.getByRole('textbox', { name: /^Note for the payer/ }).fill(note);
  await receive.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(receive.getByTestId('passkey-receive-asked')).toContainText(`${btc} BTC`, { timeout: 120_000 });
}

/**
 * Glass design: Receive counts a payment as new against the first complete history it got. The welcome view of an empty
 * wallet shows only once that history is there, so a case that opens Receive after it knows its payment counts.
 */
export async function expectEmptyWalletLoaded(page: Page): Promise<void> {
  await expect(page.getByTestId('passkey-welcome')).toBeVisible({ timeout: 120_000 });
}

/** Glass design: the payment the open Receive page shows in place of its code, by its title; the page loads nothing here. */
export async function expectIncomingPayment(page: Page, title: string, timeout = 90_000): Promise<void> {
  await expect(page.getByTestId('passkey-send-done').getByRole('status')).toHaveText(title, { timeout });
}

/**
 * The same for a case that is not about the live updates: the focus of the window loads the account, as for a visitor
 * who comes back from the wallet that paid. That the event stream alone brings it is a case of passkey-wallet.spec.ts.
 */
export async function expectIncomingAfterFocus(page: Page, title: string): Promise<void> {
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expectIncomingPayment(page, title, 5_000);
  }).toPass({ timeout: 90_000 });
}

/** Back of a wallet page to the desk: in the glass design over the selection of Receive or Send it was opened from. */
export async function leaveToDesk(page: Page, region: Locator): Promise<void> {
  await region.getByRole('button', { name: 'Back' }).click();
  if (glassOn(page)) {
    // Only on the page of the action: the welcome view of an empty wallet shows the same list on the desk, without Back.
    const choice = deskChoice(page, 'Receive').or(deskChoice(page, 'Send'));
    // A selection still seen while it closes has no Back any more a moment later: look again instead of waiting for it.
    await expect(async () => {
      if (await choice.isVisible())
        await page.getByRole('button', { name: 'Back', exact: true }).click({ timeout: 2_000 });
      await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
  }
  await expectDesk(page);
}

/** Leaves a wallet subpage through its Back control (`Send` is the page behind its selection, sendPage). */
export async function backToDesk(page: Page, title: string): Promise<void> {
  await leaveToDesk(page, title === 'Send' ? sendPage(page) : walletPage(page, title));
}

/** The selection the glass design shows behind Receive or Send. */
export function deskChoice(page: Page, action: 'Receive' | 'Send'): Locator {
  return walletPage(page, action).locator('.passkey-action-choice');
}

/**
 * The balance on the card of the desk: the total or, in the glass design, the welcome view that an empty wallet shows in
 * its place.
 */
export function deskBalance(page: Page): Locator {
  const total = page.getByRole('button', { name: /^Total balance/ });
  return glassOn() ? total.or(page.getByTestId('passkey-welcome')) : total;
}

/**
 * The bank purchase from the open Receive page. Without the glass design it is a button of that page, for the Bitcoin
 * address. The glass design buys from the desk instead: Receive or buy › Buy, or Buy Bitcoin of an empty wallet's welcome
 * view; its Receive page has no such button.
 */
export async function openBankPurchase(page: Page): Promise<void> {
  const receive = walletPage(page, 'Receive');
  const purchase = receive.getByRole('button', { name: 'Bank purchase' });
  if (!glassOn()) {
    await bitcoinReceiveAddress(receive);
    await purchase.click({ timeout: 30_000 });
    return;
  }
  await expect(purchase).toHaveCount(0);
  await backToDesk(page, 'Receive');
  const start = page
    .getByRole('region', { name: 'How would you like to start?' })
    .getByRole('button', { name: /^Buy Bitcoin / });
  const action = page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Receive or buy' });
  const buy = deskChoice(page, 'Receive').getByRole('button', { name: /^Buy / });
  await expect(async () => {
    if (await start.isVisible()) return start.click({ timeout: 2_000 });
    if (!(await buy.isVisible())) await action.click({ timeout: 2_000 });
    await buy.click({ timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
}

/**
 * Leaves the buy page with `leave` (its Back, or the browser's Back from the app's own /buy) and ends on the Receive page
 * openBankPurchase started from: Back leads there without the glass design, in it to the selection or the welcome view
 * the purchase was opened from.
 */
export async function leaveBankPurchase(page: Page, leave: () => Promise<unknown>): Promise<void> {
  await leave();
  if (glassOn()) {
    const choice = deskChoice(page, 'Receive');
    await expect(choice.or(page.getByRole('button', { name: 'Settings' })).first()).toBeVisible({ timeout: 30_000 });
    if (await choice.isVisible()) await backToDesk(page, 'Receive');
    await chooseDeskAction(page, 'Receive');
  }
  await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
}

/**
 * The bank sale from the desk of a wallet that holds coins: Send or sell › Sell in the glass design, To bank of the Send
 * page without it. A desk that still welcomes an empty wallet loads the payment it received first.
 */
export async function openSellFromDesk(page: Page): Promise<void> {
  if (!glassOn()) {
    await chooseDeskAction(page, 'Send');
    await walletPage(page, 'Send').getByRole('button', { name: 'To bank', exact: true }).click({ timeout: 30_000 });
    return;
  }
  const action = page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Send or sell' });
  await expectDesk(page);
  if (!(await action.isVisible())) await reloadUntilShown(page, action);
  await action.click();
  await deskChoice(page, 'Send')
    .getByRole('button', { name: /^Sell / })
    .click({ timeout: 30_000 });
}

/** The page a sale of openSellFromDesk was opened from: the selection in the glass design, the camera page without it. */
export async function expectSellOrigin(page: Page): Promise<void> {
  if (glassOn()) {
    await expect(page).toHaveURL(/\/wallet\/send\/choice(\?|$)/, { timeout: 30_000 });
    await expect(deskChoice(page, 'Send')).toBeVisible();
  } else await expect(page).toHaveURL(/\/wallet\/send(\?|$)/, { timeout: 30_000 });
}

/** From there (expectSellOrigin) back to the desk. */
export async function leaveSellOrigin(page: Page): Promise<void> {
  await expectSellOrigin(page);
  if (!glassOn()) return backToDesk(page, 'Send');
  await walletPage(page, 'Send').getByRole('button', { name: 'Back' }).click();
  await expectDesk(page);
}

/** From there (expectSellOrigin) into the sale again. */
export async function reopenSell(page: Page): Promise<void> {
  await expectSellOrigin(page);
  const sell = glassOn()
    ? deskChoice(page, 'Send').getByRole('button', { name: /^Sell / })
    : walletPage(page, 'Send').getByRole('button', { name: 'To bank', exact: true });
  await sell.click();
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
 * Whether the Bitcoin account of a Regtest session is only a part of its asset for a wallet-api answering `config`
 * (partOfAsset of src/components/home/wallet/passkey-desk.tsx): Lightning is on (as in sendRecipientLabel), or wallet-api
 * offers another network of the test asset (sharesTestAsset of passkey-network-mode.ts). Without wallet-api's portfolio
 * the home then shows neither the total nor the chart of that account.
 */
export function regtestAccountPartial(config: unknown): boolean {
  const { networks } = (config ?? {}) as { networks?: unknown };
  return (
    sendRecipientLabel(config) === SEND_RECIPIENT_LABEL.any ||
    ['BitcoinTestnet4', 'BitcoinMutinynet', 'Waystone'].some((id) => ownTrue(networks, id))
  );
}

/**
 * The way from the camera of Send to an address by hand: its tile Enter or, in the glass design, the button Enter address,
 * which shows while there is no camera picture (the browsers of the harness have no camera, fixtures/qr-camera.ts aside).
 */
export function enterAddress(camera: Locator): Locator {
  return camera.getByRole('button', { name: glassOn() ? 'Enter address' : 'Enter', exact: true });
}

/**
 * On the open Send page (its camera): enterAddress opens the sheet «Enter address», in the glass design the form of Send.
 * Its recipient field carries the label of the wallet-api of `env` (sendRecipientLabel). Returns the sheet or the form,
 * and that field.
 */
export async function openManualRecipient(
  page: Page,
  env: WalletApiConfigEnv,
): Promise<{ dialog: Locator; field: Locator }> {
  await enterAddress(walletPage(page, cameraTitle())).click();
  const label = sendRecipientLabel(await walletApiConfig(env));
  if (glassOn()) {
    const form = walletPage(page, 'Send').getByTestId('passkey-send-form');
    const field = form.getByRole('textbox', { name: label, exact: true });
    await expect(field).toBeVisible();
    return { dialog: form, field };
  }
  const dialog = page.getByRole('dialog', { name: 'Enter address' });
  const field = dialog.getByRole('textbox', { name: label, exact: true });
  await expect(field).toBeVisible();
  await expect(dialog.getByRole('textbox')).toHaveCount(1);
  return { dialog, field };
}

/**
 * Glass design, from the desk: the form of Send with the amount and the address, over the row Send of the selection. The
 * welcome view of an empty wallet offers no Send, so there the form opens by its address.
 */
export async function openSendForm(page: Page): Promise<Locator> {
  const form = walletPage(page, 'Send').getByTestId('passkey-send-form');
  const row = page.locator('.passkey-action-choice').getByRole('button', { name: /^Send Enter/ });
  const send = page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: /^Send( or sell)?$/ });
  await expect(async () => {
    if (await form.or(row).first().isVisible()) return;
    if (await page.getByTestId('passkey-welcome').isVisible()) await followAppLink(page, '/wallet/send/address');
    else await send.click({ timeout: 2_000 });
    await expect(form.or(row).first()).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 60_000 });
  if (await row.isVisible()) await row.click();
  await expect(form).toBeVisible({ timeout: 30_000 });
  return form;
}

/** The step of Send with the amount: in the glass design the form, which also holds the recipient. */
export function sendAmountStep(page: Page): Locator {
  return page.getByTestId(glassOn() ? 'passkey-send-form' : 'passkey-send-amount');
}

/** The button that leads from that step to «Check the payment»: disabled until amount and recipient can be sent. */
export function sendContinue(step: Locator): Locator {
  return step.getByRole('button', { name: glassOn() ? 'Continue to review' : 'Continue', exact: true });
}

/** Opens Send, enters the destination by hand (openManualRecipient) and returns the step with the amount. */
export async function openSendAmount(page: Page, destination: string, env: WalletApiConfigEnv): Promise<Locator> {
  await chooseDeskAction(page, 'Send');
  const { dialog, field } = await openManualRecipient(page, env);
  await field.fill(destination);
  if (glassOn()) {
    // A whole address is taken over while it is typed, any other text (a payment link) with Enter.
    const recipient = dialog.getByTestId('passkey-send-recipient');
    if (/^bitcoin:/i.test(destination)) await field.press('Enter');
    await expect(recipient).toBeVisible({ timeout: 30_000 });
    // Nothing leads on without an amount.
    await expect(sendContinue(dialog)).toBeDisabled();
    return dialog;
  }
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  const amount = sendAmountStep(page);
  await expect(amount).toBeVisible();
  return amount;
}

/** From «Check the payment» back to the step with the amount: the review's own Back, in the glass design the page's. */
export async function backToAmount(page: Page, review: Locator): Promise<void> {
  const scope = glassOn() ? walletPage(page, 'Check the payment') : review;
  await scope.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(sendAmountStep(page)).toBeVisible({ timeout: 30_000 });
}

/** The value of the network fee in the display currency on «Check the payment» (none: no element). */
export function reviewFeeFiat(review: Locator): Locator {
  return glassOn() ? review.locator('.passkey-send-fee-fiat') : review.getByTestId('passkey-review-fee-fiat');
}

/** Whole sats as «Check the payment» writes the network fee: in sats, in the glass design in the unit of the amount. */
export function shownFee(sats: number | string): string {
  if (!glassOn() || !testSwitch('walletBtcAmount')) return `${sats} sats`;
  const digits = String(sats).padStart(9, '0');
  const fraction = digits.slice(-8).replace(/0+$/, '');
  return `${digits.slice(0, -8)}${fraction ? `.${fraction}` : ''} BTC`;
}

/**
 * The whole sats of «Network fee» on the review. With `exact` the row holds nothing else but wallet-api's value of the
 * fee in the display currency, "≈ CHF 0.41" (walletFiatValues).
 */
export async function reviewFeeSats(review: Locator, options: { exact?: boolean } = {}): Promise<number> {
  const row = review.locator('dl > div').filter({ has: review.page().locator('dt', { hasText: 'Network fee' }) });
  const text = ((await row.locator('dd').textContent()) ?? '').trim();
  const [, amount, unit, rest] = /^(\d+(?:\.\d{1,8})?) (sats|BTC)(.*)$/s.exec(text) ?? [];
  const fee = unit === 'BTC' ? Math.round(Number(amount) * 100_000_000) : Number(amount);
  expect(Number.isInteger(fee) && fee > 0, `network fee ${text}`).toBe(true);
  expect(`${amount} ${unit}`, 'the network fee as the review writes it').toBe(shownFee(fee));
  if (options.exact) expect(rest).toMatch(/^(?:≈ (?:CHF|€|\$)\s?\d+\.\d{2})?$/);
  return fee;
}
