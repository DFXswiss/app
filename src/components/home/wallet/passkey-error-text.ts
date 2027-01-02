import type { WalletSparkSendSwapErrorCode } from '@dfx.swiss/core';

// What the passkey wallet shows for a failure (M-14 of the passkey wallet gap analysis). The screen never shows the
// raw `message` of an error from wallet-api, @dfx.swiss/core or @dfx.swiss/wallet: it shows the text for the error's
// `code`, an app text the wallet threw itself, or the fallback below. A code without a text of its own stays out of
// the screen and is kept for the next diagnostic the person records (lastUnshownErrorCode).

export const PASSKEY_ERROR_FALLBACK = 'Something went wrong. Your bitcoin is safe. Please try again.';

// The DFX API's code (409) for a sign-in address that belongs to another DFX account than the one it should join. The
// page of the swap has a state of its own for it (swapRequestFailure), so it has no text here.
export const SWAP_ADDRESS_TAKEN = 'ADDRESS_LINKED_TO_OTHER_ACCOUNT';

export const PASSKEY_ERROR_UNREACHABLE =
  'The wallet service cannot be reached right now. Your bitcoin is safe. Check your connection and try again in a moment.';
export const PASSKEY_ERROR_SYNCING = 'The data is being updated. Please try again in a minute.';
export const PASSKEY_ERROR_UNAVAILABLE = 'This part of the wallet is not available right now. Please try again later.';
export const PASSKEY_ERROR_BUSY = 'Another payment of this wallet is being prepared. Please try again in a moment.';
export const PASSKEY_ERROR_SERVICE_BUSY = 'The wallet service is busy. Please try again in a moment.';
export const PASSKEY_ERROR_RATE_LIMITED = 'Too many attempts in a short time. Please wait a few minutes and try again.';
export const PASSKEY_ERROR_SESSION = 'Your wallet session has ended. Please log in again.';
export const PASSKEY_ERROR_NOT_CONFIRMED = 'The passkey was not confirmed. Please try again.';
// wallet-api could not verify the passkey's answer (400 ChallengeInvalid): a passkey with another key than the one
// registered for this credential, or a challenge that ran out or was used. Nothing was signed, sent or changed.
export const PASSKEY_ERROR_NOT_VERIFIED =
  'Your passkey could not be verified. Nothing was sent or changed. Please try again with the passkey of this wallet.';
export const PASSKEY_ERROR_REVOKED = 'This passkey was blocked. Log in with another passkey of this wallet.';
export const PASSKEY_ERROR_ALREADY_REGISTERED = 'This passkey is already registered.';
export const PASSKEY_ERROR_CROSS_DEVICE = 'Create the passkey on this device, not with a phone or another device.';
export const PASSKEY_ERROR_STORAGE =
  'This browser cannot store wallet data. Allow site data for this page and try again.';
export const PASSKEY_ERROR_WRONG_NETWORK = 'This address belongs to another Bitcoin network.';
export const PASSKEY_ERROR_DESTINATION = 'This is not a valid address. Check it and try again.';
export const PASSKEY_ERROR_OWN_ADDRESS = 'This is an address of your own wallet. Choose another address.';
export const PASSKEY_ERROR_FUNDS = 'Your balance is not enough for this (including the network fee).';
export const PASSKEY_ERROR_AMOUNT = 'Check the amount and try again.';
export const PASSKEY_ERROR_DUST = 'The amount is too small to send. Enter a larger amount.';
export const PASSKEY_ERROR_FEE_EXCEEDS = 'The network fee would be higher than the amount. Enter a larger amount.';
export const PASSKEY_ERROR_TOO_MANY_INPUTS =
  'This payment would combine too many small amounts. Send a smaller amount.';
// More than 25 unconfirmed transactions or 101 kvB with them (mempool policy): only a confirmation helps.
export const PASSKEY_ERROR_UNCONFIRMED_CHAIN =
  'This payment would depend on too many unconfirmed payments. Please wait for a confirmation and try again.';
// A Lightning payment, whose offer has a time limit.
export const PASSKEY_ERROR_EXPIRED = 'This payment has expired. Nothing was sent. Please start it again.';
// A prepared Bitcoin payment that can no longer be sent. It has no time limit, so the text names none.
export const PASSKEY_ERROR_PREPARE_ENDED =
  'This payment can no longer be sent. Nothing was sent. Please start it again.';
export const PASSKEY_ERROR_REQUEST_EXPIRED = 'This request has expired. Please start again.';
export const PASSKEY_ERROR_NOT_SENT = 'The payment was not sent. Please start it again.';
export const PASSKEY_ERROR_OUTCOME_UNKNOWN =
  'It is not clear whether the payment was sent. Check the history before you send it again.';
// wallet-api's own sentence of the code (DFXswiss/wallet-api#430): the payment is out, so the text never asks to try again.
export const PASSKEY_ERROR_ALREADY_SUBMITTED =
  'This payment was already submitted. Please check its status before you pay again.';
// wallet-api's own sentence of 409 PaymentUnresolved with `reason` `alreadySent` (DFXswiss/wallet-api#430): the prepare
// built exactly a transaction that was sent already. Waiting, as the code's own text asks, may never end for it.
export const PASSKEY_ERROR_ALREADY_SENT =
  'This payment is already on its way, so it is not sent a second time. If it is not confirmed yet, you can speed it up or cancel it where the wallet offers this.';
// wallet-api's own sentence of 422 BroadcastRejected with `reason` `refusedAfterSent` (DFXswiss/wallet-api#430): the
// network had taken the payment before, so it may still be confirmed, and the code's own text would be wrong.
export const PASSKEY_ERROR_REFUSED_AFTER_SENT =
  'The Bitcoin network had accepted this payment and now refuses it. It may still be confirmed. Please check your history and your balance before you pay again.';
export const PASSKEY_ERROR_CANCELLED = 'The payment was cancelled. Nothing was sent.';
export const PASSKEY_ERROR_INVOICE_OPEN = 'This invoice is already being paid.';
// A custom fee rate (switch walletCustomFee) that the device refuses before wallet-api is asked (no multiple of 0.1
// from 0.1 to 1000 sat/vB): the words of wallet-api's own refusal of a rate outside its bounds (FeeRateOutOfRange).
export const PASSKEY_ERROR_FEE_RATE =
  'This fee rate is not possible right now. Please enter a fee rate within the limits shown.';

// The e-mail account (wallet-api feature emailPasswordLogin): a wrong password and an unknown address
// get the same answer (401 EmailLoginFailed), and an address with an account is refused at registration (409 EmailTaken).
export const PASSKEY_ERROR_EMAIL_LOGIN_FAILED = 'The e-mail address or the password is not correct.';
export const PASSKEY_ERROR_EMAIL_TAKEN = 'There is already a wallet with this e-mail address. Log in instead.';
// An address wallet-api (400 EmailInvalid) or the package (`invalid-email`) refuses.
export const PASSKEY_ERROR_EMAIL_INVALID = 'Please enter a valid e-mail address.';

// Texts other wallet modules already show; repeated here so this module imports nothing of the app (the modules
// that define them import passkey-host, which imports this one). A test pins each to its constant.
export const PASSKEY_ERROR_PRF = 'This passkey cannot hold a wallet on this device.';
export const PASSKEY_ERROR_SEED_MISMATCH =
  'This passkey does not match the addresses of this wallet. The wallet was not opened.';
export const PASSKEY_ERROR_DID_NOT_UNLOCK =
  'This passkey did not unlock the wallet. Please try again with the passkey of this wallet.';
export const PASSKEY_ERROR_UNKNOWN_PASSKEY = 'This passkey does not belong to a DFX Web Wallet';
export const PASSKEY_ERROR_PLATFORM = 'This browser has no passkey support';
export const PASSKEY_ERROR_WRONG_HOST = 'The wallet is not available on this host.';
export const PASSKEY_ERROR_IN_APP = 'Open this page in your browser';
export const PASSKEY_ERROR_FRAMED =
  'The wallet does not open inside another page. Open it in its own tab to log in with your passkey.';
export const PASSKEY_ERROR_WALLET_NAME = 'This wallet name cannot be used. Please choose another name.';
export const PASSKEY_ERROR_PAYMENT_MISMATCH = 'The prepared payment does not match your request. Nothing was signed.';
export const PASSKEY_ERROR_PAYMENT_IN_FLIGHT =
  'Another payment from your account is still being sent. Please wait until it is sent or has failed.';
export const PASSKEY_ERROR_LOGIN_MISMATCH = 'The DFX login request does not match this wallet. Nothing was signed.';
// The refusals of a password wallet (passkey-password.ts passkeyPasswordError); the desk throws them for the words.
export const PASSKEY_ERROR_PASSWORD_WRONG = 'This password is not correct.';
export const PASSKEY_ERROR_PASSWORD_TOO_SHORT = 'The password needs at least {{min}} characters.';
export const PASSKEY_ERROR_PASSWORD_RATE_LIMITED = 'Too many attempts. Please wait a while and try again.';
// A descriptor brought to Add wallet (DFXswiss/packages#325 and wallet-api's POST wallet/wallets/descriptor): copied
// incompletely, or a kind the wallet cannot watch. The user can fix the first and choose another wallet for the second.
export const PASSKEY_ERROR_DESCRIPTOR_CHECKSUM =
  'The checksum of this descriptor is wrong. Check that it was copied completely.';
export const PASSKEY_ERROR_DESCRIPTOR_KIND =
  'This kind of descriptor cannot be added. Multisig wallets are not supported yet.';
// Recovery words brought to Add wallet (WalletManagement.addSeed, normalizeImportMnemonic of DFXswiss/packages#325):
// a word that is no BIP-39 word or a wrong checksum, a count the package does not take, Electrum's own words, none.
export const PASSKEY_ERROR_SEED_INVALID = 'These recovery words are not valid. Check every word and its order.';
export const PASSKEY_ERROR_SEED_WORD_COUNT = 'Enter 12, 15, 18, 21 or 24 recovery words.';
export const PASSKEY_ERROR_SEED_ELECTRUM =
  'These are Electrum recovery words. Only recovery words of a BIP-39 wallet can be added.';
export const PASSKEY_ERROR_SEED_EMPTY = 'Enter the recovery words.';
// Cancel payment (feature walletBitcoinCancel): wallet-api's refusals of the cancellation and the device's own check.
export const PASSKEY_ERROR_CANCEL_NOT_POSSIBLE = 'This payment can no longer be cancelled.';
export const PASSKEY_ERROR_CANCEL_CONFIRMED = 'This payment is already confirmed and can no longer be cancelled.';
export const PASSKEY_ERROR_CANCEL_NOT_SENT_YET = 'This payment is still being sent. Please try again in a minute.';
export const PASSKEY_ERROR_CANCEL_PENDING = 'A cancellation of this payment is already being sent.';
export const PASSKEY_ERROR_CANCEL_DESCENDANTS =
  'Another payment already spends an output of this payment. Please wait until it is confirmed.';
export const PASSKEY_ERROR_CANCEL_TOO_SMALL =
  'This payment is too small to cancel: the network fee would take all of it.';
export const PASSKEY_ERROR_PAYMENT_CANCELLED = 'This payment was cancelled. The amount is back in your wallet.';
// @dfx.swiss/wallet's `cancel-mismatch`: the prepared cancellation does not pay back to this wallet, or the payment it
// replaces is not proven (another payment, other inputs, another fee, or not signed by this wallet; SEC-276).
export const PASSKEY_ERROR_CANCEL_MISMATCH =
  'The cancellation could not be verified on this device. Nothing was signed.';
// Speed up (wallet-api's switch bitcoinSpeedUp, DFXswiss/wallet-api#172): wallet-api's refusals
// of a speed-up and the device's own check (DFXswiss/packages#350). Each text is true in every case wallet-api answers
// its code (wallet-api src/bitcoin/bitcoin-speed-up.ts, bitcoin-send.service.ts, bitcoin-limits.ts), on wallet-api
// develop (whose contract DFXswiss/wallet-api#204 set, merged) and on a wallet-api before #204.
// SpeedUpNotPossible (a replacement, a payment that is not broadcast, rejected or failed, more than 25 versions, versions
// that cannot be read), PaymentNotReplaceable, ParentNotFound, OutputNotSpendable.
export const PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE = 'This transaction cannot be sped up.';
export const PASSKEY_ERROR_SPEED_UP_CONFIRMED =
  'This transaction is already confirmed. It does not need to be sped up.';
