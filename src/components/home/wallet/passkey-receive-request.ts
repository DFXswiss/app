import { btcText } from './passkey-bitcoin';

// An amount the customer asks for on the Receive page of the glass design, with an optional note for the payer. It lives
// in the memory of the page only and is never stored.
export interface AskedAmount {
  // Whole sats as a decimal string.
  sats: string;
  note?: string;
  // Its value in the display currency when it was entered, from wallet-api's price, with the marks of that price.
  value?: { text: string; testValue: boolean; stale: boolean };
}

// What the deposit card shows and hands over for an asked amount.
export interface ReceiveRequest extends AskedAmount {
  // The payment link or the invoice: the code, Copy and Share all carry exactly this text.
  payload: string;
}

// The standard payment link of an on-chain payment (BIP-21): the address, the amount in BTC and the note as its label.
export function bitcoinPaymentLink(address: string, { sats, note }: AskedAmount): string {
  const label = note === undefined ? '' : `&label=${encodeURIComponent(note)}`;
  return `bitcoin:${address}?amount=${btcText(sats)}${label}`;
}
