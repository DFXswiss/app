import { useEffect, useRef, useState } from 'react';
import type { EndedPayment, FeeReview, PreparedAgain } from '../components/home/wallet/passkey-payment';
import { endedNote, FEE_CHANGED_NOTE, prepareEnded, PREPARED_AGAIN } from '../components/home/wallet/passkey-submit';
import { sameIban, type SaleQuote } from '../util/sell-failure';

type Translate = (namespace: string, key: string, values?: Record<string, string | number>) => string;

// What a sale page says of a payment that was prepared again: why, and the network fee, which is the one figure of a
// sale's payment the page has not shown before. The next click on its payment button confirms exactly this payment.
export function preparedAgainText(translate: Translate, again: PreparedAgain): string {
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  const sats = (fee: string) => `${fee} ${t('sats')}`;
  const fee =
    again.before !== undefined && again.before !== again.fee
      ? t(FEE_CHANGED_NOTE, { from: sats(again.before), to: sats(again.fee) })
      : `${t('Network fee')}: ${sats(again.fee)}`;
  return [t(PREPARED_AGAIN), again.note && t(again.note), fee].filter(Boolean).join(' ');
}

interface HeldPayment {
  order: SaleQuote;
  decide: (yes: boolean) => void;
  rest: Promise<string>;
}

export interface ReviewedPayment {
  // The payment that was prepared again and waits for the customer's confirmation; nothing of it is signed.
  again?: PreparedAgain;
  // Pays `order` with `send` (sendTransaction with the review). Undefined: the payment had to be prepared again and is
  // shown (`again`); the next pay() of the same sale confirms exactly it. Another sale gives it up and starts anew.
  pay: (order: SaleQuote, send: (review: FeeReview) => Promise<string>) => Promise<string | undefined>;
  // Gives up the payment that waits: it is released unsigned.
  drop: () => void;
  // A payment that ended outside of pay() (Try again of a kept one): the next one is shown before it is signed too.
  noteEnded: (error: unknown) => void;
}

// Whether two quotes are the same sale to the customer. The order's id is not compared: every question for the newest
// quote can answer a new one, and the DFX API settles the payment by its newest quote.
function sameSale(a: SaleQuote, b: SaleQuote): boolean {
  const [account, other] = [a.beneficiary?.iban, b.beneficiary?.iban];
  return (
    a.asset.id === b.asset.id &&
    a.asset.blockchain === b.asset.blockchain &&
    a.depositAddress === b.depositAddress &&
    a.amount === b.amount &&
    a.estimatedAmount === b.estimatedAmount &&
    a.currency.name === b.currency.name &&
    (account === undefined || other === undefined ? account === other : sameIban(account, other))
  );
}

// The Bitcoin payment of a sale, on every sale page: once its prepared payment ended (prepareEnded), nothing that is
// prepared after it is signed before the customer saw its fee and confirmed it. No clock ends the wait; whether the
// shown payment can still be sent is wallet-api's answer after the confirmation.
export function useReviewedPayment(): ReviewedPayment {
  const [again, setAgain] = useState<PreparedAgain>();
  const held = useRef<HeldPayment | undefined>(undefined);
  const memory = useRef<{ ended?: EndedPayment }>({});
  const gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      held.current?.decide(false);
      held.current = undefined;
    };
  }, []);

  function release(yes: boolean): HeldPayment | undefined {
    const waiting = held.current;
    held.current = undefined;
    setAgain(undefined);
    waiting?.decide(yes);
    return waiting;
  }

  async function pay(order: SaleQuote, send: (review: FeeReview) => Promise<string>): Promise<string | undefined> {
    if (held.current && sameSale(held.current.order, order)) return release(true)?.rest;
    release(false);
    return new Promise<string | undefined>((resolve, reject) => {
      const rest: Promise<string> = Promise.resolve().then(() =>
        send({
          memory: memory.current,
          confirm: (prepared) =>
            new Promise<boolean>((decide) => {
              // The page is gone: nobody can confirm, so nothing is signed.
              if (gone.current) return decide(false);
              held.current = { order, decide, rest };
              setAgain(prepared);
              resolve(undefined);
            }),
        }),
      );
      // After a review was shown this answers nobody any more: the confirming pay() waits for `rest` itself.
      rest.then(resolve, reject);
    });
  }

  function noteEnded(error: unknown): void {
    if (prepareEnded(error)) memory.current.ended = { note: endedNote(error) };
  }

  return { again, pay, drop: () => void release(false), noteEnded };
}
