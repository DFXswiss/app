/**
 * Stand-in for the YubiKey in the WebAuthn fallback of the staff login (hardware-key.spec.ts). Only the authenticator is
 * replaced: the page's navigator.credentials.create/get hand the options to Node (page.exposeFunction), and Node answers
 * byte for byte as a YubiKey does - a packed attestation signed with the attestation key of this run's FIDO test chain
 * (scripts/fido-test-chain.mjs, x5c = that attestation certificate alone), authenticator data with the SHA-256 of the RP
 * ID, the touch flag (UP, no UV: no PIN), the signature counter and the COSE key of the credential, and assertions
 * signed by the credential's own P-256 key with a counter that grows with every signature. The client data names the
 * page's own origin. The gate, the API (api-webauthn, which trusts the root of the chain in loc only) and the database
 * are real.
 *
 * Unlike a browser, the stand-in answers get() with the credential it holds even when allowCredentials does not name
 * it: the API then receives the answer of a credential that is not the account's, which is what the wrong-key case
 * checks; a case sets honorAllowList for the browser's own behaviour, which ends such a prompt with NotAllowedError.
 * create() refuses a credential in excludeCredentials with InvalidStateError, as a YubiKey does. In mode
 * 'cancel' both answer NotAllowedError, as the browser does for a cancelled or timed-out prompt.
 *
 * The gate starts the sign-in prompt (get) by itself as soon as its page is in front (visible and focused), and the
 * stand-in answers it at once: a case reaches the touch without a click. A page of this harness is in front (Playwright
 * emulates the focus of every page); a case that wants the waiting screen of the gate takes over the page's visibility
 * and focus with controlPageFront and brings the page to the front with setPageFront.
 */
import type { Page, Route } from '@playwright/test';
import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  KeyObject,
  randomBytes,
  sign,
  X509Certificate,
} from 'crypto';
import { queryOne } from './db';
import { approvePlantedKey } from './hardware-key-proof';

// AAGUID of the YubiKey 5 series (NFC), as the attestation certificate of the test chain names it
const YUBIKEY_AAGUID = Buffer.from('ee882879721c491397753dfcce97072a', 'hex');
const FLAG_UP = 0x01; // user present: the touch
const FLAG_AT = 0x40; // attested credential data follows
const COSE_ALG_ES256 = -7;

/** The API process with the WebAuthn origin http://localhost:3001 (compose.yml, api-webauthn). */
const WEBAUTHN_API_URL = process.env.E2E_WEBAUTHN_API_URL ?? 'http://api-webauthn:3000';
/** The API base the app bundle calls (images/frontend/Dockerfile, REACT_APP_API_URL). */
const PAGE_API_ORIGIN = 'http://localhost:3000';

function fromEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: start the stack with scripts/up.sh, which generates the test chain`);
  return Buffer.from(value, 'base64').toString();
}

const sha256 = (data: Buffer | string): Buffer => createHash('sha256').update(data).digest();

// --- CBOR (writer only: what an authenticator writes) --- //

type Cbor = number | string | Buffer | Cbor[] | Map<number | string, Cbor>;

function cborHead(major: number, value: number): Buffer {
  if (value < 24) return Buffer.from([(major << 5) | value]);
  if (value < 0x100) return Buffer.from([(major << 5) | 24, value]);
  if (value < 0x10000) return Buffer.from([(major << 5) | 25, value >> 8, value & 0xff]);
  const head = Buffer.alloc(5);
  head[0] = (major << 5) | 26;
  head.writeUInt32BE(value, 1);
  return head;
}

function cbor(value: Cbor): Buffer {
  if (typeof value === 'number') return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
  if (typeof value === 'string') {
    const text = Buffer.from(value, 'utf8');
    return Buffer.concat([cborHead(3, text.length), text]);
  }
  if (Buffer.isBuffer(value)) return Buffer.concat([cborHead(2, value.length), value]);
  if (Array.isArray(value)) return Buffer.concat([cborHead(4, value.length), ...value.map(cbor)]);
  return Buffer.concat([cborHead(5, value.size), ...[...value.entries()].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
}

// --- THE STAND-IN YUBIKEY --- //

/** One YubiKey with one FIDO credential (P-256), as it exists after a create() for this relying party. */
export class FakeYubiKey {
  readonly credentialId = randomBytes(64);
  readonly keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  signCount = 0;

  /** base64url, as the API stores it in hardware_key."credentialId" */
  get id(): string {
    return this.credentialId.toString('base64url');
  }

  private get spki(): Buffer {
    return this.keys.publicKey.export({ type: 'spki', format: 'der' });
  }

  /** As hardware_key.fingerprint holds it: SHA256:<base64 without padding> of the SubjectPublicKeyInfo */
  get fingerprint(): string {
    return `SHA256:${sha256(this.spki).toString('base64').replace(/=+$/, '')}`;
  }

  /** As hardware_key."publicKey" holds it: algorithm and SubjectPublicKeyInfo */
  get publicKeyLine(): string {
    return `webauthn-es256 ${this.spki.toString('base64')}`;
  }

  private cose(): Buffer {
    const jwk = this.keys.publicKey.export({ format: 'jwk' });
    return cbor(
      new Map<number, Cbor>([
        [1, 2], // kty EC2
        [3, COSE_ALG_ES256],
        [-1, 1], // crv P-256
        [-2, Buffer.from(jwk.x as string, 'base64url')],
        [-3, Buffer.from(jwk.y as string, 'base64url')],
      ]),
    );
  }

  private static clientData(type: string, request: CeremonyRequest): Buffer {
    return Buffer.from(
      JSON.stringify({ type, challenge: request.challenge, origin: request.origin, crossOrigin: false }),
      'utf8',
    );
  }

  private header(rpId: string, flags: number): Buffer {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.signCount, 0);
    return Buffer.concat([sha256(rpId), Buffer.from([flags]), counter]);
  }

  /** The answer to navigator.credentials.create(): a packed attestation of this run's test chain. */
  create(request: CeremonyRequest, attestation: { certificate: Buffer; key: KeyObject }): Registration {
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(this.credentialId.length, 0);
    const authData = Buffer.concat([
      this.header(request.rpId, FLAG_UP | FLAG_AT),
      YUBIKEY_AAGUID,
      idLength,
      this.credentialId,
      this.cose(),
    ]);
    const clientDataJSON = FakeYubiKey.clientData('webauthn.create', request);
    const statement = new Map<string, Cbor>([
      ['alg', COSE_ALG_ES256],
      ['sig', sign('sha256', Buffer.concat([authData, sha256(clientDataJSON)]), attestation.key)],
      ['x5c', [attestation.certificate]],
    ]);
    const attestationObject = cbor(
      new Map<string, Cbor>([
        ['fmt', 'packed'],
        ['attStmt', statement],
        ['authData', authData],
      ]),
    );
    return {
      credentialId: this.id,
      clientDataJSON: clientDataJSON.toString('base64url'),
      attestationObject: attestationObject.toString('base64url'),
    };
  }

  /** The answer to navigator.credentials.get(): the touch, signed by the credential key, with the next counter. */
  get(request: CeremonyRequest): Assertion {
    this.signCount += 1;
    const authenticatorData = this.header(request.rpId, FLAG_UP);
    const clientDataJSON = FakeYubiKey.clientData('webauthn.get', request);
    const signature = sign('sha256', Buffer.concat([authenticatorData, sha256(clientDataJSON)]), this.keys.privateKey);
    return {
      credentialId: this.id,
      clientDataJSON: clientDataJSON.toString('base64url'),
      authenticatorData: authenticatorData.toString('base64url'),
      signature: signature.toString('base64url'),
    };
  }
}

interface CeremonyRequest {
  challenge: string; // base64url
  rpId: string;
  origin: string; // the page's origin, as the browser writes it into the client data
  credentialIds: string[]; // create: excludeCredentials; get: allowCredentials (base64url)
}

interface Registration {
  credentialId: string;
  clientDataJSON: string;
  attestationObject: string;
}

interface Assertion {
  credentialId: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

type Answer = Registration | Assertion | { error: string };

/** The YubiKey plugged in (a case may swap it while the page runs) and what the page asked of it. */
export interface FakeWebAuthnState {
  key: FakeYubiKey;
  // touch: the YubiKey answers; cancel: the prompt is cancelled or runs out, so the browser answers NotAllowedError
  mode: 'touch' | 'cancel';
  // true: get() answers as a browser does - a credential that allowCredentials does not name is never offered, and the
  // prompt ends with NotAllowedError (see the header for the default)
  honorAllowList?: boolean;
  created: string[]; // credential ids of the answered create() calls
  asserted: string[]; // credential ids of the answered get() calls
  requests: CeremonyRequest[];
}

/** The attestation of a YubiKey of this run's FIDO test chain, for a registration (FakeYubiKey.create). */
export function fidoTestAttestation(): { certificate: Buffer; key: KeyObject } {
  return {
    certificate: new X509Certificate(fromEnv('E2E_WEBAUTHN_TEST_LEAF_CERT')).raw,
    key: createPrivateKey(fromEnv('E2E_WEBAUTHN_TEST_LEAF_KEY')),
  };
}

/**
 * Answers navigator.credentials in this page (and every page it navigates to) with the YubiKey of the state. Call
 * before the first navigation.
 */
export async function serveFakeWebAuthn(page: Page, key: FakeYubiKey = new FakeYubiKey()): Promise<FakeWebAuthnState> {
  const state: FakeWebAuthnState = { key, mode: 'touch', created: [], asserted: [], requests: [] };
  const attestation = fidoTestAttestation();

  await page.exposeFunction('__e2eFakeYubiKey', (kind: 'create' | 'get', request: CeremonyRequest): Answer => {
    state.requests.push(request);
    if (state.mode === 'cancel') return { error: 'NotAllowedError' };
    if (kind === 'create') {
      // a YubiKey that holds an excluded credential refuses a second one for the same account
      if (request.credentialIds.includes(state.key.id)) return { error: 'InvalidStateError' };
      state.created.push(state.key.id);
      return state.key.create(request, attestation);
    }
    if (state.honorAllowList && !request.credentialIds.includes(state.key.id)) return { error: 'NotAllowedError' };
    state.asserted.push(state.key.id);
    return state.key.get(request);
  });

  await page.addInitScript(() => {
    const toBase64Url = (data: BufferSource): string => {
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      let binary = '';
      bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
      return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    };
    const toBuffer = (value: string): ArrayBuffer => {
      const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
      const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes.buffer;
    };
    const ids = (list?: PublicKeyCredentialDescriptor[]): string[] => (list ?? []).map((d) => toBase64Url(d.id));

    const answer = async (kind: 'create' | 'get', options?: CredentialCreationOptions | CredentialRequestOptions) => {
      const publicKey = options?.publicKey as
        (PublicKeyCredentialCreationOptions & PublicKeyCredentialRequestOptions) | undefined;
      if (!publicKey) throw new DOMException('Only public-key credentials', 'NotSupportedError');
      // the binding of page.exposeFunction, looked up at the call
      const yubiKey = (window as unknown as { __e2eFakeYubiKey: (kind: string, request: unknown) => Promise<unknown> })
        .__e2eFakeYubiKey;
      const reply = (await yubiKey(kind, {
        challenge: toBase64Url(publicKey.challenge),
        rpId: kind === 'create' ? publicKey.rp.id : publicKey.rpId,
        origin: location.origin,
        credentialIds: ids(kind === 'create' ? publicKey.excludeCredentials : publicKey.allowCredentials),
      })) as Record<string, string>;
      if (reply.error) throw new DOMException(reply.error, reply.error);

      const response =
        kind === 'create'
          ? { clientDataJSON: toBuffer(reply.clientDataJSON), attestationObject: toBuffer(reply.attestationObject) }
          : {
              clientDataJSON: toBuffer(reply.clientDataJSON),
              authenticatorData: toBuffer(reply.authenticatorData),
              signature: toBuffer(reply.signature),
              userHandle: null,
            };
      return {
        id: reply.credentialId,
        rawId: toBuffer(reply.credentialId),
        type: 'public-key',
        authenticatorAttachment: 'cross-platform',
        response,
        getClientExtensionResults: () => ({}),
      };
    };

    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        create: (options?: CredentialCreationOptions) => answer('create', options),
        get: (options?: CredentialRequestOptions) => answer('get', options),
      },
    });
  });

  return state;
}

/** Whether the page is visible (document.visibilityState) and its window focused (document.hasFocus()). */
export interface PageFront {
  visible: boolean;
  focused: boolean;
}

/**
 * The page's visibility and focus as the case sets them, in this page and every page it navigates to; each document
 * starts with initial (default: in the background). Call before the first navigation.
 */
export async function controlPageFront(
  page: Page,
  initial: PageFront = { visible: false, focused: false },
): Promise<void> {
  await page.addInitScript((start: PageFront) => {
    const front = { ...start };
    (window as unknown as { __e2ePageFront: PageFront }).__e2ePageFront = front;
    Object.defineProperty(Document.prototype, 'visibilityState', {
      configurable: true,
      get: () => (front.visible ? 'visible' : 'hidden'),
    });
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => !front.visible });
    Document.prototype.hasFocus = () => front.focused;
  }, initial);
}

/**
 * Changes the visibility and focus of a page under controlPageFront, with the events of a browser: visibilitychange on
 * the document when the visibility changes, focus on the window when it gains the focus.
 */
export async function setPageFront(page: Page, next: PageFront): Promise<void> {
  await page.evaluate((to: PageFront) => {
    const front = (window as unknown as { __e2ePageFront: PageFront }).__e2ePageFront;
    const visibilityChanged = front.visible !== to.visible;
    const gainedFocus = !front.focused && to.focused;
    front.visible = to.visible;
    front.focused = to.focused;
    if (visibilityChanged) document.dispatchEvent(new Event('visibilitychange'));
    if (gainedFocus) window.dispatchEvent(new Event('focus'));
  }, next);
}

/** The URL of a request of the page on the API process with the WebAuthn origin (api-webauthn). */
export function webAuthnApiUrl(pageUrl: string): string {
  const url = new URL(pageUrl);
  return `${WEBAUTHN_API_URL}${url.pathname}${url.search}`;
}

/**
 * Sends the API requests of this page to the API process with the WebAuthn origin (api-webauthn) instead of front-api,
 * whose API (the api service) takes WebAuthn from the staff dashboard only. Both processes share the database.
 * /v1/wallet stays on front-api (wallet-api).
 */
export async function useWebAuthnApi(page: Page): Promise<void> {
  await page.route(`${PAGE_API_ORIGIN}/**`, async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/v1/wallet')) return route.continue();
    return route.continue({ url: webAuthnApiUrl(route.request().url()) });
  });
}

/**
 * Plants an active WebAuthn credential of this stand-in YubiKey as the starting state of a case, with the columns the
 * API's registration writes (method WebAuthn, credential id, counter 0, AAGUID; no firmware or serial). The
 * attestation was checked at registration, which this row skips; the public key is real, so the API verifies every
 * assertion of the key. It is planted approved by an admin (approvePlantedKey), unless the case asks for one without
 * approval (`approved` false).
 */
export async function plantWebAuthnKey(userDataId: number, key: FakeYubiKey, approved = true): Promise<number> {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO hardware_key ("userDataId", fingerprint, "publicKey", method, "credentialId", "signCount", aaguid, firmware, serial, attestation, "attestationIntermediate", status)
     VALUES ($1, $2, $3, 'WebAuthn', $4, 0, $5, NULL, NULL, 'e2e placeholder', 'e2e placeholder', 'Active') RETURNING id`,
    [userDataId, key.fingerprint, key.publicKeyLine, key.id, YUBIKEY_AAGUID.toString('hex')],
  );
  if (!row) throw new Error('planting the WebAuthn key returned no row');
  if (approved) await approvePlantedKey(row.id);
  return row.id;
}
