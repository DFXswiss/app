import { READ_RETRY_MAX_MS, READ_RETRY_MS, readUntilAnswered } from '../components/home/wallet/passkey-read-again';

// Lets the settled promises of a read run.
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('a read that is repeated until wallet-api answers it', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('reads at once and hands on the answer, without a second read', async () => {
    const read = jest.fn(async () => 'answer');
    const answered = jest.fn();
    readUntilAnswered(read, answered);
    expect(read).toHaveBeenCalledTimes(1);
    await settle();
    expect(answered).toHaveBeenCalledWith('answer');
    jest.advanceTimersByTime(READ_RETRY_MAX_MS * 4);
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('repeats a failed read after 1 s, doubled up to 30 s, until it is answered', async () => {
    let fail = 7;
    const read = jest.fn(async () => {
      if (fail-- > 0) throw new Error('down');
      return 'answer';
    });
    const answered = jest.fn();
    readUntilAnswered(read, answered);
    const waits = [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000];
    expect(waits[0]).toBe(READ_RETRY_MS);
    for (const [index, wait] of waits.entries()) {
      await settle();
      expect(read).toHaveBeenCalledTimes(index + 1);
      // Not a millisecond earlier.
      jest.advanceTimersByTime(wait - 1);
      await settle();
      expect(read).toHaveBeenCalledTimes(index + 1);
      jest.advanceTimersByTime(1);
    }
    await settle();
    expect(read).toHaveBeenCalledTimes(8);
    expect(answered).toHaveBeenCalledTimes(1);
    expect(answered).toHaveBeenCalledWith('answer');
  });

  it('repeats a read that throws instead of returning a promise', async () => {
    const read = jest
      .fn<Promise<string>, []>()
      .mockImplementationOnce(() => {
        throw new Error('no session');
      })
      .mockResolvedValue('answer');
    const answered = jest.fn();
    readUntilAnswered(read, answered);
    await settle();
    jest.advanceTimersByTime(READ_RETRY_MS);
    await settle();
    expect(answered).toHaveBeenCalledWith('answer');
  });

  it('does not repeat a failure the caller calls final', async () => {
    const refusal = Object.assign(new Error('off'), { statusCode: 403 });
    const read = jest.fn(async () => {
      throw refusal;
    });
    const final = jest.fn(() => true);
    const answered = jest.fn();
    readUntilAnswered(read, answered, final);
    await settle();
    expect(final).toHaveBeenCalledWith(refusal);
    jest.advanceTimersByTime(READ_RETRY_MAX_MS * 4);
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    expect(answered).not.toHaveBeenCalled();
  });

  it('hands nothing on and reads no more after its stop', async () => {
    let answer: (value: string) => void = () => undefined;
    const read = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(new Error('down'))
      .mockImplementation(() => new Promise<string>((resolve) => (answer = resolve)));
    const answered = jest.fn();
    const final = jest.fn(() => false);
    const stop = readUntilAnswered(read, answered, final);
    await settle();
    jest.advanceTimersByTime(READ_RETRY_MS);
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    // Superseded while the second read is on its way: its answer is dropped.
    stop();
    answer('late');
    await settle();
    expect(answered).not.toHaveBeenCalled();

    // Superseded while it waits for the next read: the wait ends.
    const failing = jest.fn(async () => {
      throw new Error('down');
    });
    const stopWaiting = readUntilAnswered(failing, answered);
    await settle();
    stopWaiting();
    jest.advanceTimersByTime(READ_RETRY_MAX_MS * 4);
    await settle();
    expect(failing).toHaveBeenCalledTimes(1);
  });
});
