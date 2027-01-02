import { useAuthContext, User, useSessionContext, useUser, useUserContext } from '@dfx.swiss/react';
import { createContext, PropsWithChildren, useContext, useEffect, useRef, useState } from 'react';
import { retriedRead } from '../util/retried-read.util';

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
//   started later has answered. A failed load changes nothing and does not count as done.
// - For which account: the one of the session the load started in; a change of the session drops
//   every load before it. An answer counts only when its accountId equals that session's account;
//   any other answer counts as a failed load.
// - When it is loaded again: on a change of the session; on request (refreshUser), once per reason;
//   and when the SDK replaces its user after a load started here with the SDK's user already known,
//   or after a load asked for with a reason (the SDK may get its first user only while or after that
//   load runs, and then that load's answer can no longer be told newer than the SDK's).
//   The age of the SDK's new object is unknown (its loads have no order and it tells no failure), so
//   it is a reason to load, never a newer answer.
// - What holds meanwhile: from the moment the SDK replaced its user, the answer here is disputed
//   (isDisputed): neither this answer nor the SDK's user of unknown age is known to be the newest, so
//   a reader waits as while loading and grants nothing (useCustomerUser). Only the answer of a load
//   that started at or after that moment ends the dispute; a failed load leaves it, so neither an old
//   grant of this provider nor an older grant of the SDK outlives a later denial. A failed load of the
//   dispute is tried again after DISPUTE_RETRY_DELAYS_MS, at most that many times; after the last one
//   the dispute stays (a reader keeps waiting, it is never refused wrongly) until the next request,
//   whatever its reason, or the next replacement of the SDK's user loads again.
// - Which reason is confirmed: confirmedReason names the last reason for which a load that started
//   at or after its request has answered, so a reader can withhold what the user grants until the
//   user is known to be at least as new as the KYC answer behind that reason. Every change of the
//   session drops it, also when the same session comes back; a reader that asks again in the commit
//   of the change (useFreshUserForKyc asks once per KYC answer and session) gets the load of the new
//   session for its reason, whose answer confirms it. A change of the handed-out user (a dispute, the
//   answer that ends it, an answer that grants otherwise) drops the confirmed reason and every reason
//   done so far: the next request of a reason loads again, and only a load newer than the answer
//   handed out confirms it.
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
  // Whether the SDK replaced its user after the answer held here and no load that started since has answered: then no
  // user of this session is known to be the newest.
  isDisputed?: boolean;
  // The last reason of refreshUser whose load (or a later one) of the current session has answered; undefined until then,
  // and dropped by every change of the session (a switch, a logout), also when the same session comes back.
  confirmedReason?: string;
  // Whether a later load of the same session is running; the user known so far stays handed out.
  isRefreshing?: boolean;
  // Loads the user of the current session again, once per reason and session: a reason whose load is running or has
  // succeeded loads nothing, one whose load failed loads again; asked in the commit of a change of the session, the load of
  // the new session carries it.
  refreshUser?: (reason: string) => void;
}

const SessionUserContext = createContext<SessionUserInterface>({});

