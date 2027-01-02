// The payment of an EVM sale on the wallet's own EVM payments (passkey-evm-payment.ts runs as it is). EvmSend of the
// package is mocked (wallet-client.ts builds it); here are what the sale names it, the check of exactly the payment, that
// nothing but the sale is signed, and that a payment without a known outcome is never paid a second time.
const mockDevice: { store?: DeviceStore } = {};
jest.mock('@dfx.swiss/wallet', () => ({
  ...jest.requireActual('@dfx.swiss/wallet'),
  createDefaultKeyValueStore: () => mockDevice.store,
}));
const mockSend = {
  account: jest.fn(),
  send: jest.fn(),
  submit: jest.fn(),
  outcome: jest.fn(),
  release: jest.fn(),
};
const mockEvmSend = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ evmSend: mockEvmSend }),
}));
jest.mock('../components/home/wallet/passkey-guard', () => ({ holdWalletLock: () => () => undefined }));

import type { WalletAssetRegistry, WalletEvmPayment as EvmPaid } from '@dfx.swiss/core';
import type { EvmPaymentReview, EvmReviewer, EvmSendParams } from '@dfx.swiss/wallet';
import { renderHook, waitFor } from '@testing-library/react';
import type { WalletEvmPayment } from '../components/home/wallet/passkey-desk';
import {
  PASSKEY_ERROR_EVM_WOULD_REVERT,
  PASSKEY_ERROR_NOT_SENT,
  PASSKEY_ERROR_PAYMENT_IN_FLIGHT,
} from '../components/home/wallet/passkey-error-text';
import { evmAssets, type EvmAsset } from '../components/home/wallet/passkey-evm-assets';
import { EVM_ERROR_FEE_FUNDS } from '../components/home/wallet/passkey-evm-error-text';
import { getEvmProgress, payEvm, type EvmResult } from '../components/home/wallet/passkey-evm-payment';
import { EVM_PAYMENTS } from '../components/home/wallet/passkey-evm-records';
import { evmSalePayments, useEvmSaleAssets } from '../components/home/wallet/passkey-evm-sale';
import { PASSKEY_LOCKED } from '../components/home/wallet/passkey-payment';
import { EvmSaleFailure } from '../components/home/wallet/passkey-sale';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';
import { paymentFailure, prepareEnded } from '../components/home/wallet/passkey-submit';
import { DeviceStore } from '../__fixtures__/device-store';
import {
  evmAccountOf,
  evmPayment,
  evmReview,
  HASH,
  RECIPIENT,
  REGISTRY,
  registryAsset,
  TOKEN,
} from '../__fixtures__/evm-wallet';

const store = new DeviceStore();
mockDevice.store = store;
let count = 0;
let session: OpenPasskey & { keys: NonNullable<OpenPasskey['keys']> };
let assets: EvmAsset[];

const ETH_SALE: WalletEvmPayment = { network: 'Ethereum', contract: null, to: RECIPIENT, amount: '1.5' };
const signed = { network: 'Ethereum', prepareId: 'p-1', expiresAt: '', transaction: '0x', hash: HASH } as const;
const failure = (code: string, extra: object = {}) => Object.assign(new Error(code), { code, ...extra });
const refusedFor = (code: string, assetId = 'Ethereum/ETH') =>
  failure('evm-payment-refused', { refusal: { code, assetId, required: '9', available: '1', missing: '8' } });

// EvmSend.send: shows the review, then ends as `end` says; a declined review sends nothing.
function prepares(review: EvmPaymentReview = evmReview(), end: () => Promise<EvmPaid> = async () => evmPayment()) {
  return async (_params: EvmSendParams, confirm: EvmReviewer): Promise<EvmResult> => {
    await Promise.resolve();
    if ((await confirm(review)) !== true) throw failure('send-cancelled');
    return { payment: await end(), review, signed, kept: review.payment } as EvmResult;
  };
}

// The payments without an outcome this device keeps.
const records = () => store.keys(EVM_PAYMENTS);
const sale = () => evmSalePayments(session, assets);
const caught = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

// A sale whose submit got no answer, as the page keeps it.
async function keptSale(): Promise<unknown> {
  mockSend.send.mockImplementationOnce(
    prepares(undefined, () => Promise.reject(failure('submit-unknown', { signed }))),
  );
  return caught(sale().send(ETH_SALE));
}