export const PASSKEY_ERROR_SPEED_UP_RATE_TOO_LOW =
  'The new fee rate must be higher than the current one. Choose a higher fee rate.';
// SpeedUpSendsEverything: the version to replace has no change and the wallet has no further confirmed coin worth more
// than the cost of spending it; a speed-up never lowers the amount.
export const PASSKEY_ERROR_SPEED_UP_NO_FUNDS =
  'This payment sent everything, and the wallet has no further confirmed coins for the higher network fee.';
// InsufficientFunds of a speed-up: the change and the confirmed coins do not cover the higher fee, or they would need
// more inputs than one transaction may have.
export const PASSKEY_ERROR_SPEED_UP_FUNDS =
  'The higher network fee cannot be paid from the confirmed coins of this wallet.';
// ParentReplaced: the transaction left the mempool, replaced or dropped; on wallet-api develop (since
// DFXswiss/wallet-api#204; a wallet-api before it answered only the first cause) also while it is an out-of-date version of a payment its sender in wallet-api sped up or cancelled, also while that newer
// version is only queued and the transaction still waits in the mempool. So the sentence says «was replaced, or is
// being replaced» and never that it no longer waits. It names no one: the replacement may be the sender's, also this
// account's own (a transfer older than the 7 days of the account answer).
export const PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED =
  'This transaction was replaced, or is being replaced, by another transaction, or the Bitcoin network dropped it. It cannot be sped up.';
// OutputAlreadySpent: every output of the transaction at this wallet is spent by another payment or reserved by a
// prepared payment that is not sent yet.
export const PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT =
  'The amount of this transaction is already used by another payment, so it cannot be sped up now.';
// PaymentSpentOnward: another payment, queued, broadcast or only prepared, spends an output of it. wallet-api asks any
// outbox row of the blockchain (also of another account, for example the recipient's), so the text names no wallet.
export const PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD =
  'Another payment already spends part of this transaction, so it cannot be sped up now.';
// PaymentNotFound of a speed-up: the route finds no payment of the account with this txid, and an account answer puts
// the reason on every unconfirmed outgoing row without an outbox row among the (at most 50) rows it lists, so also on a
// payment this app sent behind 50 newer ones. The sentence claims no origin.
export const PASSKEY_ERROR_SPEED_UP_NOT_FOUND =
  'This transaction cannot be sped up here: it is not among the recent payments this wallet sent.';
// AncestryUnknown (retryable): wallet-api cannot price the package yet. The incoming route answers it while an
// unconfirmed ancestor of the transaction has parents it does not store (the only cause before DFXswiss/wallet-api#204);
// on wallet-api develop (since #204) also while the
// fee of the transaction itself or of an unconfirmed ancestor is not stored yet, on a payment's route for an unconfirmed
// ancestor of its inputs, and on the history row; also when only the fee of the transaction itself is not stored and it
// has no unconfirmed ancestor, which «Not everything about this transaction … is known yet» names as well. A later sync
// or a confirmation may end it, so the sentence promises neither. It names no owner of those transactions: they need
// not be the sender's.
export const PASSKEY_ERROR_SPEED_UP_ANCESTRY =
  'Not everything about this transaction or the unconfirmed transactions it depends on is known yet, so it cannot be sped up now. Please try again later.';
// ParentIsOutgoingPayment: the transaction is a payment of the account (wallet-api asks account-wide, without a time
// window: `isOutgoingOf`). That may be another wallet of the account, or this wallet itself when the account answer
// lists no outgoing row for it (only the last 7 days and at most 50 rows: an older unconfirmed transfer to itself, child
// or cancellation), so the sentence names neither.
export const PASSKEY_ERROR_SPEED_UP_OWN_PAYMENT =
  'This transaction is a payment your account sent. It cannot be sped up as an incoming transaction here.';
// TooManyAddresses (409), for either of its causes in wallet-api (src/bitcoin/bitcoin-limits.ts): the
// account asked for more than 1,000 addresses within 30 days (an address leaves the count 30 days after its last
// request), or new addresses of an account with a waiting request would take the requests of all accounts that wait for
// their first sync over their cap (they leave it once synced). Either ends by itself, so the sentence asks to try again
// later and names no cause. wallet-api answers it to a prepare and, since DFXswiss/wallet-api#430, also to the check, the
// begin of the confirmation and the submit of a prepared payment; without a text a second confirmation it stops would
// read as a failure of the passkey.
export const PASSKEY_ERROR_TOO_MANY_ADDRESSES =
  'The service cannot follow more addresses for this wallet right now. Please try again later.';
// PsbtTooLarge of a speed-up: the coins it would add (outgoing) or the transaction it pays for (incoming) do not fit
// the size of one prepared transaction.
export const PASSKEY_ERROR_SPEED_UP_TOO_LARGE =
  'The speed-up would be too large for one transaction of this wallet. It cannot be prepared.';
// TooManyUnconfirmedAncestors of a speed-up: the replacement or the child would have too many unconfirmed ancestors.
export const PASSKEY_ERROR_SPEED_UP_CHAIN =
  'This transaction depends on too many unconfirmed transactions. Please wait for a confirmation and try again.';
// OutputBelowCost of a child: after the fee at the rate asked, less than wallet-api's smallest output (its dust limit)
// would remain, a remainder above zero included.
export const PASSKEY_ERROR_SPEED_UP_TOO_SMALL =
  'Too little of this incoming amount would remain after the network fee at this fee rate.';
// ParentFeeSufficient: wallet-api develop (since DFXswiss/wallet-api#204) refuses every rate up to the transaction's
// current rate rounded up to 0.1 sat/vB, so it may pay slightly less than the rate asked; a wallet-api before #204
// refused it when the parent and its unconfirmed ancestors already paid the rate asked. Under both rules every lower rate is refused too: the sentence says only
// that, true for both (SPEED_UP_RATE_PAID).
export const PASSKEY_ERROR_SPEED_UP_RATE_PAID =
  'This transaction cannot be sped up at this fee rate. Only a higher fee rate can speed it up.';
// PaymentSpedUp: another version of the payment takes its place, in the mempool (a cancel request names an older
// version) or in a block (a submit of a payment whose speed-up was mined); wallet-api names it in `replacedBy`.
export const PASSKEY_ERROR_SPEED_UP_SPED_UP = 'A faster version of this transaction takes its place.';
export const PASSKEY_ERROR_SPEED_UP_MISMATCH =
  'The prepared speed-up does not match this transaction. Nothing was signed.';
// The passkey confirmation of a transaction (wallet-api feature transactionPasskeyConfirmation): the texts the gate throws
// (passkey-transaction-gate.ts, repeated here as above, a test pins them) and wallet-api's refusals at submit.
export const PASSKEY_ERROR_CONFIRMATION_CANCELLED = 'Not confirmed with your passkey. Nothing was sent.';
export const PASSKEY_ERROR_CONFIRMATION_FAILED =
  'Your passkey could not confirm this. Nothing was sent. Please try again.';
export const PASSKEY_ERROR_CONFIRMATION_REQUIRED = 'Please confirm this payment with your passkey. Nothing was sent.';
// A session that does not know the passkey it was opened with (kept over a reload by an earlier version): the gate
// confirms only with that passkey, so it refuses the payment until the wallet is opened with the passkey again.
export const PASSKEY_ERROR_CONFIRMATION_NO_PASSKEY =
  'Nothing was sent. To confirm payments, sign out and open your wallet again with your passkey.';
// The same confirmation for an e-mail account, which has no passkey and confirms with its wallet password
// (wallet-client.ts emailTransactionGate): the texts name no passkey. The person closed the password prompt of the
// package (`confirmation-cancelled`); the state of the feature could not be read (the gate fails closed); the package
// or wallet-api refused the confirmation with a code whose text above speaks of the passkey (a marked error,
// markPasswordConfirmation below). Nothing was signed or sent, the payment was released.
export const PASSKEY_ERROR_PASSWORD_CONFIRMATION_CANCELLED = 'The payment was not confirmed. Nothing was sent.';
export const PASSKEY_ERROR_PASSWORD_CONFIRMATION_UNAVAILABLE =
  'The payment cannot be confirmed right now. Nothing was sent. Please try again in a moment.';
export const PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED =
  'The payment could not be confirmed. Nothing was sent. Please try again.';

// A payment whose confirmed fee no longer holds: the package signs only exactly what the user confirmed.
export const PASSKEY_ERROR_FEE_CHANGED = 'The fee changed. Nothing was sent. Check the new offer.';
// A Lightning payment that is too large for one signature, and an incoming one that is too large to claim.
export const PASSKEY_ERROR_SEND_TOO_LARGE = 'This amount is too large to send in one payment. Enter a smaller amount.';
export const PASSKEY_ERROR_CLAIM_TOO_LARGE = 'An incoming payment is too large to be added to your balance right now.';
// wallet-api did not store the device's answer or signature of a payment because it was too large (413
// `SparkAnswerTooLarge`; the send ends `answer-too-large`): the amount is not what was too large, so the amount
// sentence above would send the user the wrong way.
export const PASSKEY_ERROR_ANSWER_TOO_LARGE =
  'The signature of your device for this payment was too large to be stored. Nothing was sent. Please try again.';
// A Lightning payment whose invoice ran out after the offer (wallet-api's `errorCode` `expired`).
export const PASSKEY_ERROR_INVOICE_EXPIRED =
  'The invoice expired before the payment was sent. Nothing was sent. Please ask the recipient for a new invoice.';
export const PASSKEY_ERROR_SEND_RATE_LIMITED =
  'Too many payments in a short time. Nothing was sent. Please try again in a minute.';
export const PASSKEY_ERROR_SEND_GONE = 'This payment is no longer stored. Nothing is open.';
// The leaf swap of a Lightning payment (owner decision of 2026-12-15: at most 1,000,000 sats per confirmation, with the
// minimal-set rule). The cap text is the package's ready sentence (SPARK_SWAP_TOO_LARGE_MESSAGE of @dfx.swiss/wallet),
// for the device's refusal (`spark-swap-too-large`) and wallet-api's (`swap-cap`) alike; a test pins it to the package.
export const PASSKEY_ERROR_SWAP_CAP =
  'This payment cannot be made right now: the wallet would have to exchange more than 1,000,000 sats with the ' +
  'service provider in one step. Try a smaller amount.';
export const PASSKEY_ERROR_SWAP_CHANGED =
  'The payment no longer matches what you confirmed. Nothing was sent. Please start the payment again.';
export const PASSKEY_ERROR_SWAP_NOT_MINIMAL =
  'The exchange with the service provider was larger than this payment needs. Nothing was sent. Please try again.';
export const PASSKEY_ERROR_SWAP_INCOMPLETE =
  'After the exchange with the service provider your balance still did not fit this payment. Nothing was sent. ' +
  'Please try again.';
export const PASSKEY_ERROR_SWAP_INTERRUPTED =
  'The exchange with the service provider was interrupted. The payment was not sent. Your balance may show less ' +
  'until the next update.';
// The device was handed nothing it can check, or what it was handed did not check out: it signed nothing.
export const PASSKEY_ERROR_SIGN_CHECK =
  'Your wallet could not check what it was asked to sign. Nothing was signed. Please try again.';
export const PASSKEY_ERROR_SIGN_REFUSED =
  'Your wallet refused a signature it does not give. Nothing was sent. Please try again.';
export const PASSKEY_ERROR_SEND_UNCONFIRMED =
  'This payment is not confirmed by you. Nothing was sent. Please try again.';
// The app's check between the passkey confirmation and the signature refused (`sign-check-refused` of @dfx.swiss/wallet,
// DFXswiss/packages#405; wallet-client.ts openSessionCheck): the wallet was locked or signed out, or another session
// opened, while the passkey was asked. Nothing was signed, and the package released the prepared payment.
export const PASSKEY_ERROR_SIGN_CHECK_REFUSED =
  'This payment can no longer be signed. Nothing was sent. Please start it again.';
export const PASSKEY_ERROR_RECEIVE_MISMATCH =
  "This payment request is not your wallet's own. Do not use it. Please create a new one.";
export const PASSKEY_ERROR_CLAIM_PENDING =
  'An incoming payment could not be added to your balance yet. It is added with a later update.';

// Scan to pay: the device's check of the invoice of a lookup (`spark-lnurl-mismatch` of @dfx.swiss/wallet: another
// invoice, amount, description, payment hash or network than the payment request, or one that ran out), and the codes
// of wallet-api's lookup routes and of a send of a lookup, with the sentences of wallet-api's catalog.
export const PASSKEY_ERROR_LNURL_MISMATCH =
  'The invoice no longer matches the payment request you saw, or it has run out. Nothing was signed. Get a new invoice.';
