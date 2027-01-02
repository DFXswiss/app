import { Api } from 'src/config/api';
import type { HardwareKeySelfApproval } from 'src/hooks/hardware-key.hook';
import { readSelfApprovals } from './hardware-key-approval-list';
import { SseParser } from './wallet-event-stream';

// The open connection of /hardware-key/approve: GET <api>/v1/auth/hardwareKey/selfApproval/wait answers server-sent
// events, each one the whole list of the own dashboard keys that wait, as one line of JSON. The present list comes first,
// then the list again with every change, so a key registered while the page is open appears without a reload. EventSource
// cannot send the session token in a header, and the token never goes into a URL, so the stream is read with fetch.
//
// The API ends the stream after 10 minutes at the latest and with the token. A stream that ends or breaks is opened
// again: the first list of the new one carries everything missed. Nothing else is asked for, so the list is never polled.

const APPROVAL_STREAM_URL = `${Api.url.replace(/\/$/, '')}/${Api.version}/auth/hardwareKey/selfApproval/wait`;

// 1 s, 2 s, 4 s ... up to 30 s, each with jitter (the API takes at most 20 connections per minute); the delay starts over
// after a stream that lived longer than APPROVAL_STREAM_STABLE_MS
export const APPROVAL_STREAM_RETRY_MIN_MS = 1_000;
export const APPROVAL_STREAM_RETRY_MAX_MS = 30_000;
export const APPROVAL_STREAM_STABLE_MS = 30_000;
// The API sends a line every 25 s: a longer silence is a dead connection (a computer that slept, a lost network).
export const APPROVAL_STREAM_SILENCE_MS = 60_000;

// The API refuses this session the stream: asking again with the same token does not help.
const REFUSED = Symbol('refused');
// The API has no such stream (404): asking again does not help either.
const MISSING = Symbol('missing');

// An event that is no list of waiting keys is ignored: the page keeps the list it has.
function readList(data: string): HardwareKeySelfApproval[] | undefined {
  try {
    return readSelfApprovals(JSON.parse(data));
  } catch {
    return undefined;
  }
}

/**
 * Follows the list of the keys that wait for the session `token`: `onList` gets every list as it arrives. A stream that
 * cannot be opened is told to nobody, and it is tried again unless the API refuses the session (401, 403) or has no such
 * stream (404); the latter calls `onMissing` once. Returns the stop; after it neither of the two is called again.
 */
export function followSelfApprovals(
  token: string,
  onList: (keys: HardwareKeySelfApproval[]) => void,
  onMissing: () => void,
): () => void {
  let connection: AbortController | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let isStopped = false;
  let failures = 0;

  async function read(signal: AbortSignal, onActivity: () => void): Promise<typeof REFUSED | typeof MISSING | void> {
    const response = await fetch(APPROVAL_STREAM_URL, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
      cache: 'no-store',
      signal,
    });
    if (response.status === 401 || response.status === 403) return REFUSED;
    if (response.status === 404) return MISSING;
    if (!response.ok || !response.body) return;

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser();
    for (;;) {
      const { done, value } = await reader.read();
      if (done || isStopped) return;
      onActivity();
      for (const { data } of parser.push(decoder.decode(value, { stream: true }))) {
        const list = readList(data);
        if (list) onList(list);
      }
    }
  }

  async function connect(): Promise<void> {
    const current = new AbortController();
    connection = current;
    const openedAt = Date.now();
    let silenceTimer: ReturnType<typeof setTimeout> | undefined;
    const onActivity = () => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => current.abort(), APPROVAL_STREAM_SILENCE_MS);
    };
    onActivity();

    // a broken connection (no network, a silent one) is opened again like one that ended
    const end = await read(current.signal, onActivity).catch(() => undefined);
    clearTimeout(silenceTimer);
    current.abort(); // nothing more is read of an answer that is no stream
    if (isStopped || end === REFUSED) return;
    if (end === MISSING) return onMissing();

    if (Date.now() - openedAt > APPROVAL_STREAM_STABLE_MS) failures = 0;
    const delay = Math.min(APPROVAL_STREAM_RETRY_MAX_MS, APPROVAL_STREAM_RETRY_MIN_MS * 2 ** failures);
    failures++;
    retryTimer = setTimeout(retry, delay / 2 + (Math.random() * delay) / 2);
  }

  function retry(): void {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    void connect();
  }

  // Back online, or back on this tab (a browser slows the timers of a hidden one): a waiting retry runs at once.
  function wake(): void {
    if (retryTimer !== undefined && document.visibilityState !== 'hidden') retry();
  }

  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', wake);
  void connect();

  return () => {
    isStopped = true;
    window.removeEventListener('online', wake);
    document.removeEventListener('visibilitychange', wake);
    clearTimeout(retryTimer);
    connection?.abort();
  };
}
