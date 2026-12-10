import { jwtDecode } from 'jwt-decode';

// The roles whose tokens count only after a hardware-key proof: tier 1 of the API's login factor policy, every role
// with more rights than Partner. SuperAdmin is not a session role of this app, but the API issues it, so its tokens are
// recognised here as well. Debug is tier 2 and needs no hardware key.
export const HARDWARE_KEY_ROLES = ['Admin', 'SuperAdmin', 'Compliance', 'Support', 'RealUnit', 'Marketing'];

// Shown again this long before the proven token runs out, so the person renews it while the token still works.
export const HARDWARE_KEY_RENEWAL_LEAD_MS = 10 * 60 * 1000;

interface HardwareKeyClaims {
  role?: string;
  account?: number;
  exp?: number;
  hardwareKey?: number;
  hardwareKeyUser?: number;
}

export interface HardwareKeySession {
  // role of the token (Account for a pending token)
  role?: string;
  // the account (user data) of the token
  account?: number;
  // pending account token: the first factor of a staff account, waiting for the hardware-key proof
  pending: boolean;
  // the token carries a hardware-key proof
  proven: boolean;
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
    account: claims.account,
    pending: claims.hardwareKeyUser != null,
    proven: claims.hardwareKey != null,
    coveredRole: claims.role != null && HARDWARE_KEY_ROLES.includes(claims.role),
    expiresAt: claims.exp != null ? claims.exp * 1000 : undefined,
  };
}
