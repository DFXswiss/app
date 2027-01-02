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

// What the histories told since the page is open. It is never changed: every look at a history gives a new one.
interface SeenPayments {
  // How often a history was looked at: the time `came` and `blocked` are told in.
  readonly looks: number;
  readonly txids: ReadonlySet<string>;
  // The receive index wallet-api named last.
  readonly index?: number;
  // Those a complete answer held with their block: when last, and which ones with their block ever stood below them.
  readonly inBlock: ReadonlyMap<string, { readonly last: number; readonly below: ReadonlySet<string> }>;
  // The incoming ones by txid, in the order they came in.
  readonly incoming: ReadonlyMap<string, SeenPayment>;
  // The first complete history was not cut, so every payment outside it is a later one. Undefined until it is there.
  readonly whole?: boolean;
  // The txids the payment on screen was shown with, the one it has now last. Empty without one.
  readonly announced: readonly string[];
  // The receive index that payment used up, see below.
  readonly paid?: number;
}

interface SeenPayment {
  readonly sats: number;
  // Seen up to the first complete history, so it is no news.
  readonly known: boolean;
  // Possibly an older payment that moved in: it came with its block, below every payment the page had seen.
  readonly older: boolean;
  // The receive index wallet-api named until this payment came as the only new row and it named a later one: the address
  // of that index was paid. Undefined where that is not certain.
  readonly paid?: number;
  // When it was first seen, and since when it has its block: undefined while it waits for it.
  readonly came: number;
  readonly blocked?: number;
  // Every payment that ever stood in a history beside it.
  readonly beside: ReadonlySet<string>;
}

const NOTHING_SEEN: SeenPayments = {
  looks: 0,
  txids: new Set(),
  inBlock: new Map(),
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
  // wallet-api lists the newest first and cuts at the end. So once a payment with its block is pushed out, every row still
  // here stands above it, and one that was not listed above it then is no older one that moved in. An answer that is
  // incomplete or not cut lacks rows for another reason, and so does one that still holds a payment from below the missing
  // one: the chain was reorganised, and the missing one proves nothing.
  const gone = [...seen.inBlock].filter(
    ([txid, { below }]) => complete && !whole && !txids.includes(txid) && !txids.some((other) => below.has(other)),
  );
  const pushedOut = Math.min(...gone.map(([, { last }]) => last));
  const cameAlone = txids.filter((txid) => !seen.txids.has(txid)).length === 1;
  const paid = cameAlone && Number(index) > Number(seen.index) ? seen.index : undefined;
  const incoming = new Map(seen.incoming);
  history.forEach((row, place) => {
    if (row.direction !== 'incoming') return;
    const older = !seen.whole && row.confirmed && place > lastSeen;
    const sats = Number(row.netAmount);
    const payment = incoming.get(row.txid) ?? { sats, known, older, paid, came: now, beside: new Set<string>() };
    incoming.set(row.txid, {
      ...payment,
      older: payment.older && payment.came <= pushedOut,
      blocked: row.confirmed ? (payment.blocked ?? now) : undefined,
      beside: new Set([...payment.beside, ...txids]),
    });
  });
  const settles = known && complete;
  // With every payment here, one that is gone was replaced by one that came after it.
  if (settles && whole) incoming.forEach((payment, txid) => incoming.set(txid, { ...payment, older: false }));
  const inBlock = new Map(seen.inBlock);
  if (complete) {
    // From the last row up, so each one also takes over what ever stood below those under it.
    const below = new Set<string>();
    [...history].reverse().forEach(({ txid, confirmed }) => {
      if (!confirmed) return;
      inBlock.get(txid)?.below.forEach((lower) => below.add(lower));
      inBlock.set(txid, { last: now, below: new Set(below) });
      below.add(txid);
    });
  }
  return {
    ...seen,
    looks: now,
    txids: new Set([...seen.txids, ...txids]),
    index: index ?? seen.index,
    inBlock,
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
// A raised fee pays the same address, so what its first txid used up counts for it too.
const paidIndex = (payment: Payment = []) => payment.map(([, { paid }]) => paid).find((paid) => paid !== undefined);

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
    return { ...next, announced: [...earlier, current], paid: paidIndex(onScreen) };
  }
  const first = txids.find((txid) => payments.some((payment) => hasOneOf(payment, [txid])));
  const announced = first ? [first] : [];
  return { ...next, announced, paid: paidIndex(payments.find((payment) => hasOneOf(payment, announced))) };
}

// The first incoming payment the page does not know. While wallet-api still syncs the account (`complete` false) older
// payments come in one by one: such an answer announces nothing, and only a payment already announced stays on screen.
// Where wallet-api cut the first history (`whole` false), an older payment can move into a later one, so there only a
// payment the page saw waiting for its block counts as new. The desk reads the history itself, also after wallet-api's
// events; nothing is asked here. What was seen counts only once it is on the page: a render React gives up leaves
// nothing.
function useNewIncoming(
  history: readonly IncomingRow[] | undefined,
  complete: boolean,
  whole: boolean,
  index: number | undefined,
): { row: IncomingRow; paid?: number } | undefined {
  const onPage = useRef(NOTHING_SEEN);
  const seen = useMemo(
    () => (history ? look(onPage.current, { history, complete, whole, index }) : onPage.current),
    [history, complete, whole, index],
  );
  useLayoutEffect(() => {
    onPage.current = seen;
  }, [seen]);
  const row = history?.find(({ txid }) => txid === seen.announced.at(-1));
  return row && { row, paid: seen.paid };
}

// The payment link of the asked amount for the address on screen, also when wallet-api names a newer one. A history row
// does not name the address that was paid, so the note shows only with a payment of exactly that amount that used up the
// address shown then, and only when the request stood by then. wallet-api names a later receive index once the address of
// the last one was used, in the same answer as the payment, and not when an earlier address was paid. The change of an own
// payment can use the address too, but that payment is a new row of its own. With every address used wallet-api names no
// later index, and the note stays away.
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
  // The amount, and the receive index known when it was asked: 0, the lowest one, while no answer named any.
  const [request, setRequest] = useState<{ asked: AskedAmount; since: number }>();
  const incoming = useNewIncoming(history, complete, whole, index);
  const asked = request?.asked;
  if (incoming) {
    const { row, paid } = incoming;
    const answered =
      request && paid !== undefined && paid >= request.since && Number(request.asked.sats) === Number(row.netAmount);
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
        onApply={(next) => setRequest({ asked: next, since: index ?? 0 })}
        onRemove={() => setRequest(undefined)}
      />
    ),
  });
}
