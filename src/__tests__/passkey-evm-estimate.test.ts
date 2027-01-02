// The end of wallet-api's estimate of an EVM payment: it is read on the live event, never on a schedule. The clock stands
// still in every test but where it is moved, so what a test sees without moving it came from an event.
import type { WalletApi, WalletEvmPayment } from '@dfx.swiss/core';
import { EvmSend, type KeyRing } from '@dfx.swiss/wallet';
import { EVM_ESTIMATE_LIMIT_MS, estimatedEvmPayment } from '../components/home/wallet/passkey-evm-estimate';
import {
  LIVE_BACKOFF_MAX_MS,
  LIVE_BACKOFF_MIN_MS,
  LOST_LIVE_EVENT,
  publishLiveVersion,
} from '../components/home/wallet/passkey-live';
import { evmPayment } from '../__fixtures__/evm-wallet';

const ESTIMATING = evmPayment({ state: 'estimating', hash: null });
const PREPARED = evmPayment({ state: 'prepared', hash: null });
const STALE = { statusCode: 503, code: 'ChainSyncStale', userMessage: 'Try again.', retryable: true };
const failure = (fields: object): Error => Object.assign(new Error('failed'), fields);

const prepare = jest.fn();
const read = jest.fn();
const release = jest.fn();
const answered = jest.fn();
const failed = jest.fn();
let log: jest.SpyInstance;
let online: jest.SpyInstance;
let visibility: jest.SpyInstance;
let ended: AbortController;

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
};
const event = async (): Promise<void> => {
  publishLiveVersion();
  await settle();
};
const safetyLoad = async (): Promise<void> => {
  publishLiveVersion(true);
  await settle();
};
const pass = async (ms: number): Promise<void> => {
  jest.advanceTimersByTime(ms);
  await settle();
};
const start = async (): Promise<void> => {
  void estimatedEvmPayment({ prepare, read, release }, ended.signal).then(answered, failed);
  await settle();
};

beforeEach(() => {
  jest.useFakeTimers();
  [prepare, read, release, answered, failed].forEach((mock) => mock.mockReset());
  prepare.mockResolvedValue(ESTIMATING);
  read.mockResolvedValue(ESTIMATING);
  release.mockResolvedValue(undefined);
  ended = new AbortController();
  jest.spyOn(Math, 'random').mockReturnValue(1);
  log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});