beforeEach(() => {
  Object.values(mockSend).forEach((method) => method.mockReset());
  mockEvmSend.mockReset().mockReturnValue(mockSend);
  count += 1;
  store.data.clear();
  store.fails = false;
  session = {
    token: `sale-${count}`,
    accountId: `account-${count}`,
    bitcoinNetwork: 'mainnet',
    keys: {} as never,
  };
  setOpenPasskey(session);
  assets = evmAssets(REGISTRY, ['Ethereum', 'Polygon']);
});
afterEach(() => setOpenPasskey(undefined));

describe('the assets of a sale', () => {
  it('are those wallet-api lets the wallet send, on every offered network', () => {
    expect(sale().assets).toEqual([
      { network: 'Ethereum', contract: null },
      { network: 'Ethereum', contract: TOKEN },
      { network: 'Polygon', contract: TOKEN },
      { network: 'Polygon', contract: null },
    ]);
    assets = assets.map((item) => ({ ...item, send: item.asset === 'native' }));
    expect(sale().assets).toEqual([
      { network: 'Ethereum', contract: null },
      { network: 'Polygon', contract: null },
    ]);
  });

  it('come from the registry of the desk, which a reload may drop for a moment', () => {
    const load = jest.fn();
    const { result, rerender } = renderHook(
      ({ known }: { known?: WalletAssetRegistry }) => useEvmSaleAssets(known, ['Polygon'], undefined),
      { initialProps: {} },
    );
    expect(result.current).toBeUndefined();
    rerender({ known: REGISTRY });
    const shown = result.current;
    expect(shown?.map((item) => item.id)).toEqual(['Polygon/ZCHF', 'Polygon/POL']);
    rerender({});
    expect(result.current).toBe(shown);
    expect(load).not.toHaveBeenCalled();
  });

  it('are read once where the desk has no registry, and none stand without an answer', async () => {
    const load = jest.fn().mockResolvedValue(REGISTRY);
    const { result } = renderHook(() => useEvmSaleAssets(undefined, ['Ethereum'], () => load()));
    await waitFor(() => expect(result.current).toHaveLength(2));
    expect(load).toHaveBeenCalledTimes(1);

    const failed = renderHook(() => useEvmSaleAssets(undefined, ['Ethereum'], () => Promise.reject(new Error('down'))));
    await Promise.resolve();
    expect(failed.result.current).toBeUndefined();

    // An answer after the page is left changes nothing.
    let answer: (registry: WalletAssetRegistry) => void = () => undefined;
    const late = new Promise<WalletAssetRegistry>((resolve) => (answer = resolve));
    const left = renderHook(() => useEvmSaleAssets(undefined, ['Ethereum'], () => late));
    left.unmount();
    answer(REGISTRY);
    await late;
    expect(left.result.current).toBeUndefined();
  });
});

describe('spendable', () => {
  it('answers the balance in units of the asset, and whether the coin for the fee is missing', async () => {
    const balances = [
      { assetId: 'Ethereum/ZCHF', amount: '1230000000000000000' },
      { assetId: 'Ethereum/ETH', amount: '1' },
    ];
    mockSend.account.mockResolvedValue(evmAccountOf('Ethereum', { balances }));
    await expect(sale().spendable({ network: 'Ethereum', contract: TOKEN.toLowerCase() })).resolves.toEqual({
      amount: '1.23',
      feeCoinMissing: false,
    });
    await expect(sale().spendable({ network: 'Ethereum', contract: null })).resolves.toEqual({
      amount: '0.000000000000000001',
      feeCoinMissing: false,
    });
    mockSend.account.mockResolvedValue(evmAccountOf('Polygon'));
    await expect(sale().spendable({ network: 'Polygon', contract: TOKEN })).resolves.toEqual({
      amount: '0',
      feeCoinMissing: true,
    });
    expect(mockSend.account).toHaveBeenLastCalledWith('Polygon');
  });

  it('knows nothing of an asset wallet-api does not list', async () => {
    await expect(sale().spendable({ network: 'Base', contract: null })).rejects.toThrow('does not list');
    expect(mockSend.account).not.toHaveBeenCalled();
  });
});

