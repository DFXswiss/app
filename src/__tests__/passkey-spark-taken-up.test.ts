// Whether the Spark session goes on with a send that existed before the payment, read from what it asks wallet-api.
import type { WalletApi } from '@dfx.swiss/core';
import {
  forgetSparkSendTakenUp,
  notingTakenUpSends,
  sparkSendTakenUp,
} from '../components/home/wallet/passkey-spark-taken-up';

const OPEN = Object.assign(new Error('open'), { code: 'SparkInvoiceSendOpen', sendId: 'send-older' });

const create = jest.fn();
const renew = jest.fn();
const api = notingTakenUpSends({
  sparkCreateSend: create,
  sparkRenewSend: renew,
  version: 'v1',
} as unknown as WalletApi);
const send = (clientRequestId: string) => api.sparkCreateSend({ clientRequestId } as never, 'wallet-token');

afterEach(() => {
  create.mockReset();
  renew.mockReset();
  forgetSparkSendTakenUp();
});

describe('the older send a payment goes on with', () => {
  it('is taken up once the session renews the send wallet-api named, and the error passes through', async () => {
    create.mockRejectedValue(OPEN);
    await expect(send('request-1')).rejects.toBe(OPEN);
    expect(create).toHaveBeenCalledWith({ clientRequestId: 'request-1' }, 'wallet-token');
    // Named only: the session may still wait for its close and create a send of its own.
    expect(sparkSendTakenUp(undefined)).toBe(false);

    const renewed = { id: 'send-older' };
    renew.mockResolvedValue(renewed);
    await expect(api.sparkRenewSend('send-older', 'wallet-token')).resolves.toBe(renewed);
    expect(renew).toHaveBeenCalledWith('send-older', 'wallet-token');
    expect(sparkSendTakenUp(undefined)).toBe(true);
  });

  it('is taken up from the moment its renewal is asked, before the answer', async () => {
    create.mockRejectedValue(OPEN);
    await expect(send('request-1')).rejects.toBe(OPEN);
    renew.mockReturnValue(new Promise(() => undefined));
    void api.sparkRenewSend('send-older');
    expect(sparkSendTakenUp(undefined)).toBe(true);
  });

  it('is taken up without a renewal once the session reports its id', async () => {
    create.mockRejectedValue(OPEN);
    await expect(send('request-1')).rejects.toBe(OPEN);
    expect(sparkSendTakenUp('send-older')).toBe(true);
    expect(sparkSendTakenUp('send-new')).toBe(false);
  });

  it('is none for a created send, also a renewed one, for another error and for an answer that names no send', async () => {
    const created = { id: 'send-1' };
    create.mockResolvedValueOnce(created);
    await expect(send('request-1')).resolves.toBe(created);
    void api.sparkRenewSend('send-1');
    expect(sparkSendTakenUp('send-1')).toBe(false);

    const refused = Object.assign(new Error('refused'), { code: 'SparkInvoiceExpired', sendId: 'send-older' });
    create.mockRejectedValueOnce(refused);
    await expect(send('request-2')).rejects.toBe(refused);
    expect(sparkSendTakenUp('send-older')).toBe(false);

    const unnamed = Object.assign(new Error('open'), { code: 'SparkInvoiceSendOpen' });
    create.mockRejectedValueOnce(unnamed);
    await expect(send('request-3')).rejects.toBe(unnamed);
    expect(sparkSendTakenUp(undefined)).toBe(false);
  });

  it('is none when the renewal is one of another send, or nothing was created', async () => {
    void api.sparkRenewSend('send-older');
    expect(sparkSendTakenUp('send-older')).toBe(false);
    create.mockRejectedValue(OPEN);
    await expect(send('request-1')).rejects.toBe(OPEN);
    void api.sparkRenewSend('send-other');
    expect(sparkSendTakenUp(undefined)).toBe(false);
  });

  it('is none once the same payment is posted again, and a late answer to the create before changes nothing', async () => {
    let answer: (error: unknown) => void = () => undefined;
    create.mockReturnValueOnce(new Promise((_resolve, reject) => (answer = reject)));
    create.mockResolvedValueOnce({ id: 'send-1' });
    const before = send('request-1');
    await send('request-1');
    answer(OPEN);
    await expect(before).rejects.toBe(OPEN);
    expect(sparkSendTakenUp('send-older')).toBe(false);
  });

  it('is forgotten when a payment starts anew or the session ends, also for an answer that arrives later', async () => {
    create.mockRejectedValueOnce(OPEN);
    await expect(send('request-1')).rejects.toBe(OPEN);
    forgetSparkSendTakenUp();
    expect(sparkSendTakenUp('send-older')).toBe(false);

    let answer: (error: unknown) => void = () => undefined;
    create.mockReturnValueOnce(new Promise((_resolve, reject) => (answer = reject)));
    const late = send('request-2');
    forgetSparkSendTakenUp();
    answer(OPEN);
    await expect(late).rejects.toBe(OPEN);
    expect(sparkSendTakenUp('send-older')).toBe(false);
  });

  it('leaves everything else of the wallet api as it is', () => {
    expect((api as unknown as { version: string }).version).toBe('v1');
  });
});
