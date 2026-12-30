// Whether the Spark session goes on with a send that existed before the payment, read from what it asks wallet-api, and
// what leaving the payment does at each point between two of its requests.
import type { WalletApi } from '@dfx.swiss/core';
import {
  forgetSparkSendTakenUp,
  leaveSparkSend,
  notingTakenUpSends,
  sparkSendTakenUp,
} from '../components/home/wallet/passkey-spark-taken-up';

const OPEN = Object.assign(new Error('open'), { code: 'SparkInvoiceSendOpen', sendId: 'send-older' });

const create = jest.fn();
const read = jest.fn();
const cancel = jest.fn();
const api = notingTakenUpSends({
  sparkCreateSend: create,
  sparkSend: read,
  version: 'v1',
} as unknown as WalletApi);
const send = (clientRequestId: string) => api.sparkCreateSend({ clientRequestId } as never, 'wallet-token');

// The payment `request-1`, for which wallet-api named the older send, and that send was read.
async function olderRead(): Promise<void> {
  create.mockRejectedValueOnce(OPEN);
  await expect(send('request-1')).rejects.toBe(OPEN);
  read.mockResolvedValueOnce({ id: 'send-older' });
  await api.sparkSend('send-older', 'wallet-token');
}

afterEach(() => {
  create.mockReset();
  read.mockReset();
  cancel.mockReset();
  forgetSparkSendTakenUp();
});

describe('the older send a payment may go on with', () => {
  it('is known once the session read the send wallet-api named, and requests, answers and errors pass through', async () => {
    create.mockRejectedValueOnce(OPEN);
    await expect(send('request-1')).rejects.toBe(OPEN);
    expect(create).toHaveBeenCalledWith({ clientRequestId: 'request-1' }, 'wallet-token');
    expect(sparkSendTakenUp()).toBe(false);

    const older = { id: 'send-older' };
    read.mockResolvedValueOnce(older);
    const signal = new AbortController().signal;
    const query = { waitSeconds: 20 } as never;
    await expect(api.sparkSend('send-older', 'wallet-token', query, signal)).resolves.toBe(older);
    expect(read).toHaveBeenCalledWith('send-older', 'wallet-token', query, signal);
    expect(sparkSendTakenUp()).toBe(true);
  });

  it('is known before the session gets the answer of that read', async () => {
    create.mockRejectedValueOnce(OPEN);
    await expect(send('request-1')).rejects.toBe(OPEN);
    read.mockResolvedValueOnce({ id: 'send-older' });
    let seen: boolean | undefined;
    await api.sparkSend('send-older').then(() => (seen = sparkSendTakenUp()));
    expect(seen).toBe(true);
  });

  it('is none for a created send, another error, an answer that names no send, another send and a failed read', async () => {
    read.mockResolvedValue({});
    const created = { id: 'send-1' };
    create.mockResolvedValueOnce(created);
    await expect(send('request-1')).resolves.toBe(created);
    await api.sparkSend('send-1');
    expect(sparkSendTakenUp()).toBe(false);

    const refused = Object.assign(new Error('refused'), { code: 'SparkInvoiceExpired', sendId: 'send-older' });
    const unnamed = Object.assign(new Error('open'), { code: 'SparkInvoiceSendOpen' });
    for (const error of [refused, unnamed]) {
      create.mockRejectedValueOnce(error);
      await expect(send('request-2')).rejects.toBe(error);
      await api.sparkSend('send-older');
      expect(sparkSendTakenUp()).toBe(false);
    }

    create.mockRejectedValueOnce(OPEN);
    await expect(send('request-3')).rejects.toBe(OPEN);
    await api.sparkSend('send-other');
    const lost = new Error('lost');
    read.mockRejectedValueOnce(lost);
    await expect(api.sparkSend('send-older')).rejects.toBe(lost);
    expect(sparkSendTakenUp()).toBe(false);
  });

  it('is none once the payment is posted again, and a late answer to the create before changes nothing', async () => {
    await olderRead();
    create.mockResolvedValueOnce({ id: 'send-1' });
    await send('request-1');
    expect(sparkSendTakenUp()).toBe(false);

    let answer: (error: unknown) => void = () => undefined;
    create.mockReturnValueOnce(new Promise((_resolve, reject) => (answer = reject)));
    create.mockResolvedValueOnce({ id: 'send-2' });
    const before = send('request-2');
    await send('request-2');
    answer(OPEN);
    await expect(before).rejects.toBe(OPEN);
    read.mockResolvedValueOnce({ id: 'send-older' });
    await api.sparkSend('send-older');
    expect(sparkSendTakenUp()).toBe(false);
  });

  it('leaves everything else of the wallet api as it is', () => {
    expect((api as unknown as { version: string }).version).toBe('v1');
  });
});

describe('leaving the payment', () => {
  it('cancels it at once before anything was asked, while the create or the read is unanswered, and once it has a send of its own', async () => {
    leaveSparkSend(cancel);
    expect(cancel).toHaveBeenCalledTimes(1);

    let answer: (error: unknown) => void = () => undefined;
    create.mockReturnValueOnce(new Promise((_resolve, reject) => (answer = reject)));
    const asked = send('request-1');
    leaveSparkSend(cancel);
    expect(cancel).toHaveBeenCalledTimes(2);

    answer(OPEN);
    await expect(asked).rejects.toBe(OPEN);
    read.mockReturnValueOnce(new Promise(() => undefined));
    void api.sparkSend('send-older');
    leaveSparkSend(cancel);
    expect(cancel).toHaveBeenCalledTimes(3);

    create.mockResolvedValueOnce({ id: 'send-1' });
    await send('request-1');
    leaveSparkSend(cancel);
    expect(cancel).toHaveBeenCalledTimes(4);
  });

  it('cancels nothing once the older send was read, until the session posts the payment again: then it is not created', async () => {
    await olderRead();
    leaveSparkSend(cancel);
    expect(cancel).not.toHaveBeenCalled();

    await expect(send('request-1')).rejects.toThrow('The payment was left before it was created');
    expect(cancel).toHaveBeenCalledTimes(1);
    // Only the first create reached wallet-api.
    expect(create).toHaveBeenCalledTimes(1);

    // The wish is used up.
    create.mockResolvedValueOnce({ id: 'send-1' });
    await expect(send('request-1')).resolves.toEqual({ id: 'send-1' });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('keeps no wish for a payment continued from the unfinished ones, which has its own request id', async () => {
    await olderRead();
    leaveSparkSend(cancel);
    create.mockResolvedValue({ id: 'send-older' });
    await expect(send('request-older')).resolves.toEqual({ id: 'send-older' });
    await send('request-1');
    expect(cancel).not.toHaveBeenCalled();
  });

  it('keeps no wish once a payment is started anew or the session ended', async () => {
    await olderRead();
    leaveSparkSend(cancel);
    forgetSparkSendTakenUp();
    expect(sparkSendTakenUp()).toBe(false);
    create.mockResolvedValueOnce({ id: 'send-1' });
    await expect(send('request-1')).resolves.toEqual({ id: 'send-1' });
    expect(cancel).not.toHaveBeenCalled();
  });

  it('forgets an older send that is named or read only after that', async () => {
    let answer: (error: unknown) => void = () => undefined;
    create.mockReturnValueOnce(new Promise((_resolve, reject) => (answer = reject)));
    const late = send('request-1');
    forgetSparkSendTakenUp();
    answer(OPEN);
    await expect(late).rejects.toBe(OPEN);
    read.mockResolvedValueOnce({ id: 'send-older' });
    await api.sparkSend('send-older');
    expect(sparkSendTakenUp()).toBe(false);
  });
});
