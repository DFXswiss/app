import { expect, type Locator } from '@playwright/test';

/**
 * For a spec file that shows, reads or types recovery words or a private key: a failure keeps no trace, screenshot or
 * video, which would hold the secret in the report. Say `test.use(NO_RECORDING)` at the top level of the file (the
 * options belong to the worker). The page snapshot of a failure is off for the whole harness (playwright.config.ts).
 * The report also names every step with the locator and the text of `fill`, also of a test that passed: type a secret with
 * fillSecret and click a recovery word with clickAt. The message of an `expect` is the title of a step too, and a failure
 * prints the value `expect` got: say how many words or requests were found, never which. no-recording.unit.spec.ts finds
 * the usual forms, by the names of the helpers and of the values: a spec file that uses such a secret without
 * NO_RECORDING, gives one to `fill`, writes one into a text, gives `expect` a value that holds one or logs the text of a
 * whole page.
 */
export const NO_RECORDING = { trace: 'off', screenshot: 'off', video: 'off' } as const;

/** The helpers that show, read, type or make recovery words or a private key (fixtures/passkey-wallet.ts, further-wallets.ts, bip84.ts). */
const SECRET_HELPERS =
  /\b(?:shownWords|recoveryWords|mnemonicOf|randomMnemonic|randomRegtestWif|regtestAccount[TV]prv|enterWallet|enterRefused|fillSecret)\b/;

/** A `fill` whose text is named like a secret, for example `fill(input.words)` or `fill(key.wif)`. */
const SECRET_FILL = /\.fill\([^;\n]*\b(?:words|mnemonic|wif|[tv]prv|secret|passphrase|privateKey(?:Hex)?)\);/;

/**
 * A secret, a word or a part of one, inside a template text, for example the message of an `expect`: `holds "${word}"`
 * or `carried ${secret.slice(0, 6)}`.
 */
const SECRET_IN_TEXT =
  /\$\{(?:\w+\.)*(?:words?!?|plain|mnemonic|wif|secret|privateKey(?:Hex)?)(?:\.(?:slice|substring|split|at|charAt)\([^}]*)?\}/;

/**
 * A check whose failure prints a secret: the list of the requests that carry one, a text that must not contain one,
 * the words a helper read, or the names and wallets that were stored. Compare first and give `expect` the number or the
 * boolean.
 */
const SECRET_IN_CHECK = [
  /\bexpect\(\s*\w+\.filter\([^;]*?(?:\bcarries\(|\.includes\((?:\w+\.)*(?:words?!?|mnemonic|wif|[tv]prv|secret|privateKey(?:Hex)?)\))/,
  /\.toContain\((?:\w+\.)*(?:words?!?|mnemonic|wif|[tv]prv|secret|privateKey(?:Hex)?)\)/,
  /\bexpect\(\s*await (?:wordsWithPassword|shownWords|recoveryWords|mnemonicOf)\(/,
  // What was stored: a secret typed by mistake could be the name or stand in the descriptor of a wallet.
  /\bexpect\(\s*await (?:storedName|deviceWalletData|accountWallets)\(/,
  /\bexpect\(\s*await page\.evaluate\(\(\) => window\.localStorage\.getItem\('dfx\.wallet\.labels\.v1'\)\)/,
];

/**
 * The text of a whole page, for example for the log of a failure: read from the locator of the body, or by the page's
 * own `innerText('body')` or `textContent('body')`, with any kind of quotes.
 */
const PAGE_TEXT =
  /\.locator\(\s*(['"`])body\1\s*\)\s*\.(?:innerText|textContent)\(|\.(?:innerText|textContent)\(\s*(['"`])body\2\s*[,)]/;

/** Whether the source of a spec file uses recovery words or a private key without NO_RECORDING at its top level. */
export function recordsSecret(source: string): boolean {
  return SECRET_HELPERS.test(source) && !/^test\.use\(NO_RECORDING\);$/m.test(source);
}

/** Whether the source of a spec file or a helper gives a secret to `fill`, which writes it into the title of the step. */
export function namesSecret(source: string): boolean {
  return SECRET_FILL.test(source);
}

/**
 * Whether the source of a spec file writes a secret into a text, or, in a file that uses such secrets, gives `expect` a
 * value that holds one or reads the text of a whole page.
 */
export function tellsSecret(source: string): boolean {
  if (SECRET_IN_TEXT.test(source)) return true;
  return SECRET_HELPERS.test(source) && [PAGE_TEXT, ...SECRET_IN_CHECK].some((pattern) => pattern.test(source));
}

const lettersOf = (text: string): string => text.toLowerCase().replace(/[^a-z]/g, '');

/** The words of `words` that stand in `text` by themselves, in any case: no letter and no digit touches them. */
export function wordsIn(text: string, words: readonly string[]): string[] {
  return words.filter((word) => new RegExp(`(?<![a-z0-9])${lettersOf(word)}(?![a-z0-9])`, 'i').test(text));
}

/**
 * `text` as the report of a failed check may name it: one that holds one of the secret `words`, also URL-encoded, or two
 * that follow each other, whatever joins them, is left out.
 */
export function reportable(text: string, words: readonly string[]): string {
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    // A text that does not decode is scanned as it is.
  }
  const held = wordsIn(`${text}\n${decoded}`, words).length;
  if (held > 0) return `[left out, ${held} of the shown words in it]`;
  const letters = lettersOf(decoded);
  const joined = words.some((word, at) => at > 0 && letters.includes(lettersOf(words[at - 1]) + lettersOf(word)));
  return joined ? '[left out, shown words joined in it]' : text;
}

/** An extended private key (xprv, tprv, vprv, …) or a WIF of Bitcoin's mainnet or a test network. */
const PRIVATE_KEY = /\b(?:[a-zA-Z]prv[1-9A-HJ-NP-Za-km-z]{20,}|[5KL9c][1-9A-HJ-NP-Za-km-z]{50,51})\b/g;

/** `text`, for example a stored descriptor, without the private keys in it. */
export function withoutPrivateKeys(text: string): string {
  return text.replace(PRIVATE_KEY, '[private key]');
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
