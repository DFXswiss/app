// The open connection of /hardware-key/approve (src/util/hardware-key-approval-stream.ts) against a stubbed fetch, in the
// format the API sends: one `data:` line of JSON per list, and comment lines that only keep the connection open.

import { TextDecoder, TextEncoder } from 'util';
import {
  APPROVAL_STREAM_RETRY_MAX_MS,
  APPROVAL_STREAM_RETRY_MIN_MS,
  APPROVAL_STREAM_SILENCE_MS,
  APPROVAL_STREAM_STABLE_MS,
  followSelfApprovals,
} from '../util/hardware-key-approval-stream';

Object.assign(global, { TextDecoder, TextEncoder });

const FIRST = { id: 11, comparisonCode: '0471 9032', created: '2026-12-31T08:05:00.000Z' };
const SECOND = { id: 12, comparisonCode: '7315 0846', created: '2026-12-31T08:06:00.000Z' };
const event = (list: unknown) => `data: ${JSON.stringify(list)}\n\n`;

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

// One connection the test feeds: what it sends arrives as one chunk, and an abort breaks the read as in a browser.
class FakeConnection {
  private readonly encoder = new TextEncoder();
  private readonly queue: { done: boolean; value?: Uint8Array }[] = [];
  private waiting?: { resolve: (chunk: unknown) => void; reject: (error: unknown) => void };

  constructor(readonly signal: AbortSignal) {
    signal.addEventListener('abort', () => this.waiting?.reject(new Error('aborted')));
  }

  readonly body = {
    getReader: () => ({
      read: () => {
        const next = this.queue.shift();
        if (next) return Promise.resolve(next);
        return new Promise((resolve, reject) => (this.waiting = { resolve, reject }));
      },
    }),
  };

  async send(text: string): Promise<void> {
    await this.push({ done: false, value: this.encoder.encode(text) });
  }

  async end(): Promise<void> {
    await this.push({ done: true });
  }

  private async push(chunk: { done: boolean; value?: Uint8Array }): Promise<void> {
    const { waiting } = this;
    this.waiting = undefined;
    if (waiting) waiting.resolve(chunk);
    else this.queue.push(chunk);
    await flush();
  }
}

const connections: FakeConnection[] = [];
const fetchMock = jest.fn();
const onList = jest.fn();
const onMissing = jest.fn();
let stop: () => void;

const realFetch = global.fetch;

const open = (_url: string, { signal }: { signal: AbortSignal }) => {
  const connection = new FakeConnection(signal);
  connections.push(connection);
  return Promise.resolve({ ok: true, status: 200, body: connection.body });
};
const answer = (status: number, body: unknown = {}) => ({ ok: status < 400, status, body });

async function follow(): Promise<void> {
  stop = followSelfApprovals('session-token', onList, onMissing);
  await flush();
}

async function pass(ms: number): Promise<void> {
  jest.advanceTimersByTime(ms);
  await flush();
}

function setVisibility(state: DocumentVisibilityState): void {
  jest.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  jest.useFakeTimers();
  // the longest delay of every step
  jest.spyOn(Math, 'random').mockReturnValue(1);
  connections.length = 0;
  onList.mockReset();
  onMissing.mockReset();
  fetchMock.mockReset();
  fetchMock.mockImplementation(open);
  global.fetch = fetchMock;
});

afterEach(() => {
  stop();
  jest.restoreAllMocks();
  jest.useRealTimers();
  global.fetch = realFetch;
});

