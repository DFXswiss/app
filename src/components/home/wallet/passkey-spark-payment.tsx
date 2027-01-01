import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';

// The steady screen of a Lightning or Spark payment (passkey-spark-send.tsx, passkey-spark-merchant.tsx and the views
// that look up a payment request): the payment keeps its place from the first known fact to the end, and only the
// place of the confirm button changes, from the progress of a waiting stage to the button and back. A fact that is not
// known yet (`null`) stands as a grey bar of the same height as its value, which never reads as a figure: it holds no
// digit and names itself as not known to a screen reader. This module shows what it is given; it computes and converts
// no amount.

// A fact of the payment that is not known yet.
export const SPARK_NOT_KNOWN = 'Not known yet';
// The second line of a waiting stage after SPARK_WAIT_LONG_MS in the same stage.
export const SPARK_WAIT_LONG = 'This is taking longer than usual.';
// Only before the user confirmed the payment: nothing of it can have left the wallet yet.
export const SPARK_WAIT_NOTHING_SENT = 'Nothing has been sent.';
export const SPARK_WAIT_LONG_MS = 10_000;

// A fact: its text, or `null` while it is not known yet.
export type SparkFact = string | null;

// Whether the stage named by `key` has lasted `ms`; false again at once when the key changes.
export function useLongWait(key: string, ms: number = SPARK_WAIT_LONG_MS): boolean {
  const [longFor, setLongFor] = useState<string>();
  useEffect(() => {
    const timer = setTimeout(() => setLongFor(key), ms);
    return () => clearTimeout(timer);
  }, [key, ms]);
  return longFor === key;
}

// The grey bar of a fact that is not known yet.
function Unknown({ className }: { className: string }): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <span
      className={`relative inline-block shrink-0 rounded-[6px] align-middle ${className}`}
      data-testid="passkey-spark-unknown"
    >
      <span className="sr-only">{translate('screens/home', SPARK_NOT_KNOWN)}</span>
    </span>
  );
}

// The rows of the payment; a row whose value is `null` shows the grey bar, at the height of a value.
export function SparkPaymentRows({ rows }: { rows: [string, SparkFact][] }): JSX.Element {
  return (
    <dl className="overflow-hidden rounded-[16px] bg-dfxGray-300">
      {rows.map(([label, value]) => (
        <div
          key={label}
          className="grid min-h-[44px] grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-t border-dfxGray-400 px-4 py-2 first:border-t-0"
        >
          <dt className="text-base text-dfxBlue-400">{label}</dt>
          <dd className="min-w-0 break-words text-right text-base font-semibold text-dfxBlue-800">
            {value === null ? <Unknown className="h-4 w-24 bg-dfxGray-400" /> : value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// The headline of the payment, its total, or the bar while it is not known yet; `undefined` shows none. The box is one
// line of the total high plus its padding in both cases, so the rows below keep their place when the total arrives.
export function SparkPaymentHeadline({ text }: { text: SparkFact | undefined }): JSX.Element | null {
  if (text === undefined) return null;
  return (
    <p
      className="flex min-h-[calc(1.1em+0.5rem)] items-center justify-center pt-2 text-center text-[32px] font-bold leading-[1.1] tabular-nums text-dfxBlue-800"
      data-testid="passkey-spark-payment-total"
    >
      {text === null ? <Unknown className="h-[28px] w-40 bg-dfxGray-300" /> : text}
    </p>
  );
}

// The receiver a scan to pay names (the description the device found bound to the invoice), or the bar while the
// invoice is not checked yet.
export function SparkPaymentTitle({ text }: { text: SparkFact }): JSX.Element {
  return (
    <h2
      className="flex min-h-[1.2em] items-center justify-center text-center text-[24px] font-bold leading-[1.2] text-dfxBlue-800"
      data-testid={text === null ? 'passkey-spark-merchant-unknown' : 'passkey-spark-merchant'}
    >
      {text === null ? <Unknown className="h-[22px] w-48 bg-dfxGray-300" /> : text}
    </h2>
  );
}

// What the wallet says after a tap at the end of a long payment scrolls into view when it appears (as a ref) or grows,
// so no sentence and no button of it stays below the edge of the screen. What is in view already does not move.
export function showWhole(node: HTMLElement | null): void {
  node?.scrollIntoView?.({ block: 'nearest' });
}

// The progress of a waiting stage, in the place of the confirm button: a spinner and the stage's text, announced as a
// status. After SPARK_WAIT_LONG_MS in the same stage a second line says that it takes longer than usual, and, only
// while the user has not confirmed the payment (`nothingSent`), that nothing has been sent.
export interface SparkProgressProps {
  text: string;
  // The values of the text's placeholders, such as the receiver of a scan to pay.
  values?: Record<string, string | number>;
  testId: string;
  nothingSent: boolean;
}

export function SparkProgress({ text, values, testId, nothingSent }: SparkProgressProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, keyValues?: Record<string, string | number>) => translate('screens/home', key, keyValues);
  const long = useLongWait(`${testId}|${text}`);
  const box = useRef<HTMLDivElement>(null);
  // The whole box, also when a longer text or the second line made it grow: a line that just fits the screen would not
  // scroll, and the lower edge of its box would stay cut off.
  useLayoutEffect(() => showWhole(box.current), [long, text]);
  return (
    <div
      ref={box}
      className="flex min-h-[52px] w-full scroll-mb-4 items-center justify-center gap-3 rounded-[12px] border border-dfxGray-400 bg-white px-4 py-2"
      data-testid="passkey-spark-progress"
    >
      <svg
        viewBox="0 0 24 24"
        className="h-5 w-5 shrink-0 animate-spin text-dfxBlue-800 motion-reduce:animate-none"
        aria-hidden="true"
        focusable="false"
        fill="none"
        strokeWidth="2.5"
        data-testid="passkey-spark-spinner"
      >
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" />
        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeLinecap="round" />
      </svg>
      <div role="status" className="grid min-w-0 gap-0.5 text-left" data-testid={testId}>
        <span className="text-base font-semibold leading-[1.5] text-dfxBlue-800">{t(text, values)}</span>
        {long ? (
          <span className="text-sm leading-[1.43] text-dfxGray-800" data-testid="passkey-spark-progress-long">
            {nothingSent ? `${t(SPARK_WAIT_LONG)} ${t(SPARK_WAIT_NOTHING_SENT)}` : t(SPARK_WAIT_LONG)}
          </span>
        ) : null}
      </div>
    </div>
  );
}
