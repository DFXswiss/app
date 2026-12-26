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
  // the namespaces the helper signs in (the API's challenge names the namespace of its purpose), and the version of the
  // helper's contract with the API; a helper from before that contract names neither, signs in the login namespace only
  // and refuses every other namespace with 400 {"error": "namespace_refused"}
  namespaces?: string[];
  contractVersion?: number;
}

// The error code of the helper's refusal of a namespace it does not sign in (answer 400, body {"error": ...}).
export const HELPER_NAMESPACE_REFUSED = 'namespace_refused';

// Does the helper name this namespace among the ones it signs in? A helper that names no namespaces at all is one from
// before the contract: it signs in the login namespace only.
export function helperSignsNamespace(status: HardwareKeyHelperStatus, namespace: string): boolean {
  return Array.isArray(status.namespaces) && status.namespaces.includes(namespace);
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
    // the helper's own error code of a refusal (for example namespace_refused), when its answer names one
    readonly code?: string,
  ) {
    super(message);
    this.name = 'HardwareKeyHelperError';
  }
}

// The error code a refusing helper names in its JSON body, if any; none when the body is unreadable or does not arrive
// before the deadline of the request.
async function refusalCode(response: Response, deadline: Promise<never>): Promise<string | undefined> {
  try {
    const { error } = (await Promise.race([response.json(), deadline])) as { error?: unknown };
    return typeof error === 'string' ? error : undefined;
  } catch {
    return undefined;
  }
}

const notAnswering = () => new HardwareKeyHelperError('unreachable', 'The local signing helper does not answer');

// One time limit for the whole answer, its headers and its body: a helper that sends the headers and then stalls counts
// as not answering, like one that sends nothing.
async function request<T>(
  path: string,
  refusal: 'refused' | 'denied',
  init?: RequestInit,
  timeoutMs = HELPER_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      // first the deadline, then the abort: a body read that the abort ends loses the race to the deadline
      reject(notAnswering());
      controller.abort();
    }, timeoutMs);
  });
  // the deadline is only awaited inside a race; once the answer is complete nobody waits for it
  deadline.catch(() => undefined);

  try {
    // headers that do not arrive in time: the abort of the deadline ends the request
    let response: Response;
    try {
      response = await fetch(`${HARDWARE_KEY_HELPER_URL}${path}`, {
        ...init,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      });
    } catch {
      throw notAnswering();
    }

    if (!response.ok) {
      throw new HardwareKeyHelperError(
        refusal,
        `The local signing helper answered with status ${response.status}`,
        await refusalCode(response, deadline),
      );
    }

    let body: T;
    try {
      body = (await Promise.race([response.json(), deadline])) as T;
    } catch (e) {
      // the body did not arrive in time (the deadline): the helper does not answer
      if (e instanceof HardwareKeyHelperError) throw e;
      throw new HardwareKeyHelperError('invalid', 'The local signing helper answered with an unreadable body');
    }
    return body;
  } finally {
    clearTimeout(timeout);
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
