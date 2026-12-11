import { clearChartCache } from './passkey-chart';
import { clearPortfolioCache } from './passkey-portfolio';
import { getOpenPasskey, setOpenPasskey } from './passkey-session';

// Locks the passkey wallet of this tab: wipes its key ring, drops the data key of a password wallet, and drops the
// session and the cached chart and portfolio, the way "Use another passkey" does. A DFX logout calls it
// (WalletContextProvider), so Back after a logout cannot show an unlocked desk or sign a payment without the passkey.
export function lockOpenPasskey(): void {
  const open = getOpenPasskey();
  open?.keys?.wipe();
  open?.wallets?.wipe();
  open?.password?.lock();
  // Opened imported seeds and the passkey's slot key go too (M-03 part B).
  open?.imports?.wipe();
  clearChartCache();
  clearPortfolioCache();
  setOpenPasskey(undefined);
}
