export type CsvCell = string | number | undefined | null;

export interface CsvOptions {
  delimiter?: string;
  // Quote every cell, not only those that need it.
  alwaysQuote?: boolean;
}

// Comma separated, every cell quoted: the format of the compliance list exports.
export const COMMA_QUOTED_CSV: CsvOptions = { delimiter: ',', alwaysQuote: true };

// A spreadsheet evaluates a cell that starts with one of these as a formula (tab and CR are
// stripped by some importers, which then see the character behind them; leading spaces are
// trimmed by some importers as well).
const FORMULA_START = /^\s*[=+\-@]|^[\t\r]/;
// A plain number never evaluates to anything but itself, so a negative amount stays numeric.
const PLAIN_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

// The exports write a lone dash for a missing value; on its own it is text, never a formula.
const EMPTY_PLACEHOLDER = '-';

export function neutralizeCsvFormula(value: string): string {
  if (!FORMULA_START.test(value) || PLAIN_NUMBER.test(value) || value === EMPTY_PLACEHOLDER) return value;
  return `'${value}`;
}

// The one cell escaper of every CSV export: data from customers or staff must reach the file as
// text, never as a formula, and never break out of its cell.
export function escapeCsvCell(value: string, { delimiter = ';', alwaysQuote = false }: CsvOptions = {}): string {
  const safe = neutralizeCsvFormula(value);
  if (alwaysQuote || safe.includes(delimiter) || /["\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function escapeSemicolonCsvCell(value: string): string {
  return escapeCsvCell(value);
}

export function toCsv(headers: string[], rows: CsvCell[][], options: CsvOptions = {}): string {
  const formatCell = (cell: CsvCell): string => {
    if (cell === undefined || cell === null) return options.alwaysQuote ? '""' : '';
    return escapeCsvCell(String(cell), options);
  };

  const headerLine = headers.map(formatCell).join(options.delimiter ?? ';');
  const bodyLines = rows.map((row) => row.map(formatCell).join(options.delimiter ?? ';'));
  return [headerLine, ...bodyLines].join('\n');
}

export function toSemicolonCsv(headers: string[], rows: CsvCell[][]): string {
  return toCsv(headers, rows);
}

export function downloadCsv(filename: string, csvBody: string, { bom = true }: { bom?: boolean } = {}): void {
  const blob = new Blob([bom ? `\uFEFF${csvBody}` : csvBody], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
