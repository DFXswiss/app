// Languages of docs.dfx.swiss; every other app language opens the English page.
const DOCS_LANGUAGES = ['de', 'en', 'fr', 'it'];

// The public guide "Open your DFX wallet in another app" (DFXswiss/docs, measure M-04): what to do with the 12 words
// when the passkey, the device or the passkey provider's account is gone. A dedicated help page for each loss case
// is measure M-17; until it exists, the welcome step links here.
export function passkeyExitGuideUrl(languageSymbol?: string): string {
  const language = languageSymbol?.toLowerCase();
  const page = language !== undefined && DOCS_LANGUAGES.includes(language) ? language : 'en';
  return `https://docs.dfx.swiss/${page}/wallet-exit.html`;
}
