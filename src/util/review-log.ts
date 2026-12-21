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
  checks: ReviewLogCheck[];
  // the decision row of the tab, e.g. "Die Selbstauskunft wird:"
  decisionLabel: string;
  decision: string;
  rejectionReason?: string;
}

const CHECK_ANSWERS: Record<string, string> = { Yes: 'Ja', No: 'Nein' };

// The answer of a check item as the panel shows it.
export function reviewLogAnswer(value: string | undefined): string {
  if (!value) return '—';
  return CHECK_ANSWERS[value] ?? value;
}

// One line for the comment of the KYC log entry: every check with its answer, the decision and the rejection reason,
// separated by " | " so the "; " sections of the log message stay apart.
export function formatReviewLogRecord(record: ReviewLogRecord): string {
  const parts = record.checks.map((check) => `${check.label}: ${check.answer}`);
  parts.push(`${record.decisionLabel} ${record.decision}`);
  if (record.rejectionReason) parts.push(`Ablehnungsgrund: ${record.rejectionReason}`);
  return parts.join(' | ');
}
