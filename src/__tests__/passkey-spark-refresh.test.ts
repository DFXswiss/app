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
  type SparkRefreshSource,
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
  let onEnded: jest.Mock;
  let onUnsupported: jest.Mock;
  let comparison: SparkComparison;
  let live: boolean;

  const open = (account = 'account-1') =>
    new SparkComparison({ account, live: () => live, request, onRunning, onEnded, onUnsupported });
  const seen = (named: SparkRefresh, by: SparkRefreshSource = 'wallet') => comparison.seen(named, by);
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
    onEnded = jest.fn();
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
    seen(refresh());
    expect(onRunning.mock.calls).toEqual([[true]]);
    seen(refresh({ status: 'done' }));
    seen(refresh({ status: 'done' }));
    expect(onRunning.mock.calls).toEqual([[true], [false]]);

    jest.advanceTimersByTime(SPARK_AUTOMATIC_FLOOR_MS);
    comeBack();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('sends a comparison nobody asked for at most every 10 s, also after the wallet was opened again', async () => {
    live = false;
    comparison.follow('running');
    await flush();
    seen(refresh({ status: 'done' }));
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
    seen(refresh({ status: 'done' }));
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
    seen(refresh({ status: 'done' }));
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
    seen(refresh({ status: 'done' }));
    await expect(Promise.all(answers)).resolves.toEqual([{ kind: 'done' }, { kind: 'done' }, { kind: 'done' }]);

    // The next one is a new comparison; the state still names the last one meanwhile, which answers nobody.
    request.mockResolvedValue({ refresh: refresh({ id: 'r2', requestedAt: LATER }), joined: false });
    const settled = jest.fn();
    void comparison.ask()?.then(settled);
    seen(refresh({ status: 'done' }));
    await flush();
    seen(refresh({ status: 'done' }));
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    expect(settled).not.toHaveBeenCalled();
    seen(refresh({ id: 'r2', requestedAt: LATER, status: 'failed', errorCode: 'no-session' }));
    await flush();
    expect(settled).toHaveBeenCalledWith({ kind: 'failed', code: 'no-session' });
  });

  it('joins a comparison another device started, which the state names', async () => {
    request.mockReturnValue(new Promise(() => undefined));
    comparison.follow('running');
    seen(refresh({ id: 'other', requestedAt: LATER }));
    expect(onRunning.mock.calls).toEqual([[true]]);
  });

  it('takes the end that arrived before the answer of the request', async () => {
    let answer: (value: unknown) => void = () => undefined;
    request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    comparison.follow('running');
    const asked = comparison.ask();
    seen(refresh({ status: 'done' }));
    answer({ refresh: refresh(), joined: false });
    await expect(asked).resolves.toEqual({ kind: 'done' });
  });

  describe('when the state names other comparisons before the answer of the request', () => {
    const failed = refresh({ status: 'failed', errorCode: 'no-session' });
    let answer: (value: unknown) => void;
    let asked: Promise<unknown> | undefined;

    beforeEach(() => {
      request.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
      comparison.follow('running');
      asked = comparison.ask();
    });

    it("answers with the end of the request's own comparison, not with the success of a later one", async () => {
      seen(failed);
      seen(refresh({ id: 'r2', requestedAt: LATER, status: 'done' }));
      answer({ refresh: refresh(), joined: false });
      await expect(asked).resolves.toEqual({ kind: 'failed', code: 'no-session' });
      expect(onRunning).toHaveBeenLastCalledWith(false);
    });

    it('answers with it also while a later one runs, which goes on showing', async () => {
      seen(failed);
      seen(refresh({ id: 'r2', requestedAt: LATER }));
      answer({ refresh: refresh(), joined: false });
      await expect(asked).resolves.toEqual({ kind: 'failed', code: 'no-session' });
      expect(onRunning.mock.calls).toEqual([[true]]);
      seen(refresh({ id: 'r2', requestedAt: LATER, status: 'done' }));
      expect(onRunning.mock.calls).toEqual([[true], [false]]);
    });

    it('never tells the success of a later one where the end of its own never arrived', async () => {
      seen(refresh({ id: 'r2', requestedAt: LATER, status: 'done' }));
      answer({ refresh: refresh(), joined: false });
      await expect(asked).resolves.toEqual({ kind: 'failed', code: null });
    });

    it('keeps who shares a running one apart from the refusal of the request', async () => {
      seen(refresh());
      const shared = comparison.ask();
      answer(undefined);
      await expect(asked).resolves.toEqual({ kind: 'failed', code: null });
      seen(refresh({ status: 'done' }));
      await expect(shared).resolves.toEqual({ kind: 'done' });
    });

    it('gives the request up at the deadline: the next reload asks again, and its late answer counts no more', async () => {
      jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS);
      await expect(asked).resolves.toEqual({ kind: 'failed', code: 'timeout' });
      const late = answer;
      const again = comparison.ask();
      expect(request).toHaveBeenCalledTimes(2);
      const settled = jest.fn();
      void again?.then(settled);
      late({ refresh: refresh({ status: 'done' }), joined: false });
      await flush();
      expect(settled).not.toHaveBeenCalled();
      answer({ refresh: refresh({ id: 'r2', requestedAt: LATER }), joined: false });
      await flush();
      seen(refresh({ id: 'r2', requestedAt: LATER, status: 'done' }));
      await expect(again).resolves.toEqual({ kind: 'done' });
    });

    it('gives the request up 95 s after it was sent, also when the state names a running one meanwhile', async () => {
      const settled = jest.fn();
      void asked?.then(settled);
      jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS - 1);
      seen(refresh({ id: 'r2', requestedAt: LATER }));
      await flush();
      expect(settled).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      await flush();
      expect(settled).toHaveBeenCalledWith({ kind: 'failed', code: 'timeout' });
      // The one the state named goes on, and its end is told to who shares it; the late answer counts no more.
      expect(onRunning.mock.calls).toEqual([[true]]);
      const shared = comparison.ask();
      answer({ refresh: refresh({ id: 'r3', requestedAt: LATER, status: 'done' }), joined: false });
      await flush();
      expect(onRunning.mock.calls).toEqual([[true]]);
      seen(refresh({ id: 'r2', requestedAt: LATER, status: 'done' }));
      await expect(shared).resolves.toEqual({ kind: 'done' });
      expect(request).toHaveBeenCalledTimes(1);
      void comparison.ask();
      expect(request).toHaveBeenCalledTimes(2);
    });
  });

  it('leaves a request its 95 s when the wait of who asked before it was sent is over', async () => {
    let answer: (value: unknown) => void = () => undefined;
    request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    comparison.follow('starting');
    const early = comparison.ask();
    jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS - 1);
    comparison.follow('running');
    jest.advanceTimersByTime(1);
    await expect(early).resolves.toEqual({ kind: 'failed', code: 'timeout' });
    const asked = comparison.ask();
    jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS - 2);
    answer({ refresh: refresh({ status: 'done' }), joined: false });
    await expect(asked).resolves.toEqual({ kind: 'done' });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('gives a request nobody waits for up at the deadline too, and ignores its late refusal', async () => {
    let refuse: (error: unknown) => void = () => undefined;
    request.mockReturnValueOnce(new Promise((_resolve, reject) => (refuse = reject)));
    comparison.follow('running');
    jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS);
    expect(onRunning).not.toHaveBeenCalled();
    const asked = comparison.ask();
    expect(request).toHaveBeenCalledTimes(2);
    refuse(refusal(404));
    await flush();
    expect(onUnsupported).not.toHaveBeenCalled();
    seen(refresh({ status: 'done' }));
    await expect(asked).resolves.toEqual({ kind: 'done' });
  });

  it.each([
    ['done', { status: 'done' }],
    ['running', {}],
  ] as const)('says that the end is not known once the state names a newer one that is %s', async (_name, patch) => {
    comparison.follow('running');
    await flush();
    const asked = comparison.ask();
    // The events were lost while the comparison failed; the next state names the one after it.
    seen(refresh({ id: 'r2', requestedAt: LATER, ...patch }));
    await expect(asked).resolves.toEqual({ kind: 'failed', code: null });
  });

  it('shares the one that runs with who asked before the session started', async () => {
    comparison.follow('starting');
    const asked = comparison.ask();
    seen(refresh());
    seen(refresh({ status: 'done' }));
    await expect(asked).resolves.toEqual({ kind: 'done' });
    expect(request).not.toHaveBeenCalled();
  });

  it('starts one when the page is back although the session ran all the while, at most every 10 s', async () => {
    comparison.follow('running');
    await flush();
    seen(refresh({ status: 'done' }));
    comparison.back();
    expect(request).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(SPARK_AUTOMATIC_FLOOR_MS);
    comparison.back();
    expect(request).toHaveBeenCalledTimes(2);
    // While the session does not run, its start is the moment.
    comparison.follow('paused');
    jest.advanceTimersByTime(SPARK_AUTOMATIC_FLOOR_MS);
    comparison.back();
    expect(request).toHaveBeenCalledTimes(2);
  });

  describe('the read of the wallet after a comparison', () => {
    let answer: (value: unknown) => void;
    let refuse: (error: unknown) => void;
    beforeEach(() => {
      request.mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            answer = resolve;
            refuse = reject;
          }),
      );
      comparison.follow('running');
    });

    it('is asked for where the state alone told the end, and not where a read of the wallet did', async () => {
      answer({ refresh: refresh(), joined: false });
      await flush();
      seen(refresh({ status: 'done' }), 'state');
      expect(onEnded).toHaveBeenCalledTimes(1);

      void comparison.ask();
      answer({ refresh: refresh({ id: 'r2', requestedAt: LATER }), joined: false });
      await flush();
      seen(refresh({ id: 'r2', requestedAt: LATER, status: 'done' }), 'wallet');
      expect(onRunning).toHaveBeenLastCalledWith(false);
      expect(onEnded).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the late answer of the request', () => answer({ refresh: refresh(), joined: false })],
      ['a request that is lost', () => refuse(refusal(0))],
      ['the deadline', () => void jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS)],
    ])('is asked for at once where the state tells the end first, and not again with %s', async (_name, end) => {
      seen(refresh({ status: 'done' }), 'state');
      expect(onEnded).toHaveBeenCalledTimes(1);
      const asked = comparison.ask();
      end();
      await asked;
      expect(onRunning).toHaveBeenLastCalledWith(false);
      expect(onEnded).toHaveBeenCalledTimes(1);
    });

    it('is asked for where the answer of the request itself names the end, and where the deadline makes it', async () => {
      answer({ refresh: refresh({ status: 'done' }), joined: true });
      await flush();
      expect(onEnded).toHaveBeenCalledTimes(1);
      void comparison.ask();
      answer({ refresh: refresh({ id: 'r2', requestedAt: LATER }), joined: false });
      await flush();
      jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS);
      expect(onEnded).toHaveBeenCalledTimes(2);
    });

    it('answers a request that names a comparison whose end is known already', async () => {
      seen(refresh({ status: 'done' }));
      answer({ refresh: refresh(), joined: false });
      await flush();
      const again = comparison.ask();
      answer({ refresh: refresh(), joined: true });
      await expect(again).resolves.toEqual({ kind: 'done' });
      expect(onEnded).not.toHaveBeenCalled();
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
    seen(refresh({ status: 'done' }));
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
    seen(refresh());
    expect(onRunning).toHaveBeenLastCalledWith(false);
  });

  it('gives a newer comparison the state names the whole time again', async () => {
    comparison.follow('running');
    await flush();
    const settled = jest.fn();
    jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS - 1);
    seen(refresh({ id: 'r2', requestedAt: LATER }));
    void comparison.ask()?.then(settled);
    jest.advanceTimersByTime(SPARK_REFRESH_DEADLINE_MS - 1);
    // The same one named again gets no further time.
    seen(refresh({ id: 'r2', requestedAt: LATER }));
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
    seen(refresh());
    expect(onRunning).toHaveBeenLastCalledWith(false);
    expect(onEnded).not.toHaveBeenCalled();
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
