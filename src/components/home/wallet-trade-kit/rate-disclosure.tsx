import { useContext, useId, useState, type JSX } from 'react';
import { GlassDesignContext } from '../wallet/passkey-glass/context';
import { GlassReveal } from '../wallet/passkey-glass/reveal';
import { ChevronDownIcon } from './trade-icons';
import { Placeholder } from './trade-parts';

// The texts of the exchange rate area, already translated.
export interface RateDisclosureTexts {
  key: string; // "Exchange rate"
  details: string; // "Details"
}

// The quote the area shows: the rate line and the lines of the details (the fees, with their total, only there).
export interface RateDisclosureQuote {
  rate: string;
  rows: { label: string; value: string; total?: boolean }[];
  // A hint under the lines, for example the Layer 2 of the asset.
  hint?: string;
  // The sentence that the rate is not guaranteed, and its short form for a dense screen.
  disclaimer: string;
  disclaimerShort: string;
}

// The exchange rate and the fees: "Exchange rate 1 BTC = … CHF / Details", no fee under the rate (owner decision of
// 2026-12-17): the fees and their total stand only in the details. Details opens in place, downwards, never as a
// sheet. While no quote is there it says so (`pending`), and its details say when the fees come.
export function RateDisclosure({
  texts,
  quote,
  pending,
  loading = false,
  testId,
}: {
  texts: RateDisclosureTexts;
  quote?: RateDisclosureQuote;
  pending: { title: string; details: string };
  // The offer is on its way: a placeholder stands for the rate, and `pending.title` says so to a screen reader.
  loading?: boolean;
  testId?: string;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  // The wallet's glass design unfolds it like every other row; elsewhere it opens at once.
  const glass = useContext(GlassDesignContext) !== null;
  const panel = (
    <div className="wtk-rate-panel" id={glass ? undefined : panelId} data-testid="wallet-trade-fees">
      {quote ? (
        <>
          <dl className="wtk-fees">
            {quote.rows.map((row) => (
              <div key={row.label} style={{ display: 'contents' }}>
                <dt className={row.total ? 'wtk-fees-total' : undefined}>{row.label}</dt>
                <dd className={row.total ? 'wtk-fees-total' : undefined}>{row.value}</dd>
              </div>
            ))}
          </dl>
          {quote.hint ? <p className="wtk-disclaimer wtk-optional">{quote.hint}</p> : null}
          <p className="wtk-disclaimer wtk-long">{quote.disclaimer}</p>
          <p className="wtk-disclaimer wtk-short">{quote.disclaimerShort}</p>
        </>
      ) : (
        <p className="wtk-disclaimer">{pending.details}</p>
      )}
    </div>
  );

  return (
    <div className="wtk-ratebox" data-testid={testId}>
      <button
        type="button"
        className="wtk-rate"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((shown) => !shown)}
      >
        <span className="wtk-rate-text">
          <span className="wtk-rate-key">{texts.key}</span>
          <span className="wtk-rate-value" data-testid="wallet-trade-rate">
            {quote ? quote.rate : loading ? <span className="sr-only">{pending.title}</span> : pending.title}
            {!quote && loading ? <Placeholder width="11ch" /> : null}
          </span>
        </span>
        <span className="wtk-rate-control">
          <span className="wtk-rate-details-text">{texts.details}</span>
          <ChevronDownIcon />
        </span>
      </button>
      {glass ? (
        <GlassReveal id={panelId} open={open} late>
          {panel}
        </GlassReveal>
      ) : open ? (
        panel
      ) : null}
    </div>
  );
}
