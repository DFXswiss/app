// The repeat of a read that an event, an action or the opening of a page started and that failed: what the event
// announced is still to be delivered. It is no polling: nothing is read again once an answer is in, and the pause before
// each repeat doubles up to READ_AGAIN_MAX_MS.
export const READ_AGAIN_MIN_MS = 1_000;
export const READ_AGAIN_MAX_MS = 30_000;

// wallet-api ended the session: no repeat of the read can succeed.
function sessionOver(error: unknown): boolean {
  return (error as { statusCode?: unknown } | null)?.statusCode === 401;
}

/**
 * Runs `read` now, and again after each failure until one succeeds. `failed` hears of every failure. The answer stops
 * the repeats: the next read, a lost connection or the end of the page calls it. A read that still runs then goes on and
 * is not repeated.
 */
export function readUntilAnswered(read: () => Promise<unknown>, failed: (error: unknown) => void): () => void {
  let stopped = false;
  let pause = READ_AGAIN_MIN_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = (): void => {
    read().catch((error: unknown) => {
      failed(error);
      if (stopped || sessionOver(error)) return;
      timer = setTimeout(run, pause);
      pause = Math.min(pause * 2, READ_AGAIN_MAX_MS);
    });
  };
  run();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
