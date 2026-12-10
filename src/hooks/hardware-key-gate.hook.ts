import { ApiError, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWalletContext } from 'src/contexts/wallet.context';
import {
  getHelperAttestation,
  getHelperStatus,
  HardwareKeyHelperError,
  HardwareKeyHelperStatus,
  HELPER_PROBE_TIMEOUT_MS,
  signWithHelper,
} from 'src/util/hardware-key-helper';
import {
  HARDWARE_KEY_RENEWAL_LEAD_MS,
  HardwareKeySession,
  readHardwareKeySession,
} from 'src/util/hardware-key-session';
import {
  createHardwareKeyCredential,
  getHardwareKeyAssertion,
  HardwareKeyWebAuthnError,
  isWebAuthnSupported,
} from 'src/util/hardware-key-webauthn';
import {
  HardwareKeyErrorCode,
  HardwareKeyNextStep,
  HardwareKeyPath,
  HardwareKeyState,
  HardwareKeyStatus,
  useHardwareKeyAuth,
} from './hardware-key.hook';
import { useNavigation } from './navigation.hook';

// The staff YubiKey proof in front of the staff screens (backend docs/hardware-key-login.md). The local signing helper
// comes first: when it answers, the whole proof - and, for an account without a key, the registration of the YubiKey
// - runs without a touch, a prompt or a click. Only when the helper does not answer does the gate fall back to WebAuthn
// in the browser: one button, one touch. A key counts as soon as it is added (stage 1): no screen waits for an approval.
export type HardwareKeyGateStep =
  | 'checking' // asking the API whether this session needs a hardware-key proof
  | 'open' // no proof needed (or proven): the staff screen shows
  | 'working' // the helper path runs (status, registration, challenge, signature, verification), or an answer is checked
  | 'key-missing' // the helper runs, no YubiKey is plugged in
  | 'register' // WebAuthn: the account has no key yet; one button adds the YubiKey and signs in
  | 'confirm' // WebAuthn: one button starts the touch
  | 'touch' // WebAuthn: the browser waits for the touch of the YubiKey
  | 'cancelled' // WebAuthn: the prompt was cancelled or ran out
  | 'wrong-key' // a YubiKey that is not registered for this account answered
  | 'helper-only' // the account's key is set up for the helper only, and the helper does not answer here
  | 'unsupported' // neither the helper nor WebAuthn is available in this browser
  | 'session-expired' // the sign-in ran out: sign in again
  | 'error'; // network or API error, or a refusal with its own explanation

// network: retried by itself; registration: the API refused the key; not-yubikey: the key is no genuine YubiKey (or a
// synced passkey); already-registered: the key belongs to a registration already; blocked: the account may not use
// the staff area; signature: the API refused the answer; helper-denied: the local helper refused to sign
export type HardwareKeyGateErrorKind =
  | 'network'
  | 'registration'
  | 'not-yubikey'
  | 'already-registered'
  | 'blocked'
  | 'signature'
  | 'helper-denied';

// which path the gate took: the helper, or the WebAuthn fallback
export type HardwareKeyGateMode = 'helper' | 'webauthn';

type RetryAction = 'check' | 'run' | 'register' | 'confirm';

interface GateState {
  step: HardwareKeyGateStep;
  mode?: HardwareKeyGateMode;
  // the proof runs out while the staff screen is open; the screen stays mounted behind the gate
  renewal: boolean;
  // fingerprint of the account's key as the API knows it
  fingerprint?: string;
  errorKind?: HardwareKeyGateErrorKind;
}

// How often the gate looks again by itself while it waits for something outside the page. A WebAuthn screen is never
// re-checked by itself: the touch needs the click of the person.
export const HARDWARE_KEY_POLL_MS: Partial<Record<HardwareKeyGateStep, number>> = {
  'key-missing': 2000,
  'wrong-key': 3000, // helper only: another YubiKey may be plugged in
  'helper-only': 5000, // the helper may be started
  unsupported: 5000, // the helper may be started
  error: 15000,
};

