// One payment of a device account on the send of the wallet client: the package's BitcoinSend is replaced by a stand-in
// that answers and refuses as the package does, so these cases are the page's own steps around it. The refusal typed on
// a BitBox02 is such a stand-in too: the published simulator confirms every screen, so it cannot decline one
// (docs/own-key-wallets.md, proof 6).
const mockReview = jest.fn();
jest.mock('../components/home/wallet/passkey-send-review', () => ({
  sendReview: (...args: unknown[]) => mockReview(...args),
}));

import type { HardwareWalletEntry } from '../components/home/wallet/passkey-hardware-api';
import {
  outcomeFromDevice,
  resubmitFromDevice,
  sendFromDevice,
} from '../components/home/wallet/passkey-hardware-payment';
import type { SendInput, SendReview } from '../components/home/wallet/passkey-transfer';
import type { DeviceSend } from '../components/home/wallet/wallet-client';
import { DEVICE_ERROR_TEXT, DeviceTransportError } from '../hardware/device-transport';

const WALLET = { id: 'w1' } as HardwareWalletEntry;
const INPUT: SendInput = { destination: 'bcrt1qto', amount: '15000', feeRate: 'normal' };
const REVIEW: SendReview = { destination: 'bcrt1qto', amount: 15000, fee: 141, feeRate: 1, change: 84859 };
const PREPARED = {
  prepare: { prepareId: 'prep-1', fiat: { source: 'x', chf: { amount: '10.00', fee: '0.09' } } },
  summary: { outputs: [{ address: 'bcrt1qto' }, { address: 'bcrt1qchange', change: true }] },
};
const SIGNED = { txHex: '00' };
const SENT = { txid: 'a'.repeat(64) };

function coded(code: string, extra: object = {}): Error {
  return Object.assign(new Error(code), { code, ...extra });
}
const declined = (cause: unknown) => coded('confirmation-failed', { prepared: PREPARED, signed: SIGNED, cause });

const sender = {
  send: jest.fn(),
  confirmAndSubmit: jest.fn(),
  cancel: jest.fn(),
  submit: jest.fn(),
  outcome: jest.fn(),
};
let ending = new AbortController();
const device = (): DeviceSend =>
  ({ sender, ended: ending.signal, end: jest.fn(), release: jest.fn() }) as unknown as DeviceSend;
const confirm = jest.fn();
const again = jest.fn();

async function failure(promise: Promise<unknown>): Promise<Error & { code?: string }> {
  return promise.then(
    () => {
      throw new Error('no failure');
    },
    (error) => error,
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  ending = new AbortController();
  mockReview.mockReturnValue(REVIEW);
  confirm.mockResolvedValue(true);
  sender.cancel.mockResolvedValue(undefined);
  sender.send.mockImplementation(async (_params, review) => {
    if (!(await review(PREPARED))) throw coded('send-cancelled');
    return SENT;
  });
});

