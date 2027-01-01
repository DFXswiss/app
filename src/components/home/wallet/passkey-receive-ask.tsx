import { useRef, useState, type JSX, type ReactNode } from 'react';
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

// The payments the page knows, none of them news: every one it saw up to the first complete history, and their
// replacements.
interface KnownPayments {
  txids: Set<string>;
  // That first complete history was not cut, so every payment outside it is a later one. Undefined until it is there.
  whole?: boolean;
  // The known incoming payments that wait for their block, also one that left the history without a replacement so far.
  waiting: WaitingPayment[];
  // The payments each replacement took the place of, the first one first.
  replaced: Map<string, WaitingPayment[]>;
}

interface WaitingPayment {
  row: IncomingRow;
  // Every payment that stood in a history beside it or beside the one it replaced. None of them can be its replacement.
  beside: Set<string>;
}

// The first incoming payment the page does not know. While wallet-api still syncs the account (`complete` false) older
// payments come in one by one: such an answer announces nothing, and only a payment already announced stays on screen.
// Where wallet-api cut the first history (`whole` false), an older payment can move into a later one, so there only a
// payment that still waits for its block counts as new. A sender who raises the fee of a known payment gives it a new
// txid: wallet-api drops the old row and names no link between the two, so the first payment of the same amount that comes
// without the old row, in that answer or a later one, is taken as its replacement, unless it once stood beside the old
// row or is an older payment: one with its block that moved in at the end, below every payment the page knew. When the
// old row comes back it was not replaced, so the other payment is a new one after all. The desk reads the history itself,
// also after wallet-api's events; nothing is asked here.
function useNewIncoming(
  history: readonly IncomingRow[] | undefined,
  complete: boolean,
  whole: boolean,
): IncomingRow | undefined {
  const known = useRef<KnownPayments>({ txids: new Set(), waiting: [], replaced: new Map() });
  const announced = useRef<string | undefined>(undefined);
  if (!history) return undefined;
  const before = known.current;
  const txids = history.map((row) => row.txid);
  for (const [txid, olds] of before.replaced) {
    const back = olds.find((old) => txids.includes(old.row.txid));
    if (!back) continue;
    before.replaced.delete(txid);
    before.txids.delete(txid);
    before.waiting = before.waiting.filter(({ row }) => row.txid !== txid && row.txid !== back.row.txid);
    before.waiting.push(back);
  }
  for (const { row, beside } of before.waiting) {
    if (txids.includes(row.txid)) txids.forEach((txid) => beside.add(txid));
  }
  const learning = before.whole === undefined;
  if (complete || learning) {
    const incoming = history.filter((row) => row.direction === 'incoming');
    const isUnknown = (row: IncomingRow) => !before.txids.has(row.txid);
    const isLast = (row: IncomingRow) =>
      !txids.slice(txids.indexOf(row.txid) + 1).some((txid) => before.txids.has(txid));
    // In a history with every payment of the account the known one is really gone, also in the first complete one.
    const allHere = before.whole ?? (complete && whole);
    const isOlder = (row: IncomingRow) => !allHere && row.confirmed && isLast(row);
    // At the end of the sync also a payment it found before, which could still be an older one then.
    const canReplace = (row: IncomingRow) => (isUnknown(row) ? !isOlder(row) : learning && allHere);
    const besides = new Map(before.waiting.map((old) => [old.row.txid, old.beside]));
    const waiting: WaitingPayment[] = [];
    for (const old of before.waiting) {
      // One that is still here is listed again below while it waits.
      if (txids.includes(old.row.txid)) continue;
      const replacement = incoming.find(
        (row) => canReplace(row) && !old.beside.has(row.txid) && Number(row.netAmount) === Number(old.row.netAmount),
      );
      if (replacement) {
        before.txids.add(replacement.txid);
        besides.set(replacement.txid, old.beside);
        // What the page saw up to the first complete history stays known, whatever comes back, and replaces one payment.
        if (learning) before.waiting.forEach(({ beside }) => beside.add(replacement.txid));
        else before.replaced.set(replacement.txid, [...(before.replaced.get(old.row.txid) ?? []), old]);
      } else waiting.push(old);
    }
    if (learning) txids.forEach((txid) => before.txids.add(txid));
    for (const row of incoming) {
      if (row.confirmed || isUnknown(row)) continue;
      waiting.push({ row, beside: new Set([...(besides.get(row.txid) ?? []), ...txids]) });
    }
    before.waiting = waiting;
    if (complete) before.whole ??= whole;
    // An announced payment stays on screen while the history holds it, also when a later one stands above it.
    if (!incoming.some((row) => row.txid === announced.current)) {
      announced.current = incoming.find((row) => isUnknown(row) && (before.whole || !row.confirmed))?.txid;
    }
  }
  return history.find((row) => row.txid === announced.current);
}

// The payment link of the asked amount for the address on screen, also when wallet-api names a newer one. The chain does
// not say which payment answers the request, so the note shows only with a payment of exactly that amount.
export function OnchainAsk({
  state,
  fiat,
  history,
  complete,
  whole,
  onDone,
  children,
}: {
  state: DepositState;
  fiat: SendFiat | undefined;
  history: readonly IncomingRow[] | undefined;
  complete: boolean;
  whole: boolean;
  onDone: () => void;
  children: (view: AskView) => JSX.Element;
}): JSX.Element {
  const [asked, setAsked] = useState<AskedAmount>();
  const incoming = useNewIncoming(history, complete, whole);
  if (incoming) {
    return (
      <PasskeyReceiveDone
        sats={incoming.netAmount}
        note={asked && Number(asked.sats) === Number(incoming.netAmount) ? asked.note : undefined}
        confirmed={incoming.confirmed}
        onDone={onDone}
      />
    );
  }
  if (state.status !== 'ready') return children({ state });
  return children({
    state,
    request: asked && { ...asked, payload: bitcoinPaymentLink(state.address, asked) },
    amount: <PasskeyReceiveAmount asked={asked} fiat={fiat} onApply={setAsked} onRemove={() => setAsked(undefined)} />,
  });
}
