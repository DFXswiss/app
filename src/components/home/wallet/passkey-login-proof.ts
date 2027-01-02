import { getOpenPasskey } from './passkey-session';

// How long the DFX sign-in of the wallet waits for wallet-api's confirmation at most, over both requests; after that it
// goes on without it.
export const LOGIN_PROOF_TIMEOUT_MS = 5_000;

const CHALLENGE_FORMAT = /^[0-9a-f]{64}$/;
const SIGNATURE_FORMAT = /^0x[0-9a-f]+$/i;

/**
 * wallet-api's confirmation that `address` belongs to the open wallet account, a signature as hex with 0x, for the one
 * DFX sign-in that follows: wallet-api answers a challenge, the key of the address signs the text with it on this device,
 * and wallet-api answers the confirmation for that signature. It is only handed on: never kept and never logged.
 * Undefined without an open wallet session that names its account, after any failure and after LOGIN_PROOF_TIMEOUT_MS;
 * it never rejects and never repeats a request, so the sign-in goes on without it.
 */
export async function loginProof(address: string): Promise<string | undefined> {
  const { token, accountId } = getOpenPasskey() ?? {};
  if (!token || !accountId) return undefined;

  const end = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      end.abort();
      resolve(undefined);
    }, LOGIN_PROOF_TIMEOUT_MS);
  });
  const asked = confirmedAddress(token, accountId, address, end.signal).catch(() => undefined);
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
}

async function confirmedAddress(
  token: string,
  accountId: string,
  address: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  // Loaded here, as the wallet context that asks is part of every page and @dfx.swiss/wallet is not.
  const [{ requestLoginProof, requestLoginProofChallenge }, { addressProofText, signAddressProofText }] =
    await Promise.all([import('./wallet-client'), import('./passkey-address-proof')]);
  // Both requests name the address byte for byte as it was handed in: wallet-api compares the two.
  const asked = (await requestLoginProofChallenge(token, address, signal)) as
    { challenge?: unknown; message?: unknown } | null | undefined;
  const challenge = asked?.challenge;
  if (typeof challenge !== 'string' || !CHALLENGE_FORMAT.test(challenge)) return undefined;

  // The wallet signs only the text it built itself, and only while wallet-api names the very same one.
  const text = addressProofText(accountId, address, challenge);
  if (asked?.message !== text) return undefined;

  // A wallet that was locked or changed meanwhile, or a sign-in that no longer waits, signs nothing.
  const open = getOpenPasskey();
  if (signal.aborted || open?.token !== token || !open.keys) return undefined;
  const signature = signAddressProofText(open.keys, address, text);

  const answer = (await requestLoginProof(token, { address, challenge, signature }, signal)) as
    { signature?: unknown } | null | undefined;
  const confirmation = answer?.signature;
  return typeof confirmation === 'string' && SIGNATURE_FORMAT.test(confirmation) ? confirmation : undefined;
}
