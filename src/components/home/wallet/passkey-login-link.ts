import { linkDfxAccountAtLogin, type BusinessHistoryClient } from './passkey-business';
import type { PasskeyDfxAccount } from './passkey-dfx-account';
import type { ShownFiatBalances } from './passkey-fiat-balances';
import type { OpenPasskey } from './passkey-session';

// The wallet session (its wallet-api token) whose DFX link answered active at a DFX login of the wallet, until a desk of
// that session has seen its cash balances once more (#2149). It lives outside the desk: the DFX sign-in remounts the
// desk, whose new first load reads the balances before the link is stored, and the link answers to the screen that
// started the sign-in, which is gone by then.
let fiatAfterLink: string | undefined;
let fiatAfterLinkVersion = 0;
const fiatAfterLinkListeners = new Set<() => void>();

function markFiatAfterLink(walletSession: string): void {
  fiatAfterLink = walletSession;
  fiatAfterLinkVersion += 1;
  fiatAfterLinkListeners.forEach((listener) => listener());
}

export function subscribeFiatAfterLink(listener: () => void): () => void {
  fiatAfterLinkListeners.add(listener);
  return () => fiatAfterLinkListeners.delete(listener);
}

export function fiatAfterLinkSnapshot(): number {
  return fiatAfterLinkVersion;
}

// The open session whose balances read wallet-api once more after the link, read when the effect runs: only while they
// say the account is not linked. The mark ends with that read, with any other answer of the balances, with a config
// answer that does not offer them (`off`), with another open session and with none (a wallet locked meanwhile, so no read
// carries the token of a session that ended); while the balances still load (or the section waits for its config
// answer) it stays for their answer.
export function takeFiatAfterLink(
  session: OpenPasskey | undefined,
  shown: ShownFiatBalances,
  off: boolean,
): OpenPasskey | undefined {
  if (fiatAfterLink === undefined) return undefined;
  if (session === undefined || session.token !== fiatAfterLink || off) {
    fiatAfterLink = undefined;
    return undefined;
  }
  if (shown === undefined) return undefined;
  fiatAfterLink = undefined;
  return typeof shown === 'object' && shown.state === 'notLinked' ? session : undefined;
}

// The history grant at a DFX login of the wallet, called right after `connect` by both of them, the desk (openDfx) and
// /login/passkey (passkey-login-account.tsx), once (only while wallet-api has no link of this wallet): no second login
// and no screen of its own. It holds nothing up; a failure leaves the history without the DFX account, and the next DFX
// login tries again. The grant is bound to the DFX session this login opened and the link to this wallet session, so a
// later login of another wallet or account neither joins nor redirects it. Once the link answers active, the cash
// balances that said not linked read wallet-api again (fiatAfterLink).
export function linkAfterDfxLogin(
  dfxAccount: Pick<PasskeyDfxAccount, 'sessionHistoryGrant'>,
  client: BusinessHistoryClient | undefined,
  walletSession: string,
): void {
  const grant = dfxAccount.sessionHistoryGrant();
  if (!grant) return;
  linkDfxAccountAtLogin(client, grant, walletSession)
    .then((state) => {
      if (state === 'active') markFiatAfterLink(walletSession);
    })
    .catch(() => undefined);
}
