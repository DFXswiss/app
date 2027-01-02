import { ApiError, useAuthContext, useSessionContext } from '@dfx.swiss/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWalletContext } from 'src/contexts/wallet.context';
import { followSelfApprovals } from 'src/util/hardware-key-approval-stream';
import {
  getHelperStatus,
  HardwareKeyHelperError,
  HELPER_PROBE_TIMEOUT_MS,
  helperSignsNamespace,
  signWithHelper,
} from 'src/util/hardware-key-helper';
import {
  HARDWARE_KEY_APPROVE_ROUTE,
  HARDWARE_KEY_ROUTE,
  HardwareKeyProofState,
  readHardwareKeySession,
} from 'src/util/hardware-key-session';
import {
  getHardwareKeyAssertion,
  HardwareKeyWebAuthnAssertion,
  HardwareKeyWebAuthnError,
  HardwareKeyWebAuthnLoginOptions,
  isWebAuthnSupported,
} from 'src/util/hardware-key-webauthn';
import { storedSessionToken } from 'src/util/stored-session';
import {
  HardwareKey,
  HardwareKeyErrorCode,
  HardwareKeyPath,
  HardwareKeySelfApproval,
  HardwareKeyStatus,
  offersSelfApproval,
  useHardwareKeyAuth,
  useHardwareKeySelfApproval,
} from './hardware-key.hook';
import { useNavigation } from './navigation.hook';

// The approval of a YubiKey registered on the dashboard, by the person who registered it, with a YubiKey that counts
// already (/hardware-key/approve). The page stands behind the proof gate. It asks the API whether it offers the approval
// (offersSelfApproval) and calls none of its routes otherwise. Only an explicit choice and a click confirm anything, and
// nothing polls: the result comes from the answer of the approval itself.
//
// The list is read once, which also tells why the API refuses it, and then followed over an open connection
// (followSelfApprovals): a key registered or revoked while the page is open appears or disappears by itself. The
// connection opens after the read, so its first list is never older. Without the connection the page works from the read;
// only an API that has no such connection (404) does not offer the approval.
//
// The proof of the confirmation follows the session: one proven in the browser confirms there with one touch. Every other
// session asks the local helper first, as the gate does. A helper that does not answer, has no YubiKey or does not sign
// in the namespace of this approval cannot confirm it; the page then offers the browser when the account has a WebAuthn
// key that counts (one touch to sign in there, one to approve), else it says that this device cannot confirm.
//
// Everything the page shows belongs to one session. Another token (another sign-in, another account, a renewed proof)
// ends every running attempt, clears the list and the choice and loads the page again; the one exception is the token of
// the page's own sign-in in the browser, after which the approval goes on. A sign-in or sign-out in another tab does not
// reach this one (the SDK reads the stored token once). The page's own sign-in starts and stores its token, and "Sign in
// again" signs out, only while the stored session is the one this tab holds; else the page closes the connection of the
// list and asks for a reload.
export type HardwareKeyApproveStep =
  | 'checking'
  | 'not-offered' // the API does not offer the approval, or this session has no key to prove (a customer)
  | 'prove' // the API asks for no proof yet, but the account has a key that counts: the staff sign-in proves it
  | 'key-refused' // the API refuses the list: the key that proved the session cannot approve another one
  | 'none' // no key of the account waits
  | 'choose' // one key or several keys wait
  | 'working' // the helper signs, or an answer is checked
  | 'touch' // the browser waits for the touch
  | 'browser' // the helper cannot confirm: a button starts the two touches in the browser
  | 'cannot-confirm' // neither the helper nor the browser can confirm on this device
  | 'cancelled'
  | 'wrong-key'
  | 'approved'
  | 'already-approved'
  | 'gone' // the key is no key of this account any more
  | 'not-allowed' // an admin has to approve this key
  | 'session-expired'
  | 'session-changed' // another tab signed in or out: this tab goes on only after a reload
  | 'error';

