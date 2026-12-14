import { ApiError, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWalletContext } from 'src/contexts/wallet.context';
import {
  getHelperAttestation,
  getHelperStatus,
  HardwareKeyHelperError,
  HardwareKeyHelperStatus,
  HELPER_NAMESPACE_REFUSED,
  HELPER_PROBE_TIMEOUT_MS,
  helperSignsNamespace,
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
import { HardwareKeyErrorCode, HardwareKeyNextStep, HardwareKeyPath, useHardwareKeyAuth } from './hardware-key.hook';
import { useNavigation } from './navigation.hook';

// The staff YubiKey proof in front of the staff screens (backend docs/hardware-key-login.md). The local signing helper
// comes first: when it answers, the whole proof - and, when its YubiKey is not yet a key of the account, the
// registration of that YubiKey - runs without a touch, a prompt or a click. Only when the helper does not answer does
// the gate fall back to WebAuthn in the browser: one button, one touch. Adding a key is always free and it counts at
// once: a person registered on one path simply adds the key on the path that is available, and no screen waits for an
// approval or for a proof with another key.
export type HardwareKeyGateStep =
  | 'checking' // asking the API whether this session needs a hardware-key proof
  | 'open' // no proof needed (or proven): the staff screen shows
  | 'working' // the helper path runs (status, registration, challenge, signature, verification), or an answer is checked
  | 'key-missing' // the helper runs, no YubiKey is plugged in
  | 'register' // WebAuthn: the account has no WebAuthn credential; one button adds the YubiKey and signs in
  | 'confirm' // WebAuthn: one button starts the touch
  | 'touch' // WebAuthn: the browser waits for the touch of the YubiKey
  | 'cancelled' // WebAuthn: the prompt was cancelled or ran out
  | 'wrong-key' // a YubiKey that is revoked, rejected or registered for another account answered
  | 'unsupported' // neither the helper nor WebAuthn is available in this browser
  | 'session-expired' // the sign-in ran out: sign in again
  | 'error'; // network or API error, or a refusal with its own explanation

// network: a connection problem, also an answer without a code or a server error (5xx) of a registration, retried by
// itself; registration: the API refused the key with a reason (4xx); not-yubikey: the key is no genuine YubiKey (or a
// synced passkey); already-registered: the key belongs to a registration already (maybe this account's, whose answer
// got lost); blocked: the account may not use the staff area; signature: the API refused the answer; helper-denied:
// the local helper refused to sign
export type HardwareKeyGateErrorKind =
  'network' | 'registration' | 'not-yubikey' | 'already-registered' | 'blocked' | 'signature' | 'helper-denied';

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
  // the account has an active key (on another path): the WebAuthn registration adds one for this browser
  accountHasKey?: boolean;
  errorKind?: HardwareKeyGateErrorKind;
  // 'cancelled': the cancelled touch was a registration. "Try again" touches for the registration again; for an account
  // with a WebAuthn credential it reads the status instead, so the touch screen returns
  cancelledRegistration?: boolean;
  // the helper answers but cannot register its YubiKey (it does not sign in the namespace of the registration
  // challenge): the gate took the WebAuthn path for this step, and the screen asks to set the helper up again
  helperOutdated?: boolean;
}

// How often the gate looks again by itself while it waits for something outside the page. A WebAuthn screen is never
// re-checked by itself: the touch needs the click of the person.
export const HARDWARE_KEY_POLL_MS: Partial<Record<HardwareKeyGateStep, number>> = {
  'key-missing': 2000,
  'wrong-key': 3000, // helper only: another YubiKey may be plugged in
  unsupported: 5000, // the helper may be started
  error: 15000,
};

// Refusals of a helper sign-in that name a YubiKey which cannot prove for the account: NotRegistered: a YubiKey that
// the helper added once and that is still no key of the account; Rejected and Revoked: an admin decided against the
// key. A Pending key of the account is no such key: its own registration activates it (see loginWithHelper).
const OTHER_KEY_CODES: string[] = [
  HardwareKeyErrorCode.NOT_REGISTERED,
  HardwareKeyErrorCode.REJECTED,
  HardwareKeyErrorCode.REVOKED,
];