describe('check', () => {
  it('prepares exactly the payment, signs nothing and names it payable', async () => {
    mockSend.send.mockImplementation(prepares());
    await expect(sale().check(ETH_SALE)).resolves.toBe('payable');
    expect(mockEvmSend).toHaveBeenCalledWith(session, session.keys);
    expect(mockSend.send).toHaveBeenCalledWith(
      { network: 'Ethereum', asset: 'native', recipient: RECIPIENT, amount: '1500000000000000000', fee: 'normal' },
      expect.any(Function),
    );
    expect(getEvmProgress()).toBeUndefined();
    expect(await records()).toEqual([]);
  });

  it.each([
    ['the coin does not cover the fee', refusedFor('InsufficientFundsForFee'), 'feeCoinMissing'],
    ['the coin sold does not cover amount and fee', refusedFor('InsufficientFunds'), 'feeCoinMissing'],
    ['another payment is still being sent', failure('PaymentUnresolved', { statusCode: 409 }), 'open'],
  ])('answers when %s', async (_case, error, answer) => {
    mockSend.send.mockRejectedValue(error);
    await expect(sale().check(ETH_SALE)).resolves.toBe(answer);
  });

  it('fails where wallet-api cannot say it, or prepared another payment', async () => {
    mockSend.send.mockRejectedValueOnce(failure('WouldRevert'));
    await expect(sale().check(ETH_SALE)).rejects.toMatchObject({ code: 'WouldRevert' });
    // The token itself is missing: no matter of the coin for the fee.
    mockSend.send.mockRejectedValueOnce(refusedFor('InsufficientFunds', 'Ethereum/ZCHF'));
    await expect(sale().check({ ...ETH_SALE, contract: TOKEN })).rejects.toMatchObject({ code: 'evm-payment-refused' });
    mockSend.send.mockImplementationOnce(prepares(evmReview({ network: 'Polygon' })));
    await expect(sale().check(ETH_SALE)).rejects.toMatchObject({ code: 'send-cancelled' });
    mockSend.send.mockResolvedValueOnce(undefined);
    await expect(sale().check(ETH_SALE)).rejects.toMatchObject({ code: 'prepare-mismatch' });
  });

  it('prepares nothing while an earlier payment has no outcome', async () => {
    await keptSale();
    mockSend.send.mockClear();
    await expect(sale().check(ETH_SALE)).resolves.toBe('open');
    expect(mockSend.send).not.toHaveBeenCalled();
  });

  // A new prepare of the account ends the one before it on wallet-api.
  it('never prepares beside another check or the payment, and skips a check a newer one replaced', async () => {
    const order: string[] = [];
    let end: () => void = () => undefined;
    mockSend.send.mockImplementationOnce(async (params: EvmSendParams, confirm: EvmReviewer) => {
      order.push('first check');
      await new Promise<void>((resolve) => (end = resolve));
      order.push('first check ended');
      return prepares()(params, confirm);
    });
    mockSend.send.mockImplementation((params: EvmSendParams, confirm: EvmReviewer) => {
      order.push('payment');
      return prepares()(params, confirm);
    });
    const first = sale().check(ETH_SALE);
    await waitFor(() => expect(order).toEqual(['first check']));
    const replaced = sale().check(ETH_SALE);
    const paid = sale().send(ETH_SALE);
    end();
    await expect(first).resolves.toBe('payable');
    await expect(replaced).resolves.toBeUndefined();
    await expect(paid).resolves.toBe(HASH);
    expect(order).toEqual(['first check', 'first check ended', 'payment']);
  });
});

