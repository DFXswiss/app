import { WALLET_PHASES, WalletLoginPhase } from './wallet-login-phase';

/**
 * The text of a timeout of a login with a named browser wallet, as a translation key with the placeholder
 * `{{wallet}}`: it says what the user still has to do in the wallet for the phase that ran out of time (#2225).
 * While the app waits for the connection or reads the wallet, the wallet may be locked, so the text asks to unlock it;
 * while it waits for a network change or a signature, the wallet is open and holds that request.
 */
export function walletTimeoutText(phase: WalletLoginPhase): string {
  switch (phase) {
    case WalletLoginPhase.DISCOVERY:
      return 'No wallet answered. Check that your wallet extension is on.';

    case WalletLoginPhase.PERMISSION:
    case WalletLoginPhase.CHAIN_READ:
      return '{{wallet}} did not answer in time. Open {{wallet}}, check that it is unlocked, then try again.';

    case WalletLoginPhase.CHAIN_SWITCH:
    case WalletLoginPhase.CHAIN_ADD:
      return '{{wallet}} did not answer in time. Open {{wallet}} and confirm or reject the network change, then try again.';

    case WalletLoginPhase.SIGNING:
      return '{{wallet}} did not answer in time. Open {{wallet}} and confirm or reject the signature request, then try again.';

    default:
      return 'DFX did not answer in time. Please try again.';
  }
}

/**
 * The text of a timeout of a login whose wallet the screen does not name (WalletConnect, hardware wallets and the other
 * wallets of ConnectBase), as a translation key: a signature that ran out of time asks for an answer to the signature
 * request, any other step of the wallet to check the wallet.
 */
export function genericWalletTimeoutText(phase: WalletLoginPhase): string {
  if (phase === WalletLoginPhase.SIGNING)
    return 'Your wallet did not answer in time. Confirm or reject the signature request in your wallet, then try again.';
  if (WALLET_PHASES.includes(phase)) return 'Your wallet did not answer in time. Check your wallet and try again.';
  return 'DFX did not answer in time. Please try again.';
}
