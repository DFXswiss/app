import type { JSX } from 'react';

// What the history row a transaction was opened from showed of it, translated and formatted. ConnectPasskey keeps it in
// memory only, for the page the row opened; nothing of it goes into the address, the browser history or a store.
export interface KnownTransaction {
  title: string;
  amount: string;
  // The colour of the amount as the loaded page gives it.
  tone?: 'pending' | 'in';
  // The proceeds of a sale, below its amount.
  proceeds?: string;
  status: string;
  statusTone?: 'pending' | 'failed';
  date?: string;
  // The page has a line of the state DFX reports between the status and the date.
  dfxStatus?: boolean;
  // The page has a sentence below the amount, that the network still confirms the transaction.
  note?: string;
}

// The card with the facts of a transaction in the glass design.
export const TX_CARD = 'passkey-row-card passkey-values mt-6';

const TONES = {
  pending: 'text-[#8A5A00]',
  in: 'text-dfxGreen-300',
  failed: 'text-dfxRedBlue-400',
};

// The place of a value that still loads. It is lower than its line, so the line keeps the height it has with the value.
function Bar({ width, tone = 'bg-dfxGray-400' }: { width: string; tone?: string }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-testid="passkey-tx-placeholder"
      className={`inline-block h-[0.7em] max-w-full animate-pulse rounded align-baseline ${tone} ${width}`}
    />
  );
}

// A transaction page of the glass design while its answer loads (passkey-tx-detail.tsx, passkey-business-detail.tsx):
// the amount, the status and the date where the loaded page shows them, from the history row (`known`), and placeholders
// for all it does not know. Opened by a link, everything is a placeholder. `dateLabel`: the name of the date on that
// page.
export default function PasskeyTxPending({
  known,
  dateLabel,
  t,
}: {
  known?: KnownTransaction;
  dateLabel: string;
  t: (key: string) => string;
}): JSX.Element {
  const facts: { label?: string; value?: string; tone?: 'pending' | 'failed' }[] = [
    { label: t('Status'), value: known?.status, tone: known?.statusTone },
    ...(known?.dfxStatus ? [{ label: t('DFX status') }] : []),
    { label: dateLabel, value: known?.date },
    // Which facts follow is not known: two lines without a name.
    {},
    {},
  ];
  return (
    <>
      <p role="status" className="sr-only">
        {t('Loading transaction…')}
      </p>
      <p
        data-testid="passkey-tx-pending-amount"
        className={`mt-4 break-words text-3xl font-bold ${known?.tone ? TONES[known.tone] : ''}`}
      >
        {known?.amount || <Bar width="w-48" tone="bg-dfxGray-300" />}
      </p>
      {known?.proceeds && <p className="mt-1 text-xl font-semibold">{known.proceeds}</p>}
      {known?.note && <p className="passkey-tx-note">{known.note}</p>}
      <dl aria-busy="true" data-testid="passkey-tx-pending" className={TX_CARD}>
        {facts.map((fact, index) => (
          <div key={index}>
            <dt>{fact.label ?? <Bar width="w-24" />}</dt>
            <dd className={`break-all text-right font-semibold ${fact.tone ? TONES[fact.tone] : ''}`}>
              {fact.value ?? <Bar width="w-28" />}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
