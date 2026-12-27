import { ApiError, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import {
  HardwareKey,
  HardwareKeyErrorCode,
  HardwareKeyNextStep,
  HardwareKeyPath,
  HardwareKeyState,
  HardwareKeyStatus,
  useHardwareKeyAuth,
} from './hardware-key.hook';
import { useNavigation } from './navigation.hook';

// The staff YubiKey proof in front of the staff screens (backend docs/hardware-key-login.md). The local signing helper
// comes first: when it answers, the whole proof - and, for an account without any active key, the registration of its
// first YubiKey - runs without a touch, a prompt or a click. Only when the helper does not answer does the gate fall back
// to WebAuthn in the browser: its YubiKey prompt starts by itself as soon as the page is in front, one touch and no
// click; an account whose keys are on the helper path only adds its YubiKey for this browser there, with one button. No
// screen waits for a proof with another key. Only while the API's approval switch
// (hardwareKeyAdminApproval) is on (status approvalRequired, nextStep Approval, refusal HardwareKeyApprovalPending; the
// app has no switch of its own) does a key without the approval of an admin wait for it on its own screen, which looks
// again by itself. Through the helper the sign-in adds no further YubiKey to an account that has a key (owner decision
// 2026-12-12), also not for an account whose keys are WebAuthn credentials only: that happens on /hardware-key/add.
// Only the account's own Pending key is still registered here, which activates it.
export type HardwareKeyGateStep =
  | 'checking' // asking the API whether this session needs a hardware-key proof
  | 'open' // no proof needed (or proven): the staff screen shows
  | 'working' // the helper path runs (status, registration, challenge, signature, verification), or an answer is checked
  | 'key-missing' // the helper runs, no YubiKey is plugged in
  | 'register' // WebAuthn: the account has no WebAuthn credential; one button adds the YubiKey and signs in (while the
  // API's approval switch is on, the stored YubiKey waits for an admin instead)
  | 'confirm' // WebAuthn: the YubiKey prompt starts by itself, at once or as soon as the page is in front (visible and
  // focused); until then this screen waits, without a button
  | 'touch' // WebAuthn: the browser waits for the touch of the YubiKey
  | 'cancelled' // WebAuthn: the prompt was cancelled, ran out or was refused by the browser
  | 'wrong-key' // a YubiKey that is revoked, rejected or registered for another account answered
  | 'approval-pending' // the API's approval switch is on and the key waits for the approval of an admin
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
  // the API's approval switch, as the status read of the WebAuthn path answered it: the register screen then says that a
  // DFX administrator approves the new YubiKey before it signs in, instead of a sign-in right after
  approvalRequired?: boolean;
  errorKind?: HardwareKeyGateErrorKind;
  // 'cancelled': the cancelled touch was a registration. "Try again" touches for the registration again
  cancelledRegistration?: boolean;
  // 'cancelled' after a sign-in touch, only while the API's approval switch is on: the keys of the account list a
  // WebAuthn credential that is active and not approved by an admin yet. The screen adds one sentence that says so
  // conditionally; it never claims that the touched YubiKey waits. Every new attempt clears it
  credentialWaits?: boolean;
  // 'wrong-key': the screen names /hardware-key/add. True for a YubiKey that is no key of this account (the API answers
  // HardwareKeyNotRegistered; it answers a key of another account the same way, so the link shows for it too and
  // /hardware-key/add then says it is registered already) and for the account's own Pending YubiKey in the helper, which
  // that page activates (no key of the account counts on the helper path, so the sign-in does not register it). False
  // for a revoked or rejected YubiKey of the account and for one refused as registered already, which that page would
  // refuse as well
  addable?: boolean;
  // the helper answers but cannot register its YubiKey (it does not sign in the namespace of the registration
  // challenge): the gate took the WebAuthn path for this step, and its screens ask to set the helper up again
  helperOutdated?: boolean;
  // 'error': a re-check of the wait that an outdated helper's step reached ended on it (by itself or on "Check again").
  // Its connection problem then looks again by itself without the helper, as that wait does. Every other error clears it
  outdatedWaitError?: boolean;
}

// How often the gate looks again by itself while it waits for something outside the page. A WebAuthn screen is never
// re-checked by itself: after a cancelled, refused or wrong touch only the click of the person starts the next one.
export const HARDWARE_KEY_POLL_MS: Partial<Record<HardwareKeyGateStep, number>> = {
  'key-missing': 2000,
  'wrong-key': 3000, // helper only: another YubiKey may be plugged in
  // an admin may approve the key meanwhile: the helper then signs in by itself, the WebAuthn path shows its touch
  'approval-pending': 15000,
  unsupported: 5000, // the helper may be started
  error: 15000,
};

