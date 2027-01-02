import type { EvmPaymentReview } from '@dfx.swiss/wallet';
import {
  PASSKEY_ERROR_CONFIRMATION_CANCELLED,
  PASSKEY_ERROR_CONFIRMATION_FAILED,
  PASSKEY_ERROR_CONFIRMATION_NO_PASSKEY,
  PASSKEY_ERROR_EVM_ESTIMATE,
  PASSKEY_ERROR_EVM_FEE_FUNDS,
  PASSKEY_ERROR_EVM_OTHER_ACCOUNT,
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_PASSWORD_CONFIRMATION_UNAVAILABLE,
  PASSKEY_ERROR_UNREACHABLE,
  PASSKEY_ERROR_WRONG_NETWORK,
  passkeyErrorCode,
  passkeyErrorMessage,
} from './passkey-error-text';
import type { EvmAsset } from './passkey-evm-assets';
import { formatAssetBalance } from './passkey-portfolio';

// The texts of a failed request or payment on an EVM network. The code of the error chooses the text as everywhere in
// the wallet (passkey-error-text.ts); the few common texts that name bitcoin read without it here.
export const EVM_ERROR_FALLBACK = 'Something went wrong. Your balance is safe. Please try again.';
export const EVM_ERROR_UNREACHABLE =
  'The wallet service cannot be reached right now. Your balance is safe. Check your connection and try again in a moment.';
export const EVM_ERROR_WRONG_NETWORK = 'This address belongs to another network.';
export const EVM_ERROR_NOT_REGISTERED =
  'The wallet service is still setting up your address on this network. Please try again in a moment.';
// wallet-api names the coin and the missing amount of a payment it refuses to prepare.
export const EVM_ERROR_FUNDS = 'Your balance on {{network}} is too low: {{missing}} are missing. Nothing was sent.';
export const EVM_ERROR_FEE_FUNDS =
  'The network fee on {{network}} is paid in {{coin}}, and your balance does not cover it: {{missing}} are missing. Nothing was sent.';

const EVM_TEXTS: Readonly<Record<string, string>> = {
  [PASSKEY_ERROR_FALLBACK]: EVM_ERROR_FALLBACK,
  [PASSKEY_ERROR_UNREACHABLE]: EVM_ERROR_UNREACHABLE,
  [PASSKEY_ERROR_WRONG_NETWORK]: EVM_ERROR_WRONG_NETWORK,
};

// This device cannot read or write its own record of an open payment (passkey-evm-records.ts). Without it a second payment
// could start while the first one may have been sent, so none starts.
export const EVM_RECORDS_UNAVAILABLE = 'evm-records-unavailable';
export const EVM_ERROR_RECORDS =
  'This payment was not sent: the storage of this browser does not respond, so the wallet cannot tell whether an earlier payment is still open. Please try again.';

// A speed-up or a cancellation replaces a payment that is already on its way. The common texts that say that nothing was
// sent, or to start the payment again, are not true there and could make the user pay twice.
export const EVM_ERROR_REPLACEMENT_NOT_SENT =
  'This change was not sent. The original payment is already on its way and can still arrive.';
// NonceTaken of a replacement: another version of the payment was submitted first. PaymentCancelled: its cancellation was.
export const EVM_ERROR_REPLACEMENT_TAKEN =
  'This change was not sent: the payment has changed in the meantime. Check its state before you try again.';
export const EVM_REPLACEMENT_ERROR_TEXTS: Readonly<Record<string, string>> = {
  NonceTaken: EVM_ERROR_REPLACEMENT_TAKEN,
  PaymentCancelled: EVM_ERROR_REPLACEMENT_TAKEN,
};

