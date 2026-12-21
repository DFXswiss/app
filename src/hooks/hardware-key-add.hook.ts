import { ApiError, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWalletContext } from 'src/contexts/wallet.context';
import {
  getHelperAttestation,
  getHelperStatus,
  HardwareKeyHelperError,
  HardwareKeyHelperStatus,
  HELPER_PROBE_TIMEOUT_MS,
} from 'src/util/hardware-key-helper';
import { readHardwareKeySession } from 'src/util/hardware-key-session';
import {
  createHardwareKeyCredential,
  HardwareKeyWebAuthnError,
  isWebAuthnSupported,
} from 'src/util/hardware-key-webauthn';
import {
  HARDWARE_KEY_POLL_MS,
  HardwareKeyGateMode,
  isHelperOutdated,
  runAt,
  signEnrollmentWithHelper,
} from './hardware-key-gate.hook';
import { HardwareKeyErrorCode, useHardwareKeyAuth } from './hardware-key.hook';
import { useNavigation } from './navigation.hook';

// Adding a further YubiKey to an account (owner decision 2026-12-12: a staff member has one YubiKey; a second one, or a
// replacement after a lost one, is rare and belongs on a page of its own, /hardware-key/add, not on the sign-in). The
// API lets every first-factor session of a staff account add any genuine YubiKey (backend docs/hardware-key-login.md,
// "Adding a further key is always free"), also the pending session of a person who lost the key, and audits every
// registration. As on the sign-in, the local helper comes first: when it answers, the click registers the slot 9a key of
// the YubiKey in it; only when it does not answer does the click start the WebAuthn registration with one touch.
export type HardwareKeyAddStep =
  | 'checking' // the wallet starts, or the page asks the helper whether it runs
  | 'start' // the button adds the YubiKey (helper or WebAuthn)
  | 'key-missing' // the helper runs, no YubiKey is plugged in
  | 'working' // the helper registration runs, or the answer of the API is checked
  | 'touch' // WebAuthn: the browser waits for the touch
  | 'added' // the YubiKey is a key of the account now
  | 'cancelled' // WebAuthn: the prompt was cancelled or ran out
  | 'unsupported' // neither the helper nor WebAuthn is available
  | 'session-expired' // the sign-in ran out: sign in again
  | 'error'; // a refusal or a connection problem, each with its own explanation

// network: no answer, or a server error; registration: the API refused the key with a reason (its message is shown);
// already-registered: the YubiKey is a key already (of this account or another one) or an admin decided against it;
// not-yubikey: no genuine YubiKey; not-staff: the account holds no staff role; blocked: the account may not use the
// staff area; helper-denied: the local helper refused
export type HardwareKeyAddErrorKind =
  'network' | 'registration' | 'already-registered' | 'not-yubikey' | 'not-staff' | 'blocked' | 'helper-denied';

interface AddState {
  step: HardwareKeyAddStep;
  mode?: HardwareKeyGateMode;
  errorKind?: HardwareKeyAddErrorKind;
  // the message of a refusal of the API, shown with the registration error
  message?: string;
  // the helper answers but cannot register its YubiKey (it does not sign in the namespace of the registration
  // challenge): the page took the WebAuthn path, and its screens ask to set the helper up again. "Try again" asks the
  // helper again
  helperOutdated?: boolean;
  // 'added' while the API's approval switch (hardwareKeyAdminApproval) is on: the new YubiKey counts only after an
  // admin approved it (the app has no switch of its own; the WebAuthn registration answers the stored key without a
  // token, the status approvalRequired)
  approvalPending?: boolean;
  // 'added' through the helper while the status read after the registration got no answer: the page cannot tell whether
  // the new YubiKey counts at once or waits for an admin, so it says neither
  approvalUnknown?: boolean;
}

export interface HardwareKeyAdd extends AddState {
  add: () => void; // the click: adds the YubiKey through the helper, or starts the WebAuthn registration
  retry: () => void; // asks the helper again and returns to the button
  retryTouch: () => void; // after a cancelled prompt: the same touch again (the click is the gesture of the browser)
  signInAgain: () => void;
  toSignIn: () => void; // the staff sign-in, which proves the session (with the new key, or the registered one)
}

const STALE = Symbol('stale');