// Refusals of a helper sign-in that name a YubiKey which cannot prove for the account: NotRegistered: a YubiKey that is
// no key of the account (a further one is added on /hardware-key/add, never on the sign-in); Rejected and Revoked: an
// admin decided against the key. A Pending key of the account is no such key: its own registration activates it (see
// loginWithHelper).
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

const HARDWARE_KEY_ERROR_CODES: string[] = Object.values(HardwareKeyErrorCode);

// A request of the API that got no answer: no answer at all (no code; a run-out sign-in, 401, is an answer), or a
// server error that names no refusal of a key. Such a request may or may not have gone through.
const isLostAnswer = (error: unknown): boolean => {
  const apiError = error as Partial<ApiError> | undefined;
  const code = apiError?.code;
  return code
    ? Number(apiError?.statusCode) >= 500 && !HARDWARE_KEY_ERROR_CODES.includes(code)
    : apiError?.statusCode !== 401;
};

// The keys of the account list a WebAuthn credential that is active and not approved by an admin yet.
const credentialWaits = (keys: HardwareKey[]): boolean =>
  keys.some(
    (key) => key.path === HardwareKeyPath.WEBAUTHN && key.status === HardwareKeyState.ACTIVE && key.approved === false,
  );

// The answer of an attempt that a newer attempt replaced, or that ended with the gate.
const STALE = Symbol('stale');

// The page is in front: visible and its window focused. Only then does the gate start the YubiKey prompt of the browser
// by itself; a browser refuses or hides the prompt of a page in the background.
const pageInFront = (): boolean => document.visibilityState === 'visible' && document.hasFocus();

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
    if (e instanceof HardwareKeyHelperError && e.code === HELPER_NAMESPACE_REFUSED) throw HELPER_OUTDATED;
    throw e;
  }
}

export const isHelperOutdated = (error: unknown): boolean => error === HELPER_OUTDATED;

type Guard = <T>(promise: Promise<T>) => Promise<T>;

// The keys of the account on one path, as the API answers a request of that path (its login challenge or login options):
// a key that counts ('counts'), active keys there that wait for the approval of an admin ('waits', the refusal
// HardwareKeyApprovalPending) or no active key there ('none', HardwareKeyNotRegistered). The status lists only the paths
// with a key that counts, so while the API's approval switch is on it cannot tell 'waits' from 'none' for a path it
// leaves out. Every other refusal stays what it is.
type PathState = 'counts' | 'waits' | 'none';

export async function pathState(guard: Guard, ask: () => Promise<unknown>): Promise<PathState> {
  try {
    await guard(ask());
    return 'counts';
  } catch (e) {
    if (codeOf(e) === HardwareKeyErrorCode.APPROVAL_PENDING) return 'waits';
    if (codeOf(e) === HardwareKeyErrorCode.NOT_REGISTERED) return 'none';
    throw e;
  }
}

// The steps of a running renewal that a proven token of another tab ends (see check): the renewal has not asked for
// a touch yet, or its prompt is open or its touch is being verified.
const RENEWAL_ENDS_ON: HardwareKeyGateStep[] = ['checking', 'working', 'confirm', 'touch'];

// Tokens for which the API said that no proof is needed; the gate of the next staff screen does not ask again.
const openTokens = new Set<string>();

export function forgetHardwareKeyStatus(): void {
  openTokens.clear();
}

// setTimeout takes at most 2^31-1 ms (about 24.8 days); a longer delay fires at once.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

