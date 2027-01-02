// A read of the DFX API that failed for a moment is asked again by itself, so one failed answer does not leave a page
// stuck or incomplete: while the API restarts it answers 503 for some seconds, and a network error can hit any single
// request. The rules of every repeat in the app:
// - only a read: a request without a body that changes nothing (a GET). A request that changes something is never sent
//   again by itself, so it never goes through retriedRead;
// - only after a failure that can pass: a network error (the SDK reports it as status 0) or a 5xx answer. Every other
//   answer is final at once, in particular 401 and 403: a refused request is never repeated;
// - bounded: at most one try per delay below after the first one, then the failure is the caller's, as before.
// The waits add up to 30 seconds, which covers a restart of the API.
export const READ_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 15_000];

function statusOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

// Whether the API refused the request itself (401 or 403), by the status of the answer or the one its body names.
export function isRefusal(error: unknown): boolean {
  const { statusCode, httpStatus } = (error ?? {}) as { statusCode?: unknown; httpStatus?: unknown };
  return [statusOf(statusCode), statusOf(httpStatus)].some((status) => status === 401 || status === 403);
}

// Whether a failed request may succeed when it is asked again: a network error or a 5xx answer, never a refusal. An
// error without a status (a bug, a cancelled wait, an answer the caller judged itself) is final.
export function isTransientFailure(error: unknown): boolean {
  if (isRefusal(error)) return false;
  const { statusCode, httpStatus } = (error ?? {}) as { statusCode?: unknown; httpStatus?: unknown };
  const statuses = [statusOf(statusCode), statusOf(httpStatus)];
  return statuses.some((status) => status === 0 || (status !== undefined && status >= 500 && status < 600));
}

export interface RetriedReadOptions {
  // the waits between the tries; their number bounds the repeats
  delays?: readonly number[];
  // false once the answer is no longer wanted (the page was left, a newer request replaced this one): nothing is asked
  // again, and the read ends with its last failure
  isCurrent?: () => boolean;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Runs `read` and repeats it after a transient failure as described above. It resolves with the first answer and
// rejects with the failure of the last try.
export async function retriedRead<T>(read: () => Promise<T>, options: RetriedReadOptions = {}): Promise<T> {
  const delays = options.delays ?? READ_RETRY_DELAYS_MS;
  const wanted = () => options.isCurrent?.() !== false;

  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      const delay = delays[attempt];
      if (delay === undefined || !isTransientFailure(error) || !wanted()) throw error;
      await wait(delay);
      if (!wanted()) throw error;
    }
  }
}
