import { Asset, AssetType, Blockchain, Sell } from '@dfx.swiss/react';
import BigNumber from 'bignumber.js';
import { Evm } from '../../../util/evm';
import { SIGN_IN_CODES } from '../../../util/login-address.util';
import type { WalletEvmAsset, WalletEvmPayment } from '../wallet/passkey-desk';

// The EVM side of the wallet's purchase and sale as plain functions: which asset on which network is chosen, and
// whether an order of the DFX API may be paid.

// Why the wallet's EVM address could not be used for an order:
// - `taken`: it belongs to another DFX account;
// - `denied`: the DFX API lets the wallet's account take no login address;
// - `session`: the wallet's DFX session was no longer one of the account when the address was to be added;
// - `merged`: that account was merged into another one;
// - `busy`: that account is being changed, the same request can succeed a moment later;
// - `signature`: the DFX API did not accept the signature of the address;
// - `country`: the DFX API takes no sign-in from the country of the connection;
// - `blocked`: the DFX API gives this address or its account no sign-in;
// - `failed`: it was not signed in to the wallet's own account for any other reason;
// - `refused`: DFX refused the order's new token of it.
export type EvmLoginFault =
  'taken' | 'denied' | 'session' | 'merged' | 'busy' | 'signature' | 'country' | 'blocked' | 'failed' | 'refused';

// What the page offers then: the same order once more, the way back into the wallet, which signs in again at its next
// use of DFX (WalletTradeEvm.sessionEnded), or nothing, where the same request cannot succeed.
export const EVM_LOGIN_WAYS: Record<EvmLoginFault, 'retry' | 'leave' | 'none'> = {
  taken: 'none',
  denied: 'none',
  country: 'none',
  blocked: 'none',
  session: 'leave',
  merged: 'leave',
  busy: 'retry',
  signature: 'retry',
  failed: 'retry',
  refused: 'retry',
};

// The refusals of every sign-in, with and without `accountId`. The app's normal sign-in offers no retry after these two
// either (FINAL_API_CODES of wallet-login-error.ts).
const SIGN_IN_FAULTS: Readonly<Record<string, EvmLoginFault>> = {
  [SIGN_IN_CODES.countryNotAllowed]: 'country',
  [SIGN_IN_CODES.loginDenied]: 'blocked',
};

// The codes POST /v1/auth answers with `accountId`. INVALID_CREDENTIALS is the refused signature of an address the
// account has already; the API sends that code and the two above only while its service switch signInErrorCodes is on.
const LINK_FAULTS: Readonly<Record<string, EvmLoginFault>> = {
  ...SIGN_IN_FAULTS,
  [SIGN_IN_CODES.sessionMismatch]: 'session',
  [SIGN_IN_CODES.accountMerged]: 'merged',
  [SIGN_IN_CODES.cannotAddAddress]: 'denied',
  [SIGN_IN_CODES.linkedToOther]: 'taken',
  [SIGN_IN_CODES.updateInProgress]: 'busy',
  [SIGN_IN_CODES.invalidSignature]: 'signature',
  [SIGN_IN_CODES.invalidCredentials]: 'signature',
};

// What a refusal of POST /v1/auth says of the EVM address, or undefined where the API did not answer (no connection, a
// server fault). `named`: the request named the account, so every conflict and refusal of the account has its code;
// without it a 409 means the address of another account.
export function evmLinkFault(
  error: { statusCode?: number; code?: unknown },
  named: boolean,
): EvmLoginFault | undefined {
  const { statusCode = 0, code } = error;
  if (statusCode < 400 || statusCode >= 500) return undefined;
  const faults = named ? LINK_FAULTS : SIGN_IN_FAULTS;
  if (typeof code === 'string' && Object.prototype.hasOwnProperty.call(faults, code)) return faults[code];
  return !named && statusCode === 409 ? 'taken' : 'failed';
}

// The texts of these, in screens/buy.
export const EVM_LOGIN_TEXTS: Record<EvmLoginFault, string> = {
  taken:
    'The EVM address of this wallet already belongs to another DFX account. Nothing was changed. Choose Bitcoin, or contact DFX support.',
  denied:
    'The EVM address of this wallet cannot be added to your DFX account. Nothing was changed. Choose Bitcoin, or contact DFX support.',
  session:
    'Your DFX login ended before the EVM address of this wallet was added. Nothing was ordered. Go back to the wallet to sign in again.',
  merged: 'Your DFX account was merged with another one. Nothing was ordered. Go back to the wallet to sign in again.',
  busy: 'Your DFX account is being updated, so the EVM address of this wallet was not added yet. Nothing was ordered. Please try again.',
  signature:
    'DFX did not accept the signature of the EVM address of this wallet. Nothing was ordered. Please try again.',
  country:
    'DFX does not allow a sign-in from the country of your internet connection, so the EVM address of this wallet cannot be used. Nothing was ordered. If you have questions, contact DFX support.',
  blocked:
    'DFX does not allow a sign-in with the EVM address of this wallet. Nothing was ordered. If you have questions, contact DFX support.',
  failed:
    'The EVM address of this wallet could not be added to your DFX account. Nothing was ordered. Please try again.',
  refused: 'DFX did not accept the EVM address of this wallet for this order. Nothing was ordered. Please try again.',
};
// A confirmation of a purchase that did not reach DFX or was refused for any of them; an earlier one may have.
export const EVM_CONFIRM_FAILED =
  'The EVM address of this wallet could not be signed in to DFX, so this confirmation was not carried out. Please try again.';

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO_ADDRESS = /^0x0{40}$/;

