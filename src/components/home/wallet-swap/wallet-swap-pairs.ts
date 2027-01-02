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

// The pair of a choice. The chosen source always stays; a target it has no pair with gives way to its first one.
export function choosePair(
  pairs: readonly SwapPair[],
  choice: { sourceId?: string; targetId?: string },
): SwapPair | undefined {
  const ofSource = pairs.filter((pair) => pair.source.id === choice.sourceId);
  const candidates = ofSource.length > 0 ? ofSource : pairs;
  return candidates.find((pair) => pair.target.id === choice.targetId) ?? candidates[0];
}
