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
  buyCandidateId?: number;
  // Account of the suggested route, or the account holding the sender IBAN when no route is unambiguous.
  buyCandidateUserDataId?: number;
  buyCandidateReason?: BuyCandidateReason;
  // The active buy routes of buyCandidateUserDataId (empty without a suggested account). The API sends the field only
  // while its route picker is on (DFXswiss/backend switch bankTxRoutePicker); without it the form keeps the manual id.
  buyCandidateRoutes?: BuyCandidateRoute[];
}

export interface BuyCandidateRoute {
  id: number;
  assetName?: string;
  blockchain?: string;
  bankUsage: string;
}

// Why the API suggests a buy route or an account (DFXswiss/backend, BuyCandidateReason): the reference carries the
// route's code, an account holds the sender IBAN, or it does and the reference carries a code one character off one of
// its routes. A suggestion only pre-fills the form; staff save it with an explicit click.
export type BuyCandidateReason = 'Code' | 'Iban' | 'IbanNearCode';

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
  assignBankTxToBuy: (id: number, buyId: number) => Promise<void>;
  createManualBankTx: (dto: CreateManualBankTxDto) => Promise<void>;
} {
  const { call } = useGuardedApi();

  // The Admin entry of one bank transaction no statement delivered; the API answers without a body.
  async function createManualBankTx(dto: CreateManualBankTxDto): Promise<void> {
    return call<void>({ url: 'bankTx/manual', method: 'POST', data: dto });
  }

  // The staff assignment (Support, Compliance, Admin): only a buy route, only for an unassigned credit.
  async function assignBankTxToBuy(id: number, buyId: number): Promise<void> {
    return call<void>({
      url: `bankTx/${id}/assign`,
      method: 'PUT',
      data: { buyId },
    });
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

  return useMemo(
    () => ({
      getUnassignedBankTx,
      assignBankTx,
      assignBankTxToBuy,
      createManualBankTx,
    }),
    [call],
  );
}