// Refusals that name the state of a key. Before any touch (the WebAuthn login options) they mean that the keys of the
// account changed since the status.
const KEY_STATE_CODES: string[] = [...OTHER_KEY_CODES, HardwareKeyErrorCode.PENDING];

// Refusals of a registration: the registration-error screen names them, without an automatic retry.
const REGISTRATION_REFUSAL_CODES: string[] = [
  HardwareKeyErrorCode.KEY_MISMATCH,
  HardwareKeyErrorCode.PUBLIC_KEY_INVALID,
  HardwareKeyErrorCode.STATUS_CONFLICT,
];

const codeOf = (error: unknown): string | undefined => (error as { code?: string } | undefined)?.code;

// The answer of an attempt that a newer attempt replaced, or that ended with the gate.
const STALE = Symbol('stale');

// The helper cannot sign the registration challenge: its status does not name the challenge's namespace (a helper from
// before the contract names none), or it refused that namespace when asked to sign.
const HELPER_OUTDATED = Symbol('helper-outdated');

// Signs a registration challenge with the helper, only in the namespace the API's challenge names. A helper that does
// not name that namespace is not asked at all; a refusal of the namespace is HELPER_OUTDATED, every other refusal
// stays what it is. Never another namespace, never a second try.
export async function signEnrollmentWithHelper(
  helper: HardwareKeyHelperStatus,
  challenge: { message: string; namespace: string },
): Promise<string> {
  if (!helperSignsNamespace(helper, challenge.namespace)) throw HELPER_OUTDATED;
  try {
    return await signWithHelper(challenge.message, challenge.namespace);
  } catch (e) {
    if (e instanceof HardwareKeyHelperError && e.kind === 'denied' && e.code === HELPER_NAMESPACE_REFUSED)
      throw HELPER_OUTDATED;
    throw e;
  }
}

export const isHelperOutdated = (error: unknown): boolean => error === HELPER_OUTDATED;

type Guard = <T>(promise: Promise<T>) => Promise<T>;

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

type HardwareKeyApi = ReturnType<typeof useHardwareKeyAuth>;

