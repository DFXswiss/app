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
import { namesSecret, recordsSecret } from './fixtures/no-recording';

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

  test('the harness writes no page snapshot of a failure', () => {
    expect(process.env.PLAYWRIGHT_NO_COPY_PROMPT).toBe('1');
  });
});