// Runs fn at the given time (ms since epoch), also when that is further away than one timeout can wait: the timer
// re-arms itself until the time is within reach. Returns the cancel function.
export function runAt(time: number, fn: () => void): () => void {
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
    getOwnKeys: () => ref.current.getOwnKeys(),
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
  approvalRequired?: boolean;
  errorKind?: HardwareKeyGateErrorKind;
  cancelledRegistration?: boolean;
  credentialWaits?: boolean;
  addable?: boolean;
  helperOutdated?: boolean;
  confirm: () => void; // WebAuthn: touch to sign in, from a click (the prompt of 'confirm' starts by itself)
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
  const helperOutdatedRef = useRef(state.helperOutdated);
  helperOutdatedRef.current = state.helperOutdated;
  const outdatedWaitErrorRef = useRef(state.outdatedWaitError);
  outdatedWaitErrorRef.current = state.outdatedWaitError;
  // the fingerprint of the helper's YubiKey that the API refused: a re-check signs again only for another one
  const refusedFingerprint = useRef<string | undefined>(undefined);
  // the fingerprint of the helper's YubiKey whose signed sign-in the API refused as waiting for the approval of an admin:
  // a re-check of the waiting screen signs again only for another YubiKey or once the API reports that key approved
  const waitingFingerprint = useRef<string | undefined>(undefined);
  // the API (HardwareKeyWebAuthnUnavailable) or the browser (NotSupportedError) refused WebAuthn: until the helper
  // answers or the session changes, the gate stays on the unsupported screen instead of offering the touch again
  const webAuthnUnavailable = useRef(false);
  // the API's approval switch, as the last status read answered it
  const approvalRequired = useRef(false);
  // the open prompt of the browser: aborted when its attempt ends, so a later page (or attempt) can start its own
  const promptAbort = useRef<AbortController | undefined>(undefined);
  // refusals of the login options with the state of a key since the last login options or click (see confirm)
  const optionsRefusals = useRef(0);
  // the token whose proof a renewal renews
  const renewedToken = useRef<string | undefined>(undefined);
  // the running attempt signs or registers through the helper, or registers a WebAuthn credential: a new proven token of
  // another tab does not cut it off (see check). Every new attempt clears it
  const proofRunning = useRef(false);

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
      // run() marks the error of a re-check of the outdated helper's wait again right after this
      update({ outdatedWaitError: false });
      // a WebAuthn registration starts only from the register screen of an account without a WebAuthn credential (a
      // further YubiKey is added on /hardware-key/add): "Try again" offers that registration again
      retryAction.current = action;
      const afterTouch = action === 'confirm' || action === 'register';

      if (error instanceof HardwareKeyWebAuthnError) {
        switch (error.kind) {
          case 'cancelled':
            // after a sign-in touch confirm() may add the hint of a credential that waits for an admin (credentialWaits)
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
        case HardwareKeyErrorCode.APPROVAL_PENDING:
          // only the login challenge, the login options and both verifications (helper and WebAuthn) answer this: the
          // key is the account's, but an admin has not approved it yet. The screen waits for the approval and reads the
          // status again by itself, never with a touch of its own
          retryAction.current = 'run';
          return update({ step: 'approval-pending' });
        case HardwareKeyErrorCode.NOT_REGISTERED:
        case HardwareKeyErrorCode.PENDING:
        case HardwareKeyErrorCode.REJECTED:
        case HardwareKeyErrorCode.REVOKED:
          // after a touch ('confirm' reaches this point only with a refusal of the verification; confirm() handles a
          // refusal of the login options itself): the touched key is not one of the account's. Else the keys of the
          // account changed since the status: the next try reads it again
          // only a credential the API does not know at all (NotRegistered) can be added on /hardware-key/add
          if (action === 'confirm')
            return update({ step: 'wrong-key', addable: apiError.code === HardwareKeyErrorCode.NOT_REGISTERED });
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
      // a registration the status also tells whether the API stored the key before its answer got lost. That re-check
      // (by itself after HARDWARE_KEY_POLL_MS.error) may reach 'confirm' again, a new arrival whose prompt starts once
      // more by itself. After a touch whose answer got lost, the next prompt needs a real touch again. Lost login options
      // open no prompt at all: they are asked for again once per re-check, every HARDWARE_KEY_POLL_MS.error, and never
      // faster
      if (afterTouch) retryAction.current = 'run';
      update({ step: 'error', errorKind: 'network' });
    },
    [update],
  );

  const finish = useCallback(
    (accessToken: string) => {
      openTokens.add(accessToken);
      setAuthTokenRef.current(accessToken);
      // the step is done: a later screen (a renewal, its error) says nothing about the helper of this step
      update({ step: 'open', renewal: false, helperOutdated: false });
    },
    [update],
  );

  // Ends every running attempt: its answers are STALE from now on and move nothing, and its open prompt of the browser
  // is aborted. A browser keeps one prompt at a time, so a prompt left open would refuse the next one, for example of the
  // next staff page.
  const endAttempts = useCallback(() => {
    attempt.current++;
    promptAbort.current?.abort();
    promptAbort.current = undefined;
  }, []);

  // Starts a new attempt and returns its guard: a promise passed through the guard fails with STALE once a newer
  // attempt started or the gate went away, so an old answer never moves the gate. Every attempt, on any path, clears the
  // hint of a credential that waits: it belongs to the one cancelled touch that read the keys.
  const startAttempt = useCallback((): Guard => {
    endAttempts();
    const id = attempt.current;
    proofRunning.current = false;
    update({ credentialWaits: false });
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
  }, [endAttempts, update]);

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

  // The YubiKey in the helper cannot prove for this account (no key of the account, its own Pending key while no key of
  // the account counts on the helper path, or revoked, rejected, or a key of another account): another YubiKey has to
  // be plugged in. The helper answers, so this stays on the helper path (WebAuthn only when the helper does not answer);
  // the wrong-key screen re-checks by itself. addable: the screen names /hardware-key/add (see GateState.addable): for a
  // YubiKey that is no key of this account and for the account's own Pending key (that page activates it), not for a
  // revoked, rejected or registered-already one.
  const otherKey = useCallback(
    (helper: HardwareKeyHelperStatus, addable: boolean) => {
      refusedFingerprint.current = helper.fingerprint;
      return update({ step: 'wrong-key', addable });
    },
    [update],
  );

  // challenge -> signature -> verification; a challenge that ran out between request and answer is asked for once more.
  // The account's own Pending key is registered once: its own registration activates it. While the API's approval switch
  // is off it signs in right after; while it is on the activated key waits for the approval of an admin (the sign-in
  // after the registration is refused with HardwareKeyApprovalPending: the waiting screen). A YubiKey that is no key of
  // the account (HardwareKeyNotRegistered) is never added here (owner decision 2026-12-12): the wrong-key screen names
  // /hardware-key/add, where a further YubiKey is added.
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
          // the signed YubiKey waits for an admin: the waiting screen follows (fail), and its re-checks do not sign
          // with this YubiKey again until it is approved
          if (code === HardwareKeyErrorCode.APPROVAL_PENDING) waitingFingerprint.current = helper.fingerprint;
          if (code === HardwareKeyErrorCode.PENDING && !added) {
            added = true;
            try {
              await registerWithHelper(guard, helper);
            } catch (r) {
              // registered already: revoked, rejected, or a key of another account
              if (codeOf(r) === HardwareKeyErrorCode.ALREADY_REGISTERED) return otherKey(helper, false);
              // a refused registration: its own screen, as for the registration of run()
              if (REGISTRATION_REFUSAL_CODES.includes(codeOf(r) as string)) return fail(r, 'register');
              throw r;
            }
            continue;
          }
          // NotRegistered: no key of this account. The API answers a key of another account the same way, so the link
          // shows for it too and /hardware-key/add then says it is registered already. Revoked, Rejected: an admin
          // decided, no link
          if (OTHER_KEY_CODES.includes(code as string))
            return otherKey(helper, code === HardwareKeyErrorCode.NOT_REGISTERED);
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
  // While the API's approval switch is on, a status without the WebAuthn path may hide WebAuthn credentials that wait for
  // an admin (for example next to an approved helper key): the login options of that path tell, and such an account
  // waits instead of registering its credential again. The login options are asked only while another path has a key
  // that counts (nextStep Login): an account without any key that counts (nextStep Register) has nothing that could wait
  // next to it, and the API refuses its login options with the state of its newest key (Revoked, Rejected, its own
  // Pending), not with HardwareKeyNotRegistered - such an account goes straight to the registration.
  // A status with the WebAuthn path shows the touch even when the account also has WebAuthn credentials that wait: the
  // login options list only the credentials that count, so the touch of a waiting one ends like a cancelled prompt, and
  // confirm() then adds a conditional hint to the cancelled screen when the keys of the account list such a credential.
  const toWebAuthn = useCallback(
    async (guard: Guard, status: Pick<HardwareKeyStatus, 'paths' | 'approvalRequired'>, helperOutdated: boolean) => {
      const { paths } = status;
      const accountHasKey = paths.length > 0;
      const patch = {
        mode: 'webauthn' as const,
        accountHasKey,
        approvalRequired: status.approvalRequired === true,
        helperOutdated,
      };
      if (webAuthnUnavailable.current || !isWebAuthnSupported()) return update({ step: 'unsupported', ...patch });
      if (paths.includes(HardwareKeyPath.WEBAUTHN)) return update({ step: 'confirm', ...patch });
      const onPath =
        status.approvalRequired && accountHasKey
          ? await pathState(guard, () => api.createWebAuthnLoginOptions())
          : 'none';
      if (onPath === 'waits') return update({ step: 'approval-pending', ...patch });
      update({ step: onPath === 'counts' ? 'confirm' : 'register', ...patch });
    },
    [api, update],
  );

  const register = useCallback(async () => {
    const guard = startAttempt();
    proofRunning.current = true;
    update({ step: 'touch' });
    try {
      const options = await guard(api.createWebAuthnRegistrationOptions());
      const credential = await guard(createHardwareKeyCredential(options));
      update({ step: 'working' });
      const { accessToken } = await guard(api.registerWebAuthn({ challenge: options.challenge, ...credential }));
      // no token: the API's approval switch is on and the stored credential waits for an admin. The page waits (and
      // looks again by itself); it never offers to register that credential again, and never signs out with an empty
      // token
      if (!accessToken) {
        retryAction.current = 'run';
        return update({ step: 'approval-pending' });
      }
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
      // A re-check by itself of the wait that an outdated helper's step reached: it looks again without the helper
      // path, as the browser's wait does, and keeps the flag of the outdated helper (the waiting screen shows no hint;
      // it returns on the next browser screen of the step). The helper path would sign in again, ask for another
      // registration challenge that the helper refuses and fall back again on every look; only "Check again" (not
      // quiet) asks the helper again. Such a re-check that gets no answer (no answer of the API, or a server error, of
      // the status read or the login options) keeps the wait, which looks again by itself. Any other end of a re-check
      // of that wait (by itself or on "Check again") on the connection problem marks it (outdatedWaitError): that screen
      // then looks again by itself in the same way, without the helper, instead of waiting for a click like the other
      // connection problems of the outdated helper's step (see interval below).
      const outdatedWait =
        helperOutdatedRef.current === true &&
        (stepRef.current === 'approval-pending' ||
          (stepRef.current === 'error' && outdatedWaitErrorRef.current === true));
      const withoutHelper = quiet && outdatedWait;

      try {
        // both settle: when the status read fails, the probe's answer still counts. A helper that was asked and did not
        // answer is no outdated helper any more, so the later screens of the step name none (see the flag below)
        const [probed, read] = await guard(
          Promise.allSettled([withoutHelper ? undefined : probeHelper(), api.getStatus()]),
        );
        if (read.status === 'rejected') {
          if (!withoutHelper && probed.status === 'fulfilled' && !probed.value) update({ helperOutdated: false });
          throw read.reason;
        }
        if (probed.status === 'rejected') throw probed.reason;
        const helper = probed.value;
        const status = read.value;
        const { paths, nextStep } = status;
        update({ fingerprint: status.fingerprint });
        approvalRequired.current = status.approvalRequired === true;
        // a retry starts over from here, whatever an attempt before left behind: a refused helper registration must not
        // open the WebAuthn registration later, and a WebAuthn attempt must not keep a helper retry from the helper path
        retryAction.current = 'run';

        // the API's approval switch is on and none of the account's active keys is approved yet (nextStep Approval): no
        // key of the account can sign in. Without the helper the browser is not asked and the screen waits, looking
        // again by itself; with the helper the YubiKey in it decides the screen below, as for a helper path whose keys
        // wait. The flag of an outdated helper stays only while the helper was not asked (as for toWebAuthn below): a
        // helper that was asked and did not answer is no outdated helper any more
        const approval = nextStep === HardwareKeyNextStep.APPROVAL;
        if (approval && !helper)
          return update({ step: 'approval-pending', mode: 'webauthn', helperOutdated: withoutHelper });

        if (!helper) return await toWebAuthn(guard, status, withoutHelper);

        // the helper answers and takes over; a WebAuthn refusal of before no longer matters
        webAuthnUnavailable.current = false;
        update({ mode: 'helper', helperOutdated: false });
        if (!helper.keyPresent) return update({ step: 'key-missing' });
        // the keys of the account with this fingerprint (any state: active, pending, revoked, rejected)
        const ownKeysOf = async (fingerprint: string): Promise<HardwareKey[]> =>
          (await guard(api.getOwnKeys())).filter((key) => key.fingerprint === fingerprint);
        // one of them is active and not approved by an admin yet
        const waits = (keys: HardwareKey[]): boolean =>
          keys.some((key) => key.status === HardwareKeyState.ACTIVE && key.approved === false);
        const keyWaits = async (fingerprint: string): Promise<boolean> => waits(await ownKeysOf(fingerprint));
        // a re-check of a refused YubiKey signs again only when the helper names another one
        if (
          quiet &&
          stepRef.current === 'wrong-key' &&
          (!helper.fingerprint || helper.fingerprint === refusedFingerprint.current)
        )
          return;
        // a re-check of the waiting screen for the YubiKey whose signed sign-in waits for an admin: no new challenge
        // and no signature while the API's approval switch is on and lists that key of the account as active and not
        // approved yet; a key revoked meanwhile signs again, so the refusal names the revocation
        if (
          quiet &&
          status.approvalRequired &&
          stepRef.current === 'approval-pending' &&
          helper.fingerprint &&
          helper.fingerprint === waitingFingerprint.current &&
          (await keyWaits(helper.fingerprint))
        )
          return;

        try {
          if (nextStep === HardwareKeyNextStep.REGISTER) {
            // no active key of the account at all: the helper adds its YubiKey as the first key and signs in with it,
            // without a touch or a click
            update({ step: 'working' });
            proofRunning.current = true;
            try {
              await registerWithHelper(guard, helper);
            } catch (e) {
              if (isHelperOutdated(e)) throw e;
              // a YubiKey registered already (revoked, rejected, of another account): another YubiKey has to be plugged
              // in; the wrong-key screen re-checks by itself and names no page that would refuse it as well
              if (codeOf(e) === HardwareKeyErrorCode.ALREADY_REGISTERED) return otherKey(helper, false);
              return fail(e, 'register');
            }
            return await loginWithHelper(guard, helper);
          }

          // the account has keys, none on the helper path (WebAuthn credentials only): the helper's YubiKey cannot sign
          // in, and the sign-in adds no further key (owner decision 2026-12-12); /hardware-key/add adds it, also with the
          // first factor. While the API's approval switch is on, the status leaves out a helper path whose keys all wait
          // for an admin (for example next to an approved WebAuthn key): the login challenge of that path tells. It names
          // the path, not the YubiKey in the helper: only a YubiKey the keys of the account list as waiting waits. A key
          // of the account that is active and approved (an admin approved it between the refused challenge and the keys)
          // signs in. Any other one gets the wrong-key screen: with the page for a further key when it is no key of the
          // account or only its pending key (that page activates it); a key of the account an admin revoked or rejected
          // gets no link, as on its refusal (that page would refuse it as registered). A helper that names no
          // fingerprint waits. No active key of the account on the helper path at all: the wrong-key screen, with the
          // link on the same terms (a helper that names no fingerprint gets it).
          // nextStep Approval: every active key of the account waits, so the helper's YubiKey is judged as on a path
          // whose keys wait, without asking for a login challenge: the wait only for a YubiKey the keys of the account
          // list as active and not approved yet (or a helper that names no fingerprint); a YubiKey that is no key of the
          // account or its pending key gets the wrong-key screen with the link, a revoked or rejected one without it.
          // No YubiKey plugged in got the key-missing screen above, as on every other path.
          if (approval || !paths.includes(HardwareKeyPath.PIV)) {
            const onPath = approval
              ? 'waits'
              : status.approvalRequired
                ? await pathState(guard, () => api.createLoginChallenge())
                : 'none';
            const addable = (own: HardwareKey[]): boolean =>
              own.every((key) => key.status === HardwareKeyState.PENDING);
            if (onPath === 'waits') {
              if (!helper.fingerprint) return update({ step: 'approval-pending' });
              const own = await ownKeysOf(helper.fingerprint);
              if (waits(own)) return update({ step: 'approval-pending' });
              if (!own.some((key) => key.status === HardwareKeyState.ACTIVE && key.approved !== false))
                return otherKey(helper, addable(own));
            } else if (onPath !== 'counts')
              return otherKey(helper, addable(helper.fingerprint ? await ownKeysOf(helper.fingerprint) : []));
          }

          // from here on the sign-in runs: a quiet re-check shows it, which also ends the automatic re-checks
          update({ step: 'working' });
          proofRunning.current = true;
          await loginWithHelper(guard, helper);
        } catch (e) {
          // the helper cannot register its YubiKey (outdated; the first key, or the account's own Pending key): this step
          // takes the WebAuthn path, and its screens ask to set the helper up again. The sign-in with an active key the
          // helper holds never registers, so it is not affected. The flag is set before the WebAuthn path asks the API: a
          // connection problem there (for example lost login options) is a screen of this step as well, names the
          // outdated helper and waits for "Try again" instead of running the helper path again by itself.
          if (isHelperOutdated(e)) {
            // the helper signs and registers nothing more in this attempt: the WebAuthn path follows
            proofRunning.current = false;
            update({ helperOutdated: true });
            return await toWebAuthn(guard, status, true);
          }
          throw e;
        }
      } catch (e) {
        // the re-check by itself of the outdated helper's wait got no answer: the screen (the wait, or its connection
        // problem) stays and looks again
        if (withoutHelper && isLostAnswer(e)) return;
        fail(e, 'run');
        // an answer a newer attempt replaced (STALE) marks nothing: the newer attempt's screen is not this wait's
        if (outdatedWait && e !== STALE) update({ outdatedWaitError: true });
      }
    },
    [api, fail, loginWithHelper, otherKey, registerWithHelper, startAttempt, toWebAuthn, update],
  );

  // The WebAuthn sign-in: login options, the prompt of the browser, the verification. auto: started by the gate itself
  // on 'confirm' (no click); false: from a click ("Try again"), which is itself the gesture a browser may need and
  // never waits for the page to come in front.
  const confirm = useCallback(
    async (auto: boolean) => {
      const guard = startAttempt();
      if (!auto) optionsRefusals.current = 0;
      update({ step: 'touch' });
      // the login options came: from here on a refusal names the touched YubiKey
      let optionsReceived = false;
      try {
        const options = await guard(api.createWebAuthnLoginOptions());
        optionsReceived = true;
        optionsRefusals.current = 0;
        // the page went to the background while the options loaded: no prompt now. 'confirm' waits until the page is
        // in front again and then asks for fresh options
        if (auto && !pageInFront()) return update({ step: 'confirm' });
        const abort = new AbortController();
        promptAbort.current = abort;
        const assertion = await guard(getHardwareKeyAssertion(options, abort.signal));
        // the prompt is closed: a later end of this attempt has nothing to abort
        promptAbort.current = undefined;
        update({ step: 'working' });
        const { accessToken } = await guard(api.verifyWebAuthnLogin({ challenge: options.challenge, ...assertion }));
        finish(accessToken);
      } catch (e) {
        // the login options refused with the state of a key, before any touch: the keys of the account changed since
        // the status, so the gate reads it again (ending on the touch or the registration screen), no wrong-key screen.
        // That status read reaches 'confirm' again, whose prompt starts by itself: a second such refusal without login
        // options in between ends on the connection problem (which reads the status again after
        // HARDWARE_KEY_POLL_MS.error, or on "Try again"), never in a loop of requests without a pause
        if (!optionsReceived && KEY_STATE_CODES.includes(codeOf(e) as string)) {
          retryAction.current = 'run';
          if (optionsRefusals.current++ > 0)
            return update({ step: 'error', errorKind: 'network', outdatedWaitError: false });
          return void run(false);
        }
        // a cancelled prompt, also one the browser refused without a click (NotAllowedError), ends on the cancelled
        // screen; nothing starts by itself from there, its "Try again" starts the touch from the click
        fail(e, 'confirm');
        // The login options list only the credentials that count. While the API's approval switch is on, a credential
        // of the account that waits for an admin is not among them, and the browser answers its touch like a cancelled
        // prompt, never with an assertion the API could refuse as waiting. A cancelled prompt cannot tell that touch
        // from a prompt that ran out or was closed, so the cancelled screen stays with "Try again" and the page for a
        // further YubiKey; only when the keys of the account (read after the prompt, never before it) list a WebAuthn
        // credential that waits does it add one sentence that says so conditionally. No re-check by itself follows.
        // Keys that cannot be read, or an answer a newer attempt replaced (STALE), leave the plain cancelled screen. Any
        // other end of the prompt ('failed') keeps its error screen.
        if (approvalRequired.current && e instanceof HardwareKeyWebAuthnError && e.kind === 'cancelled') {
          try {
            if (credentialWaits(await guard(api.getOwnKeys()))) update({ credentialWaits: true });
          } catch {
            // the plain cancelled screen stays
          }
        }
      }
    },
    [api, fail, finish, run, startAttempt, update],
  );

  // Does this session need the proof at all? If so, the proof starts by itself.
  const check = useCallback(async () => {
    // a new session (token) may try WebAuthn again, and asks the helper anew
    webAuthnUnavailable.current = false;
    update({ helperOutdated: false });
    const known = stepWithoutApi(token, hardwareKeySession, isInitialized, isLoggedIn, proofRoles);
    // A proven token other than the renewed one (another tab proved meanwhile) makes a running renewal needless: while it
    // reads the status ('checking', 'working'), waits for the page to come in front ('confirm'), loads the login options
    // ('touch') or verifies a touch ('working'), it ends and the page behind shows again, without a prompt. An open
    // prompt of the browser is aborted with it (endAttempts), as for every attempt that ends: a browser keeps one prompt
    // at a time, and cancelling a needless prompt would else end on the cancelled screen over a proven session. A
    // signature or registration of the helper and a WebAuthn registration run on (proofRunning), and so does a renewal
    // on any other screen (an error, a cancelled touch, a wait): the new token neither closes nor restarts it.
    if (known === 'open' && renewalRef.current && hardwareKeySession?.proven) {
      if (token !== renewedToken.current && RENEWAL_ENDS_ON.includes(stepRef.current) && !proofRunning.current) {
        endAttempts();
        update({ step: 'open', renewal: false });
      }
      return;
    }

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
  }, [
    api,
    endAttempts,
    fail,
    hardwareKeySession,
    isInitialized,
    isLoggedIn,
    proofRoles,
    run,
    startAttempt,
    token,
    update,
  ]);

  useEffect(() => {
    check();
  }, [check]);

  // stop every running attempt, and abort its open prompt, when the gate goes away
  useEffect(() => endAttempts, [endAttempts]);

  // WebAuthn: arriving at 'confirm' starts the YubiKey prompt by itself, without a click - once per arrival: the attempt
  // moves the gate on to 'touch' at once, so neither a re-render nor a status re-check nor a new token starts a second
  // prompt. A page in the background (hidden, or its window not focused) waits on this screen and starts exactly once as
  // soon as it is visible and focused; leaving the step (unmount, expiry, a new token) removes the listeners, so nothing
  // starts later. Under React's StrictMode the mount runs the effects twice, but the gate reaches 'confirm' only after
  // the status read, never on mount. A layout effect, so that a page in front shows no flash of this screen.
  useLayoutEffect(() => {
    if (state.step !== 'confirm') return;
    if (pageInFront()) return void confirm(true);
    function start(): void {
      if (!pageInFront()) return;
      stop();
      void confirm(true);
    }
    function stop(): void {
      document.removeEventListener('visibilitychange', start);
      window.removeEventListener('focus', start);
    }
    document.addEventListener('visibilitychange', start);
    window.addEventListener('focus', start);
    return stop;
  }, [state.step, confirm]);

  // The proof lasts as long as its token. Shortly before it runs out the gate proves again: through the helper without
  // anything to do, else it returns with the touch over the open screen (the prompt starts by itself, see above).
  // A renewal is started once per token: one that returns to the open screen without a new token (for example
  // HardwareKeyNotRequired, a user who lost the covered role) would else start again at once, its time being past,
  // and repeat until the token runs out.
  const expiresAt = hardwareKeySession?.expiresAt;
  const proven = hardwareKeySession?.proven === true;
  useEffect(() => {
    if (state.step !== 'open' || !proven || expiresAt == null || renewedToken.current === token) return;
    return runAt(expiresAt - HARDWARE_KEY_RENEWAL_LEAD_MS, () => {
      renewedToken.current = token;
      renewalRef.current = true;
      update({ renewal: true });
      run(false);
    });
  }, [state.step, proven, expiresAt, token, run, update]);

  // A token that ran out cannot ask for a proof any more. The running attempt ends with it: an answer of a re-check that
  // comes after the expiry (for example the poll of the waiting screen) never moves the gate back.
  useEffect(() => {
    if (state.step === 'open' || state.step === 'session-expired' || expiresAt == null) return;
    return runAt(expiresAt, () => {
      endAttempts();
      update({ step: 'session-expired' });
    });
  }, [state.step, expiresAt, endAttempts, update]);

  // Re-check by itself while waiting for the helper or the YubiKey, or the network. A refusal with its own screen stays
  // on it: trying again by itself would hide why it failed. A screen of the WebAuthn fallback is not re-checked: its
  // prompt starts by itself once per arrival at 'confirm', every later touch from a click.
  const isError = state.step === 'error';
  const waitsForTouch = state.step === 'wrong-key' && state.mode === 'webauthn';
  // an outdated helper stays outdated until it is set up again: a re-check by itself would only ask the API for another
  // registration challenge, so every screen of that step, its connection error included, waits for the click on its
  // button ("Check again", "Try again"). The wait for an approval looks again in every case: with an outdated helper its
  // re-check by itself leaves the helper path out (see run), so it signs nothing and asks for no challenge of the
  // helper, and such a re-check that gets no answer keeps the wait instead of that connection error. A connection problem
  // that a re-check of that wait ended on looks again by itself too, in the same way without the helper (see run)
  const waitsForApproval = state.step === 'approval-pending';
  const retriesWithoutHelper =
    isError && state.errorKind === 'network' && state.helperOutdated === true && state.outdatedWaitError === true;
  const interval =
    !waitsForApproval &&
    !retriesWithoutHelper &&
    ((isError && state.errorKind !== 'network') || waitsForTouch || state.helperOutdated)
      ? undefined
      : HARDWARE_KEY_POLL_MS[state.step];
  // The next re-check is planned only after the previous one finished, so a slow signature is never cut off.
  useEffect(() => {
    if (interval == null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await (isError && !retriesWithoutHelper ? retryRef.current() : run(true));
      if (!stopped) timer = setTimeout(tick, interval);
    };
    timer = setTimeout(tick, interval);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [interval, isError, retriesWithoutHelper, run]);

  const retry = useCallback(() => {
    switch (retryAction.current) {
      case 'check':
        return check();
      case 'register':
        return modeRef.current === 'helper' ? run(false) : update({ step: 'register' });
      case 'confirm':
        // only a WebAuthn touch leaves 'confirm' behind: once the helper answers, run() sets 'run' with mode 'helper'.
        // Only a click reaches this (the screens of a refused touch are not re-checked by themselves): the click is the
        // gesture the browser may need, so the touch starts at once, without the waiting step
        return confirm(false);
      default:
        return run(false);
    }
  }, [check, confirm, run, update]);
  const retryRef = useRef(retry);
  retryRef.current = retry;

  // the click on a button: a new start, so the bound of the refused login options (see confirm) counts anew
  const retryClick = useCallback(() => {
    optionsRefusals.current = 0;
    return retry();
  }, [retry]);

  // the click on "Try again" after a cancelled prompt is itself the gesture the browser needs for the touch: only a
  // registration or a confirmation is cancelled, and the same one starts again
  const retryTouch = useCallback(
    () => (retryAction.current === 'register' ? register() : confirm(false)),
    [confirm, register],
  );

  const signInAgain = useCallback(async () => {
    endAttempts();
    navigate('/login', { setRedirect: true });
    await logout();
  }, [endAttempts, logout, navigate]);

  return {
    step: state.step,
    mode: state.mode,
    renewal: state.renewal,
    fingerprint: state.fingerprint,
    accountHasKey: state.accountHasKey,
    approvalRequired: state.approvalRequired,
    errorKind: state.errorKind,
    cancelledRegistration: state.cancelledRegistration,
    credentialWaits: state.credentialWaits,
    addable: state.addable,
    helperOutdated: state.helperOutdated,
    confirm: () => void confirm(false),
    register: () => void register(),
    retry: retryClick,
    retryTouch: () => void retryTouch(),
    signInAgain,
  };
}
