// The capabilities of the account that the wallet's buy reads (CONTRIBUTING.md, "The app holds no authority"): the DFX
// API decides them, the wallet never derives them from a KYC level. GET /v2/user carries them in `capabilities`
// (customer-kyc-access.ts and user-dto.mapper.ts of DFXswiss/backend); the types of @dfx.swiss/react do not know them
// yet, and an older API leaves them out.
export type WalletBuyCapability = 'canRequestPersonalIban' | 'screeningNoticeRequired';

// Only the value `true` grants a capability: a missing user, a missing or malformed `capabilities` and any other value
// read as false (fail closed: no Bank Frick personal IBAN, no notice).
export function hasCapability(user: unknown, name: WalletBuyCapability): boolean {
  if (typeof user !== 'object' || user === null) return false;
  const capabilities: unknown = (user as { capabilities?: unknown }).capabilities;
  if (typeof capabilities !== 'object' || capabilities === null) return false;
  return (capabilities as Partial<Record<WalletBuyCapability, unknown>>)[name] === true;
}
