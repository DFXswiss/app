import type { BankAccount } from '@dfx.swiss/react';

// The bank account a payout form chooses by itself while the customer chose none: the account of the link's
// `bank-account` parameter when it is one of the account's own (the parameter is unsigned: it only picks among them),
// else the default account, else the only one. None with several accounts and no default: the customer chooses. The
// app's account selector (BankAccountSelector) and the passkey wallet's own sale choose with it.
export function defaultBankAccount(
  accounts: BankAccount[],
  paramIban: string | undefined,
  getAccount: (accounts: BankAccount[], iban: string) => BankAccount | undefined,
): BankAccount | undefined {
  const fromParam = paramIban ? getAccount(accounts, paramIban) : undefined;
  const fallback = accounts.find((a) => a.default) ?? (accounts.length === 1 ? accounts[0] : undefined);
  return fromParam ?? fallback;
}
