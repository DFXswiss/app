import { dropKeptSwapPayment, getOpenPasskey, keptSwapPayment, type OpenPasskey } from '../wallet/passkey-session';
import type { KeptSwap } from './wallet-swap-types';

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
