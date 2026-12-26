// The browser side of the WebAuthn fallback of the staff YubiKey proof: used only when the local signing helper does
// not answer. The API sends the options (challenge, RP ID = the exact host of this page, touch only: no PIN), the
// browser asks the YubiKey for a touch, and the answer goes back to the API as base64url. The API decides whether the
// key is a genuine YubiKey (attestation) and whether it is registered for the account.

export interface WebAuthnCredentialDescriptor {
  type: 'public-key';
  id: string; // base64url
}

export interface HardwareKeyWebAuthnRegistrationOptions {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: { type: 'public-key'; alg: number }[];
  timeout: number;
  attestation: AttestationConveyancePreference;
  authenticatorSelection: AuthenticatorSelectionCriteria;
  excludeCredentials: WebAuthnCredentialDescriptor[];
  hints?: string[];
}

export interface HardwareKeyWebAuthnLoginOptions {
  challenge: string;
  rpId: string;
  allowCredentials: WebAuthnCredentialDescriptor[];
  userVerification: UserVerificationRequirement;
  timeout: number;
  hints?: string[];
}

export interface HardwareKeyWebAuthnRegistration {
  credentialId: string;
  clientDataJSON: string;
  attestationObject: string;
}

export interface HardwareKeyWebAuthnAssertion {
  credentialId: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

// unsupported: this browser has no WebAuthn
// cancelled: the person cancelled the prompt of the browser, or did not touch the YubiKey in time
// registered: the YubiKey already holds a credential of this account (create() with excludeCredentials)
// failed: any other refusal of the browser or the authenticator
export type HardwareKeyWebAuthnErrorKind = 'unsupported' | 'cancelled' | 'registered' | 'failed';

export class HardwareKeyWebAuthnError extends Error {
  constructor(
    readonly kind: HardwareKeyWebAuthnErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'HardwareKeyWebAuthnError';
  }
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential === 'function' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.credentials?.create === 'function' &&
    typeof navigator.credentials?.get === 'function'
  );
}

export function toBase64Url(buffer: ArrayBuffer | ArrayBufferView): string {
  const bytes = ArrayBuffer.isView(buffer)
    ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    : new Uint8Array(buffer);
  let binary = '';
  bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function descriptors(list: WebAuthnCredentialDescriptor[]): PublicKeyCredentialDescriptor[] {
  return list.map((d) => ({ type: 'public-key', id: fromBase64Url(d.id) as BufferSource }));
}

function toError(error: unknown, registration: boolean): HardwareKeyWebAuthnError {
  const name = (error as { name?: string } | undefined)?.name;
  // the browser answers a cancelled prompt and a timeout alike, so as not to tell a page whether a key exists
  if (name === 'NotAllowedError' || name === 'AbortError')
    return new HardwareKeyWebAuthnError('cancelled', 'The YubiKey prompt was cancelled or timed out');
  if (registration && name === 'InvalidStateError')
    return new HardwareKeyWebAuthnError('registered', 'This YubiKey is registered for the account already');
  if (name === 'NotSupportedError') return new HardwareKeyWebAuthnError('unsupported', 'WebAuthn is not supported');
  return new HardwareKeyWebAuthnError('failed', (error as Error | undefined)?.message ?? 'WebAuthn failed');
}

export async function createHardwareKeyCredential(
  options: HardwareKeyWebAuthnRegistrationOptions,
): Promise<HardwareKeyWebAuthnRegistration> {
  if (!isWebAuthnSupported()) throw new HardwareKeyWebAuthnError('unsupported', 'WebAuthn is not supported');

  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.create({
      publicKey: {
        challenge: fromBase64Url(options.challenge),
        rp: options.rp,
        user: { ...options.user, id: fromBase64Url(options.user.id) },
        pubKeyCredParams: options.pubKeyCredParams,
        timeout: options.timeout,
        attestation: options.attestation,
        authenticatorSelection: options.authenticatorSelection,
        excludeCredentials: descriptors(options.excludeCredentials),
        ...(options.hints && { hints: options.hints }),
      } as PublicKeyCredentialCreationOptions,
    })) as PublicKeyCredential | null;
  } catch (e) {
    throw toError(e, true);
  }
  if (!credential) throw new HardwareKeyWebAuthnError('cancelled', 'The browser returned no credential');

  const response = credential.response as AuthenticatorAttestationResponse;
  return {
    credentialId: toBase64Url(credential.rawId),
    clientDataJSON: toBase64Url(response.clientDataJSON),
    attestationObject: toBase64Url(response.attestationObject),
  };
}

// signal: aborts the open prompt of the browser (its promise then fails like a cancelled prompt), for example when the
// page that started it goes away; a browser keeps one prompt at a time, so a new page could not start its own
export async function getHardwareKeyAssertion(
  options: HardwareKeyWebAuthnLoginOptions,
  signal?: AbortSignal,
): Promise<HardwareKeyWebAuthnAssertion> {
  if (!isWebAuthnSupported()) throw new HardwareKeyWebAuthnError('unsupported', 'WebAuthn is not supported');

  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.get({
      publicKey: {
        challenge: fromBase64Url(options.challenge),
        rpId: options.rpId,
        allowCredentials: descriptors(options.allowCredentials),
        userVerification: options.userVerification,
        timeout: options.timeout,
        ...(options.hints && { hints: options.hints }),
      } as PublicKeyCredentialRequestOptions,
      ...(signal && { signal }),
    })) as PublicKeyCredential | null;
  } catch (e) {
    throw toError(e, false);
  }
  if (!credential) throw new HardwareKeyWebAuthnError('cancelled', 'The browser returned no credential');

  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    credentialId: toBase64Url(credential.rawId),
    clientDataJSON: toBase64Url(response.clientDataJSON),
    authenticatorData: toBase64Url(response.authenticatorData),
    signature: toBase64Url(response.signature),
  };
}
