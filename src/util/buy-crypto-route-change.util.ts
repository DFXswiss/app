import type { BuyCryptoRouteChangeRefusal, BuyRouteInfo, TransactionInfo } from 'src/hooks/compliance.hook';

export type RouteChangeableTransaction = TransactionInfo & { buyCryptoId: number };

/** The API allows moving this BuyCrypto to another buy route (buyCryptoRouteChangeAllowed of the dossier). */
export function isRouteChangeAllowed(tx: TransactionInfo): tx is RouteChangeableTransaction {
  return tx.buyCryptoId != null && tx.buyCryptoRouteChangeAllowed === true;
}

/** The buy routes the API offers as targets (buyCryptoRouteChangeBuyIds), labelled from the dossier's buy routes. */
export function getRouteChangeTargets(tx: TransactionInfo, buyRoutes: BuyRouteInfo[] | undefined): BuyRouteInfo[] {
  const targetIds = tx.buyCryptoRouteChangeBuyIds ?? [];
  return (buyRoutes ?? []).filter((route) => targetIds.includes(route.id));
}

/** The BuyCrypto's current buy route as the dossier lists it. */
export function getCurrentBuyRoute(
  tx: TransactionInfo,
  buyRoutes: BuyRouteInfo[] | undefined,
): BuyRouteInfo | undefined {
  return buyRoutes?.find((route) => route.id === tx.buyCryptoBuyId);
}

/**
 * The wording of the API's reasons (buyCryptoRouteChangeRefusal) why a route change is not allowed. Partial, because a
 * newer API may send a reason this app does not know yet.
 */
const ROUTE_CHANGE_REFUSAL_TEXTS: Partial<Record<BuyCryptoRouteChangeRefusal, string>> = {
  PayoutStarted: 'die Auszahlung läuft oder ist abgeschlossen',
  Stopped: 'die Transaktion ist gestoppt, zuerst fortsetzen',
  Batched: 'die Transaktion ist einem Auszahlungs-Batch zugeordnet',
  RefundStarted: 'die Rückerstattung ist ausgelöst oder abgeschlossen',
};

export function getRouteChangeRefusalText(refusal: BuyCryptoRouteChangeRefusal | undefined): string {
  const reason = refusal ? ROUTE_CHANGE_REFUSAL_TEXTS[refusal] : undefined;
  return reason
    ? `Die Route kann nicht mehr geändert werden: ${reason}.`
    : 'Die Route kann nicht mehr geändert werden.';
}

export function formatBuyRouteOption(route: BuyRouteInfo): string {
  return `#${route.id} · ${route.bankUsage} · ${route.assetName} (${route.blockchain})`;
}

/** The message of a failed route change as the API sent it (the API client rejects with an ApiException). */
export function getRouteChangeErrorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Route change failed';
}
