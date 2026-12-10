import { useApi } from '@dfx.swiss/react';
import { useMemo } from 'react';
import { useGuardedApi } from './guarded-api.hook';

// Client of the hardware-key routes of the API (staff login with a YubiKey). The SDK has no hook family for
// them, so they go through useApi / useGuardedApi like the other staff routes.

// The level of the hardware-key login the API runs (its two service switches). Registered (stage 1): a key of the
// account proves the session also while it waits for the approval of an administrator. Approved (stage 2): only an
// approved key proves. The app has no switch of its own: it takes the level from the status.
export enum HardwareKeyLevel {
  OFF = 'Off',
  REGISTERED = 'Registered',
  APPROVED = 'Approved',
}

export enum HardwareKeyState {
  NONE = 'None',
  PENDING = 'Pending',
  ACTIVE = 'Active',
  REJECTED = 'Rejected',
  REVOKED = 'Revoked',
}

// The `code` of the refusals of the hardware-key routes that the gate acts on (the API's HardwareKeyErrorCode).
export enum HardwareKeyErrorCode {
  NOT_REQUIRED = 'HardwareKeyNotRequired',
  SESSION_MISMATCH = 'HardwareKeySessionMismatch', // the session was not opened for the role of its user
  USER_INACTIVE = 'HardwareKeyUserInactive',
  NOT_REGISTERED = 'HardwareKeyNotRegistered',
  PENDING = 'HardwareKeyPending',
  REJECTED = 'HardwareKeyRejected',
  REVOKED = 'HardwareKeyRevoked',
  CHALLENGE_INVALID = 'HardwareKeyChallengeInvalid', // unknown, expired, used or of another user
  SIGNATURE_INVALID = 'HardwareKeySignatureInvalid',
  ALREADY_ACTIVE = 'HardwareKeyAlreadyActive',
  ALREADY_REGISTERED = 'HardwareKeyAlreadyRegistered',
  PROOF_REQUIRED = 'HardwareKeyProofRequired', // the admin's own key may not decide (yet)
  SELF_APPROVAL = 'HardwareKeySelfApproval', // the key belongs to the admin's own account
}

export interface HardwareKeyStatus {
  // absent in an API from before the levels: it behaves as Approved there
  level?: HardwareKeyLevel;
  required: boolean;
  keyState: HardwareKeyState;
  fingerprint?: string;
  proven: boolean;
}

export interface HardwareKeyChallenge {
  challenge: string;
  message: string;
  namespace: string;
  expiry: string;
}

export interface HardwareKeyEnrollment {
  challenge: string;
  signature: string;
  publicKey: string;
  attestation: string;
  attestationIntermediate: string;
}

// Who approved a key and when (the API's audit row of the approval).
export interface StaffHardwareKeyApproval {
  userDataId: number;
  name?: string;
  mail?: string;
  date: string;
}

// One key as the admin list shows it. Person, serial and firmware come from the account and the attestation; an
// approved key names the administrator who approved it.
export interface StaffHardwareKey {
  approval?: StaffHardwareKeyApproval;
  // the key belongs to the account of the signed-in admin, who never approves it (absent in an older API)
  ownAccount?: boolean;
  id: number;
  userDataId: number;
  name?: string;
  mail?: string;
  fingerprint: string;
  publicKey?: string;
  serial?: number;
  firmware?: string;
  status: HardwareKeyState;
  created: string;
  lastUsed?: string;
}

// The staff member's own routes. They take every valid token, also the pending one. skipAuthHandling: a 401 here
// means an expired session or a refused proof; the gate shows its own screen for it instead of a silent logout.
export function useHardwareKeyAuth(): {
  getStatus: () => Promise<HardwareKeyStatus>;
  createLoginChallenge: () => Promise<HardwareKeyChallenge>;
  verifyLogin: (challenge: string, signature: string) => Promise<{ accessToken: string }>;
  createEnrollmentChallenge: () => Promise<HardwareKeyChallenge>;
  enroll: (dto: HardwareKeyEnrollment) => Promise<StaffHardwareKey>;
} {
  const { call } = useApi();

  return useMemo(
    () => ({
      getStatus: () =>
        call<HardwareKeyStatus>({ url: 'auth/hardwareKey/status', method: 'GET', skipAuthHandling: true }),
      createLoginChallenge: () =>
        call<HardwareKeyChallenge>({ url: 'auth/hardwareKey/challenge', method: 'POST', skipAuthHandling: true }),
      verifyLogin: (challenge: string, signature: string) =>
        call<{ accessToken: string }>({
          url: 'auth/hardwareKey/verify',
          method: 'POST',
          data: { challenge, signature },
          skipAuthHandling: true,
        }),
      createEnrollmentChallenge: () =>
        call<HardwareKeyChallenge>({
          url: 'auth/hardwareKey/enrollment/challenge',
          method: 'POST',
          skipAuthHandling: true,
        }),
      enroll: (dto: HardwareKeyEnrollment) =>
        call<StaffHardwareKey>({ url: 'auth/hardwareKey', method: 'POST', data: dto, skipAuthHandling: true }),
    }),
    [call],
  );
}

// The administration of the keys (Admin, with a proven session).
export function useHardwareKeyAdmin(): {
  getKeys: (status: HardwareKeyState) => Promise<StaffHardwareKey[]>;
  approveKey: (id: number) => Promise<StaffHardwareKey>;
  rejectKey: (id: number) => Promise<StaffHardwareKey>;
  revokeKey: (id: number) => Promise<StaffHardwareKey>;
} {
  const { call } = useGuardedApi();

  return useMemo(
    () => ({
      getKeys: (status: HardwareKeyState) =>
        call<StaffHardwareKey[]>({ url: `hardwareKey?status=${status}`, method: 'GET' }),
      approveKey: (id: number) => call<StaffHardwareKey>({ url: `hardwareKey/${id}/approve`, method: 'PUT' }),
      rejectKey: (id: number) => call<StaffHardwareKey>({ url: `hardwareKey/${id}/reject`, method: 'PUT' }),
      revokeKey: (id: number) => call<StaffHardwareKey>({ url: `hardwareKey/${id}/revoke`, method: 'PUT' }),
    }),
    [call],
  );
}
