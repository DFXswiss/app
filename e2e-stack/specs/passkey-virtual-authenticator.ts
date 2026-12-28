import { spawn } from 'node:child_process';
import net from 'node:net';
import type { Page } from '@playwright/test';

/** Loc relying party. The stack hostname `frontend` is not that host. */
export const PASSKEY_PAGE_ORIGIN = 'http://localhost:3001';

/**
 * The sign-in of the DFX Web Wallet at rest: the choice /wallet rests on after the prompt it opened by itself was
 * refused or dismissed, or the login card (a wallet subpage, a signed-out or locked tab).
 */
export const SIGN_IN = /^(Log in with your passkey|Do you already have a DFX Web Wallet\?)$/;

/**
 * /wallet opens the passkey prompt by itself (CONTRIBUTING.md, "The passkey prompt of `/wallet`"). The page's browser
 * refuses such a prompt until the visitor clicked or pressed a key in the document, with the NotAllowedError of a
 * browser that wants a gesture first, so a case that is not about the automatic start signs in with its own click. Only
 * `get` is refused: a creation always follows a click.
 */
export async function refusePromptBeforeClick(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let clicked = false;
    const note = () => {
      clicked = true;
    };
    window.addEventListener('pointerdown', note, { capture: true });
    window.addEventListener('keydown', note, { capture: true });
    const credentials = navigator.credentials;
    if (!credentials) return;
    const nativeGet = credentials.get.bind(credentials);
    credentials.get = ((options?: CredentialRequestOptions) =>
      clicked
        ? nativeGet(options)
        : Promise.reject(
            new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'),
          )) as CredentialsContainer['get'];
  });
}

/**
 * Chromium virtual authenticator plus a PRF wrapper.
 *
 * The virtual authenticator signs the attestation and the assertion, which is what the API checks.
 * It does not return PRF output. The wrapper keeps those bytes and, only when PRF is missing, adds
 * a fixed 32-byte result. The wallet strips that result before the request leaves the tab. The same
 * bytes on create and get keep the seed check stable for this browser profile. A prompt before the first click is
 * refused ({@link refusePromptBeforeClick}).
 */
export async function installVirtualPasskey(page: Page): Promise<void> {
  await refusePromptBeforeClick(page);
  await page.addInitScript(() => {
    const prf = new Uint8Array(32);
    for (let index = 0; index < prf.length; index += 1) prf[index] = (index * 7 + 3) & 255;

    const credentials = navigator.credentials;
    if (credentials && typeof credentials.create === 'function' && typeof credentials.get === 'function') {
      const nativeCreate = credentials.create.bind(credentials);
      const nativeGet = credentials.get.bind(credentials);

      function withoutPrf(options: CredentialCreationOptions | CredentialRequestOptions | undefined) {
        const publicKey = options?.publicKey;
        const extensions = publicKey?.extensions as Record<string, unknown> | undefined;
        if (!publicKey || !extensions) return options;
        const next = { ...extensions };
        delete next.prf;
        return { ...options, publicKey: { ...publicKey, extensions: next } };
      }

      function withPrf(credential: PublicKeyCredential | null): PublicKeyCredential | null {
        if (!credential || typeof credential.getClientExtensionResults !== 'function') return credential;
        const nativeResults = credential.getClientExtensionResults.bind(credential);
        const report = () => {
          const results = nativeResults() as { prf?: { results?: { first?: BufferSource } } };
          if (results.prf?.results?.first) return results;
          return { ...results, prf: { results: { first: new Uint8Array(prf) } } };
        };
        credential.getClientExtensionResults = report as PublicKeyCredential['getClientExtensionResults'];
        return credential;
      }

      credentials.create = (async (options?: CredentialCreationOptions) => {
        const created = (await nativeCreate(
          withoutPrf(options) as CredentialCreationOptions,
        )) as PublicKeyCredential | null;
        return withPrf(created);
      }) as CredentialsContainer['create'];

      credentials.get = (async (options?: CredentialRequestOptions) => {
        const asserted = (await nativeGet(
          withoutPrf(options) as CredentialRequestOptions,
        )) as PublicKeyCredential | null;
        return withPrf(asserted);
      }) as CredentialsContainer['get'];
    }

    const webAuthn = window.PublicKeyCredential as
      { getClientCapabilities?: () => Promise<Record<string, boolean>> } | undefined;
    const readCapabilities = webAuthn?.getClientCapabilities?.bind(webAuthn);
    if (webAuthn && readCapabilities) {
      webAuthn.getClientCapabilities = async () => {
        const capabilities = await readCapabilities();
        if (capabilities['extension:prf'] === false) capabilities['extension:prf'] = true;
        return capabilities;
      };
    }

    try {
      Object.defineProperty(navigator, 'userActivation', {
        configurable: true,
        get: () => ({ isActive: true, hasBeenActive: true }),
      });
    } catch {
      // The click's own activation still applies when the browser refuses the override.
    }
  });

  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.end();
      resolve(true);
    });
    socket.setTimeout(500, () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('error', () => resolve(false));
  });
}

/**
 * The wallet package maps the page host onto its relying-party environments; only `localhost` is the
 * loc relying party, and only a local, DEV or STG page host shows the payment simulations
 * (src/util/test-network.ts). The `/wallet` unlock-form cases and the simulation cases therefore open
 * the page through this forwarder; other specs stay on `http://frontend.e2e.test`.
 */
export async function ensurePasskeyPage(): Promise<void> {
  if (await portOpen(3001)) return;
  await new Promise<void>((resolve, reject) => {
    const child = spawn('socat', ['TCP-LISTEN:3001,bind=127.0.0.1,fork,reuseaddr', 'TCP:frontend:80'], {
      stdio: 'ignore',
      detached: true,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (await portOpen(3001)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The passkey page forwarder is not listening on 127.0.0.1:3001');
}
