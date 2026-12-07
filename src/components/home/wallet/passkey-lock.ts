import { clearChartCache } from './passkey-chart';
import { getOpenPasskey, setOpenPasskey } from './passkey-session';

// Locks the passkey wallet of this tab: wipes its key ring and drops the session and the cached chart, the
// way "Use another passkey" does. A DFX logout calls it (WalletContextProvider), so Back after a logout
// cannot show an unlocked desk or sign a payment without the passkey.
export function lockOpenPasskey(): void {
  getOpenPasskey()?.keys?.wipe();
  // Opened imported seeds and the passkey's slot key go too (M-03 part B).
  getOpenPasskey()?.imports?.wipe();
  clearChartCache();
  setOpenPasskey(undefined);
}