// A stable API object that calls the API of the latest render
function forwardTo(ref: { readonly current: HardwareKeyApi }): HardwareKeyApi {
  return {
    getStatus: () => ref.current.getStatus(),
    createLoginChallenge: () => ref.current.createLoginChallenge(),
    verifyLogin: (challenge, signature) => ref.current.verifyLogin(challenge, signature),
    createEnrollmentChallenge: () => ref.current.createEnrollmentChallenge(),
    enroll: (dto) => ref.current.enroll(dto),
    createWebAuthnRegistrationOptions: () => ref.current.createWebAuthnRegistrationOptions(),
    registerWebAuthn: (dto) => ref.current.registerWebAuthn(dto),
    createWebAuthnLoginOptions: () => ref.current.createWebAuthnLoginOptions(),
    verifyWebAuthnLogin: (dto) => ref.current.verifyWebAuthnLogin(dto),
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
  accountHasKey?: boolean;
  errorKind?: HardwareKeyGateErrorKind;
  cancelledRegistration?: boolean;
  helperOutdated?: boolean;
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

  // The functions of the contexts and of the API may be new in every render. The gate holds them in refs and hands
  // stable callbacks to its effects: otherwise every render would start the check again, whose state update renders
  // again - an endless loop of renders and effects.
  const setAuthTokenRef = useRef(setAuthToken);
  setAuthTokenRef.current = setAuthToken;
  const currentApi = useHardwareKeyAuth();
  const apiRef = useRef(currentApi);
  apiRef.current = currentApi;
  const api = useMemo(() => forwardTo(apiRef), []);

  // a new token changes the session state of the auth context, so every render reads the current token
  const token = getAuthToken();
  const hardwareKeySession = useMemo(() => readHardwareKeySession(token), [token]);

  // The roles of proofFor as one value: should a gate be reused with the list of another route, the check starts again
  // for it; a new array of the same roles does not.
  const proofForKey = proofFor.join(',');
  const proofRoles = useMemo(() => (proofForKey ? proofForKey.split(',') : []), [proofForKey]);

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
  // the API (HardwareKeyWebAuthnUnavailable) or the browser (NotSupportedError) refused WebAuthn: until the helper
  // answers or the session changes, the gate stays on the unsupported screen instead of offering the touch again
  const webAuthnUnavailable = useRef(false);
  // the account has a WebAuthn credential (status of the last run): a registration started from its touch screen
  // returns to that screen on "Try again" instead of offering the registration only
  const accountHasWebAuthn = useRef(false);

  // a patch that changes nothing keeps the state object, so it causes no render
  const update = useCallback(
    (patch: Partial<GateState>) =>
      setState((prev) =>
        (Object.keys(patch) as (keyof GateState)[]).some((name) => prev[name] !== patch[name])
          ? { ...prev, ...patch }
          : prev,
      ),
    [],
  );

  const fail = useCallback(
    (error: unknown, action: RetryAction) => {
      if (error === STALE) return;
      // a registration of an account with a WebAuthn credential: whatever refused it, "Try again" reads the status
      // again, so the touch screen with the button for the registered YubiKey returns (no one-way street). Every
      // branch below either keeps this action or sets 'run' itself.
      retryAction.current = action === 'register' && accountHasWebAuthn.current ? 'run' : action;
      const afterTouch = action === 'confirm' || action === 'register';

      if (error instanceof HardwareKeyWebAuthnError) {
        switch (error.kind) {
          case 'cancelled':
            return update({ step: 'cancelled', cancelledRegistration: action === 'register' });
          case 'unsupported':
            // "Check again" asks the helper first (the screen tells the person to start it), never the touch by itself
            retryAction.current = 'run';
            webAuthnUnavailable.current = true;
            return update({ step: 'unsupported' });
          case 'registered':
            // the browser holds a credential of this YubiKey already, maybe from a registration whose answer got lost:
            // "Try again" reads the status, which leads to the touch screen once the API stored the key
            retryAction.current = 'run';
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
        // 'refused' never reaches this point: only the status answers with it, and probeHelper turns that into a
        // helper without a YubiKey. The helper refused to sign or to give the attestation: asking it again by itself
        // would only repeat that
        if (error.kind === 'denied') return update({ step: 'error', errorKind: 'helper-denied' });
        // 'invalid': an unreadable answer, which the next attempt may not repeat
        return update({ step: 'error', errorKind: 'network' });
      }

      const apiError = error as Partial<ApiError> | undefined;
      switch (apiError?.code) {
        case HardwareKeyErrorCode.NOT_REGISTERED:
        case HardwareKeyErrorCode.PENDING:
        case HardwareKeyErrorCode.REJECTED:
        case HardwareKeyErrorCode.REVOKED:
          // after a touch ('confirm' reaches this point only with a refusal of the verification; confirm() handles a
          // refusal of the login options itself): the touched key is not one of the account's. Else the keys of the
          // account changed since the status: the next try reads it again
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
          // the challenge ran out, or the session needs a proof first: the next try reads the status again
          retryAction.current = 'run';
          return update({ step: 'error', errorKind: 'network' });
        case HardwareKeyErrorCode.WEBAUTHN_UNAVAILABLE:
          // as above: "Check again" asks the helper first
          retryAction.current = 'run';
          webAuthnUnavailable.current = true;
          return update({ step: 'unsupported' });
        case HardwareKeyErrorCode.SESSION_MISMATCH:
          // a session of another role (for example from before a promotion): only a new sign-in helps
          return update({ step: 'session-expired' });
        case HardwareKeyErrorCode.NOT_REQUIRED:
          return update({ step: 'open', renewal: false });
        case HardwareKeyErrorCode.ALREADY_REGISTERED:
          // as for the browser's refusal above: the status tells whether the key is one of the account's now
          retryAction.current = 'run';
          return update({ step: 'error', errorKind: 'already-registered' });
        case HardwareKeyErrorCode.USER_INACTIVE:
          return update({ step: 'error', errorKind: 'blocked' });
      }

      if (apiError?.statusCode === 401) return update({ step: 'session-expired' });
      // no answer of the API (no code) or a server error: the request may or may not have gone through
      const lostAnswer = !apiError?.code || Number(apiError.statusCode) >= 500;
      if (action === 'register' && !lostAnswer) return update({ step: 'error', errorKind: 'registration' });
      // a connection problem after a touch is retried by reading the status, never by asking for a touch by itself; for
      // a registration the status also tells whether the API stored the key before its answer got lost
      if (afterTouch) retryAction.current = 'run';
      update({ step: 'error', errorKind: 'network' });
    },
    [update],
  );

  const finish = useCallback(
    (accessToken: string) => {
      openTokens.add(accessToken);
      setAuthTokenRef.current(accessToken);
      update({ step: 'open', renewal: false });
    },
    [update],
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

  // The registration of the helper's slot 9a key: attestation, enrollment challenge, signature. Active at once. A helper
  // that cannot sign the challenge's namespace ends it with HELPER_OUTDATED (run() takes the WebAuthn path then).
  const registerWithHelper = useCallback(
    async (guard: Guard, helper: HardwareKeyHelperStatus): Promise<void> => {
      const attestation = await guard(getHelperAttestation());
      const challenge = await guard(api.createEnrollmentChallenge());
      const signature = await guard(signEnrollmentWithHelper(helper, challenge));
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

  // The YubiKey in the helper cannot prove for this account (revoked, rejected, or a key of another account): another
  // YubiKey has to be plugged in. The helper answers, so this stays on the helper path (WebAuthn only when the helper
  // does not answer); the wrong-key screen re-checks by itself.
  const otherKey = useCallback(
    (helper: HardwareKeyHelperStatus) => {
      refusedFingerprint.current = helper.fingerprint;
      return update({ step: 'wrong-key' });
    },
    [update],
  );

  // challenge -> signature -> verification; a challenge that ran out between request and answer is asked for once more.
  // A YubiKey that is no key of the account yet is added (adding a key is free) and signs in right after, once. The
  // same holds for the account's own Pending key: its own registration activates it, without an admin decision.
  const loginWithHelper = useCallback(
    async (guard: Guard, helper: HardwareKeyHelperStatus): Promise<void> => {
      let added = false;
      for (let retry = 0; ; retry++) {
        const challenge = await guard(api.createLoginChallenge());
        const signature = await guard(signWithHelper(challenge.message, challenge.namespace));

        try {
          const { accessToken } = await guard(api.verifyLogin(challenge.challenge, signature));
          return finish(accessToken);
        } catch (e) {
          const code = codeOf(e);
          if (retry === 0 && code === HardwareKeyErrorCode.CHALLENGE_INVALID) continue;
          const addable = code === HardwareKeyErrorCode.NOT_REGISTERED || code === HardwareKeyErrorCode.PENDING;
          if (addable && !added) {
            added = true;
            try {
              await registerWithHelper(guard, helper);
            } catch (r) {
              // registered already: revoked, rejected, or a key of another account
              if (codeOf(r) === HardwareKeyErrorCode.ALREADY_REGISTERED) return otherKey(helper);
              // a refused registration: its own screen, as for the registration of run()
              if (REGISTRATION_REFUSAL_CODES.includes(codeOf(r) as string)) return fail(r, 'register');
              throw r;
            }
            continue;
          }
          if (OTHER_KEY_CODES.includes(code as string)) return otherKey(helper);
          throw e;
        }
      }
    },
    [api, fail, finish, otherKey, registerWithHelper],
  );

  // --- WEBAUTHN FALLBACK --- //

  // No WebAuthn credential of the account (no key at all, or keys of the helper only): the touch adds this YubiKey.
  // After a refusal of WebAuthn by the API or the browser the unsupported screen holds: a touch would only fail again.
  // accountHasKey is set on every screen: a register screen reached later through "Try again" names it right.
  // helperOutdated: the helper answers but cannot register its YubiKey; the screens of this step say so.
  const toWebAuthn = useCallback(
    (paths: HardwareKeyPath[], helperOutdated = false) => {
      const accountHasKey = paths.length > 0;
      const patch = { mode: 'webauthn' as const, accountHasKey, helperOutdated };
      if (webAuthnUnavailable.current || !isWebAuthnSupported()) return update({ step: 'unsupported', ...patch });
      if (!paths.includes(HardwareKeyPath.WEBAUTHN)) return update({ step: 'register', ...patch });
      return update({ step: 'confirm', ...patch });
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

  // --- THE PROOF --- //

  // helper status and account status -> the helper path, or the WebAuthn fallback. quiet: a re-check by the gate
  // itself, which keeps the current screen until there is something new to show.
  const run = useCallback(
    async (quiet: boolean) => {
      const guard = startAttempt();
      if (!quiet) update({ step: 'working' });

      try {
        const [helper, status] = await guard(Promise.all([probeHelper(), api.getStatus()]));
        const { paths, nextStep } = status;
        accountHasWebAuthn.current = paths.includes(HardwareKeyPath.WEBAUTHN);
        update({ fingerprint: status.fingerprint });
        // a retry starts over from here, whatever an attempt before left behind: a refused helper registration must not
        // open the WebAuthn registration later, and a WebAuthn attempt must not keep a helper retry from the helper path
        retryAction.current = 'run';

        if (!helper) return toWebAuthn(paths);

        // the helper answers and takes over; a WebAuthn refusal of before no longer matters
        webAuthnUnavailable.current = false;
        update({ mode: 'helper', helperOutdated: false });
        if (!helper.keyPresent) return update({ step: 'key-missing' });
        // a re-check of a refused YubiKey signs again only when the helper names another one
        if (
          quiet &&
          stepRef.current === 'wrong-key' &&
          (!helper.fingerprint || helper.fingerprint === refusedFingerprint.current)
        )
          return;

        try {
          if (nextStep === HardwareKeyNextStep.REGISTER || !paths.includes(HardwareKeyPath.PIV)) {
            // no key of the account on the helper path (no key at all, or WebAuthn credentials only): the helper adds its
            // YubiKey - adding a key is free - and signs in with it, without a touch or a click
            update({ step: 'working' });
            try {
              await registerWithHelper(guard, helper);
            } catch (e) {
              if (isHelperOutdated(e)) throw e;
              // a YubiKey registered already (revoked, rejected, of another account): another YubiKey has to be plugged
              // in, also for an account without any key; the wrong-key screen re-checks by itself
              if (codeOf(e) === HardwareKeyErrorCode.ALREADY_REGISTERED) return otherKey(helper);
              return fail(e, 'register');
            }
            return await loginWithHelper(guard, helper);
          }

          // from here on the sign-in runs: a quiet re-check shows it, which also ends the automatic re-checks
          update({ step: 'working' });
          await loginWithHelper(guard, helper);
        } catch (e) {
          // the helper cannot register its YubiKey (outdated): this step takes the WebAuthn path, and the screen asks to
          // set the helper up again. The sign-in of an account whose key the helper holds is not affected.
          if (isHelperOutdated(e)) return toWebAuthn(paths, true);
          throw e;
        }
      } catch (e) {
        fail(e, 'run');
      }
    },
    [api, fail, loginWithHelper, otherKey, registerWithHelper, startAttempt, toWebAuthn, update],
  );

  const confirm = useCallback(async () => {
    const guard = startAttempt();
    update({ step: 'touch' });
    // the login options came: from here on a refusal names the touched YubiKey
    let optionsReceived = false;
    try {
      const options = await guard(api.createWebAuthnLoginOptions());
      optionsReceived = true;
      const assertion = await guard(getHardwareKeyAssertion(options));
      update({ step: 'working' });
      const { accessToken } = await guard(api.verifyWebAuthnLogin({ challenge: options.challenge, ...assertion }));
      finish(accessToken);
    } catch (e) {
      // the login options refused with the state of a key, before any touch: the keys of the account changed since
      // the status, so the gate reads it again (ending on the touch or the registration screen), no wrong-key screen
      if (!optionsReceived && KEY_STATE_CODES.includes(codeOf(e) as string)) {
        retryAction.current = 'run';
        return void run(false);
      }
      fail(e, 'confirm');
    }
  }, [api, fail, finish, run, startAttempt, update]);

  // Does this session need the proof at all? If so, the proof starts by itself.
  const check = useCallback(async () => {
    // a new session (token) may try WebAuthn again
    webAuthnUnavailable.current = false;
    const known = stepWithoutApi(token, hardwareKeySession, isInitialized, isLoggedIn, proofRoles);
    // a new proven token (another tab) neither closes a renewal nor stops the renewal that is running
    if (known === 'open' && renewalRef.current && hardwareKeySession?.proven) return;

    const guard = startAttempt();
    if (known) return update(known === 'open' ? { step: 'open', renewal: false } : { step: known });
    // stepWithoutApi answers every session without a token, so only a token reaches the API
    const sessionToken = token as string;

    update({ step: 'checking' });
    try {
      const status = await guard(api.getStatus());
      const forced = proofRoles.includes(hardwareKeySession?.role as string);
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
    // proofRoles is a dependency: a reused gate that gets the list of another route checks again for that route
  }, [api, fail, hardwareKeySession, isInitialized, isLoggedIn, proofRoles, run, startAttempt, token, update]);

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

  // The proof lasts as long as its token. Shortly before it runs out the gate proves again: through the helper without
  // anything to do, else it returns with the touch over the open screen.
  // A renewal is started once per token: one that returns to the open screen without a new token (for example
  // HardwareKeyNotRequired, a user who lost the covered role) would else start again at once, its time being past,
  // and repeat until the token runs out.
  const expiresAt = hardwareKeySession?.expiresAt;
  const proven = hardwareKeySession?.proven === true;
  const renewedToken = useRef<string | undefined>();
  useEffect(() => {
    if (state.step !== 'open' || !proven || expiresAt == null || renewedToken.current === token) return;
    return runAt(expiresAt - HARDWARE_KEY_RENEWAL_LEAD_MS, () => {
      renewedToken.current = token;
      renewalRef.current = true;
      update({ renewal: true });
      run(false);
    });
  }, [state.step, proven, expiresAt, token, run, update]);

  // A token that ran out cannot ask for a proof any more.
  useEffect(() => {
    if (state.step === 'open' || state.step === 'session-expired' || expiresAt == null) return;
    return runAt(expiresAt, () => update({ step: 'session-expired' }));
  }, [state.step, expiresAt, update]);

  // Re-check by itself while waiting for the helper or the YubiKey, or the network. A refusal with its own screen stays
  // on it: trying again by itself would hide why it failed. A screen of the WebAuthn fallback waits for the person.
  const isError = state.step === 'error';
  const waitsForTouch = state.step === 'wrong-key' && state.mode === 'webauthn';
  // an outdated helper stays outdated until it is set up again: a re-check by itself would only ask the API for another
  // registration challenge, so the screen waits for the click on "Check again"
  const interval =
    (isError && state.errorKind !== 'network') || waitsForTouch || (state.helperOutdated && !isError)
      ? undefined
      : HARDWARE_KEY_POLL_MS[state.step];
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
        // only a WebAuthn touch leaves 'confirm' behind: once the helper answers, run() sets 'run' with mode 'helper'
        return update({ step: 'confirm' });
      default:
        return run(false);
    }
  }, [check, run, update]);
  const retryRef = useRef(retry);
  retryRef.current = retry;

  // the click on "Try again" after a cancelled prompt is itself the gesture the browser needs for the touch; after a
  // cancelled registration of an account with a WebAuthn credential it reads the status, so the touch screen returns
  const retryTouch = useCallback(() => {
    switch (retryAction.current) {
      case 'register':
        return register();
      case 'confirm':
        return confirm();
      default:
        return run(false);
    }
  }, [confirm, register, run]);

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
    accountHasKey: state.accountHasKey,
    errorKind: state.errorKind,
    cancelledRegistration: state.cancelledRegistration,
    helperOutdated: state.helperOutdated,
    confirm: () => void confirm(),
    register: () => void register(),
    retry,
    retryTouch: () => void retryTouch(),
    signInAgain,
  };
}