interface ApproveState {
  step: HardwareKeyApproveStep;
  keys: HardwareKeySelfApproval[];
  chosen?: HardwareKeySelfApproval;
  chosenLeft?: boolean; // the chosen key waits no more (approved elsewhere, revoked), so the choice is cleared
  // the touch of a confirmation that needs two of them; undefined when one is enough
  touch?: 'first' | 'second';
}

export interface HardwareKeyApprove extends ApproveState {
  choose: (key: HardwareKeySelfApproval) => void;
  confirm: () => void;
  confirmInBrowser: () => void;
  tryAgain: () => void; // the same confirmation again, after a cancelled touch or a wrong key
  reload: () => void; // reads the status and the list again
  signInAgain: () => void;
  reloadPage: () => void; // loads the page with the session that is stored now
  prove: () => void; // the staff sign-in proves the session and leads back here
}

const STALE = Symbol('stale');

// A confirmation runs: it is started once.
const BUSY_STEPS: HardwareKeyApproveStep[] = ['working', 'touch'];

// The steps that show the list, and those that wait for the person to go on with the chosen key.
const LIST_STEPS: HardwareKeyApproveStep[] = ['none', 'choose'];
const CHOSEN_STEPS: HardwareKeyApproveStep[] = ['browser', 'cannot-confirm', 'cancelled', 'wrong-key', 'error'];

// The API has no WebAuthn key of the account to ask for: told by the refused options, before any touch.
const NO_BROWSER_KEY = Symbol('no-browser-key');

const NO_BROWSER_KEY_CODES: unknown[] = [HardwareKeyErrorCode.NOT_REGISTERED, HardwareKeyErrorCode.APPROVAL_PENDING];

const isWaiting = (keys: HardwareKeySelfApproval[], id: number): boolean => keys.some((key) => key.id === id);
const listStep = (keys: HardwareKeySelfApproval[]): HardwareKeyApproveStep => (keys.length ? 'choose' : 'none');

const codeOf = (error: unknown): string | undefined => (error as Partial<ApiError> | undefined)?.code;
const statusOf = (error: unknown): number | undefined => (error as Partial<ApiError> | undefined)?.statusCode;

// The step of a refusal.
export function approveErrorStep(error: unknown): HardwareKeyApproveStep {
  if (error === NO_BROWSER_KEY) return 'cannot-confirm';
  if (error instanceof HardwareKeyWebAuthnError) {
    if (error.kind === 'cancelled') return 'cancelled';
    return error.kind === 'unsupported' ? 'cannot-confirm' : 'error';
  }

  switch (codeOf(error)) {
    case HardwareKeyErrorCode.STATUS_CONFLICT:
      return 'already-approved';
    case HardwareKeyErrorCode.NOT_FOUND:
      return 'gone';
    case HardwareKeyErrorCode.SELF_APPROVAL_NOT_ALLOWED:
      return 'not-allowed';
    case HardwareKeyErrorCode.NOT_REGISTERED:
    case HardwareKeyErrorCode.PENDING:
    case HardwareKeyErrorCode.REJECTED:
    case HardwareKeyErrorCode.REVOKED:
    case HardwareKeyErrorCode.APPROVAL_PENDING:
    case HardwareKeyErrorCode.SIGNATURE_INVALID:
    case HardwareKeyErrorCode.CLIENT_DATA_INVALID:
    case HardwareKeyErrorCode.COUNTER_REGRESSION:
      return 'wrong-key';
    case HardwareKeyErrorCode.PROOF_REQUIRED:
    case HardwareKeyErrorCode.SESSION_MISMATCH:
      return 'session-expired';
    case HardwareKeyErrorCode.WEBAUTHN_UNAVAILABLE:
      return 'cannot-confirm';
    case HardwareKeyErrorCode.CHALLENGE_INVALID:
      // a 401 as well, but the session is fine: the challenge ran out, a new try asks for a new one
      return 'error';
  }
  return statusOf(error) === 401 ? 'session-expired' : 'error';
}