// The step of a refusal. Every refusal is shown with its own screen: the page never fails silently.
export function addErrorState(error: unknown): AddState {
  if (error instanceof HardwareKeyWebAuthnError) {
    switch (error.kind) {
      case 'cancelled':
        return { step: 'cancelled' };
      case 'unsupported':
        return { step: 'unsupported' };
      case 'registered':
        // the browser holds a credential of this YubiKey for the account already
        return { step: 'error', errorKind: 'already-registered' };
      default:
        return { step: 'error', errorKind: 'registration' };
    }
  }

  if (error instanceof HardwareKeyHelperError) {
    if (error.kind === 'denied') return { step: 'error', errorKind: 'helper-denied' };
    // the helper stopped answering, or answered something unreadable: "Try again" asks it again
    return { step: 'error', errorKind: 'network' };
  }

  const apiError = error as Partial<ApiError> | undefined;
  switch (apiError?.code) {
    case HardwareKeyErrorCode.ALREADY_REGISTERED:
      return { step: 'error', errorKind: 'already-registered' };
    case HardwareKeyErrorCode.ATTESTATION_INVALID:
      return { step: 'error', errorKind: 'not-yubikey' };
    case HardwareKeyErrorCode.NOT_REQUIRED:
      return { step: 'error', errorKind: 'not-staff' };
    case HardwareKeyErrorCode.USER_INACTIVE:
      return { step: 'error', errorKind: 'blocked' };
    case HardwareKeyErrorCode.SESSION_MISMATCH:
      return { step: 'session-expired' };
    case HardwareKeyErrorCode.WEBAUTHN_UNAVAILABLE:
      return { step: 'unsupported' };
    case HardwareKeyErrorCode.CHALLENGE_INVALID:
      // the challenge ran out between request and answer: "Try again" asks for a new one
      return { step: 'error', errorKind: 'network' };
  }

  // no answer of the API (no code) or a server error: the request may or may not have gone through
  if (!apiError?.code || Number(apiError.statusCode) >= 500) {
    return apiError?.statusCode === 401 ? { step: 'session-expired' } : { step: 'error', errorKind: 'network' };
  }
  // every other refusal names the key or the answer (HardwareKeyMismatch, HardwareKeyPublicKeyInvalid,
  // HardwareKeySignatureInvalid, HardwareKeyClientDataInvalid, HardwareKeyRevoked, ...)
  return { step: 'error', errorKind: 'registration', message: apiError.message };
}

