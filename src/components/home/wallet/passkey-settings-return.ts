// Hardware wallets are a screen of their own (HardwareWalletScreen), so their Back cannot open the settings of the wallet
// home itself: it leaves this request, which the wallet home takes once when it shows again (glass design). It lives in
// the memory of the page only.
let asked = false;

export function askSettings(): void {
  asked = true;
}

export function takeSettingsAsk(): boolean {
  const was = asked;
  asked = false;
  return was;
}
