import { jwtDecode } from 'jwt-decode';
import { isClosedInternalPage } from '../config/internal-pages';
import { normalizeRoute } from './deleted-address';

// The roles whose tokens count only after a hardware-key proof. SuperAdmin is not a session role of this app, but
// the API issues it, so its tokens are recognised here as well. Debug is tier 2 and signs in without the proof.
export const HARDWARE_KEY_ROLES = ['Admin', 'SuperAdmin', 'Compliance', 'Support', 'RealUnit', 'Marketing'];

// The roles the hardware-key administration (/admin/hardware-keys) asks for the proof even while the API does not
// enforce it: its endpoints need a proven session for every role they admit, and the admin area (canOpenAdminArea) is
// open to Admin and SuperAdmin.
export const ADMIN_HARDWARE_KEY_PROOF_ROLES = ['Admin', 'SuperAdmin'];

// Shown again this long before the proven token runs out, so the person renews it while the token still works.
export const HARDWARE_KEY_RENEWAL_LEAD_MS = 10 * 60 * 1000;

// The staff sign-in, where a pending session proves its key.
export const HARDWARE_KEY_ROUTE = '/hardware-key';

// The page on which staff approve the YubiKey they registered on the dashboard. It lies under the staff sign-in, but it
// needs a proven session, so it is the one page there that the staff sign-in returns to after the proof.
export const HARDWARE_KEY_APPROVE_ROUTE = '/hardware-key/approve';

// The location state with which the app sends a pending session to the staff sign-in: the page it wanted to open.
export interface HardwareKeyProofState {
  hardwareKeyTarget: string;
}

const routeOf = (path: string): string => normalizeRoute(path.split('?')[0]);

// A page of the staff sign-in: /hardware-key itself and every path below it (for example a page that adds a key with
// the first factor alone), with or without a query, in any case and with a trailing slash. A pending session belongs
// there, and none of them but HARDWARE_KEY_APPROVE_ROUTE is a page to return to after the proof.
export function isHardwareKeyPath(path: string): boolean {
  const route = routeOf(path);
  return route === HARDWARE_KEY_ROUTE || route.startsWith(`${HARDWARE_KEY_ROUTE}/`);
}

// A page to return to after the proof: a path of this app (with its query), never a page of the staff sign-in except
// HARDWARE_KEY_APPROVE_ROUTE. A path that starts with `//` or `/\` is none: the browser and relativeUrl read it as an
// address on another host (protocol-relative), which would leave the app or fail. A staff page the switch
// `internalPages` closed is none either: it would end the sign-in on the error page.
export function isProofTarget(target: unknown): target is string {
  return (
    typeof target === 'string' &&
    target.startsWith('/') &&
    !target.startsWith('//') &&
    !target.startsWith('/\\') &&
    (!isHardwareKeyPath(target) || routeOf(target) === HARDWARE_KEY_APPROVE_ROUTE) &&
    !isClosedInternalPage(target)
  );
}

// The page the staff sign-in opens after the proof, from its location state (isProofTarget); undefined: the staff home
// of the role.
export function hardwareKeyTarget(state: unknown): string | undefined {
  const target = (state as Partial<HardwareKeyProofState> | null | undefined)?.hardwareKeyTarget;
  return isProofTarget(target) ? target : undefined;
}

interface HardwareKeyClaims {
  role?: string;
  exp?: number;
  hardwareKey?: number;
  hardwareKeyUser?: number;
}

export interface HardwareKeySession {
  // role of the token (Account for a pending token)
  role?: string;
  // pending account token: the first factor of a staff account, waiting for the hardware-key proof
  pending: boolean;
  // the token carries a hardware-key proof
  proven: boolean;
  // the id of the key that proved the session; undefined without a proof
  provenKeyId?: number;
  // the token's role is one of HARDWARE_KEY_ROLES
  coveredRole: boolean;
  // when the token runs out (ms since epoch); undefined for a token without expiry
  expiresAt?: number;
}

export function readHardwareKeySession(token?: string): HardwareKeySession | undefined {
  if (!token) return undefined;

  let claims: HardwareKeyClaims;
  try {
    claims = jwtDecode<HardwareKeyClaims>(token);
  } catch {
    return undefined;
  }

  return {
    role: claims.role,
    pending: claims.hardwareKeyUser != null,
    proven: claims.hardwareKey != null,
    provenKeyId: claims.hardwareKey,
    coveredRole: claims.role != null && HARDWARE_KEY_ROLES.includes(claims.role),
    expiresAt: claims.exp != null ? claims.exp * 1000 : undefined,
  };
}