describe('send', () => {
  it('pays and answers the hash; Send on Ethereum & EVM does not show the finished sale', async () => {
    mockSend.send.mockImplementation(prepares());
    await expect(sale().send(ETH_SALE)).resolves.toBe(HASH);
    expect(getEvmProgress()).toBeUndefined();
    expect(await records()).toEqual([]);
  });

  it('pays a token on another network by its contract', async () => {
    const zchf = { asset: { token: TOKEN.toLowerCase() }, recipient: RECIPIENT, amount: '2000000000000000000' };
    const review = evmReview({
      network: 'Polygon',
      payment: { ...zchf, nonce: '1' },
      summary: { amount: BigInt(zchf.amount), recipient: RECIPIENT, token: { address: TOKEN } } as never,
    });
    mockSend.send.mockImplementation(prepares(review));
    await expect(sale().send({ network: 'Polygon', contract: TOKEN, to: RECIPIENT, amount: '2' })).resolves.toBe(HASH);
  });

  const other = '0x3333333333333333333333333333333333333333';
  const { payment, summary } = evmReview();
  it.each([
    ['another kind', { kind: 'cancel' }],
    ['another network', { network: 'Polygon' }],
    ['another recipient', { payment: { ...payment, recipient: other } }],
    ['another recipient in the transaction', { summary: { ...summary, recipient: other } }],
    ['another amount', { payment: { ...payment, amount: '1' } }],
    ['another amount in the transaction', { summary: { ...summary, amount: BigInt(1) } }],
    ['a token instead of the coin', { payment: { ...payment, asset: { token: TOKEN } } }],
    ['a token in the transaction', { summary: { ...summary, token: { address: TOKEN } } }],
  ])('signs nothing for %s', async (_case, change) => {
    mockSend.send.mockImplementation(prepares(evmReview(change as never)));
    const error = await caught(sale().send(ETH_SALE));
    expect(error).toBeInstanceOf(EvmSaleFailure);
    expect(error).toMatchObject({ code: 'prepare-mismatch' });
    expect(await records()).toEqual([]);
    expect(getEvmProgress()).toBeUndefined();
  });

  it('signs nothing for another token than the one sold', async () => {
    const asked: WalletEvmPayment = { ...ETH_SALE, contract: TOKEN };
    for (const change of [
      {},
      { payment: { ...payment, asset: { token: other } } },
      { payment: { ...payment, asset: { token: TOKEN } } },
      { payment: { ...payment, asset: { token: TOKEN } }, summary: { ...summary, token: { address: other } } },
    ]) {
      mockSend.send.mockImplementation(prepares(evmReview(change as never)));
      await expect(sale().send(asked)).rejects.toMatchObject({ code: 'prepare-mismatch' });
    }
  });

  it('pays only from the wallet the sale began with, also when it changes during the prepare', async () => {
    const begun = sale();
    setOpenPasskey({ ...session, token: 'another session', accountId: 'another account' });
    await expect(begun.send(ETH_SALE)).rejects.toMatchObject({
      message: PASSKEY_LOCKED,
      shown: { text: PASSKEY_LOCKED },
    });
    expect(mockSend.send).not.toHaveBeenCalled();

    setOpenPasskey(session);
    mockSend.send.mockImplementation((params: EvmSendParams, confirm: EvmReviewer) => {
      setOpenPasskey({ ...session, token: 'another session', accountId: 'another account' });
      return prepares()(params, confirm);
    });
    await expect(sale().send(ETH_SALE)).rejects.toMatchObject({ code: 'prepare-mismatch' });
    expect(await records()).toEqual([]);
  });

  it('refuses an amount the asset cannot carry, and an asset wallet-api does not list', async () => {
    for (const wrong of [{ amount: '0.0000000000000000001' }, { amount: '0' }, { contract: other }]) {
      const error = await caught(sale().send({ ...ETH_SALE, ...wrong }));
      // A failure without a sentence of its own: the sale shows its general one.
      expect(error).toMatchObject({ name: 'EvmSaleFailure', shown: undefined });
    }
    expect(mockSend.send).not.toHaveBeenCalled();
  });

  it('names the missing coin and amount of a fee wallet-api refuses at the confirmation', async () => {
    assets = evmAssets({ ...REGISTRY, assets: [registryAsset({ decimals: 0 })] }, ['Ethereum']);
    mockSend.send.mockRejectedValue(refusedFor('InsufficientFundsForFee'));
    await expect(sale().send({ ...ETH_SALE, amount: '1' })).rejects.toMatchObject({
      code: 'InsufficientFundsForFee',
      shown: {
        text: EVM_ERROR_FEE_FUNDS,
        values: { network: 'Ethereum', coin: 'ETH', missing: expect.stringContaining('8') },
      },
    });
  });

  it('keeps the code of a prepared payment that ended, so the sale is confirmed again', async () => {
    mockSend.send.mockRejectedValue(failure('PrepareExpired', { statusCode: 410 }));
    const error = await caught(sale().send(ETH_SALE));
    expect(prepareEnded(error)).toBe(true);
  });

  it.each([
    [
      'refused at the submit',
      () => Promise.reject(failure('submit-refused', { signed, refusal: { retryable: true } })),
    ],
    // A sentence with values of its own gives way to the general one: the sale shows the text as it is.
    [
      'refused for its funds',
      () => Promise.reject(failure('submit-refused', { signed, refusal: refusedFor('InsufficientFunds').refusal })),
    ],
    ['rejected by the network', async () => evmPayment({ state: 'rejected' })],
  ])('ends a payment that is %s: nothing was sent, and it is never submitted again', async (_case, end) => {
    mockSend.send.mockImplementation(prepares(undefined, end));
    const error = await caught(sale().send(ETH_SALE));
    expect(error).toMatchObject({ code: 'submit-refused' });
    expect(paymentFailure(error)).toEqual({ text: PASSKEY_ERROR_NOT_SENT, retry: false });
    expect(getEvmProgress()).toBeUndefined();
    expect(await records()).toEqual([]);
  });

  it('names the reason of a refused submit where it has a sentence of its own', async () => {
    const refused = failure('submit-refused', { signed, cause: failure('WouldRevert') });
    mockSend.send.mockImplementation(prepares(undefined, () => Promise.reject(refused)));
    const error = await caught(sale().send(ETH_SALE));
    expect(paymentFailure(error)).toEqual({ text: PASSKEY_ERROR_EVM_WOULD_REVERT, retry: false });
  });

  it('shows the same open payment here and on Send, and starts no second one', async () => {
    const kept = await keptSale();
    expect(kept).toMatchObject({ code: 'submit-unknown', record: { review: { prepareId: 'p-1' }, signed } });
    expect(paymentFailure(kept).retry).toBe(true);
    expect(getEvmProgress()).toMatchObject({ status: 'unknown', review: { prepareId: 'p-1' } });
    expect(await records()).toHaveLength(1);
    mockSend.send.mockClear();
    await expect(sale().send(ETH_SALE)).rejects.toMatchObject({ shown: { text: PASSKEY_ERROR_PAYMENT_IN_FLIGHT } });
    await expect(payEvm(prepares() as never, async () => true)).rejects.toThrow();
    expect(mockSend.send).not.toHaveBeenCalled();
  });
});

