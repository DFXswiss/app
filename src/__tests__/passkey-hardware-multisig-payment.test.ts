// One payment of a 2-of-3 wallet on the send of the wallet client: the package's MultisigSend is replaced by a stand-in
// that answers and refuses as the package does.
import { PASSKEY_ERROR_PAYMENT_NOT_ENTERED } from '../components/home/wallet/passkey-error-text';
import { THREE_DEVICES, accountView, coded, listed } from '../test-utils/multisig';
import {
  keySetReview,
  openPayments,
  type KeySetSend,
  type KeySetSubmitFailure,
  type PreparedKeySetPayment,
  resubmitKeySet,
  sendFromKeySet,
  sentStatusOf,
} from '../components/home/wallet/passkey-hardware-multisig-payment';
import { DEVICE_ERROR_TEXT } from '../hardware/device-transport';

const TXID = 'a'.repeat(64);
const SET = listed(THREE_DEVICES);
const PREPARED = {
  prepare: { preparedId: 'prep-1', txid: TXID, destination: 'bc1qto', amount: 15000, change: 84500 },
  summary: { fee: 450n },
  vsize: { min: 180, max: 181 },
} as unknown as PreparedKeySetPayment;
const SIGNED = { psbt: 'cHNidP8=' };
const INPUT = { destination: 'bc1qto', amount: '15000', feeRate: 'normal' } as const;
const SENT = { txid: TXID };

const sender = { send: jest.fn(), confirmAndSubmit: jest.fn(), cancel: jest.fn(), submit: jest.fn() };
let ending = new AbortController();
const send = {
  sender,
  get ended() {
    return ending.signal;
  },
} as unknown as KeySetSend;
const confirm = jest.fn();
const signers = jest.fn();
const again = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  ending = new AbortController();
  sender.cancel.mockResolvedValue(undefined);
});

describe('a payment of a 2-of-3 wallet', () => {
  it('shows recipient, amount, fee, rate and change of the checked payment', () => {
    expect(keySetReview(PREPARED)).toEqual({
      destination: 'bc1qto',
      amount: '15000',
      fee: '450',
      feeRate: '2.5',
      change: '84500',
    });
  });

  it('releases a payment also when wallet-api does not answer', async () => {
    sender.send.mockRejectedValue(
      coded('confirmation-failed', { prepared: PREPARED, signed: SIGNED, cause: coded('x') }),
    );
    sender.cancel.mockRejectedValue(new Error('network'));
    again.mockResolvedValue(false);
    await expect(sendFromKeySet(send, SET, INPUT, confirm, signers, again)).rejects.toMatchObject({
      code: 'send-cancelled',
    });
  });

  it('is prepared from the wallet as listed now, with the rate the visitor chose', async () => {
    sender.send.mockResolvedValue(SENT);
    await expect(sendFromKeySet(send, SET, INPUT, confirm, signers, again)).resolves.toBe(SENT);
    expect(sender.send).toHaveBeenCalledWith(
      { wallet: SET, destination: 'bc1qto', amount: 15000n, feeRate: 'normal' },
      confirm,
      signers,
    );
    await sendFromKeySet(send, SET, { ...INPUT, amount: 'max', feeRate: { custom: 1.5 } }, confirm, signers, again);
    await sendFromKeySet(send, SET, { ...INPUT, feeRate: { ultra: 12 } }, confirm, signers, again);
    expect(sender.send.mock.calls[2][0]).toMatchObject({ feeRateSatPerVb: 12 });
    expect(sender.send.mock.calls[1][0]).toEqual({
      wallet: SET,
      destination: 'bc1qto',
      amount: 'max',
      feeRateSatPerVb: 1.5,
    });
  });

  it('asks for a second confirmation with the same signatures, and releases the payment when it is declined', async () => {
    const refused = coded('TransactionConfirmationInvalid');
    const kept = () => coded('confirmation-failed', { prepared: PREPARED, signed: SIGNED, cause: refused });
    sender.send.mockRejectedValue(kept());
    sender.confirmAndSubmit.mockResolvedValue(SENT);
    again.mockResolvedValueOnce(true);
    await expect(sendFromKeySet(send, SET, INPUT, confirm, signers, again)).resolves.toBe(SENT);
    expect(again).toHaveBeenCalledWith(refused);
    expect(sender.confirmAndSubmit).toHaveBeenCalledWith(PREPARED, SIGNED);

    again.mockResolvedValueOnce(false);
    await expect(sendFromKeySet(send, SET, INPUT, confirm, signers, again)).rejects.toMatchObject({
      code: 'send-cancelled',
    });
    expect(sender.cancel).toHaveBeenCalledWith('prep-1');
  });

  it.each(['PrepareExpired', 'PrepareNotFound'])(
    'ends with %s of wallet-api, without another question',
    async (code) => {
      const expired = coded(code);
      sender.send.mockRejectedValue(
        coded('confirmation-failed', { prepared: PREPARED, signed: SIGNED, cause: expired }),
      );
      await expect(sendFromKeySet(send, SET, INPUT, confirm, signers, again)).rejects.toBe(expired);
      expect(again).not.toHaveBeenCalled();
      expect(sender.cancel).not.toHaveBeenCalled();
    },
  );

  // The signed payment is kept in this tab only: a lock drops it at once, also while the page asks.
  it.each([
    ['before the page asks', () => ending.abort()],
    ['while the page asks', () => void Promise.resolve().then(() => ending.abort())],
  ])('ends with the lock %s for the confirmation again', async (_name, lock) => {
    sender.send.mockRejectedValue(
      coded('confirmation-failed', { prepared: PREPARED, signed: SIGNED, cause: coded('x') }),
    );
    again.mockImplementation(() => {
      lock();
      return new Promise(() => undefined);
    });
    await expect(sendFromKeySet(send, SET, INPUT, confirm, signers, again)).rejects.toMatchObject({
      code: 'sign-check-refused',
    });
    expect(sender.confirmAndSubmit).not.toHaveBeenCalled();
  });

  it('asks for no confirmation again when it ended in the moment of the answer', async () => {
    sender.send.mockRejectedValue(
      coded('confirmation-failed', { prepared: PREPARED, signed: SIGNED, cause: coded('x') }),
    );
    again.mockImplementation(() => {
      // After the answer was taken, before the send goes on with it.
      void Promise.resolve()
        .then(() => undefined)
        .then(() => ending.abort());
      return Promise.resolve(true);
    });
    await expect(sendFromKeySet(send, SET, INPUT, confirm, signers, again)).rejects.toMatchObject({
      code: 'sign-check-refused',
    });
    expect(sender.confirmAndSubmit).not.toHaveBeenCalled();
  });

  it.each([
    ['a prepared payment that is not the entered one', 'prepare-mismatch', PASSKEY_ERROR_PAYMENT_NOT_ENTERED],
    ['a device that failed before the first signature', 'hardware-device-error', DEVICE_ERROR_TEXT.failed],
  ])('says the sentence of %s', async (_name, code, message) => {
    sender.send.mockRejectedValue(coded(code));
    await expect(sendFromKeySet(send, SET, INPUT, confirm, signers, again)).rejects.toEqual(new Error(message));
  });

  it('keeps every other error, and names a device of another wallet', async () => {
    const refusal = coded('InsufficientFunds');
    sender.send.mockRejectedValueOnce(refusal);
    await expect(sendFromKeySet(send, SET, INPUT, confirm, signers, again)).rejects.toBe(refusal);
    const plain = new Error('no code');
    sender.send.mockRejectedValueOnce(plain);
    await expect(sendFromKeySet(send, SET, INPUT, confirm, signers, again)).rejects.toBe(plain);
    sender.send.mockRejectedValueOnce(coded('hardware-account-mismatch'));
    await expect(sendFromKeySet(send, SET, INPUT, confirm, signers, again)).rejects.toMatchObject({
      code: 'multisig-signer-unknown',
    });
  });
});

