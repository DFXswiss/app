import { bitcoinBlockchain, satsFromBtc, sendAddresses, type PasskeyBitcoinBlockchain } from './passkey-bitcoin';
import { holdWalletLock } from './passkey-guard';
import { checkPaymentFee } from './passkey-send-review';
import { getOpenPasskey } from './passkey-session';
import type { SendFees, SendInput } from './passkey-transfer';
import { createWalletClient, type BitcoinSendParams, type PreparedBitcoinSend } from './wallet-client';

export const PASSKEY_LOCKED = 'Open your passkey wallet first.';

export type LoadBitcoinFees = (blockchain: PasskeyBitcoinBlockchain) => Promise<SendFees>;

// Sell and swap send the quoted amount to the DFX deposit address from the passkey wallet.
// wallet-api prepares the payment; before confirm() runs, the SDK checks that the PSBT pays exactly
// the requested amount to the deposit address and the rest to the own change address. That check
// does not bound the fee (inputs minus outputs), and the sell screen shows none. So confirm()
// computes the same review as the desk send and refuses it unless the PSBT's own fee, divided by the
// vsize of the signed transaction with 72-byte signatures (its P2WPKH inputs and the scripts its
// outputs pay to), is not above wallet-api's current `fast` rate, and the fee stays within
// MAX_FEE_SHARE of the amount. The payment is prepared at `normal`, which wallet-api prices on that
// same vsize, so its fee passes even when `normal` equals `fast`. Shorter signatures make the rate
// actually paid slightly higher (see checkPaymentFee). The rate wallet-api reports in its prepare
// response is not trusted for this. The same review also refuses a PSBT whose outputs pay another
// destination, another amount or an extra output next to the own change (see sendReview).
export async function sendPasskeyPayment(
  depositAddress: string,
  amountBtc: number | string,
  loadFees: LoadBitcoinFees,
): Promise<string> {
  const session = getOpenPasskey();
  if (!session?.keys) throw new Error(PASSKEY_LOCKED);
  const fees = await loadFees(bitcoinBlockchain(session.bitcoinNetwork));
  const input: SendInput = { destination: depositAddress, amount: satsFromBtc(amountBtc), feeRate: 'normal' };
  const result = await passkeySend(input, async (prepared, changeAddress) => {
    checkPaymentFee(prepared, { ...input, changeAddress }, fees);
    return true;
  });
  return result.txid;
}

// confirm() of passkeySend: the prepared payment and the own change address the request named, so the
// review can tell the change outputs from the payment (see sendReview).
export type PasskeySendConfirm = (prepared: PreparedBitcoinSend, changeAddress: string) => Promise<boolean>;

// The app carries amounts as a decimal string of sats (or 'max'); BitcoinSend takes sats as
// bigint so no precision is lost. Anything other than plain digits is rejected, because BigInt()
// would also accept '', whitespace or hex literals.
export function sendAmount(amount: string): bigint | 'max' {
  if (amount === 'max') return 'max';
  if (!/^\d+$/.test(amount)) throw new Error(`Invalid amount in sats: ${amount}`);
  return BigInt(amount);
}

// One send path for the desk and for sell/swap. The request names the own addresses wallet-api may
// spend and the change address; prepare, verification, signing and submit run in BitcoinSend.
export async function passkeySend(
  input: { destination: string; amount: string; feeRate: 'fast' | 'normal' | 'slow' },
  confirm: PasskeySendConfirm,
): Promise<{ txid: string; alreadySubmitted?: boolean }> {
  const session = getOpenPasskey();
  if (!session?.keys) throw new Error(PASSKEY_LOCKED);
  const keys = session.keys;
  const own = sendAddresses(keys, session.receiveIndex ?? 0);
  // No blockchain in the request: BitcoinSend takes it from the ring's Bitcoin network.
  const params: BitcoinSendParams = {
    ...own,
    destination: input.destination,
    amount: sendAmount(input.amount),
    feeRate: input.feeRate,
  };
  // From the confirmed review to the end of the payment no lock wipes the key ring (passkey-guard.ts).
  let release: (() => void) | undefined;
  try {
    return await createWalletClient()
      .bitcoinSend(session, keys)
      .send(params, async (prepared) => {
        const confirmed = await confirm(prepared, own.changeAddress);
        if (confirmed) release = holdWalletLock();
        return confirmed;
      });
  } finally {
    release?.();
  }
}
