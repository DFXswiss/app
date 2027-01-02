import { useAuthContext, User, useSessionContext, useUser, useUserContext } from '@dfx.swiss/react';
import { createContext, PropsWithChildren, useContext, useEffect, useRef, useState } from 'react';

// The API computes a user's capabilities from the role of the session that loads it. The SDK's user
// context loads the user again only when the login state flips: a switch of the session while logged
// in (another address of the account, a new login on top of the old one) keeps the user of the
// previous session, capabilities included, and its single loading flag cannot tell whose load is
// running. This provider therefore loads the user itself: the SDK's user fetch reads the session
// token when it is called, the answer is tagged with the session it was requested for, and only an
// answer for the current session is handed out. Until it arrived, after a failed first load and after
// a switch, no user is handed out, so nothing decides on another session's data. It holds no access
// rule: the API decides, this only keeps the data of the right session.
//
// It is also the one place that knows which user is the newest:
// - Which answer: the loads are numbered when they start; an answer counts only while no load that
//   started later has answered. A failed load changes nothing and does not count as done. When the
//   provider goes, every load still running no longer counts.
// - For which account: the one of the session the load started in; a change of the session drops
//   every load before it. An answer counts only when its accountId equals that session's account;
//   any other answer counts as a failed load.
// - When it is loaded again: on a change of the session; on request (refreshUser), once per reason;
//   and when the SDK replaces its user of the session's account. The SDK's first user of the session's
//   account is a reason to load only when it grants otherwise than the answer here, or when a load
//   asked for with a reason was running or done before it (the SDK may get its first user only while
//   or after that load runs, and then that load's answer can no longer be told newer than the SDK's).
//   An answer of a load that started before the SDK had a user, arriving after the SDK's first user
//   of the account that grants otherwise, is a reason to load too. Every later replacement is one.
//   The age of the SDK's new object is unknown (its loads have no order and it tells no failure), so
//   it is a reason to load, never a newer answer.
// - What holds meanwhile: from the moment the SDK's user disputes the answer here (isDisputed),
//   neither this answer nor the SDK's user of unknown age is known to be the newest, so a reader
//   waits as while loading and grants nothing (useCustomerUser). Only the answer of a load that
//   started at or after that moment ends the dispute; a failed load leaves it, so neither an old
//   grant of this provider nor an older grant of the SDK outlives a later denial. The load of a
//   dispute carries the reason asked for last, so its answer confirms that reason.
// - Tried again: a failed load of a dispute, and a failed load of the reason asked for last, are
//   tried again after RETRY_DELAYS_MS, then after its last wait every time, and at once when the
//   browser comes back online or the page becomes visible again. A reason is tried again through
//   askAgain: a reader that still shows it asks again, one that is gone asks for nothing. When the load
//   of a dispute fails while a load of a reason asked after it started is still running, that load
//   carries the dispute: its reason keeps its place, no try is planned, and only its failure tries the
//   dispute again. A load of a reason asked while the try of a dispute waits carries the dispute the
//   same way, and the planned try is cancelled. A session left or a provider gone plans no further try. The dispute never ends without an answer, because
//   a state settled without one could refuse wrongly.
// - Which reason is confirmed: confirmedReason names the last reason for which a load that started
//   at or after its request has answered, so a reader can withhold what the user grants until the
//   user is known to be at least as new as the KYC answer behind that reason. Every change of the
//   session drops it, also when the same session comes back; a reader that asks again in the commit
//   of the change (useFreshUserForKyc asks once per KYC answer, session and askAgain) gets the load
//   of the new session for its reason, whose answer confirms it. A change of the handed-out user (a
//   dispute, an answer that grants otherwise) drops the confirmed reason and every reason done so
//   far and changes askAgain: a mounted reader asks again at once, and only a load newer than the
//   answer handed out confirms its reason.
// A load here leaves the SDK's loading flag alone, so no screen is replaced by a spinner for it.

