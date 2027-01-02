// retriedRead: a read that failed for a moment (a network error or a 5xx) is asked again a bounded number of times; a
// refusal (401, 403) and every other answer are final at once. useBoundRequests: what a component asked reaches it only
// while it is there and shows the input it asked for.

import { renderHook } from '@testing-library/react';
import { useBoundRequests, useRetriedRead } from '../hooks/retried-load.hook';
import {
  isRefusal,
  isTransientFailure,
  READ_RETRY_DELAYS_MS,
  retriedRead,
  whileCurrent,
} from '../util/retried-read.util';

// the `then` of a promise itself, for the test that follows who waits on which promise
const original = Promise.prototype.then;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

// Lets the promise callbacks run, then the time pass, then the callbacks of what the time started.
async function pass(ms: number): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  jest.advanceTimersByTime(ms);
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

describe('isTransientFailure', () => {
  it.each([
    [{ statusCode: 0 }],
    [{ statusCode: 500 }],
    [{ statusCode: 502 }],
    [{ statusCode: 503 }],
    [{ statusCode: 504 }],
    [{ statusCode: 599 }],
    // the body names no status of its own, the answer was a 503
    [{ statusCode: undefined, httpStatus: 503 }],
    // a gateway's 503 whose body names another status
    [{ statusCode: 400, httpStatus: 503 }],
  ])('may be asked again: %j', (error) => {
    expect(isTransientFailure(error)).toBe(true);
  });

  it.each([
    [{ statusCode: 400 }],
    [{ statusCode: 401 }],
    [{ statusCode: 403 }],
    [{ statusCode: 404 }],
    [{ statusCode: 409 }],
    [{ statusCode: 429 }],
    [{ statusCode: 600 }],
    // a refusal stays one, whatever the other status says
    [{ statusCode: 401, httpStatus: 503 }],
    [{ statusCode: 503, httpStatus: 403 }],
    // the status of the answer decides: an answer 429 or 400 whose body names a 503 is final
    [{ statusCode: 503, httpStatus: 429 }],
    [{ statusCode: 503, httpStatus: 400 }],
    [{ statusCode: 0, httpStatus: 404 }],
    [{ statusCode: '503' }],
    [new Error('no status')],
    [new TypeError('Failed to fetch')],
    [undefined],
    [null],
    ['503'],
  ])('is final: %j', (error) => {
    expect(isTransientFailure(error)).toBe(false);
  });

  it('names 401 and 403 a refusal, by either status', () => {
    expect(isRefusal({ statusCode: 401 })).toBe(true);
    expect(isRefusal({ statusCode: 403 })).toBe(true);
    expect(isRefusal({ statusCode: 500, httpStatus: 401 })).toBe(true);
    expect(isRefusal({ statusCode: 503 })).toBe(false);
    expect(isRefusal(undefined)).toBe(false);
  });
});