describe('the payments of a wallet that can still confirm', () => {
  it('are those the network refused or wallet-api gave up, and no other', () => {
    const rows = ['queued', 'broadcast', 'confirmed', 'rejected', 'failed', 'replaced'].map((status, index) => ({
      txid: String(index),
      status,
    }));
    const open = openPayments(listed(THREE_DEVICES, { outgoing: rows } as never));
    expect(open.map(({ status }) => status)).toEqual(['rejected', 'failed']);
    expect(openPayments(SET)).toEqual([]);
  });
});

describe('the status of a payment that was sent', () => {
  it.each([
    ['the account does not list yet', {}, 'Waiting for confirmation'],
    ['is on its way', { outgoing: [{ txid: TXID, status: 'broadcast' }] }, 'Waiting for confirmation'],
    ['is in the history without a block', { history: [{ txid: TXID, confirmed: false }] }, 'Waiting for confirmation'],
    ['is in a block', { history: [{ txid: TXID, confirmed: true }] }, 'Confirmed'],
    ['wallet-api lists as confirmed', { outgoing: [{ txid: TXID, status: 'confirmed' }] }, 'Confirmed'],
    ['was refused', { outgoing: [{ txid: TXID, status: 'rejected' }] }, 'Outcome open'],
    ['was not sent', { outgoing: [{ txid: TXID, status: 'failed' }] }, 'Outcome open'],
    ['was replaced', { outgoing: [{ txid: TXID, status: 'replaced' }] }, 'Cancelled'],
    ['stands beside another one', { history: [{ txid: 'b', confirmed: true }] }, 'Waiting for confirmation'],
  ])('of one that %s', (_name, patch, status) => {
    expect(sentStatusOf(listed(THREE_DEVICES, patch as never), TXID)).toBe(status);
  });
});

