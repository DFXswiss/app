import { TextDecoder, TextEncoder } from 'util';
import { openWalletEventStream, SseParser, walletEventsUrl, WalletStreamRefused } from '../util/wallet-event-stream';

Object.assign(global, { TextDecoder, TextEncoder });

const encoder = new TextEncoder();

// A response body that hands out the given chunks one read at a time, then ends.
function body(chunks: (string | Uint8Array)[]) {
  const queue = chunks.map((chunk) => (typeof chunk === 'string' ? encoder.encode(chunk) : chunk));
  return {
    getReader: () => ({
      read: async () => {
        const value = queue.shift();
        return value === undefined ? { done: true, value: undefined } : { done: false, value };
      },
    }),
  };
}

function handlers() {
  return {
    signal: new AbortController().signal,
    onOpen: jest.fn(),
    onActivity: jest.fn(),
    onEvent: jest.fn(),
  };
}

const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  (global as unknown as { fetch: unknown }).fetch = fetchMock;
});

describe('SseParser', () => {
  it('reads named events with their data and id', () => {
    const parser = new SseParser();
    expect(parser.push('event: ready\ndata: {}\nid: 7\n\n')).toEqual([{ event: 'ready', data: '{}', id: '7' }]);
  });

  it('names an event without a name message and keeps the last id for later events', () => {
    const parser = new SseParser();
    expect(parser.push('id: 1\ndata: a\n\ndata: b\n\n')).toEqual([
      { event: 'message', data: 'a', id: '1' },
      { event: 'message', data: 'b', id: '1' },
    ]);
  });

  it('joins several data lines with a line break', () => {
    expect(new SseParser().push('data: one\ndata: two\n\n')).toEqual([{ event: 'message', data: 'one\ntwo' }]);
  });

  it('reads an event split anywhere over several chunks', () => {
    const parser = new SseParser();
    const text = 'event: changed\ndata: {"kinds":["chain","history"]}\n\n';
    const events = text.split('').flatMap((char) => parser.push(char));
    expect(events).toEqual([{ event: 'changed', data: '{"kinds":["chain","history"]}' }]);
  });

  it('accepts CRLF, CR and LF line ends, also a CRLF split between two chunks', () => {
    const parser = new SseParser();
    expect(parser.push('event: a\r\ndata: 1\r\n\r')).toEqual([]);
    expect(parser.push('\nevent: b\rdata: 2\r\r')).toEqual([{ event: 'a', data: '1' }]);
    expect(parser.push('data: 3\n\n')).toEqual([
      { event: 'b', data: '2' },
      { event: 'message', data: '3' },
    ]);
  });

  it('ignores comments (the heartbeat), unknown fields and an empty event', () => {
    const parser = new SseParser();
    expect(parser.push(': hb\n\nretry: 5\nfoo\n\nevent: x\n\n')).toEqual([]);
    // The name of an event without data does not carry over to the next one.
    expect(parser.push('data: y\n\n')).toEqual([{ event: 'message', data: 'y' }]);
  });

  it('reads a field without a colon as empty and a value without the space as is', () => {
    expect(new SseParser().push('data\ndata:x\n\n')).toEqual([{ event: 'message', data: '\nx' }]);
  });

  it('ignores an id with a NUL character', () => {
    expect(new SseParser().push('id: a\0b\ndata: z\n\n')).toEqual([{ event: 'message', data: 'z' }]);
  });

  it('skips a byte order mark only at the very start', () => {
    const parser = new SseParser();
    expect(parser.push('')).toEqual([]);
    expect(parser.push('\ufeffdata: a\n\n')).toEqual([{ event: 'message', data: 'a' }]);
    // Later, the mark is part of the field name, so the line is an unknown field.
    expect(parser.push('\ufeffdata: b\n\n')).toEqual([]);
  });
});

describe('walletEventsUrl', () => {
  it('is the event route below the versioned API URL', () => {
    expect(walletEventsUrl()).toMatch(/\/v1\/wallet\/events$/);
    expect(walletEventsUrl()).not.toMatch(/\/\/v1/);
  });
});

describe('openWalletEventStream', () => {
  it('sends the session token in the header, never in the URL, and reads the events until the end', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, body: body([': hb\n\nevent: ready\nda', 'ta: {}\n\n']) });
    const on = handlers();

    await expect(openWalletEventStream('session-token', on)).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith(walletEventsUrl(), {
      method: 'GET',
      headers: { Authorization: 'Bearer session-token', Accept: 'text/event-stream' },
      cache: 'no-store',
      signal: on.signal,
    });
    expect(fetchMock.mock.calls[0][0]).not.toContain('session-token');
    expect(on.onOpen).toHaveBeenCalledTimes(1);
    expect(on.onActivity).toHaveBeenCalledTimes(2);
    expect(on.onEvent.mock.calls).toEqual([[{ event: 'ready', data: '{}' }]]);
  });

  it('decodes a character split between two chunks', async () => {
    const bytes = encoder.encode('data: ü\n\n');
    fetchMock.mockResolvedValue({ ok: true, status: 200, body: body([bytes.slice(0, 7), bytes.slice(7)]) });
    const on = handlers();
    await openWalletEventStream('t', on);
    expect(on.onEvent.mock.calls).toEqual([[{ event: 'message', data: 'ü' }]]);
  });

  it('rejects a refusal with its status and code', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ statusCode: 401, code: 'SessionRequired' }),
    });
    const on = handlers();
    const refusal = await openWalletEventStream('t', on).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(WalletStreamRefused);
    expect(refusal).toMatchObject({ status: 401, code: 'SessionRequired', name: 'WalletStreamRefused' });
    expect((refusal as Error).message).toBe('wallet-api refused the event stream (401 SessionRequired)');
    expect(on.onOpen).not.toHaveBeenCalled();
  });

  it.each([
    ['a body without a code', async () => ({ message: 'x' })],
    ['a code that is no text', async () => ({ code: 7 })],
    ['a body that is no JSON', async () => Promise.reject(new SyntaxError('no json'))],
  ])('rejects a refusal with %s without a code', async (_case, json) => {
    fetchMock.mockResolvedValue({ ok: false, status: 502, json });
    const refusal = await openWalletEventStream('t', handlers()).catch((error: unknown) => error);
    expect(refusal).toMatchObject({ status: 502, code: undefined });
    expect((refusal as Error).message).toBe('wallet-api refused the event stream (502)');
  });

  it('rejects a stream without a body', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, body: null });
    await expect(openWalletEventStream('t', handlers())).rejects.toThrow('The event stream has no body');
  });

  it('rejects when the request fails', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(openWalletEventStream('t', handlers())).rejects.toThrow('Failed to fetch');
  });
});
