import type { WalletAssetRegistry } from '@dfx.swiss/core';
import type { Fees } from '@dfx.swiss/react';
import { useEffect, useMemo, useState } from 'react';
import { getLiveVersion, noteLiveChange } from './passkey-live';
import { readUntilAnswered } from './passkey-read-again';
import { createWalletApi } from './wallet-client';

// The swap through DFX (/wallet/swap): what it can swap comes from wallet-api alone (GET /v1/wallet/swap/assets and the
// asset registry GET /v1/wallet/assets), only while wallet-api's config has the features below on. The app has no switch
// of its own for it. No pair: no entry, no page and no request to the DFX API.

// wallet-api's switches the swap needs: its own, and the one of the asset registry. Without the registry no asset of a
// pair has a name or decimals, so while it is off there is no swap either, whatever `dfxSwap` says.
export const SWAP_FEATURES = ['dfxSwap', 'assetList'] as const;

// How the wallet pays an order, as wallet-api names it for a source. `evm` is no way of this wallet yet.
export type SwapPayment = 'bitcoin' | 'lightning' | 'spark';

// The address of the wallet that signs in for an order, as wallet-api names it for a target: DFX pays out to exactly
// the address of the sign-in the order was made with.
export type SwapLogin = 'bitcoin' | 'spark';

export interface SwapAsset {
  // Unique among the assets of the page: wallet-api's asset and network, as one asset can stand on two networks.
  id: string;
  symbol: string;
  // The network a person reads ("Bitcoin", "Lightning"): two assets of a pair can have the same symbol.
  network: string;
  decimals: number;
  // The asset's id at DFX, which names it in the order.
  dfxAssetId: number;
}

export interface SwapPair {
  source: SwapAsset;
  target: SwapAsset;
  payment: SwapPayment;
  login: SwapLogin;
}

// What an order is asked for: always the exact amount given, never the amount received.
export interface SwapOrderRequest {
  sourceAssetId: number;
  targetAssetId: number;
  amount: number;
  login: SwapLogin;
}

// The part of the DFX API's swap answer the wallet uses. `error` is a text: the API names more codes than the SDK's
// TransactionError.
export interface SwapOrder {
  id: number;
  // The public id of the order, which the payment names to wallet-api (paymentSwap of wallet-swap-deposit.ts).
  uid?: string;
  sourceAsset: { id: number };
  targetAsset: { id: number };
  amount: number;
  estimatedAmount: number;
  // The base rate: source per unit of the target, without fees.
  exchangeRate: number;
  // In the source asset, as `amount`, `minVolume` and `maxVolume`.
  fees: Fees;
  minVolume: number;
  maxVolume: number;
  isValid: boolean;
  error?: string;
  depositAddress?: string;
  // The invoice of exactly `amount` for a Lightning source.
  paymentRequest?: string;
  expiryDate?: string | Date;
}

// What the open wallet can do now, from wallet-api's config and the shown mode.
export interface SwapServes {
  // The registry network of the wallet's Bitcoin; undefined while Bitcoin Onchain is not offered.
  bitcoin?: string;
  // The Spark address of the wallet, to which DFX pays out a swap into the Lightning balance.
  spark: boolean;
}

interface SwapAssetRow {
  assetId: string;
  networkId: string;
  dfxAssetId: number;
  way: unknown;
}

// The usable rows of one list; `way` is how a source is paid or how a target is reached.
function rowsOf(answer: unknown, list: 'sources' | 'targets', way: 'payment' | 'login'): SwapAssetRow[] {
  const rows = (answer as Record<string, unknown> | null | undefined)?.[list];
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row: Record<string, unknown> | null) => {
    const { assetId, networkId, dfxAssetId } = row ?? {};
    return typeof assetId === 'string' && typeof networkId === 'string' && Number.isSafeInteger(dfxAssetId)
      ? [{ assetId, networkId, dfxAssetId: dfxAssetId as number, way: row?.[way] }]
      : [];
  });
}

