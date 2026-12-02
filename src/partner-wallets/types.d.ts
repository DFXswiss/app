export type Currency = 'CHF' | 'EUR' | 'USD';
export type Language = 'de' | 'en' | 'fr' | 'it';
export type Theme = 'light' | 'dark';
export type Period = 30 | 90 | 365;
export type Granularity = 'day' | 'week' | 'month';
export type Metric = 'volume' | 'transactions';
export type Value = number | null;

export interface TradeValues {
  buy: Value;
  sell: Value;
  swap: Value;
  total: Value;
}

export interface Bucket {
  from: string;
  to: string;
  suppressed?: boolean;
  volume: TradeValues | null;
  transactions: TradeValues | null;
}

export interface BreakdownRow {
  key: string;
  volume: Value;
  transactions: Value;
}

export interface PartnerSnapshot {
  from: string;
  to: string;
  volume: Value;
  transactions: Value;
  activeUsers: Value;
  averageVolume: Value;
  newUsers: Value;
  assets: BreakdownRow[];
  fiat: BreakdownRow[];
  blockchains: BreakdownRow[];
  paymentMethods: BreakdownRow[];
  referral: { volume: Value; earned: Value; paid: Value; open: Value };
  buckets: Bucket[];
  visibilityThreshold?: number;
}

export interface ReferenceRate {
  date: string;
  CHF: number;
  USD: number;
  source: 'demo' | 'ecb';
}

export interface DashboardRequest {
  period: Period;
  granularity: Granularity;
}

export interface PartnerDashboardProps {
  load: (request: DashboardRequest, signal: AbortSignal) => Promise<PartnerSnapshot>;
  getRate: (signal: AbortSignal) => Promise<ReferenceRate>;
  initialLanguage?: Language;
  previewLabel?: string;
}

export interface PartnerChartProps {
  buckets: Bucket[];
  from: string;
  to: string;
  currency: Currency;
  locale: string;
  granularity: Granularity;
  theme: Theme;
  labels: ChartLabels;
  visibilityThreshold?: number;
}

export interface ChartLabels {
  metric: string;
  volume: string;
  transactions: string;
  volumeTitle: string;
  transactionsTitle: string;
  showTable: string;
  hideTable: string;
  unavailable: string;
  noData: string;
  visibilityThreshold: string;
  date: string;
  buy: string;
  sell: string;
  swap: string;
  total: string;
}