interface SessionUserInterface {
  // The user loaded for the current session, undefined while it is not (yet) known.
  user?: User;
  // Whether the load for the current session has finished, with a user or without one (a failed or empty answer).
  // A reader that must not wait forever tells "still loading" (false) from "no user for this session" (true and no
  // user); false while logged out.
  isSettled?: boolean;
  // The identity of the current session (sessionIdentity), undefined while logged out: a reader that waits for the user
  // binds its wait to it, so a wait of a session left behind never counts for the next one.
  session?: string;
  // Whether this user is newer than the one the SDK holds: its load started when the SDK already had a user, and the
  // SDK has not replaced its user since (or a load that started after the replacement has answered).
  isNewest?: boolean;
  // Whether the SDK's user disputes the answer held here and no load that started since has answered: then no user of
  // this session is known to be the newest.
  isDisputed?: boolean;
  // The last reason of refreshUser whose load (or a later one) of the current session has answered; undefined until then,
  // and dropped by every change of the session (a switch, a logout), also when the same session comes back.
  confirmedReason?: string;
  // Changes when a reader that shows a reason should ask for it again: the handed-out user changed, or the load of the
  // reason asked for last failed and its wait is over.
  askAgain?: number;
  // Whether a later load of the same session is running; the user known so far stays handed out.
  isRefreshing?: boolean;
  // Loads the user of the current session again, once per reason and session: a reason whose load is running or has
  // succeeded loads nothing, one whose load failed loads again; asked in the commit of a change of the session, the load of
  // the new session carries it.
  refreshUser?: (reason: string) => void;
}

const SessionUserContext = createContext<SessionUserInterface>({});

// The waits before a failed load is tried again; every try after the last one waits as long as the last one.
export const RETRY_DELAYS_MS = [1000, 5000, 15000, 30000, 60000];

export function useSessionUser(): SessionUserInterface {
  return useContext(SessionUserContext);
}

// The fields of the session the API reads when it answers GET /v2/user.
export function sessionIdentity(session: { address?: string; user?: number; account: number; role: string }): string {
  return JSON.stringify([session.address, session.user, session.account, session.role]);
}

// What a user grants: its capabilities, the only fields the customer KYC gates read from it.
function grants(user: User | undefined): string {
  return JSON.stringify((user as { capabilities?: unknown } | undefined)?.capabilities ?? null);
}

interface SessionAnswer {
  key: string;
  // The SDK types an empty answer as undefined; it hands out no user.
  user?: User;
  isNewest: boolean;
}

