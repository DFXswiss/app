// The state of a payment on an EVM network from the user's yes on. EvmSend of the package is mocked (wallet-client.ts
// builds it); here are the slot of the session, the payment without a known outcome and its retry, also after a reload
// and from another tab, the cancellations this device knows, and that no state of the tab outlives the session.
const mockDevice: { store?: DeviceStore } = {};
jest.mock('@dfx.swiss/wallet', () => ({
  ...jest.requireActual('@dfx.swiss/wallet'),
  createDefaultKeyValueStore: () => mockDevice.store,
}));
const mockSend = {
  account: jest.fn(),
  send: jest.fn(),
  speedUp: jest.fn(),
  cancelPayment: jest.fn(),
  submit: jest.fn(),
  outcome: jest.fn(),
  release: jest.fn(),
};
const mockEvmSend = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ evmSend: mockEvmSend }),
}));
const mockHold = jest.fn();
const mockRelease = jest.fn();
jest.mock('../components/home/wallet/passkey-guard', () => ({
  holdWalletLock: () => {
    mockHold();
    return mockRelease;
  },
}));

import type { WalletEvmPayment } from '@dfx.swiss/core';
import type { EvmPaymentReview, EvmReviewer } from '@dfx.swiss/wallet';
import { EVM_RECORDS_UNAVAILABLE } from '../components/home/wallet/passkey-evm-error-text';
import {
  cancelledHere,
  clearEvmProgress,
  EVM_END_WAIT_MS,
  endEvmPayments,
  evmAccount,
  getEvmProgress,
  keptEvmPayment,
  payEvm,
  restoreEvmPayments,
  retryEvmPayment,
  subscribeEvmPayment,
  type EvmReplaced,
  type EvmResult,
} from '../components/home/wallet/passkey-evm-payment';
import { EVM_CANCELLED, EVM_PAYMENTS } from '../components/home/wallet/passkey-evm-records';
import { PASSKEY_LOCKED, PASSKEY_PAYMENT_IN_FLIGHT } from '../components/home/wallet/passkey-payment';
import {
  getDeskSend,
  holdSessionEnd,
  reserveSellPayment,
  setOpenPasskey,
  settleSellPayment,
  whenSessionMayEnd,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';
import { DeviceStore } from '../__fixtures__/device-store';
import { evmPayment, evmReview, HASH, RECIPIENT } from '../__fixtures__/evm-wallet';

const store = new DeviceStore();
mockDevice.store = store;
let count = 0;
let session: OpenPasskey;
const keptOf15 = evmReview().payment;
const keptOf = { asset: 'native' as const, recipient: RECIPIENT, amount: '1', nonce: '7' };
const signed = { network: 'Ethereum', prepareId: 'p-1', expiresAt: '', transaction: '0x', hash: HASH } as const;
const yes = () => Promise.resolve(true);
const failure = (code: string, extra: object = {}) => Object.assign(new Error(code), { code, ...extra });

// A call of the package: it asks for the review, then ends as `end` says.
function run(end: () => Promise<WalletEvmPayment>, review: EvmPaymentReview = evmReview()) {
  return async (_send: unknown, confirm: EvmReviewer): Promise<EvmResult> => {
    await Promise.resolve();
    if ((await confirm(review)) !== true) throw failure('evm-payment-cancelled');
    return { payment: await end(), review, signed, kept: keptOf } as EvmResult;
  };
}

const unknownSubmit = () => Promise.reject(failure('submit-unknown', { signed }));

beforeEach(() => {
  jest.clearAllMocks();
  Object.values(mockSend).forEach((method) => method.mockReset());
  mockEvmSend.mockReturnValue(mockSend);
  count += 1;
  store.data.clear();
  store.fails = false;
  session = {
    token: `evm-${count}`,
    accountId: `account-${count}`,
    bitcoinNetwork: 'mainnet',
    keys: {} as OpenPasskey['keys'],
  };
  setOpenPasskey(session);
});
// A submit that ends only with its test: a payment on its way keeps the slot of the wallet, also for the next test.
const pending: ((error: Error) => void)[] = [];
const never = () => new Promise<never>((_resolve, reject) => pending.push(reject));
const later = () => new Promise((resolve) => setTimeout(resolve, 0));
afterEach(async () => {
  setOpenPasskey(undefined);
  pending.splice(0).forEach((end) => end(new Error('the page is gone')));
  await later();
  expect(getDeskSend()?.operation).toBeUndefined();
});

describe('payEvm', () => {
  it('holds the wallet from the yes to the end of the submit, then keeps the result', async () => {
    const changes = jest.fn();
    const stop = subscribeEvmPayment(changes);
    let finish: (payment: WalletEvmPayment) => void = () => undefined;
    const confirm = jest.fn(yes);
    const review = evmReview();
    const paying = payEvm(
      run(() => new Promise((resolve) => (finish = resolve)), review),
      confirm,
    );
    expect(getDeskSend()?.operation).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(confirm).toHaveBeenCalledWith(review);
    expect(getDeskSend()).toEqual(expect.objectContaining({ kind: 'evm', session }));
    expect(getEvmProgress()).toEqual({ status: 'submitting', review });
    expect(mockHold).toHaveBeenCalledTimes(1);
    expect(mockRelease).not.toHaveBeenCalled();
    // Nothing leaves a payment that is being submitted, and no second one starts.
    clearEvmProgress();
    expect(getEvmProgress()?.status).toBe('submitting');
    await expect(
      payEvm(
        run(async () => evmPayment()),
        yes,
      ),
    ).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    const payment = evmPayment();
    finish(payment);
    await paying;
    expect(getEvmProgress()).toEqual({ status: 'done', review, payment });
    expect(getDeskSend()?.operation).toBeUndefined();
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(mockEvmSend).toHaveBeenCalledWith(session, session.keys);
    expect(keptEvmPayment('p-1')).toBe(keptOf);
    expect(keptEvmPayment('p-2')).toBeUndefined();
    expect(changes).toHaveBeenCalled();
    stop();
    changes.mockClear();
    clearEvmProgress();
    expect(getEvmProgress()).toBeUndefined();
    expect(changes).not.toHaveBeenCalled();
  });

  it('needs the open wallet with its keys', async () => {
    setOpenPasskey({ ...session, keys: undefined });
    await expect(
      payEvm(
        run(async () => evmPayment()),
        yes,
      ),
    ).rejects.toThrow(PASSKEY_LOCKED);
    setOpenPasskey(undefined);
    await expect(
      payEvm(
        run(async () => evmPayment()),
        yes,
      ),
    ).rejects.toThrow(PASSKEY_LOCKED);
    expect(() => evmAccount('Ethereum')).toThrow(PASSKEY_LOCKED);
    expect(keptEvmPayment('p-1')).toBeUndefined();
    expect(cancelledHere('p-1')).toBe(false);
  });

  it('reads the account of a network through the package', async () => {
    const account = { network: 'Ethereum' };
    mockSend.account.mockResolvedValue(account);
    await expect(evmAccount('Ethereum')).resolves.toBe(account);
    expect(mockSend.account).toHaveBeenCalledWith('Ethereum');
  });

  it('leaves no trace of a payment the user declined or the package refused before the signature', async () => {
    await expect(
      payEvm(
        run(async () => evmPayment()),
        () => Promise.resolve(false),
      ),
    ).rejects.toMatchObject({
      code: 'evm-payment-cancelled',
    });
    await expect(payEvm(() => Promise.reject(failure('evm-fee-too-high')), yes)).rejects.toMatchObject({
      code: 'evm-fee-too-high',
    });
    expect(getEvmProgress()).toBeUndefined();
    expect(mockHold).not.toHaveBeenCalled();
    // The confirmation failed after the yes: nothing was signed, and the wallet is free again.
    const refused = run(() => Promise.reject(new Error('not confirmed')));
    await expect(payEvm(refused, yes)).rejects.toThrow('not confirmed');
    expect(getEvmProgress()).toBeUndefined();
    expect(getDeskSend()?.operation).toBeUndefined();
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('confirms nothing while another payment of the wallet took the slot during the review', async () => {
    const other = new Promise<never>(() => undefined);
    const confirm = () => {
      reserveSellPayment(session, other as never);
      return Promise.resolve(true);
    };
    const paying = payEvm(
      run(async () => evmPayment()),
      confirm,
    );
    await expect(paying).rejects.toMatchObject({ code: 'evm-payment-cancelled' });
    expect(mockHold).not.toHaveBeenCalled();
    settleSellPayment(session, other as never);
  });

  it.each(['rejected', 'expired', 'refused'] as const)('says that nothing was sent when it ends %s', async (state) => {
    await payEvm(
      run(async () => evmPayment({ state })),
      yes,
    );
    expect(getEvmProgress()).toMatchObject({ status: 'refused', error: { code: 'PaymentNotSubmitted' } });
    clearEvmProgress();
    expect(getEvmProgress()).toBeUndefined();
  });

  // WalletEvmPaymentState of @dfx.swiss/core. The type makes this list complete: a new state does not compile.
  const STATES: Record<WalletEvmPayment['state'], 'done' | 'refused' | 'unknown'> = {
    estimating: 'unknown',
    prepared: 'unknown',
    refused: 'refused',
    queued: 'done',
    broadcast: 'done',
    confirmed: 'done',
    rejected: 'refused',
    reverted: 'done',
    replaced: 'done',
    expired: 'refused',
  };
  const states = [...Object.entries(STATES), ['a state of a later wallet-api', 'unknown'] as const];

  it.each(states)('reads the answer %s to the submit as %s', async (state, status) => {
    await payEvm(
      run(async () => evmPayment({ state: state as WalletEvmPayment['state'] })),
      yes,
    );
    expect(getEvmProgress()?.status).toBe(status);
    // A payment without an outcome stays on the device with its signed transaction, and blocks a new one.
    expect(await store.keys(EVM_PAYMENTS)).toHaveLength(status === 'unknown' ? 1 : 0);
    if (status === 'unknown') expect(getEvmProgress()).toMatchObject({ signed });
  });

  it.each(states)('reads the answer %s to the question for the outcome as %s', async (state, status) => {
    await payEvm(run(unknownSubmit), yes);
    const payment = evmPayment({ state: state as WalletEvmPayment['state'] });
    // Neither the repeated submit nor the outcome may count as sent while the state does not say so.
    mockSend.submit.mockResolvedValue(evmPayment({ state: 'prepared' }));
    mockSend.outcome.mockResolvedValue(payment);
    await retryEvmPayment();
    expect(mockSend.outcome).toHaveBeenCalledTimes(1);
    expect(getEvmProgress()?.status).toBe(status);
    expect(await store.keys(EVM_PAYMENTS)).toHaveLength(status === 'unknown' ? 1 : 0);
  });

  it('keeps the refusal of a submit', async () => {
    const error = failure('submit-refused', { signed });
    await payEvm(
      run(() => Promise.reject(error)),
      yes,
    );
    expect(getEvmProgress()).toMatchObject({ status: 'refused', error });
  });

  it('shows a late result on no other session, and forgets everything with the session', async () => {
    let finish: (payment: WalletEvmPayment) => void = () => undefined;
    const paying = payEvm(
      run(() => new Promise((resolve) => (finish = resolve))),
      yes,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const changes = jest.fn();
    const stop = subscribeEvmPayment(changes);
    setOpenPasskey({ ...session, token: 'another' });
    expect(changes).toHaveBeenCalledTimes(1);
    expect(getEvmProgress()).toBeUndefined();
    finish(evmPayment());
    await paying;
    expect(getEvmProgress()).toBeUndefined();
    expect(keptEvmPayment('p-1')).toBeUndefined();
    stop();
  });
});

describe('a submit without an answer', () => {
  async function unknown(): Promise<void> {
    await payEvm(run(unknownSubmit), yes);
    expect(getEvmProgress()).toMatchObject({ status: 'unknown', signed });
  }

  it('keeps the signed payment, and no new payment starts before its outcome is known', async () => {
    await unknown();
    clearEvmProgress();
    expect(getEvmProgress()?.status).toBe('unknown');
    await expect(
      payEvm(
        run(async () => evmPayment()),
        yes,
      ),
    ).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
  });

  it('submits the same signed payment again', async () => {
    await unknown();
    const payment = evmPayment();
    mockSend.submit.mockResolvedValue(payment);
    await retryEvmPayment();
    expect(mockSend.submit).toHaveBeenCalledWith(signed, { outcomeUnknown: true });
    expect(getEvmProgress()).toMatchObject({ status: 'done', payment });
    expect(getDeskSend()?.operation).toBeUndefined();
    expect(mockRelease).toHaveBeenCalledTimes(2);
    // Only a payment without an outcome is submitted again.
    await retryEvmPayment();
    expect(mockSend.submit).toHaveBeenCalledTimes(1);
  });

  it('ends with wallet-api’s refusal', async () => {
    await unknown();
    const error = failure('submit-refused', { signed });
    mockSend.submit.mockRejectedValue(error);
    await retryEvmPayment();
    expect(getEvmProgress()).toMatchObject({ status: 'refused', error });
    expect(mockSend.outcome).not.toHaveBeenCalled();
  });

  it('asks wallet-api for the outcome when the second submit has no answer either', async () => {
    await unknown();
    mockSend.submit.mockRejectedValue(failure('submit-unknown', { signed }));
    mockSend.outcome.mockResolvedValue(evmPayment());
    await retryEvmPayment();
    expect(mockSend.outcome).toHaveBeenCalledWith({ network: 'Ethereum', prepareId: 'p-1', hash: HASH });
    expect(getEvmProgress()?.status).toBe('done');
  });

  it.each([
    ['PaymentNotSubmitted', undefined, 'refused'],
    ['PaymentNotSubmitted', failure('PrepareExpired'), 'refused'],
    ['PaymentNotSubmitted', failure('PaymentAlreadySubmitted'), 'unknown'],
    ['PaymentNotSubmitted', new Error('network'), 'unknown'],
    ['PrepareExpired', undefined, 'refused'],
    ['InternalServerError', undefined, 'unknown'],
  ])('after the answer %s and the release %s the payment is %s', async (code, released, status) => {
    await unknown();
    mockSend.submit.mockRejectedValue(new Error('network'));
    mockSend.outcome.mockRejectedValue(failure(code));
    if (released) mockSend.release.mockRejectedValue(released);
    else mockSend.release.mockResolvedValue(undefined);
    await retryEvmPayment();
    expect(getEvmProgress()?.status).toBe(status);
    // A payment wallet-api never got is released first, so that a late submit cannot arrive after "nothing was sent".
    expect(mockSend.release).toHaveBeenCalledTimes(code === 'PaymentNotSubmitted' ? 1 : 0);
  });

  it('stays unknown without any answer', async () => {
    await unknown();
    mockSend.submit.mockRejectedValue(undefined);
    mockSend.outcome.mockRejectedValue(new Error('network'));
    await retryEvmPayment();
    expect(getEvmProgress()?.status).toBe('unknown');
  });

  it('waits while another payment holds the wallet', async () => {
    await unknown();
    const other = new Promise<never>(() => undefined);
    reserveSellPayment(session, other as never);
    await retryEvmPayment();
    expect(mockSend.submit).not.toHaveBeenCalled();
    expect(getEvmProgress()?.status).toBe('unknown');
    settleSellPayment(session, other as never);
  });
});

// The page is gone and opened again: the memory of the tab is empty, the device's store is not.
async function reload(): Promise<void> {
  setOpenPasskey(undefined);
  setOpenPasskey(session);
  await restoreEvmPayments();
}

type Tab = typeof import('../components/home/wallet/passkey-evm-payment') & {
  open: typeof setOpenPasskey;
};
// Another tab of the same browser: modules, and so memory, of its own; the device's store is the same one.
function otherTab(): Tab {
  const tabs: Tab[] = [];
  jest.isolateModules(() => {
    const { setOpenPasskey: open } = jest.requireActual('../components/home/wallet/passkey-session');
    tabs.push({ ...jest.requireActual('../components/home/wallet/passkey-evm-payment'), open });
  });
  tabs[0].open(session);
  return tabs[0];
}
const newPayment = () => jest.fn(run(async () => evmPayment({ prepareId: 'p-2' })));

// README of @dfx.swiss/wallet, "EVM send flow": "No second payment after `submit-unknown`" is the duty of the app.
describe('no second payment while the outcome of one is unknown', () => {
  it('finds the payment after a reload with its signed transaction, and submits that one', async () => {
    await payEvm(run(unknownSubmit), yes);
    await reload();
    expect(getEvmProgress()).toEqual({
      status: 'unknown',
      review: expect.objectContaining({ network: 'Ethereum', prepareId: 'p-1', kind: 'payment', payment: keptOf15 }),
      cancels: [],
      signed,
    });
    const second = newPayment();
    await expect(payEvm(second, yes)).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    expect(second).not.toHaveBeenCalled();
    mockSend.submit.mockResolvedValue(evmPayment());
    await retryEvmPayment();
    expect(mockSend.submit).toHaveBeenCalledWith(signed, { outcomeUnknown: true });
    expect(getEvmProgress()?.status).toBe('done');
    // Its outcome is known: nothing is left on the device, and the next payment starts.
    await reload();
    expect(getEvmProgress()).toBeUndefined();
    await payEvm(second, yes);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('starts nothing even when the page never asked for what the device kept', async () => {
    await payEvm(run(unknownSubmit), yes);
    setOpenPasskey(undefined);
    setOpenPasskey(session);
    const second = newPayment();
    await expect(payEvm(second, yes)).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    expect(second).not.toHaveBeenCalled();
    expect(getEvmProgress()?.status).toBe('unknown');
  });

  it('finds a payment whose page was reloaded before the submit ended, and only asks wallet-api for it', async () => {
    payEvm(run(never), yes).catch(() => undefined);
    await later();
    await reload();
    // The slot of the wallet is that of the old page, which a real reload takes with it.
    expect(getEvmProgress()?.status).toBe('unknown');
    expect(getEvmProgress()).not.toHaveProperty('signed');
    const tab = otherTab();
    await tab.restoreEvmPayments();
    mockSend.outcome.mockRejectedValue(failure('InternalServerError'));
    await tab.retryEvmPayment();
    expect(tab.getEvmProgress()).toMatchObject({ status: 'unknown', error: { code: 'InternalServerError' } });
    mockSend.outcome.mockRejectedValue(failure('PaymentNotSubmitted'));
    mockSend.release.mockResolvedValue(undefined);
    await tab.retryEvmPayment();
    expect(mockSend.submit).not.toHaveBeenCalled();
    expect(mockSend.outcome).toHaveBeenLastCalledWith({ network: 'Ethereum', prepareId: 'p-1', hash: undefined });
    // Released before anything says "nothing was sent": a submit still on its way finds no prepared payment any more.
    expect(mockSend.release).toHaveBeenCalledWith('Ethereum', 'p-1');
    expect(tab.getEvmProgress()?.status).toBe('refused');
  });

  it('leads another tab to the payment, whether it starts one or already shows a review', async () => {
    const tab = otherTab();
    const inReview = newPayment();
    let answer: (yes: boolean) => void = () => undefined;
    const reviewed = tab.payEvm(inReview, () => new Promise((resolve) => (answer = resolve)));
    await later();
    await payEvm(run(unknownSubmit), yes);
    answer(true);
    await expect(reviewed).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    expect(tab.getEvmProgress()).toMatchObject({ status: 'unknown', signed });

    const third = otherTab();
    const started = newPayment();
    await expect(third.payEvm(started, yes)).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    expect(started).not.toHaveBeenCalled();
    expect(third.getEvmProgress()).toMatchObject({ status: 'unknown', signed });
  });

  it('starts one payment for a repeated tap', async () => {
    const first = jest.fn(run(never));
    const second = newPayment();
    const paying = [payEvm(first, yes), payEvm(second, yes)];
    paying[0].catch(() => undefined);
    // Both were prepared; the wallet confirms only one of them.
    await expect(paying[1]).rejects.toMatchObject({ code: 'evm-payment-cancelled' });
    expect(getEvmProgress()?.status).toBe('submitting');
    await expect(payEvm(newPayment(), yes)).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
  });

  it('keeps the payments of two accounts apart', async () => {
    await payEvm(run(unknownSubmit), yes);
    const own = session;
    session = { ...session, token: 'other', accountId: 'other' };
    await reload();
    expect(getEvmProgress()).toBeUndefined();
    session = own;
    await reload();
    expect(getEvmProgress()?.status).toBe('unknown');
  });

  it('keeps nothing of a payment that was declined, refused or failed before the signature', async () => {
    await expect(payEvm(newPayment(), async () => false)).rejects.toBeDefined();
    await expect(
      payEvm(
        run(() => Promise.reject(new Error('not confirmed'))),
        yes,
      ),
    ).rejects.toThrow('not confirmed');
    await payEvm(
      run(() => Promise.reject(failure('submit-refused', { signed }))),
      yes,
    );
    expect(await store.keys(EVM_PAYMENTS)).toEqual([]);
  });

  it('keeps it through a sign-out during the submit, with the signed transaction of a submit that ends after that', async () => {
    let end: (error: unknown) => void = () => undefined;
    const paying = payEvm(
      run(() => new Promise((_resolve, reject) => (end = reject))),
      yes,
    );
    await later();
    // Its own end settles the record: nothing asks for it beside the submit.
    await endEvmPayments(session);
    setOpenPasskey(undefined);
    expect(mockSend.outcome).not.toHaveBeenCalled();
    end(failure('submit-unknown', { signed }));
    await paying;
    session = { ...session, token: `${session.token}-next` };
    await reload();
    expect(getEvmProgress()).toMatchObject({ status: 'unknown', signed });
  });

  it('brings no record back whose outcome another tab learned during the submit', async () => {
    const settledElsewhere = async () => {
      await store.delete(EVM_PAYMENTS, `${session.accountId}/p-1`);
      return unknownSubmit();
    };
    await payEvm(run(settledElsewhere), yes);
    expect(await store.keys(EVM_PAYMENTS)).toEqual([]);
  });

  // A storage that cannot be read is not an empty one.
  const unavailable = { code: EVM_RECORDS_UNAVAILABLE };

  it('starts nothing after a reload while the storage cannot be read, and finds the payment once it can', async () => {
    await payEvm(run(unknownSubmit), yes);
    store.fails = true;
    await expect(reload()).rejects.toMatchObject(unavailable);
    expect(getEvmProgress()).toBeUndefined();
    const second = newPayment();
    await expect(payEvm(second, yes)).rejects.toMatchObject(unavailable);
    expect(second).not.toHaveBeenCalled();
    store.fails = false;
    await expect(payEvm(second, yes)).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    expect(getEvmProgress()).toMatchObject({ status: 'unknown', signed });
  });

  it('starts and signs nothing in another tab while the storage cannot be read', async () => {
    const tab = otherTab();
    let answer: (yes: boolean) => void = () => undefined;
    const reviewed = tab.payEvm(newPayment(), () => new Promise((resolve) => (answer = resolve)));
    await later();
    await payEvm(run(unknownSubmit), yes);
    store.fails = true;
    answer(true);
    await expect(reviewed).rejects.toMatchObject(unavailable);
    expect(tab.getEvmProgress()).toBeUndefined();
    const started = newPayment();
    await expect(otherTab().payEvm(started, yes)).rejects.toMatchObject(unavailable);
    expect(started).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledTimes(2);
  });

  it('signs nothing when the payment cannot be kept, or the cancellations cannot be read', async () => {
    const sent = jest.fn(async () => evmPayment());
    const write = jest.spyOn(store, 'set').mockRejectedValue(new Error('storage full'));
    await expect(payEvm(run(sent), yes)).rejects.toMatchObject(unavailable);
    write.mockRestore();
    const keys = store.keys.bind(store);
    const read = jest
      .spyOn(store, 'keys')
      .mockImplementation((name) => (name === EVM_CANCELLED ? Promise.reject(new Error('refused')) : keys(name)));
    await expect(payEvm(run(sent), yes)).rejects.toMatchObject(unavailable);
    read.mockRestore();
    expect(sent).not.toHaveBeenCalled();
    expect(getEvmProgress()).toBeUndefined();
    expect(getDeskSend()?.operation).toBeUndefined();
  });

  it('still blocks in this tab, and settles there, when the storage fails after the signature', async () => {
    const failing = () => {
      store.fails = true;
      return unknownSubmit();
    };
    await payEvm(run(failing), yes);
    // What this tab knows needs no reading.
    await expect(restoreEvmPayments()).resolves.toBeUndefined();
    await expect(payEvm(newPayment(), yes)).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    mockSend.submit.mockResolvedValue(evmPayment());
    await retryEvmPayment();
    expect(getEvmProgress()?.status).toBe('done');
  });

  // A record that does not say what it should still says that a payment has no known outcome.
  it.each([
    ['no review', { cancels: [], signed }],
    ['a review without the payment', { review: { network: 'Ethereum', prepareId: 'p-1' }, cancels: [] }],
    ['no list of cancellations', { review: evmReview() }],
    ['nothing at all', null],
  ])('starts and signs nothing over a stored record with %s, and keeps it', async (_name, record) => {
    const tab = otherTab();
    let answer: (yes: boolean) => void = () => undefined;
    const inReview = run(async () => evmPayment({ prepareId: 'p-2' }), evmReview({ prepareId: 'p-2' }));
    const reviewed = tab.payEvm(inReview, () => new Promise((resolve) => (answer = resolve)));
    await later();
    const key = `${session.accountId}/p-1`;
    await store.set(EVM_PAYMENTS, key, record);
    await expect(restoreEvmPayments()).rejects.toMatchObject(unavailable);
    const started = newPayment();
    await expect(payEvm(started, yes)).rejects.toMatchObject(unavailable);
    expect(started).not.toHaveBeenCalled();
    answer(true);
    await expect(reviewed).rejects.toMatchObject(unavailable);
    await endEvmPayments(session);
    expect(mockSend.outcome).not.toHaveBeenCalled();
    expect(await store.keys(EVM_PAYMENTS)).toEqual([key]);
  });

  it('starts nothing in a session that names no account: its records could be those of another wallet', async () => {
    session = { ...session, accountId: undefined, token: 'no-account' };
    await expect(reload()).rejects.toMatchObject({ code: 'SessionRequired' });
    const payment = newPayment();
    await expect(payEvm(payment, yes)).rejects.toMatchObject({ code: 'SessionRequired' });
    expect(payment).not.toHaveBeenCalled();
    expect(await store.keys(EVM_PAYMENTS)).toEqual([]);
  });

  it('trusts the outcome it knows over a record that could not be removed', async () => {
    const kept = jest.spyOn(store, 'delete').mockRejectedValue(new Error('storage refused'));
    await payEvm(newPayment(), yes);
    expect(await store.keys(EVM_PAYMENTS)).toHaveLength(1);
    clearEvmProgress();
    await restoreEvmPayments();
    expect(getEvmProgress()).toBeUndefined();
    kept.mockRestore();
  });

  it('restores nothing without an open wallet, nor for one that closed meanwhile', async () => {
    await payEvm(run(unknownSubmit), yes);
    setOpenPasskey(undefined);
    await restoreEvmPayments();
    expect(getEvmProgress()).toBeUndefined();
    setOpenPasskey(session);
    const restoring = restoreEvmPayments();
    setOpenPasskey(undefined);
    await restoring;
    expect(getEvmProgress()).toBeUndefined();
  });
});

// Sign out, "Use another passkey" and the blocked passkey (passkey-desk.tsx) ask with the token of the session that ends.
describe('the end of a session with a payment whose outcome is unknown', () => {
  const next = async () => {
    session = { ...session, token: `${session.token}-next` };
    await reload();
  };

  it.each([
    ['is without an answer', () => mockSend.outcome.mockRejectedValue(new Error('network'))],
    ['is not final', () => mockSend.outcome.mockResolvedValue(evmPayment({ state: 'prepared' }))],
    [
      'says not sent, but the payment cannot be released',
      () => {
        mockSend.outcome.mockRejectedValue(failure('PaymentNotSubmitted'));
        mockSend.release.mockRejectedValue(new Error('network'));
      },
    ],
  ])('keeps the payment for the next sign-in when the question %s', async (_name, answers) => {
    await payEvm(run(unknownSubmit), yes);
    answers();
    await endEvmPayments(session);
    await next();
    expect(getEvmProgress()).toMatchObject({ status: 'unknown', signed });
    const second = newPayment();
    await expect(payEvm(second, yes)).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    expect(second).not.toHaveBeenCalled();
    // The end of a session only asks: it submits nothing.
    expect(mockSend.submit).not.toHaveBeenCalled();
  });

  it('removes the record and lets the next payment start when nothing was sent', async () => {
    await payEvm(run(unknownSubmit), yes);
    mockSend.outcome.mockRejectedValue(failure('PaymentNotSubmitted'));
    mockSend.release.mockResolvedValue(undefined);
    await endEvmPayments(session);
    expect(mockSend.outcome).toHaveBeenCalledWith({ network: 'Ethereum', prepareId: 'p-1', hash: HASH });
    expect(mockSend.release).toHaveBeenCalledWith('Ethereum', 'p-1');
    expect(await store.keys(EVM_PAYMENTS)).toEqual([]);
    await next();
    expect(getEvmProgress()).toBeUndefined();
    const second = newPayment();
    await payEvm(second, yes);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('touches no record of another account', async () => {
    await payEvm(run(unknownSubmit), yes);
    const first = session;
    session = { ...session, token: 'other', accountId: 'other' };
    await reload();
    await payEvm(run(unknownSubmit), yes);
    mockSend.outcome.mockResolvedValue(evmPayment());
    await endEvmPayments(session);
    expect(mockSend.outcome).toHaveBeenCalledTimes(1);
    expect(await store.keys(EVM_PAYMENTS)).toEqual([`${first.accountId}/p-1`]);
    session = first;
    await next();
    expect(getEvmProgress()).toMatchObject({ status: 'unknown', signed });
  });

  it('asks nothing without a wallet, its keys or its account, and keeps the record', async () => {
    await payEvm(run(unknownSubmit), yes);
    mockEvmSend.mockClear();
    await endEvmPayments(undefined);
    await endEvmPayments({ ...session, keys: undefined });
    await endEvmPayments({ ...session, accountId: undefined });
    expect(mockEvmSend).not.toHaveBeenCalled();
    expect(await store.keys(EVM_PAYMENTS)).toHaveLength(1);
  });

  it('holds the end of the session on wallet-api until the answer, and no longer than its limit', async () => {
    const end = jest.fn(async () => 'ended');
    await expect(whenSessionMayEnd(session.token, end)).resolves.toBe('ended');
    await payEvm(run(unknownSubmit), yes);
    let answer: (payment: WalletEvmPayment) => void = () => undefined;
    mockSend.outcome.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    end.mockClear();
    const settled = async () => {
      for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
    };
    jest.useFakeTimers();
    try {
      const asked = endEvmPayments(session);
      const ended = whenSessionMayEnd(session.token, end);
      await settled();
      jest.advanceTimersByTime(EVM_END_WAIT_MS - 1);
      await settled();
      expect(mockSend.outcome).toHaveBeenCalledTimes(1);
      expect(end).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      await asked;
      await expect(ended).resolves.toBe('ended');
    } finally {
      jest.useRealTimers();
    }
    // The answer that comes too late still counts; the next end of the token waits for nothing.
    expect(await store.keys(EVM_PAYMENTS)).toHaveLength(1);
    answer(evmPayment());
    await later();
    expect(await store.keys(EVM_PAYMENTS)).toEqual([]);
    void whenSessionMayEnd(session.token, end);
    expect(end).toHaveBeenCalledTimes(2);
  });

  it('lets an earlier question of the same session not end the hold of a later one', async () => {
    let finish: () => void = () => undefined;
    holdSessionEnd(session.token, Promise.resolve());
    holdSessionEnd(session.token, new Promise((resolve) => (finish = resolve)));
    await later();
    const end = jest.fn(async () => undefined);
    const ended = whenSessionMayEnd(session.token, end);
    await later();
    expect(end).not.toHaveBeenCalled();
    finish();
    await ended;
    expect(end).toHaveBeenCalledTimes(1);
  });
});

// README of @dfx.swiss/wallet, "Limit of that proof": "An app that knows of a cancel does not offer the speed-up."
describe('the cancellations this device knows', () => {
  const cancels: EvmReplaced = { kind: 'cancel', prepareIds: ['p-1', 's-1'] };
  const cancelled = (change: Partial<WalletEvmPayment> = {}) =>
    run(
      async () => evmPayment({ prepareId: 'c-1', kind: 'cancel', replaces: 'p-1', ...change }),
      evmReview({ kind: 'cancel', prepareId: 'c-1' }),
    );
  const known = (tab: Pick<Tab, 'cancelledHere'> = { cancelledHere }) =>
    ['p-1', 's-1', 'c-1'].map((id) => tab.cancelledHere(id));

  it('are known by every version of the payment, after a reload and in another tab', async () => {
    await payEvm(cancelled(), yes, cancels);
    expect(known()).toEqual([true, true, false]);
    await reload();
    expect(known()).toEqual([true, true, false]);
    const tab = otherTab();
    await tab.restoreEvmPayments();
    expect(known(tab)).toEqual([true, true, false]);
  });

  it('are taken from the answer too, and count nothing that was not sent', async () => {
    await payEvm(cancelled({ state: 'rejected' }), yes, cancels);
    expect(known()).toEqual([false, false, false]);
    await payEvm(cancelled(), yes);
    expect(known()).toEqual([true, false, false]);
  });

  it('are known when the answer to the submit came only after a reload', async () => {
    await payEvm(run(unknownSubmit, evmReview({ kind: 'cancel', prepareId: 'c-1' })), yes, cancels);
    await reload();
    mockSend.submit.mockResolvedValue(evmPayment({ prepareId: 'c-1', kind: 'cancel', replaces: null }));
    await retryEvmPayment();
    expect(known()).toEqual([true, true, false]);
  });

  it('are kept when the submit ends only after the sign-out', async () => {
    let end: (payment: WalletEvmPayment) => void = () => undefined;
    const cancel = run(
      () => new Promise((resolve) => (end = resolve)),
      evmReview({ kind: 'cancel', prepareId: 'c-1' }),
    );
    const paying = payEvm(cancel, yes, cancels);
    await later();
    await endEvmPayments(session);
    setOpenPasskey(undefined);
    end(evmPayment({ prepareId: 'c-1', kind: 'cancel', replaces: 'p-1' }));
    await paying;
    await reload();
    expect(known()).toEqual([true, true, false]);
  });

  it('survive the end of the session, also when only the question at that end shows that one was sent', async () => {
    await payEvm(run(unknownSubmit, evmReview({ kind: 'cancel', prepareId: 'c-1' })), yes, cancels);
    mockSend.outcome.mockResolvedValue(evmPayment({ prepareId: 'c-1', kind: 'cancel', replaces: 'p-1' }));
    const asked = endEvmPayments(session);
    setOpenPasskey(undefined);
    await asked;
    expect(await store.keys(EVM_PAYMENTS)).toEqual([]);
    await reload();
    expect(known()).toEqual([true, true, false]);
    // And the next end, which has nothing to ask.
    await endEvmPayments(session);
    await reload();
    expect(known()).toEqual([true, true, false]);
    expect(mockSend.outcome).toHaveBeenCalledTimes(1);
  });

  it('stop a speed-up that a page still offers', async () => {
    const tab = otherTab();
    await payEvm(cancelled(), yes, cancels);
    const speedUp = newPayment();
    await expect(tab.payEvm(speedUp, yes, { kind: 'speedUp', prepareIds: ['p-1'] })).rejects.toMatchObject({
      code: 'NonceTaken',
    });
    expect(speedUp).not.toHaveBeenCalled();
    await tab.payEvm(speedUp, yes, { kind: 'speedUp', prepareIds: ['p-9'] });
    expect(speedUp).toHaveBeenCalledTimes(1);
  });

  it('stop a speed-up whose review was open while another tab cancelled the payment', async () => {
    const tab = otherTab();
    const sent = jest.fn(async () => evmPayment({ prepareId: 's-2' }));
    let answer: (yes: boolean) => void = () => undefined;
    const speedingUp = tab.payEvm(run(sent), () => new Promise((resolve) => (answer = resolve)), {
      kind: 'speedUp',
      prepareIds: ['p-1'],
    });
    await later();
    await payEvm(cancelled(), yes, cancels);
    answer(true);
    await expect(speedingUp).rejects.toMatchObject({ code: 'NonceTaken' });
    expect(sent).not.toHaveBeenCalled();
    expect(tab.getEvmProgress()).toBeUndefined();
  });

  it('are forgotten after 30 days', async () => {
    await payEvm(cancelled(), yes, cancels);
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 31 * 24 * 60 * 60 * 1000);
    await reload();
    clock.mockRestore();
    expect(known()).toEqual([false, false, false]);
    expect(await store.keys(EVM_CANCELLED)).toEqual([]);
  });
});

it('retries nothing without a payment', async () => {
  await expect(retryEvmPayment()).resolves.toBeUndefined();
  clearEvmProgress();
  expect(mockEvmSend).not.toHaveBeenCalled();
});

// The sale (passkey-evm-sale.ts) reads the end of a payment from the answer, not from the progress of the tab.
it('answers how a payment ended, also when its session ended meanwhile', async () => {
  let finish: (payment: WalletEvmPayment) => void = () => undefined;
  const paying = payEvm(
    run(() => new Promise((resolve) => (finish = resolve))),
    yes,
  );
  await later();
  setOpenPasskey(undefined);
  const payment = evmPayment();
  finish(payment);
  await expect(paying).resolves.toMatchObject({ status: 'done', payment });
  expect(getEvmProgress()).toBeUndefined();
});