it('sends the token in the header only, and hands on every list as it arrives', async () => {
  await follow();

  const [url, request] = fetchMock.mock.calls[0];
  expect(url).toMatch(/\/v1\/auth\/hardwareKey\/selfApproval\/wait$/);
  expect(url).not.toMatch(/\/\/v1/);
  expect(url).not.toContain('session-token');
  expect(request).toEqual(
    expect.objectContaining({
      headers: { Authorization: 'Bearer session-token', Accept: 'text/event-stream' },
      cache: 'no-store',
    }),
  );

  await connections[0].send(event([]));
  await connections[0].send(event([FIRST]).slice(0, 20));
  await connections[0].send(event([FIRST]).slice(20) + event([FIRST, SECOND]));

  expect(onList.mock.calls).toEqual([[[]], [[FIRST]], [[FIRST, SECOND]]]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('ignores the lines that keep the connection open, and an event that is no list', async () => {
  await follow();

  await connections[0].send(': keep-alive\n\n');
  await connections[0].send(event({ id: 11 }));
  await connections[0].send('data: [broken\n\n');
  expect(onList).not.toHaveBeenCalled();

  await connections[0].send(event([FIRST]));
  expect(onList.mock.calls).toEqual([[[FIRST]]]);
});

it.each<[string, unknown]>([
  ['an entry that is null', null],
  ['an empty entry', {}],
  ['an entry whose id is a text', { ...FIRST, id: '11' }],
  ['an entry without the code', { id: 11, created: FIRST.created }],
  ['an entry without the time', { id: 11, comparisonCode: FIRST.comparisonCode }],
])('ignores a list with %s, alone or beside a complete one, and hands on the next list', async (_, entry) => {
  await follow();

  await connections[0].send(event([entry]));
  await connections[0].send(event([SECOND, entry]));
  expect(onList).not.toHaveBeenCalled();

  await connections[0].send(event([FIRST]));
  expect(onList.mock.calls).toEqual([[[FIRST]]]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('asks for nothing while the connection is open and alive', async () => {
  await follow();
  await connections[0].send(event([FIRST]));

  for (let i = 0; i < 20; i++) {
    await pass(25_000);
    await connections[0].send(': keep-alive\n\n');
  }

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(onList).toHaveBeenCalledTimes(1);
});

it('connects again by itself after the end, and the first list of the new connection carries what it missed', async () => {
  await follow();
  await connections[0].send(event([]));
  await connections[0].end();
  expect(fetchMock).toHaveBeenCalledTimes(1);

  await pass(APPROVAL_STREAM_RETRY_MIN_MS);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await connections[1].send(event([FIRST]));

  expect(onList.mock.calls).toEqual([[[]], [[FIRST]]]);
});

it('opens a silent connection again', async () => {
  await follow();
  await pass(APPROVAL_STREAM_SILENCE_MS - 1);
  expect(connections[0].signal.aborted).toBe(false);

  await pass(1);
  expect(connections[0].signal.aborted).toBe(true);
  await pass(APPROVAL_STREAM_RETRY_MIN_MS);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it.each([
  ['the network is gone', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['the API answers with an error', () => Promise.resolve(answer(500))],
  ['the API is not reachable behind its gateway', () => Promise.resolve(answer(503))],
  ['the API answers too many requests', () => Promise.resolve(answer(429))],
  ['the answer has no body', () => Promise.resolve(answer(200, null))],
])('tries again with a growing delay when %s, and tells nobody', async (_, reply) => {
  fetchMock.mockImplementation(reply);
  await follow();

  let calls = 1;
  for (const delay of [
    1_000,
    2_000,
    4_000,
    8_000,
    16_000,
    APPROVAL_STREAM_RETRY_MAX_MS,
    APPROVAL_STREAM_RETRY_MAX_MS,
  ]) {
    await pass(delay - 1);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
    await pass(1);
    expect(fetchMock).toHaveBeenCalledTimes(++calls);
  }
  expect(onList).not.toHaveBeenCalled();
  expect(onMissing).not.toHaveBeenCalled();
});

it('starts the delay over after a connection that lived', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new TypeError('again'));
  await follow();
  await pass(1_000);
  await pass(2_000);
  expect(fetchMock).toHaveBeenCalledTimes(3);

  await pass(APPROVAL_STREAM_STABLE_MS + 1);
  await connections[0].end();
  await pass(APPROVAL_STREAM_RETRY_MIN_MS);
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

it.each([401, 403])('does not ask again after the API refused the session with %s', async (status) => {
  fetchMock.mockResolvedValue(answer(status));
  await follow();
  await pass(10 * 60_000);
  window.dispatchEvent(new Event('online'));
  await flush();

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(onMissing).not.toHaveBeenCalled();
});

describe('an API without the stream (404)', () => {
  it('is told once and not asked again', async () => {
    fetchMock.mockResolvedValue(answer(404));
    await follow();
    expect(onMissing).toHaveBeenCalledTimes(1);

    await pass(10 * 60_000);
    window.dispatchEvent(new Event('online'));
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onMissing).toHaveBeenCalledTimes(1);
    expect(onList).not.toHaveBeenCalled();
  });

  it('ends the stream also when an earlier connection worked', async () => {
    fetchMock.mockImplementationOnce(open).mockResolvedValue(answer(404));
    await follow();
    await connections[0].send(event([FIRST]));
    await connections[0].end();
    await pass(APPROVAL_STREAM_RETRY_MIN_MS);
    expect(onMissing).toHaveBeenCalledTimes(1);

    await pass(10 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('is told to nobody after the stop', async () => {
    fetchMock.mockResolvedValue(answer(404));
    stop = followSelfApprovals('session-token', onList, onMissing);
    stop();
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onMissing).not.toHaveBeenCalled();
  });
});

describe('back online or back on the tab', () => {
  it.each([
    ['the network is back', () => window.dispatchEvent(new Event('online'))],
    ['the tab is in front again', () => setVisibility('visible')],
  ])('runs a waiting retry at once when %s, and only once', async (_, wake) => {
    await follow();
    await connections[0].end();

    wake();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    wake();
    await pass(APPROVAL_STREAM_RETRY_MIN_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('leaves the retry of a hidden tab to its timer', async () => {
    await follow();
    await connections[0].end();

    setVisibility('hidden');
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await pass(APPROVAL_STREAM_RETRY_MIN_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('the stop', () => {
  it('closes the connection, drops what still arrives and opens none again', async () => {
    await follow();
    await connections[0].send(event([FIRST]));

    // the list has arrived, but the page has not read it yet
    const late = connections[0].send(event([SECOND]));
    stop();
    await late;
    expect(connections[0].signal.aborted).toBe(true);
    await pass(10 * 60_000);
    window.dispatchEvent(new Event('online'));
    await flush();

    expect(onList.mock.calls).toEqual([[[FIRST]]]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ends a waiting retry', async () => {
    await follow();
    await connections[0].end();
    stop();
    await pass(10 * 60_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