export function SessionUserProvider({ children }: PropsWithChildren): JSX.Element {
  const { session } = useAuthContext();
  const { isLoggedIn } = useSessionContext();
  const { user: sdkUser } = useUserContext();
  const { getUser } = useUser();

  const key = isLoggedIn && session ? sessionIdentity(session) : undefined;
  const [answer, setAnswer] = useState<SessionAnswer>();
  const [runningLoad, setRunningLoad] = useState<number>();

  // the session the effect below took last; null once the provider is gone (a second mount loads again)
  const loadedKey = useRef<string | undefined | null>(undefined);
  const lastLoad = useRef(0);
  // the loads up to this one no longer count: a later one has answered, their session was left or the provider is gone
  const outdatedLoad = useRef(0);
  const refreshReason = useRef<string | undefined>(undefined);
  // the reason asked for last in the current session, carried by the load of a dispute
  const askedReason = useRef<string | undefined>(undefined);
  // Whether a replacement of the SDK's user is a reason to load again: the SDK had a user of the session's account
  // already, a load started with the SDK's user known (its answer is newer than that user), or a load was asked for with
  // a reason (a reader waits for a user newer than a KYC answer, and an SDK user of unknown age must not end that wait).
  const followsSdk = useRef(false);
  // The SDK's user disputes the answer held here: that answer is disputed until a load from this one on answers.
  const [isDisputed, setIsDisputed] = useState(false);
  const disputeLoad = useRef(0);
  // the load of a reason that carries a dispute: asked while its load ran and that load failed, or while its try waited
  const disputeCarrier = useRef(0);
  // the SDK's user object the effect below took last: a different one of the session's account in a render is a
  // replacement, disputed from that render on, before the effect starts its load
  const seenSdkUser = useRef<User | undefined>(undefined);
  // the SDK's user of this render, for a load started outside a render (a try, an answer that starts a dispute)
  const sdkUserNow = useRef<User | undefined>(sdkUser);
  sdkUserNow.current = sdkUser;
  // whether a dispute waits for its load, and the user handed out last (what it grants tells a change of the user)
  const isDisputing = useRef(false);
  const handedUser = useRef<User | undefined>(undefined);
  // failed loads in a row of the current session, what waits for the next try, and its timer
  const failures = useRef(0);
  const waits = useRef({ dispute: false, reason: false });
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [askAgain, setAskAgain] = useState(0);
  // The reason asked for last and the first load whose answer confirms it; the confirmed one belongs to the session it
  // was confirmed in and is dropped with every change of the session.
  const pendingReason = useRef<{ reason: string; load: number } | undefined>(undefined);
  const [confirmedReason, setConfirmedReason] = useState<string>();
  // a reason asked for in the commit of a change of the session, for the session it was asked in
  const askedInChange = useRef<{ key: string; reason: string } | undefined>(undefined);

  function stopRetry(): void {
    clearTimeout(retryTimer.current);
    retryTimer.current = undefined;
  }

  // The try of what waits, with the functions of the latest render: the dispute loads again, a reader asks again. Only a
  // session sets what waits, and a change of the session or the provider's end clears it, so loadedKey is that session.
  function retry(): void {
    stopRetry();
    const waiting = waits.current;
    waits.current = { dispute: false, reason: false };
    if (waiting.dispute) loadDispute(loadedKey.current as string);
    if (waiting.reason) setAskAgain((count) => count + 1);
  }
  const retryNow = useRef(retry);
  retryNow.current = retry;

  // the next try of what waits, after the wait of the failures in a row so far; it replaces a try already planned
  function planRetry(): void {
    stopRetry();
    const delay = RETRY_DELAYS_MS[Math.min(failures.current, RETRY_DELAYS_MS.length - 1)];
    failures.current++;
    retryTimer.current = setTimeout(() => retryNow.current(), delay);
  }

  // The handed-out user changes: no reason stays confirmed or done, so the next request of a reason loads again, and a
  // mounted reader asks again; only a load still running for a reason asked after the change (stillRunning) may confirm it.
  function dropConfirmation(stillRunning: { reason: string; load: number } | undefined): void {
    pendingReason.current = stillRunning;
    refreshReason.current = stillRunning?.reason;
    setConfirmedReason(undefined);
    setAskAgain((count) => count + 1);
  }

  // The load of a dispute carries the reason asked for last: it started after that request, so its answer confirms it.
  function loadDispute(key: string): void {
    const reason = askedReason.current;
    refreshReason.current = reason;
    disputeCarrier.current = 0;
    disputeLoad.current = load(key, reason);
    pendingReason.current = reason === undefined ? undefined : { reason, load: disputeLoad.current };
  }

  function startDispute(key: string): void {
    stopRetry();
    waits.current = { dispute: false, reason: false };
    setIsDisputed(true);
    isDisputing.current = true;
    setConfirmedReason(undefined);
    loadDispute(key);
  }

  // whether the SDK's user grants otherwise than the answer handed out here
  function disagrees(user: User | undefined): boolean {
    return handedUser.current !== undefined && grants(handedUser.current) !== grants(user);
  }

  function load(key: string, reason?: string): number {
    const number = ++lastLoad.current;
    const isNewest = sdkUserNow.current !== undefined;
    followsSdk.current = followsSdk.current || isNewest || reason !== undefined;
    // the account of the session this load is for: an answer counts only when its accountId equals it
    const account = session?.account;

    setRunningLoad(number);
    getUser()
      .then((user) => {
        if (!user) throw new Error('Empty user answer');
        if (user.accountId !== account) throw new Error('User answer for a different account');
        if (number <= outdatedLoad.current) return;
        outdatedLoad.current = number;
        failures.current = 0;
        setAnswer({ key, user, isNewest });
        // an answer of a load that started before the SDK replaced its user settles nothing about it
        const endsDispute = number >= disputeLoad.current;
        const changesUser = (endsDispute && isDisputing.current) || grants(user) !== grants(handedUser.current);
        handedUser.current = user;
        if (endsDispute) {
          isDisputing.current = false;
          setIsDisputed(false);
          waits.current.dispute = false;
        }
        const pending = pendingReason.current;
        if (pending !== undefined && number >= pending.load) {
          pendingReason.current = undefined;
          setConfirmedReason(pending.reason);
        } else if (changesUser) {
          dropConfirmation(pending);
        }
        // An answer of a load that started before the SDK had a user, while the SDK now holds a user of the account that
        // grants otherwise: neither is known to be the newest.
        const sdkNow = seenSdkUser.current;
        if (!isNewest && !isDisputing.current && sdkNow?.accountId === account && disagrees(sdkNow)) startDispute(key);
      })
      .catch(() => {
        if (number <= outdatedLoad.current) return;
        // a failed load confirms nothing: the reason waiting for this load (by its number) waits no longer, so no later
        // answer counts it as done
        const isPending = pendingReason.current?.load === number;
        if (isPending) pendingReason.current = undefined;
        const newer = pendingReason.current;
        const carriesDispute =
          number === disputeLoad.current || (isDisputing.current && number === disputeCarrier.current);
        if (carriesDispute && newer !== undefined && newer.load > number) {
          // A load of a reason asked after this one started is still running: its answer ends the dispute and
          // confirms its reason, so that reason keeps its place and no try is planned; if it fails too, the
          // dispute is tried again.
          disputeCarrier.current = newer.load;
        } else if (carriesDispute) {
          // any reason may load again after the load of a dispute failed; the next try of the dispute carries it
          refreshReason.current = undefined;
          waits.current.dispute = true;
          planRetry();
        } else if (isPending) {
          // The reason waited for this load (by its number, not by the reason: a later load of the same reason, such as
          // the load of a dispute that carries it, keeps its place): it may load again, and a reader that still shows it
          // asks again after the wait.
          refreshReason.current = undefined;
          waits.current.reason = true;
          planRetry();
        }
        // A failed first load hands out no user; a user known already stays.
        setAnswer((current) => current ?? { key, user: undefined, isNewest: false });
      })
      .finally(() => setRunningLoad((current) => (current === number ? undefined : current)));

    return number;
  }

  function refreshUser(reason: string): void {
    if (key === undefined) return;
    // A reader asks in the commit of a change of the session, before the effect below took the change (the effects of
    // children run first), also for the reason it asked for in the session before: the load of the new session carries it.
    if (key !== loadedKey.current) {
      askedInChange.current = { key, reason };
      return;
    }
    askedReason.current = reason;
    if (refreshReason.current === reason) return;
    refreshReason.current = reason;
    // the reader asked itself: a try planned for the reason asks for nothing more
    waits.current.reason = false;
    const number = load(key, reason);
    pendingReason.current = { reason, load: number };
    // A dispute whose try waits goes to this load, which started after it: its answer ends the dispute, so the planned
    // try is cancelled, and only a failure of this load plans it again.
    if (waits.current.dispute) {
      waits.current.dispute = false;
      stopRetry();
      disputeCarrier.current = number;
    }
  }

  useEffect(() => {
    seenSdkUser.current = sdkUser;
    if (key !== loadedKey.current) {
      loadedKey.current = key;
      const ask = askedInChange.current;
      askedInChange.current = undefined;
      const asked = ask !== undefined && ask.key === key ? ask.reason : undefined;
      // An answer of a session left behind no longer counts, also if that session comes back.
      outdatedLoad.current = lastLoad.current;
      refreshReason.current = asked;
      askedReason.current = asked;
      pendingReason.current = undefined;
      setConfirmedReason(undefined);
      followsSdk.current = false;
      stopRetry();
      failures.current = 0;
      waits.current = { dispute: false, reason: false };
      disputeLoad.current = 0;
      isDisputing.current = false;
      handedUser.current = undefined;
      setIsDisputed(false);
      setAnswer(undefined);
      if (key !== undefined) {
        const number = load(key, asked);
        if (asked !== undefined) pendingReason.current = { reason: asked, load: number };
      }
    } else if (key !== undefined && sdkUser !== undefined && sdkUser.accountId === session?.account) {
      // a replacement, or the SDK's first user of the account when it grants otherwise than the answer here
      if (followsSdk.current || disagrees(sdkUser)) startDispute(key);
      followsSdk.current = true;
    }
  }, [key, sdkUser]);

  // A try waits no longer when the browser comes back online or the page becomes visible again. When the provider goes,
  // no try stays planned and no load still running counts.
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== 'hidden' && (waits.current.dispute || waits.current.reason)) retryNow.current();
    };
    window.addEventListener('online', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('online', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
      stopRetry();
      outdatedLoad.current = lastLoad.current;
      loadedKey.current = null;
    };
  }, []);

  // The answer is checked against the session of this render too: in the render of a switch, before
  // the effect cleared it, the previous session's answer is already withheld.
  const current = answer !== undefined && answer.key === key ? answer : undefined;
  // The dispute holds from the render in which the SDK's user disputes the answer, the same condition the effect starts
  // it on.
  const isReplaced =
    key !== undefined &&
    key === loadedKey.current &&
    sdkUser !== seenSdkUser.current &&
    sdkUser !== undefined &&
    sdkUser.accountId === session?.account &&
    (followsSdk.current || disagrees(sdkUser));
  const isDisputedNow = isDisputed || isReplaced;
  const value = {
    user: current?.user,
    isSettled: current !== undefined,
    session: key,
    isNewest: current?.isNewest === true && !isDisputedNow,
    isDisputed: key !== undefined && isDisputedNow,
    // in the render of a change of the session, before the effect dropped it, the reason of the session before is withheld
    confirmedReason: current !== undefined ? confirmedReason : undefined,
    askAgain,
    isRefreshing: current !== undefined && runningLoad !== undefined,
    refreshUser,
  };

  return <SessionUserContext.Provider value={value}>{children}</SessionUserContext.Provider>;
}