// The waits before a failed load of a dispute is tried again; after the last one the next request or replacement loads.
export const DISPUTE_RETRY_DELAYS_MS = [1000, 5000, 15000];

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

  const loadedKey = useRef<string | undefined>(undefined);
  const lastLoad = useRef(0);
  // the loads up to this one no longer count: a later one has answered, or their session was left
  const outdatedLoad = useRef(0);
  const refreshReason = useRef<string | undefined>(undefined);
  // Whether a replacement of the SDK's user is a reason to load again: the last load started with the SDK's user known
  // (its answer is newer than that user), or it was asked for with a reason (a reader waits for a user newer than a KYC
  // answer, and an SDK user of unknown age must not end that wait).
  const followsSdk = useRef(false);
  // The SDK replaced its user after the answer held here: that answer is disputed until a load from this one on answers.
  const [isDisputed, setIsDisputed] = useState(false);
  const disputeLoad = useRef(0);
  // the SDK's user object the effect below took last: a different one of the session's account in a render is a
  // replacement, disputed from that render on, before the effect starts its load
  const seenSdkUser = useRef<User | undefined>(undefined);
  // whether a dispute waits for its load, and the user handed out last (what it grants tells a change of the user)
  const isDisputing = useRef(false);
  const handedUser = useRef<User | undefined>(undefined);
  // how many times the load of the current dispute was tried again, and the timer of the next try
  const disputeRetries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // whether the provider has gone: a first load asks no more then
  const isGone = useRef(false);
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

  // The handed-out user changes: no reason stays confirmed or done, so the next request of a reason loads again; only a
  // load still running for a reason asked after the change (stillRunning) may confirm it.
  function dropConfirmation(stillRunning: { reason: string; load: number } | undefined): void {
    pendingReason.current = stillRunning;
    refreshReason.current = stillRunning?.reason;
    setConfirmedReason(undefined);
  }

  function startDispute(key: string): void {
    stopRetry();
    disputeRetries.current = 0;
    setIsDisputed(true);
    isDisputing.current = true;
    dropConfirmation(undefined);
    disputeLoad.current = load(key);
  }

  // A failed load of the dispute is tried again a bounded number of times; the reader waits meanwhile.
  function retryDispute(key: string): void {
    const delay = DISPUTE_RETRY_DELAYS_MS[disputeRetries.current];
    if (delay === undefined) return;
    disputeRetries.current++;
    retryTimer.current = setTimeout(() => {
      retryTimer.current = undefined;
      disputeLoad.current = load(key);
    }, delay);
  }

  // `first`: the first load of a session. One failed answer of it (a network error, a 5xx while the API restarts) would
  // leave the session without a user for good, since nothing loads again by itself. So its read is asked again a bounded
  // number of times, never after a refusal (retried-read.util.ts), while no later load has answered, the session is the
  // same and the provider is there; the load is not settled meanwhile, so a reader waits as while loading.
  function load(key: string, reason?: string, first = false): number {
    const number = ++lastLoad.current;
    const isNewest = sdkUser !== undefined;
    followsSdk.current = isNewest || reason !== undefined;
    // the account of the session this load is for: an answer counts only when its accountId equals it
    const account = session?.account;

    setRunningLoad(number);
    (first
      ? retriedRead(() => getUser(), { isCurrent: () => !isGone.current && number > outdatedLoad.current })
      : getUser()
    )
      .then((user) => {
        if (!user) throw new Error('Empty user answer');
        if (user.accountId !== account) throw new Error('User answer for a different account');
        if (number <= outdatedLoad.current) return;
        outdatedLoad.current = number;
        setAnswer({ key, user, isNewest });
        // an answer of a load that started before the SDK replaced its user settles nothing about it
        const endsDispute = number >= disputeLoad.current;
        const changesUser = (endsDispute && isDisputing.current) || grants(user) !== grants(handedUser.current);
        handedUser.current = user;
        if (endsDispute) {
          isDisputing.current = false;
          setIsDisputed(false);
          stopRetry();
        }
        const pending = pendingReason.current;
        if (pending !== undefined && number >= pending.load) {
          pendingReason.current = undefined;
          setConfirmedReason(pending.reason);
        } else if (changesUser) {
          dropConfirmation(pending);
        }
      })
      .catch(() => {
        if (number <= outdatedLoad.current) return;
        // a failed load confirms nothing: the reason waiting for this load (by its number) waits no longer, so no later
        // answer counts it as done
        if (pendingReason.current?.load === number) pendingReason.current = undefined;
        // the reason of a failed load may load again, and so may any reason after the load of a dispute failed
        if (number === disputeLoad.current || (reason !== undefined && refreshReason.current === reason))
          refreshReason.current = undefined;
        if (number === disputeLoad.current) retryDispute(key);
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
    if (refreshReason.current === reason) return;
    refreshReason.current = reason;
    pendingReason.current = { reason, load: load(key, reason) };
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
      pendingReason.current = undefined;
      setConfirmedReason(undefined);
      followsSdk.current = false;
      stopRetry();
      disputeLoad.current = 0;
      isDisputing.current = false;
      handedUser.current = undefined;
      setIsDisputed(false);
      setAnswer(undefined);
      if (key !== undefined) {
        const number = load(key, asked, true);
        if (asked !== undefined) pendingReason.current = { reason: asked, load: number };
      }
    } else if (key !== undefined && followsSdk.current && sdkUser?.accountId === session?.account) {
      startDispute(key);
    }
  }, [key, sdkUser]);

  // a try still planned when the provider goes, and no further try of a first load
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
      stopRetry();
    };
  }, []);

  // The answer is checked against the session of this render too: in the render of a switch, before
  // the effect cleared it, the previous session's answer is already withheld.
  const current = answer !== undefined && answer.key === key ? answer : undefined;
  // The dispute holds from the render in which the SDK's user is replaced, the same condition the effect starts it on.
  const isReplaced =
    key !== undefined &&
    key === loadedKey.current &&
    followsSdk.current &&
    sdkUser !== seenSdkUser.current &&
    sdkUser?.accountId === session?.account;
  const isDisputedNow = isDisputed || isReplaced;
  const value = {
    user: current?.user,
    isSettled: current !== undefined,
    session: key,
    isNewest: current?.isNewest === true && !isDisputedNow,
    isDisputed: key !== undefined && isDisputedNow,
    // in the render of a change of the session, before the effect dropped it, the reason of the session before is withheld
    confirmedReason: current !== undefined ? confirmedReason : undefined,
    isRefreshing: current !== undefined && runningLoad !== undefined,
    refreshUser,
  };

  return <SessionUserContext.Provider value={value}>{children}</SessionUserContext.Provider>;
}
