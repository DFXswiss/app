/**
 * For a spec file that shows, reads or types recovery words or a private key: a failure keeps no trace, screenshot or
 * video, which would hold the secret in the report. Say `test.use(NO_RECORDING)` at the top level of the file (the
 * options belong to the worker). The page snapshot of a failure is off for the whole harness (playwright.config.ts).
 * no-recording.unit.spec.ts finds a spec file that uses such a secret and does not say it.
 */
export const NO_RECORDING = { trace: 'off', screenshot: 'off', video: 'off' } as const;

/** The helpers that show, read, type or make recovery words or a private key (fixtures/passkey-wallet.ts, further-wallets.ts, bip84.ts). */
const SECRET_HELPERS =
  /\b(?:shownWords|recoveryWords|mnemonicOf|randomMnemonic|randomRegtestWif|regtestAccount[TV]prv|enterWallet|enterRefused)\b/;

/** Whether the source of a spec file uses recovery words or a private key without NO_RECORDING at its top level. */
export function recordsSecret(source: string): boolean {
  return SECRET_HELPERS.test(source) && !/^test\.use\(NO_RECORDING\);$/m.test(source);
}
