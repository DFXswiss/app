import { bitcoinBlockchain, satsFromBtc, sendAddresses, type PasskeyBitcoinBlockchain } from './passkey-bitcoin';
import { checkPaymentFee } from './passkey-send-review';
import { getDeskSend, getOpenPasskey, reserveSellPayment, settleSellPayment } from './passkey-session';
import type { SendFees, SendInput } from './passkey-transfer';
import { createWalletClient, type BitcoinSendConfirm, type BitcoinSendParams } from './wallet-client';

export const PASSKEY_LOCKED = 'Open your passkey wallet first.';
export const PASSKEY_PAYMENT_IN_FLIGHT = 'Another payment from this wallet is still being sent.';

export type LoadBitcoinFees = (blockchain: PasskeyBitcoinBlockchain) => Promise<SendFees>;

// A sell sends the quoted amount to the DFX deposit address from the passkey wallet.
// wallet-api prepares the payment; before confirm() runs, the SDK checks that the PSBT pays exactly
// the requested amount to the deposit address and the rest to the own change address. That check
// does not bound the fee (inputs minus outputs), and the sell screen shows none. So confirm()
// computes the same review as the desk send and refuses it unless the PSBT's own fee, divided by the
// vsize of the signed transaction with 72-byte signatures (its P2WPKH inputs and the scripts its
// outputs pay to), is not above wallet-api's current `fast` rate, and the fee stays within
// MAX_FEE_SHARE of the amount. The payment is prepared at `normal`, which wallet-api prices on that
// same vsize, so its fee passes even when `normal` equals `fast`. Shorter signatures make the rate
// actually paid slightly higher (see checkPaymentFee). The rate wallet-api reports in its prepare
// response is not trusted for this.
export async function sendPasskeyPayment(
  depositAddress: string,
  amountBtc: number | string,
  loadFees: LoadBitcoinFees,
): Promise<string> {
  const session = getOpenPasskey();
  if (!session?.keys) throw new Error(PASSKEY_LOCKED);
  if (getDeskSend()?.operation) throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
  const fees = await loadFees(bitcoinBlockchain(session.bitcoinNetwork));
  const input: SendInput = { destination: depositAddress, amount: satsFromBtc(amountBtc), feeRate: 'normal' };
  let held = false;
  const slot: { operation?: Promise<{ txid: string; alreadySubmitted?: boolean }> } = {};
  const operation = passkeySend(input, async (prepared) => {
    checkPaymentFee(prepared, input, fees);
    // Let sendPasskeyPayment store the promise before the confirmation reserves it. No signing or
    // submission follows when another payment or a revoke took the slot in the meantime.
    await Promise.resolve();
    const reserved = slot.operation as Promise<{ txid: string; alreadySubmitted?: boolean }>;
    if (!reserveSellPayment(session, reserved)) throw new Error(PASSKEY_PAYMENT_IN_FLIGHT);
    held = true;
    return true;
  });
  slot.operation = operation;
  try {
    const result = await operation;
    return result.txid;
  } finally {
    if (held) settleSellPayment(session, operation);
  }
}

// The app carries amounts as a decimal string of sats (or 'max'); BitcoinSend takes sats as
// bigint so no precision is lost. Anything other than plain digits is rejected, because BigInt()
// would also accept '', whitespace or hex literals.
export function sendAmount(amount: string): bigint | 'max' {
  if (amount === 'max') return 'max';
  if (!/^\d+$/.test(amount)) throw new Error(`Invalid amount in sats: ${amount}`);
  return BigInt(amount);
}

// One send path for the desk and for a DFX sell. The request names the own addresses wallet-api may
// spend and the change address; prepare, verification, signing and submit run in BitcoinSend.
export async function passkeySend(
  input: { destination: string; amount: string; feeRate: 'fast' | 'normal' | 'slow' },
  confirm: BitcoinSendConfirm,
): Promise<{ txid: string; alreadySubmitted?: boolean }> {
  const session = getOpenPasskey();
  if (!session?.keys) throw new Error(PASSKEY_LOCKED);
  const keys = session.keys;
  // No blockchain in the request: BitcoinSend takes it from the ring's Bitcoin network.
  const params: BitcoinSendParams = {
    ...sendAddresses(keys, session.receiveIndex ?? 0),
    destination: input.destination,
    amount: sendAmount(input.amount),
    feeRate: input.feeRate,
  };
  return createWalletClient().bitcoinSend(session, keys).send(params, confirm);
}
