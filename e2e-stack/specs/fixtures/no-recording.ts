import { expect, type Locator } from '@playwright/test';

/**
 * For a spec file that shows, reads or types recovery words or a private key: a failure keeps no trace, screenshot or
 * video, which would hold the secret in the report. Say `test.use(NO_RECORDING)` at the top level of the file (the
 * options belong to the worker). The page snapshot of a failure is off for the whole harness (playwright.config.ts).
 * The report also names every step with the locator and the text of `fill`, also of a test that passed: type a secret with
 * fillSecret and click a recovery word with clickAt. The message of an `expect` is the title of a step too: say how many
 * words were found, never which. no-recording.unit.spec.ts finds a spec file that uses such a secret without
 * NO_RECORDING, that gives one to `fill`, that writes one into a text or that logs the text of a whole page.
 */
export const NO_RECORDING = { trace: 'off', screenshot: 'off', video: 'off' } as const;

/** The helpers that show, read, type or make recovery words or a private key (fixtures/passkey-wallet.ts, further-wallets.ts, bip84.ts). */
const SECRET_HELPERS =
  /\b(?:shownWords|recoveryWords|mnemonicOf|randomMnemonic|randomRegtestWif|regtestAccount[TV]prv|enterWallet|enterRefused|fillSecret)\b/;

/** A `fill` whose text is named like a secret, for example `fill(input.words)` or `fill(key.wif)`. */
const SECRET_FILL = /\.fill\([^;\n]*\b(?:words|mnemonic|wif|[tv]prv|secret|passphrase|privateKey(?:Hex)?)\);/;

/** A secret, or a word of one, inside a template text, for example the message of an `expect`: `holds "${word}"`. */
const SECRET_IN_TEXT = /\$\{(?:\w+\.)*(?:words?!?|plain|mnemonic|wif|privateKey(?:Hex)?)\}/;

/** The text of a whole page, for example for the log of a failure. */
const PAGE_TEXT = /\.locator\(\s*'body'\s*\)\s*\.(?:innerText|textContent)\(/;

/** Whether the source of a spec file uses recovery words or a private key without NO_RECORDING at its top level. */
export function recordsSecret(source: string): boolean {
  return SECRET_HELPERS.test(source) && !/^test\.use\(NO_RECORDING\);$/m.test(source);
}

/** Whether the source of a spec file or a helper gives a secret to `fill`, which writes it into the title of the step. */
export function namesSecret(source: string): boolean {
  return SECRET_FILL.test(source);
}

/** Whether the source of a spec file writes a secret into a text, or reads the text of a whole page that can hold one. */
export function tellsSecret(source: string): boolean {
  return SECRET_IN_TEXT.test(source) || (SECRET_HELPERS.test(source) && PAGE_TEXT.test(source));
}

/**
 * `fill` for recovery words, a private key or a passphrase: the text goes into the field as an edit of the page, so the
 * report names no value.
 */
export async function fillSecret(field: Locator, secret: string): Promise<void> {
  await expect(field).toBeEditable();
  const filled = await field.evaluate((node, text) => {
    if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)) return false;
    node.focus();
    node.select();
    return document.execCommand('insertText', false, text);
  }, secret);
  if (!filled) throw new Error('The field took no text.');
}

/**
 * Clicks the button at place `at` of `buttons` by its place in the page: a click on a locator names the button, here a
 * recovery word, in the title and the log of the step.
 */
export async function clickAt(buttons: Locator, at: number): Promise<void> {
  const clicked = await buttons.evaluateAll((nodes, place) => {
    const button = nodes.at(place);
    if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
    button.click();
    return true;
  }, at);
  if (!clicked) throw new Error('There is no enabled button at this place.');
}
