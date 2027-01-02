import type { SwapAsset, SwapPair } from './wallet-swap-types';

function uniqueAssets(assets: SwapAsset[]): SwapAsset[] {
  return assets.filter((asset, index) => assets.findIndex((other) => other.id === asset.id) === index);
}

export function sourcesOf(pairs: readonly SwapPair[]): SwapAsset[] {
  return uniqueAssets(pairs.map((pair) => pair.source));
}

export function targetsOf(pairs: readonly SwapPair[], sourceId: string): SwapAsset[] {
  return pairs.filter((pair) => pair.source.id === sourceId).map((pair) => pair.target);
}

// What an order is made for and paid by: the two assets with their ids at DFX, the way the wallet pays and the address
// that signs in for it. Two pairs that agree in all of it name the same swap; a pair that kept its assets and changed
// one of the others (wallet-api maps an asset to another one of DFX, or names another sign-in) names another one.
export function swapOf({ source, target, payment, login }: SwapPair): string {
  return JSON.stringify([source.id, source.dfxAssetId, target.id, target.dfxAssetId, payment, login]);
}

// The pair of a choice. The chosen source always stays; a target it has no pair with gives way to its first one.
export function choosePair(
  pairs: readonly SwapPair[],
  choice: { sourceId?: string; targetId?: string },
): SwapPair | undefined {
  const ofSource = pairs.filter((pair) => pair.source.id === choice.sourceId);
  const candidates = ofSource.length > 0 ? ofSource : pairs;
  return candidates.find((pair) => pair.target.id === choice.targetId) ?? candidates[0];
}
