import type { WalletApi } from '@dfx.swiss/core';

// Whether the Spark session works on a send that existed before the payment it was asked for, and how such a payment is
// left. wallet-api keeps one open send per invoice: a payment of an invoice another unsigned send holds is answered 409
// `SparkInvoiceSendOpen` with the id of that send. The session of @dfx.swiss/wallet (`createSend`) then reads that send
// and does one of two things, and no state says which: it takes the older send up, or, while that send is one the user
// just cancelled, waits until its close has ended and posts the same payment again.
//
// Until that read is answered a cancel is safe: the session takes nothing up for a cancelled payment. From then on a
// cancel could close the older send, which may be taken up before any state names it. So the wish to cancel is kept,
// and only one thing carries it out: the session posts the same payment again, which is then one of its own. In every
// other case the older send stays open. All of it is read from the session's requests, on the wallet api it is given
// (sparkSession of wallet-client.ts), never from what a page shows or from an earlier cancel, which can still fail.

// What the latest create of the open session led to; every create starts a new one, so a late answer to an earlier
// create changes nothing.
interface Create {
  // The session posts the same payment again with the same request id (it always sends one).
  clientRequestId: string | undefined;
  // The open send wallet-api named instead of creating one.
  open?: string;
  // That send was read: the session may go on with it from now on.
  read?: boolean;
  // The user left the payment after that read: cancels it, once the session posts it again.
  cancel?: () => void;
}

let latest: Create | undefined;

const INVOICE_SEND_OPEN = 'SparkInvoiceSendOpen';

// The wallet api of the Spark session. Every request, answer and error passes as it is, but for the create of a payment
// that was left meanwhile: it is cancelled here and not posted, so nothing is created for it.
export function notingTakenUpSends(api: WalletApi): WalletApi {
  const noting: Pick<WalletApi, 'sparkCreateSend' | 'sparkSend'> = {
    sparkCreateSend: async (request, token) => {
      // Another request id is another payment (one continued from the unfinished ones): the wish is not for it.
      const { clientRequestId } = request;
      const cancel = latest && latest.clientRequestId === clientRequestId ? latest.cancel : undefined;
      const create: Create = { clientRequestId };
      latest = create;
      if (cancel) {
        cancel();
        // The session ends a cancelled payment on any error that is no lost answer (one without `statusCode` 0).
        throw new Error('The payment was left before it was created');
      }
      try {
        return await api.sparkCreateSend(request, token);
      } catch (error) {
        const { code, sendId } = error as { code?: unknown; sendId?: unknown };
        if (code === INVOICE_SEND_OPEN && typeof sendId === 'string') create.open = sendId;
        throw error;
      }
    },
    // Noted before the session gets the answer. A call that still closes the same send reads it too, and such a read can
    // count for this create before its own is answered. That does no harm: the wish to cancel is then kept a little
    // earlier than needed, and what the session does next decides as always.
    sparkSend: async (id, ...rest) => {
      const send = await api.sparkSend(id, ...rest);
      if (latest?.open === id) latest.read = true;
      return send;
    },
  };
  return new Proxy(api, {
    get: (target, property, receiver) =>
      property === 'sparkCreateSend' || property === 'sparkSend'
        ? noting[property]
        : Reflect.get(target, property, receiver),
  });
}

// Whether the offer the session makes belongs to an older send: it did not create one for its latest payment.
export function sparkSendTakenUp(): boolean {
  return latest?.read === true;
}

// The user leaves the payment the session was asked for last, before the yes: `cancel` ends it at once, or, once the
// session may go on with an older send, only when the session posts the payment again.
export function leaveSparkSend(cancel: () => void): void {
  if (latest?.read) latest.cancel = cancel;
  else cancel();
}

// A payment is started anew, or the Spark session ended (sign-out, lock, another account): what was noted before, a kept
// wish to cancel included, says nothing about what follows.
export function forgetSparkSendTakenUp(): void {
  latest = undefined;
}
