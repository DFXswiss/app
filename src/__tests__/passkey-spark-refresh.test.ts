import {
  forgetSparkStarts,
  newerSparkRefresh,
  readSparkIncoming,
  readSparkRefresh,
  SPARK_AUTOMATIC_FLOOR_MS,
  SPARK_COMPARE_FAILED,
  SPARK_COMPARE_LIMIT,
  SPARK_COMPARE_TIMEOUT,
  SPARK_REFRESH_DEADLINE_MS,
  SPARK_REFRESH_RETRY_MS,
  SparkComparison,
  sparkRefreshOffered,
  sparkRefreshText,
  type SparkRefresh,
} from '../components/home/wallet/passkey-spark-refresh';

function refresh(patch: Partial<SparkRefresh> = {}): SparkRefresh {
  return {
    id: 'r1',
    status: 'running',
    requestedAt: '2026-12-01T10:00:00.000Z',
    finishedAt: null,
    errorCode: null,
    ...patch,
  };
}

const LATER = '2026-12-01T10:01:00.000Z';
const refusal = (statusCode: number, extra: object = {}) =>
  Object.assign(new Error('refused'), { statusCode, ...extra });

describe('what wallet-api names', () => {
  it.each([
    [{ features: { sparkRefresh: true } }, true],
    [{ features: { sparkRefresh: false } }, false],
    [{ features: {} }, false],
    [{}, false],
    [undefined, false],
  ])('reads the feature of %j as %s', (config, offered) => {
    expect(sparkRefreshOffered(config)).toBe(offered);
  });

  it('reads a comparison, and nothing from an answer without a readable one', () => {
    expect(readSparkRefresh(refresh())).toEqual(refresh());
    const failed = refresh({ status: 'failed', finishedAt: LATER, errorCode: 'timeout' });
    expect(readSparkRefresh(failed)).toEqual(failed);
    for (const value of [undefined, null, {}, refresh({ status: 'other' as never }), refresh({ id: 7 as never })])
      expect(readSparkRefresh(value)).toBeUndefined();
  });

  it('reads incoming transfers, and nothing where there are none', () => {
    expect(readSparkIncoming({ count: 2, amountSats: 900 })).toEqual({ count: 2, amountSats: 900 });
    for (const value of [undefined, null, {}, { count: 0, amountSats: 0 }, { count: '1', amountSats: 5 }])
      expect(readSparkIncoming(value)).toBeUndefined();
  });

  it('keeps the newer comparison, and the end of one over its start', () => {
    const done = refresh({ status: 'done' });
    const next = refresh({ id: 'r2', requestedAt: LATER });
    expect(newerSparkRefresh(undefined, done)).toBe(done);
    expect(newerSparkRefresh(refresh(), done)).toBe(done);
    expect(newerSparkRefresh(done, refresh())).toBe(done);
    expect(newerSparkRefresh(done, next)).toBe(next);
    expect(newerSparkRefresh(next, done)).toBe(next);
  });
});

