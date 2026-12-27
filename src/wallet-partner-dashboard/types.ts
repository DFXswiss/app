import type {
  PaymentSummary,
  PaymentSummaryBreakdown,
  PaymentSummaryBucket,
  PaymentSummaryCurrency,
  PaymentSummaryDays,
  PaymentSummaryGranularity,
} from '@dfx.swiss/react';

export type Currency = PaymentSummaryCurrency;
export type Language = 'de' | 'en' | 'fr' | 'it';
export type Period = PaymentSummaryDays;
export type Granularity = PaymentSummaryGranularity;
export type Metric = 'volume' | 'transactions';
export type Bucket = PaymentSummaryBucket;
export type BreakdownRow = PaymentSummaryBreakdown;

export interface WalletPartnerDashboardProps {
  loadPaymentSummary: (
    period: Period,
    currency: Currency,
    granularity: Granularity,
    signal: AbortSignal,
  ) => Promise<PaymentSummary>;
  language: Language;
  onLanguageChange: (language: Language) => void;
  onSignOut?: () => void;
}

export interface WalletPartnerChartProps {
  buckets: Bucket[];
  from: string;
  to: string;
  currency: Currency;
  locale: string;
  granularity: Granularity;
  labels: ChartLabels;
}

export interface ChartLabels {
  metric: string;
  count: string;
  volume: string;
  transactions: string;
  volumeTitle: string;
  transactionsTitle: string;
  showTable: string;
  hideTable: string;
  noData: string;
  date: string;
  buy: string;
  sell: string;
  swap: string;
  total: string;
}
