import type { BankAccount } from '@dfx.swiss/react';
import { defaultBankAccount } from '../util/bank-account-choice';

const first = { id: 1, iban: 'CH01', default: false } as BankAccount;
const second = { id: 2, iban: 'CH02', default: true } as BankAccount;
const third = { id: 3, iban: 'CH03', default: false } as BankAccount;
const getAccount = (accounts: BankAccount[], iban: string) => accounts.find((a) => a.iban === iban);

describe('defaultBankAccount', () => {
  it("takes the link's account when it is one of the customer's own", () => {
    expect(defaultBankAccount([first, second], 'CH01', getAccount)).toBe(first);
  });

  it("falls back to the default account when the link's IBAN is none of them or there is none", () => {
    expect(defaultBankAccount([first, second], 'DE00', getAccount)).toBe(second);
    expect(defaultBankAccount([first, second], undefined, getAccount)).toBe(second);
    expect(defaultBankAccount([first, second], '', getAccount)).toBe(second);
  });

  it('takes the only account, and none of several without a default', () => {
    expect(defaultBankAccount([first], undefined, getAccount)).toBe(first);
    expect(defaultBankAccount([first, third], undefined, getAccount)).toBeUndefined();
    expect(defaultBankAccount([], undefined, getAccount)).toBeUndefined();
  });

  it('asks for no account without an IBAN in the link', () => {
    const lookup = jest.fn(getAccount);
    defaultBankAccount([first], undefined, lookup);
    expect(lookup).not.toHaveBeenCalled();
  });
});
