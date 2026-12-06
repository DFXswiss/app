import { ApiError, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWalletContext } from 'src/contexts/wallet.context';
import {
  getHelperAttestation,
  getHelperStatus,
  HardwareKeyHelperError,
  signWithHelper,
} from 'src/util/hardware-key-helper';
import { HARDWARE_KEY_RENEWAL_LEAD_MS, readHardwareKeySession } from 'src/util/hardware-key-session';
import { HardwareKeyErrorCode, HardwareKeyState, useHardwareKeyAuth } from './hardware-key.hook';
import { useNavigation } from './navigation.hook';

export type HardwareKeyGateStep =
  | 'checking' // asking the API whether this session needs a hardware-key proof
  | 'open' // no proof needed (or proven): the staff screen shows
  | 'confirm' // the proof is needed: one sentence, the picture, one button
  | 'working' // helper status -> challenge -> signature -> verification
  | 'helper-missing' // the local signing helper does not answer
  | 'key-missing' // the helper runs, no YubiKey is plugged in
  | 'register' // the account has no key: offer to register the plugged-in one
  | 'registering' // self-registration running
  | 'pending' // the key waits for the approval of an administrator
  | 'rejected' // an administrator rejected the key
  | 'revoked' // the key was revoked
  | 'wrong-key' // another YubiKey than the registered one is plugged in
  | 'session-expired' // the sign-in ran out: sign in again
  | 'error'; // network or API error

export type HardwareKeyGateErrorKind = 'network' | 'registration';

type RetryAction = 'check' | 'run' | 'register';

interface GateState {
  step: HardwareKeyGateStep;
  // the proof runs out while the staff screen is open; the screen stays mounted behind the gate
  renewal: boolean;
  // fingerprint of the account's key as the API knows it (registered, pending, rejected or revoked)
  fingerprint?: string;
  // fingerprint of the key plugged in, as the helper reports it
  helperFingerprint?: string;
  errorKind?: HardwareKeyGateErrorKind;
}

// How often the gate looks again by itself while it waits for something outside the page.
export const HARDWARE_KEY_POLL_MS: Partial<Record<HardwareKeyGateStep, number>> = {
  'helper-missing': 3000,
  'key-missing': 2000,
  'wrong-key': 3000,
  pending: 10000,
  error: 15000,
};

// Tokens for which the API said that no proof is needed; the gate of the next staff screen does not ask again.
const openTokens = new Set<string>();

export function forgetHardwareKeyStatus(): void {
  openTokens.clear();
}

export interface HardwareKeyGate {
  step: HardwareKeyGateStep;
  renewal: boolean;
  fingerprint?: string;
  helperFingerprint?: string;
  errorKind?: HardwareKeyGateErrorKind;
  confirm: () => void;
  register: () => void;
  retry: () => void;
  signInAgain: () => void;
}

