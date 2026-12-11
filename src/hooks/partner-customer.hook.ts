import { useMemo } from 'react';
import { FeatureFlags } from 'src/config/feature-flags';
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
}

export interface PartnerCustomerList {
  total: number;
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
}

export interface PartnerCustomerDetail {
  address: string;
  transactions: PartnerCustomerTransaction[];
  commissions: PartnerCommission[];
}

// A sum is absent when one of the commissions it covers has no CHF amount.
export interface PartnerCommissionSummary {
  totalChf?: number;
  completeChf?: number;
  openChf?: number;
  failedChf?: number;
  openCreditEur: number;
  commissions: PartnerCommission[];
}

// Partner routes have no hook family in the SDK, so they go through the guarded API call like the
// onboarding-fee routes. All three answer 404 while the onboarding-fee switch on the backend is off.
// While the app's switch partnerCustomerOverview is off, every function refuses without a request.
export const PARTNER_CUSTOMER_OVERVIEW_OFF = 'The partner customer overview is switched off.';

function refuseWhileOff(): void {
  if (!FeatureFlags.partnerCustomerOverview) throw new Error(PARTNER_CUSTOMER_OVERVIEW_OFF);
}

export function usePartnerCustomers(): {
  getCustomers: (skip: number, take: number) => Promise<PartnerCustomerList>;
  getCustomer: (address: string) => Promise<PartnerCustomerDetail>;
  getCommission: () => Promise<PartnerCommissionSummary>;
} {
  const { call } = useGuardedApi();

  async function getCustomers(skip: number, take: number): Promise<PartnerCustomerList> {
    refuseWhileOff();
    return call<PartnerCustomerList>({ url: `partner/customers?skip=${skip}&take=${take}`, method: 'GET' });
  }

  async function getCustomer(address: string): Promise<PartnerCustomerDetail> {
    refuseWhileOff();
    return call<PartnerCustomerDetail>({
      url: `partner/customer?address=${encodeURIComponent(address)}`,
      method: 'GET',
    });
  }

  async function getCommission(): Promise<PartnerCommissionSummary> {
    refuseWhileOff();
    return call<PartnerCommissionSummary>({ url: 'partner/commission', method: 'GET' });
  }

  return useMemo(() => ({ getCustomers, getCustomer, getCommission }), [call]);
}
