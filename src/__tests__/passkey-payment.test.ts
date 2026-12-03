const mockSend = jest.fn();
const mockBitcoinSend = jest.fn((_session: unknown, _keys: unknown) => ({ send: mockSend }));

jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ bitcoinSend: mockBitcoinSend }),
}));

import {
  PASSKEY_LOCKED,
  PASSKEY_PAYMENT_IN_FLIGHT,
  passkeySend,
  sendAmount,
  sendPasskeyPayment,
} from '../components/home/wallet/passkey-payment';
import { FEE_RATE_TOO_HIGH, FEE_TOO_HIGH } from '../components/home/wallet/passkey-send-review';
import {
  getDeskSend,
  reserveDeskSend,
  setOpenPasskey,
  settleDeskSend,
  settleSellPayment,
  subscribeDeskSend,
  withDeskRevocation,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';

// What BitcoinSend hands to confirm(): the prepare response (with the fee rate wallet-api reports) and
// the verified PSBT summary, here with a destination and a change output.
function prepared(inputs: number[], fee: number, feeRate: number): unknown {
  return {
    prepare: { feeRate },
    summary: {
      inputs: inputs.map((amount) => ({ amount: BigInt(amount) })),
      // Two P2WPKH outputs (destination and change); only the address type is read.
      outputs: [
        { address: `bcrt1q${'d'.repeat(38)}`, amount: BigInt(1) },
        { address: `bcrt1q${'c'.repeat(38)}`, amount: BigInt(1) },
      ],
      fee: BigInt(fee),
    },
  };
}

const keys = {
  bitcoinAddress: (_account: number, index: number) => ({ address: `bcrt1qown${index}` }),
} as unknown as NonNullable<OpenPasskey['keys']>;

const session: OpenPasskey = { token: 'wallet-token', credentialId: 'cred', keys, bitcoinNetwork: 'regtest' };

describe('passkey payment', () => {
  beforeEach(() => {
    // CRA's Jest config resets mock implementations before each test.
    mockSend.mockReset();
    mockBitcoinSend.mockImplementation(() => ({ send: mockSend }));
    const pending = getDeskSend();
    if (pending?.operation) {
      if (pending.kind === 'desk') settleDeskSend(pending.session, pending.operation, undefined);
      else settleSellPayment(pending.session, pending.operation);
    }
    setOpenPasskey(undefined);
  });

  it('refuses without an unlocked passkey wallet', async () => {
    const loadFees = jest.fn();
    await expect(sendPasskeyPayment('bcrt1qdeposit', 0.001, loadFees)).rejects.toThrow(PASSKEY_LOCKED);
    setOpenPasskey({ ...session, keys: undefined });
    await expect(sendPasskeyPayment('bcrt1qdeposit', 0.001, loadFees)).rejects.toThrow(PASSKEY_LOCKED);
    await expect(passkeySend({ destination: 'x', amount: '1', feeRate: 'fast' }, async () => true)).rejects.toThrow(
      PASSKEY_LOCKED,
    );
    expect(loadFees).not.toHaveBeenCalled();
    expect(mockBitcoinSend).not.toHaveBeenCalled();
  });

  it('sends the sell quote in sats to the deposit address and accepts a fee inside the fast rate', async () => {
    setOpenPasskey(session);
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    mockSend.mockImplementation(async (_params: unknown, confirm: (prepared: unknown) => Promise<boolean>) => {
      expect(getDeskSend()).toBeUndefined();
      expect(await confirm(prepared([20000], 141, 3))).toBe(true);
      expect(getDeskSend()).toMatchObject({ kind: 'sell', session });
      return { txid: 'txid-1', prepareId: 'p', alreadySubmitted: false };
    });

    await expect(sendPasskeyPayment('bcrt1qdeposit', 0.00012345, loadFees)).resolves.toBe('txid-1');
    expect(getDeskSend()).toBeUndefined();

    expect(loadFees).toHaveBeenCalledWith('BitcoinRegtest');
    expect(mockBitcoinSend).toHaveBeenCalledWith(session, keys);
    expect(mockSend.mock.calls[0][0]).toEqual({
      addresses: ['bcrt1qown0', 'bcrt1qown1', 'bcrt1qown2', 'bcrt1qown3', 'bcrt1qown4'],
      changeAddress: 'bcrt1qown0',
      destination: 'bcrt1qdeposit',
      amount: BigInt(12345),
      feeRate: 'normal',
    });
  });

  it('refuses a sell payment whose PSBT pays above the fast rate or whose fee is out of proportion', async () => {
    setOpenPasskey(session);
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    // wallet-api reports 3 sat/vB, but the PSBT pays 1000 sats for one P2WPKH input and two P2WPKH
    // outputs: 141 vB with 72-byte signatures, so above fast × 141 = 705 sats. The fee is still inside
    // MAX_FEE_SHARE of 12345 sats.
    let sample = prepared([20000], 1000, 3);
    mockSend.mockImplementation(async (_params: unknown, confirm: (p: unknown) => Promise<boolean>) => {
      await confirm(sample);
      return { txid: 'sent' };
    });

    await expect(sendPasskeyPayment('bcrt1qdeposit', 0.00012345, loadFees)).rejects.toThrow(FEE_RATE_TOO_HIGH);
    expect(getDeskSend()).toBeUndefined();

    // 705 sats, the fast rate over the 72-byte vsize, is the most it signs.
    sample = prepared([20000], 706, 3);
    await expect(sendPasskeyPayment('bcrt1qdeposit', 0.00012345, loadFees)).rejects.toThrow(FEE_RATE_TOO_HIGH);
    sample = prepared([20000], 705, 3);
    await expect(sendPasskeyPayment('bcrt1qdeposit', 0.00012345, loadFees)).resolves.toBe('sent');

    // 141 sats is inside the fast rate, but above MAX_FEE_SHARE of a 1000-sat payment.
    sample = prepared([20000], 141, 3);
    await expect(sendPasskeyPayment('bcrt1qdeposit', '0.00001', loadFees)).rejects.toThrow(FEE_TOO_HIGH);
    expect(getDeskSend()).toBeUndefined();
  });

  it('never reserves the sell slot when the prepared payment fails the fee check', async () => {
    setOpenPasskey(session);
    const loadFees = jest.fn(async () => ({ rates: { fast: 5, normal: 3, slow: 1 } }));
    const signAndSubmit = jest.fn(async () => ({ txid: 'unexpected' }));
    mockSend.mockImplementation(async (_params: unknown, confirm: (value: unknown) => Promise<boolean>) => {
      await confirm(prepared([20000], 1000, 3));
      return signAndSubmit();
    });
    const published: ReturnType<typeof getDeskSend>[] = [];
    const unsubscribe = subscribeDeskSend(() => published.push(getDeskSend()));

    try {
      await expect(sendPasskeyPayment('bcrt1qdeposit', 0.00012345, loadFees)).rejects.toThrow(FEE_RATE_TOO_HIGH);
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
    mockSend.mockImplementation(async (_params: unknown, confirm: (value: unknown) => Promise<boolean>) => {
      expect(await confirm(prepared([20000], 141, 3))).toBe(true);
      expect(getDeskSend()).toMatchObject({ kind: 'sell', session });
      throw new Error('Submit failed');
    });

    await expect(sendPasskeyPayment('bcrt1qdeposit', 0.00012345, loadFees)).rejects.toThrow('Submit failed');
    expect(getDeskSend()).toBeUndefined();
  });

  it('refuses a sell before preparation while another payment holds the slot', async () => {
    setOpenPasskey(session);
    const operation = new Promise(() => undefined);
    expect(reserveDeskSend(session, operation, 'submitting')).toBe(true);
    const loadFees = jest.fn();

    await expect(sendPasskeyPayment('bcrt1qdeposit', 0.00012345, loadFees)).rejects.toThrow(
      PASSKEY_PAYMENT_IN_FLIGHT,
    );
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
    mockSend.mockImplementation(async (_params: unknown, confirm: (value: unknown) => Promise<boolean>) =>
      confirm(prepared([20000], 141, 3)).then(() => ({ txid: 'unexpected' })),
    );

    await expect(sendPasskeyPayment('bcrt1qdeposit', 0.00012345, loadFees)).rejects.toThrow(
      PASSKEY_PAYMENT_IN_FLIGHT,
    );
    expect(loadFees).toHaveBeenCalledTimes(1);
    expect(getDeskSend()).toBeUndefined();

    releaseRevoke();
    await expect(revocation).resolves.toBe(true);
  });

  it('signs a sell prepared at the normal rate when the normal rate equals the fast rate', async () => {
    setOpenPasskey(session);
    // Common on mainnet: normal == fast. wallet-api prices the sell at normal × 141 vB = 282 sats.
    const loadFees = jest.fn(async () => ({ rates: { fast: 2, normal: 2, slow: 1 } }));
    mockSend.mockImplementation(async (params: { feeRate: string }, confirm: (p: unknown) => Promise<boolean>) => {
      expect(params.feeRate).toBe('normal');
      expect(await confirm(prepared([20000], 2 * 141, 2))).toBe(true);
      return { txid: 'sent-normal' };
    });

    await expect(sendPasskeyPayment('bcrt1qdeposit', 0.00012345, loadFees)).resolves.toBe('sent-normal');
  });

  it('uses the discovered receive index and passes the confirm callback through', async () => {
    setOpenPasskey({ ...session, receiveIndex: 2, bitcoinNetwork: 'mainnet' });
    const confirm = jest.fn(async () => false);
    mockSend.mockResolvedValue({ txid: 'txid-2' });

    await expect(passkeySend({ destination: 'bc1qdest', amount: 'max', feeRate: 'slow' }, confirm)).resolves.toEqual({
      txid: 'txid-2',
    });

    expect(mockSend.mock.calls[0][0]).toMatchObject({
      changeAddress: 'bcrt1qown2',
      amount: 'max',
      feeRate: 'slow',
    });
    // BitcoinSend derives the blockchain from the ring; the request carries none.
    expect(mockSend.mock.calls[0][0]).not.toHaveProperty('blockchain');
    expect(mockSend.mock.calls[0][0].addresses).toHaveLength(7);
    expect(mockSend.mock.calls[0][1]).toBe(confirm);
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
});
