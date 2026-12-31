// The state of a payment on an EVM network from the user's yes on, in the memory of the tab. EvmSend of the package is
// mocked (wallet-client.ts builds it); here are the slot of the session, the kept signed payment of a submit without an
// answer, the retry, and that nothing outlives the session.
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
import {
  cancelledHere,
  clearEvmProgress,
  evmAccount,
  getEvmProgress,
  keptEvmPayment,
  payEvm,
  retryEvmPayment,
  subscribeEvmPayment,
  type EvmResult,
} from '../components/home/wallet/passkey-evm-payment';
import { PASSKEY_LOCKED, PASSKEY_PAYMENT_IN_FLIGHT } from '../components/home/wallet/passkey-payment';
import {
  getDeskSend,
  reserveSellPayment,
  setOpenPasskey,
  settleSellPayment,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';
import { evmPayment, evmReview, HASH, RECIPIENT } from '../__fixtures__/evm-wallet';

let count = 0;
let session: OpenPasskey;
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
  session = { token: `evm-${count}`, bitcoinNetwork: 'mainnet', keys: {} as OpenPasskey['keys'] };
  setOpenPasskey(session);
});
afterEach(() => setOpenPasskey(undefined));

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

  it('keeps the refusal of a submit', async () => {
    const error = failure('submit-refused', { signed });
    await payEvm(
      run(() => Promise.reject(error)),
      yes,
    );
    expect(getEvmProgress()).toMatchObject({ status: 'refused', error });
  });

  it('knows a payment that was cancelled here by its first version', async () => {
    const cancel = evmReview({ kind: 'cancel' });
    await payEvm(
      run(async () => evmPayment({ prepareId: 'c-1', kind: 'cancel', replaces: 'p-1' }), cancel),
      yes,
    );
    await payEvm(
      run(async () => evmPayment({ prepareId: 'c-2', kind: 'cancel' }), cancel),
      yes,
    );
    expect([cancelledHere('p-1'), cancelledHere('c-1'), cancelledHere('c-2')]).toEqual([true, false, true]);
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

it('retries nothing without a payment', async () => {
  await retryEvmPayment();
  clearEvmProgress();
  expect(mockEvmSend).not.toHaveBeenCalled();
});
