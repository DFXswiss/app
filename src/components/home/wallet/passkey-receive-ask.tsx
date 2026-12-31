import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatBtc, type PasskeyBitcoinHistoryRow } from './passkey-bitcoin';
import { PASSKEY_ERROR_FALLBACK } from './passkey-error-text';
import type { SendFiat } from './passkey-fiat-value';
import type { DepositState } from './passkey-network-receive';
import PasskeyReceiveAmount from './passkey-receive-amount';
import { bitcoinPaymentLink, type AskedAmount, type ReceiveRequest } from './passkey-receive-request';
import { SendDoneScreen } from './passkey-send-views';
import { sparkStatusText, usePasskeySpark } from './passkey-spark';
import { SPARK_RECEIVE_EXPIRED, SPARK_RECEIVE_PAID, SPARK_RECEIVE_TEXTS } from './passkey-spark-receive';

// Asking for an amount on the Receive page of the glass design, and the payment that then comes in. On-chain it is the
// standard payment link, built on the device from the address on screen; over Lightning it is the invoice of the Spark
// session (`receive` of the package), as wallet-api answers it. A Spark address carries no amount.

export interface AskView {
  state: DepositState;
  request?: ReceiveRequest;
  amount?: ReactNode;
}

export const PAYMENT_INCOMING = 'Payment on its way';

// The incoming payment in place of the code: its amount, the network it came over, the note and its state.
function PasskeyReceiveDone({
  sats,
  network,
  note,
  confirmed,
  onDone,
}: {
  sats: number | string;
  network: string;
  note?: string;
  confirmed: boolean;
  onDone: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <SendDoneScreen
      headingRef={heading}
      title={t(confirmed ? SPARK_RECEIVE_PAID : PAYMENT_INCOMING)}
      onItsWay={!confirmed}
      amount={`+${formatBtc(sats)}`}
      facts={[
        { label: t('Via'), value: network },
        ...(note === undefined ? [] : [{ label: t('Note'), value: note }]),
        { label: t('Status'), value: t(confirmed ? 'Confirmed' : 'Waiting for confirmation') },
      ]}
      status={null}
      onDone={onDone}
    />
  );
}

export type IncomingRow = Pick<PasskeyBitcoinHistoryRow, 'txid' | 'netAmount' | 'confirmed' | 'direction'>;

// The first incoming payment that was not in the first complete history the page got. While wallet-api still syncs the
// account (`complete` false) older payments come in one by one: such an answer announces nothing, and only a payment
// already announced stays on screen. A history wallet-api cut (`whole` false) can gain an older payment when a newer one
// leaves it, so there only a payment that still waits for its block counts as new. The desk reads the history itself,
// also after wallet-api's events; nothing is asked here.
function useNewIncoming(
  history: readonly IncomingRow[] | undefined,
  complete: boolean,
  whole: boolean,
): IncomingRow | undefined {
  const known = useRef<ReadonlySet<string> | undefined>(undefined);
  const announced = useRef<string | undefined>(undefined);
  if (history && complete) {
    const before = (known.current ??= new Set(history.map((row) => row.txid)));
    const isNew = (row: IncomingRow) => whole || !row.confirmed || row.txid === announced.current;
    announced.current = history.find(
      (row) => row.direction === 'incoming' && !before.has(row.txid) && isNew(row),
    )?.txid;
  }
  return history?.find((row) => row.txid === announced.current);
}

// On-Chain: the payment link of the asked amount for the address on screen, also when wallet-api names a newer one. The
// chain does not say which payment answers the request, so the note shows only with a payment of exactly that amount.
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
  const { translate } = useSettingsContext();
  const [asked, setAsked] = useState<AskedAmount>();
  const incoming = useNewIncoming(history, complete, whole);
  if (incoming) {
    return (
      <PasskeyReceiveDone
        sats={incoming.netAmount}
        network={translate('screens/home', 'On-Chain')}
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

// Lightning: the wallet's Lightning address, and with an asked amount the invoice of the open Spark session. Without
// that session nothing can be asked for, so the row does not show.
export function LightningAsk({
  state,
  fiat,
  onDone,
  children,
}: {
  state: DepositState;
  fiat: SendFiat | undefined;
  onDone: () => void;
  children: (view: AskView) => JSX.Element;
}): JSX.Element {
  const spark = usePasskeySpark();
  const [asked, setAsked] = useState<AskedAmount>();
  const wallet = spark?.status === 'open' && sparkStatusText(spark) === undefined ? spark.wallet : undefined;
  if (state.status !== 'ready' || !wallet) return children({ state });

  const ask = (next: AskedAmount) => {
    setAsked(next);
    void wallet.receive('bolt11', Number(next.sats), next.note);
  };
  const remove = () => {
    setAsked(undefined);
    wallet.resetReceive();
  };
  const amount = <PasskeyReceiveAmount asked={asked} fiat={fiat} onApply={ask} onRemove={remove} />;
  if (!asked) return children({ state, amount });

  // Only the answer to the invoice asked for here is shown; until it is in, the page waits.
  const { receiving } = wallet;
  if (receiving.status === 'idle' || receiving.status === 'pending' || receiving.request.method !== 'bolt11') {
    return children({ state: { status: 'loading', text: SPARK_RECEIVE_TEXTS.bolt11.pending }, amount });
  }
  if (receiving.status === 'failed') {
    return children({
      state: {
        status: 'error',
        text: receiving.userMessage ?? PASSKEY_ERROR_FALLBACK,
        ...(receiving.retryable !== false && { retry: () => ask(asked) }),
      },
      amount,
    });
  }
  if (receiving.paid === true) {
    return (
      <PasskeyReceiveDone
        sats={receiving.receive.amountSats ?? asked.sats}
        network="Lightning"
        note={asked.note}
        confirmed
        onDone={() => {
          remove();
          onDone();
        }}
      />
    );
  }
  // An invoice that expired, or that the session follows no more (`followErrorCode`): neither its payment nor its expiry
  // would show here, so it is offered no longer.
  if (receiving.expired || receiving.followErrorCode !== undefined) {
    const text = receiving.expired ? SPARK_RECEIVE_EXPIRED : PASSKEY_ERROR_FALLBACK;
    return children({
      state: { status: 'error', text, retry: () => ask(asked), retryLabel: 'New invoice' },
      amount,
    });
  }
  return children({
    state: { status: 'ready', address: receiving.paymentRequest },
    request: { ...asked, payload: receiving.paymentRequest },
    amount,
  });
}