// Refusals that name the state of the key that answered, not of the account's active key.
const OTHER_KEY_CODES: string[] = [
  HardwareKeyErrorCode.NOT_REGISTERED,
  HardwareKeyErrorCode.PENDING,
  HardwareKeyErrorCode.REJECTED,
  HardwareKeyErrorCode.REVOKED,
];

// The answer of an attempt that a newer attempt replaced, or that ended with the gate.
const STALE = Symbol('stale');

type Guard = <T>(promise: Promise<T>) => Promise<T>;
const unguarded: Guard = (promise) => promise;

// Tokens for which the API said that no proof is needed; the gate of the next staff screen does not ask again.
const openTokens = new Set<string>();

export function forgetHardwareKeyStatus(): void {
  openTokens.clear();
}

// setTimeout takes at most 2^31-1 ms (about 24.8 days); a longer delay fires at once.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

// Runs fn at the given time (ms since epoch), also when that is further away than one timeout can wait: the timer
// re-arms itself until the time is within reach. Returns the cancel function.
function runAt(time: number, fn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const arm = () => {
    const delay = time - Date.now();
    timer = delay > MAX_TIMEOUT_MS ? setTimeout(arm, MAX_TIMEOUT_MS) : setTimeout(fn, Math.max(0, delay));
  };
  arm();
  return () => clearTimeout(timer);
}

// The status of an API before stage 1 names no paths and no next step: an active key there is a helper (PIV) key.
function stageOneStatus(status: HardwareKeyStatus): Required<Pick<HardwareKeyStatus, 'paths' | 'nextStep'>> {
  const active = status.keyState === HardwareKeyState.ACTIVE;
  return {
    paths: status.paths ?? (active ? [HardwareKeyPath.PIV] : []),
    nextStep: status.nextStep ?? (active ? HardwareKeyNextStep.LOGIN : HardwareKeyNextStep.REGISTER),
  };
}

// The helper's status, or undefined when it does not answer (not installed, not running, blocked by the browser). A
// helper that answers its status with an error has no YubiKey.
async function probeHelper(): Promise<HardwareKeyHelperStatus | undefined> {
  try {
    return await getHelperStatus(HELPER_PROBE_TIMEOUT_MS);
  } catch (e) {
    if (e instanceof HardwareKeyHelperError && e.kind === 'unreachable') return undefined;
    if (e instanceof HardwareKeyHelperError && e.kind === 'refused') return { version: '', keyPresent: false };
    throw e;
  }
}

// The step the gate can take without asking the API; undefined when only the API can tell.
function stepWithoutApi(
  token: string | undefined,
  session: HardwareKeySession | undefined,
  isInitialized: boolean,
  isLoggedIn: boolean,
  proofFor: string[],
): HardwareKeyGateStep | undefined {
  if (!isInitialized) return 'checking';
  if (!token || !session) return 'open';
  const staff = session.pending || session.coveredRole;
  if (staff && session.expiresAt != null && session.expiresAt <= Date.now()) return 'session-expired';
  if (!isLoggedIn || !staff) return 'open';
  if (!session.pending && session.proven) return 'open';
  if (openTokens.has(token) && !proofFor.includes(session.role as string)) return 'open';
  return undefined;
}

export interface HardwareKeyGate {
  step: HardwareKeyGateStep;
  mode?: HardwareKeyGateMode;
  renewal: boolean;
  fingerprint?: string;
  errorKind?: HardwareKeyGateErrorKind;
  confirm: () => void; // WebAuthn: touch to sign in
  register: () => void; // WebAuthn: touch to add the YubiKey and sign in
  retry: () => void;
  retryTouch: () => void; // after a cancelled prompt: the same touch again
  signInAgain: () => void;
}

