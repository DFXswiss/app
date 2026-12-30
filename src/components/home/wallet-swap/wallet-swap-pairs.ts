import type { SwapAsset, SwapAssetReference, SwapDepositMethod, SwapPair } from './wallet-swap-types';

// The ways the wallet pays an order today, by the DFX blockchain of the source. A pair whose source the wallet cannot
// pay is not offered.
const DEPOSIT_METHODS: Readonly<Record<string, SwapDepositMethod>> = {
  Bitcoin: 'bitcoin',
  BitcoinTestnet4: 'bitcoin',
  BitcoinRegtest: 'bitcoin',
  Lightning: 'lightning',
};

export function depositMethod({ blockchain }: SwapAssetReference): SwapDepositMethod | undefined {
  return Object.prototype.hasOwnProperty.call(DEPOSIT_METHODS, blockchain) ? DEPOSIT_METHODS[blockchain] : undefined;
}

const pairId = (pair: SwapPair) => `${pair.source.id}>${pair.target.id}`;

// The pairs the page offers, in wallet-api's order: both assets are served by the open wallet (`servedIds`), they
// differ, the wallet can pay the source, and each pair stands once. None: the wallet shows no swap at all.
export function offeredPairs(pairs: readonly SwapPair[], servedIds: readonly string[]): SwapPair[] {
  const seen = new Set<string>();
  return pairs.filter((pair) => {
    const id = pairId(pair);
    const offered =
      !seen.has(id) &&
      pair.source.id !== pair.target.id &&
      servedIds.includes(pair.source.id) &&
      servedIds.includes(pair.target.id) &&
      depositMethod(pair.source.dfx) !== undefined;
    if (offered) seen.add(id);
    return offered;
  });
}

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