export function useHardwareKeyAdd(): HardwareKeyAdd {
  const { getAuthToken, setAuthToken } = useAuthContext();
  const { isLoggedIn, logout } = useSessionContext();
  const { isInitialized } = useWalletContext();
  const { navigate } = useNavigation();

  // the functions of the contexts and of the API may be new in every render: refs keep the callbacks stable
  const api = useHardwareKeyAuth();
  const apiRef = useRef(api);
  apiRef.current = api;
  const setAuthTokenRef = useRef(setAuthToken);
  setAuthTokenRef.current = setAuthToken;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  // Booleans only: the proven token a WebAuthn registration brings changes none of them, so the page stays on 'added'.
  const token = getAuthToken();
  const session = useMemo(() => readHardwareKeySession(token), [token]);
  const hasToken = Boolean(token);
  const staff = session != null && (session.pending || session.coveredRole);
  const expired = staff && session.expiresAt != null && session.expiresAt <= Date.now();

  const [state, setState] = useState<AddState>({ step: 'checking' });
  const attempt = useRef(0);
  // the API (HardwareKeyWebAuthnUnavailable) or the browser refused WebAuthn: the page stays on its explanation until
  // the helper answers, instead of offering a touch that would only fail again
  const webAuthnUnavailable = useRef(false);
  // the status of the helper that answered the last probe: the registration signs only in a namespace it lists
  const helperRef = useRef<HardwareKeyHelperStatus | undefined>(undefined);

  // Starts a new attempt; a promise passed through its guard fails with STALE once a newer attempt started or the page
  // went away, so an old answer never moves the page.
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

  const fail = useCallback((error: unknown) => {
    if (error === STALE) return;
    const next = addErrorState(error);
    if (next.step === 'unsupported') webAuthnUnavailable.current = true;
    setState((prev) => ({ mode: prev.mode, helperOutdated: prev.helperOutdated, ...next }));
  }, []);

  // The helper first: a helper that answers decides the path, also without a YubiKey in it. quiet: a re-check of the
  // page itself, which keeps the screen while nothing changed.
  const probe = useCallback(
    async (quiet: boolean) => {
      const guard = startAttempt();
      if (!quiet) setState({ step: 'checking' });
      try {
        const helper = await guard(getHelperStatus(HELPER_PROBE_TIMEOUT_MS));
        helperRef.current = helper;
        setState({ step: helper.keyPresent ? 'start' : 'key-missing', mode: 'helper' });
      } catch (e) {
        if (e === STALE) return;
        if (e instanceof HardwareKeyHelperError && e.kind === 'refused')
          return setState({ step: 'key-missing', mode: 'helper' });
        if (!(e instanceof HardwareKeyHelperError && e.kind === 'unreachable')) return fail(e);
        const usable = isWebAuthnSupported() && !webAuthnUnavailable.current;
        setState({ step: usable ? 'start' : 'unsupported', mode: 'webauthn' });
      }
    },
    [fail, startAttempt],
  );

  // the session decides first: no proof is needed here, only a staff session (pending or with its role)
  useEffect(() => {
    if (!isInitialized) return;
    if (!isLoggedIn || !hasToken) return void navigateRef.current('/login', { setRedirect: true });
    // a session that ran out or lost its staff role ends the running attempt, so its late answer moves nothing
    if (expired || !staff) attempt.current++;
    if (expired) return setState({ step: 'session-expired' });
    if (!staff) return setState({ step: 'error', errorKind: 'not-staff' });
    probe(false);
  }, [isInitialized, isLoggedIn, hasToken, staff, expired, probe]);

  // A sign-in that runs out while the page is open: the token's expiry is read at render only, so without this timer the
  // page would notice it at its next render. At that time the running attempt ends (its late answer moves nothing) and
  // the page asks to sign in again, as the gate does.
  const expiresAt = staff ? session.expiresAt : undefined;
  useEffect(() => {
    if (expiresAt == null || expired) return;
    return runAt(expiresAt, () => {
      attempt.current++;
      setState({ step: 'session-expired' });
    });
  }, [expiresAt, expired]);

  // stop every running attempt when the page goes away
  useEffect(
    () => () => {
      attempt.current++;
    },
    [],
  );

  // the helper without a YubiKey, or no way at all: look again by itself until it changes. Not with an outdated helper:
  // it stays outdated until it is set up again, and a probe would offer its path again; "Check again" asks it
  const interval =
    state.step === 'key-missing' || (state.step === 'unsupported' && !state.helperOutdated)
      ? HARDWARE_KEY_POLL_MS[state.step]
      : undefined;
  useEffect(() => {
    if (interval == null) return;
    const timer = setInterval(() => probe(true), interval);
    return () => clearInterval(timer);
  }, [interval, probe]);

  const addWithHelper = useCallback(async () => {
    const guard = startAttempt();
    setState({ step: 'working', mode: 'helper' });
    try {
      const attestation = await guard(getHelperAttestation());
      const challenge = await guard(apiRef.current.createEnrollmentChallenge());
      // only in the namespace the API's challenge names, and only with a helper that lists it: never another namespace,
      // never a second try (see signEnrollmentWithHelper)
      const signature = await guard(signEnrollmentWithHelper(helperRef.current as HardwareKeyHelperStatus, challenge));
      await guard(
        apiRef.current.enroll({
          challenge: challenge.challenge,
          signature,
          publicKey: attestation.publicKey,
          attestation: attestation.attestation,
          attestationIntermediate: attestation.attestationIntermediate,
        }),
      );
      // the key is stored: whether it waits for an approval says the API's switch in the status. Without an answer the
      // page says neither that it counts at once nor that it waits; the staff sign-in shows the wait itself
      const approval = await guard(apiRef.current.getStatus()).then(
        (status) => ({ approvalPending: status.approvalRequired === true }),
        (e) => {
          if (e === STALE) throw e;
          return { approvalUnknown: true };
        },
      );
      setState({ step: 'added', mode: 'helper', ...approval });
    } catch (e) {
      // an outdated helper cannot register its YubiKey: the browser adds it with one touch, after a new click (the
      // touch needs the gesture of the person); every other refusal keeps its own screen
      if (isHelperOutdated(e)) {
        const usable = isWebAuthnSupported() && !webAuthnUnavailable.current;
        return setState({ step: usable ? 'start' : 'unsupported', mode: 'webauthn', helperOutdated: true });
      }
      fail(e);
    }
  }, [fail, startAttempt]);

  // the WebAuthn registration signs the session in at once: its answer carries the proven role token. While the API's
  // approval switch is on, the answer carries no token: the YubiKey waits for an admin and the session stays. An outdated
  // helper stays named on the screens of this touch
  const addWithWebAuthn = useCallback(async () => {
    const guard = startAttempt();
    const webAuthnStep = (step: HardwareKeyAddStep, approvalPending?: boolean) =>
      setState((prev) => ({ step, mode: 'webauthn', helperOutdated: prev.helperOutdated, approvalPending }));
    webAuthnStep('touch');
    try {
      const options = await guard(apiRef.current.createWebAuthnRegistrationOptions());
      const credential = await guard(createHardwareKeyCredential(options));
      webAuthnStep('working');
      const { accessToken } = await guard(
        apiRef.current.registerWebAuthn({ challenge: options.challenge, ...credential }),
      );
      // no token: the API's approval switch is on, the YubiKey is stored and waits for an admin; the session stays
      if (!accessToken) return webAuthnStep('added', true);
      setAuthTokenRef.current(accessToken);
      webAuthnStep('added');
    } catch (e) {
      fail(e);
    }
  }, [fail, startAttempt]);

  const add = useCallback(
    () => void (state.mode === 'helper' ? addWithHelper() : addWithWebAuthn()),
    [state.mode, addWithHelper, addWithWebAuthn],
  );

  const signInAgain = useCallback(async () => {
    attempt.current++;
    navigateRef.current('/login', { setRedirect: true });
    await logout();
  }, [logout]);

  return {
    ...state,
    add,
    retry: () => void probe(false),
    retryTouch: () => void addWithWebAuthn(),
    signInAgain: () => void signInAgain(),
    toSignIn: () => navigateRef.current('/hardware-key'),
  };
}
