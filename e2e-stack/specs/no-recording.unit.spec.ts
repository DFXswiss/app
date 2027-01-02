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
import {
  namesSecret,
  recordsSecret,
  reportable,
  tellsSecret,
  withoutPrivateKeys,
  wordsIn,
} from './fixtures/no-recording';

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

  test('the text of a whole page is found in each form that reads it', () => {
    const using = (read: string) => `const words = await recoveryWords(page);\n${read}`;
    for (const read of [
      "const text = await page.locator('body').innerText();",
      'const text = await page.locator("body").textContent();',
      "const text = await page.innerText('body');",
      "const text = await page.innerText('body').catch(() => '');",
      'const text = await page.textContent("body", { timeout: 1000 });',
      'const text = await frame.innerText(`body`);',
    ]) {
      expect(tellsSecret(using(read)), read).toBe(true);
      expect(tellsSecret(read), read).toBe(false);
    }
    // The text of a named part of the page is none of a whole page.
    for (const read of [
      'const text = await page.innerText(\'[role="alert"]\');',
      "const texts = await page.getByRole('button').allInnerTexts();",
      'const text = await page.locator(\'body [role="status"]\').innerText();',
    ]) {
      expect(tellsSecret(using(read)), read).toBe(false);
    }
  });

  test('a check whose failure prints a secret is found in a file that uses such secrets', () => {
    const using = (check: string) => `const key = randomRegtestWif();\n${check}`;
    for (const check of [
      'expect(sent.filter((request) => request.includes(mnemonic))).toEqual([]);',
      'expect(\n  sent.filter((request) => carries(request, key.wif)),\n).toEqual([]);',
      'expect(ciphertext).not.toContain(key.wif);',
      "expect(await wordsWithPassword(page, 'wrong')).toBeUndefined();",
      "expect(await storedName(stored.id)).toBe('Shop till');",
      'expect(await accountWallets(walletAccountId)).toEqual([]);',
      "expect(await page.evaluate(() => window.localStorage.getItem('dfx.wallet.labels.v1'))).toBeNull();",
    ]) {
      expect(tellsSecret(using(check)), check).toBe(true);
      expect(tellsSecret(check), check).toBe(false);
    }
    for (const check of [
      'expectNotSent(sent, [mnemonic]);',
      'expect(sent.filter((request) => request.includes(path))).toEqual([]);',
      "expect(ciphertext.includes(key.wif), 'the ciphertext holds the key').toBe(false);",
      'expect(await walletAddresses(stored.id)).toContain(key.address);',
      'expect((await accountWallets(walletAccountId)).length).toBe(0);',
      "expect((await storedName(stored.id)) === 'Shop till').toBe(true);",
    ]) {
      expect(tellsSecret(using(check)), check).toBe(false);
    }
  });

  test('a shown word is found by itself, whatever separates it, and not as a part of another word', () => {
    const words = ['abandon', 'art', 'zoo'];
    for (const text of ['abandon art zoo', 'ABANDON_ART_ZOO', '/abandon/art/zoo', 'abandon-art.zoo']) {
      expect(wordsIn(text, words)).toEqual(words);
    }
    expect(wordsIn('/v1/wallet/start?cart=zoom', words)).toEqual([]);
  });

  test('a text with shown words in it is left out of the report, however they are joined', () => {
    const words = ['abandon', 'art', 'zoo'];
    for (const text of [
      'art',
      '/v1/abandon_art_zoo',
      'wss://example.org/abandon%20art%20zoo',
      '%E0%A4%A/abandon',
      'abandonArtZoo',
      'abandon1art2zoo',
      'x%5Fabandon%5Fart',
    ]) {
      expect(reportable(text, words)).toMatch(/^\[left out, /);
    }
    for (const text of ['/v1/wallet/start', 'session_id', '%E0%A4%A']) expect(reportable(text, words)).toBe(text);
  });

  test('a stored descriptor keeps its public keys and loses its private ones', () => {
    const body = '1A2b3C4d5E'.repeat(10);
    expect(withoutPrivateKeys(`wpkh([00000000/84h/1h/0h]tprv${body}/0/*)#abcd`)).toBe(
      'wpkh([00000000/84h/1h/0h][private key]/0/*)#abcd',
    );
    expect(withoutPrivateKeys(`wpkh(c${body.slice(0, 51)})`)).toBe('wpkh([private key])');
    const watchOnly = `wpkh([00000000/84h/1h/0h]tpub${body}/0/*)#abcd`;
    expect(withoutPrivateKeys(watchOnly)).toBe(watchOnly);
  });

  test('the harness writes no page snapshot of a failure', () => {
    expect(process.env.PLAYWRIGHT_NO_COPY_PROMPT).toBe('1');
  });
});