// The pairs the page offers, in wallet-api's order: every source this wallet can pay with every other asset DFX can pay
// out to it. The wallet pays a swap from its Bitcoin only: a source wallet-api names as paid over Lightning or Spark is
// left out, because the page cannot follow such a payment to its end yet (wallet-api sends no live event for the status
// of a Spark send, and the page follows nothing on a timer; CONTRIBUTING.md, hard rule on events). DFX pays out to the
// address of the sign-in: the wallet's Bitcoin address, or its Spark address for its Lightning balance
// (passkey-dfx-account.ts). A target that needs another sign-in is left out, and so is an asset wallet-api's registry
// does not describe.
export function swapPairs(answer: unknown, registry: WalletAssetRegistry, serves: SwapServes): SwapPair[] {
  const asset = ({ assetId, networkId, dfxAssetId }: SwapAssetRow): SwapAsset | undefined => {
    const known = registry.assets.find((entry) => entry.id === assetId);
    if (!known) return undefined;
    const network = registry.networks.find((entry) => entry.id === networkId)?.name ?? networkId;
    const { symbol, decimals } = known;
    return { id: `${assetId}@${networkId}`, symbol, network, decimals, dfxAssetId };
  };
  const onBitcoin = (row: SwapAssetRow) => serves.bitcoin !== undefined && row.networkId === serves.bitcoin;
  const payable = (row: SwapAssetRow) => row.way === 'bitcoin' && onBitcoin(row);

  const receivable = (row: SwapAssetRow) =>
    row.way === 'bitcoin' ? onBitcoin(row) : row.way === 'spark' && serves.spark;

  const targets = rowsOf(answer, 'targets', 'login').filter(receivable);
  return rowsOf(answer, 'sources', 'payment')
    .filter(payable)
    .flatMap((source) =>
      targets
        .filter((target) => target.assetId !== source.assetId)
        .flatMap((target) => {
          const from = asset(source);
          const to = asset(target);
          return from && to
            ? [{ source: from, target: to, payment: source.way as SwapPayment, login: target.way as SwapLogin }]
            : [];
        }),
    );
}

const NO_PAIRS: readonly SwapPair[] = [];

type SwapData = { token: string; answer: unknown; registry: WalletAssetRegistry } | { token: string; failed: true };

// The pairs of the open wallet: undefined while they are not known (`on` undefined: no config answer yet), none while
// the feature is off (nothing is asked then) or the read has not been answered. `reload` reads them again; the last
// answer of the session stays until the new one is in. A read that fails is repeated until wallet-api answers it, and
// the last answer stays meanwhile, unless wallet-api refuses the read (403: one of the two features went off since).
export function useSwapPairs(
  on: boolean | undefined,
  token: string | undefined,
  { bitcoin, spark }: SwapServes,
  reload: number,
): readonly SwapPair[] | undefined {
  const [data, setData] = useState<SwapData>();

  useEffect(() => {
    if (!on || token === undefined) return;
    const api = createWalletApi();
    // The live version that asked for this read, when one did (the desk raises `reload` with it).
    const version = getLiveVersion();
    // A read wallet-api did not answer says nothing about the pairs, and the event that announced a change is not sent
    // again: the read is repeated until it is answered (readUntilAnswered) or the next `reload` takes over. Only
    // wallet-api's refusal (403) is an answer: the swap is off.
    return readUntilAnswered(
      () => Promise.all([api.swapAssets(), api.assets()]),
      ([answer, registry]) =>
        setData((shown) => {
          const changed =
            shown?.token === token &&
            'answer' in shown &&
            JSON.stringify([shown.answer, shown.registry]) !== JSON.stringify([answer, registry]);
          if (changed) noteLiveChange(version, 'the pairs of the swap');
          return { token, answer, registry };
        }),
      (error) => {
        const off = (error as { statusCode?: number } | undefined)?.statusCode === 403;
        // Until the read is answered the last answer of the session stays; without one the page has no pair yet.
        setData((shown) => (!off && shown?.token === token && 'answer' in shown ? shown : { token, failed: true }));
        return off;
      },
    );
  }, [on, token, reload]);

  return useMemo(() => {
    if (on === false) return NO_PAIRS;
    if (!on || data === undefined || data.token !== token) return undefined;
    return 'failed' in data ? NO_PAIRS : swapPairs(data.answer, data.registry, { bitcoin, spark });
  }, [on, token, data, bitcoin, spark]);
}