// The texts whose reason a replacement keeps, each with the end that is true for it.
export const EVM_REPLACEMENT_TEXTS: Readonly<Record<string, string>> = {
  [EVM_ERROR_FUNDS]:
    'Your balance on {{network}} is too low: {{missing}} are missing. This change was not sent. The original payment is already on its way and can still arrive.',
  [EVM_ERROR_FEE_FUNDS]:
    'The network fee on {{network}} is paid in {{coin}}, and your balance does not cover it: {{missing}} are missing. This change was not sent. The original payment is already on its way and can still arrive.',
  [EVM_ERROR_RECORDS]:
    'This change was not sent: the storage of this browser does not respond. The original payment is already on its way and can still arrive. Please try again.',
  [PASSKEY_ERROR_EVM_FEE_FUNDS]:
    'The coin of this network does not cover the network fee. This change was not sent. The original payment is already on its way and can still arrive.',
  [PASSKEY_ERROR_EVM_ESTIMATE]:
    'The network fee could not be calculated in time. This change was not sent. The original payment is already on its way and can still arrive.',
  [PASSKEY_ERROR_CONFIRMATION_CANCELLED]:
    'Not confirmed with your passkey. This change was not sent. The original payment is already on its way and can still arrive.',
  [PASSKEY_ERROR_CONFIRMATION_FAILED]:
    'Your passkey could not confirm this. This change was not sent. The original payment is already on its way and can still arrive.',
  [PASSKEY_ERROR_CONFIRMATION_NO_PASSKEY]:
    'This change was not sent. The original payment is already on its way and can still arrive. To confirm payments, sign out and open your wallet again with your passkey.',
  [PASSKEY_ERROR_PASSWORD_CONFIRMATION_UNAVAILABLE]:
    'This cannot be confirmed right now. This change was not sent. The original payment is already on its way and can still arrive.',
};
// Every other text that says that nothing was sent, that a payment was cancelled or to start again gives way to the
// general sentence, so that no text added later says it of a payment that is on its way.
const NOT_TRUE_OF_A_REPLACEMENT = /nothing was (?:sent|paid)|nothing left|was cancelled|not sent|start .*again/i;

function replacementText(text: string): string {
  const own = EVM_REPLACEMENT_TEXTS[text];
  return own ?? (NOT_TRUE_OF_A_REPLACEMENT.test(text) ? EVM_ERROR_REPLACEMENT_NOT_SENT : text);
}

/** A text of the screen: the English source and the values of its placeholders. */
export interface EvmText {
  text: string;
  values?: Record<string, string>;
}

interface MissingFunds {
  code: 'InsufficientFunds' | 'InsufficientFundsForFee';
  assetId: string;
  missing: string;
}

// The refusal of EvmPaymentRefusedError, read from the error itself.
function missingFunds(error: unknown): MissingFunds | undefined {
  const refusal = (error as { refusal?: Partial<MissingFunds> | null } | null | undefined)?.refusal;
  return (refusal?.code === 'InsufficientFunds' || refusal?.code === 'InsufficientFundsForFee') &&
    typeof refusal.assetId === 'string' &&
    typeof refusal.missing === 'string' &&
    /^\d+$/.test(refusal.missing)
    ? (refusal as MissingFunds)
    : undefined;
}

/** The text of a failure; `kind` names the payment it belongs to, absent for a request of none. */
export function evmErrorText(
  error: unknown,
  assets: readonly EvmAsset[],
  kind: EvmPaymentReview['kind'] = 'payment',
): EvmText {
  const replaces = kind !== 'payment';
  const own = (text: string): string => (replaces ? replacementText(text) : text);
  const funds = missingFunds(error);
  const asset = funds && assets.find((item) => item.id === funds.assetId);
  if (asset) {
    return {
      text: own(funds.code === 'InsufficientFunds' ? EVM_ERROR_FUNDS : EVM_ERROR_FEE_FUNDS),
      values: { network: asset.networkName, coin: asset.symbol, missing: formatAssetBalance(funds.missing, asset) },
    };
  }
  const code = passkeyErrorCode(error);
  if (code === 'AddressNotRegistered') return { text: EVM_ERROR_NOT_REGISTERED };
  if (code === EVM_RECORDS_UNAVAILABLE) return { text: own(EVM_ERROR_RECORDS) };
  // The package's `account-mismatch` of an EVM payment: wallet-api answered for another address. The common list words
  // this code for the device account of /wallet/hardware.
  if (code === 'account-mismatch') return { text: own(PASSKEY_ERROR_EVM_OTHER_ACCOUNT) };
  if (replaces && code !== undefined && Object.prototype.hasOwnProperty.call(EVM_REPLACEMENT_ERROR_TEXTS, code)) {
    return { text: EVM_REPLACEMENT_ERROR_TEXTS[code] };
  }
  const text = passkeyErrorMessage(error);
  return { text: own(EVM_TEXTS[text] ?? text) };
}
