import { ApiError, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWalletContext } from 'src/contexts/wallet.context';
import {
  getHelperAttestation,
  getHelperStatus,
  HardwareKeyHelperError,
  signWithHelper,
} from 'src/util/hardware-key-helper';
import {
  HARDWARE_KEY_RENEWAL_LEAD_MS,
  HardwareKeySession,
  readHardwareKeySession,
} from 'src/util/hardware-key-session';
import {
  HardwareKeyErrorCode,
  HardwareKeyLevel,
  HardwareKeyState,
  HardwareKeyStatus,
  useHardwareKeyAuth,
} from './hardware-key.hook';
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
  | 'pending' // the key waits for the approval of an administrator (stage 2, or the API does not require the proof)
  | 'rejected' // an administrator rejected the key
  | 'revoked' // the key was revoked
  | 'wrong-key' // another YubiKey than the registered one is plugged in
  | 'session-expired' // the sign-in ran out: sign in again
  | 'error'; // network or API error

// network: retried by itself; registration: the API refused the key; already-registered: the key belongs to a
// registration already; blocked: the account may not use the staff area; signature: the API refused the signature
// helper-denied: the local helper refused to sign or to give the attestation
export type HardwareKeyGateErrorKind =
  'network' | 'registration' | 'already-registered' | 'blocked' | 'signature' | 'helper-denied';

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
  // the level of the API's hardware-key login, from the last status
  level?: HardwareKeyLevel;
  // the session is proven with a key that still waits for the approval of an administrator (stage 1)
  keyPending: boolean;
}

// What the open gate shows about the key that proved a token: whether it waits for the approval, and its code.
interface ProvenKey {
  pending: boolean;
  fingerprint?: string;
}

// An API without the level field behaves as stage 2: only an approved key proves.
function levelOf(status: HardwareKeyStatus): HardwareKeyLevel {
  return status.level ?? HardwareKeyLevel.APPROVED;
}

// the key of a proven session, from the status the API answered for it
function provenKeyOf(status: HardwareKeyStatus): ProvenKey {
  return { pending: status.proven && status.keyState === HardwareKeyState.PENDING, fingerprint: status.fingerprint };
}

// How often the gate looks again by itself while it waits for something outside the page.
export const HARDWARE_KEY_POLL_MS: Partial<Record<HardwareKeyGateStep, number>> = {
  'helper-missing': 3000,
  'key-missing': 2000,
  'wrong-key': 3000,
  pending: 10000,
  error: 15000,
};

// Refusals of the verification that name the state of the key that signed, not of the account's active key.
const OTHER_KEY_CODES: string[] = [
  HardwareKeyErrorCode.NOT_REGISTERED,
  HardwareKeyErrorCode.PENDING,
  HardwareKeyErrorCode.REJECTED,
  HardwareKeyErrorCode.REVOKED,
];

// The answer of an attempt that a newer attempt replaced, or that ended with the gate.
const STALE = Symbol('stale');

// Tokens for which the API said that no proof is needed; the gate of the next staff screen does not ask again.
const openTokens = new Set<string>();

// Proven tokens and their key as last asked, so the gate of the next staff screen opens with the notice of a pending
// key at once; it asks again for a key that was pending (approved in the meantime?), never for one that was not.
const provenKeys = new Map<string, ProvenKey>();

