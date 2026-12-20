import type { BrowserContext } from '@playwright/test';

/**
 * The harness builds every app with the test switch set (src/config/features/test.json), where the switch
 * walletExpertMode is on. Its specs show the wallet as a build with the switch off has it: this sets the runtime
 * switch-off `window.__dfxWalletExpertModeOff` of passkey-network-mode.ts (`expertModeOn`), which only a development
 * build and a build of the test switch set read and which switches only off. The visual gate does the same
 * (e2e/visual/fixtures.ts); e2e/passkey-expert-mode.spec.ts and the opt-in Waystone DEV acceptance cover the switch on.
 */
export async function switchExpertModeOff(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    (window as unknown as { __dfxWalletExpertModeOff?: boolean }).__dfxWalletExpertModeOff = true;
  });
}