// The device could not ask the server of the payment request itself (`spark-lnurl-unreachable`, owner decision D1):
// offline, or a server whose CORS does not allow the request of this page.
// The device pays only the destination it read in the scanned text; wallet-api's answer named another one
// (`spark-destination-mismatch` of @dfx.swiss/wallet, passkey-scanned-destination.ts).
export const PASSKEY_ERROR_DESTINATION_NOT_SCANNED =
  'The server named another destination than the code you scanned. Nothing was paid. Please scan the code again.';
// A send this device cannot bind to a code scanned here (`spark-send-unbound` of @dfx.swiss/wallet).
export const PASSKEY_ERROR_SEND_UNBOUND =
  'This payment is not bound to a code scanned on this device. Nothing was paid. Please scan the code again.';
// A payment this device already signed (`spark-send-signed` of @dfx.swiss/wallet): it is only followed, never signed
// again; a new payment needs a new scan, and the earlier one may still complete.
export const PASSKEY_ERROR_SEND_SIGNED =
  'This device already signed this payment, and it may still complete. Do not pay it again. Scan the code again only if you want to make a new payment: the earlier one may still complete as well.';
export const PASSKEY_ERROR_LNURL_UNREACHABLE =
  "The wallet could not check the invoice with the receiver's server itself. The server may not allow it, or the connection is down. Nothing was signed.";
export const PASSKEY_ERROR_LOOKUP_TOO_MANY =
  'Other payment requests are still being looked up. Please wait a moment and try again.';
export const PASSKEY_ERROR_LOOKUP_RATE_LIMITED =
  'Too many payment requests were looked up. Please try again in a minute.';
export const PASSKEY_ERROR_LOOKUP_NOT_FOUND = 'This payment request is not known. Please scan it again.';
export const PASSKEY_ERROR_LOOKUP_NOT_READY = 'This payment request is still being looked up. Please wait a moment.';
export const PASSKEY_ERROR_LOOKUP_FAILED =
  'This payment request cannot be paid. Nothing left your wallet. Please scan it again.';
export const PASSKEY_ERROR_LOOKUP_CONFLICT =
  'This payment names a destination and a payment request. Please start the payment again.';
// OpenCryptoPay (wallet-api `/v1/wallet/open-crypto-pay`): the offer of the merchant ran out before anything was signed,
// a method that cannot be used now, an earlier payment of the same link that has not ended, and a payment whose coins
// cannot be taken back (yet).
export const PASSKEY_ERROR_OPEN_CRYPTO_PAY_EXPIRED = 'This offer has run out. Nothing was paid.';
export const PASSKEY_ERROR_OPEN_CRYPTO_PAY_METHOD =
  'This way to pay is not available right now. Nothing was paid. Please choose another one.';
export const PASSKEY_ERROR_OPEN_CRYPTO_PAY_UNRESOLVED =
  'An earlier payment of this link has not ended yet. Please wait and do not pay again.';
export const PASSKEY_ERROR_OPEN_CRYPTO_PAY_NOT_RECOVERABLE =
  'The bitcoin of this payment cannot be taken back right now.';

// wallet-api's `errorCode` of a Lightning send that ended without a payment because its leaf swap did not go as the
// user confirmed it, or because the device was handed nothing it signs. Which codes these are is the package's answer
// (`sparkSendSwapError` of @dfx.swiss/core); this table only gives each its sentence, and its type makes a code the
// package adds a type error until it has one.
export const SPARK_SEND_SWAP_ERROR_TEXTS: Readonly<Record<WalletSparkSendSwapErrorCode, string>> = {
  'sign-context': PASSKEY_ERROR_SIGN_CHECK,
  'package-value': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'swap-cap': PASSKEY_ERROR_SWAP_CAP,
  'swap-not-minimal': PASSKEY_ERROR_SWAP_NOT_MINIMAL,
  'swap-changed': PASSKEY_ERROR_SWAP_CHANGED,
  'swap-incomplete': PASSKEY_ERROR_SWAP_INCOMPLETE,
  'swap-interrupted': PASSKEY_ERROR_SWAP_INTERRUPTED,
};

// wallet-api's `errorCode` of a Lightning send whose signature was refused on the way (docs/sync-service.md of
// wallet-api, "Sign policy"): `signer-refused` is what a send carries; `never-signed`, `renew-context` and `renew-job`
// are the refusals of wallet-api's proxy signer that lead to it, named here as well so that none of them would ever
// show without a sentence.
export const SPARK_SEND_REFUSAL_TEXTS: Readonly<Record<string, string>> = {
  'signer-refused': PASSKEY_ERROR_SIGN_REFUSED,
  'never-signed': PASSKEY_ERROR_SIGN_REFUSED,
  'renew-context': PASSKEY_ERROR_SIGN_REFUSED,
  'renew-job': PASSKEY_ERROR_SIGN_REFUSED,
};
// wallet-api's `errorCode` of a send that failed for a reason of its destination, each with its sentence.
export const SPARK_SEND_FAILURE_TEXTS: Readonly<Record<string, string>> = {
  expired: PASSKEY_ERROR_INVOICE_EXPIRED,
};
// wallet-api's transactionPasskeyConfirmation of a Lightning send: wallet-api closed the send because it asks for the
// passkey and the send carried none (the feature was switched on meanwhile; the package's
// `transaction-confirmation-restart`). Nothing was signed or sent.
// The passkey prompt that confirms a Lightning payment: its challenge ran out or was already used, or the click asked
// before the challenge was there (the package's `passkey-challenge-expired`, `passkey-challenge-used`,
// `passkey-not-started`). Nothing was signed.
export const PASSKEY_ERROR_PASSKEY_EXPIRED = 'The passkey request has run out. Nothing was sent. Please start again.';
export const PASSKEY_ERROR_PASSKEY_NOT_STARTED = 'The passkey was not asked. Nothing was sent. Please try again.';
export const PASSKEY_ERROR_PASSKEY_RESTART =
  'Your account asks for your passkey to confirm this payment. Nothing was sent. Please start the payment again.';

// A payment on an EVM network (EvmSend of @dfx.swiss/wallet): the refusals of the device's own check, wallet-api's
// refusal to prepare one (`evm-payment-refused`, its `refusal` names the reason) and the codes only its EVM routes
// answer. The EVM pages name the coin and the missing amount themselves where wallet-api names them.
export const PASSKEY_ERROR_EVM_ASSET =
  'This asset or network cannot be used for a payment from this wallet. Nothing was signed.';
export const PASSKEY_ERROR_EVM_FEE_TOO_HIGH =
  'The network fee is higher than this device allows. Nothing was signed. Please try again later.';
export const PASSKEY_ERROR_EVM_FEE_NOT_RAISED =
  'The new network fee is not higher than the fee of the payment it replaces. Nothing was signed.';
export const PASSKEY_ERROR_EVM_ESTIMATE =
  'The network fee could not be calculated in time. Nothing was sent. Please try again.';
export const PASSKEY_ERROR_EVM_UNPROVEN =
  'The payment to replace could not be verified on this device. Nothing was signed.';
export const PASSKEY_ERROR_EVM_OTHER_ACCOUNT =
  'The wallet service answered for another address than the one of this wallet. Nothing was signed.';
export const PASSKEY_ERROR_EVM_REFUSED = 'This payment cannot be carried out. Nothing was sent.';
export const PASSKEY_ERROR_EVM_WOULD_REVERT =
  'The network would not carry out this payment. Nothing was sent. Check the recipient and the amount.';
export const PASSKEY_ERROR_EVM_FEE_FUNDS = 'The coin of this network does not cover the network fee. Nothing was sent.';

// The sentences of the BitBox02 device account (/wallet/hardware). The device's own are DEVICE_ERROR_TEXT of
// src/hardware/device-transport.ts, which only the hardware wallet files import: the page writes the sentence into the
// error, and a test pins both lists.
export const PASSKEY_ERROR_FOREIGN_DEVICE = 'This BitBox02 does not belong to this account.';
export const PASSKEY_ERROR_PROOF_INVALID =
  'This confirmation could not be checked or is no longer valid. Please confirm again.';
export const PASSKEY_ERROR_PROOF_REQUIRED =
  'This wallet is not confirmed for this account. Confirm it with its key to send.';
export const PASSKEY_ERROR_WALLET_NOT_LOADED = 'This wallet could not be loaded. Please try again.';
// The sentences of the 2-of-3 multisig wallets of own keys (/wallet/ultra, docs/multisig-wallets.md).
export const PASSKEY_ERROR_NOT_IN_WALLET = 'This BitBox02 is not part of this wallet.';
export const PASSKEY_ERROR_DEVICE_REPEATED =
  'This BitBox02 is already part of the wallet. Unplug it and connect another one.';
export const PASSKEY_ERROR_DEVICE_SIGNED = 'This BitBox02 has already signed. Unplug it and connect another one.';
export const PASSKEY_ERROR_KEYS_OF_ONE_DEVICE = 'Two keys of this wallet belong to the same device.';
export const PASSKEY_ERROR_MULTISIG_ONLY = 'Only a 2-of-3 native segwit multisig can be added: wsh(sortedmulti(2, …)).';
export const PASSKEY_ERROR_KEY_ORIGIN =
  'Each key of the wallet needs its origin, for example [fingerprint/48h/0h/0h/2h].';
export const PASSKEY_ERROR_KEY_ORIGIN_TEST =
  'Each key of the wallet needs its origin, for example [fingerprint/48h/1h/0h/2h].';
export const PASSKEY_ERROR_SECOND_PROOF =
  'Another wallet account uses this wallet. Confirm with a second key to move it.';
export const PASSKEY_ERROR_MULTISIG_LIMIT =
  'This account already has the most multisig wallets. Remove one to add another.';
export const PASSKEY_ERROR_PAYMENT_NOT_ENTERED = 'This payment does not match what you entered. Nothing was signed.';
export const PASSKEY_ERROR_PAYMENT_PREPARED =
  'Another payment of this wallet is prepared. Discard it before you start a new one.';
export const PASSKEY_ERROR_PAYMENT_OPEN =
  'An earlier payment of this wallet was not accepted by the Bitcoin network and can still be confirmed. No new payment can be started until it is confirmed or replaced.';
// Those the pages throw themselves; the others come from the codes below.
export const PASSKEY_MULTISIG_ERROR_TEXTS: readonly string[] = [
  PASSKEY_ERROR_DEVICE_REPEATED,
  PASSKEY_ERROR_PAYMENT_NOT_ENTERED,
  PASSKEY_ERROR_PAYMENT_PREPARED,
  PASSKEY_ERROR_PAYMENT_OPEN,
];
export const PASSKEY_DEVICE_ERROR_TEXTS: readonly string[] = [
  'No device was selected. Connect your device and try again.',
  'You declined on the BitBox02. Nothing was signed or stored.',
  'Another app is using the device. Close Ledger Live, BitBoxApp or Trezor Suite and try again.',
  'The BitBox02 still shows an earlier request. End it on the device or unplug it, then connect again.',
  'The pairing was not confirmed on the device. Try again and confirm the code.',
  'Update the firmware of your BitBox02 in the BitBoxApp.',
  'This request could not be checked. Nothing was signed.',
  'The device connection could not be started. Reload the page and try again.',
  'The device shows another address. Do not use this address.',
  'The device did not answer. Unlock it, open the Bitcoin app and try again.',
];

// Texts the wallet modules throw as `new Error(text)` themselves. Only these messages reach the screen as they are.
export const PASSKEY_APP_ERROR_TEXTS: readonly string[] = [
  ...PASSKEY_DEVICE_ERROR_TEXTS,
  ...PASSKEY_MULTISIG_ERROR_TEXTS,
  PASSKEY_ERROR_FOREIGN_DEVICE,
  PASSKEY_ERROR_SEED_MISMATCH,
  PASSKEY_ERROR_PAYMENT_MISMATCH,
  PASSKEY_ERROR_LOGIN_MISMATCH,
  'The DFX session does not belong to this wallet. Nothing was signed.',
  'Open your DFX Web Wallet first.',
  PASSKEY_ERROR_PAYMENT_IN_FLIGHT,
  'The network fee rate of this payment is above the current fast rate.',
  'The network fee of this payment is too high for its amount.',
  'The prepared payment pays to an address type this wallet cannot size.',
  PASSKEY_ERROR_PASSWORD_WRONG,
  PASSKEY_ERROR_PASSWORD_TOO_SHORT,
  PASSKEY_ERROR_PASSWORD_RATE_LIMITED,
  PASSKEY_ERROR_CONFIRMATION_CANCELLED,
  PASSKEY_ERROR_CONFIRMATION_FAILED,
  PASSKEY_ERROR_CONFIRMATION_NO_PASSKEY,
  // The password gate of an e-mail account while the switch cannot be read (wallet-client.ts emailTransactionGate).
  PASSKEY_ERROR_PASSWORD_CONFIRMATION_UNAVAILABLE,
  // passkey-bitcoin.ts: the receive address before wallet-api named its index, and an index or address this device
  // does not accept.
  'The receive address is not known yet. Please try again in a few seconds.',
  PASSKEY_ERROR_WALLET_NOT_LOADED,
];

