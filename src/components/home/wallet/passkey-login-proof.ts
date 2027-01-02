import { getOpenPasskey } from './passkey-session';

// How long the DFX sign-in of the wallet waits for wallet-api's confirmation at most; after that it goes on without it.
export const LOGIN_PROOF_TIMEOUT_MS = 5_000;

const SIGNATURE_FORMAT = /^0x[0-9a-f]+$/i;

/**
 * wallet-api's confirmation that `address` belongs to the open wallet account, a signature as hex with 0x
 * (requestLoginProof of wallet-client.ts), for the one DFX sign-in that follows. It is only handed on: never kept and
 * never logged. Undefined without an open wallet session, after any failure, for an answer without such a signature and
 * after LOGIN_PROOF_TIMEOUT_MS; it never rejects, so the sign-in goes on without it.
 */
export async function loginProof(address: string): Promise<string | undefined> {
  const token = getOpenPasskey()?.token;
  if (!token) return undefined;

  const end = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      end.abort();
      resolve(undefined);
    }, LOGIN_PROOF_TIMEOUT_MS);
  });
  const asked = import('./wallet-client')
    .then(({ requestLoginProof }) => requestLoginProof(token, address, end.signal))
    .then((answer) => {
      const signature = (answer as { signature?: unknown } | null | undefined)?.signature;
      return typeof signature === 'string' && SIGNATURE_FORMAT.test(signature) ? signature : undefined;
    })
    .catch(() => undefined);
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
}
