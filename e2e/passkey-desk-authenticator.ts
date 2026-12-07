import type { Page } from '@playwright/test';

/** Fixed credential id bytes. The mocked wallet row must use the same base64url id. */
export const DESK_CREDENTIAL_BYTES = Array.from({ length: 32 }, (_, index) => index + 3);

/** Fixed 32-byte PRF output. Registration, login and the recovery words derive from it. */
export const DESK_PRF_BYTES = Array.from({ length: 32 }, (_, index) => (index * 7 + 3) & 255);

/** Fixed second PRF output, answered when a ceremony asks for it: the slot key of imported wallets derives from it. */
export const DESK_PRF_SECOND_BYTES = Array.from({ length: 32 }, (_, index) => (index * 11 + 5) & 255);

export function deskBase64Url(bytes: number[]): string {
  return Buffer.from(bytes).toString('base64url');
}

/**
 * In-page authenticator for the handbook shots. It is not a virtual authenticator and it does not
 * produce a signature the API would accept. The full-stack spec covers that path.
 */
export async function installDeskAuthenticator(
  page: Page,
  getReturnsPrf: boolean,
  dismissFirstGet = false,
): Promise<void> {
  await page.addInitScript(
    ({ credentialBytes, prfBytes, prfSecondBytes, withPrf, dismissFirstGet: dismissGet }) => {
      const flag = '__passkeyPlatformReady';

      function bufferFrom(bytes: number[]): ArrayBuffer {
        const buffer = new ArrayBuffer(bytes.length);
        new Uint8Array(buffer).set(bytes);
        return buffer;
      }

      function base64Url(buffer: ArrayBuffer): string {
        const view = new Uint8Array(buffer);
        let binary = '';
        for (const byte of view) binary += String.fromCharCode(byte);
        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
      }

      const rawId = bufferFrom(credentialBytes);
      const prf = new Uint8Array(bufferFrom(prfBytes));
      const prfSecond = new Uint8Array(bufferFrom(prfSecondBytes));
      const id = base64Url(rawId);

      // The second PRF output only when the ceremony asks for it (`eval.second`), as an authenticator answers.
      function asksSecond(options: unknown): boolean {
        const extensions = (options as { publicKey?: { extensions?: { prf?: { eval?: { second?: unknown } } } } })
          ?.publicKey?.extensions;
        return extensions?.prf?.eval?.second !== undefined;
      }

      function credential(kind: 'create' | 'get', includePrf: boolean, second = false): PublicKeyCredential {
        const response =
          kind === 'create'
            ? {
                clientDataJSON: bufferFrom([1, 2, 3, 4]),
                attestationObject: bufferFrom([5, 6, 7, 8]),
                getTransports: () => ['internal'],
              }
            : {
                clientDataJSON: bufferFrom([1, 2, 3, 4]),
                authenticatorData: bufferFrom(Array.from({ length: 37 }, () => 0)),
                signature: bufferFrom([9, 10, 11, 12]),
                userHandle: bufferFrom([13, 14, 15, 16]),
              };
        return {
          id,
          rawId,
          type: 'public-key',
          authenticatorAttachment: 'platform',
          response,
          getClientExtensionResults: () =>
            includePrf
              ? {
                  prf: {
                    results: second
                      ? { first: new Uint8Array(prf), second: new Uint8Array(prfSecond) }
                      : { first: new Uint8Array(prf) },
                  },
                }
              : {},
        } as unknown as PublicKeyCredential;
      }

      class DeskPublicKeyCredential {
        static getClientCapabilities(): Promise<Record<string, boolean>> {
          Object.defineProperty(window, flag, { configurable: true, value: true });
          return Promise.resolve({ 'extension:prf': true });
        }
      }

      try {
        Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: DeskPublicKeyCredential });
      } catch {
        const existing = window.PublicKeyCredential as {
          getClientCapabilities?: () => Promise<Record<string, boolean>>;
        };
        if (existing) existing.getClientCapabilities = DeskPublicKeyCredential.getClientCapabilities;
      }

      try {
        Object.defineProperty(navigator, 'userActivation', {
          configurable: true,
          get: () => ({ isActive: true, hasBeenActive: true }),
        });
      } catch {
        // A browser that refuses the override still has the click's own activation.
      }

      const create = (options?: unknown) => Promise.resolve(credential('create', true, asksSecond(options)));
      let firstGet = dismissGet;
      // A spec sets window.__deskGetMode to keep the next prompts open ('hold') or to dismiss them ('fail').
      const get = (options?: unknown) => {
        const mode = (window as unknown as { __deskGetMode?: 'hold' | 'fail' }).__deskGetMode;
        if (mode === 'hold') return new Promise<never>(() => undefined);
        if (mode === 'fail') {
          return Promise.reject(
            new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'),
          );
        }
        if (firstGet) {
          firstGet = false;
          return Promise.reject(
            new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'),
          );
        }
        return Promise.resolve(credential('get', withPrf, asksSecond(options)));
      };
      const credentials = navigator.credentials;
      if (credentials) {
        credentials.create = create as unknown as CredentialsContainer['create'];
        credentials.get = get as unknown as CredentialsContainer['get'];
      } else {
        Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create, get } });
      }
    },
    {
      credentialBytes: DESK_CREDENTIAL_BYTES,
      prfBytes: DESK_PRF_BYTES,
      prfSecondBytes: DESK_PRF_SECOND_BYTES,
      withPrf: getReturnsPrf,
      dismissFirstGet,
    },
  );
}
