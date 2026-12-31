import type { EvmPaymentReview } from '@dfx.swiss/wallet';
import {
  PASSKEY_ERROR_EVM_REFUSED,
  PASSKEY_ERROR_EVM_WOULD_REVERT,
  PASSKEY_ERROR_EXPIRED,
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_NOT_SENT,
  PASSKEY_ERROR_SIGN_CHECK_REFUSED,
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

// A speed-up or a cancellation replaces a payment that is already on its way. The common texts that say that nothing was
// sent, or to start the payment again, are not true there and could make the user pay twice.
export const EVM_ERROR_REPLACEMENT_NOT_SENT =
  'This change was not sent. The original payment is already on its way and can still arrive.';
// NonceTaken of a replacement: another version of the payment was submitted first.
export const EVM_ERROR_REPLACEMENT_TAKEN =
  'This change was not sent: the payment has changed in the meantime. Check its state before you try again.';
export const EVM_REPLACEMENT_ERROR_TEXTS: Readonly<Record<string, string>> = {
  NonceTaken: EVM_ERROR_REPLACEMENT_TAKEN,
};
const NOT_SENT_TEXTS: readonly string[] = [
  PASSKEY_ERROR_NOT_SENT,
  PASSKEY_ERROR_EXPIRED,
  PASSKEY_ERROR_SIGN_CHECK_REFUSED,
  PASSKEY_ERROR_EVM_REFUSED,
  PASSKEY_ERROR_EVM_WOULD_REVERT,
];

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
  const funds = missingFunds(error);
  const asset = funds && assets.find((item) => item.id === funds.assetId);
  if (asset) {
    return {
      text: funds.code === 'InsufficientFunds' ? EVM_ERROR_FUNDS : EVM_ERROR_FEE_FUNDS,
      values: { network: asset.networkName, coin: asset.symbol, missing: formatAssetBalance(funds.missing, asset) },
    };
  }
  const code = passkeyErrorCode(error);
  if (code === 'AddressNotRegistered') return { text: EVM_ERROR_NOT_REGISTERED };
  const text = passkeyErrorMessage(error);
  if (kind !== 'payment') {
    if (code !== undefined && Object.prototype.hasOwnProperty.call(EVM_REPLACEMENT_ERROR_TEXTS, code)) {
      return { text: EVM_REPLACEMENT_ERROR_TEXTS[code] };
    }
    if (NOT_SENT_TEXTS.includes(text)) return { text: EVM_ERROR_REPLACEMENT_NOT_SENT };
  }
  return { text: EVM_TEXTS[text] ?? text };
}
