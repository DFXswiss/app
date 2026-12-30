import type { WalletApi } from '@dfx.swiss/core';

// Whether the Spark session works on a send that existed before the payment it was asked for. wallet-api keeps one open
// send per invoice: a payment of an invoice another unsigned send holds is answered 409 `SparkInvoiceSendOpen` with the
// id of that send. The session of @dfx.swiss/wallet then does one of two things, and its state never names which: it
// takes the older send up, or, while that send is one the user just cancelled, waits until its close has ended and posts
// again. Only its next request tells them apart: it renews the send it takes up (a send still being prepared is not
// renewed, but its id is then the one the session reports). So the answer and that request are read where the session
// makes them, on the wallet api it is given (sparkSession of wallet-client.ts), and nothing is concluded from an earlier
// cancel, which can still fail.

// What the latest create of the open session led to; every create starts a new one, so a late answer to an earlier
// create changes nothing.
interface Create {
  // The open send wallet-api named instead of creating one.
  open?: string;
  // The session renews that send: it takes it up.
  renewed?: boolean;
}

let latest: Create | undefined;

const INVOICE_SEND_OPEN = 'SparkInvoiceSendOpen';

// The wallet api of the Spark session, unchanged but for the notes: every request, answer and error passes as it is.
export function notingTakenUpSends(api: WalletApi): WalletApi {
  const noting: Pick<WalletApi, 'sparkCreateSend' | 'sparkRenewSend'> = {
    sparkCreateSend: async (request, token) => {
      const create: Create = {};
      latest = create;
      try {
        return await api.sparkCreateSend(request, token);
      } catch (error) {
        const { code, sendId } = error as { code?: unknown; sendId?: unknown };
        if (code === INVOICE_SEND_OPEN && typeof sendId === 'string') create.open = sendId;
        throw error;
      }
    },
    sparkRenewSend: (id, token) => {
      if (latest?.open === id) latest.renewed = true;
      return api.sparkRenewSend(id, token);
    },
  };
  return new Proxy(api, {
    get: (target, property, receiver) =>
      property === 'sparkCreateSend' || property === 'sparkRenewSend'
        ? noting[property]
        : Reflect.get(target, property, receiver),
  });
}

// Whether the payment the session was asked for last goes on with an older send. `sendId` is the send its state names,
// if any. False while nothing was created or taken up yet: a cancel then ends the payment and touches no older send.
export function sparkSendTakenUp(sendId: string | undefined): boolean {
  return latest?.open !== undefined && (latest.renewed === true || latest.open === sendId);
}

// A payment is started anew, or the Spark session ended (sign-out, lock, another account): what was noted before says
// nothing about what follows.
export function forgetSparkSendTakenUp(): void {
  latest = undefined;
}
