// The API decides who sees the partner customer overview (GET /v1/partner/customers, /v1/partner/customer and
// /v1/partner/commission) and returns that decision as the plain boolean canViewPartnerCustomerOverview in the
// capabilities of every UserV2 answer. The SDK's User type does not declare it yet, and an older API leaves it out;
// a missing or non-boolean value reads as false. The app keeps no role list and no switch of its own for this view.

export function partnerCustomerOverviewCapability(user: object | undefined): boolean {
  const capabilities = (user as { capabilities?: { canViewPartnerCustomerOverview?: unknown } } | undefined)
    ?.capabilities;
  return capabilities?.canViewPartnerCustomerOverview === true;
}
