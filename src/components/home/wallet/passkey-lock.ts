import { clearChartCache } from './passkey-chart';
import { resetUnshownErrorCode } from './passkey-error-text';
import { clearPortfolioCache } from './passkey-portfolio';
import { forgetOpenPasskey } from './passkey-reload';
import { getOpenPasskey, setOpenPasskey } from './passkey-session';

// Locks the passkey wallet of this tab: wipes its key ring, drops the data key of a password wallet, and drops the
// session, the cached chart and portfolio and the code of the last error that showed the general sentence, the way
// "Use another passkey" does. A DFX logout calls it (WalletContextProvider), so Back after a logout cannot show an
// unlocked desk or sign a payment without the passkey, and the next wallet's diagnostic does not carry this wallet's
// error code. It also removes what this browser kept for a reload (passkey-reload.ts) and ends that session on
// wallet-api, also when this page never opened the wallet: the next load asks for the passkey again.
export function lockOpenPasskey(): void {
  const open = getOpenPasskey();
  open?.keys?.wipe();
  open?.wallets?.wipe();
  open?.password?.lock();
  // Opened imported seeds and the passkey's slot key go too (M-03 part B).
  open?.imports?.wipe();
  clearChartCache();
  clearPortfolioCache();
  resetUnshownErrorCode();
  setOpenPasskey(undefined);
  void forgetOpenPasskey();
}
