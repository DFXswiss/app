// The device's own request of scan to pay (owner decision D1 of 17.12.): after the user's yes and before it signs, the
// device asks the DFX API itself for the invoice of the scanned payment link and signs only exactly the invoice of the
// package (`lnurlDirectCheck` of SparkDeviceSession, @dfx.swiss/wallet, README "Scan to pay"). The package decides
// which URL is asked: its own fixed host list per environment, host and link id from the scanned text, never from a
// server answer. For a Lightning address or an LNURL-pay of any server (owner decision D2 of 17.12.) the package asks
// the scanned server for its pay request, and the callback that pay request names (on that host or, since
// @dfx.swiss/wallet 2.0.0-beta.5, another public https host), the same way. This file only sends each GET. It is the named exception of the wallet client rule
// (CONTRIBUTING.md, "Wallet client rule") and the second exception to rule 8 of wallet-api's REVIEW.md: the only wallet
// file that may use `fetch`, for this request only.

/** The time one request may take, as the sync service gives the same request. */
export const LNURL_DIRECT_TIMEOUT_MS = 15_000;
/** The largest answer read: a pay request or a callback answer is a few KiB. */
export const LNURL_DIRECT_MAX_BYTES = 64 * 1024;

export type FetchJson = (url: string, init: RequestInit) => Promise<Response>;

/**
 * One GET of JSON: no cookie or login (`credentials: 'omit'`), no redirect followed, no referrer, nothing cached, a
 * time and a size limit. Throws for every answer that is not a 200 with JSON within the limit, and when the browser
 * gives no answer (offline, or a server whose CORS does not allow the request): the package then signs nothing.
 */
export async function lnurlDirectGet(
  url: string,
  fetchJson: FetchJson = (target, init) => fetch(target, init),
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LNURL_DIRECT_TIMEOUT_MS);
  try {
    const response = await fetchJson(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      mode: 'cors',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (response.status !== 200) {
      throw new Error(`The server of the payment request answered ${response.status}`);
    }
    return JSON.parse(await readLimited(response, controller)) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The answer's body as text, read chunk by chunk: once more than {@link LNURL_DIRECT_MAX_BYTES} bytes came, the
 * request is aborted and nothing more is read, so a server cannot make the page hold a large answer.
 */
async function readLimited(response: Response, controller: AbortController): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('The server of the payment request sent no answer');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > LNURL_DIRECT_MAX_BYTES) {
      controller.abort();
      reader.cancel().catch(() => undefined);
      throw new Error('The answer of the server of the payment request is too large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
