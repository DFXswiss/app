// The DFX API decides whether the CoinTracking screen lists every history API key of the account (GET
// /v1/user/apiKeys/CT, DELETE /v1/user/apiKeys/CT/account and /v1/user/apiKeys/CT/addresses/:address): its switch
// historyApiKeyList, which it returns as the plain boolean canManageHistoryApiKeys in the capabilities of every UserV2
// answer. The SDK's User type does not declare it yet, and an older API leaves it out; no user yet (the answer is
// pending or failed), a missing or non-boolean value reads as false. The app keeps no switch of its own for this view.

export function historyApiKeyListCapability(user: object | undefined): boolean {
  const capabilities = (user as { capabilities?: { canManageHistoryApiKeys?: unknown } } | undefined)?.capabilities;
  return capabilities?.canManageHistoryApiKeys === true;
}