describe('resubmit', () => {
  it('submits the same signed payment again and never prepares another', async () => {
    const kept = await keptSale();
    mockSend.send.mockClear();
    mockSend.submit.mockResolvedValue(evmPayment());
    await expect(sale().resubmit(kept)).resolves.toBe(HASH);
    expect(mockSend.submit).toHaveBeenCalledWith(signed, { outcomeUnknown: true });
    expect(mockSend.send).not.toHaveBeenCalled();
    expect(getEvmProgress()).toBeUndefined();
    expect(await records()).toEqual([]);
  });

  it('stays kept while wallet-api gives no answer, and ends with a final refusal', async () => {
    const kept = await keptSale();
    mockSend.submit.mockRejectedValue(failure('submit-unknown', { signed }));
    mockSend.outcome.mockRejectedValue(new Error('down'));
    const again = await caught(sale().resubmit(kept));
    expect(again).toMatchObject({ code: 'submit-unknown', record: { signed } });
    mockSend.submit.mockRejectedValue(failure('submit-refused', { signed }));
    await expect(sale().resubmit(again)).rejects.toMatchObject({ code: 'submit-refused' });
  });

  it('asks only for the outcome of a payment another tab settled', async () => {
    const kept = await keptSale();
    setOpenPasskey(undefined);
    setOpenPasskey(session);
    store.data.clear();
    mockSend.outcome.mockResolvedValueOnce(evmPayment({ state: 'estimating' })).mockResolvedValue(evmPayment());
    await expect(sale().resubmit(kept)).rejects.toBe(kept);
    await expect(sale().resubmit(kept)).resolves.toBe(HASH);
    expect(mockSend.submit).not.toHaveBeenCalled();
  });

  it('passes on a failure that is none of its payments', async () => {
    const foreign = failure('submit-unknown');
    await expect(sale().resubmit(foreign)).rejects.toBe(foreign);
    await expect(sale().outcome(foreign)).resolves.toBeUndefined();
    await expect(sale().outcome(undefined)).resolves.toBeUndefined();
  });
});

