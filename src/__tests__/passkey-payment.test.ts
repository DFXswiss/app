const mockSend = jest.fn();
const mockSubmit = jest.fn();
const mockReceiveAccount = jest.fn();
const mockOutcome = jest.fn();
const mockBitcoinSend = jest.fn((_session: unknown, _keys: unknown) => ({
  send: mockSend,
  submit: mockSubmit,
  outcome: mockOutcome,
  receiveAccount: mockReceiveAccount,
}));

const mockRelease = jest.fn();
const mockHold = jest.fn(() => mockRelease);

jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ bitcoinSend: mockBitcoinSend }),
}));
jest.mock('../components/home/wallet/passkey-guard', () => ({
  holdWalletLock: () => mockHold(),
}));
// passkey-submit reads the generic text of passkey-host, which names the package's relying parties.
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

import {
  PASSKEY_LOCKED,
  PASSKEY_PAYMENT_IN_FLIGHT,
  passkeyPaymentOutcome,
  passkeyResubmit,
  passkeySend,
  resubmitSellPayment,
  sendAmount,
  sendPasskeyPayment,
} from '../components/home/wallet/passkey-payment';
import type { WalletBitcoinPackageFee } from '@dfx.swiss/core';
import { RECEIVE_MISMATCH, RECEIVE_PENDING } from '../components/home/wallet/passkey-bitcoin';
import { FEE_RATE_TOO_HIGH, FEE_TOO_HIGH, PAYMENT_MISMATCH } from '../components/home/wallet/passkey-send-review';
import {
  getDeskSend,
  reserveDeskSend,
  setOpenPasskey,
  settleDeskSend,
  settleSellPayment,
  submittedPayment,
  subscribeDeskSend,
  withDeskRevocation,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';

// P2WPKH-shaped addresses (only the type is read for sizing): the deposit address of the sell and the
// wallet's own receive addresses, the current one of which is the change address.
const DEPOSIT = `bcrt1q${'d'.repeat(38)}`;
const own = (index: number) => `bcrt1q${'o'.repeat(37)}${index}`;

// wallet-api's answer to the receive addresses: the watched window (max(5, index + 5)) and the receive index.
function receiveAnswer(receiveIndex: number, fields: Record<string, unknown> = {}) {
  const size = Math.max(5, receiveIndex + 5);
  return {
    addresses: Array.from({ length: size }, (_, index) => ({ address: own(index), used: index < receiveIndex })),
    receiveIndex,
    receiveAddress: own(receiveIndex),
    receiveAddressReused: false,
    ...fields,
  };
}

// What BitcoinSend hands to confirm(): the prepare response (with the fee rate wallet-api reports) and
// the verified PSBT summary: the payment to the deposit address and the rest back to the own change
// address.
function prepared(inputs: number[], fee: number, feeRate: number, amount = 12345): unknown {
  const spent = inputs.reduce((sum, value) => sum + value, 0) - fee;
  return {
    prepare: { feeRate },
    summary: {
      inputs: inputs.map((value) => ({ amount: BigInt(value) })),
      outputs: [
        { address: DEPOSIT, amount: BigInt(amount) },
        { address: own(0), amount: BigInt(spent - amount) },
      ],
      fee: BigInt(fee),
    },
  };
}

const keys = {
  bitcoinAddress: (_account: number, index: number) => ({ address: own(index) }),
} as unknown as NonNullable<OpenPasskey['keys']>;

const session: OpenPasskey = { token: 'wallet-token', credentialId: 'cred', keys, bitcoinNetwork: 'regtest' };

type Confirm = (prepared: unknown) => Promise<boolean>;

describe('passkey payment', () => {
  beforeEach(() => {
    // CRA's Jest config resets mock implementations before each test.
    mockSend.mockReset();
    mockSubmit.mockReset();
    mockReceiveAccount.mockReset();
    mockOutcome.mockReset();
    mockReceiveAccount.mockImplementation(async () => receiveAnswer(0));
    mockBitcoinSend.mockImplementation(() => ({
      send: mockSend,
      submit: mockSubmit,
      outcome: mockOutcome,
      receiveAccount: mockReceiveAccount,
    }));
    mockHold.mockImplementation(() => mockRelease);
    mockRelease.mockReset();
    const pending = getDeskSend();
    if (pending?.operation) {
      if (pending.kind === 'desk') settleDeskSend(pending.session, pending.operation, undefined);
      else settleSellPayment(pending.session, pending.operation);
    }
    setOpenPasskey(undefined);
  });

  it('holds the wallet lock from the confirmed review to the end of the payment', async () => {
    setOpenPasskey(session);
    const events: string[] = [];
    mockHold.mockImplementation(() => {
      events.push('hold');
      return () => events.push('release');
    });
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      expect(await confirm({})).toBe(true);
      events.push('signed and submitted');
      return { txid: 'txid-1' };
    });
    await expect(passkeySend({ destination: 'x', amount: '1', feeRate: 'fast' }, async () => true)).resolves.toEqual({
      txid: 'txid-1',
    });
    expect(events).toEqual(['hold', 'signed and submitted', 'release']);
  });

  it('ends the hold when the payment fails, and holds nothing for a declined review', async () => {
    setOpenPasskey(session);
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      await confirm({});
      throw new Error('submit failed');
    });
    await expect(passkeySend({ destination: 'x', amount: '1', feeRate: 'fast' }, async () => true)).rejects.toThrow(
      'submit failed',
    );
    expect(mockRelease).toHaveBeenCalledTimes(1);

    mockHold.mockClear();
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      expect(await confirm({})).toBe(false);
      return { txid: '' };
    });
    await passkeySend({ destination: 'x', amount: '1', feeRate: 'fast' }, async () => false);
    expect(mockHold).not.toHaveBeenCalled();
  });

  it('refuses without an unlocked passkey wallet', async () => {
    const loadFees = jest.fn();
    await expect(sendPasskeyPayment(DEPOSIT, 0.001, loadFees)).rejects.toThrow(PASSKEY_LOCKED);
    setOpenPasskey({ ...session, keys: undefined });
    await expect(sendPasskeyPayment(DEPOSIT, 0.001, loadFees)).rejects.toThrow(PASSKEY_LOCKED);
    await expect(passkeySend({ destination: 'x', amount: '1', feeRate: 'fast' }, async () => true)).rejects.toThrow(
      PASSKEY_LOCKED,
    );
    expect(loadFees).not.toHaveBeenCalled();
    expect(mockBitcoinSend).not.toHaveBeenCalled();
  });

  it('sends the sell quote in sats to the deposit address and accepts a fee inside the fast rate', async () => {
    setOpenPasskey(session);
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      expect(getDeskSend()).toBeUndefined();
      expect(await confirm(prepared([20000], 141, 3))).toBe(true);
      expect(getDeskSend()).toMatchObject({ kind: 'sell', session });
      return { txid: 'txid-1', prepareId: 'p', alreadySubmitted: false };
    });

    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)).resolves.toBe('txid-1');
    expect(getDeskSend()).toBeUndefined();

    expect(loadFees).toHaveBeenCalledWith('BitcoinRegtest');
    expect(mockBitcoinSend).toHaveBeenCalledWith(session, keys);
    expect(mockSend.mock.calls[0][0]).toEqual({
      addresses: [own(0), own(1), own(2), own(3), own(4)],
      changeAddress: own(0),
      destination: DEPOSIT,
      amount: BigInt(12345),
      // The shown balance counts unconfirmed outputs, so a sell may spend them too.
      includeUnconfirmed: true,
      feeRate: 'normal',
    });
  });

  // The sale the Sell page names reaches BitcoinSend's request, for a PRF session and a password session alike (it needs
  // no key); a payment without one names none, as before.
  it.each([
    ['a PRF session', session],
    ['a password session', { ...session, password: {} as NonNullable<OpenPasskey['password']> }],
  ])('names the sale of a sell in the payment request with %s', async (_, open) => {
    setOpenPasskey(open);
    const sale = { currency: 'EUR', amount: '10.53', payoutAccount: 'CH…2957' };
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      await confirm(prepared([20000], 141, 3));
      return { txid: 'txid-sale' };
    });
    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees, sale)).resolves.toBe('txid-sale');
    expect(mockSend.mock.calls[0][0]).toMatchObject({ destination: DEPOSIT, amount: BigInt(12345), sale });

    mockSend.mockClear();
    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)).resolves.toBe('txid-sale');
    expect(mockSend.mock.calls[0][0]).not.toHaveProperty('sale');
    await passkeySend({ destination: 'x', amount: '1', feeRate: 'fast' }, async () => true);
    expect(mockSend.mock.calls[1][0]).not.toHaveProperty('sale');
  });

  // The order of a swap goes into the request the same way.
  it('names the order of a swap in the payment request, and none without one', async () => {
    setOpenPasskey(session);
    const swap = { orderUid: 'Q1', targetAssetId: 'Spark:BTC', targetAmount: '0.0099' };
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      await confirm(prepared([20000], 141, 3));
      return { txid: 'txid-swap' };
    });
    await sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees, undefined, undefined, swap);
    expect(mockSend.mock.calls[0][0]).toMatchObject({ destination: DEPOSIT, amount: BigInt(12345), swap });
    await sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees);
    expect(mockSend.mock.calls[1][0]).not.toHaveProperty('swap');
  });

  // The check of a caller for the moment between the confirmation and the signature (the order of a swap can run out
  // while the passkey prompt is open): it goes to the send of the wallet client, which asks it there. A payment
  // without one builds its send as before.
  it('hands the check before the signature to the send, and none for a payment without one', async () => {
    setOpenPasskey(session);
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      await confirm(prepared([20000], 141, 3));
      return { txid: 'txid-1' };
    });
    const beforeSign = jest.fn(() => true);
    await sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees, undefined, undefined, undefined, beforeSign);
    expect(mockBitcoinSend).toHaveBeenLastCalledWith(session, keys, beforeSign);
    // Asking it is the send's part, after the confirmation: the payment way itself never calls it.
    expect(beforeSign).not.toHaveBeenCalled();
    expect(mockSend.mock.calls[0][0]).not.toHaveProperty('beforeSign');

    await sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees);
    expect(mockBitcoinSend).toHaveBeenLastCalledWith(session, keys);
  });

  // The further check of a caller (the deposit of a swap): it reads what the device read from the PSBT, before the slot
  // is taken; when it throws, nothing is confirmed, so nothing is signed or submitted.
  it.each([
    ['a PRF session', session],
    ['a password session', { ...session, password: {} as NonNullable<OpenPasskey['password']> }],
  ])('hands the check what the payment pays, and signs nothing when it throws, with %s', async (_, open) => {
    setOpenPasskey(open);
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    const signed = jest.fn();
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      await confirm(prepared([20000], 141, 3));
      signed(getDeskSend()?.kind);
      return { txid: 'txid-checked' };
    });
    const check = jest.fn(() => expect(getDeskSend()).toBeUndefined());
    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees, undefined, check)).resolves.toBe('txid-checked');
    expect(check).toHaveBeenCalledTimes(1);
    const [read] = check.mock.calls[0] as unknown as [{ destination: string; amount: unknown }];
    expect(read.destination).toBe(DEPOSIT);
    expect(Number(read.amount)).toBe(12345);
    // With it the prepared payment itself: its id is what a caller keeps to ask for the outcome after a reload.
    expect((check.mock.calls[0] as unknown[])[1]).toEqual(prepared([20000], 141, 3));
    expect(signed).toHaveBeenCalledWith('sell');
    // The check stays on the device: it is no part of the request.
    expect(mockSend.mock.calls[0][0]).not.toHaveProperty('check');

    signed.mockClear();
    const refused = new Error('not the order');
    const refuse = () => {
      throw refused;
    };
    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees, undefined, refuse)).rejects.toBe(refused);
    expect(signed).not.toHaveBeenCalled();
    expect(mockHold).toHaveBeenCalledTimes(1);
    expect(getDeskSend()).toBeUndefined();
  });

  it('signs a sell that pays for an unconfirmed parent within the fast rate, and refuses more', async () => {
    setOpenPasskey(session);
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    // The whole balance is an unconfirmed output whose parent (200 vB) pays nothing: 705 sats for the payment's own
    // 141 vB plus 1000 sats (5 sat/vB × 200 vB) for the parent are within the fast rate; one sat more is not.
    // A sell of 20,000 sats, so the fee stays within MAX_FEE_SHARE.
    const withParent = (fee: number, parent: number, ancestorVsize = 200, ancestorCount = 1) => {
      const sample = prepared([30000], fee, 3, 20000) as { prepare: Record<string, unknown> };
      // The shape @dfx.swiss/core names for wallet-api's prepare (WalletBitcoinPrepare.packageFee).
      const packageFee: WalletBitcoinPackageFee = { fee: parent, ancestorCount, ancestorVsize };
      sample.prepare.packageFee = packageFee;
      return sample;
    };
    let sample = withParent(1705, 1000);
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      await confirm(sample);
      return { txid: 'sent-cpfp' };
    });
    await expect(sendPasskeyPayment(DEPOSIT, '0.0002', loadFees)).resolves.toBe('sent-cpfp');
    // The same fee without the parent's part: above the fast rate for the payment alone.
    sample = prepared([30000], 1705, 3, 20000) as typeof sample;
    await expect(sendPasskeyPayment(DEPOSIT, '0.0002', loadFees)).rejects.toThrow(FEE_RATE_TOO_HIGH);
    // A parent's part above the fast rate over the parent's vsize.
    sample = withParent(1706, 1001);
    await expect(sendPasskeyPayment(DEPOSIT, '0.0002', loadFees)).rejects.toThrow(FEE_RATE_TOO_HIGH);
    // The payment's own part above the fast rate over its vsize.
    sample = withParent(1706, 1000);
    await expect(sendPasskeyPayment(DEPOSIT, '0.0002', loadFees)).rejects.toThrow(FEE_RATE_TOO_HIGH);
    // A parent that confirmed meanwhile: wallet-api reports no ancestors and nothing for them, the payment alone counts.
    sample = withParent(705, 0, 0, 0);
    await expect(sendPasskeyPayment(DEPOSIT, '0.0002', loadFees)).resolves.toBe('sent-cpfp');
    sample = withParent(706, 0, 0, 0);
    await expect(sendPasskeyPayment(DEPOSIT, '0.0002', loadFees)).rejects.toThrow(FEE_RATE_TOO_HIGH);
    // A parent's part that is no whole, non-negative number of sats is no payment this device signs.
    sample = withParent(1705, -1);
    await expect(sendPasskeyPayment(DEPOSIT, '0.0002', loadFees)).rejects.toThrow(PAYMENT_MISMATCH);
  });

  it('refuses a sell payment whose PSBT pays above the fast rate or whose fee is out of proportion', async () => {
    setOpenPasskey(session);
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    // wallet-api reports 3 sat/vB, but the PSBT pays 1000 sats for one P2WPKH input and two P2WPKH
    // outputs: 141 vB with 72-byte signatures, so above fast × 141 = 705 sats. The fee is still inside
    // MAX_FEE_SHARE of 12345 sats.
    let sample = prepared([20000], 1000, 3);
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      await confirm(sample);
      return { txid: 'sent' };
    });

    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)).rejects.toThrow(FEE_RATE_TOO_HIGH);
    expect(getDeskSend()).toBeUndefined();

    // 705 sats, the fast rate over the 72-byte vsize, is the most it signs.
    sample = prepared([20000], 706, 3);
    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)).rejects.toThrow(FEE_RATE_TOO_HIGH);
    sample = prepared([20000], 705, 3);
    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)).resolves.toBe('sent');

    // 141 sats is inside the fast rate, but above MAX_FEE_SHARE of a 1000-sat payment.
    sample = prepared([20000], 141, 3, 1000);
    await expect(sendPasskeyPayment(DEPOSIT, '0.00001', loadFees)).rejects.toThrow(FEE_TOO_HIGH);
    expect(getDeskSend()).toBeUndefined();
  });

  it('never reserves the sell slot when the prepared payment fails the fee check', async () => {
    setOpenPasskey(session);
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    const signAndSubmit = jest.fn(async () => ({ txid: 'unexpected' }));
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      await confirm(prepared([20000], 1000, 3));
      return signAndSubmit();
    });
    const published: ReturnType<typeof getDeskSend>[] = [];
    const unsubscribe = subscribeDeskSend(() => published.push(getDeskSend()));

    try {
      await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)).rejects.toThrow(FEE_RATE_TOO_HIGH);
      expect(published).not.toContainEqual(expect.objectContaining({ kind: 'sell' }));
      expect(signAndSubmit).not.toHaveBeenCalled();
      expect(getDeskSend()).toBeUndefined();
    } finally {
      unsubscribe();
      const pending = getDeskSend();
      if (pending?.operation) {
        if (pending.kind === 'desk') settleDeskSend(pending.session, pending.operation, undefined);
        else settleSellPayment(pending.session, pending.operation);
      }
      setOpenPasskey(undefined);
    }
  });

  it('releases the sell slot after submission fails', async () => {
    setOpenPasskey(session);
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
      expect(await confirm(prepared([20000], 141, 3))).toBe(true);
      expect(getDeskSend()).toMatchObject({ kind: 'sell', session });
      throw new Error('Submit failed');
    });

    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)).rejects.toThrow('Submit failed');
    expect(getDeskSend()).toBeUndefined();
  });

  it('refuses a sell before preparation while another payment holds the slot', async () => {
    setOpenPasskey(session);
    const operation = new Promise(() => undefined);
    expect(reserveDeskSend(session, operation, 'submitting')).toBe(true);
    const loadFees = jest.fn();

    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    expect(loadFees).not.toHaveBeenCalled();
    expect(mockBitcoinSend).not.toHaveBeenCalled();

    settleDeskSend(session, operation, undefined);
  });

  it('refuses after the fee check when a revoke holds the slot', async () => {
    setOpenPasskey(session);
    let releaseRevoke = (): void => undefined;
    const revocation = withDeskRevocation(
      () =>
        new Promise<void>((resolve) => {
          releaseRevoke = resolve;
        }),
    );
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) =>
      confirm(prepared([20000], 141, 3)).then(() => ({ txid: 'unexpected' })),
    );

    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
    expect(loadFees).toHaveBeenCalledTimes(1);
    expect(getDeskSend()).toBeUndefined();

    releaseRevoke();
    await expect(revocation).resolves.toBe(true);
  });

  it('refuses a sell payment whose PSBT pays another address, another amount or an extra output', async () => {
    setOpenPasskey(session);
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    const foreign = `bcrt1q${'f'.repeat(38)}`;
    const base = prepared([20000], 141, 3) as { summary: { outputs: { address: string; amount: bigint }[] } };
    const [payment, change] = base.summary.outputs;
    const withOutputs = (outputs: { address: string; amount: bigint }[]) => ({
      ...base,
      summary: { ...base.summary, outputs },
    });
    const samples = [
      // The quoted amount goes to another address than the deposit address.
      withOutputs([{ ...payment, address: foreign }, change]),
      // The deposit address gets 1 sat less, the change 1 sat more.
      withOutputs([
        { ...payment, amount: payment.amount - BigInt(1) },
        { ...change, amount: change.amount + BigInt(1) },
      ]),
      // Part of the change goes to a third party.
      withOutputs([
        payment,
        { ...change, amount: change.amount - BigInt(500) },
        { address: foreign, amount: BigInt(500) },
      ]),
    ];
    const confirmed: boolean[] = [];
    for (const sample of samples) {
      mockSend.mockImplementation(async (_params: unknown, confirm: Confirm) => {
        confirmed.push(await confirm(sample));
        return { txid: 'never' };
      });
      await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)).rejects.toThrow(PAYMENT_MISMATCH);
    }
    expect(confirmed).toEqual([]);
  });

  it('signs a sell prepared at the normal rate when the normal rate equals the fast rate', async () => {
    setOpenPasskey(session);
    // Common on mainnet: normal == fast. wallet-api prices the sell at normal × 141 vB = 282 sats.
    const loadFees = jest.fn(async () => ({ rates: { fast: 2, normal: 2, slow: 1 } }));
    mockSend.mockImplementation(async (params: { feeRate: string }, confirm: Confirm) => {
      expect(params.feeRate).toBe('normal');
      expect(await confirm(prepared([20000], 2 * 141, 2))).toBe(true);
      return { txid: 'sent-normal' };
    });

    await expect(sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)).resolves.toBe('sent-normal');
  });

  // A sale page shows no fee before its first confirmation. Once the prepared payment ended, the fee of the next one is
  // shown and confirmed before anything is signed.
  describe('with the review of a sale page', () => {
    const ended = (reason: string) =>
      Object.assign(new Error('ended'), { code: 'PrepareExpired', statusCode: 410, reason });
    const loadFees = jest.fn();
    const signed: string[] = [];
    const confirm = jest.fn();

    // Each payment has the fee of its turn (the last one from then on) and ends after its confirmation, or is sent.
    function prepares(...turns: { fee: number; fails?: unknown }[]): void {
      let turn = 0;
      mockSend.mockImplementation(async (_params: unknown, confirmed: Confirm) => {
        const { fee, fails } = turns[Math.min(turn++, turns.length - 1)];
        const sample = prepared([20000], fee, 3) as { prepare: object };
        sample.prepare = { ...sample.prepare, prepareId: `p-${turn}`, txid: `tx-${turn}` };
        if (!(await confirmed(sample))) throw Object.assign(new Error('declined'), { code: 'send-cancelled' });
        if (fails) throw fails;
        signed.push(`tx-${turn}`);
        return { txid: `tx-${turn}` };
      });
    }

    const pay = (memory: { ended?: object } = {}, onSigning?: jest.Mock) =>
      sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees, undefined, undefined, undefined, undefined, {
        review: { memory, confirm },
        onSigning,
      });

    beforeEach(() => {
      signed.length = 0;
      confirm.mockReset();
      loadFees.mockReset();
      loadFees.mockResolvedValue({ rates: { fast: 5, normal: 3, slow: 1 } });
      setOpenPasskey(session);
    });

    it('asks nothing for a payment that did not end', async () => {
      prepares({ fee: 282 });
      await expect(pay()).resolves.toBe('tx-1');
      expect(confirm).not.toHaveBeenCalled();
    });

    it('prepares an ended payment again once and signs it only after its new fee was confirmed', async () => {
      prepares({ fee: 282, fails: ended('feeTooLow') }, { fee: 400 });
      const memory = {};
      confirm.mockImplementation(async () => {
        // Nothing is signed and no payment slot is taken while the customer reads the new fee.
        expect(signed).toEqual([]);
        expect(getDeskSend()).toBeUndefined();
        return true;
      });
      await expect(pay(memory)).resolves.toBe('tx-2');
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenCalledWith({
        fee: '400',
        before: '282',
        note: 'The Bitcoin network no longer accepts the previous network fee.',
      });
      expect(signed).toEqual(['tx-2']);
      expect(memory).toEqual({ ended: undefined });
    });

    it('signs nothing when the customer does not confirm the new fee', async () => {
      prepares({ fee: 282, fails: ended('superseded') }, { fee: 400 });
      confirm.mockResolvedValue(false);
      await expect(pay()).rejects.toMatchObject({ code: 'send-cancelled' });
      expect(signed).toEqual([]);
      expect(getDeskSend()).toBeUndefined();
    });

    it('prepares a payment no third time by itself, and reviews the one of the next click', async () => {
      const second = ended('inputsSpent');
      prepares({ fee: 282, fails: ended('superseded') }, { fee: 400, fails: second }, { fee: 410 });
      confirm.mockResolvedValue(true);
      const memory = {};
      await expect(pay(memory)).rejects.toBe(second);
      expect(mockSend).toHaveBeenCalledTimes(2);

      await expect(pay(memory)).resolves.toBe('tx-3');
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(confirm.mock.calls[1][0]).toMatchObject({ fee: '410', before: '400' });
    });

    it('compares no fee with the one of another amount', async () => {
      prepares({ fee: 400 });
      confirm.mockResolvedValue(true);
      await pay({ ended: { amount: '999', fee: '282' } });
      expect(confirm).toHaveBeenCalledWith({ fee: '400', before: undefined, note: undefined });
    });

    it('keeps the cap of the fee for a payment that was prepared again', async () => {
      prepares({ fee: 282, fails: ended('feeTooLow') }, { fee: 1000 });
      await expect(pay()).rejects.toThrow(FEE_RATE_TOO_HIGH);
      expect(confirm).not.toHaveBeenCalled();
      expect(signed).toEqual([]);
    });

    it.each([
      ['an unknown outcome', Object.assign(new Error('lost'), { code: 'submit-unknown' })],
      ['a payment that is out already', Object.assign(new Error('out'), { code: 'PrepareAlreadySubmitted' })],
    ])('prepares nothing again after %s', async (_name, failure) => {
      prepares({ fee: 282, fails: failure }, { fee: 400 });
      await expect(pay()).rejects.toBe(failure);
      expect(mockSend).toHaveBeenCalledTimes(1);
    });

    it('names the ids of the confirmed payment before it is signed', async () => {
      prepares({ fee: 282 });
      const onSigning = jest.fn(() => expect(signed).toEqual([]));
      await pay({}, onSigning);
      expect(onSigning).toHaveBeenCalledTimes(1);
      expect(onSigning).toHaveBeenCalledWith({ prepareId: 'p-1', txid: 'tx-1' });
    });
  });

  // A page that was loaded again knows only the id of the prepare.
  describe('the outcome of a payment by its id', () => {
    const coded = (code: string, fields: object = {}) => Object.assign(new Error(code), { code, ...fields });
    const faster = 'ab'.repeat(32);

    it('names the transaction of a payment that was sent', async () => {
      setOpenPasskey(session);
      mockOutcome.mockResolvedValue({ txid: 'tx-1' });
      await expect(passkeyPaymentOutcome('p-1')).resolves.toEqual({ txid: 'tx-1' });
      expect(mockOutcome).toHaveBeenCalledWith('p-1');
    });

    it.each([
      ['PaymentNotSubmitted', coded('PaymentNotSubmitted'), { unsent: true }],
      ['PrepareExpired', coded('PrepareExpired'), { unsent: true }],
      ['PrepareNotFound', coded('PrepareNotFound'), { unsent: true }],
      ['PaymentSpedUp', coded('PaymentSpedUp', { replacedBy: faster }), { txid: faster }],
      ['BroadcastRejected', coded('BroadcastRejected'), {}],
      ['no answer', new Error('offline'), {}],
    ])('reads %s', async (_name, error, expected) => {
      setOpenPasskey(session);
      mockOutcome.mockRejectedValue(error);
      await expect(passkeyPaymentOutcome('p-1')).resolves.toEqual(expected);
    });

    it('asks nothing without an open wallet or while a payment of this tab runs', async () => {
      await expect(passkeyPaymentOutcome('p-1')).resolves.toEqual({});
      setOpenPasskey(session);
      const operation = new Promise(() => undefined);
      reserveDeskSend(session, operation, 'submitting');
      await expect(passkeyPaymentOutcome('p-1')).resolves.toEqual({});
      expect(mockOutcome).not.toHaveBeenCalled();
      settleDeskSend(session, operation, undefined);
    });
  });

  it("offers wallet-api's watched addresses, changes to the answered receive index and hands it to confirm", async () => {
    mockReceiveAccount.mockImplementation(async () => receiveAnswer(2));
    setOpenPasskey({ ...session, bitcoinNetwork: 'mainnet' });
    const confirm = jest.fn(async () => false);
    const sample = { summary: 'psbt' };
    mockSend.mockImplementation(async (_params: unknown, check: Confirm) => {
      expect(await check(sample)).toBe(false);
      return { txid: 'txid-2' };
    });

    await expect(passkeySend({ destination: 'bc1qdest', amount: 'max', feeRate: 'slow' }, confirm)).resolves.toEqual({
      txid: 'txid-2',
    });

    expect(mockSend.mock.calls[0][0]).toMatchObject({
      changeAddress: own(2),
      amount: 'max',
      feeRate: 'slow',
      // Send everything means the whole shown balance, unconfirmed outputs included.
      includeUnconfirmed: true,
    });
    // BitcoinSend derives the blockchain from the ring; the request carries none.
    expect(mockSend.mock.calls[0][0]).not.toHaveProperty('blockchain');
    expect(mockSend.mock.calls[0][0].addresses).toHaveLength(7);
    expect(confirm).toHaveBeenCalledWith(sample, own(2));
  });

  it('sends a custom fee rate as feeRateSatPerVb, unchecked, and a choice as feeRate (switch walletCustomFee)', async () => {
    setOpenPasskey(session);
    mockSend.mockImplementation(async () => ({ txid: 'txid-custom' }));
    await expect(
      passkeySend({ destination: 'bc1qdest', amount: '5000', feeRate: { custom: 1234 } }, async () => true),
    ).resolves.toEqual({ txid: 'txid-custom' });
    // The bounds are wallet-api's: the app passes the number on as it was typed, also one wallet-api will refuse.
    expect(mockSend.mock.calls[0][0]).toMatchObject({ amount: BigInt(5000), feeRateSatPerVb: 1234 });
    expect(mockSend.mock.calls[0][0]).not.toHaveProperty('feeRate');
    await passkeySend({ destination: 'bc1qdest', amount: '5000', feeRate: 'slow' }, async () => true);
    expect(mockSend.mock.calls[1][0]).toMatchObject({ feeRate: 'slow' });
    expect(mockSend.mock.calls[1][0]).not.toHaveProperty('feeRateSatPerVb');
  });

  it("sends the Ultra rate as feeRateSatPerVb, wallet-api's next-block rate unchanged (switch walletUltraFee)", async () => {
    setOpenPasskey(session);
    mockSend.mockImplementation(async () => ({ txid: 'txid-ultra' }));
    await expect(
      passkeySend({ destination: 'bc1qdest', amount: '5000', feeRate: { ultra: 37 } }, async () => true),
    ).resolves.toEqual({ txid: 'txid-ultra' });
    expect(mockSend.mock.calls[0][0]).toMatchObject({ amount: BigInt(5000), feeRateSatPerVb: 37 });
    expect(mockSend.mock.calls[0][0]).not.toHaveProperty('feeRate');
    // No integer is assumed: a fractional next-block rate goes on as it is.
    await passkeySend({ destination: 'bc1qdest', amount: '5000', feeRate: { ultra: 1.5 } }, async () => true);
    expect(mockSend.mock.calls[1][0]).toMatchObject({ feeRateSatPerVb: 1.5 });
  });

  it('converts the sats string to bigint, keeps max and rejects anything else', async () => {
    expect(sendAmount('max')).toBe('max');
    expect(sendAmount('0')).toBe(BigInt(0));
    expect(sendAmount('12345')).toBe(BigInt(12345));
    expect(sendAmount('2100000000000000000')).toBe(BigInt('2100000000000000000'));
    for (const bad of ['', ' 1', '1.5', '-1', '0x10', '1e3', 'MAX']) {
      expect(() => sendAmount(bad)).toThrow('Invalid amount in sats');
    }

    setOpenPasskey(session);
    await expect(passkeySend({ destination: 'x', amount: '1.5', feeRate: 'fast' }, async () => true)).rejects.toThrow(
      'Invalid amount in sats',
    );
    expect(mockSend).not.toHaveBeenCalled();
  });

  describe('passkeyResubmit', () => {
    const keptPrepared = { prepare: { prepareId: 'prep-1' } };
    const keptSigned = { txid: 'b'.repeat(64), hex: '02ab' };
    const failure = (code: string) =>
      Object.assign(new Error('submit failed'), { code, prepared: keptPrepared, signed: keptSigned });

    it('submits the kept signed transaction again and passes on an unknown outcome', async () => {
      setOpenPasskey(session);
      mockSubmit.mockResolvedValue({ txid: keptSigned.txid, alreadySubmitted: true });
      await expect(passkeyResubmit(failure('submit-unknown'))).resolves.toEqual({
        txid: keptSigned.txid,
        alreadySubmitted: true,
      });
      expect(mockBitcoinSend).toHaveBeenCalledWith(session, keys);
      expect(mockSubmit).toHaveBeenCalledWith(keptPrepared, keptSigned, { outcomeUnknown: true });
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('sends the passkey confirmation the payment was signed after again: no second ceremony for a retry', async () => {
      setOpenPasskey(session);
      const confirmation = { challengeId: 'c', response: { id: 'AQID' } };
      mockSubmit.mockResolvedValue({ txid: keptSigned.txid, alreadySubmitted: true });
      await passkeyResubmit(Object.assign(failure('submit-unknown'), { confirmation }));
      expect(mockSubmit).toHaveBeenCalledWith(keptPrepared, keptSigned, { outcomeUnknown: true, confirmation });
      expect(mockSend).not.toHaveBeenCalled();
    });

    // A refused confirmation after a lost answer (packages#358): the lost attempt may have been queued, so wallet-api is
    // asked for the outcome of the payment, never for a second submit.
    describe('after a refused confirmation that followed a lost answer', () => {
      const confirmation = { challengeId: 'c', response: { id: 'AQID' } };
      const refusedAfterLoss = () =>
        Object.assign(failure('submit-unknown'), {
          confirmation,
          refusal: { code: 'TransactionConfirmationInvalid', userMessage: 'x', retryable: false },
        });

      it('answers a queued payment as sent', async () => {
        setOpenPasskey(session);
        mockOutcome.mockResolvedValueOnce({ txid: keptSigned.txid, status: 'queued' });
        await expect(passkeyResubmit(refusedAfterLoss())).resolves.toEqual({
          txid: keptSigned.txid,
          alreadySubmitted: true,
        });
        expect(mockOutcome).toHaveBeenCalledWith('prep-1');
        expect(mockSubmit).not.toHaveBeenCalled();
        expect(mockRelease).toHaveBeenCalledTimes(1);
      });

      it.each([
        [409, 'PaymentNotSubmitted'],
        [410, 'PrepareExpired'],
        [404, 'PrepareNotFound'],
      ])('ends the payment as refused when wallet-api answers %s %s', async (statusCode, code) => {
        setOpenPasskey(session);
        const answer = Object.assign(new Error(code), { statusCode, code, userMessage: `${code}.`, retryable: false });
        mockOutcome.mockRejectedValueOnce(answer);
        await expect(passkeyResubmit(refusedAfterLoss())).rejects.toMatchObject({
          code: 'submit-refused',
          refusal: { code, userMessage: `${code}.`, retryable: false },
        });
        expect(mockSubmit).not.toHaveBeenCalled();
      });

      it('keeps the payment as it was when the outcome cannot be read', async () => {
        setOpenPasskey(session);
        const kept = refusedAfterLoss();
        mockOutcome.mockRejectedValueOnce(new Error('offline'));
        await expect(passkeyResubmit(kept)).rejects.toBe(kept);
        expect(mockSubmit).not.toHaveBeenCalled();
      });
    });

    it('submits a refused payment again without an unknown outcome', async () => {
      setOpenPasskey(session);
      const refused = Object.assign(new Error('refused again'), { code: 'submit-refused' });
      mockSubmit.mockRejectedValue(refused);
      await expect(passkeyResubmit(failure('submit-refused'))).rejects.toBe(refused);
      expect(mockSubmit).toHaveBeenCalledWith(keptPrepared, keptSigned, { outcomeUnknown: false });
      expect(mockSend).not.toHaveBeenCalled();
      expect(mockRelease).toHaveBeenCalledTimes(1);
    });

    it('holds the wallet lock until the resubmit ends', async () => {
      setOpenPasskey(session);
      const events: string[] = [];
      mockHold.mockImplementation(() => {
        events.push('hold');
        return () => events.push('release');
      });
      mockSubmit.mockImplementation(async () => {
        events.push('submitted');
        return { txid: keptSigned.txid };
      });
      await expect(passkeyResubmit(failure('submit-unknown'))).resolves.toEqual({ txid: keptSigned.txid });
      expect(events).toEqual(['hold', 'submitted', 'release']);
    });

    it('throws any other error back and never prepares a payment', async () => {
      setOpenPasskey(session);
      const plain = new Error('Broadcast failed');
      await expect(passkeyResubmit(plain)).rejects.toBe(plain);
      const withoutSigned = Object.assign(new Error('x'), { code: 'submit-unknown', prepared: keptPrepared });
      await expect(passkeyResubmit(withoutSigned)).rejects.toBe(withoutSigned);
      const withoutPrepared = Object.assign(new Error('x'), { code: 'submit-unknown', signed: keptSigned });
      await expect(passkeyResubmit(withoutPrepared)).rejects.toBe(withoutPrepared);
      expect(mockBitcoinSend).not.toHaveBeenCalled();
      expect(mockHold).not.toHaveBeenCalled();
    });

    it('refuses without an unlocked passkey wallet', async () => {
      await expect(passkeyResubmit(failure('submit-unknown'))).rejects.toThrow(PASSKEY_LOCKED);
      setOpenPasskey({ ...session, keys: undefined });
      await expect(passkeyResubmit(failure('submit-unknown'))).rejects.toThrow(PASSKEY_LOCKED);
      expect(mockBitcoinSend).not.toHaveBeenCalled();
    });
  });

  // wallet-api answers a submit and its repeats with the refusal of the last attempt. An attempt before it may have
  // reached the network, so the payment counts as sent, for each way an account keeps its seed.
  describe.each<[string, OpenPasskey]>([
    ['a PRF session', session],
    ['a password session', { ...session, password: { lock: jest.fn() } as never }],
    ['an e-mail session', { ...session, credentialId: undefined, password: { lock: jest.fn() } as never, email: {} }],
  ])('a payment the network refused, in %s', (_kind, wallet) => {
    const txid = 'd'.repeat(64);
    const refusal = Object.assign(new Error('refused'), {
      code: 'submit-refused',
      prepared: { prepare: { prepareId: 'prep-3', txid } },
      signed: { txid, hex: '02ef' },
      refusal: { code: 'BroadcastRejected', userMessage: 'Nothing left your wallet.', retryable: false },
    });
    const answerRow = (broadcastAt: string | null) =>
      mockReceiveAccount.mockImplementation(async () =>
        receiveAnswer(0, { outgoing: [{ txid, status: 'rejected', broadcastAt }] }),
      );
    const attempts: [string, () => Promise<unknown>][] = [
      ['Try again', () => passkeyResubmit(refusal)],
      ['the first submit', () => passkeySend({ destination: 'x', amount: '1', feeRate: 'fast' }, async () => true)],
    ];

    beforeEach(() => {
      setOpenPasskey(wallet);
      mockSubmit.mockRejectedValue(refusal);
      mockSend.mockRejectedValue(refusal);
    });

    it.each(attempts)('answers %s as sent, whatever the row says of the network', async (_name, attempt) => {
      for (const broadcastAt of [null, '2026-12-30T10:00:00.000Z']) {
        answerRow(broadcastAt);
        await expect(attempt()).resolves.toEqual({ txid, alreadySubmitted: true });
      }
    });

    // The page that shows the payment as sent starts from this row (useSubmittedPayment).
    const loadFees = async () => ({ rates: { fast: 5, normal: 3, slow: 1 } });
    it.each<[string, () => Promise<unknown>]>([
      ...attempts,
      ['a sale', () => sendPasskeyPayment(DEPOSIT, 0.00012345, loadFees)],
      ['Try again of a sale', () => resubmitSellPayment(refusal)],
    ])('keeps the row %s was answered with, until the payment is accepted', async (_name, attempt) => {
      answerRow(null);
      await attempt();
      expect(submittedPayment(txid)).toMatchObject({ txid, status: 'rejected' });
      mockSubmit.mockResolvedValue({ txid });
      mockSend.mockResolvedValue({ txid });
      await attempt();
      expect(submittedPayment(txid)).toBeUndefined();
    });

    it.each(attempts)('leaves the outcome of %s open when no row names the payment', async (_name, attempt) => {
      await expect(attempt()).rejects.toMatchObject({ code: 'submit-unknown', signed: refusal.signed });
    });
  });

  // A password wallet is a full passkey wallet: the kept sale payment goes out the same way for a session the
  // password opened (CONTRIBUTING.md, "Password wallets are equal to PRF wallets").
  describe.each([
    ['a PRF session', session],
    [
      'a password session',
      {
        ...session,
        accountId: 'account-1',
        password: { lock: jest.fn() } as unknown as NonNullable<OpenPasskey['password']>,
      },
    ],
  ])('resubmitSellPayment with %s', (_kind, wallet: OpenPasskey) => {
    const keptPrepared = { prepare: { prepareId: 'prep-2' } };
    const keptSigned = { txid: 'c'.repeat(64), hex: '02cd' };
    const failure = (code: string) =>
      Object.assign(new Error('submit failed'), { code, prepared: keptPrepared, signed: keptSigned });

    it('submits the kept signed transaction while it holds the sell slot, then releases it', async () => {
      setOpenPasskey(wallet);
      mockSubmit.mockImplementation(async () => {
        expect(getDeskSend()).toMatchObject({ kind: 'sell', session: wallet });
        return { txid: keptSigned.txid };
      });

      await expect(resubmitSellPayment(failure('submit-unknown'))).resolves.toBe(keptSigned.txid);
      expect(mockBitcoinSend).toHaveBeenCalledWith(wallet, wallet.keys);
      expect(mockSubmit).toHaveBeenCalledWith(keptPrepared, keptSigned, { outcomeUnknown: true });
      expect(mockSend).not.toHaveBeenCalled();
      expect(getDeskSend()).toBeUndefined();
    });

    it('releases the slot when the resubmission fails again', async () => {
      setOpenPasskey(wallet);
      const refused = Object.assign(new Error('refused again'), { code: 'submit-refused' });
      mockSubmit.mockRejectedValue(refused);

      await expect(resubmitSellPayment(failure('submit-refused'))).rejects.toBe(refused);
      expect(mockSend).not.toHaveBeenCalled();
      expect(getDeskSend()).toBeUndefined();
    });

    it('submits nothing while another payment holds the slot', async () => {
      setOpenPasskey(wallet);
      const operation = new Promise(() => undefined);
      expect(reserveDeskSend(wallet, operation, 'submitting')).toBe(true);

      await expect(resubmitSellPayment(failure('submit-unknown'))).rejects.toThrow(PASSKEY_PAYMENT_IN_FLIGHT);
      expect(mockBitcoinSend).not.toHaveBeenCalled();
      expect(getDeskSend()).toMatchObject({ kind: 'desk', operation });

      settleDeskSend(wallet, operation, undefined);
    });

    it('refuses without an unlocked wallet', async () => {
      await expect(resubmitSellPayment(failure('submit-unknown'))).rejects.toThrow(PASSKEY_LOCKED);
      setOpenPasskey({ ...wallet, keys: undefined });
      await expect(resubmitSellPayment(failure('submit-unknown'))).rejects.toThrow(PASSKEY_LOCKED);
      expect(mockBitcoinSend).not.toHaveBeenCalled();
    });
  });

  it('keeps the last receive index for an answer without one and refuses when none is known', async () => {
    const withoutIndex = { addresses: [{ address: own(0) }, { address: own(1) }] };
    mockReceiveAccount.mockImplementation(async () => withoutIndex);
    mockSend.mockImplementation(async () => ({ txid: 'kept' }));
    setOpenPasskey({ ...session, receiveIndex: 1 });
    await expect(passkeySend({ destination: 'x', amount: '5', feeRate: 'fast' }, async () => true)).resolves.toEqual({
      txid: 'kept',
    });
    expect(mockSend.mock.calls[0][0]).toMatchObject({ addresses: [own(0), own(1)], changeAddress: own(1) });

    mockSend.mockClear();
    setOpenPasskey({ ...session, receiveIndex: undefined });
    await expect(passkeySend({ destination: 'x', amount: '5', feeRate: 'fast' }, async () => true)).rejects.toThrow(
      RECEIVE_PENDING,
    );
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('refuses a receive index outside the scanned addresses or an address this device does not derive', async () => {
    setOpenPasskey(session);
    for (const answer of [
      receiveAnswer(0, { receiveIndex: 50, receiveAddress: undefined }),
      receiveAnswer(0, { receiveIndex: 1.5, receiveAddress: undefined }),
      receiveAnswer(0, { receiveIndex: -1, receiveAddress: undefined }),
      receiveAnswer(2, { receiveAddress: DEPOSIT }),
    ]) {
      mockReceiveAccount.mockImplementation(async () => answer);
      await expect(passkeySend({ destination: 'x', amount: '5', feeRate: 'fast' }, async () => true)).rejects.toThrow(
        RECEIVE_MISMATCH,
      );
    }
    expect(mockSend).not.toHaveBeenCalled();
  });
});
