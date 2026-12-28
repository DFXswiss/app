import { CustodyAccessLevel, CustodyAccount } from '@dfx.swiss/react';

/** Stable identity for an account, including the legacy Safe, which has no id. */
export function accountKey(account: CustodyAccount): string {
  return account.isLegacy ? 'legacy' : String(account.id);
}

/**
 * Whether the caller owns this Safe rather than merely being granted access to someone else's.
 *
 * The API decides it and sends it as `isOwner` (the legacy Safe is always the caller's own). Only a
 * literal true counts: an answer without the field preselects no account as the caller's own.
 */
export function isOwnAccount(account: CustodyAccount): boolean {
  return account.isOwner === true;
}

/**
 * Whether the caller may act on this Safe — Write is enough, including a write mandate on
 * someone else's Safe. Orders now go through the account resource, so they book against the
 * selected Safe rather than the caller. Read (own or foreign) remains view-only.
 */
export function canActOn(account: CustodyAccount): boolean {
  return account.accessLevel === CustodyAccessLevel.WRITE;
}
