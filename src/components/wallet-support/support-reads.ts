// The first reads of a support page (the tickets, the account, the ticket of the chat). The slot of the support pages
// (components/home/wallet-support.tsx) starts them as soon as it shows, with the SDK the app has loaded already, beside
// the request of the pages' code; so the data of a page never waits for its code, also when the code was not loaded
// yet (docs/response-time-rule.md: the code a page needs is requested beside its data, not after it). The page takes
// each read once on arrival; its Try again reads anew.
export type SupportRead = 'tickets' | 'account' | 'ticket';

export class SupportReads {
  private readonly requests = new Map<SupportRead, { request: Promise<unknown>; taken: boolean }>();

  // Starts a read unless it runs already (the page started it first when its code was there already).
  start(name: SupportRead, read: () => Promise<unknown>): void {
    if (this.requests.has(name)) return;
    const request = read();
    // A failure is the page's to show once it takes the read; a page that never comes (its code failed) drops it.
    request.catch(() => undefined);
    this.requests.set(name, { request, taken: false });
  }

  // The page's read on arrival: the one the slot started, once; otherwise a read of its own.
  take<T>(name: SupportRead, read: () => Promise<T>): Promise<T> {
    const started = this.requests.get(name);
    if (started && !started.taken) {
      started.taken = true;
      return started.request as Promise<T>;
    }
    const request = read();
    this.requests.set(name, { request, taken: true });
    return request;
  }
}
