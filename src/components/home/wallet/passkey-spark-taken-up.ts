import type { WalletApi } from '@dfx.swiss/core';

// Which payments of this page go on with a send that existed before them. wallet-api keeps one open send per invoice:
// a payment of an invoice another unsigned send holds is answered 409 `SparkInvoiceSendOpen`, and the Spark session of
// @dfx.swiss/wallet then takes that send up. Its state names only the request id of the new payment, never that the send
// is an older one, and the list of open sends can be older than the send. The answer itself is the one certain sign, so
// it is read where the session asks for it: on the wallet api it is given (sparkSession of wallet-client.ts).

// By the request id of the payment that took one up; the package names it in the state of the send.
const takenUp = new Set<unknown>();
// The request id each send of this page was created with, by send id, and the request ids the user cancelled. While such
// a cancelled send is still being closed, wallet-api names it in its 409 for the next scan of the invoice; the session
// waits for that close and creates a new send, so it is no older payment.
const created = new Map<unknown, unknown>();
const cancelled = new Set<unknown>();

const INVOICE_SEND_OPEN = 'SparkInvoiceSendOpen';

// The wallet api of the Spark session, unchanged but for the note on what `POST /v1/wallet/spark/send` answered: every
// answer and every error passes through as it is. A create that succeeds after such an answer (the older send was closed
// meanwhile) made a send of its own.
export function notingTakenUpSends(api: WalletApi): WalletApi {
  const create: WalletApi['sparkCreateSend'] = async (request, token) => {
    try {
      const send = await api.sparkCreateSend(request, token);
      takenUp.delete(request.clientRequestId);
      created.set(send.id, request.clientRequestId);
      return send;
    } catch (error) {
      const { code, sendId } = error as { code?: unknown; sendId?: unknown };
      if (code === INVOICE_SEND_OPEN && !cancelled.has(created.get(sendId))) takenUp.add(request.clientRequestId);
      throw error;
    }
  };
  return new Proxy(api, {
    get: (target, property, receiver) =>
      property === 'sparkCreateSend' ? create : Reflect.get(target, property, receiver),
  });
}

// Whether the payment of this request id goes on with an older send.
export function sparkSendTakenUp(clientRequestId: string | undefined): boolean {
  return takenUp.has(clientRequestId);
}

// The user cancelled the payment of this request id, which this page created.
export function noteSparkSendCancelled(clientRequestId: string | undefined): void {
  if (clientRequestId !== undefined) cancelled.add(clientRequestId);
}

// The payment of this request id is over: what is started from it is a payment of its own until wallet-api says
// otherwise.
export function forgetSparkSendTakenUp(clientRequestId: string | undefined): void {
  takenUp.delete(clientRequestId);
}

// Forgets every note (each test starts without the sends of another).
export function forgetSparkSendsTakenUp(): void {
  takenUp.clear();
  created.clear();
  cancelled.clear();
}
