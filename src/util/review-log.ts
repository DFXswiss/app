// The review of a step whose result the API keeps to itself (ReviewTabConfig.readOnlyResult, the tab Steuerlicher
// Wohnsitz): its check items cannot be stored with the step, so the screen records them in the KYC log entry it writes
// after the step update, which only staff read. Never in the step comment: the API mails that to the customer on a
// rejection.

export interface ReviewLogCheck {
  label: string;
  // Ja, Nein, the chosen option of a selection, or "—" when the clerk left it open
  answer: string;
}

export interface ReviewLogRecord {
  // set when the account has another account type now than the one the declaration was made for: the checks are those
  // of the declared type
  accountTypeMismatch?: { declared: string; current: string };
  checks: ReviewLogCheck[];
  // the decision row of the tab, e.g. "Die Selbstauskunft wird:"
  decisionLabel: string;
  decision: string;
  // set when the API did not store the status the decision asked for: the status it stored, or "Unconfirmed" when the
  // stored status could not be read; the decision is then recorded as the one asked for
  storedStatus?: string;
  // the reason as the tab shows it, e.g. "TIN nicht plausibel"
  rejectionReason?: string;
  // the value the step update sent as its comment, e.g. the reason code "TinNotPlausible"
  rejectionCode?: string;
}

const CHECK_ANSWERS: Record<string, string> = { Yes: 'Ja', No: 'Nein' };

// The answer of a check item as the panel shows it.
export function reviewLogAnswer(value: string | undefined): string {
  if (!value) return '—';
  return CHECK_ANSWERS[value] ?? value;
}

// One line for the comment of the KYC log entry: a changed account type, every check with its answer, the decision and
// the rejection reason, separated by " | " so the "; " sections of the log message stay apart. A decision the API did
// not store as asked names the stored status, e.g. "Die Selbstauskunft wird: Akzeptiert (angefragt; gespeicherter
// Status: ManualReview)". A reason sent as a code other than its text names the code after the text, so the entry
// matches the stored step comment, e.g. "Ablehnungsgrund: TIN nicht plausibel (TinNotPlausible)".
export function formatReviewLogRecord(record: ReviewLogRecord): string {
  const parts = record.checks.map((check) => `${check.label}: ${check.answer}`);
  if (record.accountTypeMismatch) {
    const { declared, current } = record.accountTypeMismatch;
    parts.unshift(`Kontotyp weicht ab (Kontotyp bei Abgabe: ${declared}, Aktueller Kontotyp: ${current})`);
  }
  const stored = record.storedStatus ? ` (angefragt; gespeicherter Status: ${record.storedStatus})` : '';
  parts.push(`${record.decisionLabel} ${record.decision}${stored}`);
  if (record.rejectionReason) {
    const code =
      record.rejectionCode && record.rejectionCode !== record.rejectionReason ? ` (${record.rejectionCode})` : '';
    parts.push(`Ablehnungsgrund: ${record.rejectionReason}${code}`);
  }
  return parts.join(' | ');
}