describe('a payment of a device account', () => {
  it('prepares from the coins of that wallet and shows the verified payment with its change', async () => {
    await expect(sendFromDevice(device(), WALLET, INPUT, confirm, again, false)).resolves.toBe(SENT);
    expect(sender.send).toHaveBeenCalledWith(
      { wallet: WALLET, destination: 'bcrt1qto', amount: 15000n, includeUnconfirmed: true, feeRate: 'normal' },
      expect.any(Function),
    );
    expect(mockReview).toHaveBeenCalledWith(PREPARED, { ...INPUT, changeAddress: 'bcrt1qchange' });
    expect(confirm).toHaveBeenCalledWith(REVIEW);
    expect(again).not.toHaveBeenCalled();
  });

  it.each([
    ['a custom rate', { custom: 1.5 }, 1.5],
    ['the Ultra rate', { ultra: 12 }, 12],
  ])('hands on %s as a rate in sat/vB', async (_name, feeRate, rate) => {
    await sendFromDevice(device(), WALLET, { ...INPUT, amount: 'max', feeRate }, confirm, again, false);
    expect(sender.send.mock.calls[0][0]).toEqual({
      wallet: WALLET,
      destination: 'bcrt1qto',
      amount: 'max',
      includeUnconfirmed: true,
      feeRateSatPerVb: rate,
    });
  });

  it('names no change address for a payment without change, and adds the fiat values where the page shows them', async () => {
    const whole = { ...PREPARED, summary: { outputs: [{ address: 'bcrt1qto' }] } };
    sender.send.mockImplementationOnce(async (_params, review) => {
      await review(whole);
      return SENT;
    });
    await sendFromDevice(device(), WALLET, INPUT, confirm, again, true);
    expect(mockReview).toHaveBeenCalledWith(whole, { ...INPUT, changeAddress: '' });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ ...REVIEW, fiat: expect.any(Object) }));
  });

  it('keeps the refusal of wallet-api and of the package', async () => {
    const refusal = coded('InsufficientFunds');
    sender.send.mockRejectedValueOnce(refusal);
    expect(await failure(sendFromDevice(device(), WALLET, INPUT, confirm, again, false))).toBe(refusal);
    confirm.mockResolvedValueOnce(false);
    expect((await failure(sendFromDevice(device(), WALLET, INPUT, confirm, again, false))).code).toBe('send-cancelled');
    expect(again).not.toHaveBeenCalled();
  });

  it('says that nothing was signed when the visitor declines on the BitBox02', async () => {
    sender.send.mockRejectedValueOnce(coded('hardware-cancelled', { device: 'bitbox02' }));
    const error = await failure(sendFromDevice(device(), WALLET, INPUT, confirm, again, false));
    expect(error.message).toBe('You declined on the BitBox02. Nothing was signed or stored.');
    expect(error.code).toBeUndefined();
  });

  it('says why the device did not sign', async () => {
    sender.send.mockRejectedValueOnce(coded('hardware-device-error'));
    const error = await failure(sendFromDevice(device(), WALLET, INPUT, confirm, again, false));
    expect(error.message).toBe(DEVICE_ERROR_TEXT.failed);
  });

  // The page asks a device that was unplugged meanwhile nothing: its own error names no code of the package.
  it.each(['failed', 'busy'] as const)('says so when the connection of the device is gone (%s)', async (code) => {
    sender.send.mockRejectedValueOnce(new DeviceTransportError(code, 'The bitbox02 was closed'));
    const error = await failure(sendFromDevice(device(), WALLET, INPUT, confirm, again, false));
    expect(error.message).toBe(DEVICE_ERROR_TEXT[code]);
    expect(error.code).toBeUndefined();
  });

  // The device took longer than the confirmation lives, or wallet-api refused it: the signed payment is kept and its
  // confirmation asked again, as often as the visitor wants.
  it('asks again for the confirmation of a signed payment and submits the same one', async () => {
    const first = coded('declined-1');
    const second = coded('declined-2');
    sender.send.mockRejectedValueOnce(declined(first));
    sender.confirmAndSubmit.mockRejectedValueOnce(declined(second)).mockResolvedValueOnce(SENT);
    again.mockResolvedValue(true);
    await expect(sendFromDevice(device(), WALLET, INPUT, confirm, again, false)).resolves.toBe(SENT);
    expect(again.mock.calls).toEqual([[first], [second]]);
    expect(sender.confirmAndSubmit.mock.calls).toEqual([
      [PREPARED, SIGNED],
      [PREPARED, SIGNED],
    ]);
    expect(sender.send).toHaveBeenCalledTimes(1);
    expect(sender.cancel).not.toHaveBeenCalled();
  });

  it('ends with the reason when the submit after a second confirmation is refused', async () => {
    const refused = coded('submit-refused');
    sender.send.mockRejectedValueOnce(declined(coded('x')));
    sender.confirmAndSubmit.mockRejectedValueOnce(refused);
    again.mockResolvedValue(true);
    expect(await failure(sendFromDevice(device(), WALLET, INPUT, confirm, again, false))).toBe(refused);
  });

  // The error of the passkey gate, and wallet-api's own answer that the gate of an e-mail session hands on.
  it.each([
    ['the passkey', () => coded('PrepareExpired')],
    ['the passkey (wallet-api removed it)', () => coded('PrepareNotFound')],
    ['the password', () => coded('PrepareExpired', { statusCode: 410 })],
  ])('ends without another question when the payment ended before %s confirmed it again', async (_name, make) => {
    const ended = make();
    sender.send.mockRejectedValueOnce(declined(coded('x')));
    sender.confirmAndSubmit.mockRejectedValueOnce(declined(ended));
    again.mockResolvedValue(true);
    expect(await failure(sendFromDevice(device(), WALLET, INPUT, confirm, again, false))).toBe(ended);
    expect(again).toHaveBeenCalledTimes(1);
    expect(sender.confirmAndSubmit).toHaveBeenCalledTimes(1);
    expect(sender.cancel).not.toHaveBeenCalled();
  });

  it.each([
    ['wallet-api answers', () => undefined],
    ['wallet-api does not answer', () => sender.cancel.mockRejectedValueOnce(new Error('network'))],
  ])('releases the signed payment when the visitor gives it up (%s)', async (_name, prepare) => {
    prepare();
    sender.send.mockRejectedValueOnce(declined(coded('x')));
    again.mockResolvedValue(false);
    const error = await failure(sendFromDevice(device(), WALLET, INPUT, confirm, again, false));
    expect(error.code).toBe('send-cancelled');
    expect(sender.cancel).toHaveBeenCalledWith('prep-1');
    expect(sender.confirmAndSubmit).not.toHaveBeenCalled();
  });

  it('drops the signed payment when the wallet is locked while its confirmation waits', async () => {
    sender.send.mockRejectedValueOnce(declined(coded('x')));
    again.mockImplementationOnce(() => {
      setTimeout(() => ending.abort(), 0);
      return new Promise(() => undefined);
    });
    expect((await failure(sendFromDevice(device(), WALLET, INPUT, confirm, again, false))).code).toBe(
      'sign-check-refused',
    );
    expect(sender.confirmAndSubmit).not.toHaveBeenCalled();
  });

  it('drops the signed payment when the wallet was locked before its confirmation could be asked', async () => {
    ending.abort();
    sender.send.mockRejectedValueOnce(declined(coded('x')));
    again.mockResolvedValue(true);
    expect((await failure(sendFromDevice(device(), WALLET, INPUT, confirm, again, false))).code).toBe(
      'sign-check-refused',
    );
    expect(sender.confirmAndSubmit).not.toHaveBeenCalled();
  });

  // The node refused the transaction, or wallet-api had no answer for a day: a block can still hold it.
  describe.each(['BroadcastRejected', 'BroadcastFailed'])('after %s', (code) => {
    const refusal = { code, userMessage: 'Refused.', retryable: false };
    const open = { code: 'submit-unknown', prepared: PREPARED, signed: SIGNED, confirmation: 'confirmation' };
    it.each([
      ['with its refusal', { refusal }],
      ['with its cause alone', { cause: coded(code) }],
    ])('leaves the outcome of the submit open, %s', async (_name, extra) => {
      const refused = coded('submit-refused', {
        prepared: PREPARED,
        signed: SIGNED,
        confirmation: 'confirmation',
        ...extra,
      });
      sender.send.mockRejectedValueOnce(refused);
      const first = await failure(sendFromDevice(device(), WALLET, INPUT, confirm, again, false));
      expect(first).toMatchObject(open);
      expect(first).not.toHaveProperty('refusal');
      sender.submit.mockRejectedValueOnce(refused);
      expect(await failure(resubmitFromDevice(device(), first))).toMatchObject(open);
    });
  });

  // The device answers before the submit (claimPayment): the stand-in hands its refusal on as the send does.
  describe('that may have been sent and whose record', () => {
    const kept = coded('submit-unknown', { prepared: PREPARED, signed: SIGNED });
    const gone = () => sender.submit.mockRejectedValueOnce(coded('payment-record-gone'));

    it('is gone counts as sent when wallet-api has it', async () => {
      gone();
      sender.outcome.mockResolvedValueOnce({ ...SENT, status: 'broadcast' });
      await expect(resubmitFromDevice(device(), kept)).resolves.toEqual({
        ...SENT,
        status: 'broadcast',
        alreadySubmitted: true,
      });
      expect(sender.outcome).toHaveBeenCalledWith('prep-1');
      expect(sender.submit).toHaveBeenCalledTimes(1);
    });

    it('is gone is over when wallet-api never took it', async () => {
      gone();
      sender.outcome.mockRejectedValueOnce(coded('PaymentNotSubmitted'));
      expect(await failure(resubmitFromDevice(device(), kept))).toMatchObject({
        code: 'submit-refused',
        refusal: { code: 'PaymentNotSubmitted', retryable: false },
      });
    });

    it('is gone stays open while wallet-api does not answer', async () => {
      gone();
      sender.outcome.mockRejectedValueOnce(new Error('network'));
      expect(await failure(resubmitFromDevice(device(), kept))).toBe(kept);
    });

    it('cannot be read stays as it was, and wallet-api is asked nothing', async () => {
      sender.submit.mockRejectedValueOnce(coded('payment-record-unavailable'));
      expect(await failure(resubmitFromDevice(device(), kept))).toBe(kept);
      expect(sender.outcome).not.toHaveBeenCalled();
    });
  });

  it('is asked for its outcome without a submit, and stays open where a block can still turn the answer', async () => {
    const kept = coded('submit-unknown', { prepared: PREPARED, signed: SIGNED });
    sender.outcome.mockResolvedValueOnce({ ...SENT, status: 'queued' });
    await expect(outcomeFromDevice(device(), kept)).resolves.toMatchObject({ ...SENT, status: 'queued' });
    sender.outcome.mockRejectedValueOnce(coded('BroadcastRejected'));
    expect(await failure(outcomeFromDevice(device(), kept))).toMatchObject({ code: 'submit-unknown' });
    sender.outcome.mockRejectedValueOnce(new Error('network'));
    expect(await failure(outcomeFromDevice(device(), kept))).toBe(kept);
    expect(sender.submit).not.toHaveBeenCalled();
  });

  it('submits the same signed payment on Try again, never a new one', async () => {
    sender.submit.mockResolvedValueOnce(SENT);
    const kept = coded('submit-refused', { prepared: PREPARED, signed: SIGNED });
    await expect(resubmitFromDevice(device(), kept)).resolves.toBe(SENT);
    expect(sender.submit).toHaveBeenCalledWith(PREPARED, SIGNED, { outcomeUnknown: false });
    expect(sender.send).not.toHaveBeenCalled();
  });
});