// The step of a refusal while the page loads, before any key was chosen: there is no confirmation to try again. A refused
// key of the session needs a sign-in with another one, everything else a new load.
export function loadErrorStep(error: unknown): HardwareKeyApproveStep {
  switch (codeOf(error)) {
    case HardwareKeyErrorCode.NOT_REQUIRED:
      // the user of the session holds no role with a hardware key any more
      return 'session-expired';
    case HardwareKeyErrorCode.USER_INACTIVE:
      // no sign-in and no new load helps: an administrator does
      return 'not-offered';
  }

  const step = approveErrorStep(error);
  switch (step) {
    case 'session-expired':
      return step;
    case 'wrong-key':
    case 'not-allowed':
      return 'key-refused';
    default:
      return 'error';
  }
}

type Guard = <T>(promise: Promise<T>) => Promise<T>;

export function useHardwareKeyApprove(): HardwareKeyApprove {
  const { getAuthToken, setAuthToken } = useAuthContext();
  const { isLoggedIn, logout } = useSessionContext();
  const { isInitialized } = useWalletContext();
  const { navigate } = useNavigation();
  const auth = useHardwareKeyAuth();
  const approval = useHardwareKeySelfApproval();

  const token = getAuthToken();
  const session = useMemo(() => readHardwareKeySession(token), [token]);
  const isSignedIn = isLoggedIn && Boolean(token);
  const provenKeyId = session?.provenKeyId;

  // the functions of the contexts and of the API may be new in every render: the callbacks read the latest ones
  const latest = useRef({ auth, approval, provenKeyId, getAuthToken, setAuthToken, navigate, token });
  latest.current = { auth, approval, provenKeyId, getAuthToken, setAuthToken, navigate, token };

  const [state, setState] = useState<ApproveState>({ step: 'checking', keys: [] });
  const attempt = useRef(0);
  const promptAbort = useRef<AbortController | undefined>(undefined);
  const stopFollowing = useRef<(() => void) | undefined>(undefined);
  // the API has no open connection of the list: told while a confirmation ran, whose own answer comes first
  const isListMissing = useRef(false);
  // the last confirmation ran in the browser: "Try again" repeats it there
  const inBrowser = useRef(false);
  // what the last load told: the account has a WebAuthn key that counts, and the ids of its WebAuthn keys
  const browserKeys = useRef<{ counts: boolean; ids: number[] }>({ counts: false, ids: [] });
  // the approval that follows a sign-in in the browser, once the page holds exactly this new token
  const followUp = useRef<{ token: string; keyId: number } | undefined>(undefined);

  // the state as the callbacks know it, ahead of the render: a second click before it starts nothing again
  const current = useRef(state);

  const update = useCallback((next: Partial<ApproveState>) => {
    current.current = { ...current.current, ...next };
    setState(current.current);
  }, []);

  const show = useCallback(
    (next: Partial<ApproveState> & Pick<ApproveState, 'step'>) =>
      update({ touch: undefined, chosenLeft: undefined, ...next }),
    [update],
  );

  // Back to the list, without the chosen key that waits no more.
  const dropChosen = useCallback(
    (keys: HardwareKeySelfApproval[]) => show({ step: listStep(keys), keys, chosen: undefined, chosenLeft: true }),
    [show],
  );

  const showNotOffered = useCallback(() => show({ step: 'not-offered', keys: [], chosen: undefined }), [show]);

  // A step that lets the person go on with the chosen key needs an API that still offers the approval and a key that
  // still waits: what ended while the confirmation ran ends the choice here.
  const move = useCallback(
    (step: HardwareKeyApproveStep, touch?: ApproveState['touch']) => {
      const { keys, chosen } = current.current;
      if (CHOSEN_STEPS.includes(step)) {
        if (isListMissing.current) return showNotOffered();
        if (chosen && !isWaiting(keys, chosen.id)) return dropChosen(keys);
      }
      show({ step, touch });
    },
    [dropChosen, show, showNotOffered],
  );

  // Ends the running attempt: its late answer moves nothing, and its open prompt closes.
  const endAttempt = useCallback(() => {
    attempt.current++;
    promptAbort.current?.abort();
    promptAbort.current = undefined;
  }, []);

  // An attempt belongs to the token it started with. The auth context knows a new token before the page renders with it,
  // so the guard asks it and does not wait for the effect of the session below.
  const startAttempt = useCallback((): Guard => {
    endAttempt();
    const id = attempt.current;
    const startedWith = latest.current.getAuthToken();
    const isStale = () => id !== attempt.current || latest.current.getAuthToken() !== startedWith;
    return (promise) =>
      promise.then(
        (value) => {
          if (isStale()) throw STALE;
          return value;
        },
        (error) => {
          throw isStale() ? STALE : error;
        },
      );
  }, [endAttempt]);

  const fail = useCallback(
    (error: unknown) => {
      if (error !== STALE) move(approveErrorStep(error));
    },
    [move],
  );

  // Whether the staff sign-in can prove this session. The paths of the status belong to the account, so the customer
  // session of a staff member has them as well: the API tells by refusing it a challenge.
  const canProve = useCallback(async (paths: HardwareKeyPath[]): Promise<boolean> => {
    if (!paths.length) return false;
    const { createLoginChallenge, createWebAuthnLoginOptions } = latest.current.auth;
    try {
      await (paths.includes(HardwareKeyPath.PIV) ? createLoginChallenge() : createWebAuthnLoginOptions());
      return true;
    } catch (e) {
      if (codeOf(e) === HardwareKeyErrorCode.NOT_REQUIRED) return false;
      throw e;
    }
  }, []);

  // --- THE OPEN LIST --- //

  const unfollow = useCallback(() => {
    stopFollowing.current?.();
    stopFollowing.current = undefined;
    isListMissing.current = false;
  }, []);

  // Takes a new list. It never changes the chosen key, and never disturbs a running confirmation or its result: only the
  // answer of the confirmation decides those. A chosen key that waits no more ends the choice: at once while nothing runs,
  // else when the confirmation ends without a result (move).
  const receive = useCallback(
    (keys: HardwareKeySelfApproval[]) => {
      const { step, chosen } = current.current;
      const showsList = LIST_STEPS.includes(step);
      if (chosen && (showsList || CHOSEN_STEPS.includes(step)) && !isWaiting(keys, chosen.id)) return dropChosen(keys);
      update({ keys, step: showsList ? listStep(keys) : step });
    },
    [dropChosen, update],
  );

  // The API has no open connection of the list, so it does not offer the approval. As a new list, this never disturbs a
  // running confirmation or its result: one that ends without a result leads there (move).
  const withdraw = useCallback(() => {
    isListMissing.current = true;
    const { step } = current.current;
    if (LIST_STEPS.includes(step) || CHOSEN_STEPS.includes(step)) showNotOffered();
  }, [showNotOffered]);

  // Follows the list for the session the page holds now (only a signed-in one comes here), in place of any connection
  // before.
  const follow = useCallback(() => {
    unfollow();
    stopFollowing.current = followSelfApprovals(latest.current.token as string, receive, withdraw);
  }, [receive, unfollow, withdraw]);

  // The stored session is no longer the one of this tab: nothing goes on here, and the list is followed no more.
  const showSessionChanged = useCallback(() => {
    endAttempt();
    unfollow();
    show({ step: 'session-changed' });
  }, [endAttempt, show, unfollow]);

  // Ends what runs and forgets the list and the choice.
  const clear = useCallback(() => {
    endAttempt();
    unfollow();
    show({ step: 'checking', keys: [], chosen: undefined });
  }, [endAttempt, show, unfollow]);

  const load = useCallback(async () => {
    clear();
    const guard = startAttempt();
    try {
      // an API without the hardware-key routes offers nothing
      const status = await guard(
        latest.current.auth.getStatus().catch((e): HardwareKeyStatus | undefined => {
          if (statusOf(e) === 404) return undefined;
          throw e;
        }),
      );
      if (!status || !offersSelfApproval(status)) return move('not-offered');
      // The API decides what a session without a counting proof is: one it asks for the proof signs in again (its key
      // counts no more), one it asks for none may prove a key that counts first. The app reads no role for it.
      if (!status.proven) {
        if (status.required) return move('session-expired');
        return move((await guard(canProve(status.paths))) ? 'prove' : 'not-offered');
      }

      const [keys, ownKeys] = await guard(
        Promise.all([latest.current.approval.getSelfApprovals(), latest.current.auth.getOwnKeys()]),
      );
      browserKeys.current = {
        counts: status.paths.includes(HardwareKeyPath.WEBAUTHN),
        ids: ownKeys.filter((key) => key.path === HardwareKeyPath.WEBAUTHN).map((key) => key.id),
      };
      show({ step: listStep(keys), keys });
      follow();
    } catch (e) {
      if (e !== STALE) move(loadErrorStep(e));
    }
  }, [canProve, clear, follow, move, show, startAttempt]);

  useEffect(() => {
    if (isInitialized && !isSignedIn) latest.current.navigate('/login', { setRedirect: true });
  }, [isInitialized, isSignedIn]);

  useEffect(
    () => () => {
      endAttempt();
      unfollow();
    },
    [endAttempt, unfollow],
  );

  // Only the answer of the approval itself says that the key counts now, and only for the key that was sent.
  const finish = useCallback(
    (keyId: number, key: HardwareKey) => move(key.id === keyId && key.approved === true ? 'approved' : 'error'),
    [move],
  );

  // --- HELPER --- //

  const offerBrowser = useCallback(
    () => move(browserKeys.current.counts && isWebAuthnSupported() ? 'browser' : 'cannot-confirm'),
    [move],
  );

  const approveWithHelper = useCallback(
    async (keyId: number) => {
      inBrowser.current = false;
      const guard = startAttempt();
      move('working');
      try {
        const helper = await guard(getHelperStatus(HELPER_PROBE_TIMEOUT_MS));
        if (!helper.keyPresent) return offerBrowser();
        const { challenge, message, namespace } = await guard(
          latest.current.approval.createSelfApprovalChallenge(keyId),
        );
        // only in the namespace the API names, and only with a helper that lists it
        if (!helperSignsNamespace(helper, namespace)) return offerBrowser();
        const signature = await guard(signWithHelper(message, namespace));
        finish(keyId, await guard(latest.current.approval.verifySelfApproval({ keyId, challenge, signature })));
      } catch (e) {
        if (e instanceof HardwareKeyHelperError) return offerBrowser();
        fail(e);
      }
    },
    [fail, finish, move, offerBrowser, startAttempt],
  );

  // --- BROWSER --- //

  const askForTouch = useCallback(
    async (
      guard: Guard,
      getOptions: () => Promise<HardwareKeyWebAuthnLoginOptions>,
      touch?: ApproveState['touch'],
    ): Promise<HardwareKeyWebAuthnAssertion & { challenge: string }> => {
      move('touch', touch);
      const options = await guard(getOptions()).catch((e) => {
        throw NO_BROWSER_KEY_CODES.includes(codeOf(e)) ? NO_BROWSER_KEY : e;
      });
      const abort = new AbortController();
      promptAbort.current = abort;
      const assertion = await guard(getHardwareKeyAssertion(options, abort.signal));
      promptAbort.current = undefined;
      move('working');
      return { challenge: options.challenge, ...assertion };
    },
    [move],
  );

  const approveInBrowser = useCallback(
    async (keyId: number, touch?: ApproveState['touch']) => {
      inBrowser.current = true;
      const guard = startAttempt();
      try {
        const { createSelfApprovalWebAuthnOptions } = latest.current.approval;
        const assertion = await askForTouch(guard, () => createSelfApprovalWebAuthnOptions(keyId), touch);
        finish(keyId, await guard(latest.current.approval.verifySelfApprovalWebAuthn({ keyId, ...assertion })));
      } catch (e) {
        fail(e);
      }
    },
    [askForTouch, fail, finish, startAttempt],
  );

  // The approval in the browser needs a session proven there. The new token reaches the API client with the next render,
  // so the approval follows in the effect of the session below. It takes the place of the stored session, which must be
  // the one of this tab: when another tab signed in or out, before the start or meanwhile, its session stays. A new try
  // in this tab would meet the same difference, so the page asks for a reload.
  const signInInBrowser = useCallback(
    async (keyId: number) => {
      inBrowser.current = true;
      const guard = startAttempt();
      const ownToken = latest.current.getAuthToken();
      if (storedSessionToken() !== ownToken) return showSessionChanged();
      try {
        const assertion = await askForTouch(guard, () => latest.current.auth.createWebAuthnLoginOptions(), 'first');
        const { accessToken } = await guard(latest.current.auth.verifyWebAuthnLogin(assertion));
        if (storedSessionToken() !== ownToken) return showSessionChanged();
        followUp.current = { token: accessToken, keyId };
        latest.current.setAuthToken(accessToken);
      } catch (e) {
        fail(e);
      }
    },
    [askForTouch, fail, showSessionChanged, startAttempt],
  );

  // --- THE SESSION --- //

  // Runs once per session token. A layout effect: nothing of the session before is painted under the new one, and its
  // late answers find their attempt ended (a late sign-in never replaces the new token).
  useLayoutEffect(() => {
    const next = followUp.current;
    followUp.current = undefined;
    if (!isInitialized || !isSignedIn) return clear();
    if (next && next.token === token) {
      follow();
      const { keys } = current.current;
      // no second touch for a key that left the list during the first one
      return isWaiting(keys, next.keyId) ? void approveInBrowser(next.keyId, 'second') : dropChosen(keys);
    }
    void load();
  }, [token, isInitialized, isSignedIn, approveInBrowser, clear, dropChosen, follow, load]);

  // --- ACTIONS --- //

  const run = useCallback(
    (browser: boolean) => {
      const { step, chosen } = current.current;
      if (!chosen || BUSY_STEPS.includes(step)) return;
      const provenInBrowser = browserKeys.current.ids.some((id) => id === latest.current.provenKeyId);
      if (provenInBrowser) return void approveInBrowser(chosen.id);
      void (browser ? signInInBrowser(chosen.id) : approveWithHelper(chosen.id));
    },
    [approveInBrowser, approveWithHelper, signInInBrowser],
  );

  const signInAgain = useCallback(async () => {
    endAttempt();
    // as for the sign-in in the browser: only while the stored session is the one this page works under
    if (storedSessionToken() !== latest.current.token) return showSessionChanged();
    latest.current.navigate('/login', { setRedirect: true });
    await logout();
  }, [endAttempt, logout, showSessionChanged]);

  const prove = useCallback(() => {
    const proofState: HardwareKeyProofState = { hardwareKeyTarget: HARDWARE_KEY_APPROVE_ROUTE };
    latest.current.navigate(HARDWARE_KEY_ROUTE, { replace: true, state: proofState });
  }, []);

  return {
    ...state,
    choose: (chosen) => update({ chosen, chosenLeft: undefined }),
    confirm: () => run(false),
    confirmInBrowser: () => run(true),
    tryAgain: () => run(inBrowser.current),
    reload: () => void load(),
    signInAgain: () => void signInAgain(),
    reloadPage: () => window.location.reload(),
    prove,
  };
}
