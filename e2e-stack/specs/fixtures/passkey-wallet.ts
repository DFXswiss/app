import { expect, type CDPSession, type Locator, type Page } from '@playwright/test';
import { ensurePasskeyPage, PASSKEY_PAGE_ORIGIN } from '../passkey-virtual-authenticator';

/**
 * The passkey wallet against the real wallet-api (compose.yml). These helpers drive the screens the way a
 * visitor does; they plant no session and answer no request. What they set up is the device: a Chromium
 * virtual authenticator with the PRF extension, so registration and login run real WebAuthn ceremonies and the
 * wallet derives its seed from a real PRF output.
 *
 * Use them for the passkey wallet only. `installVirtualPasskey` (passkey-virtual-authenticator.ts) stays for the
 * specs that never reach wallet-api: it adds a fixed PRF result in the page, which a wallet-api run does not need.
 */

export { PASSKEY_PAGE_ORIGIN };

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
};

function base64UrlOfBase64(value: string): string {
  return value.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * A platform authenticator with resident keys, user verification and the PRF extension (CTAP 2.1
 * hmac-secret), as a phone or laptop passkey provider. Chromium computes the PRF output itself, the same for
 * registration and every login of that passkey.
 */
export async function installPrfAuthenticator(page: Page): Promise<VirtualPasskeyDevice> {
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
      hasPrf: true,
      automaticPresenceSimulation: true,
    },
  });
  const passkeys = async (): Promise<StoredPasskey[]> =>
    ((await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials as StoredPasskey[]).map((stored) => ({
      ...stored,
      credentialId: base64UrlOfBase64(stored.credentialId),
    }));
  return {
    authenticatorId,
    passkeys,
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
  };
}

/** Opens `/wallet` (or a wallet subpage) on the loc relying party and waits for the passkey login form. */
export async function openWallet(page: Page, path = '/wallet'): Promise<void> {
  await ensurePasskeyPage();
  await page.goto(`${PASSKEY_PAGE_ORIGIN}${path}${path.includes('?') ? '&' : '?'}lang=en`);
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
}

/**
 * Opens `/wallet` (or a wallet subpage) in a browser that has an open wallet already: the session it kept opens again
 * without a passkey sign-in, and the desk shows.
 */
export async function openKeptWallet(page: Page, path = '/wallet'): Promise<void> {
  await ensurePasskeyPage();
  await page.goto(`${PASSKEY_PAGE_ORIGIN}${path}${path.includes('?') ? '&' : '?'}lang=en`);
  await expectDesk(page);
}

/**
 * Removes what this browser keeps for a reload (the entry in the wallet's IndexedDB store and its end-time marker in
 * localStorage) without ending the session on wallet-api: the state of a browser that keeps no session while the token
 * stays valid, for a case that still needs the token after the next load. The next load shows the login form.
 */
export async function dropKeptSession(page: Page): Promise<void> {
  const removed = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        window.localStorage.removeItem('dfx.wallet.reload.v1');
        const open = indexedDB.open('dfx-wallet');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const transaction = db.transaction(Array.from(db.objectStoreNames), 'readwrite');
          let count = 0;
          for (const name of Array.from(db.objectStoreNames)) {
            const cursor = transaction.objectStore(name).openCursor();
            cursor.onsuccess = () => {
              const row = cursor.result;
              if (!row) return;
              const value = (row.value as { value?: unknown })?.value ?? row.value;
              if (typeof (value as { token?: unknown })?.token === 'string') {
                row.delete();
                count += 1;
              }
              row.continue();
            };
          }
          transaction.oncomplete = () => {
            db.close();
            resolve(count);
          };
          transaction.onerror = () => reject(transaction.error);
        };
      }),
  );
  expect(removed, 'the kept session entry').toBe(1);
}

/** The unlocked wallet desk: Settings, Receive and Send. */
export async function expectDesk(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Receive', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
}

/**
 * Creates a new wallet the way a visitor does on a device without a passkey of this site: Log in finds no
 * passkey, the visitor opens a new account, names the wallet and creates it; the browser saves a new passkey,
 * wallet-api registers it and the desk opens.
 */
export async function registerWallet(page: Page, walletName?: string): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Do you already have an account?')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Open a new account' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to your DFX wallet' })).toBeVisible();
  if (walletName !== undefined) await page.getByLabel('Wallet name').fill(walletName);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expectDesk(page);
}

/** Logs in with the passkey the device holds and waits for the desk. */
export async function loginWallet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Log in' }).click();
  await expectDesk(page);
}

/**
 * Settings › Use another passkey: ends the open wallet in this browser, also for the next load (the session a reload
 * would open is removed), and the login form shows.
 */
export async function signOutWallet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Use another passkey' }).click();
  await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
}

/**
 * Counts the passkey sign-ins the page starts from now on: each one asks wallet-api for its challenge
 * (`authenticate/begin`) before the browser's passkey prompt.
 */
export function countPasskeySignIns(page: Page): () => number {
  let signIns = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/wallet/authenticate/begin')) signIns += 1;
  });
  return () => signIns;
}

/**
 * The desk loads the wallet when it opens and when the visitor asks for it: Settings › Reload data. A payment
 * that arrives later shows up after such a reload. Reloads, as a visitor would, until `shown` is visible; each
 * round waits for «Data reloaded.» and closes the sheet again.
 */
export async function reloadUntilShown(page: Page, shown: Locator, timeoutMs = 90_000): Promise<void> {
  const started = Date.now();
  for (;;) {
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Reload data' })).toHaveCount(0);
    if (await shown.isVisible()) return;
    if (Date.now() - started > timeoutMs) {
      await expect(shown, `still not shown after reloading for ${timeoutMs} ms`).toBeVisible({ timeout: 1 });
    }
    // A reload asks wallet-api for the balance history, which it allows 10 times a minute per account.
    await page.waitForTimeout(6_000);
  }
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
  await expect(page.getByRole('button', { name: 'Export recovery phrase' })).toHaveCount(0);
  return mnemonic;
}

/** Opens Receive from the desk and returns the receive address it shows. */
export async function openReceiveAddress(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  const receive = walletPage(page, 'Receive');
  await expect(receive.getByRole('heading', { level: 1, name: 'Receive' })).toBeVisible();
  // The address is shown in groups; the paragraph carries the whole address as its accessible name.
  const address = receive.getByTestId('passkey-receive-address');
  await expect(address).toHaveAttribute('aria-label', /^bcrt1q[02-9ac-hj-np-z]{38,58}$/, { timeout: 30_000 });
  return (await address.getAttribute('aria-label')) ?? '';
}

/** Leaves a wallet subpage through its Back control. */
export async function backToDesk(page: Page, title: string): Promise<void> {
  await walletPage(page, title).getByRole('button', { name: 'Back' }).click();
  await expectDesk(page);
}

/** Opens Send, enters the destination by hand and returns the amount step. */
export async function openSendAmount(page: Page, destination: string): Promise<Locator> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const send = walletPage(page, 'Send');
  await send.getByRole('button', { name: 'Enter', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Enter address' });
  await dialog.getByRole('textbox', { name: 'Bitcoin address' }).fill(destination);
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  const amount = page.getByTestId('passkey-send-amount');
  await expect(amount).toBeVisible();
  return amount;
}
