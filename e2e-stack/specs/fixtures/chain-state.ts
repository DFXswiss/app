/**
 * The form of the state dump of the payment chain's cases (fixtures/payment-chain.ts, dumpBuyChainState and
 * dumpSellChainState): what a wait after the external payment prints when it times out, so a failed run names the step
 * the transaction stopped at from its own job log. This file only shapes and redacts what the dump read; it reads
 * nothing itself and needs no stack, so chain-state.unit.spec.ts tests it with the light checks.
 *
 * What is printed: rows of the synthetic data of the case on db-payments (status, check, amount, date, id and hash
 * columns) and reads of bitcoind-payments. Never printed: a container log, an environment value, a token or a key. The
 * dump selects no column that could hold one (names, IBANs of the customer, addresses, signed transactions); the free
 * text it does select (an error of a payout order or a bank transmission) passes redactFreeText, the AML comments pass
 * amlCodes, and every string of the dump passes the secret patterns once more before it is printed.
 */

/** The sections of one dump: the name of a read and what it gave (rows, a node answer or the read's own error). */
export type DumpSections = Record<string, unknown>;

/** The longest free text a dump keeps of one field. */
export const FREE_TEXT_LIMIT = 300;

/** The longest short form the error message of the timed-out wait carries; the whole dump is attached and printed. */
export const SHORT_DUMP_LIMIT = 4000;

/** Patterns of secrets: replaced in every string of a dump, whatever column or answer it came from. */
const SECRET_PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]+-----[\s\S]*?(?:-----END [A-Z ]+-----|$)/g, '[pem]'],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, '$1 [hidden]'],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[jwt]'],
  [
    /\b(password|passwd|pwd|secret|token|api[_-]?key|private[_-]?key|rpcauth|rpcpassword)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi,
    '$1$2[hidden]',
  ],
  [/\b[xtyzuv]prv[1-9A-HJ-NP-Za-km-z]{20,}/g, '[xprv]'],
  [/:\/\/[^/\s:@]+:[^/\s@]+@/g, '://[hidden]@'],
];

/** Patterns of personal data in free text: an IBAN. */
const PERSONAL_PATTERNS: [RegExp, string][] = [[/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/g, '[iban]']];

/** `text` without anything that matches a secret pattern. */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

/**
 * A free-text field of a row (an error of a payout order or a bank transmission) as a dump keeps it: secrets and IBANs
 * replaced, whitespace collapsed, at most FREE_TEXT_LIMIT characters. Null for an empty field.
 */
export function redactFreeText(text: unknown): string | null {
  if (text === null || text === undefined) return null;
  const withoutPersonalData = PERSONAL_PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    redactSecrets(String(text)),
  );
  const redacted = withoutPersonalData.replace(/\s+/g, ' ').trim();
  if (redacted === '') return null;
  return redacted.length > FREE_TEXT_LIMIT ? `${redacted.slice(0, FREE_TEXT_LIMIT)}…` : redacted;
}

/**
 * The AML codes of a comment (buy_crypto.comment, buy_fiat.comment, transaction_aml_check.comment): the automatic check
 * joins the names of its AmlError values there. Only words of such a name are kept (a letter, then letters, digits or
 * `_`), each once, so a note that is not a list of codes gives no sentence away.
 */
export function amlCodes(text: unknown): string[] {
  if (text === null || text === undefined) return [];
  const codes = String(text)
    .split(/[;,|\s]+/)
    .filter((word) => /^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(word));
  return [...new Set(codes)];
}

/** Bigints as text and every string without secrets (dates are ISO text already, through their toJSON). */
function dumpReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return redactSecrets(value);
  return value;
}

/**
 * The dump of `label` in its two forms: `full`, the whole dump as indented JSON (attached to the test and printed), and
 * `short`, one line for the error message of the wait, at most SHORT_DUMP_LIMIT characters.
 */
export function formatChainStateDump(label: string, sections: DumpSections): { full: string; short: string } {
  const dump = { dump: label, ...sections };
  const full = JSON.stringify(dump, dumpReplacer, 2);
  const line = JSON.stringify(dump, dumpReplacer);
  const short =
    line.length > SHORT_DUMP_LIMIT
      ? `${line.slice(0, SHORT_DUMP_LIMIT)}… (cut; the whole dump is the attachment "${label}" and the test's output)`
      : line;
  return { full, short };
}

/** The message of an error a read of the dump threw, without secrets, for its section. */
export function dumpErrorText(error: unknown): string {
  return redactFreeText(error instanceof Error ? error.message : String(error)) ?? 'unknown error';
}
