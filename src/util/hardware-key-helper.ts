// Client of the local signing helper on the staff Mac (loopback only, fixed port). The helper signs with the
// hardware key through the local ssh-agent; the private key never leaves the YubiKey and nothing secret reaches
// the page. The helper itself decides which origins, namespaces and message forms it accepts.

export const HARDWARE_KEY_HELPER_URL = 'http://127.0.0.1:48217';

// A helper that does not answer within this time counts as not running.
const HELPER_TIMEOUT_MS = 5000;

// The first question to the helper decides between the helper and the WebAuthn fallback: a helper that runs answers
// its status at once over the loopback, so a short wait is enough and keeps the fallback quick.
export const HELPER_PROBE_TIMEOUT_MS = 1500;

export interface HardwareKeyHelperStatus {
  version: string;
  keyPresent: boolean;
  publicKey?: string;
  fingerprint?: string;
}

export interface HardwareKeyHelperAttestation {
  publicKey: string;
  attestation: string;
  attestationIntermediate: string;
}

// unreachable: no answer at all (not installed, not running, blocked by the browser)
// refused: the helper answered its status with an error (for example no key plugged in)
// denied: the helper refused to sign or to give the attestation (a request it does not accept)
// invalid: the helper answered with something that is not the expected JSON
export type HardwareKeyHelperErrorKind = 'unreachable' | 'refused' | 'denied' | 'invalid';

export class HardwareKeyHelperError extends Error {
  constructor(
    readonly kind: HardwareKeyHelperErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'HardwareKeyHelperError';
  }
}

async function request<T>(
  path: string,
  refusal: 'refused' | 'denied',
  init?: RequestInit,
  timeoutMs = HELPER_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(`${HARDWARE_KEY_HELPER_URL}${path}`, {
      ...init,
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
  } catch {
    throw new HardwareKeyHelperError('unreachable', 'The local signing helper does not answer');
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new HardwareKeyHelperError(refusal, `The local signing helper answered with status ${response.status}`);
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new HardwareKeyHelperError('invalid', 'The local signing helper answered with an unreadable body');
  }
}

export function getHelperStatus(timeoutMs = HELPER_TIMEOUT_MS): Promise<HardwareKeyHelperStatus> {
  return request<HardwareKeyHelperStatus>('/status', 'refused', undefined, timeoutMs);
}

export async function signWithHelper(message: string, namespace: string): Promise<string> {
  const { signature } = await request<{ signature?: string }>('/sign', 'denied', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, namespace }),
  });
  if (!signature) throw new HardwareKeyHelperError('invalid', 'The local signing helper returned no signature');
  return signature;
}

export function getHelperAttestation(): Promise<HardwareKeyHelperAttestation> {
  return request<HardwareKeyHelperAttestation>('/attestation', 'denied');
}