describe('outcome', () => {
  it('ends the open payment on both pages once wallet-api names it, and submits nothing', async () => {
    const kept = await keptSale();
    mockSend.outcome.mockResolvedValueOnce(evmPayment({ state: 'prepared' }));
    await expect(sale().outcome(kept)).resolves.toBeUndefined();
    mockSend.outcome.mockRejectedValueOnce(new Error('down'));
    await expect(sale().outcome(kept)).rejects.toThrow('down');
    expect(getEvmProgress()?.status).toBe('unknown');
    mockSend.outcome.mockResolvedValue(evmPayment());
    await expect(sale().outcome(kept)).resolves.toEqual({ txId: HASH });
    expect(getEvmProgress()).toBeUndefined();
    expect(await records()).toEqual([]);
    expect(mockSend.submit).not.toHaveBeenCalled();
  });

  it('ends it as not sent, after it was released', async () => {
    const kept = await keptSale();
    mockSend.outcome.mockRejectedValue(failure('PaymentNotSubmitted', { statusCode: 409 }));
    await expect(sale().outcome(kept)).resolves.toMatchObject({ failure: { code: 'submit-refused' } });
    expect(mockSend.release).toHaveBeenCalledWith('Ethereum', 'p-1');
  });
});

describe('status', () => {
  beforeEach(async () => {
    mockSend.send.mockImplementation(prepares());
    await sale().send(ETH_SALE);
  });

  it.each([
    ['queued', 'queued'],
    ['broadcast', 'broadcast'],
    ['confirmed', 'confirmed'],
    ['rejected', 'rejected'],
    ['reverted', 'reverted'],
    ['expired', 'failed'],
    ['refused', 'failed'],
    ['prepared', undefined],
  ] as const)('names a payment that is %s as %s', async (state, status) => {
    mockSend.outcome.mockResolvedValue(evmPayment({ state }));
    await expect(sale().status(HASH)).resolves.toBe(status);
    expect(mockSend.outcome).toHaveBeenCalledWith({ network: 'Ethereum', prepareId: 'p-1', hash: HASH });
  });

  it.each([
    ['its faster version is in a block', { kind: 'speedUp', state: 'confirmed' }, 'confirmed'],
    ['its faster version moved nothing', { kind: 'speedUp', state: 'reverted' }, 'reverted'],
    ['its cancellation is in a block', { kind: 'cancel', state: 'confirmed' }, 'replaced'],
    ['no version is in a block', { kind: 'speedUp', state: 'broadcast' }, undefined],
  ] as const)('decides a replaced payment by the version that counts: %s', async (_case, version, status) => {
    mockSend.outcome.mockResolvedValue(evmPayment({ state: 'replaced' }));
    const outgoing = [
      evmPayment({ prepareId: 'p-9', replaces: 'p-8', kind: 'cancel', state: 'confirmed' }),
      evmPayment({ prepareId: 'p-2', replaces: 'p-1', ...version }),
    ];
    mockSend.account.mockResolvedValue(evmAccountOf('Ethereum', { outgoing }));
    await expect(sale().status(HASH)).resolves.toBe(status);
  });

  it('knows nothing of another payment or of a session that ended', async () => {
    await expect(sale().status('0xother')).resolves.toBeUndefined();
    setOpenPasskey(undefined);
    await expect(sale().status(HASH)).resolves.toBeUndefined();
    expect(mockSend.outcome).not.toHaveBeenCalled();
  });

  it('follows a payment whose answer named no hash yet by its own id', async () => {
    mockSend.send.mockImplementation(prepares(undefined, async () => evmPayment({ prepareId: 'p-3', hash: null })));
    await expect(sale().send(ETH_SALE)).resolves.toBe('p-3');
    mockSend.outcome.mockResolvedValue(evmPayment({ state: 'confirmed' }));
    await expect(sale().status('p-3')).resolves.toBe('confirmed');
    expect(mockSend.outcome).toHaveBeenCalledWith({ network: 'Ethereum', prepareId: 'p-3', hash: undefined });
  });
});
