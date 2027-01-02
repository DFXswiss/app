// The helpers of the compliance pages that only make a text. compliance-helpers.tsx also holds components with the old
// look, so nothing of a page that is built from DESIGN.md may import it.

export function todayAsString(): string {
  return new Date().toISOString().split('T')[0];
}

export interface KycLogResult {
  table: string;
  column: string;
  value: string;
}

// What the app's own KYC log entry says of a manual AML decision: the transaction it was made on, as a customer can have
// several, then what it set, and for a reset also what it removed. Where the API stores the note (canSendAmlNote), it
// writes an entry of its own instead.
export function amlDecisionLogResults(
  tx: { table: 'buyCrypto' | 'buyFiat'; id: number; transactionId?: number; amlCheck?: string; amlReason?: string },
  decision: { amlCheck: string; amlReason?: string; priceDefinitionAllowedDate?: string },
): KycLogResult[] {
  const { table } = tx;
  const results: KycLogResult[] = [{ table, column: 'id', value: `${tx.id}` }];
  if (tx.transactionId != null) results.push({ table: 'transaction', column: 'id', value: `${tx.transactionId}` });
  results.push({ table, column: 'amlCheck', value: decision.amlCheck });
  if (decision.amlReason) results.push({ table, column: 'amlReason', value: decision.amlReason });
  if (decision.priceDefinitionAllowedDate)
    results.push({ table, column: 'priceDefinitionAllowedDate', value: decision.priceDefinitionAllowedDate });
  if (decision.amlCheck === 'Reset')
    results.push(
      { table, column: 'previousAmlCheck', value: tx.amlCheck ?? 'none' },
      { table, column: 'previousAmlReason', value: tx.amlReason ?? 'none' },
    );
  return results;
}

export function buildKycLogMessage(parts: {
  description: string;
  clerk: string;
  results: KycLogResult[];
  comment?: string;
}): string {
  const resultStr = parts.results.map((r) => `${r.table}-${r.column}-${r.value}`).join(', ');
  const sections = [`Services - ${parts.description}`, `Editor: ${parts.clerk.trim()}`, `result: ${resultStr}`];
  const comment = parts.comment?.trim();
  if (comment) sections.push(`comment: ${comment}`);
  return sections.join('; ');
}
