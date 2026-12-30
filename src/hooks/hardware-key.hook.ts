import { useApi } from '@dfx.swiss/react';
import { useMemo } from 'react';
import type {
  HardwareKeyWebAuthnAssertion,
  HardwareKeyWebAuthnLoginOptions,
  HardwareKeyWebAuthnRegistration,
  HardwareKeyWebAuthnRegistrationOptions,
} from 'src/util/hardware-key-webauthn';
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
  ALREADY_REGISTERED = 'HardwareKeyAlreadyRegistered',
  ATTESTATION_INVALID = 'HardwareKeyAttestationInvalid', // not a genuine YubiKey (or a synced passkey)
  PUBLIC_KEY_INVALID = 'HardwareKeyPublicKeyInvalid', // the public key is no ssh-ed25519 key line
  KEY_MISMATCH = 'HardwareKeyMismatch', // public key, signing key and attested key are not the same key
  STATUS_CONFLICT = 'HardwareKeyStatusConflict', // the key is not in the status the action needs
  PROOF_REQUIRED = 'HardwareKeyProofRequired', // an admin route needs a session proven with a key (adding a key never does)
  CLIENT_DATA_INVALID = 'HardwareKeyClientDataInvalid', // WebAuthn: another origin, RP ID or challenge
  COUNTER_REGRESSION = 'HardwareKeyCounterRegression', // WebAuthn: the signature counter did not grow
  WEBAUTHN_UNAVAILABLE = 'HardwareKeyWebAuthnUnavailable', // WebAuthn is not configured for this API
  // the API's approval switch (hardwareKeyAdminApproval) is on and the key has no approval of an admin yet: it signs in
  // only after the approval
  APPROVAL_PENDING = 'HardwareKeyApprovalPending',
  SELF_APPROVAL = 'HardwareKeySelfApproval', // an admin cannot approve a key of their own account
}

// The paths on which an account has an active key: Piv (the local helper, the CLI) and WebAuthn (browser touch)
export enum HardwareKeyPath {
  PIV = 'Piv',
  WEBAUTHN = 'WebAuthn',
}

export enum HardwareKeyNextStep {
  // no active key: any genuine YubiKey is added; it counts at once only while the API's approval switch is off, else
  // after the approval of an admin
  REGISTER = 'Register',
  LOGIN = 'Login',
  DONE = 'Done',
  APPROVAL = 'Approval', // the API's approval switch is on and none of the account's active keys is approved yet
}

export interface HardwareKeyStatus {
  required: boolean;
  // the API's approval switch `hardwareKeyAdminApproval` (DFXswiss/backend, src/config/environments/<env>.ts, one
  // position per environment): while it is on, a key signs in only after an admin approved it. The app has no switch of
  // its own for it; an API without the switch does not send the field
  approvalRequired?: boolean;
  keyState: HardwareKeyState;
  fingerprint?: string;
  proven: boolean;
  paths: HardwareKeyPath[];
  nextStep: HardwareKeyNextStep;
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

// One key as the API's HardwareKeyDto answers it to the staff member's own registration (no account, no person).
export interface HardwareKey {
  id: number;
  status: HardwareKeyState;
  path: HardwareKeyPath;
  fingerprint: string;
  publicKey: string;
  firmware?: string;
  serial?: number;
  created: string;
  lastUsed?: string;
  // whether an admin of another account approved the key; an API without the approval does not send it
  approved?: boolean;
}

// One key as the admin list shows it. Person, serial and firmware come from the account and the attestation.
export interface StaffHardwareKey {
  id: number;
  userDataId: number;
  name?: string;
  mail?: string;
  fingerprint: string;
  publicKey: string;
  serial?: number;
  firmware?: string;
  status: HardwareKeyState;
  path: HardwareKeyPath;
  created: string;
  lastUsed?: string;
  // the approval of an admin (stored whatever the position of the API's approval switch): when and by which account.
  // An API without the approval does not send the fields
  approved?: boolean;
  approvedAt?: string;
  approvedBy?: number;
}

export interface HardwareKeyWebAuthnRegistrationResult {
  key: HardwareKey;
  // absent while the API's approval switch is on: the new key is stored, but it signs in only after an admin approved
  // it (the new key then waits for an admin; the status answers nextStep Approval only while no other key of the
  // account counts)
  accessToken?: string;
}

// The staff member's own routes. They take every valid token, also the pending one. skipAuthHandling: a 401 here
// means an expired session or a refused proof; the gate shows its own screen for it instead of a silent logout.
export function useHardwareKeyAuth(): {
  getStatus: () => Promise<HardwareKeyStatus>;
  getOwnKeys: () => Promise<HardwareKey[]>;
  createLoginChallenge: () => Promise<HardwareKeyChallenge>;
  verifyLogin: (challenge: string, signature: string) => Promise<{ accessToken: string }>;
  createEnrollmentChallenge: () => Promise<HardwareKeyChallenge>;
  enroll: (dto: HardwareKeyEnrollment) => Promise<HardwareKey>;
  createWebAuthnRegistrationOptions: () => Promise<HardwareKeyWebAuthnRegistrationOptions>;
  registerWebAuthn: (
    dto: HardwareKeyWebAuthnRegistration & { challenge: string },
  ) => Promise<HardwareKeyWebAuthnRegistrationResult>;
  createWebAuthnLoginOptions: () => Promise<HardwareKeyWebAuthnLoginOptions>;
  verifyWebAuthnLogin: (dto: HardwareKeyWebAuthnAssertion & { challenge: string }) => Promise<{ accessToken: string }>;
} {
  const { call } = useApi();

  return useMemo(
    () => ({
      getStatus: () =>
        call<HardwareKeyStatus>({ url: 'auth/hardwareKey/status', method: 'GET', skipAuthHandling: true }),
      // the keys of the account itself (every state), each with its approval
      getOwnKeys: () => call<HardwareKey[]>({ url: 'auth/hardwareKey', method: 'GET', skipAuthHandling: true }),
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
        call<HardwareKey>({ url: 'auth/hardwareKey', method: 'POST', data: dto, skipAuthHandling: true }),
      createWebAuthnRegistrationOptions: () =>
        call<HardwareKeyWebAuthnRegistrationOptions>({
          url: 'auth/hardwareKey/webAuthn/registration/options',
          method: 'POST',
          skipAuthHandling: true,
        }),
      registerWebAuthn: (dto: HardwareKeyWebAuthnRegistration & { challenge: string }) =>
        call<HardwareKeyWebAuthnRegistrationResult>({
          url: 'auth/hardwareKey/webAuthn/registration',
          method: 'POST',
          data: dto,
          skipAuthHandling: true,
        }),
      createWebAuthnLoginOptions: () =>
        call<HardwareKeyWebAuthnLoginOptions>({
          url: 'auth/hardwareKey/webAuthn/challenge',
          method: 'POST',
          skipAuthHandling: true,
        }),
      verifyWebAuthnLogin: (dto: HardwareKeyWebAuthnAssertion & { challenge: string }) =>
        call<{ accessToken: string }>({
          url: 'auth/hardwareKey/webAuthn/verify',
          method: 'POST',
          data: dto,
          skipAuthHandling: true,
        }),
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