export function useHardwareKeyGate(): HardwareKeyGate {
  const { getAuthToken, setAuthToken, session } = useAuthContext();
  const { isLoggedIn, logout } = useSessionContext();
  const { isInitialized } = useWalletContext();
  const { navigate } = useNavigation();
  const api = useHardwareKeyAuth();

  const [state, setState] = useState<GateState>({ step: 'checking', renewal: false });
  const attempt = useRef(0);
  const retryAction = useRef<RetryAction>('check');
  const renewalRef = useRef(false);
  renewalRef.current = state.renewal;

  // the session object changes with every new token, so this render reads the current one
  const token = session ? getAuthToken() : undefined;
  const hardwareKeySession = useMemo(() => readHardwareKeySession(token), [token]);

  const update = useCallback((patch: Partial<GateState>) => setState((prev) => ({ ...prev, ...patch })), []);

  const fail = useCallback(
    (error: unknown, action: RetryAction) => {
      retryAction.current = action;

      if (error instanceof HardwareKeyHelperError) {
        if (error.kind === 'unreachable') return update({ step: 'helper-missing' });
        if (error.kind === 'refused') return update({ step: 'key-missing' });
        return update({ step: 'error', errorKind: 'network' });
      }

      const apiError = error as Partial<ApiError> | undefined;
      switch (apiError?.code) {
        case HardwareKeyErrorCode.NOT_REGISTERED:
          return update({ step: 'register' });
        case HardwareKeyErrorCode.PENDING:
          return update({ step: 'pending' });
        case HardwareKeyErrorCode.REJECTED:
          return update({ step: 'rejected' });
        case HardwareKeyErrorCode.REVOKED:
          return update({ step: 'revoked' });
        case HardwareKeyErrorCode.SIGNATURE_INVALID:
          return update({ step: 'wrong-key' });
      }

      if (apiError?.statusCode === 401) return update({ step: 'session-expired' });
      update({ step: 'error', errorKind: action === 'register' ? 'registration' : 'network' });
    },
    [update],
  );

  const finish = useCallback(
    (accessToken: string) => {
      openTokens.add(accessToken);
      setAuthToken(accessToken);
      update({ step: 'open', renewal: false });
    },
    [setAuthToken, update],
  );

  // helper status -> account status -> challenge -> signature -> verification. quiet: a re-check by the gate
  // itself, which keeps the current screen until there is something new to show.
  const run = useCallback(
    async (quiet: boolean) => {
      const id = ++attempt.current;
      const isCurrent = () => id === attempt.current;
      if (!quiet) update({ step: 'working' });

      try {
        const helper = await getHelperStatus();
        if (!isCurrent()) return;
        if (!helper.keyPresent) return update({ step: 'key-missing' });

        const status = await api.getStatus();
        if (!isCurrent()) return;
        update({ fingerprint: status.fingerprint, helperFingerprint: helper.fingerprint });

        switch (status.keyState) {
          case HardwareKeyState.NONE:
            return update({ step: 'register' });
          case HardwareKeyState.PENDING:
            return update({ step: 'pending' });
          case HardwareKeyState.REJECTED:
            return update({ step: 'rejected' });
          case HardwareKeyState.REVOKED:
            return update({ step: 'revoked' });
        }

        if (status.fingerprint && helper.fingerprint && status.fingerprint !== helper.fingerprint) {
          return update({ step: 'wrong-key' });
        }

        // a challenge that ran out between the request and the answer is asked for once more, silently
        for (let retry = 0; ; retry++) {
          const challenge = await api.createLoginChallenge();
          if (!isCurrent()) return;
          const signature = await signWithHelper(challenge.message, challenge.namespace);
          if (!isCurrent()) return;

          try {
            const { accessToken } = await api.verifyLogin(challenge.challenge, signature);
            if (isCurrent()) finish(accessToken);
            return;
          } catch (e) {
            if (retry === 0 && (e as Partial<ApiError>)?.code === HardwareKeyErrorCode.CHALLENGE_EXPIRED) continue;
            throw e;
          }
        }
      } catch (e) {
        if (isCurrent()) fail(e, 'run');
      }
    },
    [api, fail, finish, update],
  );

  const register = useCallback(async () => {
    const id = ++attempt.current;
    const isCurrent = () => id === attempt.current;
    update({ step: 'registering' });

    try {
      const attestation = await getHelperAttestation();
      if (!isCurrent()) return;
      const challenge = await api.createEnrollmentChallenge();
      if (!isCurrent()) return;
      const signature = await signWithHelper(challenge.message, challenge.namespace);
      if (!isCurrent()) return;
      const key = await api.enroll({
        challenge: challenge.challenge,
        signature,
        publicKey: attestation.publicKey,
        attestation: attestation.attestation,
        attestationIntermediate: attestation.attestationIntermediate,
      });
      if (isCurrent()) update({ step: 'pending', fingerprint: key.fingerprint });
    } catch (e) {
      if (isCurrent()) fail(e, 'register');
    }
  }, [api, fail, update]);

  // Does this session need the proof at all?
  const check = useCallback(async () => {
    const id = ++attempt.current;
    const isCurrent = () => id === attempt.current;

    if (!isInitialized) return update({ step: 'checking' });
    if (!token || !hardwareKeySession) return update({ step: 'open', renewal: false });
    const { pending, proven, coveredRole, expiresAt } = hardwareKeySession;
    const staff = pending || coveredRole;
    if (staff && expiresAt != null && expiresAt <= Date.now()) return update({ step: 'session-expired' });
    if (!isLoggedIn || !staff) return update({ step: 'open', renewal: false });
    if (renewalRef.current) return;
    if (!pending && proven) return update({ step: 'open' });
    if (openTokens.has(token)) return update({ step: 'open' });

    update({ step: 'checking' });
    try {
      const status = await api.getStatus();
      if (!isCurrent()) return;
      if (status.required && !status.proven) return update({ step: 'confirm', fingerprint: status.fingerprint });
      openTokens.add(token);
      update({ step: 'open' });
    } catch (e) {
      if (!isCurrent()) return;
      // an API without the hardware-key routes needs no proof; it enforces the roles itself
      if ((e as Partial<ApiError>)?.statusCode === 404) {
        openTokens.add(token);
        return update({ step: 'open' });
      }
      fail(e, 'check');
    }
  }, [api, fail, hardwareKeySession, isInitialized, isLoggedIn, token, update]);

  useEffect(() => {
    check();
  }, [check]);

  // stop every running attempt when the gate goes away
  useEffect(
    () => () => {
      attempt.current++;
    },
    [],
  );

  // The proof lasts as long as its token. Shortly before it runs out the gate returns over the open screen.
  const expiresAt = hardwareKeySession?.expiresAt;
  const proven = hardwareKeySession?.proven === true;
  useEffect(() => {
    if (state.step !== 'open' || !proven || expiresAt == null) return;
    const timer = setTimeout(
      () => update({ step: 'confirm', renewal: true }),
      Math.max(0, expiresAt - HARDWARE_KEY_RENEWAL_LEAD_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [state.step, proven, expiresAt, update]);

  // A token that ran out cannot ask for a proof any more.
  useEffect(() => {
    if (state.step === 'open' || state.step === 'session-expired' || expiresAt == null) return;
    const timer = setTimeout(() => update({ step: 'session-expired' }), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [state.step, expiresAt, update]);

  // Re-check by itself while waiting for the helper, the YubiKey, the approval or the network.
  useEffect(() => {
    const interval = HARDWARE_KEY_POLL_MS[state.step];
    if (interval == null) return;
    const timer = setInterval(() => {
      if (state.step === 'error') return retryRef.current();
      run(true);
    }, interval);
    return () => clearInterval(timer);
  }, [state.step, run]);

  const retry = useCallback(() => {
    switch (retryAction.current) {
      case 'check':
        return check();
      case 'register':
        return update({ step: 'register' });
      default:
        return run(false);
    }
  }, [check, run, update]);
  const retryRef = useRef(retry);
  retryRef.current = retry;

  const signInAgain = useCallback(async () => {
    attempt.current++;
    navigate('/login', { setRedirect: true });
    await logout();
  }, [logout, navigate]);

  return {
    step: state.step,
    renewal: state.renewal,
    fingerprint: state.fingerprint,
    helperFingerprint: state.helperFingerprint,
    errorKind: state.errorKind,
    confirm: () => run(false),
    register,
    retry,
    signInAgain,
  };
}