afterEach(() => {
  ended.abort();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it.each(['prepared', 'refused'] as const)('answers a payment that is %s at once as it is', async (state) => {
  const payment = evmPayment({ state });
  prepare.mockResolvedValue(payment);
  await start();
  expect(answered).toHaveBeenCalledWith(payment);
  await event();
  expect(read).not.toHaveBeenCalled();
});

it('hands on a refused prepare, with nothing to release', async () => {
  const refusal = failure({ statusCode: 422, code: 'InsufficientFunds' });
  prepare.mockRejectedValue(refusal);
  await start();
  expect(failed).toHaveBeenCalledWith(refusal);
  expect(release).not.toHaveBeenCalled();
});

describe('a payment wallet-api still estimates', () => {
  it.each(['prepared', 'refused', 'expired'] as const)('is answered as %s by the event, read once', async (state) => {
    const payment = evmPayment({ state, hash: null });
    await start();
    read.mockResolvedValue(payment);
    expect(read).not.toHaveBeenCalled();
    await event();
    expect(read.mock.calls).toEqual([['p-1']]);
    expect(answered).toHaveBeenCalledWith(payment);
    // Nothing waits or reads any more, and EvmSend releases what is to release.
    expect(jest.getTimerCount()).toBe(0);
    await event();
    expect(read).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('is read on no schedule before the limit', async () => {
    await start();
    await pass(EVM_ESTIMATE_LIMIT_MS - 1);
    expect(read).not.toHaveBeenCalled();
    expect(answered).not.toHaveBeenCalled();
  });

  it('waits on after an event about something else', async () => {
    await start();
    await event();
    expect(answered).not.toHaveBeenCalled();
    read.mockResolvedValue(PREPARED);
    await event();
    expect(answered).toHaveBeenCalledWith(PREPARED);
  });

  it('misses no event that arrives before the answer of the prepare', async () => {
    let answer: (payment: WalletEvmPayment) => void = () => undefined;
    prepare.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    read.mockResolvedValue(PREPARED);
    await start();
    await event();
    expect(read).not.toHaveBeenCalled();
    answer(ESTIMATING);
    await settle();
    expect(answered).toHaveBeenCalledWith(PREPARED);
  });

  it('is answered by the safety load when the event is lost, which is logged', async () => {
    await start();
    await safetyLoad();
    expect(log).not.toHaveBeenCalled();
    read.mockResolvedValue(PREPARED);
    await safetyLoad();
    expect(answered).toHaveBeenCalledWith(PREPARED);
    expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
  });

  it('logs nothing when the safety load delivers what an event announced', async () => {
    await start();
    read.mockRejectedValueOnce(failure({ statusCode: 0 }));
    await event();
    read.mockResolvedValue(PREPARED);
    await safetyLoad();
    expect(answered).toHaveBeenCalledWith(PREPARED);
    expect(log).not.toHaveBeenCalled();
  });

  it('repeats a read of an event that got no answer until one comes', async () => {
    await start();
    read.mockRejectedValueOnce(failure({ statusCode: 502 })).mockRejectedValueOnce(failure({ statusCode: 429 }));
    await event();
    await pass(LIVE_BACKOFF_MIN_MS);
    expect(read).toHaveBeenCalledTimes(2);
    read.mockResolvedValue(PREPARED);
    await pass(2 * LIVE_BACKOFF_MIN_MS);
    expect(answered).toHaveBeenCalledWith(PREPARED);
    expect(log).not.toHaveBeenCalled();
  });

  it('repeats no failed read of the safety load', async () => {
    await start();
    read.mockRejectedValue(undefined);
    await safetyLoad();
    await pass(LIVE_BACKOFF_MAX_MS);
    expect(read).toHaveBeenCalledTimes(1);
    expect(failed).not.toHaveBeenCalled();
  });

  it('sends nothing while the browser is offline, and is read when it is back', async () => {
    await start();
    online.mockReturnValue(false);
    await event();
    await pass(LIVE_BACKOFF_MIN_MS);
    expect(read).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    read.mockResolvedValue(PREPARED);
    await event();
    expect(answered).toHaveBeenCalledWith(PREPARED);
  });

  it.each([
    ['for good', { statusCode: 404, code: 'PrepareNotFound' }],
    ['with its own sentence', STALE],
  ])('fails and is released when wallet-api refuses the read %s', async (_name, fields) => {
    const refusal = failure(fields);
    read.mockRejectedValue(refusal);
    release.mockRejectedValue(new Error('released already'));
    await start();
    await event();
    expect(failed).toHaveBeenCalledWith(refusal);
    expect(release.mock.calls).toEqual([['p-1']]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([
    ['payment', { prepareId: 'p-2' }],
    ['network', { network: 'Polygon' }],
  ] as const)('takes no answer about another %s', async (_name, change) => {
    read.mockResolvedValue(evmPayment({ state: 'prepared', ...change }));
    await start();
    await event();
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'prepare-mismatch' }));
    expect(release).toHaveBeenCalledWith('p-1');
  });

  it('drops what older reads still answer', async () => {
    const reads: { resolve: (payment: WalletEvmPayment) => void; reject: (error: Error) => void }[] = [];
    read.mockImplementation(() => new Promise((resolve, reject) => reads.push({ resolve, reject })));
    await start();
    for (let index = 0; index < 5; index += 1) await event();
    // While the newest read is open an older one neither ends anything nor is repeated.
    reads[0].reject(failure({ statusCode: 502 }));
    reads[1].resolve(ESTIMATING);
    await settle();
    await pass(LIVE_BACKOFF_MAX_MS);
    expect(read).toHaveBeenCalledTimes(5);
    reads[4].resolve(PREPARED);
    await settle();
    reads[2].resolve(evmPayment({ state: 'refused' }));
    reads[3].reject(failure({ statusCode: 404 }));
    await settle();
    expect(answered.mock.calls).toEqual([[PREPARED]]);
    expect(failed).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  describe('at the limit', () => {
    it('is compared once more, and an end no event announced is logged as lost', async () => {
      await start();
      read.mockResolvedValue(PREPARED);
      await pass(EVM_ESTIMATE_LIMIT_MS);
      expect(answered).toHaveBeenCalledWith(PREPARED);
      expect(log.mock.calls).toEqual([[LOST_LIVE_EVENT]]);
    });

    it('logs nothing in a hidden tab, which closed its stream itself', async () => {
      visibility.mockReturnValue('hidden');
      await start();
      read.mockResolvedValue(PREPARED);
      await pass(EVM_ESTIMATE_LIMIT_MS);
      expect(answered).toHaveBeenCalledWith(PREPARED);
      expect(log).not.toHaveBeenCalled();
    });

    it.each([
      ['is not done', () => Promise.resolve(ESTIMATING)],
      ['cannot be read', () => Promise.reject(failure({ statusCode: 0 }))],
    ])('took too long when it %s, and is released', async (_name, answer) => {
      await start();
      read.mockImplementation(answer);
      await pass(EVM_ESTIMATE_LIMIT_MS);
      expect(read).toHaveBeenCalledTimes(1);
      expect(failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'evm-estimate-timeout' }));
      expect(release.mock.calls).toEqual([['p-1']]);
    });

    it('fails with the reason of wallet-api, which gave the estimate up', async () => {
      const stale = failure(STALE);
      await start();
      read.mockRejectedValue(stale);
      await pass(EVM_ESTIMATE_LIMIT_MS);
      expect(failed).toHaveBeenCalledWith(stale);
      expect(log).not.toHaveBeenCalled();
    });
  });

  it('is answered as it is when the wallet is locked, during the wait and during the prepare', async () => {
    await start();
    ended.abort();
    await settle();
    expect(answered.mock.calls).toEqual([[ESTIMATING]]);
    await event();
    await start();
    expect(answered.mock.calls).toEqual([[ESTIMATING], [ESTIMATING]]);
    expect(read).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });
});

// The package's own EvmSend on top: it gets no payment that is still estimated, so it never waits and asks by itself.
describe('EvmSend of @dfx.swiss/wallet', () => {
  const CANCEL = evmPayment({ state: 'estimating', kind: 'cancel', hash: null });
  const evmPaymentCall = jest.fn();

  const cancel = (): { evm: EvmSend; result: Promise<unknown> } => {
    const api = {
      evmPrepareCancel: () => estimatedEvmPayment({ prepare, read, release }, ended.signal),
      evmPayment: evmPaymentCall,
      evmCancelPrepare: (_network: string, prepareId: string) => release(prepareId),
    } as unknown as WalletApi;
    const keys = { evm: () => ({ address: CANCEL.from }) } as unknown as KeyRing;
    const evm = new EvmSend({ api, keys, env: 'prd', token: 'token' });
    const result = evm.cancelPayment({ network: 'Ethereum', prepareId: 'p-0' }, async () => false);
    return { evm, result: result.then(answered, failed) };
  };

  beforeEach(() => {
    evmPaymentCall.mockReset();
    prepare.mockResolvedValue(CANCEL);
  });

  it('goes on with the event, without a read or a timer of its own', async () => {
    cancel();
    await settle();
    read.mockResolvedValue({
      ...CANCEL,
      state: 'refused',
      refusal: { code: 'InsufficientFundsForFee', assetId: 'Ethereum/ETH', missing: '1' },
    });
    await event();
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'evm-payment-refused' }));
    expect(read).toHaveBeenCalledTimes(1);
    expect(evmPaymentCall).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('releases the payment when the wallet is locked during the estimate', async () => {
    const { evm } = cancel();
    await settle();
    evm.end();
    ended.abort();
    await settle();
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'sign-check-refused' }));
    expect(release.mock.calls).toEqual([['p-1']]);
    expect(read).not.toHaveBeenCalled();
    expect(evmPaymentCall).not.toHaveBeenCalled();
  });
});
