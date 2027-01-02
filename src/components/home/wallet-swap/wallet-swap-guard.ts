import {
  dropKeptSwapPayment,
  getOpenPasskey,
  keptSwapPayment,
  sameSession,
  subscribeOpenPasskey,
  type OpenPasskey,
} from '../wallet/passkey-session';
import type { KeptSwap } from './wallet-swap-types';

// How often the open wallet ended or gave way to another one since this code was loaded. A session that is opened
// again with the same token and passkey (a lock and the next sign-in, a sign-out and back) is equal to the one before
// it by what it holds (sameSession), and still another session: what a payment of the earlier one signed is not the
// later one's to keep or to submit. A change of the open session's own data (updateOpenPasskey) ends nothing.
let sessionsEnded = 0;
let lastOpen = getOpenPasskey();
subscribeOpenPasskey(() => {
  const next = getOpenPasskey();
  if (!next || !lastOpen || !sameSession(next, lastOpen)) sessionsEnded += 1;
  lastOpen = next;
});

// Answers, for a payment that starts now in `session`, whether that very session is still the open one later: not
// after it ended, and not in a session opened again with the same token and passkey.
export function watchSwapSession(session: OpenPasskey | undefined): () => boolean {
  const ended = sessionsEnded;
  return () => session !== undefined && ended === sessionsEnded && sameSession(getOpenPasskey(), session);
}

// The one signed payment of a swap whose end the open wallet does not know yet. It lives in the memory of the tab only
// (passkey-session.ts), like the keys: nothing about a payment is stored on the device (CONTRIBUTING.md, "The device
// never stores wallet data"). After a reload of the tab the memory is empty, and the payment is found again at
// wallet-api, whose list of the account names every payment of a swap (restoreBitcoinSwap of wallet-swap-bitcoin.ts).

// The kept payment of the session, by default of the open wallet.
export function heldSwapPayment(session: OpenPasskey | undefined = getOpenPasskey()): KeptSwap | undefined {
  return keptSwapPayment(session) as KeptSwap | undefined;
}

// The end of the payment is known (sent, or wallet-api's word that it ended): it is kept no longer.
export function releaseSwapPayment(session: OpenPasskey | undefined): void {
  dropKeptSwapPayment(session);
}