export function forgetHardwareKeyStatus(): void {
  openTokens.clear();
  provenKeys.clear();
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
  renewal: boolean;
  fingerprint?: string;
  helperFingerprint?: string;
  errorKind?: HardwareKeyGateErrorKind;
  level?: HardwareKeyLevel;
  keyPending: boolean;
  confirm: () => void;
  register: () => void;
  retry: () => void;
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
  const [state, setState] = useState<GateState>(() => {
    // a gate without a token finds nothing here
    const known = provenKeys.get(token as string);
    return {
      step: stepWithoutApi(token, hardwareKeySession, isInitialized, isLoggedIn, proofFor) ?? 'checking',
      renewal: false,
      keyPending: known?.pending ?? false,
      fingerprint: known?.fingerprint,
    };
  });
  const attempt = useRef(0);
  const retryAction = useRef<RetryAction>('check');
  const renewalRef = useRef(false);
  renewalRef.current = state.renewal;
  const stepRef = useRef(state.step);
  stepRef.current = state.step;
  const stateRef = useRef(state);
  stateRef.current = state;
  // The staff screen on display: every staff route renders its gate at the same place, so React may keep one gate
  // across an in-app navigation; the route change renders it again (its screen changes), and this reads the new path.
  const screen = window.location.pathname;
  // the token and screen for which this gate asked or learnt the key status already ("<token> <path>")
  const statusAskedFor = useRef<string>();

  const update = useCallback((patch: Partial<GateState>) => setState((prev) => ({ ...prev, ...patch })), []);

  const fail = useCallback(
    (error: unknown, action: RetryAction) => {
      if (error === STALE) return;
      retryAction.current = action;

      if (error instanceof HardwareKeyHelperError) {
        if (error.kind === 'unreachable') return update({ step: 'helper-missing' });
        if (error.kind === 'refused') return update({ step: 'key-missing' });
        // the helper refused to sign or to give the attestation: asking it again by itself would only repeat that
        if (error.kind === 'denied') return update({ step: 'error', errorKind: 'helper-denied' });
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
          // a malformed signature or one of another text: signing again by itself would only repeat it
          return update({ step: 'error', errorKind: 'signature' });
        case HardwareKeyErrorCode.CHALLENGE_INVALID:
          return update({ step: 'error', errorKind: 'network' });
        case HardwareKeyErrorCode.SESSION_MISMATCH:
          // a session of another role (for example from before a promotion): only a new sign-in helps
          return update({ step: 'session-expired' });
        case HardwareKeyErrorCode.NOT_REQUIRED:
          return update({ step: 'open', renewal: false });
        case HardwareKeyErrorCode.ALREADY_ACTIVE:
          // the account got an active key in the meantime: the next try signs in with it
          retryAction.current = 'run';
          return update({ step: 'error', errorKind: 'network' });
        case HardwareKeyErrorCode.ALREADY_REGISTERED:
          return update({ step: 'error', errorKind: 'already-registered' });
        case HardwareKeyErrorCode.USER_INACTIVE:
          return update({ step: 'error', errorKind: 'blocked' });
      }

      if (apiError?.statusCode === 401) return update({ step: 'session-expired' });
      update({ step: 'error', errorKind: action === 'register' ? 'registration' : 'network' });
    },
    [update],
  );

  const finish = useCallback(
    (accessToken: string, key: ProvenKey) => {
      openTokens.add(accessToken);
      provenKeys.set(accessToken, key);
      statusAskedFor.current = `${accessToken} ${window.location.pathname}`;
      setAuthToken(accessToken);
      update({ step: 'open', renewal: false, keyPending: key.pending });
    },
    [setAuthToken, update],
  );

  // Starts a new attempt and returns its guard: a promise passed through the guard fails with STALE once a newer
  // attempt started or the gate went away, so an old answer never moves the gate.
  const startAttempt = useCallback(() => {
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

  // helper status -> account status -> challenge -> signature -> verification. quiet: a re-check by the gate
  // itself, which keeps the current screen until there is something new to show.
  const run = useCallback(
    async (quiet: boolean) => {
      const guard = startAttempt();
      if (!quiet) update({ step: 'working' });

      try {
        const helper = await guard(getHelperStatus());
        if (!helper.keyPresent) return update({ step: 'key-missing' });
        // a helper that names no fingerprint cannot tell whether another key was plugged in: only the person's
        // "Check again" signs once more, never the automatic re-check
        if (quiet && stepRef.current === 'wrong-key' && !helper.fingerprint) return;

        const status = await guard(api.getStatus());
        const level = levelOf(status);
        const keyPending = status.keyState === HardwareKeyState.PENDING;
        update({ fingerprint: status.fingerprint, helperFingerprint: helper.fingerprint, level });

        // at stage 1 a key that waits for the approval proves the session: the sign-in goes on with it
        if (keyPending && level !== HardwareKeyLevel.REGISTERED) return update({ step: 'pending' });
        switch (status.keyState) {
          case HardwareKeyState.NONE:
            return update({ step: 'register' });
          case HardwareKeyState.REJECTED:
            return update({ step: 'rejected' });
          case HardwareKeyState.REVOKED:
            return update({ step: 'revoked' });
        }

        if (status.fingerprint && helper.fingerprint && status.fingerprint !== helper.fingerprint) {
          return update({ step: 'wrong-key' });
        }

        // from here on the sign-in runs: a quiet re-check shows it, which also ends the automatic re-checks
        update({ step: 'working' });

        // a challenge that ran out between the request and the answer is asked for once more, silently
        for (let retry = 0; ; retry++) {
          const challenge = await guard(api.createLoginChallenge());
          const signature = await guard(signWithHelper(challenge.message, challenge.namespace));

          try {
            const { accessToken } = await guard(api.verifyLogin(challenge.challenge, signature));
            return finish(accessToken, { pending: keyPending, fingerprint: status.fingerprint });
          } catch (e) {
            const code = (e as Partial<ApiError>)?.code;
            if (retry === 0 && code === HardwareKeyErrorCode.CHALLENGE_INVALID) continue;
            // the account has an active key (status above): a valid signature of an unknown key, or of an older key of
            // the account (pending, rejected, revoked), comes from another YubiKey than the active one
            if (OTHER_KEY_CODES.includes(code as string)) return update({ step: 'wrong-key' });
            throw e;
          }
        }
      } catch (e) {
        fail(e, 'run');
      }
    },
    [api, fail, finish, startAttempt, update],
  );

  const register = useCallback(async () => {
    const guard = startAttempt();
    update({ step: 'registering' });

    try {
      const attestation = await guard(getHelperAttestation());
      const challenge = await guard(api.createEnrollmentChallenge());
      const signature = await guard(signWithHelper(challenge.message, challenge.namespace));
      const key = await guard(
        api.enroll({
          challenge: challenge.challenge,
          signature,
          publicKey: attestation.publicKey,
          attestation: attestation.attestation,
          attestationIntermediate: attestation.attestationIntermediate,
        }),
      );
      // at stage 1 the registered key signs in at once; otherwise it waits for the approval
      if (stateRef.current.level === HardwareKeyLevel.REGISTERED) return run(false);
      update({ step: 'pending', fingerprint: key.fingerprint });
    } catch (e) {
      fail(e, 'register');
    }
  }, [api, fail, run, startAttempt, update]);

  // Does this session need the proof at all?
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
      if ((status.required || forced) && !status.proven) {
        return update({ step: 'confirm', fingerprint: status.fingerprint, level: levelOf(status) });
      }
      openTokens.add(sessionToken);
      const key = provenKeyOf(status);
      if (status.proven) {
        provenKeys.set(sessionToken, key);
        statusAskedFor.current = `${sessionToken} ${window.location.pathname}`;
      }
      update({ step: 'open', level: levelOf(status), keyPending: key.pending, fingerprint: status.fingerprint });
    } catch (e) {
      // an API without the hardware-key routes needs no proof; it enforces the roles itself
      if ((e as Partial<ApiError>)?.statusCode === 404) {
        openTokens.add(sessionToken);
        return update({ step: 'open' });
      }
      fail(e, 'check');
    }
    // proofFor is a constant of the route, so it is no dependency
  }, [api, fail, hardwareKeySession, isInitialized, isLoggedIn, startAttempt, token, update]);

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
    return runAt(expiresAt - HARDWARE_KEY_RENEWAL_LEAD_MS, () => update({ step: 'confirm', renewal: true }));
  }, [state.step, proven, expiresAt, update]);

  // A proven token the gate opened without the API (for example after a reload), or one whose key waited for the
  // approval when it was last asked: the gate asks once per staff screen (path) whether the key that proved it still
  // waits, so the open screen says so, and stops saying so once an admin approved the key. A token known to need no
  // notice is not asked again. Only that answer changes the screen; a failed answer shows nothing.
  useEffect(() => {
    if (state.step !== 'open' || !proven || !token) return;
    const asked = `${token} ${screen}`;
    if (provenKeys.get(token)?.pending === false || statusAskedFor.current === asked) return;
    statusAskedFor.current = asked;
    let stopped = false;
    api.getStatus().then(
      (status) => {
        const key = provenKeyOf(status);
        provenKeys.set(token, key);
        if (stopped) return;
        if (key.pending) update({ keyPending: true, fingerprint: status.fingerprint, level: levelOf(status) });
        else if (stateRef.current.keyPending) update({ keyPending: false });
      },
      () => undefined,
    );
    return () => {
      stopped = true;
    };
  }, [state.step, proven, token, screen, api, update]);

  // A token that ran out cannot ask for a proof any more.
  useEffect(() => {
    if (state.step === 'open' || state.step === 'session-expired' || expiresAt == null) return;
    return runAt(expiresAt, () => update({ step: 'session-expired' }));
  }, [state.step, expiresAt, update]);

  // Re-check by itself while waiting for the helper, the YubiKey, the approval or the network. A refused
  // registration stays on its screen: trying it again by itself would hide why it failed.
  const isError = state.step === 'error';
  const interval = isError && state.errorKind !== 'network' ? undefined : HARDWARE_KEY_POLL_MS[state.step];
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
    level: state.level,
    keyPending: state.keyPending,
    confirm: () => run(false),
    register,
    retry,
    signInAgain,
  };
}
