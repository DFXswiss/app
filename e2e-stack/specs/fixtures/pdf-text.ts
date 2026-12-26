import { inflateSync } from 'node:zlib';

/**
 * The texts a PDF draws, in drawing order, for the receipts of wallet-api (pdf-lib with the standard fonts, Windows-1252
 * text). It reads every content stream (Flate-compressed or not) and takes the string operand of each text-showing
 * operator (`Tj`, and the strings of `TJ`), hex (`<...>`) or literal (`(...)`). It is no general PDF parser: it reads
 * what wallet-api's renderer writes, so a test can check what a receipt says without a library of its own.
 */
export function pdfTexts(pdf: Buffer): string[] {
  const raw = pdf.toString('latin1');
  const texts: string[] = [];
  const streams = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = streams.exec(raw)) !== null) {
    const start = match.index + match[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    const header = raw.slice(Math.max(0, raw.lastIndexOf('<<', match.index)), match.index);
    let body = pdf.subarray(start, end);
    if (/\/FlateDecode/.test(header)) {
      try {
        body = inflateSync(body);
      } catch {
        // An image or a font program is no content stream: it does not draw text.
        continue;
      }
    }
    texts.push(...streamTexts(body.toString('latin1')));
    streams.lastIndex = end;
  }
  return texts;
}

/** Every text a receipt draws, joined with line breaks: for `toContain` on a phrase. */
export function pdfText(pdf: Buffer): string {
  return pdfTexts(pdf).join('\n');
}

/**
 * A text-showing operator: `<hex> Tj` or `(literal) Tj` (group 1), or the array of `TJ` (group 2) with its strings and
 * its kerning numbers. A number takes every form of ISO 32000-1, 7.3.3 (a sign, digits with or without a dot and
 * further digits, or a leading dot: `34.5 -3.62 +123.6 4. -.002`) and is read in exactly one way
 * (`[+-]?(?:\d+(?:\.\d*)?|\.\d+)`, and no digit or dot may follow it), so the repeated group cannot split a run of
 * digits and dots in many ways: a malformed array such as `[` with many dots fails in linear time instead of
 * backtracking exponentially (pdf-text.unit.spec.ts).
 */
const TEXT_SHOWING =
  /(<[0-9A-Fa-f\s]*>|\((?:\\.|[^\\)])*\))\s*Tj|\[((?:\s*(?:<[0-9A-Fa-f\s]*>|\((?:\\.|[^\\)])*\)|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?![\d.])))*)\s*\]\s*TJ/g;

/** The texts one content stream draws, in drawing order. Exported for its unit test (pdf-text.unit.spec.ts). */
export function streamTexts(content: string): string[] {
  const texts: string[] = [];
  const shown = new RegExp(TEXT_SHOWING.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = shown.exec(content)) !== null) {
    if (match[1] !== undefined) {
      texts.push(decodeString(match[1]));
    } else {
      const parts = match[2].match(/<[0-9A-Fa-f\s]*>|\((?:\\.|[^\\)])*\)/g) ?? [];
      texts.push(parts.map(decodeString).join(''));
    }
  }
  return texts;
}

const WINDOWS_1252 = new TextDecoder('windows-1252');

function decodeString(operand: string): string {
  if (operand.startsWith('<')) {
    const hex = operand.slice(1, -1).replace(/\s/g, '');
    return WINDOWS_1252.decode(Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex'));
  }
  const inner = operand.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i += 1) {
    const char = inner[i];
    if (char !== '\\') {
      bytes.push(char.charCodeAt(0) & 0xff);
      continue;
    }
    const next = inner[(i += 1)];
    const escapes: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 };
    if (next in escapes) bytes.push(escapes[next]);
    else if (/[0-7]/.test(next)) {
      const octal = inner.slice(i, i + 3).match(/^[0-7]{1,3}/)?.[0] ?? next;
      bytes.push(parseInt(octal, 8));
      i += octal.length - 1;
    }
  }
  return WINDOWS_1252.decode(Buffer.from(bytes));
}
