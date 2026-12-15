import type { WalletTransactionConfirmation } from '@dfx.swiss/core';
import type { ConfirmableBitcoinPayment } from '@dfx.swiss/wallet';
import { passkeyErrorCode } from './passkey-error-text';

// The passkey confirmation of every transaction of the passkey wallet (switch walletPasskeyPerTransaction, wallet-api
// transactionPasskeyConfirmation), the owner's order of 2026-12-15: "wenn ich eine transaktion mache, will ich immer mit
// passkey bestätigen müssen, bei passkey ohne PRF soll Passkey alleine reichen". It is the one gate of the wallet:
// `@dfx.swiss/wallet`'s BitcoinSend runs it (`confirmTransaction`) after the customer confirmed the final review and
// before anything is signed, for every payment it signs: a send from the desk or an imported wallet, a sale to DFX and
// the replacement that cancels a payment. Without its success for exactly that prepared payment nothing is signed, and
// BitcoinSend releases the prepared payment on wallet-api. A password wallet confirms with its passkey alone, like a
// PRF wallet: no password is asked while the wallet is open (CONTRIBUTING.md, "Password wallets are equal to PRF
// wallets", item 5).

// The texts of a ceremony that did not confirm the payment (passkey-error-text.ts repeats them, a test pins them).
export const PASSKEY_CONFIRMATION_CANCELLED = 'Not confirmed with your passkey. Nothing was sent.';
export const PASSKEY_CONFIRMATION_FAILED = 'Your passkey could not confirm this. Nothing was sent. Please try again.';
// A session without the passkey it was opened with: kept over a page reload by an earlier version of the app, which did
// not keep that passkey. Every sign-in with the passkey since keeps it.
export const PASSKEY_CONFIRMATION_NO_PASSKEY =
  'Nothing was sent. To confirm payments, sign out and open your wallet again with your passkey.';

// What the gate needs of the wallet client: the ceremony wallet-api binds to the prepared payment (`POST
// prepare/:prepareId/confirm/begin`, then the assertion of the session's passkey, refused unless its challenge is bound
// to exactly this `prepareId` and `txid`), and a ceremony of this device alone for a wallet-api whose switch is off.
// Both are pinned to the passkey of the session.
export interface TransactionGateAuth {
  confirmTransaction(payment: ConfirmableBitcoinPayment): Promise<WalletTransactionConfirmation>;
  confirmOnDevice(): Promise<void>;
}

const CANCELLED = new Set([
  'ceremony-cancelled',
  'ceremony-superseded',
  'NotAllowedError',
  'AbortError',
  'TimeoutError',
]);

// The gate itself, for the payment BitcoinSend hands it: its blockchain, prepareId and the txid this device computed
// from the PSBT it checked. It answers the confirmation wallet-api checks at submit, or, while wallet-api's switch is
// off (its begin answers 403 WalletFeatureDisabled), a confirmation of this device alone and no field at submit. A
// cancelled ceremony and every other failure end in a text of their own; BitcoinSend then releases the prepared payment
// and signs nothing.
export async function confirmTransactionWithPasskey(
  auth: TransactionGateAuth,
  payment: ConfirmableBitcoinPayment,
): Promise<WalletTransactionConfirmation | undefined> {
  try {
    return await auth.confirmTransaction({
      blockchain: payment.blockchain,
      prepareId: payment.prepareId,
      txid: payment.txid,
    });
  } catch (error) {
    if (passkeyErrorCode(error) !== 'WalletFeatureDisabled') throw gateError(error);
  }
  try {
    await auth.confirmOnDevice();
    return undefined;
  } catch (error) {
    throw gateError(error);
  }
}

// The gate of a session that does not know its passkey: it confirms nothing, so the payment is released unsigned.
export async function refuseWithoutPasskey(): Promise<never> {
  throw new Error(PASSKEY_CONFIRMATION_NO_PASSKEY);
}

// No `cause`: the screen shows the code of a cause before an app text (passkeyErrorText), and these texts say what
// happened to the payment, which a ceremony's own code does not.
function gateError(error: unknown): Error {
  const code = passkeyErrorCode(error) ?? (error as { name?: unknown } | null)?.name;
  if (code === 'credential-required') return new Error(PASSKEY_CONFIRMATION_NO_PASSKEY);
  return new Error(
    typeof code === 'string' && CANCELLED.has(code) ? PASSKEY_CONFIRMATION_CANCELLED : PASSKEY_CONFIRMATION_FAILED,
  );
}
