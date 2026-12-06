import { useApi } from '@dfx.swiss/react';
import { useMemo } from 'react';
import { useGuardedApi } from './guarded-api.hook';

// Client of the hardware-key routes of the API (staff login with a YubiKey). The SDK has no hook family for
// them, so they go through useApi / useGuardedApi like the other staff routes.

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
}

export interface HardwareKeyStatus {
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

// One key as the admin list shows it. Person, serial and firmware come from the account and the attestation.
export interface StaffHardwareKey {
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
