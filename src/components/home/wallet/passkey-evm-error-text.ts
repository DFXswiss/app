import {
  PASSKEY_ERROR_FALLBACK,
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

export function evmErrorText(error: unknown, assets: readonly EvmAsset[]): EvmText {
  const funds = missingFunds(error);
  const asset = funds && assets.find((item) => item.id === funds.assetId);
  if (asset) {
    return {
      text: funds.code === 'InsufficientFunds' ? EVM_ERROR_FUNDS : EVM_ERROR_FEE_FUNDS,
      values: { network: asset.networkName, coin: asset.symbol, missing: formatAssetBalance(funds.missing, asset) },
    };
  }
  if (passkeyErrorCode(error) === 'AddressNotRegistered') return { text: EVM_ERROR_NOT_REGISTERED };
  const text = passkeyErrorMessage(error);
  return { text: EVM_TEXTS[text] ?? text };
}
