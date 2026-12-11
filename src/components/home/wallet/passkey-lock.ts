import { clearChartCache } from './passkey-chart';
import { clearPortfolioCache } from './passkey-portfolio';
import { forgetOpenPasskey } from './passkey-reload';
import { getOpenPasskey, setOpenPasskey } from './passkey-session';

// Locks the passkey wallet of this tab: wipes its key ring, drops the data key of a password wallet, and drops the
// session and the cached chart and portfolio, the way "Use another passkey" does. A DFX logout calls it
// (WalletContextProvider), so Back after a logout cannot show an unlocked desk or sign a payment without the passkey.
// It also removes what this browser kept for a reload (passkey-reload.ts) and ends that session on wallet-api, also
// when this page never opened the wallet: the next load asks for the passkey again.
export function lockOpenPasskey(): void {
  const open = getOpenPasskey();
  open?.keys?.wipe();
  open?.wallets?.wipe();
  open?.password?.lock();
  clearChartCache();
  clearPortfolioCache();
  setOpenPasskey(undefined);
  void forgetOpenPasskey();
}
