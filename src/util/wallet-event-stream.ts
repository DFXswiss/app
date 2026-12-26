import { Api } from '../config/api';

// The one stream of wallet-api's event route, GET <api>/v1/wallet/events (DFXswiss/wallet-api#171): server-sent events
// that tell the open passkey wallet that its data changed. EventSource cannot send the session token in a header, and
// the token never goes into a URL, so the stream is read with fetch and a ReadableStream, and parsed here.
//
// Named exception of the wallet client rule (CONTRIBUTING.md, "Wallet client rule"): the wallet files use no fetch of
// their own, and the WalletApi of @dfx.swiss/core has no streaming call yet. This module reaches exactly that route of
// wallet-api and nothing else (it takes no URL), carries only the wallet session token, and hands the wallet nothing
// but the event names and their data. It goes away once WalletApi offers the stream.

/** One event of the stream: its name (`message` when the server named none), its data and its id, if any. */
export interface WalletStreamEvent {
  event: string;
  data: string;
  id?: string;
}

/** wallet-api refused the stream before it started: its HTTP status and the `code` of its JSON answer, if any. */
export class WalletStreamRefused extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
  ) {
    super(`wallet-api refused the event stream (${status}${code ? ` ${code}` : ''})`);
    this.name = 'WalletStreamRefused';
  }
}

/** The address of the event route, below the versioned API URL like every other wallet-api route. */
export function walletEventsUrl(): string {
  return `${Api.url.replace(/\/$/, '')}/${Api.version}/wallet/events`;
}

// A parser of the text/event-stream format (WHATWG HTML, "Server-sent events"): lines end with CRLF, LF or CR, also
// when a chunk ends between the CR and the LF; a line that starts with a colon is a comment; `event`, `data` and `id`
// are read, every other field is ignored; an empty line dispatches the event when it has data.
export class SseParser {
  private buffer = '';
  private started = false;
  private event = '';
  private data: string[] = [];
  private id: string | undefined;

  /** Feeds the next chunk of text and returns every event it completed, in order. */
  push(chunk: string): WalletStreamEvent[] {
    let text = this.buffer + chunk;
    if (!this.started && text.length > 0) {
      this.started = true;
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    }
    const events: WalletStreamEvent[] = [];
    let start = 0;
    for (let index = 0; index < text.length; index++) {
      const char = text[index];
      if (char !== '\n' && char !== '\r') continue;
      // A CR at the very end may be the first half of a CRLF: wait for the next chunk.
      if (char === '\r' && index === text.length - 1) break;
      this.line(text.slice(start, index), events);
      if (char === '\r' && text[index + 1] === '\n') index++;
      start = index + 1;
    }
    this.buffer = text.slice(start);
    return events;
  }

  private line(line: string, events: WalletStreamEvent[]): void {
    if (line === '') {
      if (this.data.length > 0) {
        events.push({
          event: this.event || 'message',
          data: this.data.join('\n'),
          ...(this.id === undefined ? {} : { id: this.id }),
        });
      }
      this.event = '';
      this.data = [];
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.event = value;
    else if (field === 'data') this.data.push(value);
    else if (field === 'id' && !value.includes('\0')) this.id = value;
  }
}

async function refusalCode(response: Response): Promise<string | undefined> {
  const body = (await response.json().catch(() => undefined)) as { code?: unknown } | undefined;
  return typeof body?.code === 'string' ? body.code : undefined;
}

/**
 * Opens the event stream of the wallet session `token` and reads it until the server ends it (the promise resolves) or
 * `signal` aborts it (it rejects with the abort). `onOpen` runs once the stream is open, `onActivity` on every chunk
 * (also the heartbeat comments) and `onEvent` for every event. A refusal before the stream starts rejects with
 * WalletStreamRefused; a stream that cannot be read rejects with its error.
 */
export async function openWalletEventStream(
  token: string,
  handlers: {
    signal: AbortSignal;
    onOpen: () => void;
    onActivity: () => void;
    onEvent: (event: WalletStreamEvent) => void;
  },
): Promise<void> {
  const response = await fetch(walletEventsUrl(), {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
    cache: 'no-store',
    signal: handlers.signal,
  });
  if (!response.ok) throw new WalletStreamRefused(response.status, await refusalCode(response));
  if (!response.body) throw new Error('The event stream has no body');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  handlers.onOpen();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    handlers.onActivity();
    for (const event of parser.push(decoder.decode(value, { stream: true }))) handlers.onEvent(event);
  }
}