// Every code wallet-api answers (`{ statusCode, code, message }`, DFXswiss/wallet-api README and
// src/common/wallet-error.ts, wallet-exception.filter.ts), and every code of @dfx.swiss/core's WalletApiErrorCode (a
// test checks the installed version). `null`: known, but the person can do nothing specific, so
// the fallback shows and the code goes to the diagnostic.
export const WALLET_API_ERROR_TEXTS: Readonly<Record<string, string | null>> = {
  AccountRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  AccountSyncPending: PASSKEY_ERROR_SYNCING,
  AddressConflict: null,
  AddressInvalid: null,
  // A spending address that is not one of this wallet's: a request the app built wrongly, nothing to do for the user.
  AddressNotOwned: null,
  AmountBelowDust: PASSKEY_ERROR_DUST,
  AmountInvalid: PASSKEY_ERROR_AMOUNT,
  BadRequest: null,
  BalanceHistoryRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  BroadcastFailed: PASSKEY_ERROR_NOT_SENT,
  BroadcastRejected: PASSKEY_ERROR_NOT_SENT,
  ChainNotSynced: PASSKEY_ERROR_SYNCING,
  CancelNotAffordable: PASSKEY_ERROR_CANCEL_TOO_SMALL,
  CancelPending: PASSKEY_ERROR_CANCEL_PENDING,
  ChainSyncStale: PASSKEY_ERROR_SYNCING,
  ChallengeInvalid: PASSKEY_ERROR_NOT_VERIFIED,
  // A passkey begin waited too long for its lock (503 with Retry-After: 2); nothing was stored.
  ChallengeLockBusy: PASSKEY_ERROR_SERVICE_BUSY,
  ChallengeRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  CrossDeviceRegistration: PASSKEY_ERROR_CROSS_DEVICE,
  CurrencyInvalid: null,
  // The refusals of a save of Expert mode or the network mode (DFXswiss/wallet-api#232): the mode of the wallet
  // (passkey-network-mode.ts) says what happened with its own texts; as a request the app built, nothing else to show.
  ExpertModeInvalid: null,
  NetworkModeInvalid: null,
  NetworkModeRequiresExpertMode: null,
  SettingsEmpty: null,
  DescriptorInvalid: null,
  DescriptorNotRegistered: PASSKEY_ERROR_WALLET_NOT_LOADED,
  // The addresses of a request do not come from one registered descriptor of the account (422): the app has to fix
  // the request, waiting does not help.
  DerivationUnknown: null,
  DescriptorRegisteredElsewhere: null,
  DestinationInvalid: PASSKEY_ERROR_DESTINATION,
  DestinationIsOwnAddress: PASSKEY_ERROR_OWN_ADDRESS,
  DestinationWrongNetwork: PASSKEY_ERROR_WRONG_NETWORK,
  DiagnosticInvalid: null,
  DiagnosticRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  DiagnosticTooLarge: null,
  EnsNameInvalid: PASSKEY_ERROR_DESTINATION,
  EsploraNotConfigured: PASSKEY_ERROR_UNAVAILABLE,
  EsploraPathInvalid: null,
  EsploraPathNotAllowed: null,
  FeeEstimatesStale: PASSKEY_ERROR_SYNCING,
  FeeEstimatesUnavailable: PASSKEY_ERROR_SYNCING,
  FeeExceedsAmount: PASSKEY_ERROR_FEE_EXCEEDS,
  FeeRateChoiceInvalid: null,
  // wallet-api feature customFeeRate; its answer carries its own sentence (userMessage), which wins.
  FeeRateOutOfRange: PASSKEY_ERROR_FEE_RATE,
  HistoryLimitInvalid: null,
  HttpError: null,
  InsufficientFunds: PASSKEY_ERROR_FUNDS,
  InternalServerError: null,
  LookupDisabled: PASSKEY_ERROR_UNAVAILABLE,
  OutboundRequestFailed: PASSKEY_ERROR_UNREACHABLE,
  OutboundUrlRefused: null,
  PasskeyCredentialAlreadyRegistered: PASSKEY_ERROR_ALREADY_REGISTERED,
  PasskeyCredentialNotFound: PASSKEY_ERROR_UNKNOWN_PASSKEY,
  PasskeyCredentialRevoked: PASSKEY_ERROR_REVOKED,
  PasskeyNotConfigured: PASSKEY_ERROR_UNAVAILABLE,
  PayloadTooLarge: null,
  PeriodInvalid: null,
  // A cancel of a prepared payment that was already submitted (409; the wallet's release() swallows it), and wallet-api's
  // check before the signature (DFXswiss/wallet-api#430).
  PrepareAlreadySubmitted: PASSKEY_ERROR_ALREADY_SUBMITTED,
  PrepareExpired: PASSKEY_ERROR_PREPARE_ENDED,
  // wallet-api deletes only prepared payments that were never submitted; a submitted one keeps its outcome. A lost
  // answer to a submit is `submit-unknown` with its own text.
  PrepareNotFound: PASSKEY_ERROR_PREPARE_ENDED,
  PrepareRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  PrfResultsRefused: null,
  PricesNotSynced: PASSKEY_ERROR_SYNCING,
  PsbtTooLarge: PASSKEY_ERROR_TOO_MANY_INPUTS,
  RegistrationRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  SessionInvalid: PASSKEY_ERROR_SESSION,
  SessionRequired: PASSKEY_ERROR_SESSION,
  // Answered at submit when a signature does not verify: wallet-api queued nothing.
  SignatureInvalid: PASSKEY_ERROR_NOT_SENT,
  SparkAddressMissing: null,
  SparkAmountRequired: PASSKEY_ERROR_AMOUNT,
  // wallet-api refused the device's answer or signature as too large (413): the device does not send it again, and the
  // payment ends with `answer-too-large`: the answer was too large, not the amount.
  SparkAnswerTooLarge: PASSKEY_ERROR_ANSWER_TOO_LARGE,
  SparkDestinationUnsupported: PASSKEY_ERROR_DESTINATION,
  SparkIdentityInUse: null,
  SparkIdentityMismatch: null,
  SparkIdentityProofInvalid: null,
  SparkIdentityProofRequired: null,
  SparkInvoiceSendOpen: PASSKEY_ERROR_INVOICE_OPEN,
  SparkRequestClosed: null,
  SparkRequestExpired: PASSKEY_ERROR_REQUEST_EXPIRED,
  SparkRequestNotFound: null,
  SparkSessionRequired: null,
  SparkTooManyOpenRequests: PASSKEY_ERROR_RATE_LIMITED,
  // Another prepare or submit of this wallet holds the spend lock for a moment (503 with Retry-After).
  SpendLockBusy: PASSKEY_ERROR_BUSY,
  SubmitPayloadInvalid: null,
  // Too many submits in a short time (429); BitcoinSend retries it and then reports submit-unknown.
  SubmitRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  TooManyAddresses: PASSKEY_ERROR_TOO_MANY_ADDRESSES,
  TooManyDescriptors: PASSKEY_ERROR_MULTISIG_LIMIT,
  TooManyInputs: PASSKEY_ERROR_TOO_MANY_INPUTS,
  TooManyUnconfirmedAncestors: PASSKEY_ERROR_UNCONFIRMED_CHAIN,
  TransactionInvalid: null,
  // Answered at submit, after the device signed: wallet-api queued nothing.
  TransactionMismatch: PASSKEY_ERROR_NOT_SENT,
  TransactionNotSigned: null,
  WalletDataNotFound: null,
  WalletFamilyDisabled: PASSKEY_ERROR_UNAVAILABLE,
  // A route of a network wallet-api switched off (`networks`, DFXswiss/wallet-api#233): not available, as a family off.
  WalletNetworkDisabled: PASSKEY_ERROR_UNAVAILABLE,
  WalletListNotFound: null,
  // The cancel route (wallet-api feature bitcoinCancel, DFXswiss/packages#327); PaymentCancelled also answers a repeat
  // submit of a payment whose cancellation is in a block.
  PaymentCancelled: PASSKEY_ERROR_PAYMENT_CANCELLED,
  PaymentConfirmed: PASSKEY_ERROR_CANCEL_CONFIRMED,
  PaymentHasDescendants: PASSKEY_ERROR_CANCEL_DESCENDANTS,
  PaymentNotBroadcast: PASSKEY_ERROR_CANCEL_NOT_SENT_YET,
  PaymentNotCancellable: PASSKEY_ERROR_CANCEL_NOT_POSSIBLE,
  PaymentNotFound: PASSKEY_ERROR_CANCEL_NOT_POSSIBLE,
  // Listed by @dfx.swiss/core 1.0.0-beta.2. prepare answers PaymentUnresolved while an earlier payment of the account
  // is still being sent; submit answers PaymentNotSubmitted when the signed transaction never arrived (nothing sent).
  PaymentNotSubmitted: PASSKEY_ERROR_NOT_SENT,
  PaymentUnresolved: PASSKEY_ERROR_PAYMENT_IN_FLIGHT,
  // wallet-api develop d50bf67: a prepare request that mixes the addresses of several wallets; the app sends only the
  // addresses of the passkey wallet's own account answer (send, Cancel payment, Speed up), so only an app error can send
  // it, and the general sentence shows and the code goes to the diagnostic.
  AddressesOfSeveralWallets: null,
  // Imported seeds and key slots (M-03): the app does not offer these yet; their own texts come with those changes.
  // Until then the general sentence shows and the code goes to the diagnostic. The last passkey (M-05): the block
  // sheet of passkey-desk.tsx catches LastCredential itself and asks again, so this text is not reached there.
  CredentialNotOwned: null,
  DescriptorRegisteredInAccount: null,
  DescriptorTypeRegistered: null,
  EncryptedSecretIdTaken: null,
  EncryptedSecretInvalid: null,
  ImportIdInvalid: null,
  ImportedSeedNotFound: null,
  ImportedSeedPaymentPending: null,
  ImportedSeedRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  LastCredential: null,
  LastSlot: null,
  SlotExists: null,
  SlotKindNotSupported: null,
  SlotNotFound: null,
  TooManyImportedSeeds: null,
  TooManySlots: null,
  WalletSelectorInvalid: null,
  // wallet-api develop 12566e4: a 400 for a bad filter of the wallets list route. The app sends no filter today, so
  // only an app error can cause it: the general sentence, and the code goes to the diagnostic.
  WalletFilterInvalid: null,
  // Listed by @dfx.swiss/core 1.0.0-beta.4: a feature switched off in this environment, and the rate limits of the
  // portfolio, receipts, wallets, wallet seed, DFX history and co-signature routes.
  WalletFeatureDisabled: PASSKEY_ERROR_UNAVAILABLE,
  DfxLinkNotConfigured: PASSKEY_ERROR_UNAVAILABLE,
  DfxHistoryRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  PortfolioRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  RateLimited: PASSKEY_ERROR_RATE_LIMITED,
  ReceiptRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  SignatureRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  WalletSeedRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  WalletsRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  // Receipts, history pages, password and private-key wallets, several wallets per account, the DFX history link and
  // co-signed payments (core 1.0.0-beta.4): the app does not offer these yet; their own texts come with those changes.
  // Until then the general sentence shows and the code goes to the diagnostic.
  AddressInOtherWallet: null,
  DfxCredentialInvalid: null,
  DfxLinkActive: null,
  ExtendedKeyInvalid: null,
  HistoryCursorInvalid: null,
  HistoryEntryNotFound: null,
  KdfParametersTooWeak: null,
  LanguageInvalid: null,
  PassphraseSlotsMismatch: null,
  PasskeyWalletNotRemovable: null,
  PlaintextSecretRefused: null,
  PsbtCountInvalid: null,
  PublicKeyInvalid: null,
  ScopeInvalid: null,
  SeedProtectionInvalid: null,
  SeedProtectionMismatch: null,
  TooManyWallets: null,
  TransactionDropped: null,
  TransactionNotFound: null,
  TxidInvalid: null,
  WalletNotFound: null,
  WalletPaymentPending: null,
  // The device account of a BitBox02 (/wallet/hardware): the proof that binds it, and a payment from its coins.
  WalletNotDeviceAccount: null,
  ProofInvalid: PASSKEY_ERROR_PROOF_INVALID,
  ProofRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  ProofRequired: PASSKEY_ERROR_PROOF_REQUIRED,
  // Listed by @dfx.swiss/core 2.0.0-beta.18 (DFXswiss/packages#440): the key sets of /wallet/ultra.
  KeyFingerprintRepeated: PASSKEY_ERROR_KEYS_OF_ONE_DEVICE,
  SecondProofRequired: PASSKEY_ERROR_SECOND_PROOF,
  WalletSeedExists: null,
  // Listed by @dfx.swiss/core of DFXswiss/packages#325: wallet-api's refusals of a descriptor wallet.
  DescriptorChecksumInvalid: PASSKEY_ERROR_DESCRIPTOR_CHECKSUM,
  DescriptorKindNotSupported: PASSKEY_ERROR_DESCRIPTOR_KIND,
  // The speed-up routes (wallet-api feature bitcoinSpeedUp, DFXswiss/packages#350). PaymentSpentOnward also counts a
  // payment that is only prepared, so it has its own text. ParentIsOutgoingPayment answers an incoming row that is a
  // payment of the account (the route asks account-wide and without a time window; the account answer lists outbox rows
  // per wallet, of the last 7 days and at most 50). Codes the send or cancel flow answers too and that mean something else for a speed-up are in
  // SPEED_UP_ERROR_TEXTS.
  SpeedUpNotPossible: PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  PaymentAlreadyConfirmed: PASSKEY_ERROR_SPEED_UP_CONFIRMED,
  PaymentSpentOnward: PASSKEY_ERROR_SPEED_UP_SPENT_ONWARD,
  PaymentNotReplaceable: PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  FeeRateTooLow: PASSKEY_ERROR_SPEED_UP_RATE_TOO_LOW,
  SpeedUpSendsEverything: PASSKEY_ERROR_SPEED_UP_NO_FUNDS,
  ParentNotFound: PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  ParentConfirmed: PASSKEY_ERROR_SPEED_UP_CONFIRMED,
  ParentReplaced: PASSKEY_ERROR_SPEED_UP_SENDER_REPLACED,
  ParentIsOutgoingPayment: PASSKEY_ERROR_SPEED_UP_OWN_PAYMENT,
  OutputNotSpendable: PASSKEY_ERROR_SPEED_UP_NOT_POSSIBLE,
  OutputAlreadySpent: PASSKEY_ERROR_SPEED_UP_ALREADY_SPENT,
  OutputBelowCost: PASSKEY_ERROR_SPEED_UP_TOO_SMALL,
  AncestryUnknown: PASSKEY_ERROR_SPEED_UP_ANCESTRY,
  ParentFeeSufficient: PASSKEY_ERROR_SPEED_UP_RATE_PAID,
  PaymentSpedUp: PASSKEY_ERROR_SPEED_UP_SPED_UP,
  // wallet-api README "Sales": a `sale` of a prepare the app built wrongly (the Sell page never sends one); nothing was
  // stored, so the general sentence shows and the code goes to the diagnostic.
  SaleInvalid: null,
  // The same for the `swap` of a payment to DFX (wallet-api feature dfxSwap): nothing was stored or sent. The page of the
  // swap says that nothing was sent.
  SwapInvalid: null,
  // Listed by @dfx.swiss/core 2.0.0-beta.15 to beta.21: the details of one asset, which the app does not offer yet, so
  // the general sentence shows and the code goes to the diagnostic. The key proofs of a wallet of own keys
  // (ProofRequired, SecondProofRequired, KeyFingerprintRepeated, ProofInvalid, ProofRateLimited) have their own texts
  // above, with the wallets of own keys.
  AssetNotFound: null,
  // The e-mail routes of DFXswiss/wallet-api#183 (feature emailPasswordLogin), listed by @dfx.swiss/core of
  // DFXswiss/packages#356. The e-mail steps (passkey-email.tsx) read the retry time of the rate limit themselves.
  // wallet-api#176: no confirmation key of the e-mail account yet; the wallet client signs the account in again and
  // confirms once more (wallet-client.ts), so the general sentence shows only when that fails too.
  ConfirmationKeyMissing: null,
  EmailInvalid: PASSKEY_ERROR_EMAIL_INVALID,
  EmailLoginFailed: PASSKEY_ERROR_EMAIL_LOGIN_FAILED,
  EmailLoginRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  EmailTaken: PASSKEY_ERROR_EMAIL_TAKEN,
  // Listed by @dfx.swiss/core 1.1.0-beta.2: the e-mail routes switched on without their configuration; the proof, the
  // key or the account kind of a request the package built wrongly: nothing the person can fix.
  EmailLoginNotConfigured: PASSKEY_ERROR_UNAVAILABLE,
  LoginProofInvalid: null,
  ConfirmPublicKeyInvalid: null,
  EmailAccountRequired: null,
  // wallet-api feature transactionPasskeyConfirmation: a signed submit without a confirmation (wallet-api switched the
  // feature on after this tab read it as off; the next payment reads it again) and one whose confirmation wallet-api
  // refused. Nothing was queued either way.
  TransactionConfirmationRequired: PASSKEY_ERROR_CONFIRMATION_REQUIRED,
  TransactionConfirmationInvalid: PASSKEY_ERROR_CONFIRMATION_FAILED,
  // Listed by @dfx.swiss/core 1.0.0-beta.30. Wallet names and settings (wallet-api features walletNames,
  // walletSettings): a name wallet-api refuses, and the rate limit of the settings route. The wallet list sheet shows
  // its own text for a name the wallet cannot keep (WalletNameNotSupported, passkey-wallets-sheet.tsx).
  WalletNameInvalid: PASSKEY_ERROR_WALLET_NAME,
  WalletNameNotSupported: null,
  WalletSettingsRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  // The Waystone routes (wallet-api switch waystoneRegtest, @dfx.swiss/core 1.2.0-beta.4): only the Waystone network of
  // the wallet (passkey-waystone.tsx) calls them, through the package, and it reads the package's own codes
  // (src/util/waystone-wallet.ts) and shows its own sentences. Should one reach the general text, the general sentence
  // shows and the code goes to the diagnostic.
  WaystoneAddressMismatch: null,
  WaystoneAddressMissing: null,
  WaystoneAmountInvalid: null,
  WaystoneDestinationInvalid: null,
  WaystoneFaucetLimited: null,
  // The shared mode of DFXswiss/wallet-api#211 has no faucet; the wallet's Waystone network offers none at all.
  WaystoneFaucetUnavailable: null,
  WaystoneInsufficientFunds: null,
  // The hard cut of DFXswiss/wallet-api#231 (not yet named by @dfx.swiss/core's WalletApiErrorCode): the Waystone
  // network maps these from the cause of the package's error and shows its own sentences.
  WaystoneKeyTypeRetired: null,
  WaystoneNodeUnavailable: null,
  WaystonePrepareExpired: null,
  WaystonePrepareNotFound: null,
  WaystonePrepareStale: null,
  WaystonePrepareUsed: null,
  WaystonePublicKeyInvalid: null,
  WaystoneRateLimited: null,
  WaystoneRegtestUnavailable: null,
  WaystoneRequestInvalid: null,
  // DFXswiss/wallet-api#224: another stable address of the account, which the Waystone network maps itself.
  WaystoneStableAddressLocked: null,
  WaystoneStableAddressRequired: null,
  WaystoneTransactionMismatch: null,
  WaystoneUtxoLocked: null,
  WaystoneWitnessInvalid: null,
  // The Spark send and the destination check of wallet-api, as the wallet package lists them. The screens of these flows show wallet-api's own sentence (`userMessage`) first;
  // these texts stand where a caller has only the code.
  DestinationExpired: PASSKEY_ERROR_REQUEST_EXPIRED,
  DestinationOtherNetwork: PASSKEY_ERROR_DESTINATION,
  DestinationRateLimited: PASSKEY_ERROR_RATE_LIMITED,
  DestinationUnrecognized: PASSKEY_ERROR_DESTINATION,
  DestinationUnsupported: PASSKEY_ERROR_DESTINATION,
  SparkAmountConflict: PASSKEY_ERROR_AMOUNT,
  SparkAmountInvalid: PASSKEY_ERROR_AMOUNT,
  SparkInvoiceExpired: PASSKEY_ERROR_REQUEST_EXPIRED,
  SparkRequestIdConflict: null,
  // Scan to pay (wallet-api `/v1/wallet/lnurl/lookups` and a Spark send with `lookupId`).
  LnurlLookupTooMany: PASSKEY_ERROR_LOOKUP_TOO_MANY,
  LnurlLookupRateLimited: PASSKEY_ERROR_LOOKUP_RATE_LIMITED,
  LnurlLookupNotFound: PASSKEY_ERROR_LOOKUP_NOT_FOUND,
  LnurlLookupNotReady: PASSKEY_ERROR_LOOKUP_NOT_READY,
  LnurlLookupFailed: PASSKEY_ERROR_LOOKUP_FAILED,
  SparkLookupConflict: PASSKEY_ERROR_LOOKUP_CONFLICT,
  // OpenCryptoPay (wallet-api `/v1/wallet/open-crypto-pay`, DFXswiss/packages#446). The end of a quote must not read as a
  // payment to prepare again (passkey-submit.ts).
  OpenCryptoPayNotFound: PASSKEY_ERROR_LOOKUP_NOT_FOUND,
  OpenCryptoPayNotReady: PASSKEY_ERROR_LOOKUP_NOT_READY,
  OpenCryptoPayMethodUnavailable: PASSKEY_ERROR_OPEN_CRYPTO_PAY_METHOD,
  OpenCryptoPayUnresolved: PASSKEY_ERROR_OPEN_CRYPTO_PAY_UNRESOLVED,
  OpenCryptoPayNotRecoverable: PASSKEY_ERROR_OPEN_CRYPTO_PAY_NOT_RECOVERABLE,
  OpenCryptoPayExpired: PASSKEY_ERROR_OPEN_CRYPTO_PAY_EXPIRED,
  OpenCryptoPayRateLimited: PASSKEY_ERROR_LOOKUP_RATE_LIMITED,
  // The EVM payment routes (wallet-api `docs/evm-foundation.md`, section 10). `WouldRevert` and
  // `InsufficientFundsForFee` are no answers with a status but the `refusal` of a prepared payment.
  EvmNetworkUnknown: PASSKEY_ERROR_UNAVAILABLE,
  // wallet-api does not have the wallet's EVM address yet; the address sync of the wallet brings it.
  AddressNotRegistered: PASSKEY_ERROR_SYNCING,
  AssetUnsupported: PASSKEY_ERROR_EVM_ASSET,
  // Of a first submit; a speed-up or a cancellation has its own sentence (EVM_REPLACEMENT_ERROR_TEXTS).
  NonceTaken: PASSKEY_ERROR_NOT_SENT,
  WouldRevert: PASSKEY_ERROR_EVM_WOULD_REVERT,
  InsufficientFundsForFee: PASSKEY_ERROR_EVM_FEE_FUNDS,
  // The price, chart and position of one asset: it has no price source. The page of an asset (passkey-asset-details.tsx)
  // reads AssetNotFound, which stands above, itself and shows its own sentence.
  AssetWithoutPrice: null,
};

