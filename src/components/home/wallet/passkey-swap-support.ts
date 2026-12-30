import BigNumber from 'bignumber.js';
import type { SwapAsset, SwapOrder, SwapPair } from './passkey-swap';

// What the swap through DFX uses of wallet-api and the pinned @dfx.swiss packages do not name yet (their change is
// prepared in DFXswiss/packages). It stands here, and the read of the pairs in wallet-client.ts (swapAssetRoutes), so
// that a release with it needs only the new version and the package's own names in these two places.

// wallet-api's switch of the swap: absent or off, there is no swap.
export const DFX_SWAP_FEATURE = 'dfxSwap';
// wallet-api's switch of the asset registry (GET /v1/wallet/assets). Without the registry no asset of a pair has a name
// or decimals, so while it is off there is no swap either, whatever `dfxSwap` says.
export const ASSET_LIST_FEATURE = 'assetList';

// The DFX API's code (409) for an address that belongs to another DFX account than the one it should join.
export const SWAP_ADDRESS_TAKEN = 'ADDRESS_LINKED_TO_OTHER_ACCOUNT';

// The order a payment to DFX belongs to, as wallet-api takes it (field `swap` of the Bitcoin prepare and of the Spark
// send): with it the payment and what DFX pays out are one entry of the history.
export interface SwapMark {
  orderUid: string;
  // wallet-api's id of the target asset, and what the order estimates of it, as a decimal text.
  targetAssetId: string;
  targetAmount: string;
}

// wallet-api's id of an asset of the page, whose own id names the network too (swapPairs).
const assetIdOf = ({ id }: SwapAsset): string => id.slice(0, id.lastIndexOf('@'));

// The mark of an order, or undefined for one without a public id: its payment is then one like any other.
export function swapMark({ target }: Pick<SwapPair, 'target'>, order: SwapOrder): SwapMark | undefined {
  if (!order.uid) return undefined;
  return {
    orderUid: order.uid,
    targetAssetId: assetIdOf(target),
    targetAmount: new BigNumber(order.estimatedAmount).toFixed(),
  };
}

// A payment request with its mark. The pinned @dfx.swiss/wallet takes only the fields it knows from a request, so it
// does not send the mark: until the release with it the payment goes out unmarked.
export function withSwapMark<T extends object>(request: T, mark: SwapMark | undefined): T {
  return mark ? { ...request, swap: mark } : request;
}
