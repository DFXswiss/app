import type { WalletConfig, WalletTransactionConfirmation } from '@dfx.swiss/core';
import type { ConfirmableBitcoinPayment, ConfirmableEvmPayment } from '@dfx.swiss/wallet';
import { PASSKEY_ERROR_PREPARE_ENDED, passkeyErrorCode } from './passkey-error-text';
import { isWalletFeatureEnabled } from './passkey-wallet-features';

// The passkey confirmation of every transaction of the passkey wallet, the owner's order of 2026-12-15: "wenn ich eine
// transaktion mache, will ich immer mit passkey bestätigen müssen, bei passkey ohne PRF soll Passkey alleine reichen".
// Its only switch is wallet-api's feature transactionPasskeyConfirmation (owner rule of 2026-12-15: a feature switch
// never exists twice; the app has no switch of its own for it and follows wallet-api). It is the one gate of the
// wallet: `@dfx.swiss/wallet`'s BitcoinSend runs it (`confirmTransaction`) after the customer confirmed the final review
// and before anything is signed, for every payment it signs: a send from the desk or an imported wallet, a sale to DFX,
// the replacement that cancels a payment, and the speed-up of wallet-api's bitcoinSpeedUp (the faster version of a
// payment and the child that pays for an incoming payment, passkey-speed-up.tsx). While this tab reads the feature as on, nothing is signed without the
// gate's success for exactly that prepared payment, and BitcoinSend releases the prepared payment when it fails. While
// it reads it as off, the gate answers no confirmation and the payment is signed and submitted as before. If that
// reading is stale (wallet-api switched the feature on since), the device signs without a ceremony and only wallet-api's
// submit check stops the payment (403 TransactionConfirmationRequired, nothing queued, the payment released): the
// app's reading decides whether a ceremony is asked, wallet-api's check is the only enforcement. A password wallet
// confirms with its passkey alone, like a PRF wallet: no password is asked while the wallet is open (CONTRIBUTING.md,
// "Password wallets are equal to PRF wallets", item 5). An e-mail account has no passkey (owner decision of
// 2026-12-15): it never reaches this ceremony; its sends carry the password gate of wallet-client.ts
// (`emailTransactionGate`, the package's emailPasswordConfirmer), which reads the same feature state.

export const TRANSACTION_CONFIRMATION_FEATURE = 'transactionPasskeyConfirmation';

// The texts of a ceremony that did not confirm the payment (passkey-error-text.ts repeats them, a test pins them).
export const PASSKEY_CONFIRMATION_CANCELLED = 'Not confirmed with your passkey. Nothing was sent.';
export const PASSKEY_CONFIRMATION_FAILED = 'Your passkey could not confirm this. Nothing was sent. Please try again.';
// A session without the passkey it was opened with: kept over a page reload by an earlier version of the app, which did
// not keep that passkey. Every sign-in with the passkey since keeps it.
export const PASSKEY_CONFIRMATION_NO_PASSKEY =
  'Nothing was sent. To confirm payments, sign out and open your wallet again with your passkey.';

// The state of wallet-api's feature per wallet session token, as the last answer of GET /v1/wallet/config this tab saw
// says (isWalletFeatureEnabled of passkey-wallet-features.ts: only an own `true` is on, an absent switch is off). The desk hands over the config it loads anyway
// (rememberWalletConfig), so a payment from the desk adds no request. Before any answer was seen (a sale or a page
// opened directly, a reload), the gate loads the config itself when the payment reaches it; a load that fails confirms
// nothing and signs nothing. A kept state can be stale: kept as off while wallet-api switched the feature on, the
// device signs without a ceremony and wallet-api refuses the submit. A refusal that shows the state changed (the begin
// refused because the feature is off, a submit refused because it is on) forgets it, so the next payment reads the
// config again.
const featureStates = new Map<string, Promise<boolean>>();

export function rememberWalletConfig(token: string, config: WalletConfig): void {
  featureStates.set(token, Promise.resolve(isWalletFeatureEnabled(config, TRANSACTION_CONFIRMATION_FEATURE)));
}

export function forgetTransactionConfirmationState(token: string): void {
  featureStates.delete(token);
}

export function transactionConfirmationOn(token: string, loadConfig: () => Promise<WalletConfig>): Promise<boolean> {
  const known = featureStates.get(token);
  if (known) return known;
  const load = loadConfig().then((config) => isWalletFeatureEnabled(config, TRANSACTION_CONFIRMATION_FEATURE));
  featureStates.set(token, load);
  // A failed load is not kept: the next payment tries again.
  load.catch(() => {
    if (featureStates.get(token) === load) featureStates.delete(token);
  });
  return load;
}

