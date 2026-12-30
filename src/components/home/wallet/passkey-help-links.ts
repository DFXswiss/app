// Languages of docs.dfx.swiss; every other app language opens the English page.
const DOCS_LANGUAGES = ['de', 'en', 'fr', 'it'];

// The public guide "Open your DFX wallet in another app" (DFXswiss/docs, measure M-04): how to open the wallet with the
// 12 words in a standard Bitcoin wallet, without DFX. It does not explain the loss cases (device, iCloud or Google
// account, deleted passkey); that help is measure M-17 and does not exist yet.
export function passkeyExitGuideUrl(languageSymbol?: string): string {
  return `https://docs.dfx.swiss/${docsLanguage(languageSymbol)}/wallet-exit.html`;
}

// The DFX FAQ on docs.dfx.swiss, the first answer of the app's support page (support.screen.tsx) to a question. The
// wallet links it from the FAQ row of its settings (switch walletSettingsGroups without walletSupport) and from its
// support list /wallet/support (switch walletSupport, support-overview.tsx); the wallet's tickets live on its own
// support pages, and the support pages of the main app are never linked (owner decision of 2026-12-10,
// wallet-no-main-app-links.test.ts).
export function passkeySupportUrl(languageSymbol?: string): string {
  return `https://docs.dfx.swiss/${docsLanguage(languageSymbol)}/faq.html`;
}

function docsLanguage(languageSymbol?: string): string {
  const language = languageSymbol?.toLowerCase();
  return language !== undefined && DOCS_LANGUAGES.includes(language) ? language : 'en';
}