const same = (a: string | undefined, b: string | undefined) => a?.toLowerCase() === b?.toLowerCase();

export function isEvmAsset(asset: Pick<Asset, 'blockchain'> | undefined): boolean {
  return Boolean(asset?.blockchain) && Evm.isEvm((asset as Asset).blockchain);
}

// One entry per asset name, in the order of the list: the menu of the asset. An asset DFX lists on several networks
// stands once, with the network chosen beside it (networkAssets).
export function assetChoices(assets: Asset[], chosen: Asset | undefined): Asset[] {
  const names = [...new Set(assets.map((item) => item.name))];
  return names.map((name) => (chosen?.name === name ? chosen : (assets.find((item) => item.name === name) as Asset)));
}

// The chosen asset on every network DFX lists it on.
export function networkAssets(assets: Asset[], chosen: Asset | undefined): Asset[] {
  return assets.filter((item) => item.name === chosen?.name);
}

// The asset a choice in the menu means: on the network chosen so far where DFX lists it there, else on its first one.
export function chooseAsset(assets: Asset[], next: string, current: Asset | undefined): string {
  const name = assets.find((item) => item.uniqueName === next)?.name;
  const here = assets.find((item) => item.name === name && item.blockchain === current?.blockchain);
  return here?.uniqueName ?? next;
}

// The asset as a payment names it: a coin has no contract. Undefined for a token without a valid contract.
export function paymentAsset(asset: Asset): WalletEvmAsset | undefined {
  if (asset.type === AssetType.COIN) return { network: asset.blockchain, contract: null };
  return asset.chainId !== undefined && EVM_ADDRESS.test(asset.chainId)
    ? { network: asset.blockchain, contract: asset.chainId }
    : undefined;
}

// Whether the wallet sends this asset: one of `own`, the assets its payments name (WalletEvmPayments.assets).
export function sendsAsset(own: readonly WalletEvmAsset[], asset: Asset): boolean {
  const paid = paymentAsset(asset);
  return (
    paid !== undefined &&
    own.some((item) => item.network === paid.network && same(item.contract ?? undefined, paid.contract ?? undefined))
  );
}

// Why an order is not paid. Nothing is signed for any of them.
export type SaleFault = 'invalid' | 'asset' | 'network' | 'amount' | 'address';

export type SaleCheck = { payment: Omit<WalletEvmPayment, 'sale'> } | { fault: SaleFault };

// Whether the wallet may pay an order of the DFX API for exactly the asset and amount the customer confirmed: `asset` is
// the entry of DFX's asset list, `amount` the amount shown, `ownAddress` the wallet's own EVM address. It answers the
// payment, built from these checked values alone, or the first thing that does not match.
export function checkEvmSale({
  order,
  asset,
  amount,
  ownAddress,
}: {
  order: Sell;
  asset: Asset;
  amount: number;
  ownAddress: string;
}): SaleCheck {
  if (order.isValid !== true || order.error !== undefined) return { fault: 'invalid' };

  const paid = paymentAsset(asset);
  if (
    paid === undefined ||
    order.asset.id !== asset.id ||
    order.asset.uniqueName !== asset.uniqueName ||
    order.asset.type !== asset.type ||
    !same(order.asset.chainId, asset.chainId)
  ) {
    return { fault: 'asset' };
  }

  if (!isEvmAsset(asset) || order.blockchain !== asset.blockchain || order.asset.blockchain !== asset.blockchain) {
    return { fault: 'network' };
  }

  const value = new BigNumber(order.amount);
  // None for NaN and Infinity, which are refused before it counts.
  const places = value.decimalPlaces() as number;
  if (!value.isFinite() || !value.gt(0) || !value.eq(amount) || places > (asset.decimals ?? places)) {
    return { fault: 'amount' };
  }

  // A payment to the zero address, to the token's own contract or back to this wallet never reaches DFX.
  const to = order.depositAddress;
  if (
    typeof to !== 'string' ||
    !EVM_ADDRESS.test(to) ||
    ZERO_ADDRESS.test(to) ||
    same(to, paid.contract ?? undefined) ||
    same(to, ownAddress)
  ) {
    return { fault: 'address' };
  }

  return { payment: { ...paid, to, amount: value.toFixed() } };
}

// The chains of a list for the DFX API's asset routes, by the names wallet-api and the DFX API share.
export function evmChains(networks: string[] | undefined): Blockchain[] {
  return ((networks ?? []) as Blockchain[]).filter((network) => Evm.isEvm(network));
}