describe('SparkComparison', () => {
  let request: jest.Mock;
  let onRunning: jest.Mock;
  let onUnsupported: jest.Mock;
  let comparison: SparkComparison;
  let live: boolean;

  const open = (account = 'account-1') =>
    new SparkComparison({ account, live: () => live, request, onRunning, onUnsupported });
  // The session stops running and runs again, as after a return to the foreground.
  function comeBack(): void {
    comparison.follow('paused');
    comparison.follow('running');
  }

  async function flush(): Promise<void> {
    for (let round = 0; round < 5; round++) await Promise.resolve();
  }

  beforeEach(() => {
    jest.useFakeTimers();
    request = jest.fn().mockResolvedValue({ refresh: refresh(), joined: false });
    onRunning = jest.fn();
    onUnsupported = jest.fn();
    live = true;
    forgetSparkStarts();
    comparison = open();
  });

  afterEach(() => {
    comparison.dispose();
    jest.useRealTimers();
  });

  it('asks each time the session starts to run: opening, unlocking and coming back to the foreground', async () => {
    comparison.follow('starting');
    expect(request).not.toHaveBeenCalled();
    comparison.follow('running');
    comparison.follow('running');
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    expect(onRunning.mock.calls).toEqual([[true]]);
    expect(comparison.seen(refresh())).toBe(false);
    expect(comparison.seen(refresh({ status: 'done' }))).toBe(true);
    expect(comparison.seen(refresh({ status: 'done' }))).toBe(false);
    expect(onRunning.mock.calls).toEqual([[true], [false]]);

    jest.advanceTimersByTime(SPARK_AUTOMATIC_FLOOR_MS);
    comeBack();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('sends a comparison nobody asked for at most every 10 s, also after the wallet was opened again', async () => {
    live = false;
    comparison.follow('running');
    await flush();
    comparison.seen(refresh({ status: 'done' }));
    for (let back = 0; back < 10; back++) comeBack();
    jest.advanceTimersByTime(SPARK_AUTOMATIC_FLOOR_MS - 1);
    comeBack();
    expect(request).toHaveBeenCalledTimes(1);

    comparison.dispose();
    comparison = open();
    comparison.follow('running');
    expect(request).toHaveBeenCalledTimes(1);
    // Another account has a floor, and a limit at wallet-api, of its own.
    const other = open('account-2');
    other.follow('running');
    expect(request).toHaveBeenCalledTimes(2);
    other.dispose();

    jest.advanceTimersByTime(1);
    comeBack();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('sends none by itself while one runs or has just ended, as long as the events arrive', async () => {
    comparison.follow('running');
    await flush();
    jest.advanceTimersByTime(SPARK_AUTOMATIC_FLOOR_MS);
    comeBack();
    expect(request).toHaveBeenCalledTimes(1);
    // Its end, 10 s after its start.
    comparison.seen(refresh({ status: 'done' }));
    comeBack();
    expect(request).toHaveBeenCalledTimes(1);
    // Without the events this device may have missed what came since.
    live = false;
    comeBack();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('always sends the comparison the user asks for', async () => {
    comparison.follow('running');
    await flush();
    comparison.seen(refresh({ status: 'done' }));
    void comparison.ask();
    expect(request).toHaveBeenCalledTimes(2);
    await flush();

    // Asked for while the session starts again: the user's, not an automatic one.
    comparison.dispose();
    comparison = open();
    comparison.follow('starting');
    void comparison.ask();
    comparison.follow('running');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('shares one comparison between all who ask while it runs', async () => {
    comparison.follow('running');
    await flush();
    const answers = [comparison.ask(), comparison.ask(), comparison.ask()];
    expect(request).toHaveBeenCalledTimes(1);
    comparison.seen(refresh({ status: 'done' }));
    await expect(Promise.all(answers)).resolves.toEqual([{ kind: 'done' }, { kind: 'done' }, { kind: 'done' }]);

    // The next one is a new comparison; the state still names the last one meanwhile, which answers nobody.
    request.mockResolvedValue({ refresh: refresh({ id: 'r2', requestedAt: LATER }), joined: false });
    const settled = jest.fn();
    void comparison.ask()?.then(settled);
    comparison.seen(refresh({ status: 'done' }));
    await flush();
    comparison.seen(refresh({ status: 'done' }));
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    expect(settled).not.toHaveBeenCalled();
    comparison.seen(refresh({ id: 'r2', requestedAt: LATER, status: 'failed', errorCode: 'no-session' }));
    await flush();
    expect(settled).toHaveBeenCalledWith({ kind: 'failed', code: 'no-session' });
  });

  it('joins a comparison another device started, which the state names', async () => {
    request.mockReturnValue(new Promise(() => undefined));
    comparison.follow('running');
    comparison.seen(refresh({ id: 'other', requestedAt: LATER }));
    expect(onRunning.mock.calls).toEqual([[true]]);
  });

  it('takes the end that arrived before the answer of the request', async () => {
    let answer: (value: unknown) => void = () => undefined;
    request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    comparison.follow('running');
    const asked = comparison.ask();
    comparison.seen(refresh({ status: 'done' }));
    answer({ refresh: refresh(), joined: false });
    await expect(asked).resolves.toEqual({ kind: 'done' });
  });

  describe('when the state names other comparisons before the answer of the request', () => {
    const failed = refresh({ status: 'failed', errorCode: 'no-session' });
    let answer: (value: unknown) => void;
    let asked: Promise<unknown> | undefined;

    beforeEach(() => {
      request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      comparison.follow('running');
      asked = comparison.ask();
    });

    it("answers with the end of the request's own comparison, not with the success of a later one", async () => {
      comparison.seen(failed);
      comparison.seen(refresh({ id: 'r2', requestedAt: LATER, status: 'done' }));
      answer({ refresh: refresh(), joined: false });
      await expect(asked).resolves.toEqual({ kind: 'failed', code: 'no-session' });
      expect(onRunning).toHaveBeenLastCalledWith(false);
    });

    it('answers with it also while a later one runs, which goes on showing', async () => {
      comparison.seen(failed);
      comparison.seen(refresh({ id: 'r2', requestedAt: LATER }));
      answer({ refresh: refresh(), joined: false });
      await expect(asked).resolves.toEqual({ kind: 'failed', code: 'no-session' });
      expect(onRunning.mock.calls).toEqual([[true]]);
      comparison.seen(refresh({ id: 'r2', requestedAt: LATER, status: 'done' }));
      expect(onRunning.mock.calls).toEqual([[true], [false]]);
    });

    it('takes a later one that is done where the end of its own never arrived', async () => {
      comparison.seen(refresh({ id: 'r2', requestedAt: LATER, status: 'done' }));
      answer({ refresh: refresh(), joined: false });
      await expect(asked).resolves.toEqual({ kind: 'done' });
    });
  });

  it('answers with the comparison that follows the start of the session', async () => {
    comparison.follow('starting');
    const asked = comparison.ask();
    expect(onRunning).toHaveBeenLastCalledWith(true);
    expect(request).not.toHaveBeenCalled();
    comparison.follow('running');
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    comparison.seen(refresh({ status: 'done' }));
    await expect(asked).resolves.toEqual({ kind: 'done' });
  });

  it.each(['stopped', 'retrying'] as const)('fails for a session that is %s', async (status) => {
    comparison.follow('starting');
    const waiting = comparison.ask();
    comparison.follow(status);
    await expect(waiting).resolves.toEqual({ kind: 'failed', code: null });
    await expect(comparison.ask()).resolves.toEqual({ kind: 'failed', code: null });
    expect(request).not.toHaveBeenCalled();
    expect(onRunning).toHaveBeenLastCalledWith(false);
  });

  it('asks once more after a 409, then fails', async () => {
    request.mockRejectedValue(refusal(409));
    comparison.follow('running');
    const asked = comparison.ask();
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(SPARK_REFRESH_RETRY_MS);
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    await expect(asked).resolves.toEqual({ kind: 'failed', code: null });
  });

  it.each([
    [refusal(429, { retryAfter: 42 }), { kind: 'limit', seconds: 42 }],
    [refusal(429), { kind: 'limit', seconds: 60 }],
    [refusal(500), { kind: 'failed', code: null }],
    [undefined, { kind: 'failed', code: null }],
  ])('answers the refusal %#', async (error, outcome) => {
    request.mockRejectedValue(error);
    comparison.follow('running');
    await expect(comparison.ask()).resolves.toEqual(outcome);
    expect(onRunning).toHaveBeenLastCalledWith(false);
    expect(onUnsupported).not.toHaveBeenCalled();
  });

  it('fails for an answer that names no comparison', async () => {
    request.mockResolvedValue(null);
    comparison.follow('running');
    await expect(comparison.ask()).resolves.toEqual({ kind: 'failed', code: null });
  });

  it('stops asking after a 404 of an older wallet-api, and has nothing to say', async () => {
    request.mockRejectedValue(refusal(404));
    comparison.follow('running');
    expect(onUnsupported).not.toHaveBeenCalled();
    await expect(comparison.ask()).resolves.toEqual({ kind: 'none' });
    expect(onUnsupported).toHaveBeenCalledTimes(1);
    expect(comparison.ask()).toBeUndefined();
    jest.advanceTimersByTime(SPARK_AUTOMATIC_FLOOR_MS);
    comeBack();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('ends by itself when no end arrives', async () => {
    comparison.follow('running');
    await flush();
    const asked = comparison.ask();
    jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS);
    await expect(asked).resolves.toEqual({ kind: 'failed', code: 'timeout' });
    expect(onRunning).toHaveBeenLastCalledWith(false);
    // The state that still calls it running does not bring it back.
    comparison.seen(refresh());
    expect(onRunning).toHaveBeenLastCalledWith(false);
  });

  it('gives a newer comparison the state names the whole time again', async () => {
    comparison.follow('running');
    await flush();
    const settled = jest.fn();
    void comparison.ask()?.then(settled);
    jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS - 1);
    comparison.seen(refresh({ id: 'r2', requestedAt: LATER }));
    jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS - 1);
    // The same one named again gets no further time.
    comparison.seen(refresh({ id: 'r2', requestedAt: LATER }));
    await flush();
    expect(settled).not.toHaveBeenCalled();
    expect(onRunning.mock.calls).toEqual([[true]]);
    jest.advanceTimersByTime(1);
    await flush();
    expect(settled).toHaveBeenCalledWith({ kind: 'failed', code: 'timeout' });
    expect(onRunning.mock.calls).toEqual([[true], [false]]);
  });

  it('ends the wait for a session that never starts to run', async () => {
    comparison.follow('starting');
    const asked = comparison.ask();
    jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS);
    await expect(asked).resolves.toEqual({ kind: 'failed', code: 'timeout' });
    expect(onRunning.mock.calls).toEqual([[true], [false]]);
    expect(request).not.toHaveBeenCalled();
  });

  it('answers those who wait and does nothing more once the wallet closed', async () => {
    request.mockRejectedValue(refusal(409));
    comparison.follow('running');
    const asked = comparison.ask();
    await flush();
    comparison.dispose();
    await expect(asked).resolves.toEqual({ kind: 'none' });
    expect(onRunning).toHaveBeenLastCalledWith(false);
    jest.advanceTimersByTime(SPARK_AUTOMATIC_FLOOR_MS);
    expect(comparison.seen(refresh())).toBe(false);
    comeBack();
    expect(comparison.ask()).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('ignores a refusal that arrives after the wallet closed', async () => {
    let refuse: (error: unknown) => void = () => undefined;
    request.mockReturnValue(new Promise((_resolve, reject) => (refuse = reject)));
    comparison.follow('running');
    comparison.dispose();
    refuse(refusal(500));
    await flush();
    expect(onRunning).not.toHaveBeenCalled();
  });
});

describe('sparkRefreshText', () => {
  it('has a sentence for a failure and for the limit only', () => {
    expect(sparkRefreshText({ kind: 'done' })).toBeUndefined();
    expect(sparkRefreshText({ kind: 'none' })).toBeUndefined();
    expect(sparkRefreshText({ kind: 'failed', code: 'some-code' })).toEqual({ text: SPARK_COMPARE_FAILED });
    expect(sparkRefreshText({ kind: 'failed', code: 'timeout' })).toEqual({ text: SPARK_COMPARE_TIMEOUT });
    expect(sparkRefreshText({ kind: 'limit', seconds: 9 })).toEqual({
      text: SPARK_COMPARE_LIMIT,
      values: { seconds: '9' },
    });
  });
});
