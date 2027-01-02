import { useLayoutEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatBtc, type PasskeyBitcoinHistoryRow } from './passkey-bitcoin';
import type { SendFiat } from './passkey-fiat-value';
import type { DepositState } from './passkey-network-receive';
import PasskeyReceiveAmount from './passkey-receive-amount';
import { bitcoinPaymentLink, type AskedAmount, type ReceiveRequest } from './passkey-receive-request';
import { SendDoneScreen } from './passkey-send-views';
import { SPARK_RECEIVE_PAID } from './passkey-spark-receive';

// Asking for an amount on the Receive page of the glass design, and the payment that then comes in. Only On-Chain: the
// amount is the standard payment link, built on the device from the address on screen. A Spark address carries no amount,
// and Lightning shows the wallet's Lightning address alone.

interface AskView {
  state: DepositState;
  request?: ReceiveRequest;
  amount?: ReactNode;
}

export const PAYMENT_INCOMING = 'Payment on its way';

// The heading takes the focus when it enters the page, which can be after the payment: the code of the screen loads late.
const focusHeading = (heading: HTMLHeadingElement | null) => heading?.focus();

// The incoming payment in place of the code: its amount, the network it came over, the note and its state.
function PasskeyReceiveDone({
  sats,
  note,
  confirmed,
  onDone,
}: {
  sats: number | string;
  note?: string;
  confirmed: boolean;
  onDone: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  return (
    <SendDoneScreen
      headingRef={focusHeading}
      title={t(confirmed ? SPARK_RECEIVE_PAID : PAYMENT_INCOMING)}
      onItsWay={!confirmed}
      amount={`+${formatBtc(sats)}`}
      facts={[
        { label: t('Via'), value: t('On-Chain') },
        ...(note === undefined ? [] : [{ label: t('Note'), value: note }]),
        { label: t('Status'), value: t(confirmed ? 'Confirmed' : 'Waiting for confirmation') },
      ]}
      status={null}
      onDone={onDone}
    />
  );
}

export type IncomingRow = Pick<PasskeyBitcoinHistoryRow, 'txid' | 'netAmount' | 'confirmed' | 'direction'>;

// The complete answers alone, which tell what was paid: an incomplete one can lack a payment.
interface CompleteAnswers {
  // The receive index one named last. Undefined once one without an index listed a new payment, which can have paid it.
  readonly index?: number;
  // The payments of the last one, and whether an own one in it waited for its block or was new.
  readonly last: ReadonlySet<string>;
  readonly ownMoves: boolean;
  // Every payment one listed, and since when: anew when it was gone in between.
  readonly since: ReadonlyMap<string, number>;
}

// What the histories told since the page is open. It is never changed: every look at a history gives a new one.
interface SeenPayments {
  // How often a history was looked at: the time `came`, `blocked` and `since` are told in.
  readonly looks: number;
  readonly txids: ReadonlySet<string>;
  readonly answers: CompleteAnswers;
  // The incoming ones by txid, in the order they came in.
  readonly incoming: ReadonlyMap<string, SeenPayment>;
  // The first complete history was not cut, so every payment outside it is a later one. Undefined until it is there.
  readonly whole?: boolean;
  // The txids the payment on screen was shown with, the one it has now last. Empty without one.
  readonly announced: readonly string[];
  // When the payment came that used up the address shown until then, if the one on screen did, see paidAt.
  readonly paidAt?: number;
}

interface SeenPayment {
  readonly sats: number;
  // Seen up to the first complete history, so it is no news.
  readonly known: boolean;
  // Possibly an older payment that moved in: it came with its block, below every payment the page had seen.
  readonly older: boolean;
  // The receive index the complete answers named until one listed this payment as its only new row and named the next
  // index: the address of that index was paid. With when that was; undefined where it is not certain.
  readonly paid?: { readonly index: number; readonly at: number };
  // The receive index named by the complete answer that listed it first, or first again.
  readonly named?: number;
  // When it was first seen, and since when it has its block: undefined while it waits for it.
  readonly came: number;
  readonly blocked?: number;
  // Every payment that ever stood in a history beside it.
  readonly beside: ReadonlySet<string>;
}

const NOTHING_SEEN: SeenPayments = {
  looks: 0,
  txids: new Set(),
  answers: { last: new Set(), ownMoves: false, since: new Map() },
  incoming: new Map(),
  announced: [],
};

// One answer of wallet-api about the account.
interface AccountAnswer {
  history: readonly IncomingRow[];
  complete: boolean;
  whole: boolean;
  // The receive index it names, the first one after the last used address.
  index: number | undefined;
}

function see(seen: SeenPayments, { history, complete, whole, index }: AccountAnswer): SeenPayments {
  const known = seen.whole === undefined;
  const now = seen.looks + 1;
  const txids = history.map((row) => row.txid);
  const lastSeen = txids.reduce((last, txid, place) => (seen.txids.has(txid) ? place : last), -1);
  const { answers } = seen;
  const isNew = (txid: string) => complete && !answers.last.has(txid);
  const cameNew = txids.filter(isNew);
  // wallet-api can list an own payment before it counts the address of its change as used. So while one waits for its
  // block or is new, and in the answer after that, a later index can come from that change. In the first complete answer
  // every payment is new, so there only a waiting one counts.
  const ownMoves = history.some(
    ({ txid, direction, confirmed }) => direction !== 'incoming' && (!confirmed || (!known && isNew(txid))),
  );
  const isNext = Number(index) === Number(answers.index) + 1;
  const isPaid = cameNew.length === 1 && isNext && !ownMoves && !answers.ownMoves;
  const paid = isPaid ? { index: Number(answers.index), at: now } : undefined;
  const incoming = new Map(seen.incoming);
  history.forEach((row, place) => {
    if (row.direction !== 'incoming') return;
    const older = !seen.whole && row.confirmed && place > lastSeen;
    const sats = Number(row.netAmount);
    const first: SeenPayment = { sats, known, older, came: now, beside: new Set() };
    const payment = incoming.get(row.txid) ?? first;
    incoming.set(row.txid, {
      ...payment,
      // What a payment once paid it pays for good, also when it is gone and comes back.
      ...(isNew(row.txid) ? { paid: payment.paid ?? paid, named: index } : {}),
      blocked: row.confirmed ? (payment.blocked ?? now) : undefined,
      beside: new Set([...payment.beside, ...txids]),
    });
  });
  const settles = known && complete;
  // With every payment here, one that is gone was replaced by one that came after it.
  if (settles && whole) incoming.forEach((payment, txid) => incoming.set(txid, { ...payment, older: false }));
  const since = new Map([...answers.since, ...cameNew.map((txid) => [txid, now] as const)]);
  const lastIndex = cameNew.length > 0 ? undefined : answers.index;
  return {
    ...seen,
    looks: now,
    txids: new Set([...seen.txids, ...txids]),
    answers: complete ? { index: index ?? lastIndex, last: new Set(txids), ownMoves, since } : answers,
    incoming,
    whole: settles ? whole : seen.whole,
  };
}

const canReplace = (txid: string, next: SeenPayment, old: SeenPayment) =>
  next.came < (old.blocked ?? Infinity) && !old.beside.has(txid);

// A page that is open for very long could see so many payments of one amount that not every way to read them can be
// tried. After this many steps the best one found counts.
const MOST_STEPS = 10_000;

// The txids of one payment, each with what was seen of it.
type Payment = readonly (readonly [string, SeenPayment])[];

const isKnown = ([[, first]]: Payment) => first.known;
const hasOneOf = (payment: Payment, txids: readonly string[]) => payment.some(([txid]) => txids.includes(txid));
// It waited for its block when it was first seen, so it is no older payment that moved in.
const cameWaiting = (payment: Payment) => payment.some(([, { came, blocked }]) => came !== blocked);
// When the txid of a payment came that used up the address shown until then. A raised fee pays the same address, so that
// counts for the txid on screen too. But that one can be a payment of its own to another address: unless wallet-api named
// the same next address when it came, and no third payment came since the address was paid, also none that came back,
// which can be what keeps the address used.
function paidAt({ answers: { since } }: SeenPayments, payment: Payment = [], current = ''): number | undefined {
  const used = payment.flatMap(([txid, { paid, came }]) => (paid ? [{ ...paid, txid, came }] : []));
  if (used.length === 0) return undefined;
  const [first] = used;
  const at = (txid: string) => Number(since.get(txid));
  const isThird = (txid: string) => at(txid) > first.at && at(txid) <= at(current) && !hasOneOf(payment, [txid]);
  const keepsUsed = payment.some(([txid, { named }]) => txid === current && named === first.index + 1);
  return first.txid === current || (keepsUsed && ![...since.keys()].some(isThird)) ? first.came : undefined;
}

// The new payments among those of one amount, in the order they came in. Each txid is a raised fee of a payment before
// it, or a payment of its own, which is new when its first txid is not known. Of all ways to read them the one with the
// fewest known payments counts, then with the fewest new ones, then one that keeps the payment on screen, then the one in
// which each txid belongs to the first payment it can: a known one, then the one on screen, then another new one.
function newOfOneAmount(txids: Payment, announced: readonly string[]): Payment[] {
  const payments: Payment[number][][] = [];
  const isOther = (payment: Payment) => !isKnown(payment) && !hasOneOf(payment, announced);
  let best: Payment[] = [];
  let least = Infinity;
  let steps = 0;
  const place = (index: number, hidden: boolean): void => {
    const known = payments.filter(isKnown).length;
    const cost = (known * txids.length + payments.length) * 2 + Number(hidden);
    if (cost >= least || (steps >= MOST_STEPS && least < Infinity)) return;
    steps += 1;
    if (index === txids.length) {
      best = payments.filter((payment) => !isKnown(payment)).map((payment) => [...payment]);
      least = cost;
      return;
    }
    const [txid, next] = txids[index];
    const inOrder = [...payments.filter((payment) => !isOther(payment)), ...payments.filter(isOther)];
    for (const payment of next.older ? [] : inOrder) {
      if (!payment.every(([, old]) => canReplace(txid, next, old))) continue;
      payment.push(txids[index]);
      place(index + 1, hidden || (announced.includes(txid) && isKnown(payment)));
      payment.pop();
    }
    payments.push([txids[index]]);
    place(index + 1, hidden);
    payments.pop();
  };
  place(0, false);
  return best;
}

// The new payments. A sender who raises the fee of a payment gives it a new txid: wallet-api drops the old row and names
// no link between the two. So a txid can be the raised fee of an earlier one when that one still waited for its block as
// it came, both have the same amount and they never stood in a history together, nor with another txid of that payment.
// That holds for a new payment as for a known one. It is worked out anew from all that was seen, so a payment taken for a
// replacement is new once the old one is back beside it, and stays a replacement when the old one is what gets the block.
function newPayments({ incoming, announced }: SeenPayments): Payment[] {
  const byAmount = new Map<number, [string, SeenPayment][]>();
  incoming.forEach((payment, txid) => {
    byAmount.set(payment.sats, [...(byAmount.get(payment.sats) ?? []), [txid, payment]]);
  });
  return [...byAmount.values()].flatMap((payments) => newOfOneAmount(payments, announced));
}

// What was seen with one more history, and the payment it announces. An announced payment stays on screen while the
// history holds one of its txids and it is still new, also when a later payment stands above it.
function look(seen: SeenPayments, answer: AccountAnswer): SeenPayments {
  const next = see(seen, answer);
  if (!answer.complete) return next;
  const payments = newPayments(next).filter((payment) => next.whole || cameWaiting(payment));
  const onScreen = payments.find((payment) => hasOneOf(payment, next.announced.slice(-1)));
  const txids = answer.history.map((row) => row.txid);
  const current = txids.find((txid) => onScreen && hasOneOf(onScreen, [txid]));
  if (onScreen && current) {
    // A txid that turned out to be another payment is none of it any more.
    const earlier = next.announced.filter((txid) => txid !== current && hasOneOf(onScreen, [txid]));
    return { ...next, announced: [...earlier, current], paidAt: paidAt(next, onScreen, current) };
  }
  const first = txids.find((txid) => payments.some((payment) => hasOneOf(payment, [txid])));
  const announced = first ? [first] : [];
  const shown = payments.find((payment) => hasOneOf(payment, announced));
  return { ...next, announced, paidAt: paidAt(next, shown, first) };
}

// The first incoming payment the page does not know. While wallet-api still syncs the account (`complete` false) older
// payments come in one by one: such an answer announces nothing, and only a payment already announced stays on screen.
// Where wallet-api cut the first history (`whole` false), an older payment can move into a later one, so there only a
// payment the page saw waiting for its block counts as new. The desk reads the history itself, also after wallet-api's
// events; nothing is asked here. What was seen counts only once it is on the page: a render React gives up leaves
// nothing. With it how often a history was looked at, the time `paidAt` is told in.
function useNewIncoming(
  history: readonly IncomingRow[] | undefined,
  complete: boolean,
  whole: boolean,
  index: number | undefined,
): { row?: IncomingRow; paidAt?: number; looks: number } {
  const onPage = useRef(NOTHING_SEEN);
  const seen = useMemo(
    () => (history ? look(onPage.current, { history, complete, whole, index }) : onPage.current),
    [history, complete, whole, index],
  );
  useLayoutEffect(() => {
    onPage.current = seen;
  }, [seen]);
  const row = history?.find(({ txid }) => txid === seen.announced.at(-1));
  return { row, paidAt: seen.paidAt, looks: seen.looks };
}

// The payment link of the asked amount for the address on screen, also when wallet-api names a newer one. A history row
// does not name the address that was paid, so the note shows only with a payment of exactly that amount that used up the
// address shown then, and only when it came after the request. wallet-api names the next receive index once the address of
// the last one was used, in the same answer as the payment, and not when an earlier address was paid. The change of an own
// payment can use the address too, so the note stays away around one that waits or is new. Whether one that stood in the
// first answer had its change counted by then wallet-api does not say. With every address used wallet-api names no later
// index, and the note stays away too.
export function OnchainAsk({
  state,
  fiat,
  history,
  complete,
  whole,
  index,
  onDone,
  children,
}: {
  state: DepositState;
  fiat: SendFiat | undefined;
  history: readonly IncomingRow[] | undefined;
  complete: boolean;
  whole: boolean;
  // The receive index of the answer that holds the history.
  index: number | undefined;
  onDone: () => void;
  children: (view: AskView) => JSX.Element;
}): JSX.Element {
  // The amount, and how often a history was looked at when it was asked.
  const [request, setRequest] = useState<{ asked: AskedAmount; looks: number }>();
  const { row, paidAt: paid, looks } = useNewIncoming(history, complete, whole, index);
  const asked = request?.asked;
  if (row) {
    const answered = request && Number(paid) > request.looks && Number(request.asked.sats) === Number(row.netAmount);
    return (
      <PasskeyReceiveDone
        sats={row.netAmount}
        note={answered ? request.asked.note : undefined}
        confirmed={row.confirmed}
        onDone={onDone}
      />
    );
  }
  if (state.status !== 'ready') return children({ state });
  const { address } = state;
  return children({
    state,
    request: asked && { ...asked, payload: bitcoinPaymentLink(address, asked) },
    amount: (
      <PasskeyReceiveAmount
        asked={asked}
        fiat={fiat}
        onApply={(next) => setRequest({ asked: next, looks })}
        onRemove={() => setRequest(undefined)}
      />
    ),
  });
}