// proofFor: roles that need the proof on this screen even while the API does not require it yet (the API's own
// hardware-key administration refuses every session without a proof).
export function useHardwareKeyGate(proofFor: string[]): HardwareKeyGate {
  const { getAuthToken, setAuthToken } = useAuthContext();
  const { isLoggedIn, logout } = useSessionContext();
  const { isInitialized } = useWalletContext();
  const { navigate } = useNavigation();
  const api = useHardwareKeyAuth();

  // a new token changes the session state of the auth context, so every render reads the current token
  const token = getAuthToken();
  const hardwareKeySession = useMemo(() => readHardwareKeySession(token), [token]);

  // a gate that can decide without the API opens at once, without a spinner in between
  const [state, setState] = useState<GateState>(() => ({
    step: stepWithoutApi(token, hardwareKeySession, isInitialized, isLoggedIn, proofFor) ?? 'checking',
    renewal: false,
  }));
  const attempt = useRef(0);
  const retryAction = useRef<RetryAction>('check');
  const renewalRef = useRef(false);
  renewalRef.current = state.renewal;
  const stepRef = useRef(state.step);
  stepRef.current = state.step;
  const modeRef = useRef<HardwareKeyGateMode | undefined>(state.mode);
  modeRef.current = state.mode;
  // the fingerprint of the helper's YubiKey that the API refused: a re-check signs again only for another one
  const refusedFingerprint = useRef<string | undefined>();
  // cross-path: an account with a WebAuthn credential only, proven with it on a device with the helper, gets the
  // helper's key added right after the proof, without a touch
  const addHelperKeyAfterProof = useRef(false);
  const addHelperKeyNow = useRef(false);

  const update = useCallback((patch: Partial<GateState>) => setState((prev) => ({ ...prev, ...patch })), []);

  const fail = useCallback(
    (error: unknown, action: RetryAction) => {
      if (error === STALE) return;
      retryAction.current = action;
      const afterTouch = action === 'confirm' || action === 'register';

      if (error instanceof HardwareKeyWebAuthnError) {
        switch (error.kind) {
          case 'cancelled':
            return update({ step: 'cancelled' });
          case 'unsupported':
            return update({ step: 'unsupported' });
          case 'registered':
            return update({ step: 'error', errorKind: 'already-registered' });
          default:
            return update({ step: 'error', errorKind: action === 'register' ? 'registration' : 'signature' });
        }
      }

      if (error instanceof HardwareKeyHelperError) {
        // a helper that stops answering in the middle: start over, the next attempt may take the fallback
        if (error.kind === 'unreachable') {
          retryAction.current = 'run';
          return update({ step: 'error', errorKind: 'network' });
        }
        if (error.kind === 'refused') return update({ step: 'key-missing' });
        // the helper refused to sign or to give the attestation: asking it again by itself would only repeat that
        if (error.kind === 'denied') return update({ step: 'error', errorKind: 'helper-denied' });
        return update({ step: 'error', errorKind: 'network' });
      }

      const apiError = error as Partial<ApiError> | undefined;
      switch (apiError?.code) {
        case HardwareKeyErrorCode.NOT_REGISTERED:
        case HardwareKeyErrorCode.PENDING:
        case HardwareKeyErrorCode.REJECTED:
        case HardwareKeyErrorCode.REVOKED:
          // the answer of a key that is not one of the account's; else the keys of the account changed since the
          // status: the next try reads it again
          if (action === 'confirm') return update({ step: 'wrong-key' });
          retryAction.current = 'run';
          return update({ step: 'error', errorKind: 'network' });
        case HardwareKeyErrorCode.ATTESTATION_INVALID:
          return update({ step: 'error', errorKind: 'not-yubikey' });
        case HardwareKeyErrorCode.SIGNATURE_INVALID:
        case HardwareKeyErrorCode.CLIENT_DATA_INVALID:
        case HardwareKeyErrorCode.COUNTER_REGRESSION:
          // a malformed answer or one of another page: answering again by itself would only repeat it
          return update({ step: 'error', errorKind: 'signature' });
        case HardwareKeyErrorCode.CHALLENGE_INVALID:
        case HardwareKeyErrorCode.PROOF_REQUIRED:
        case HardwareKeyErrorCode.ALREADY_ACTIVE:
          // the challenge ran out, or the account got a key in the meantime: the next try reads the status again
          retryAction.current = 'run';
          return update({ step: 'error', errorKind: 'network' });
        case HardwareKeyErrorCode.WEBAUTHN_UNAVAILABLE:
          return update({ step: 'unsupported' });
        case HardwareKeyErrorCode.SESSION_MISMATCH:
          // a session of another role (for example from before a promotion): only a new sign-in helps
          return update({ step: 'session-expired' });
        case HardwareKeyErrorCode.NOT_REQUIRED:
          return update({ step: 'open', renewal: false });
        case HardwareKeyErrorCode.ALREADY_REGISTERED:
          return update({ step: 'error', errorKind: 'already-registered' });
        case HardwareKeyErrorCode.USER_INACTIVE:
          return update({ step: 'error', errorKind: 'blocked' });
      }

      if (apiError?.statusCode === 401) return update({ step: 'session-expired' });
      if (action === 'register') return update({ step: 'error', errorKind: 'registration' });
      // a connection problem after a touch is retried by reading the status, never by asking for a touch by itself
      if (afterTouch) retryAction.current = 'run';
      update({ step: 'error', errorKind: 'network' });
    },
    [update],
  );

  const finish = useCallback(
    (accessToken: string) => {
      openTokens.add(accessToken);
      if (addHelperKeyAfterProof.current) {
        addHelperKeyAfterProof.current = false;
        addHelperKeyNow.current = true;
      }
      setAuthToken(accessToken);
      update({ step: 'open', renewal: false });
    },
    [setAuthToken, update],
  );

  // Starts a new attempt and returns its guard: a promise passed through the guard fails with STALE once a newer
  // attempt started or the gate went away, so an old answer never moves the gate.
  const startAttempt = useCallback((): Guard => {
    const id = ++attempt.current;
    return <T>(promise: Promise<T>): Promise<T> =>
      promise.then(
        (value) => {
          if (id !== attempt.current) throw STALE;
          return value;
        },
        (error) => {
          throw id !== attempt.current ? STALE : error;
        },
      );
  }, []);

  // --- HELPER PATH --- //

  // The registration of the helper's slot 9a key: attestation, enrollment challenge, signature. Active at once.
  const registerWithHelper = useCallback(
    async (guard: Guard): Promise<void> => {
      const attestation = await guard(getHelperAttestation());
      const challenge = await guard(api.createEnrollmentChallenge());
      const signature = await guard(signWithHelper(challenge.message, challenge.namespace));
      await guard(
        api.enroll({
          challenge: challenge.challenge,
          signature,
          publicKey: attestation.publicKey,
          attestation: attestation.attestation,
          attestationIntermediate: attestation.attestationIntermediate,
        }),
      );
    },
    [api],
  );

  // challenge -> signature -> verification; a challenge that ran out between request and answer is asked for once more
  const loginWithHelper = useCallback(
    async (guard: Guard, paths: HardwareKeyPath[], helper: HardwareKeyHelperStatus): Promise<void> => {
      for (let retry = 0; ; retry++) {
        const challenge = await guard(api.createLoginChallenge());
        const signature = await guard(signWithHelper(challenge.message, challenge.namespace));

        try {
          const { accessToken } = await guard(api.verifyLogin(challenge.challenge, signature));
          return finish(accessToken);
        } catch (e) {
          const code = (e as Partial<ApiError>)?.code;
          if (retry === 0 && code === HardwareKeyErrorCode.CHALLENGE_INVALID) continue;
          if (OTHER_KEY_CODES.includes(code as string)) {
            // the YubiKey in the helper is not a key of this account; a WebAuthn credential of the account may prove
            refusedFingerprint.current = helper.fingerprint;
            if (paths.includes(HardwareKeyPath.WEBAUTHN) && isWebAuthnSupported())
              return update({ step: 'confirm', mode: 'webauthn' });
            return update({ step: 'wrong-key' });
          }
          throw e;
        }
      }
    },
    [api, finish, update],
  );

  // --- WEBAUTHN FALLBACK --- //

  const toWebAuthn = useCallback(
    (paths: HardwareKeyPath[], nextStep: HardwareKeyNextStep) => {
      if (!isWebAuthnSupported()) return update({ step: 'unsupported', mode: 'webauthn' });
      if (nextStep === HardwareKeyNextStep.REGISTER) return update({ step: 'register', mode: 'webauthn' });
      if (!paths.includes(HardwareKeyPath.WEBAUTHN)) return update({ step: 'helper-only', mode: 'webauthn' });
      return update({ step: 'confirm', mode: 'webauthn' });
    },
    [update],
  );

  const register = useCallback(async () => {
    const guard = startAttempt();
    update({ step: 'touch' });
    try {
      const options = await guard(api.createWebAuthnRegistrationOptions());
      const credential = await guard(createHardwareKeyCredential(options));
      update({ step: 'working' });
      const { accessToken } = await guard(api.registerWebAuthn({ challenge: options.challenge, ...credential }));
      finish(accessToken);
    } catch (e) {
      fail(e, 'register');
    }
  }, [api, fail, finish, startAttempt, update]);

  const confirm = useCallback(async () => {
    const guard = startAttempt();
    update({ step: 'touch' });
    try {
      const options = await guard(api.createWebAuthnLoginOptions());
      const assertion = await guard(getHardwareKeyAssertion(options));
      update({ step: 'working' });
      const { accessToken } = await guard(api.verifyWebAuthnLogin({ challenge: options.challenge, ...assertion }));
      finish(accessToken);
    } catch (e) {
      fail(e, 'confirm');
    }
  }, [api, fail, finish, startAttempt, update]);

  // --- THE PROOF --- //

  // helper status and account status -> the helper path, or the WebAuthn fallback. quiet: a re-check by the gate
  // itself, which keeps the current screen until there is something new to show.
  const run = useCallback(
    async (quiet: boolean) => {
      const guard = startAttempt();
      if (!quiet) update({ step: 'working' });

      try {
        const [helper, status] = await guard(Promise.all([probeHelper(), api.getStatus()]));
        const { paths, nextStep } = stageOneStatus(status);
        update({ fingerprint: status.fingerprint });

        if (!helper) return toWebAuthn(paths, nextStep);

        update({ mode: 'helper' });
        if (!helper.keyPresent) return update({ step: 'key-missing' });
        // a re-check of a refused YubiKey signs again only when the helper names another one
        if (
          quiet &&
          stepRef.current === 'wrong-key' &&
          (!helper.fingerprint || helper.fingerprint === refusedFingerprint.current)
        )
          return;

        if (nextStep === HardwareKeyNextStep.REGISTER) {
          // the first key of the account: the helper registers its YubiKey and signs in with it, without a click
          update({ step: 'working' });
          try {
            await registerWithHelper(guard);
          } catch (e) {
            return fail(e, 'register');
          }
          return await loginWithHelper(guard, paths, helper);
        }

        if (!paths.includes(HardwareKeyPath.PIV)) {
          // registered on the WebAuthn path only: one touch proves the session, then the helper's key is added
          addHelperKeyAfterProof.current = true;
          return toWebAuthn(paths, nextStep);
        }

        // from here on the sign-in runs: a quiet re-check shows it, which also ends the automatic re-checks
        update({ step: 'working' });
        await loginWithHelper(guard, paths, helper);
      } catch (e) {
        fail(e, 'run');
      }
    },
    [api, fail, loginWithHelper, registerWithHelper, startAttempt, toWebAuthn, update],
  );

  // Does this session need the proof at all? If so, the proof starts by itself.
  const check = useCallback(async () => {
    const known = stepWithoutApi(token, hardwareKeySession, isInitialized, isLoggedIn, proofFor);
    // a new proven token (another tab) neither closes a renewal nor stops the renewal that is running
    if (known === 'open' && renewalRef.current && hardwareKeySession?.proven) return;

    const guard = startAttempt();
    if (known) return update(known === 'open' ? { step: 'open', renewal: false } : { step: known });
    // stepWithoutApi answers every session without a token, so only a token reaches the API
    const sessionToken = token as string;

    update({ step: 'checking' });
    try {
      const status = await guard(api.getStatus());
      const forced = proofFor.includes(hardwareKeySession?.role as string);
      if ((status.required || forced) && !status.proven) return void run(false);
      openTokens.add(sessionToken);
      update({ step: 'open' });
    } catch (e) {
      // an API without the hardware-key routes needs no proof; it enforces the roles itself
      if ((e as Partial<ApiError>)?.statusCode === 404) {
        openTokens.add(sessionToken);
        return update({ step: 'open' });
      }
      fail(e, 'check');
    }
    // proofFor is a constant of the route, so it is no dependency
  }, [api, fail, hardwareKeySession, isInitialized, isLoggedIn, run, startAttempt, token, update]);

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

  // Cross-path: the helper's key is added from the session the WebAuthn touch just proved. It runs in the background
  // with the new token; a refusal changes nothing for the open screen (the next sign-in takes the touch again).
  useEffect(() => {
    if (state.step !== 'open' || !addHelperKeyNow.current || !hardwareKeySession?.proven) return;
    addHelperKeyNow.current = false;
    registerWithHelper(unguarded).catch(() => undefined);
  }, [state.step, hardwareKeySession, registerWithHelper]);

  // The proof lasts as long as its token. Shortly before it runs out the gate proves again: through the helper without
  // anything to do, else it returns with the touch over the open screen.
  const expiresAt = hardwareKeySession?.expiresAt;
  const proven = hardwareKeySession?.proven === true;
  useEffect(() => {
    if (state.step !== 'open' || !proven || expiresAt == null) return;
    return runAt(expiresAt - HARDWARE_KEY_RENEWAL_LEAD_MS, () => {
      renewalRef.current = true;
      update({ renewal: true });
      run(false);
    });
  }, [state.step, proven, expiresAt, run, update]);

  // A token that ran out cannot ask for a proof any more.
  useEffect(() => {
    if (state.step === 'open' || state.step === 'session-expired' || expiresAt == null) return;
    return runAt(expiresAt, () => update({ step: 'session-expired' }));
  }, [state.step, expiresAt, update]);

  // Re-check by itself while waiting for the helper or the YubiKey, or the network. A refusal with its own screen stays
  // on it: trying again by itself would hide why it failed. A screen of the WebAuthn fallback waits for the person.
  const isError = state.step === 'error';
  const waitsForTouch = state.step === 'wrong-key' && state.mode === 'webauthn';
  const interval =
    (isError && state.errorKind !== 'network') || waitsForTouch ? undefined : HARDWARE_KEY_POLL_MS[state.step];
  // The next re-check is planned only after the previous one finished, so a slow signature is never cut off.
  useEffect(() => {
    if (interval == null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await (isError ? retryRef.current() : run(true));
      if (!stopped) timer = setTimeout(tick, interval);
    };
    timer = setTimeout(tick, interval);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [interval, isError, run]);

  const retry = useCallback(() => {
    switch (retryAction.current) {
      case 'check':
        return check();
      case 'register':
        return modeRef.current === 'helper' ? run(false) : update({ step: 'register' });
      case 'confirm':
        return update({ step: 'confirm' });
      default:
        return run(false);
    }
  }, [check, run, update]);
  const retryRef = useRef(retry);
  retryRef.current = retry;

  // the click on "Try again" after a cancelled prompt is itself the gesture the browser needs for the touch
  const retryTouch = useCallback(
    () => (retryAction.current === 'register' ? register() : confirm()),
    [confirm, register],
  );

  const signInAgain = useCallback(async () => {
    attempt.current++;
    navigate('/login', { setRedirect: true });
    await logout();
  }, [logout, navigate]);

  return {
    step: state.step,
    mode: state.mode,
    renewal: state.renewal,
    fingerprint: state.fingerprint,
    errorKind: state.errorKind,
    confirm: () => void confirm(),
    register: () => void register(),
    retry,
    retryTouch: () => void retryTouch(),
    signInAgain,
  };
}
