/**
 * Unit test of fixtures/no-recording.ts: every spec file of the test stack that shows, reads, types or makes recovery
 * words or a private key records nothing when it fails. It needs no stack, no browser and no page, so it runs in the
 * project `coverage-gate` with the light checks (playwright.config.ts). The files of specs/shared/ are not asked: their
 * wallet belongs to the worker, which `test.use` would replace, and they hide the words again before a failure is
 * recorded (shared/wallet-security.spec.ts).
 */

import { readdirSync, readFileSync } from 'fs';
import * as path from 'path';
import { test, expect } from '@playwright/test';
import { namesSecret, recordsSecret, tellsSecret } from './fixtures/no-recording';

test.describe('no recording of recovery words and keys', () => {
  test('every spec file that uses them keeps no trace, screenshot or video', () => {
    const forgetting = readdirSync(__dirname)
      .filter((file) => file.endsWith('.spec.ts') && !file.endsWith('.unit.spec.ts'))
      .filter((file) => recordsSecret(readFileSync(path.join(__dirname, file), 'utf8')));
    expect(forgetting, 'add `test.use(NO_RECORDING);` of fixtures/no-recording.ts to these files').toEqual([]);
  });

  test('a file is found by the helper it uses and not once it says NO_RECORDING at its top level', () => {
    expect(recordsSecret('const words = await recoveryWords(page);')).toBe(true);
    expect(recordsSecret('test.use(NO_RECORDING);\nconst words = await recoveryWords(page);')).toBe(false);
    expect(recordsSecret('  test.use(NO_RECORDING);\nconst key = randomRegtestWif();')).toBe(true);
    expect(recordsSecret('await openWallets(page);')).toBe(false);
  });

  test('no spec file and no helper gives such a secret to fill, which names it in the report', () => {
    const naming = [__dirname, path.join(__dirname, 'fixtures')].flatMap((directory) =>
      readdirSync(directory)
        .filter((file) => file.endsWith('.ts') && !file.endsWith('.unit.spec.ts'))
        .filter((file) => namesSecret(readFileSync(path.join(directory, file), 'utf8'))),
    );
    expect(naming, 'type the secret with `fillSecret` of fixtures/no-recording.ts in these files').toEqual([]);
  });

  test('a fill is found by the name of its text', () => {
    expect(namesSecret("await sheet.getByLabel('Recovery words').fill(input.words);")).toBe(true);
    expect(namesSecret("await sheet.getByLabel('Name').fill(randomRegtestWif().wif);")).toBe(true);
    expect(namesSecret("await fillSecret(sheet.getByLabel('Recovery words'), words);")).toBe(false);
    expect(namesSecret("await sheet.getByLabel('Recovery words').click();")).toBe(false);
    expect(namesSecret("await sheet.getByLabel('Password').fill(password);")).toBe(false);
  });

  test('no spec file and no helper writes such a secret into a message or a log', () => {
    const telling = [__dirname, path.join(__dirname, 'fixtures')].flatMap((directory) =>
      readdirSync(directory)
        .filter((file) => file.endsWith('.ts') && !file.endsWith('.unit.spec.ts') && file !== 'no-recording.ts')
        .filter((file) => tellsSecret(readFileSync(path.join(directory, file), 'utf8'))),
    );
    expect(telling, 'say how many words were found, never which, and log no text of a whole page').toEqual([]);
  });

  test('a message is found by the name of its value, a log by the page it reads', () => {
    expect(tellsSecret('expect(found, `the ciphertext holds "${word}" as plaintext`).toBe(false);')).toBe(true);
    expect(tellsSecret('expect(found, `the ciphertext holds "${plain}" as plaintext`).toBe(false);')).toBe(true);
    expect(tellsSecret('console.log(`the key ${key.wif}`);')).toBe(true);
    expect(tellsSecret('expect(found, `${words.length} words`).toBe(0);')).toBe(false);
    expect(tellsSecret('expect(found, `a request carried ${secret.slice(0, 6)}…`).toBe(0);')).toBe(true);
    expect(tellsSecret('expect(found, `requests that carried secret ${at + 1}`).toBe(0);')).toBe(false);
    const log = "const text = await page\n  .locator('body')\n  .innerText();";
    expect(tellsSecret(log)).toBe(false);
    expect(tellsSecret(`const words = await recoveryWords(page);\n${log}`)).toBe(true);
  });

  test('a check whose failure prints a secret is found in a file that uses such secrets', () => {
    const using = (check: string) => `const key = randomRegtestWif();\n${check}`;
    for (const check of [
      'expect(sent.filter((request) => request.includes(mnemonic))).toEqual([]);',
      'expect(\n  sent.filter((request) => carries(request, key.wif)),\n).toEqual([]);',
      'expect(ciphertext).not.toContain(key.wif);',
      "expect(await wordsWithPassword(page, 'wrong')).toBeUndefined();",
    ]) {
      expect(tellsSecret(using(check)), check).toBe(true);
      expect(tellsSecret(check), check).toBe(false);
    }
    for (const check of [
      'expectNotSent(sent, [mnemonic]);',
      'expect(sent.filter((request) => request.includes(path))).toEqual([]);',
      "expect(ciphertext.includes(key.wif), 'the ciphertext holds the key').toBe(false);",
      'expect(await walletAddresses(stored.id)).toContain(key.address);',
    ]) {
      expect(tellsSecret(using(check)), check).toBe(false);
    }
  });

  test('the harness writes no page snapshot of a failure', () => {
    expect(process.env.PLAYWRIGHT_NO_COPY_PROMPT).toBe('1');
  });
});