describe('Try again of a payment whose submit failed', () => {
  const failure = (code: string, extra: object = {}) =>
    coded(code, { prepared: PREPARED, signed: SIGNED, ...extra }) as unknown as KeySetSubmitFailure;
  const load = jest.fn();
  const mayGoOn = jest.fn();
  beforeEach(() => mayGoOn.mockReturnValue(true));

  it.each([
    ['submit-unknown', true, 'repeat'],
    ['submit-refused', false, 'authorize'],
  ])('submits the same signed payment after %s, as long as it may', async (code, outcomeUnknown, step) => {
    sender.submit.mockResolvedValue(SENT);
    const confirmation = { challengeId: 'c' } as never;
    const failed = failure(code, { confirmation });
    await expect(resubmitKeySet(send, 'set-1', failed, load, mayGoOn)).resolves.toBe(SENT);
    expect(sender.submit).toHaveBeenCalledWith(PREPARED, SIGNED, { outcomeUnknown, confirmation });
    expect(load).not.toHaveBeenCalled();
    expect(mayGoOn).toHaveBeenCalledWith(step);

    mayGoOn.mockReturnValue(false);
    await expect(resubmitKeySet(send, 'set-1', failed, load, mayGoOn)).rejects.toBe(failed);
    expect(sender.submit).toHaveBeenCalledTimes(1);
  });

  // The lost submit used the confirmation up, so wallet-api refuses it on the next one: the account says what happened.
  describe('when wallet-api refused the confirmation of the lost submit', () => {
    const lost = failure('submit-unknown', { refusal: { code: 'TransactionConfirmationInvalid' } });
    const HELD = [{ preparedId: 'prep-1' }] as never;

    it.each([
      ['on its way', { outgoing: [{ txid: TXID }] }],
      ['in the history', { history: [{ txid: TXID }] }],
    ])('counts it as sent when the account lists it %s', async (_name, patch) => {
      load.mockResolvedValue(accountView([listed(THREE_DEVICES, patch as never)]));
      await expect(resubmitKeySet(send, 'set-1', lost, load, mayGoOn)).resolves.toEqual({
        txid: TXID,
        alreadySubmitted: true,
      });
      expect(sender.submit).not.toHaveBeenCalled();
    });

    it('asks for its confirmation once more while it is still prepared', async () => {
      load.mockResolvedValue(accountView([listed(THREE_DEVICES, { prepared: [{ preparedId: 'prep-1' }] as never })]));
      sender.confirmAndSubmit.mockResolvedValue(SENT);
      await expect(resubmitKeySet(send, 'set-1', lost, load, mayGoOn)).resolves.toBe(SENT);
      expect(sender.confirmAndSubmit).toHaveBeenCalledWith(PREPARED, SIGNED);
      expect(mayGoOn.mock.calls).toEqual([['authorize']]);
    });

    it('asks for no confirmation when it may go on no longer once the account has answered', async () => {
      load.mockImplementation(async () => {
        mayGoOn.mockReturnValue(false);
        return accountView([listed(THREE_DEVICES, { prepared: [{ preparedId: 'prep-1' }] as never })]);
      });
      await expect(resubmitKeySet(send, 'set-1', lost, load, mayGoOn)).rejects.toBe(lost);
      expect(sender.confirmAndSubmit).not.toHaveBeenCalled();
      expect(sender.submit).not.toHaveBeenCalled();
    });

    it.each([
      ['the account lists it nowhere', () => load.mockResolvedValue(accountView([listed(THREE_DEVICES)]))],
      ...['rejected', 'failed', 'replaced'].map((status): [string, () => void] => [
        `the account lists it as ${status}`,
        () => {
          const outgoing = [{ txid: TXID, status }] as never;
          load.mockResolvedValue(accountView([listed(THREE_DEVICES, { outgoing })]));
        },
      ]),
      [
        'an older answer names no prepared one',
        () => load.mockResolvedValue(accountView([{ ...SET, prepared: undefined }])),
      ],
      ['the account does not answer', () => load.mockRejectedValue(new Error('network'))],
      // The answer of the retry itself is what counts, whatever the page has drawn of it by then: `mayGoOn` still says yes.
      ...(
        [
          [
            'offers own-key wallets no longer',
            accountView([listed(THREE_DEVICES, { prepared: HELD })], { ownKeys: false }),
          ],
          ['names the wallet as not bound', accountView([listed(THREE_DEVICES, { prepared: HELD, bound: false })])],
          [
            'lists the payment on another wallet only',
            accountView([listed(THREE_DEVICES, { id: 'set-2', prepared: HELD })]),
          ],
          [
            'lists the wallet without the payment, which another wallet holds',
            accountView([listed(THREE_DEVICES), listed(THREE_DEVICES, { id: 'set-2', prepared: HELD })]),
          ],
        ] as const
      ).map(([name, answer]): [string, () => void] => [`the answer ${name}`, () => load.mockResolvedValue(answer)]),
    ])('keeps the outcome unknown when %s', async (_name, prepare) => {
      prepare();
      await expect(resubmitKeySet(send, 'set-1', lost, load, mayGoOn)).rejects.toBe(lost);
      expect(sender.submit).not.toHaveBeenCalled();
      expect(sender.confirmAndSubmit).not.toHaveBeenCalled();
    });
  });
});
