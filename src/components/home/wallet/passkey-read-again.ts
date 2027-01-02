// A read of wallet-api data that an event announced (the open wallet's live version, passkey-live.ts) and that failed:
// the event is not sent a second time, so the read itself is repeated until wallet-api answers it. The waits only
// deliver a read that was announced; the news themselves come with the events (CONTRIBUTING.md, hard rule on events).
export const READ_RETRY_MS = 1000;
export const READ_RETRY_MAX_MS = 30_000;

// wallet-api ended the session: no repeat of the read can succeed. A `final` for a read that only the session can end.
export function sessionOver(error: unknown): boolean {
  return (error as { statusCode?: unknown } | null)?.statusCode === 401;
}

// Reads now. A read that fails is repeated after 1 s, then doubled up to 30 s, until it is answered, until `final`
// says that repeating does not change the failure (wallet-api's own refusal), or until the returned stop runs (the next
// event, which starts a read of its own, or the end of the page). Nothing is handed on after the stop.
export function readUntilAnswered<T>(
  read: () => Promise<T>,
  answered: (value: T) => void,
  final?: (error: unknown) => boolean,
): () => void {
  let open = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = (wait: number): void => {
    let reading: Promise<T>;
    try {
      reading = read();
    } catch (error) {
      reading = Promise.reject(error);
    }
    reading.then(
      (value) => {
        if (open) answered(value);
      },
      (error: unknown) => {
        if (!open || final?.(error)) return;
        timer = setTimeout(() => attempt(Math.min(wait * 2, READ_RETRY_MAX_MS)), wait);
      },
    );
  };
  attempt(READ_RETRY_MS);
  return () => {
    open = false;
    if (timer !== undefined) clearTimeout(timer);
  };
}
