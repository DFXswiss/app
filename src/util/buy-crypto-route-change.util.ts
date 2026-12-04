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

/**
 * The API accepts a route change for a stopped BuyCrypto, but the change sets its status back to Created and so
 * resumes it without the Resume confirmation. The screen therefore does not offer it: resume first, then change.
 */
export const BUY_CRYPTO_STOPPED_STATUS = 'Stopped';

export type RouteChangeableTransaction = TransactionInfo & { buyCryptoId: number };

/**
 * A BuyCrypto whose payout has not started yet, that is not completed and that is not stopped.
 *
 * Not in a payout batch either: once batched, the API's statuses move on (for example PendingLiquidity or
 * PriceSlippage) while the batch link stays, and a route change would then not be refused although the batch
 * pays out the amount bought for its own asset.
 *
 * Not with a released refund either: a refund leaves status and batch as they are, so the API would accept the
 * change and move the refund to the new route, reset the fees and send the refund mail again.
 */
export function canChangeBuyCryptoRoute(tx: TransactionInfo): tx is RouteChangeableTransaction {
  return (
    tx.type === 'BuyCrypto' &&
    tx.buyCryptoId != null &&
    !tx.isCompleted &&
    tx.buyCryptoIsComplete === false &&
    tx.buyCryptoHasBatch === false &&
    tx.buyCryptoHasChargeback === false &&
    tx.buyCryptoStatus != null &&
    tx.buyCryptoStatus !== BUY_CRYPTO_STOPPED_STATUS &&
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
 * AML check results with which the API's update also clears the BuyCrypto's mail send date (the API's editable AML
 * check results). Whether a mail then goes out again depends on the API's notification jobs, which also look at the
 * AML reason; the dialog says so instead of promising a mail.
 */
export const ROUTE_CHANGE_MAIL_RESET_AML_CHECKS: readonly string[] = ['Pending', 'GSheet', 'Fail'];

export function routeChangeResetsMailSendDate(tx: TransactionInfo): boolean {
  return tx.amlCheck != null && ROUTE_CHANGE_MAIL_RESET_AML_CHECKS.includes(tx.amlCheck);
}

export function formatBuyRouteOption(route: BuyRouteInfo): string {
  return `#${route.id} · ${route.bankUsage} · ${route.assetName} (${route.blockchain})`;
}

/** The message of a failed route change as the API sent it (the API client rejects with an ApiException). */
export function getRouteChangeErrorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Route change failed';
}