// Every `WalletError.code` of @dfx.swiss/wallet (DFXswiss/packages, packages/wallet/src/util/errors.ts and its
// subclasses): the installed 2.0.0-beta.50 (a test scans its build), the earlier 0.2.x and the branches develop and main
// of the packages repository. Then the names of the DOMExceptions a WebAuthn ceremony rejects with: every passkeyMessage() call
// site that can reject with a DOMException runs a passkey ceremony (the address copy, whose refused clipboard is a
// NotAllowedError too, shows its own text).
export const WALLET_PACKAGE_ERROR_TEXTS: Readonly<Record<string, string | null>> = {
  'amount-below-dust': PASSKEY_ERROR_DUST,
  'async-key-use': null,
  'cancel-mismatch': PASSKEY_ERROR_CANCEL_MISMATCH,
  'ceremony-cancelled': PASSKEY_ERROR_NOT_CONFIRMED,
  'ceremony-superseded': PASSKEY_ERROR_NOT_CONFIRMED,
  'chain-unavailable': PASSKEY_ERROR_UNAVAILABLE,
  'confirm-required': null,
  // The passkey confirmation was begun for another payment than the one this device signs (DFXswiss/packages#351):
  // no ceremony ran, nothing was signed, and the payment was released.
  'confirmation-mismatch': PASSKEY_ERROR_CONFIRMATION_FAILED,
  // BitcoinSend with the passkey gate refuses to sign a payment its gate did not confirm, or whose PSBT changed after
  // the gate (DFXswiss/packages#351, #358): nothing was signed or sent.
  'confirmation-required': PASSKEY_ERROR_CONFIRMATION_FAILED,
  // wallet-api refused the begin because its feature transactionPasskeyConfirmation is off now (DFXswiss/packages#358):
  // no ceremony ran, nothing was signed, the payment was released; the next payment reads the feature again.
  'confirmation-unavailable': PASSKEY_ERROR_CONFIRMATION_FAILED,
  'credential-ambiguous': PASSKEY_ERROR_DID_NOT_UNLOCK,
  'credential-mismatch': PASSKEY_ERROR_DID_NOT_UNLOCK,
  // A confirmation without the passkey of the session: refused before anything is sent.
  'credential-required': PASSKEY_ERROR_CONFIRMATION_NO_PASSKEY,
  'csprng-unavailable': null,
  'embedded-context': PASSKEY_ERROR_FRAMED,
  'foreign-input': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'in-app-browser': PASSKEY_ERROR_IN_APP,
  'insufficient-funds': PASSKEY_ERROR_FUNDS,
  'invalid-address': PASSKEY_ERROR_DESTINATION,
  'invalid-amount': PASSKEY_ERROR_AMOUNT,
  'invalid-bolt11': PASSKEY_ERROR_DESTINATION,
  'invalid-derivation-path': null,
  'invalid-endpoint': null,
  'invalid-evm-address': null,
  'invalid-fee-rate': PASSKEY_ERROR_FEE_RATE,
  'invalid-jwt': PASSKEY_ERROR_SESSION,
  'invalid-message': null,
  'invalid-mnemonic': null,
  'invalid-network': null,
  'invalid-prf-output': PASSKEY_ERROR_PRF,
  'invalid-psbt': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'invalid-public-key': null,
  'invalid-spark-address': null,
  'invalid-storage-key': null,
  'invalid-transaction': null,
  'invalid-utxo': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'invalid-wallet-name': PASSKEY_ERROR_WALLET_NAME,
  'key-unavailable': PASSKEY_ERROR_SESSION,
  'keyring-wiped': PASSKEY_ERROR_SESSION,
  'login-message-mismatch': PASSKEY_ERROR_LOGIN_MISMATCH,
  'login-text-refused': PASSKEY_ERROR_LOGIN_MISMATCH,
  // The checks of the previous transactions run before the device signs an input.
  'missing-previous-transaction': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'network-not-allowed': null,
  'no-credential': PASSKEY_ERROR_NOT_CONFIRMED,
  // WalletApiAuth refused the passkey after wallet-api's answer; that answer (`refusal`: PasskeyCredentialRevoked or
  // PasskeyCredentialNotFound) names the reason and wins when it has a text (DEFERRING_CODES).
  'passkey-refused': PASSKEY_ERROR_REVOKED,
  'platform-unsupported': PASSKEY_ERROR_PLATFORM,
  'prepare-mismatch': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'previous-output-mismatch': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'previous-transaction-mismatch': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'prf-mismatch': PASSKEY_ERROR_PRF,
  'prf-unavailable': PASSKEY_ERROR_PRF,
  'provider-error': PASSKEY_ERROR_UNREACHABLE,
  'provider-invalid': null,
  'provider-unavailable': PASSKEY_ERROR_UNREACHABLE,
  'seed-mismatch': PASSKEY_ERROR_SEED_MISMATCH,
  'send-cancelled': PASSKEY_ERROR_CANCELLED,
  'signing-failed': null,
  'spark-account-missing': null,
  'spark-amount-invalid': PASSKEY_ERROR_AMOUNT,
  'spark-amount-out-of-range': PASSKEY_ERROR_AMOUNT,
  'spark-api-key-missing': PASSKEY_ERROR_UNAVAILABLE,
  'spark-claim-unknown': null,
  'spark-codec-invalid': null,
  'spark-comment-too-long': null,
  'spark-destination-unsupported': PASSKEY_ERROR_DESTINATION,
  'spark-disabled': PASSKEY_ERROR_UNAVAILABLE,
  // The Spark identity proof of the address sync (wallet 1.2.0-beta.7, DFXswiss/packages#388, also
  // 'spark-account-missing' above). A failure never keeps a wallet closed: in the sync of a PRF login or registration
  // it is the package's `addressSyncError`, and in the sync of a password or e-mail account after its seed check the
  // wallet opens the same way (syncPasswordRing in wallet-client.ts). The desk's own sync of the opened wallet tries
  // again and shows the fallback text when it fails too. The person can do nothing specific in either case.
  'spark-identity-challenge-invalid': null,
  'spark-identity-message-invalid': null,
  'spark-identity-mismatch': null,
  'spark-identity-signature-invalid': null,
  'spark-invalid-amount': null,
  'spark-not-connected': null,
  'spark-receive-failed': null,
  'spark-sdk-unavailable': PASSKEY_ERROR_UNREACHABLE,
  'spark-send-declined': PASSKEY_ERROR_CANCELLED,
  'spark-send-failed': PASSKEY_ERROR_NOT_SENT,
  'spark-send-mismatch': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'spark-session-not-running': PASSKEY_ERROR_UNREACHABLE,
  'spark-signer-closed': PASSKEY_ERROR_UNREACHABLE,
  'spark-target-unsupported': null,
  'spark-timeout': PASSKEY_ERROR_UNREACHABLE,
  'spark-token-unsupported': null,
  'spark-unknown-method': null,
  'spark-username-invalid': null,
  'storage-failed': PASSKEY_ERROR_STORAGE,
  'storage-unavailable': PASSKEY_ERROR_STORAGE,
  'submit-refused': PASSKEY_ERROR_NOT_SENT,
  'submit-unknown': PASSKEY_ERROR_OUTCOME_UNKNOWN,
  // Thrown after signing, before anything is submitted.
  'txid-mismatch': PASSKEY_ERROR_NOT_SENT,
  'unknown-address': null,
  'unsupported-sighash': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'user-activation-missing': PASSKEY_ERROR_NOT_CONFIRMED,
  'wrong-origin': PASSKEY_ERROR_WRONG_HOST,
  // Added in @dfx.swiss/wallet 1.0. Imported seeds and encrypted secrets (M-03) are not offered by the app yet; their
  // own texts come with those changes. The block sheet catches `last-credential` (M-05) itself and asks again.
  'encrypted-secret-unreadable': null,
  'import-duplicate': null,
  'import-limit-reached': null,
  'import-not-found': null,
  'import-payment-pending': null,
  'import-registered-elsewhere': null,
  'import-syncing': PASSKEY_ERROR_SYNCING,
  'import-unavailable-no-prf': PASSKEY_ERROR_PRF,
  'invalid-descriptor': null,
  'invalid-encrypted-secret': null,
  'invalid-import-name': null,
  'invalid-imported-seed': null,
  'last-credential': null,
  'webcrypto-unavailable': null,
  // Password wallets (a wrong or too short password and the rate limit get the texts of passkeyPasswordError in
  // passkey-password.tsx first), private-key and extended-key wallets and the wallet management of
  // @dfx.swiss/wallet 1.0: the other codes have no text of their own yet.
  'extended-key-script-type-conflict': null,
  'extended-key-wrong-network': null,
  'extended-private-key': null,
  'invalid-extended-key': null,
  'invalid-kdf': null,
  'invalid-password': null,
  'invalid-private-key': null,
  'invalid-private-key-wallet': null,
  'invalid-wallet-seed': null,
  'kdf-too-weak': null,
  'plaintext-secret-refused': null,
  'private-key-needs-passkey': null,
  'private-key-wrong-network': null,
  'seed-protection-mismatch': null,
  'wallet-locked': null,
  'wallet-not-found': null,
  'wallet-payment-pending': null,
  'wallet-seed-exists': null,
  'wallet-seed-missing': null,
  'weak-password': null,
  // ImportMnemonicError of the recovery words Add wallet adds (WalletManagement.addSeed, imported-seed/bip39).
  'mnemonic-checksum': PASSKEY_ERROR_SEED_INVALID,
  'mnemonic-electrum': PASSKEY_ERROR_SEED_ELECTRUM,
  'mnemonic-empty': PASSKEY_ERROR_SEED_EMPTY,
  'mnemonic-unknown-word': PASSKEY_ERROR_SEED_INVALID,
  'mnemonic-word-count': PASSKEY_ERROR_SEED_WORD_COUNT,
  // Added in @dfx.swiss/wallet 1.0.0-beta.10. The hardware wallet page reads every `hardware-*` code through
  // DEVICE_ERROR_TEXT (PASSKEY_DEVICE_ERROR_TEXTS), so none has a text here; the options codes are mistakes of the caller.
  'async-signer': null,
  'hardware-account-mismatch': null,
  'hardware-address-mismatch': null,
  'hardware-cancelled': null,
  'hardware-device-error': null,
  'hardware-firmware-outdated': null,
  'hardware-invalid-answer': null,
  'hardware-invalid-message': null,
  'hardware-not-connected': null,
  'hardware-not-selected': null,
  'hardware-sdk-unavailable': null,
  'hardware-unsupported-output': null,
  'invalid-device-unlock-days': null,
  'invalid-fingerprint': null,
  'invalid-options': null,
  'invalid-xpub': null,
  'password-required': null,
  'unsupported-script-type': null,
  // The prepared transaction names an input or change output without a derivation of this account; refused before
  // signing.
  'missing-derivation': PASSKEY_ERROR_PAYMENT_MISMATCH,
  // The signature check after signing failed; thrown before anything is submitted.
  'invalid-signature': PASSKEY_ERROR_NOT_SENT,
  'signature-missing': PASSKEY_ERROR_NOT_SENT,
  'signed-psbt-mismatch': PASSKEY_ERROR_NOT_SENT,
  // Added in @dfx.swiss/wallet of DFXswiss/packages#325: the device's check of a descriptor (addDescriptor and the
  // recognition), before anything is sent.
  'descriptor-checksum': PASSKEY_ERROR_DESCRIPTOR_CHECKSUM,
  'descriptor-not-supported': PASSKEY_ERROR_DESCRIPTOR_KIND,
  // Added in @dfx.swiss/wallet of DFXswiss/packages#356: an e-mail address the package refuses before any request, and
  // the password prompt of the e-mail gate (emailPasswordConfirmer) that the person closed; nothing was signed. Only
  // the e-mail gate throws `confirmation-cancelled` (email-wallet/email-confirmation.js of 1.1.0-beta.2), so its text
  // names no passkey.
  'invalid-email': PASSKEY_ERROR_EMAIL_INVALID,
  'confirmation-cancelled': PASSKEY_ERROR_PASSWORD_CONFIRMATION_CANCELLED,
  // Added in @dfx.swiss/wallet 1.0.0-beta.36. A name wallet-api cannot keep for this wallet (the wallet list sheet shows
  // its own text), the device's check of a prepared speed-up, before anything is signed, and an address list of the
  // request that is no list (a mistake of the caller).
  'wallet-name-not-supported': null,
  'invalid-addresses': null,
  'speed-up-mismatch': PASSKEY_ERROR_SPEED_UP_MISMATCH,
  // Added in @dfx.swiss/wallet 1.2.0-beta.2: the package's own checks of the Lightning address (an answer of wallet-api it
  // cannot read, a domain or key that is not one). The Receive screen then shows no Lightning address; the Spark address
  // with copy and share stays.
  'spark-answer-invalid': null,
  'invalid-lightning-address': null,
  // Added in @dfx.swiss/wallet 1.2.0-beta.1 (DFXswiss/packages#376): codes of the package's Waystone classes; the Waystone
  // network of the wallet maps them to its own sentences (passkey-waystone.tsx, src/util/waystone-wallet.ts).
  'waystone-feature-disabled': null,
  'waystone-prepare-mismatch': null,
  'waystone-regtest-unavailable': null,
  'waystone-request-failed': null,
  // Added in @dfx.swiss/wallet 1.2.0-beta.6 (DFXswiss/packages#387): the derivation of the stable Waystone key refuses a
  // seed of another length. Only the Waystone network reaches it, through WaystoneTripleWallet, and shows its own
  // sentence; here it is the general one.
  'invalid-seed': null,
  // The device's checks of an OpenCryptoPay payment (DFXswiss/packages#446): not ready to be paid, a prepared
  // transaction or submit answer of another payment, and a payment whose outcome is unknown.
  'open-crypto-pay-not-ready': PASSKEY_ERROR_LOOKUP_NOT_READY,
  'open-crypto-pay-mismatch': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'open-crypto-pay-outcome': PASSKEY_ERROR_OUTCOME_UNKNOWN,
  // Added between @dfx.swiss/wallet 2.0.0-beta.14 and 2.0.0-beta.37. A Lightning send the person cancelled before their
  // yes, and a signed payment whose second confirmation was declined or failed: nothing was sent either way. The second
  // names no passkey, because an e-mail account confirms with its password; its cause says more where it can
  // (DEFERRING_CODES, and the gate's own texts in passkeyErrorText).
  'spark-send-cancelled': PASSKEY_ERROR_CANCELLED,
  'confirmation-failed': PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
  AbortError: PASSKEY_ERROR_NOT_CONFIRMED,
  NotAllowedError: PASSKEY_ERROR_NOT_CONFIRMED,
  TimeoutError: PASSKEY_ERROR_NOT_CONFIRMED,
  InvalidStateError: PASSKEY_ERROR_ALREADY_REGISTERED,
  NotSupportedError: PASSKEY_ERROR_PLATFORM,
  SecurityError: PASSKEY_ERROR_WRONG_HOST,
  // Thrown by the wallet package: the passkey that confirms a Lightning send gave no assertion, a Lightning send that
  // is still open or has expired, and two faults of the Spark signer protocol.
  'passkey-declined': PASSKEY_ERROR_CONFIRMATION_CANCELLED,
  'spark-request-id-invalid': null,
  'spark-send-expired': PASSKEY_ERROR_EXPIRED,
  'spark-send-open': PASSKEY_ERROR_INVOICE_OPEN,
  'spark-signer-timeout': PASSKEY_ERROR_UNREACHABLE,
  // The binding fee (owner decision Q5): a package or transaction that is no longer the confirmed one is not signed.
  'confirmed-payment-changed': PASSKEY_ERROR_FEE_CHANGED,
  'spark-fee-increased': PASSKEY_ERROR_FEE_CHANGED,
  // Size limits of a Lightning payment: the device's own (`spark-send-too-large`), wallet-api's for a send
  // (`leaf-limit`, the `errorCode` of the send; `answer-too-large` is the answer of the device, not the amount) and
  // for an incoming transfer (`claim-leaf-limit`, `claim-answer-too-large`, the `errorCode` of the wallet state).
  'spark-send-too-large': PASSKEY_ERROR_SEND_TOO_LARGE,
  'leaf-limit': PASSKEY_ERROR_SEND_TOO_LARGE,
  'answer-too-large': PASSKEY_ERROR_ANSWER_TOO_LARGE,
  'claim-leaf-limit': PASSKEY_ERROR_CLAIM_TOO_LARGE,
  'claim-answer-too-large': PASSKEY_ERROR_CLAIM_TOO_LARGE,
  'spark-send-rate-limited': PASSKEY_ERROR_SEND_RATE_LIMITED,
  'spark-send-gone': PASSKEY_ERROR_SEND_GONE,
  // The leaf swap of a Lightning payment: the device refuses a swap above the cap before the user is asked, and a
  // package after the swap that is not the confirmed payment.
  'spark-swap-too-large': PASSKEY_ERROR_SWAP_CAP,
  'spark-swap-changed': PASSKEY_ERROR_SWAP_CHANGED,
  // The device rebuilds what it signs from the sign context: a request it cannot rebuild, or a transaction it cannot
  // read, is not signed (`mismatch` names the reason, for the diagnostic only).
  'spark-sighash-mismatch': PASSKEY_ERROR_SIGN_CHECK,
  'spark-tx-invalid': PASSKEY_ERROR_SIGN_CHECK,
  // A package the device would sign without the user's yes that stands.
  'spark-send-unconfirmed': PASSKEY_ERROR_SEND_UNCONFIRMED,
  // A Lightning receive whose payment request is not the wallet's own.
  'spark-receive-mismatch': PASSKEY_ERROR_RECEIVE_MISMATCH,
  // Scan to pay: the invoice of a lookup that does not pass the device's check before it signs.
  'spark-lnurl-mismatch': PASSKEY_ERROR_LNURL_MISMATCH,
  // The device could not ask the server of the payment request itself (owner decision D1); nothing was signed.
  'spark-lnurl-unreachable': PASSKEY_ERROR_LNURL_UNREACHABLE,
  'spark-destination-mismatch': PASSKEY_ERROR_DESTINATION_NOT_SCANNED,
  'spark-send-unbound': PASSKEY_ERROR_SEND_UNBOUND,
  'spark-send-signed': PASSKEY_ERROR_SEND_SIGNED,
  // wallet-api closed a Lightning send that carried no passkey confirmation (transactionPasskeyConfirmation).
  'transaction-confirmation-restart': PASSKEY_ERROR_PASSKEY_RESTART,
  'passkey-challenge-expired': PASSKEY_ERROR_PASSKEY_EXPIRED,
  'passkey-challenge-used': PASSKEY_ERROR_PASSKEY_EXPIRED,
  'passkey-not-started': PASSKEY_ERROR_PASSKEY_NOT_STARTED,
  // Added in @dfx.swiss/wallet 2.0.0-beta.10 (DFXswiss/packages#405): BitcoinSend re-checks the prepared transaction
  // after the review and again right before the signature, and runs the app's check after the passkey ceremony. Each
  // refusal signs nothing and releases the prepared transaction. A prepare wallet-api says can no longer be sent
  // (`prepare-expired`) has the text of wallet-api's PrepareExpired; one that changed after its
  // review the text of a payment that no longer matches what was confirmed. Cancel payment names the three in the words
  // of the cancellation (passkey-cancel-payment.tsx).
  'prepare-expired': PASSKEY_ERROR_PREPARE_ENDED,
  'prepare-changed': PASSKEY_ERROR_SWAP_CHANGED,
  'sign-check-refused': PASSKEY_ERROR_SIGN_CHECK_REFUSED,
  // Added in @dfx.swiss/wallet 2.0.0-beta.25 (DFXswiss/packages#439), the device account. The connected BitBox02 is not
  // the account of the wallet; the receive address wallet-api names is not the one this device derives, or is used
  // already. The failed second confirmation of a signed payment (`confirmation-failed`) has its text above.
  'account-mismatch': PASSKEY_ERROR_FOREIGN_DEVICE,
  'receive-address-mismatch': PASSKEY_ERROR_WALLET_NOT_LOADED,
  'receive-address-used': PASSKEY_ERROR_WALLET_NOT_LOADED,
  // Added in @dfx.swiss/wallet 2.0.0-beta.28 (DFXswiss/packages#440), the 2-of-3 multisig wallets of own keys: what the
  // package reads of a descriptor or of the keys of a setup, a signer that is no key of the wallet or has signed already,
  // and a combine answer that counts other signatures than this device verified (nothing is submitted then).
  'multisig-not-supported': PASSKEY_ERROR_MULTISIG_ONLY,
  'multisig-key-origin-missing': PASSKEY_ERROR_KEY_ORIGIN,
  'multisig-key-repeated': PASSKEY_ERROR_KEYS_OF_ONE_DEVICE,
  'multisig-wallet-key-missing': null,
  'multisig-signer-unknown': PASSKEY_ERROR_NOT_IN_WALLET,
  'multisig-already-signed': PASSKEY_ERROR_DEVICE_SIGNED,
  'combine-mismatch': PASSKEY_ERROR_NOT_SENT,
  // EvmSend of @dfx.swiss/wallet 2.0.0-beta.50: the device's own check of a payment on an EVM network. Every
  // refusal of an answer that is not the payment the user asked for reads the same. `account-mismatch` of an EVM
  // payment has its text in evmErrorText (passkey-evm-error-text.ts): the code above is the one of the device account.
  'evm-access-list': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-call-data-length': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-contract-creation': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-dirty-address': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-invalid-call-data': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-invalid-gas-limit': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-invalid-number': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-invalid-quantity': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-missing-nonce': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-missing-replaced-nonce': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-type-not-allowed': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-unexpected-call-data': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-unexpected-field': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-unexpected-value': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-unknown-action': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-unknown-call': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-unlimited-approval': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-unreadable-input': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-unsupported-type': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-wrong-amount': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-wrong-chain': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-wrong-contract': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-wrong-nonce': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-wrong-recipient': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-wrong-sender': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-wrong-signing-hash': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'invalid-evm-transaction': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'invalid-rlp': PASSKEY_ERROR_PAYMENT_MISMATCH,
  'evm-invalid-intent': PASSKEY_ERROR_AMOUNT,
  'evm-contract-not-pinned': PASSKEY_ERROR_EVM_ASSET,
  'evm-unsupported-chain': PASSKEY_ERROR_EVM_ASSET,
  'evm-invalid-address': PASSKEY_ERROR_DESTINATION,
  'evm-invalid-recipient': PASSKEY_ERROR_DESTINATION,
  'evm-invalid-destination': PASSKEY_ERROR_DESTINATION,
  'evm-destination-amount': PASSKEY_ERROR_DESTINATION,
  'evm-destination-function': PASSKEY_ERROR_DESTINATION,
  'evm-destination-mismatch': PASSKEY_ERROR_DESTINATION,
  'evm-destination-name': PASSKEY_ERROR_DESTINATION,
  'evm-destination-parameter': PASSKEY_ERROR_DESTINATION,
  'evm-estimate-timeout': PASSKEY_ERROR_EVM_ESTIMATE,
  'evm-fee-too-high': PASSKEY_ERROR_EVM_FEE_TOO_HIGH,
  'evm-priority-fee-too-high': PASSKEY_ERROR_EVM_FEE_TOO_HIGH,
  'evm-fee-not-raised': PASSKEY_ERROR_EVM_FEE_NOT_RAISED,
  'evm-replacement-unproven': PASSKEY_ERROR_EVM_UNPROVEN,
  // The `refusal` of wallet-api names the reason and wins when it has a text (DEFERRING_CODES).
  'evm-payment-refused': PASSKEY_ERROR_EVM_REFUSED,
  // The signature check of this device; nothing was submitted.
  'evm-signature-invalid': PASSKEY_ERROR_NOT_SENT,
};