describe('retriedRead', () => {
  it('waits 1, 2, 4, 8 and 15 seconds between the tries: 30 seconds in all', () => {
    expect(READ_RETRY_DELAYS_MS).toEqual([1_000, 2_000, 4_000, 8_000, 15_000]);
  });

  it('asks once when the read answers', async () => {
    const read = jest.fn().mockResolvedValue('answer');
    await expect(retriedRead(read)).resolves.toBe('answer');
    await pass(600_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('asks again after each wait until the read answers', async () => {
    const read = jest
      .fn()
      .mockRejectedValueOnce({ statusCode: 503 })
      .mockRejectedValueOnce({ statusCode: 0 })
      .mockResolvedValue('answer');
    const asked = retriedRead(read);

    await pass(999);
    expect(read).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(read).toHaveBeenCalledTimes(2);
    await pass(1_999);
    expect(read).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(read).toHaveBeenCalledTimes(3);

    await expect(asked).resolves.toBe('answer');
    await pass(600_000);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('gives up with the last failure after one try per wait', async () => {
    const failures = READ_RETRY_DELAYS_MS.map((_, index) => ({ statusCode: 503, try: index }));
    const last = { statusCode: 502 };
    const read = jest.fn().mockRejectedValue(last);
    failures.forEach((failure) => read.mockRejectedValueOnce(failure));

    const failed = expect(retriedRead(read)).rejects.toBe(last);
    for (const delay of READ_RETRY_DELAYS_MS) await pass(delay);
    await failed;
    expect(read).toHaveBeenCalledTimes(READ_RETRY_DELAYS_MS.length + 1);

    await pass(600_000);
    expect(read).toHaveBeenCalledTimes(READ_RETRY_DELAYS_MS.length + 1);
  });

  it.each([400, 401, 403, 404, 409, 429])('never asks again after the answer %s', async (statusCode) => {
    const refused = { statusCode };
    const read = jest.fn().mockRejectedValue(refused);

    const failed = expect(retriedRead(read)).rejects.toBe(refused);
    await pass(600_000);
    await failed;
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('stops at a refusal that follows a failure', async () => {
    const refused = { statusCode: 401 };
    const read = jest.fn().mockRejectedValueOnce({ statusCode: 503 }).mockRejectedValue(refused);

    const failed = expect(retriedRead(read)).rejects.toBe(refused);
    await pass(1_000);
    await pass(600_000);
    await failed;
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('takes the waits it is given, and none means one try', async () => {
    const failure = { statusCode: 503 };
    const once = jest.fn().mockRejectedValue(failure);
    await expect(retriedRead(once, { delays: [] })).rejects.toBe(failure);
    expect(once).toHaveBeenCalledTimes(1);

    const twice = jest.fn().mockRejectedValueOnce(failure).mockResolvedValue('answer');
    const asked = retriedRead(twice, { delays: [50] });
    await pass(50);
    await expect(asked).resolves.toBe('answer');
  });

  it('asks no more once the answer is no longer wanted, before or after the wait', async () => {
    const failure = { statusCode: 503 };
    const before = jest.fn().mockRejectedValue(failure);
    const unwanted = expect(retriedRead(before, { isCurrent: () => false })).rejects.toBe(failure);
    await pass(600_000);
    await unwanted;
    expect(before).toHaveBeenCalledTimes(1);

    let current = true;
    const during = jest.fn().mockRejectedValue(failure);
    const left = expect(retriedRead(during, { isCurrent: () => current })).rejects.toBe(failure);
    await pass(500);
    current = false;
    await pass(600_000);
    await left;
    expect(during).toHaveBeenCalledTimes(1);
  });
});

describe('whileCurrent', () => {
  it('hands on the answer and the failure while it is current', async () => {
    const failure = { statusCode: 400 };
    await expect(whileCurrent(Promise.resolve('answer'), () => true)).resolves.toBe('answer');
    await expect(whileCurrent(Promise.reject(failure), () => true)).rejects.toBe(failure);
  });

  it('hands on neither once it is no longer current', async () => {
    const settled = jest.fn();
    whileCurrent(Promise.resolve('answer'), () => false).then(settled, settled);
    whileCurrent(Promise.reject({ statusCode: 503 }), () => false).then(settled, settled);

    await pass(600_000);
    expect(settled).not.toHaveBeenCalled();
  });

  it('lets each dropped request wait on a promise of its own, which nothing else holds', async () => {
    // how often each promise is waited on while two requests are dropped
    const waits = new Map<unknown, number>();
    const then = jest.spyOn(Promise.prototype, 'then').mockImplementation(function (
      this: Promise<unknown>,
      ...args: unknown[]
    ) {
      waits.set(this, (waits.get(this) ?? 0) + 1);
      return Reflect.apply(original, this, args) as Promise<unknown>;
    });
    try {
      whileCurrent(Promise.resolve('one'), () => false);
      whileCurrent(Promise.resolve('two'), () => false);
      for (let i = 0; i < 10; i++) await Promise.resolve();
    } finally {
      then.mockRestore();
    }

    expect(Math.max(...waits.values())).toBe(1);
  });
});

describe('useRetriedRead', () => {
  it('asks again while the component is there; once it is gone it asks no more and its failure reaches nobody', async () => {
    const read = jest.fn().mockRejectedValue({ statusCode: 503 });
    const settled = jest.fn();
    const { result, unmount } = renderHook(() => useRetriedRead());

    result.current(read).then(settled, settled);
    await pass(1_000);
    expect(read).toHaveBeenCalledTimes(2);

    unmount();
    await pass(600_000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(settled).not.toHaveBeenCalled();
  });

  it('gives up with the last failure while the component is there', async () => {
    const failure = { statusCode: 503 };
    const read = jest.fn().mockRejectedValue(failure);
    const { result } = renderHook(() => useRetriedRead());

    const failed = expect(result.current(read)).rejects.toBe(failure);
    for (const delay of READ_RETRY_DELAYS_MS) await pass(delay);
    await failed;
    expect(read).toHaveBeenCalledTimes(READ_RETRY_DELAYS_MS.length + 1);
  });

  it('keeps one function over the renders', () => {
    const { result, rerender } = renderHook(() => useRetriedRead());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});

describe('useBoundRequests', () => {
  // a request whose answer the test gives later
  function asked<T>(): { request: Promise<T>; answer: (value: T) => void; fail: (error: unknown) => void } {
    let answer: (value: T) => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    const request = new Promise<T>((resolve, reject) => {
      answer = resolve;
      fail = reject;
    });
    return { request, answer, fail };
  }

  const bound = (input: string) =>
    renderHook((props: { input: string }) => useBoundRequests(props.input), { initialProps: { input } });

  it('drops the late answer of a read that was asked for another input', async () => {
    const first = asked<string>();
    const settled = jest.fn();
    const { result, rerender } = bound('A');
    result.current.read(() => first.request).then(settled, settled);

    rerender({ input: 'B' });
    const second = result.current.read(() => Promise.resolve('of B'));
    first.answer('of A');
    await pass(600_000);

    await expect(second).resolves.toBe('of B');
    expect(settled).not.toHaveBeenCalled();
  });

  it('drops the late answer of a read that was asked before the input changed and came back', async () => {
    const first = asked<string>();
    const settled = jest.fn();
    const { result, rerender } = bound('A');
    result.current.read(() => first.request).then(settled, settled);

    rerender({ input: 'B' });
    rerender({ input: 'A' });
    const second = result.current.read(() => Promise.resolve('newer of A'));
    await expect(second).resolves.toBe('newer of A');
    first.answer('older of A');
    await pass(600_000);

    expect(settled).not.toHaveBeenCalled();
  });

  it('asks no more for another input, and its failure reaches nobody', async () => {
    const read = jest.fn().mockRejectedValue({ statusCode: 503 });
    const settled = jest.fn();
    const { result, rerender } = bound('A');
    result.current.read(read).then(settled, settled);
    await pass(0);

    rerender({ input: 'B' });
    await pass(600_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(settled).not.toHaveBeenCalled();
  });

  it('asks again and hands on the answer while the input stays', async () => {
    const read = jest.fn().mockRejectedValueOnce({ statusCode: 503 }).mockResolvedValue('answer');
    const { result, rerender } = bound('A');

    const answered = result.current.read(read);
    rerender({ input: 'A' });
    await pass(1_000);

    await expect(answered).resolves.toBe('answer');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('hands on a request that is sent once while the input stays', async () => {
    const failure = { statusCode: 503 };
    const { result } = bound('A');

    await expect(result.current.once(Promise.resolve('answer'))).resolves.toBe('answer');
    await expect(result.current.once(Promise.reject(failure))).rejects.toBe(failure);
  });

  it('drops a request that is sent once for another input and for a component that is gone', async () => {
    const first = asked<string>();
    const second = asked<string>();
    const settled = jest.fn();
    const { result, rerender, unmount } = bound('A');

    result.current.once(first.request).then(settled, settled);
    rerender({ input: 'B' });
    first.answer('of A');
    await pass(0);

    result.current.once(second.request).then(settled, settled);
    unmount();
    second.fail({ statusCode: 400 });
    await pass(600_000);

    expect(settled).not.toHaveBeenCalled();
  });

  it('keeps its functions over the renders', () => {
    const { result, rerender } = bound('A');
    const first = result.current;
    rerender({ input: 'B' });
    expect(result.current).toBe(first);
  });
});
