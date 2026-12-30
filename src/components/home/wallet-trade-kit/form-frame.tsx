import type { JSX, ReactNode } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { FitScreen } from './fit-screen';
import { RateDisclosure } from './rate-disclosure';
import { AmountCard, CardArrow, Placeholder } from './trade-parts';

interface FrameCard {
  label: string;
  labelId: string;
  // What stands under the amount in this card (the currencies, the balance), with placeholders as well.
  below?: ReactNode;
}

// The segment of the currencies before they are known: the two of the usual offer, so the card has its height already.
// The options read as not chosen (aria-pressed): the glass design sizes the options of a segment by that attribute.
export function SegmentFrame(): JSX.Element {
  return (
    <div className="wtk-seg" aria-hidden="true">
      {[0, 1].map((index) => (
        <button key={index} type="button" disabled aria-pressed="false">
          <Placeholder width="4ch" />
        </button>
      ))}
    </div>
  );
}

// Step 1 of a trade page before its values are there (the DFX sign-in runs, the assets and lists load): the form's own
// parts in their final places, every value a placeholder of the same height, so nothing moves when the form takes over.
// Nothing can be typed yet: the amount belongs to the quote (useWalletBuyQuote, useWalletSellQuote), which starts only
// over the wallet's own DFX session. `status` says to a screen reader what the page waits for; the measurement of the
// response times reads it too: a page with it still loads (e2e-stack/specs/response-times.spec.ts).
export function TradeFormFrame({
  status,
  testId,
  spend,
  receive,
  after,
  primary,
}: {
  status: string;
  testId?: string;
  spend: FrameCard;
  receive: FrameCard;
  // What closes the cards (the payout account of a sale).
  after?: ReactNode;
  // The label of the main button, busy until the offer is there.
  primary: string;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const card = ({ label, labelId, below }: FrameCard) => (
    <AmountCard label={label} labelId={labelId}>
      <div className="wtk-amount-row">
        <span className="wtk-amount">
          <Placeholder width="4ch" />
        </span>
        <span className="wtk-unit">
          <span className="wtk-unit-icon">
            <Placeholder width="100%" />
          </span>
          <Placeholder width="3ch" />
        </span>
      </div>
      {below}
    </AmountCard>
  );

  return (
    <FitScreen
      testId={testId}
      main={
        <>
          <p role="status" className="sr-only">
            {status}
          </p>
          {card(spend)}
          <CardArrow />
          {card(receive)}
          {after}
        </>
      }
      side={
        <RateDisclosure
          texts={{
            key: translate('screens/payment', 'Exchange rate'),
            details: translate('screens/payment', 'Details'),
          }}
          loading
          pending={{
            title: translate('screens/buy', 'Loading offer'),
            details: translate('screens/payment', 'Fees are shown as soon as an offer is available.'),
          }}
        />
      }
      actions={
        <button type="button" className="wtk-primary" disabled aria-busy="true">
          {primary}
        </button>
      }
    />
  );
}
