// Which payments go on with a send that existed before them, read from wallet-api's answer to the create.
import type { WalletApi } from '@dfx.swiss/core';
import {
  forgetSparkSendsTakenUp,
  forgetSparkSendTakenUp,
  noteSparkSendCancelled,
  notingTakenUpSends,
  sparkSendTakenUp,
} from '../components/home/wallet/passkey-spark-taken-up';

const OPEN = Object.assign(new Error('open'), { code: 'SparkInvoiceSendOpen', sendId: 'send-older' });

const create = jest.fn();
const api = notingTakenUpSends({ sparkCreateSend: create, version: 'v1' } as unknown as WalletApi);
const send = (clientRequestId: string) => api.sparkCreateSend({ clientRequestId } as never, 'wallet-token');

afterEach(() => {
  create.mockReset();
  forgetSparkSendsTakenUp();
});

describe('the sends a payment took up', () => {
  it('notes the request wallet-api answers with an open send, and passes the error through', async () => {
    create.mockRejectedValue(OPEN);
    await expect(send('request-1')).rejects.toBe(OPEN);
    expect(create).toHaveBeenCalledWith({ clientRequestId: 'request-1' }, 'wallet-token');
    expect(sparkSendTakenUp('request-1')).toBe(true);
    expect(sparkSendTakenUp('request-2')).toBe(false);
    expect(sparkSendTakenUp(undefined)).toBe(false);
  });

  it('notes nothing for a created send or another error, and passes both through', async () => {
    const created = { id: 'send-1' };
    create.mockResolvedValueOnce(created);
    await expect(send('request-1')).resolves.toBe(created);
    const refused = Object.assign(new Error('refused'), { code: 'SparkInvoiceExpired' });
    create.mockRejectedValueOnce(refused);
    await expect(send('request-2')).rejects.toBe(refused);
    expect(sparkSendTakenUp('request-1')).toBe(false);
    expect(sparkSendTakenUp('request-2')).toBe(false);
  });

  it('drops the note when the same request is created after all: that send is its own', async () => {
    create.mockRejectedValueOnce(OPEN).mockResolvedValueOnce({ id: 'send-1' });
    await expect(send('request-1')).rejects.toBe(OPEN);
    await send('request-1');
    expect(sparkSendTakenUp('request-1')).toBe(false);
  });

  it('notes nothing while the open send is one this page created and the user cancelled', async () => {
    create.mockResolvedValueOnce({ id: 'send-older' }).mockRejectedValue(OPEN);
    await send('request-1');
    await expect(send('request-2')).rejects.toBe(OPEN);
    expect(sparkSendTakenUp('request-2')).toBe(true);
    noteSparkSendCancelled('request-1');
    await expect(send('request-3')).rejects.toBe(OPEN);
    expect(sparkSendTakenUp('request-3')).toBe(false);
    // Without a request id no send is meant, also not one this page does not know.
    forgetSparkSendsTakenUp();
    noteSparkSendCancelled(undefined);
    await expect(send('request-4')).rejects.toBe(OPEN);
    expect(sparkSendTakenUp('request-4')).toBe(true);
  });

  it('forgets one request, or all of them', async () => {
    create.mockRejectedValue(OPEN);
    for (const id of ['request-1', 'request-2', 'request-3']) await expect(send(id)).rejects.toBe(OPEN);
    forgetSparkSendTakenUp('request-1');
    forgetSparkSendTakenUp(undefined);
    expect(['request-1', 'request-2', 'request-3'].map(sparkSendTakenUp)).toEqual([false, true, true]);
    forgetSparkSendsTakenUp();
    expect(['request-2', 'request-3'].map(sparkSendTakenUp)).toEqual([false, false]);
  });

  it('leaves everything else of the wallet api as it is', () => {
    expect((api as unknown as { version: string }).version).toBe('v1');
  });
});
