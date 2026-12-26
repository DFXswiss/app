// The API decides whether a company session may open the WalletPartner statistics and returns it in the capabilities of
// the company sign-in (POST /v1/auth/signIn with a wallet challenge; DFXswiss/backend,
// src/subdomains/generic/kyc/services/payment-summary-access.ts): `capabilities.canViewPaymentSummary` is true only
// while the API serves GET /v2/kyc/client/payments/summary to that session. The app keeps no switch of its own for the
// dashboard (CONTRIBUTING.md, "No app pull request waits for the backend"). The SDK's SignIn type does not declare the
// field yet, and an API that does not know the feature leaves it out: the reader below treats a missing or malformed
// value as "not available" (fail closed). The API's route stays the authority.
export function canViewPaymentSummary(signIn: object | undefined): boolean {
  const capabilities = (signIn as { capabilities?: Record<string, unknown> | null } | undefined)?.capabilities;
  return capabilities?.canViewPaymentSummary === true;
}