// What the gate needs of the wallet client: the state of wallet-api's feature, and the ceremony wallet-api binds to the
// prepared payment (`POST prepare/:prepareId/confirm/begin`, then the assertion of the session's passkey, refused unless
// its challenge is bound to exactly this `prepareId` and `txid`, or signing hash for an EVM payment), pinned to the
// passkey of the session; absent when the session does not know that passkey.
export interface TransactionGateAuth<P = ConfirmableBitcoinPayment> {
  featureOn(): Promise<boolean>;
  forgetFeature(): void;
  confirmTransaction?: (payment: P) => Promise<WalletTransactionConfirmation>;
}

const CANCELLED = new Set([
  'ceremony-cancelled',
  'ceremony-superseded',
  'NotAllowedError',
  'AbortError',
  'TimeoutError',
]);

// wallet-api refused the begin because its feature is off now (the package's fail-closed code, or wallet-api's own
// refusal from a package that passes it on).
const FEATURE_OFF = new Set(['confirmation-unavailable', 'WalletFeatureDisabled']);

// wallet-api refused the begin for a reason that has nothing to do with the passkey (DFXswiss/wallet-api#430): an
// earlier payment is not decided, this one was submitted already (its text must not say "Nothing was sent"), an address
// of the payment is not synced yet or cannot be followed, the chain data is not current, or another request of the wallet
// holds the spend lock for a moment.
const NOT_THE_PASSKEY = new Set([
  'PaymentUnresolved',
  'PrepareAlreadySubmitted',
  'OpenCryptoPayUnresolved',
  'OpenCryptoPayNotRecoverable',
  'AccountSyncPending',
  'TooManyAddresses',
  'ChainSyncStale',
  'SpendLockBusy',
]);

/** Whether a failed confirmation says wallet-api's feature is off now; the kept state is then forgotten. */
export function transactionGateFeatureOff(error: unknown): boolean {
  return FEATURE_OFF.has(passkeyErrorCode(error) ?? '');
}

// The gate itself, for the payment BitcoinSend hands it: its blockchain, prepareId and the txid this device computed
// from the PSBT it checked. With wallet-api's feature off it answers no confirmation (nothing changes); with it on it
// answers the confirmation wallet-api checks at submit. A state that cannot be read, a session without its passkey, a
// cancelled ceremony and every other failure end in a text of their own; BitcoinSend then releases the prepared payment
// and signs nothing.
export function confirmTransactionWithPasskey(
  auth: TransactionGateAuth,
  payment: ConfirmableBitcoinPayment,
): Promise<WalletTransactionConfirmation | undefined> {
  const { blockchain, prepareId, txid } = payment;
  return passGate(auth, { blockchain, prepareId, txid });
}

// The same gate for the payment EvmSend hands it: its network, prepareId and the signing hash this device computed from
// the transaction it checked (an EVM transaction has its hash only once it is signed).
export function confirmEvmTransactionWithPasskey(
  auth: TransactionGateAuth<ConfirmableEvmPayment>,
  payment: ConfirmableEvmPayment,
): Promise<WalletTransactionConfirmation | undefined> {
  const { network, prepareId, signingHash } = payment;
  return passGate(auth, { network, prepareId, signingHash });
}

async function passGate<P>(
  auth: TransactionGateAuth<P>,
  payment: P,
): Promise<WalletTransactionConfirmation | undefined> {
  let on: boolean;
  try {
    on = await auth.featureOn();
  } catch {
    throw new Error(PASSKEY_CONFIRMATION_FAILED);
  }
  if (!on) return undefined;
  if (!auth.confirmTransaction) throw new Error(PASSKEY_CONFIRMATION_NO_PASSKEY);
  try {
    return await auth.confirmTransaction(payment);
  } catch (error) {
    if (transactionGateFeatureOff(error)) auth.forgetFeature();
    throw gateError(error);
  }
}

// No `cause`: the screen shows the code of a cause before an app text (passkeyErrorText), and these texts say what
// happened to the payment, which a ceremony's own code does not.
function gateError(error: unknown): Error {
  const code = passkeyErrorCode(error) ?? (error as { name?: unknown } | null)?.name;
  if (code === 'credential-required') return new Error(PASSKEY_CONFIRMATION_NO_PASSKEY);
  // wallet-api's check before the signature: the prepared payment can no longer be sent. The code and wallet-api's reason
  // go on, so the page prepares the payment again (prepareEnded of passkey-submit.ts) and says why (endedNote) instead
  // of blaming the passkey.
  if (code === 'PrepareExpired' || code === 'PrepareNotFound') {
    const reason = (error as { reason?: unknown }).reason;
    return Object.assign(new Error(PASSKEY_ERROR_PREPARE_ENDED), {
      code,
      ...(typeof reason === 'string' ? { reason } : {}),
    });
  }
  // wallet-api's refusal goes on as it is, so the page shows its sentence as it does when the check before the signature
  // answers it. This payment is released, and none of these codes prepares it again.
  if (typeof code === 'string' && NOT_THE_PASSKEY.has(code)) return error as Error;
  return new Error(
    typeof code === 'string' && CANCELLED.has(code) ? PASSKEY_CONFIRMATION_CANCELLED : PASSKEY_CONFIRMATION_FAILED,
  );
}
