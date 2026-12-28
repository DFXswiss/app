import { useMemo } from 'react';
import { useGuardedApi } from './guarded-api.hook';

// The answers of the read-only partner overview endpoints (`GET partner/customers`, `partner/customer` and
// `partner/commission`). The API decides every state; the screen only shows it.

export enum PartnerOnboardingFeeState {
  NOT_ASSIGNED = 'NotAssigned',
  ASSIGNED = 'Assigned',
  CHARGED = 'Charged',
}

export enum PartnerTransactionState {
  PENDING = 'Pending',
  PAID_OUT = 'PaidOut',
  RETURN_PENDING = 'ReturnPending',
  RETURNED = 'Returned',
  FAILED = 'Failed',
}

export enum PartnerCommissionState {
  CREATED = 'Created',
  PENDING = 'Pending',
  COMPLETE = 'Complete',
  FAILED = 'Failed',
}

export interface PartnerOnboardingFeeCharge {
  transactionId: number;
  date: string;
  amount: number;
}

export interface PartnerOnboardingFee {
  state: PartnerOnboardingFeeState;
  amount?: number;
  chargeCount: number;
  // In the order the API sends them, oldest first (the backend orders them by claim id ascending); the last entry
  // is the newest. The frontend shows them in this order and does not re-order them.
  charges: PartnerOnboardingFeeCharge[];
}

export interface PartnerCustomer {
  address: string;
  registered: string;
  onboardingFee: PartnerOnboardingFee;
  transactionCount: number;
  // Referral commission from the customer's buys and sells, credited to the partner's referral credit.
  commissionEur: number;
  // Bonus rewards from the customer's transactions; absent when one of them has no CHF amount.
  bonusChf?: number;
  // The account-wide overview (backend switch partnerAccountOverview) also sends the ref of the partner account the
  // wallet is attributed to, and whether the caller may set or remove its onboarding fee. Without them the screen
  // offers the fee actions for every customer, as the API without the account-wide overview expects.
  ref?: string;
  canManageOnboardingFee?: boolean;
  // The customer's name and organization, as far as the API sends them; it decides whether the caller sees them.
  firstname?: string;
  surname?: string;
  organizationName?: string;
}

export interface PartnerCustomerList {
  // Customer wallets.
  total: number;
  // Distinct customer accounts behind those wallets; only in the account-wide overview.
  accountTotal?: number;
  customers: PartnerCustomer[];
}

export interface PartnerCustomerTransaction {
  id: number;
  date: string;
  inputAmount?: number;
  inputAsset?: string;
  state: PartnerTransactionState;
  feeAmount?: number;
  feeAsset?: string;
  feeAmountChf?: number;
  onboardingFeeCharged: boolean;
  commissionEur?: number;
  outputDate?: string;
}

export interface PartnerCommission {
  id: number;
  date: string;
  customerAddress?: string;
  transactionId?: number;
  amount?: number;
  asset?: string;
  amountChf?: number;
  amountEur?: number;
  state: PartnerCommissionState;
  outputDate?: string;
  // The ref of the partner wallet that received the commission; only in the account-wide overview.
  ref?: string;
}

// The totals are sent only by the account-wide overview, which pages through the whole history; without them a
// history holds the latest entries only.
export interface PartnerCustomerDetail {
  address: string;
  ref?: string;
  transactions: PartnerCustomerTransaction[];
  transactionTotal?: number;
  commissions: PartnerCommission[];
  commissionTotal?: number;
}

// The commission of one ref of the partner account: CHF reward sums and the EUR credit not yet paid out.
export interface PartnerRefCommission {
  ref: string;
  address: string;
  totalChf?: number;
  completeChf?: number;
  openChf?: number;
  failedChf?: number;
  openCreditEur: number;
}

// A sum is absent when one of the commissions it covers has no CHF amount.
export interface PartnerCommissionSummary {
  totalChf?: number;
  completeChf?: number;
  openChf?: number;
  failedChf?: number;
  openCreditEur: number;
  commissions: PartnerCommission[];
  commissionTotal?: number;
  refs?: PartnerRefCommission[];
}

// A page of the commission list; the API reads it only in the account-wide overview.
export interface PartnerPage {
  skip: number;
  take: number;
}

// The page of a customer's buys and commissions to load; the API reads it only in the account-wide overview.
export interface PartnerHistoryPage {
  transactionSkip: number;
  commissionSkip: number;
  take: number;
}

// Partner routes have no hook family in the SDK, so they go through the guarded API call like the
// onboarding-fee routes. All three answer 404 while the backend's switch partnerCustomerOverview is off. Whether
// the overview is shown at all is the API's decision (capability canViewPartnerCustomerOverview); the screen does
// not mount the overview without it, so no request is sent then.
export function usePartnerCustomers(): {
  getCustomers: (skip: number, take: number) => Promise<PartnerCustomerList>;
  getCustomer: (address: string, page?: PartnerHistoryPage) => Promise<PartnerCustomerDetail>;
  getCommission: (page?: PartnerPage) => Promise<PartnerCommissionSummary>;
} {
  const { call } = useGuardedApi();

  async function getCustomers(skip: number, take: number): Promise<PartnerCustomerList> {
    return call<PartnerCustomerList>({ url: `partner/customers?skip=${skip}&take=${take}`, method: 'GET' });
  }

  // Without a page the first request of a customer: the API answers with its latest buys and commissions.
  async function getCustomer(address: string, page?: PartnerHistoryPage): Promise<PartnerCustomerDetail> {
    const paging = page
      ? `&transactionSkip=${page.transactionSkip}&commissionSkip=${page.commissionSkip}&take=${page.take}`
      : '';
    return call<PartnerCustomerDetail>({
      url: `partner/customer?address=${encodeURIComponent(address)}${paging}`,
      method: 'GET',
    });
  }

  // Without a page the latest commissions.
  async function getCommission(page?: PartnerPage): Promise<PartnerCommissionSummary> {
    const paging = page ? `?skip=${page.skip}&take=${page.take}` : '';
    return call<PartnerCommissionSummary>({ url: `partner/commission${paging}`, method: 'GET' });
  }

  return useMemo(() => ({ getCustomers, getCustomer, getCommission }), [call]);
}