// A wrapper whose cause names the reason better: `submit-refused` carries wallet-api's refusal (for example
// `PrepareExpired`), `provider-unavailable` the answer it could not use, `passkey-refused` wallet-api's answer to the
// passkey, `confirmation-failed` the failure of the second confirmation, `evm-payment-refused` wallet-api's reason not to
// prepare a payment. `submit-unknown` is no such wrapper: its cause may be a network error, and the payment may have gone
// out all the same.
const DEFERRING_CODES = [
  'submit-refused',
  'provider-unavailable',
  'passkey-refused',
  'confirmation-failed',
  'evm-payment-refused',
];

// Where an SDK error may carry the wallet-api body or the error it wraps (and `refusal` of the wallet package's
// PasskeyRefusedError), and how deep: a self-referencing error cannot loop. passkeyUnknownCredential and
// passkeyPrfUnsupported (passkey-host.ts) decide by the code found here too.
const WRAPPED_ERROR_KEYS = ['cause', 'body', 'data', 'error', 'response', 'refusal'];
const MAX_WRAP_DEPTH = 3;

// An answer of @dfx.swiss/core without a code: status 0 is a network failure, 408 and the gateway statuses mean
// wallet-api itself did not answer (section 9.2 of the gap analysis), and 429 a rate limit. A 401 without a code is not
// wallet-api's (its 401s carry SessionRequired, SessionInvalid or PasskeyCredentialRevoked) but, for example, the
// DFX API's during a buy or sell, so it gets no session text.
const STATUS_TEXTS: Readonly<Record<number, string>> = {
  0: PASSKEY_ERROR_UNREACHABLE,
  408: PASSKEY_ERROR_UNREACHABLE,
  429: PASSKEY_ERROR_RATE_LIMITED,
  502: PASSKEY_ERROR_UNREACHABLE,
  503: PASSKEY_ERROR_UNREACHABLE,
  504: PASSKEY_ERROR_UNREACHABLE,
};

