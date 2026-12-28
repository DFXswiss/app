/**
 * Unit test of the PDF text reader of the full-stack harness (fixtures/pdf-text.ts), which the receipt cases of
 * passkey-business-history.spec.ts and passkey-business-history-cases.spec.ts use. It needs no stack, no browser and no
 * page, so it runs in the project `coverage-gate` with the light checks (playwright.config.ts) as well as in a full run.
 *
 * Covered: the operator wallet-api's renderer writes (pdf-lib's drawText with a standard font: `<hex> Tj` only), the
 * forms the reader also accepts though the renderer does not write them (`(literal) Tj` with its escapes, and the `TJ`
 * array with kerning numbers in every form ISO 32000-1, 7.3.3 gives a number: whole, decimal, negative, plus-signed,
 * leading dot, trailing dot, and an array of numbers only), a Flate-compressed content stream, and that a malformed
 * array (`[` followed by many dots, or by many digit-and-dot runs), which the earlier number pattern `-?[\d.]+` matched
 * in exponentially many ways, ends and reads nothing (no test judges a time; a run-away parse ends at the test timeout).
 */

import { test, expect } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { pdfText, pdfTexts, streamTexts } from './fixtures/pdf-text';

/** A PDF with one content stream holding `content`, compressed with Flate when `flate` is set. */
function pdfWith(content: string, flate = false): Buffer {
  const body = flate ? deflateSync(Buffer.from(content, 'latin1')) : Buffer.from(content, 'latin1');
  const header = `%PDF-1.7\n1 0 obj\n<< /Length ${body.length}${flate ? ' /Filter /FlateDecode' : ''} >>\nstream\n`;
  return Buffer.concat([Buffer.from(header, 'latin1'), body, Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')]);
}

test.describe('PDF text reader', () => {
  test('reads Tj with hex and literal strings and TJ with every kind of kerning number', () => {
    const content = [
      'BT /F1 12 Tf 50 700 Td',
      '<52656365697074> Tj',
      '(Amount \\(CHF\\): 12\\05650) Tj',
      '[(Tot) -250 (al) 12.5 (:) -.5 4. ( 1) +17 <30> -1000.25 (0)] TJ',
      '[ (Spaced) ] TJ',
      '[ -250 ] TJ',
      'ET',
    ].join('\n');
    expect(streamTexts(content)).toEqual(['Receipt', 'Amount (CHF): 12.50', 'Total: 100', 'Spaced', '']);
  });

  test('reads the texts of a plain and of a Flate-compressed content stream', () => {
    const content = 'BT <446174653A> Tj [(2026)-120(-12-16)] TJ ET';
    expect(pdfTexts(pdfWith(content))).toEqual(['Date:', '2026-12-16']);
    expect(pdfText(pdfWith(content, true))).toBe('Date:\n2026-12-16');
  });

  test('a malformed TJ array of many dots or digit-and-dot runs ends at once and reads nothing', () => {
    for (const malformed of [`[${'.'.repeat(50_000)}`, `[${'1.'.repeat(25_000)}`, `[(a)${' 1.1'.repeat(10_000)}.`]) {
      const started = performance.now();
      expect(streamTexts(malformed)).toEqual([]);
      expect(performance.now() - started, `the time for ${malformed.slice(0, 12)}…`).toBeLessThan(1_000);
    }
  });
});
