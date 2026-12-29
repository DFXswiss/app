import type { JSX, PropsWithChildren, RefObject } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { addressGroups } from './passkey-bitcoin';
import { PRICES_NOT_CURRENT } from './passkey-fiat-value';
import { GlassIcon } from './passkey-glass/page-parts';

// The buttons of a review, at the lower edge of its page.
export const REVIEW_ACTIONS = 'passkey-step-actions passkey-review-actions';

// What the transaction page knows of the transaction a review is about, already formatted: shown at the top of the
// review. A sale names no recipient (passkey-sale.ts), and wallet-api names none for an incoming payment.
export interface ReviewedTx {
  amount?: string;
  // The value in the display currency, where wallet-api sent one.
  value?: string;
  // The price of `value` is not current (wallet-api's `stale`).
  stale?: boolean;
  recipient?: string;
}

// The review of a speed-up or of a cancellation as a page of its own (glass design): the bar with the way back, what the
// transaction pays to whom, and the content of the step. Its buttons (REVIEW_ACTIONS) stand at the lower edge.
export default function TxReviewPage({
  id,
  testId,
  title,
  heading,
  tx,
  onBack,
  children,
}: PropsWithChildren<{
  id: string;
  testId: string;
  title: string;
  heading: RefObject<HTMLHeadingElement | null>;
  tx: ReviewedTx;
  onBack: () => void;
}>): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <section className="passkey-review" aria-labelledby={id} data-testid={testId}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          data-glass="back"
          aria-label={translate('screens/home', 'Back')}
          className="grid h-11 w-11 shrink-0 place-items-center focus-visible:outline focus-visible:outline-2"
          onClick={onBack}
        >
          <GlassIcon path="M15 6l-6 6 6 6" className="h-[18px] w-[18px]" />
        </button>
        <h1
          id={id}
          ref={heading}
          tabIndex={-1}
          className="min-w-0 text-[20px] font-bold leading-[1.3] focus:outline-none"
        >
          {title}
        </h1>
      </div>
      {tx.amount && (
        <div className="passkey-review-sum" data-testid="passkey-review-sum">
          <p className="text-3xl font-bold">{tx.amount}</p>
          {tx.value && <p>{tx.value}</p>}
          {tx.stale && <p data-testid="passkey-review-sum-stale">{translate('screens/home', PRICES_NOT_CURRENT)}</p>}
          {tx.recipient && (
            <p className="text-sm">
              {translate('screens/home', 'Recipient')}{' '}
              <span className="font-mono">{addressGroups(tx.recipient).join(' ')}</span>
            </p>
          )}
        </div>
      )}
      {children}
    </section>
  );
}
