import { useMemo } from 'react';
import { useGuardedApi } from './guarded-api.hook';

export interface UnassignedBankTx {
  id: number;
  transactionId?: number;
  accountServiceRef: string;
  bookingDate?: string;
  amount: number;
  currency: string;
  creditDebitIndicator?: string; // 'CRDT' | 'DBIT' - optional, mirrors the entity column
  type: string;
  name?: string;
  iban?: string;
  remittanceInfo?: string;
  endToEndId?: string;
  // The account the credit is bound to: it waits for that customer's confirmation through the unassigned-transaction
  // mail. Absent while the credit is bound to nobody.
  boundUserDataId?: number;
  // Whether staff bound the credit to that account (a bank data approval), not the customer's own flow.
  boundByStaff?: boolean;
  // When the last unassigned-transaction mail of the credit was sent (ISO date); absent while none was sent.
  mailSendDate?: string;
  // The API's decision whether staff may resend that mail now (its switch on, a credit, bound to an account). The app
  // offers the resend only where this is true; an older API leaves it out, which offers nothing.
  mailResendAllowed?: boolean;
}

export interface AssignBankTxDto {
  type: string;
  buyId?: number;
}

// Mirrors BankTxType in DFXswiss/backend (bank-tx.entity.ts), minus the three unassigned markers:
// setting a transaction back to Pending/GSheet/Unknown is not an assignment, and the API maps
// those to a null transaction type.
export const AssignableBankTxTypes = [
  'Internal',
  'BuyCryptoReturn',
  'BankTxReturn',
  'BankTxReturn-Chargeback',
  'BankTxRepeat',
  'BankTxRepeat-Chargeback',
  'BuyCrypto',
  'BuyFiat',
  'FiatFiat',
  'TestFiatFiat',
  'Kraken',
  'Scrypt',
  'SCB',
  'CheckoutLtd',
  'BankAccountFee',
  'ExtraordinaryExpenses',
];

// One manually entered bank transaction as the API takes it (CreateManualBankTxDto of DFXswiss/backend): the server
// validates the fields and builds the camt.053 statement from them.
export interface CreateManualBankTxDto {
  bookingDate: string;
  valueDate: string;
  amount: string;
  currency: string;
  direction: 'CRDT' | 'DBIT';
  accountIban: string;
  accountOwner: string;
  accountBank: string;
  name: string;
  street?: string;
  houseNumber?: string;
  zip?: string;
  city?: string;
  country?: string; // ISO alpha-2 symbol
  iban: string;
  remittanceInfo: string;
}

export function useBankTxAssignment(): {
  getUnassignedBankTx: () => Promise<UnassignedBankTx[]>;
  assignBankTx: (id: number, dto: AssignBankTxDto) => Promise<void>;
  resendUnassignedTxMail: (id: number) => Promise<void>;
  createManualBankTx: (dto: CreateManualBankTxDto) => Promise<void>;
} {
  const { call } = useGuardedApi();

  // The Admin entry of one bank transaction no statement delivered; the API answers without a body.
  async function createManualBankTx(dto: CreateManualBankTxDto): Promise<void> {
    return call<void>({ url: 'bankTx/manual', method: 'POST', data: dto });
  }

  async function getUnassignedBankTx(): Promise<UnassignedBankTx[]> {
    return call<UnassignedBankTx[]>({ url: 'bankTx/unassigned', method: 'GET' });
  }

  async function assignBankTx(id: number, dto: AssignBankTxDto): Promise<void> {
    return call<void>({
      url: `bankTx/${id}`,
      method: 'PUT',
      data: dto,
    });
  }

  // Orders the unassigned-transaction mail again for the bound customer, with a new action link (the earlier link stops
  // working once it is sent). The API (DFXswiss/backend#7140) only accepts the order, 202 without a body, and a job sends the mail; it
  // refuses with 400 (the account has no mail address, or the clerk of the session has no verified name), 404 (unknown
  // credit or its switch off) or 409 (no longer unassigned or a debit, not bound, or the owner rule names another
  // account), and a refusal queues nothing.
  async function resendUnassignedTxMail(id: number): Promise<void> {
    return call<void>({ url: `bankTx/${id}/unassignedMail`, method: 'PUT' });
  }

  return useMemo(
    () => ({
      getUnassignedBankTx,
      assignBankTx,
      resendUnassignedTxMail,
      createManualBankTx,
    }),
    [call],
  );
}