type ErrorLink = { code?: string; reason?: string; status?: number; message?: string };

let lastUnshown: string | undefined;

function has(table: object, key: string | number): boolean {
  return Object.prototype.hasOwnProperty.call(table, key);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
}

function link(value: Record<string, unknown>): ErrorLink {
  const code = typeof value.code === 'string' && value.code !== '' ? value.code : undefined;
  const name = typeof value.name === 'string' && has(WALLET_PACKAGE_ERROR_TEXTS, value.name) ? value.name : undefined;
  const status = typeof value.statusCode === 'number' ? value.statusCode : undefined;
  const message = typeof value.message === 'string' ? value.message : undefined;
  const reason = typeof value.reason === 'string' ? value.reason : undefined;
  return { code: code ?? name, reason, status, message };
}

// The error and the errors it wraps, outermost first.
function chain(error: unknown): ErrorLink[] {
  const links: ErrorLink[] = [];
  let current = record(error);
  for (let depth = 0; current !== undefined && depth <= MAX_WRAP_DEPTH; depth += 1) {
    links.push(link(current));
    const from: Record<string, unknown> = current;
    const key = WRAPPED_ERROR_KEYS.find((candidate) => record(from[candidate]) !== undefined);
    current = key === undefined ? undefined : record(from[key]);
  }
  return links;
}

