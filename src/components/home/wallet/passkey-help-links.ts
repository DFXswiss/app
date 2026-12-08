// Languages of docs.dfx.swiss; every other app language opens the English page.
const DOCS_LANGUAGES = ['de', 'en', 'fr', 'it'];

// The public guide "Open your DFX wallet in another app" (DFXswiss/docs, measure M-04): how to open the wallet with the
// 12 words in a standard Bitcoin wallet, without DFX. It does not explain the loss cases (device, iCloud or Google
// account, deleted passkey); that help is measure M-17 and does not exist yet.
export function passkeyExitGuideUrl(languageSymbol?: string): string {
  const language = languageSymbol?.toLowerCase();
  const page = language !== undefined && DOCS_LANGUAGES.includes(language) ? language : 'en';
  return `https://docs.dfx.swiss/${page}/wallet-exit.html`;
}
