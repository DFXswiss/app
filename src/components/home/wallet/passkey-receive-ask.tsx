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

// What the histories told since the page is open.
interface SeenPayments {
  txids: Set<string>;
  // The incoming ones by txid, in the order they came in.
  incoming: Map<string, SeenPayment>;
  // The first complete history was not cut, so every payment outside it is a later one. Undefined until it is there.
  whole?: boolean;
}

interface SeenPayment {
  // As it stood in the last history that held it.
  row: IncomingRow;
  // Seen up to the first complete history, so it is no news.
  known: boolean;
  // Possibly an older payment that moved in: it came with its block, below every payment the page had seen.
  older: boolean;
  // Every payment that stood in a history beside it while it waited for its block.
  beside: Set<string>;
}

function see(seen: SeenPayments, history: readonly IncomingRow[], complete: boolean, whole: boolean): void {
  const known = seen.whole === undefined;
  const txids = history.map((row) => row.txid);
  const lastSeen = txids.reduce((last, txid, index) => (seen.txids.has(txid) ? index : last), -1);
  history.forEach((row, index) => {
    if (row.direction !== 'incoming') return;
    const older = !seen.whole && row.confirmed && index > lastSeen;
    const payment = seen.incoming.get(row.txid) ?? { row, known, older, beside: new Set() };
    payment.row = row;
    if (!row.confirmed) txids.forEach((txid) => payment.beside.add(txid));
    seen.incoming.set(row.txid, payment);
  });
  txids.forEach((txid) => seen.txids.add(txid));
  if (!known || !complete) return;
  seen.whole = whole;
  // With every payment here, one that is gone was replaced by one that came after it.
  if (whole) seen.incoming.forEach((payment) => (payment.older = false));
}

const canReplace = (next: SeenPayment, old: SeenPayment) =>
  !old.row.confirmed && Number(next.row.netAmount) === Number(old.row.netAmount) && !old.beside.has(next.row.txid);

// The txids of the payments that are news. A sender who raises the fee of a payment gives it a new txid: wallet-api drops
// the old row and names no link between the two. So a payment belongs to a known one that waited for its block when both
// have the same amount and never stood in a history together, nor with another one that belongs there. It is worked out
// anew from all that was seen, so a payment taken for a replacement is news once the old one is back beside it.
function newTxids({ incoming }: SeenPayments): Set<string> {
  const waiting: SeenPayment[][] = [];
  const news = new Set<string>();
  for (const [txid, payment] of incoming) {
    const same = payment.older ? undefined : waiting.find((chain) => chain.every((old) => canReplace(payment, old)));
    if (same) same.push(payment);
    else if (!payment.known) news.add(txid);
    else if (!payment.row.confirmed) waiting.push([payment]);
  }
  return news;
}

// The first incoming payment the page does not know. While wallet-api still syncs the account (`complete` false) older
// payments come in one by one: such an answer announces nothing, and only a payment already announced stays on screen.
// Where wallet-api cut the first history (`whole` false), an older payment can move into a later one, so there only a
// payment that still waits for its block counts as new. The desk reads the history itself, also after wallet-api's
// events; nothing is asked here.
function useNewIncoming(
  history: readonly IncomingRow[] | undefined,
  complete: boolean,
  whole: boolean,
): IncomingRow | undefined {
  const seen = useRef<SeenPayments>({ txids: new Set(), incoming: new Map() });
  const announced = useRef<string | undefined>(undefined);
  if (!history) return undefined;
  see(seen.current, history, complete, whole);
  // An announced payment stays on screen while the history holds it, also when a later one stands above it.
  if (complete && !history.some((row) => row.txid === announced.current)) {
    const news = newTxids(seen.current);
    announced.current = history.find((row) => news.has(row.txid) && (seen.current.whole || !row.confirmed))?.txid;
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