function known(code: string): boolean {
  return has(WALLET_API_ERROR_TEXTS, code) || has(WALLET_PACKAGE_ERROR_TEXTS, code);
}

function codeText(code: string): string | null {
  return has(WALLET_API_ERROR_TEXTS, code) ? WALLET_API_ERROR_TEXTS[code] : WALLET_PACKAGE_ERROR_TEXTS[code];
}

function shown(code: string): boolean {
  return known(code) && codeText(code) !== null;
}

function codesOf(error: unknown): string[] {
  return chain(error)
    .map((item) => item.code)
    .filter((code): code is string => code !== undefined);
}

// Whether an error is the refusal of a fee rate: wallet-api's FeeRateOutOfRange or the wallet package's own check,
// also when another error wraps it.
export function isFeeRateRefusal(error: unknown): boolean {
  return codesOf(error).some((code) => code === 'FeeRateOutOfRange' || code === 'invalid-fee-rate');
}

// The outermost known code, except a deferring wrapper with a code below it that has a text.
function chosenCode(codes: string[]): string | undefined {
  return codes.find(
    (code, index) => known(code) && !(DEFERRING_CODES.includes(code) && codes.slice(index + 1).some(shown)),
  );
}

// The code an error carries, for a caller that branches on it (CONTRIBUTING: handle each error by its `code`, never
// by its message): the code the text below is chosen by, else the outermost code, else undefined. A deferring
// wrapper whose inner code has no text (submit-refused around TransactionNotSigned) answers the wrapper's code.
export function passkeyErrorCode(error: unknown): string | undefined {
  const codes = codesOf(error);
  return chosenCode(codes) ?? codes[0];
}

// Whether the error is wallet-api's refusal `code` with the `reason`; the reason of another code decides nothing.
function refusedFor(error: unknown, code: string, reason: string): boolean {
  return passkeyErrorCode(error) === code && chain(error).some((item) => item.code === code && item.reason === reason);
}

// Whether wallet-api refused a prepare because it built exactly a transaction that was sent already (409
// PaymentUnresolved with `reason` `alreadySent`). Without that reason another payment is still being sent.
export function passkeyAlreadySent(error: unknown): boolean {
  return refusedFor(error, 'PaymentUnresolved', 'alreadySent');
}

// Whether the network refuses a transaction it had taken before (422 BroadcastRejected with `reason`
// `refusedAfterSent`): it may still be confirmed. Without that reason it was never sent.
export function passkeyRefusedAfterSent(error: unknown): boolean {
  return refusedFor(error, 'BroadcastRejected', 'refusedAfterSent');
}

// A password the wallet package could not open the seed with (EncryptedSecretUnreadableError `slot-auth-failed`). Here
// rather than in passkey-password.tsx, so the wallet client reads it without the screens.
export function passkeyPasswordWrong(error: unknown): boolean {
  const record = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : undefined;
  return record?.code === 'encrypted-secret-unreadable' && record.reason === 'slot-auth-failed';
}

// The codes of a confirmation whose texts above speak of the passkey: wallet-api's refusals at submit and the wallet
// package's refusals of a confirmation. An e-mail account has no passkey (owner decision of 2026-12-15): for its
// confirmation they read PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED instead; a passkey session keeps their texts.
const PASSKEY_WORDED_CONFIRMATION_CODES = new Set([
  'TransactionConfirmationRequired',
  'TransactionConfirmationInvalid',
  'confirmation-mismatch',
  'confirmation-required',
  'confirmation-unavailable',
  'credential-required',
]);

// The codes of a Lightning send whose texts above speak of the passkey (its prompt gave nothing, ran out or was not
// started, wallet-api closed the send for want of it or could not verify its answer), besides the codes above. A
// Lightning send reaches the page as the package's `sending` state, a code without the error the wallet client could
// mark, so the send page asks passwordConfirmationText for an e-mail session.
const SPARK_PASSWORD_CONFIRMATION_TEXTS: Readonly<Record<string, string>> = {
  'passkey-declined': PASSKEY_ERROR_PASSWORD_CONFIRMATION_CANCELLED,
  'transaction-confirmation-restart': PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
  'passkey-challenge-expired': PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
  'passkey-challenge-used': PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
  'passkey-not-started': PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
  ChallengeInvalid: PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
};

/**
 * The text of a code of an e-mail session's confirmation whose own text speaks of the passkey, in the words of the
 * password confirmation (owner decision of 2026-12-15); undefined for every other code, whose text names no passkey.
 */
export function passwordConfirmationText(code: string | undefined): string | undefined {
  if (code === undefined) return undefined;
  if (PASSKEY_WORDED_CONFIRMATION_CODES.has(code)) return PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED;
  return has(SPARK_PASSWORD_CONFIRMATION_TEXTS, code) ? SPARK_PASSWORD_CONFIRMATION_TEXTS[code] : undefined;
}

// The mark the wallet client puts on every failure of an e-mail session's confirmation and its submit
// (markPasswordConfirmation), on the error and on each error it wraps.
const PASSWORD_CONFIRMATION_MARK = 'passwordConfirmation';

// The error or an error it wraps carries the mark (a gate's failure may reach the screen wrapped by the package).
function passwordConfirmationMarked(error: unknown): boolean {
  let current = record(error);
  for (let depth = 0; current !== undefined && depth <= MAX_WRAP_DEPTH; depth += 1) {
    if (current[PASSWORD_CONFIRMATION_MARK] === true) return true;
    const from: Record<string, unknown> = current;
    const key = WRAPPED_ERROR_KEYS.find((candidate) => record(from[candidate]) !== undefined);
    current = key === undefined ? undefined : record(from[key]);
  }
  return false;
}

/**
 * Marks a failure of an e-mail session's confirmation or submit, and every error it wraps, so its texts name no
 * passkey. wallet-api's own sentence of such a refusal (`refusal.userMessage`, which the pages show first) is replaced
 * as well; its code stays, because the retry of a kept payment and the state of the switch decide by it.
 */
export function markPasswordConfirmation(error: unknown): void {
  let current = record(error);
  // wallet-api's refusal (`refusal`, one of WRAPPED_ERROR_KEYS) is its answer, not an error the app wraps: it gets only the
  // neutral sentence, never the mark.
  let isRefusal = false;
  for (let depth = 0; current !== undefined && depth <= MAX_WRAP_DEPTH; depth += 1) {
    if (!isRefusal) current[PASSWORD_CONFIRMATION_MARK] = true;
    const refusal = record(current.refusal);
    const worded = PASSKEY_WORDED_CONFIRMATION_CODES.has(String(refusal?.code));
    if (refusal && worded && typeof refusal.userMessage === 'string') {
      current.refusal = { ...refusal, userMessage: PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED };
    }
    const from: Record<string, unknown> = current;
    const key = WRAPPED_ERROR_KEYS.find((candidate) => record(from[candidate]) !== undefined);
    isRefusal = key === 'refusal';
    current = key === undefined ? undefined : record(from[key]);
  }
}

// The text for one error, or undefined when it has none of its own (the caller shows its fallback).
export function passkeyErrorText(error: unknown): string | undefined {
  const links = chain(error);
  const codes = codesOf(error);
  const chosen = chosenCode(codes);
  const own = links.find((item) => item.message !== undefined && PASSKEY_APP_ERROR_TEXTS.includes(item.message));
  // The gate's failure carries its text and no code, so the package's `confirmation-failed` around it reads as that text.
  if (chosen === 'confirmation-failed' && own?.message !== undefined) return own.message;
  // The password prompt of an e-mail session closed at that second confirmation: only the confirmation was declined, and
  // the text of `send-cancelled` would say that a payment was cancelled, which is false during a cancellation.
  if (chosen === 'send-cancelled' && codes[0] === 'confirmation-failed') {
    return PASSKEY_ERROR_PASSWORD_CONFIRMATION_CANCELLED;
  }
  if (chosen !== undefined && PASSKEY_WORDED_CONFIRMATION_CODES.has(chosen) && passwordConfirmationMarked(error)) {
    return PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED;
  }
  if (passkeyAlreadySent(error)) return PASSKEY_ERROR_ALREADY_SENT;
  if (passkeyRefusedAfterSent(error)) return PASSKEY_ERROR_REFUSED_AFTER_SENT;
  if (chosen !== undefined) {
    const text = codeText(chosen);
    if (text !== null) return text;
    lastUnshown = chosen;
    return undefined;
  }
  if (codes.length > 0) {
    lastUnshown = codes[0];
    return undefined;
  }
  const status = links.find((item) => item.status !== undefined)?.status;
  if (status !== undefined && has(STATUS_TEXTS, status)) return STATUS_TEXTS[status];
  if (own?.message !== undefined) return own.message;
  // No text is chosen by a message: a failed fetch reaches the wallet only through @dfx.swiss/core, which answers
  // it with status 0 (STATUS_TEXTS), and the wallet fetches nothing of its own (passkey-wallet-api-only.test.ts).
  if (status !== undefined) lastUnshown = `HTTP ${status}`;
  return undefined;
}

// For the login, whose every request goes to wallet-api: wallet-api answers every request with a code, an unknown
// route too (`HttpError`), so a 404 without a code came from the host in front of it, and wallet-api is not there.
export function passkeyLoginErrorText(error: unknown): string | undefined {
  const status = chain(error).find((item) => item.status !== undefined)?.status;
  if (status === 404 && codesOf(error).length === 0) return PASSKEY_ERROR_UNREACHABLE;
  return passkeyErrorText(error);
}

export function passkeyErrorMessage(error: unknown): string {
  return passkeyErrorText(error) ?? PASSKEY_ERROR_FALLBACK;
}

// The codes wallet-api answers a speed-up with that the send or cancel flow answers too, where the text of that flow is
// not true for a speed-up: a speed-up never changes the amount (PsbtTooLarge, InsufficientFunds), may be a child of an
// incoming transaction (TooManyUnconfirmedAncestors), and its PaymentNotFound names a transaction this app did not send.
export const SPEED_UP_ERROR_TEXTS: Readonly<Record<string, string>> = {
  PsbtTooLarge: PASSKEY_ERROR_SPEED_UP_TOO_LARGE,
  InsufficientFunds: PASSKEY_ERROR_SPEED_UP_FUNDS,
  TooManyUnconfirmedAncestors: PASSKEY_ERROR_SPEED_UP_CHAIN,
  PaymentNotFound: PASSKEY_ERROR_SPEED_UP_NOT_FOUND,
};

// The text of an error of the speed-up: its own text where the code means something else there, else the common one.
export function speedUpErrorMessage(error: unknown): string {
  const code = passkeyErrorCode(error);
  return code !== undefined && Object.prototype.hasOwnProperty.call(SPEED_UP_ERROR_TEXTS, code)
    ? SPEED_UP_ERROR_TEXTS[code]
    : passkeyErrorMessage(error);
}

// The code of the last error that showed the fallback, for the next diagnostic; never shown on the screen.
export function lastUnshownErrorCode(): string | undefined {
  return lastUnshown;
}

export function resetUnshownErrorCode(): void {
  lastUnshown = undefined;
}
