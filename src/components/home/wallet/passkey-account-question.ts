import type { KeyRing } from '@dfx.swiss/wallet';
import type { DfxOpenAccount, PasskeyDfxAccount } from './passkey-dfx-account';

// What the wallet asks before its DFX sign-in, the same for the desk and /login/passkey (SEC-275).
export interface AccountQuestion {
  // The sign-in would replace the open session of another account; the answer is the customer's yes to that.
  replaces: boolean;
  // The choice of a wallet DFX does not know: that account, or one of the wallet's own.
  account?: DfxOpenAccount;
  // After a refused add nothing is left to choose from: a sign-in opens a separate account, and only a click that names
  // it does so. The value is why the account did not take the wallet. Without `account` and `separate` the question is
  // "Switch your DFX login?".
  separate?: string;
  // The same reason, for the other two questions.
  notice?: string;
}

// The login addresses that an account the customer chose did not take, with the reason. In the memory of this page load,
// for the desk and /login/passkey together, until the address signed in or the customer cancelled.
const refusedAdds = new Map<string, string>();

export function rememberRefusedAdd(address: string, notice: string): void {
  refusedAdds.set(address, notice);
}

export function refusedAdd(address: string): string | undefined {
  return refusedAdds.get(address);
}

export function forgetRefusedAdd(address: string): void {
  refusedAdds.delete(address);
}

// Whether a sign-in without an answer has to go through accountQuestion first.
export function needsAccountQuestion(dfx: PasskeyDfxAccount, keys: KeyRing): boolean {
  return dfx.replacesSession(keys) || dfx.refusedAdd(keys) !== undefined;
}

// What to ask as things stand now: `question`, or without one a plain sign-in, unless `notice` says that the wallet was
// just not added to an account; the caller then stops with it. It waits for the user of the open session, which the SDK
// is already loading, and rejects when the DFX API gives no clear answer about the address. `newest` is read again after
// each wait: the session may have changed meanwhile.
export async function accountQuestion(
  newest: () => PasskeyDfxAccount,
  keys: KeyRing,
): Promise<{ question?: AccountQuestion; notice?: string }> {
  await newest().accountLoaded();
  const replaces = newest().replacesSession(keys);
  const account = newest().accountToAddTo(keys);
  const notice = newest().refusedAdd(keys);
  const unknown = (account !== undefined || notice !== undefined) && !(await newest().isAddressKnown(keys));
  // DFX knows the wallet by now: its sign-in opens no separate account any more
  if (!unknown) newest().forgetRefusedAdd(keys);
  if (!replaces && !unknown) return { notice };
  if (!unknown) return { question: { replaces, notice } };
  return { question: account ? { replaces, account, notice } : { replaces, separate: notice } };
}
