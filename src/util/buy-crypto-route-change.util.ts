import type { BuyRouteInfo, TransactionInfo } from 'src/hooks/compliance.hook';

/**
 * BuyCrypto statuses in which the API refuses a route change ("payout already in progress or completed").
 * Mirrors the status check of the API's route change; the API stays the source of truth.
 */
export const BUY_CRYPTO_ROUTE_LOCKED_STATUSES: readonly string[] = [
  'Batched',
  'ReadyForPayout',
  'PayingOut',
  'Complete',
];

export type RouteChangeableTransaction = TransactionInfo & { buyCryptoId: number };

/** A BuyCrypto whose payout has not started yet and that is not completed. */
export function canChangeBuyCryptoRoute(tx: TransactionInfo): tx is RouteChangeableTransaction {
  return (
    tx.type === 'BuyCrypto' &&
    tx.buyCryptoId != null &&
    !tx.isCompleted &&
    tx.buyCryptoIsComplete === false &&
    tx.buyCryptoStatus != null &&
    !BUY_CRYPTO_ROUTE_LOCKED_STATUSES.includes(tx.buyCryptoStatus)
  );
}

/**
 * The customer's active buy routes a BuyCrypto can be moved to. The customer data does not name the
 * BuyCrypto's current route, so it is not excluded and may appear in the list.
 */
export function getRouteChangeTargets(buyRoutes: BuyRouteInfo[] | undefined): BuyRouteInfo[] {
  return (buyRoutes ?? []).filter((route) => route.active);
}

/**
 * AML check results with which the API's update also clears the BuyCrypto's mail send date, so the customer mail
 * for the transaction is sent again after a route change (the API's editable AML check results).
 */
export const ROUTE_CHANGE_MAIL_RESET_AML_CHECKS: readonly string[] = ['Pending', 'GSheet', 'Fail'];

export function routeChangeResendsCustomerMail(tx: TransactionInfo): boolean {
  return tx.amlCheck != null && ROUTE_CHANGE_MAIL_RESET_AML_CHECKS.includes(tx.amlCheck);
}

export function formatBuyRouteOption(route: BuyRouteInfo): string {
  return `#${route.id} · ${route.bankUsage} · ${route.assetName} (${route.blockchain})`;
}

/** The message of a failed route change as the API sent it (the API client rejects with an ApiException). */
export function getRouteChangeErrorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Route change failed';
}
