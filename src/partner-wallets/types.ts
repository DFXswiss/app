import type { ClientPayment } from '@dfx.swiss/react';

export type Currency = 'CHF' | 'EUR' | 'USD';
export type Language = 'de' | 'en' | 'fr' | 'it';
export type Period = 30 | 90 | 365;
export type Granularity = 'day' | 'week' | 'month';
export type Metric = 'volume' | 'transactions';
export type Value = number;

export interface VolumeValues {
  buy: number;
  sell: number;
  total: number;
}

export interface TransactionValues extends VolumeValues {
  swap: number;
}

export interface Bucket {
  from: string;
  to: string;
  volume: VolumeValues;
  transactions: TransactionValues;
}

export interface BreakdownRow {
  key: string;
  volume: number;
  transactions: number;
  currency?: string;
}

export interface PartnerSnapshot {
  from: string;
  to: string;
  volume: number;
  transactions: number;
  averageVolume: number;
  assets: BreakdownRow[];
  fiat: BreakdownRow[];
  blockchains: BreakdownRow[];
  paymentMethods: BreakdownRow[];
  buckets: Bucket[];
}

export interface AggregateOptions {
  granularity: Granularity;
  currency: Currency;
  from: Date;
  to: Date;
}

export interface LoadedPartnerPayments {
  payments: ClientPayment[];
  from: Date;
  to: Date;
}

export interface PartnerDashboardProps {
  loadPayments: (period: Period, signal: AbortSignal) => Promise<LoadedPartnerPayments>;
  language: Language;
  onLanguageChange: (language: Language) => void;
  onSignOut?: () => void;
}

export interface PartnerChartProps {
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
