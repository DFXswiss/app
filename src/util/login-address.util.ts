import type { ApiError, User } from '@dfx.swiss/react';
import { jwtDecode } from 'jwt-decode';

// Everything the app knows of the DFX API's way to add a login address to the signed-in account, in one place: the
// capability, the route that tells whether an address is known, the field of the sign-in and its refusals. The API
// decides who may add an address (`capabilities.canAddLoginAddress` of GET /v2/user) and enforces it again at the
// sign-in. The SDK's types do not declare any of it yet, and an older API leaves it out: a missing or malformed
// capability means "not available", and the app then behaves as before (fail closed).

export const ADDRESS_STATUS_PATH = 'auth/addressStatus';

/** The request of ADDRESS_STATUS_PATH: the signature is the one over the address's login message. */
export interface AddressStatusRequest {
  address: string;
  signature: string;
}

/** The field of `POST auth` that adds the address to exactly this account or fails; it never opens another account. */
export interface AddToAccountField {
  accountId?: number;
}

/** The account an address is added to: the session shown to the customer, whether or not it is still the open one. */
export interface AddToAccount {
  accountId: number;
  token: string;
  /** This session is still the one the SDK holds and the one stored on this device, read at the call. */
  isCurrent: () => boolean;
}

export type AddToAccountRefusal = 'session-changed' | 'account-merged' | 'address-linked' | 'not-allowed';

/** The address was not signed in with the account the customer chose. Nothing else is tried in its place. */
export class AddToAccountRefused extends Error {
  constructor(
    readonly reason: AddToAccountRefusal,
    /** The API answered so for this session: asking it again with the same session gives no other answer. */
    readonly byApi: boolean,
  ) {
    super(`The address was not added to the account: ${reason}`);
    this.name = 'AddToAccountRefused';
  }
}

export function canAddLoginAddress(user: object | undefined): boolean {
  return (user as { capabilities?: Record<string, unknown> } | undefined)?.capabilities?.canAddLoginAddress === true;
}

/** The answer of ADDRESS_STATUS_PATH. Anything but a clear yes or no is a failure, never a "no". */
export function readAddressKnown(answer: unknown): boolean {
  const known = (answer as { known?: unknown } | null | undefined)?.known;
  if (typeof known !== 'boolean') throw new Error('The DFX API did not say whether it knows the address.');
  return known;
}

/** The codes of a refused `POST auth` that adds an address (SignInErrorCode of DFXswiss/backend, sign-in-error.ts). */
export const SIGN_IN_CODES = {
  sessionMismatch: 'SESSION_ACCOUNT_MISMATCH',
  accountMerged: 'ACCOUNT_MERGED',
  cannotAddAddress: 'ACCOUNT_CANNOT_ADD_ADDRESS',
  linkedToOther: 'ADDRESS_LINKED_TO_OTHER_ACCOUNT',
  updateInProgress: 'ACCOUNT_UPDATE_IN_PROGRESS',
  invalidSignature: 'INVALID_SIGNATURE',
  invalidCredentials: 'INVALID_CREDENTIALS',
  countryNotAllowed: 'IP_COUNTRY_NOT_ALLOWED',
  loginDenied: 'LOGIN_DENIED',
} as const;

/** The refusal a failed sign-in with `accountId` stands for; undefined for a failure that says nothing about it. */
export function addToAccountRefusal(error: Partial<ApiError>): AddToAccountRefusal | undefined {
  switch (error.statusCode) {
    // SESSION_ACCOUNT_MISMATCH, an expired session, and ACCOUNT_MERGED
    case 401:
      return error.code === SIGN_IN_CODES.accountMerged ? 'account-merged' : 'session-changed';
    // ACCOUNT_CANNOT_ADD_ADDRESS, and TFA_REQUIRED of a session whose second factor is pending: this session may not add
    case 403:
      return 'not-allowed';
    // any other one, as ACCOUNT_UPDATE_IN_PROGRESS, says nothing about the address: the customer may try again
    case 409:
      return error.code === SIGN_IN_CODES.linkedToOther ? 'address-linked' : undefined;
    default:
      return undefined;
  }
}

/** The account a DFX session belongs to; undefined for a token that names none. */
export function sessionAccount(token: string): number | undefined {
  try {
    const account = jwtDecode<{ account?: unknown } | null>(token)?.account;
    return typeof account === 'number' ? account : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Names the signed-in account for its owner and never in full, whatever the length and form of the value: the device may
 * be shared. The masked mail, else the masked login address, which may look like a mail (a Lightning address).
 */
export function accountHint(user: Pick<User, 'mail' | 'activeAddress'>): string | undefined {
  const address = user.activeAddress?.address;
  return (
    (user.mail && maskedMail(user.mail)) || (address ? (maskedMail(address) ?? maskedAddress(address)) : undefined)
  );
}

// Code points, so no character is cut in half.
function maskedMail(mail: string): string | undefined {
  const at = mail.lastIndexOf('@');
  if (at < 1) return undefined;
  const name = Array.from(mail.slice(0, at));
  // the first character of a name of one or two would show all or half of it
  return `${name.length > 2 ? name[0] : ''}***${mail.slice(at)}`;
}

// At most 6 characters of each end and never more than half of the address; nothing of one shorter than 4.
function maskedAddress(address: string): string {
  const characters = Array.from(address);
  const shown = Math.min(6, Math.floor(characters.length / 4));
  return shown ? `${characters.slice(0, shown).join('')}...${characters.slice(-shown).join('')}` : '***';
}
