/** Chart mode: GET /dashboard/financial/log?byType=false — only these three fields are present. */
export interface FinancialLogChartEntry {
  timestamp: string;
  totalBalanceChf: number;
  btcPriceChf: number;
}

/** Full mode: GET /dashboard/financial/log with byType omitted or true — extends the chart fields. */
export interface FinancialLogEntry extends FinancialLogChartEntry {
  plusBalanceChf: number;
  minusBalanceChf: number;
  balancesByType?: Record<string, { plusBalanceChf: number; minusBalanceChf: number }>;
}

export type FinancialLogEntryWithBalancesByType = FinancialLogEntry & {
  balancesByType: NonNullable<FinancialLogEntry['balancesByType']>;
};

export interface FinancialLogResponse {
  entries: FinancialLogEntry[];
}

export interface FinancialLogChartResponse {
  entries: FinancialLogChartEntry[];
}

export interface FinancialChangesEntry {
  timestamp: string;
  total: number;
  plus: {
    total: number;
    buyCrypto: number;
    buyFiat: number;
    paymentLink: number;
    trading: number;
  };
  minus: {
    total: number;
    bank: number;
    kraken: { total: number; withdraw: number; trading: number };
    ref: { total: number; amount: number; fee: number };
    binance: { total: number; withdraw: number; trading: number };
    blockchain: { total: number; txIn: number; txOut: number; trading: number };
  };
}

export interface FinancialChangesResponse {
  entries: FinancialChangesEntry[];
}

export interface BalanceByGroup {
  name: string;
  plusBalanceChf: number;
  minusBalanceChf: number;
  netBalanceChf: number;
  assets?: Record<string, number>;
}

export interface RefRewardRecipient {
  userDataId: number;
  count: number;
  totalChf: number;
}

export interface LatestBalanceResponse {
  timestamp: string;
  byType: BalanceByGroup[];
  byBlockchain: BalanceByGroup[];
}

export interface KundengelderLine {
  key: string;
  label: string;
  currency: string;
  amount: number;
  amountChf: number;
  count: number;
}

export interface KundengelderAccount {
  key: string; // IBAN or CheckoutLtdCHF | CheckoutLtdEUR | CryptoCrypto
  name: string;
  iban?: string;
  currency: string;
  lines: KundengelderLine[];
}

export interface KundengelderDiff {
  key: string; // e.g. `${iban}|BuyCrypto after Fee`, or with `|CHF`/`|EUR` when one IBAN is held in two currencies
  live: number;
  booked: number;
  delta: number;
  /** Name of the account the key stands for, as the server names it. */
  account?: string;
  /** Position of the key within that account, as the server names it. */
  position?: string;
}

export interface KundengelderSheetLine {
  label: string;
  amount: number;
  /** Booking date, YYYY-MM-DD. Absent on Saldo. */
  date?: string;
  lineKey?: string;
}

export interface KundengelderSheetRow {
  sollLabel?: string;
  sollAmount?: number;
  sollLineKey?: string;
  habenLabel?: string;
  habenAmount?: number;
  habenLineKey?: string;
  section?: boolean;
}

/** verified matches, mismatch was checked and differs, unchecked has no next opening. */
export type KundengelderOpeningCheck = 'verified' | 'mismatch' | 'unchecked';

/** T-account for one client-money account and one year. */
export interface KundengelderSheet {
  key: string;
  /** Ledger account number. */
  accountNo?: string;
  name: string;
  iban?: string;
  currency: string;
  periodStart?: string;
  periodEnd?: string;
  soll: KundengelderSheetLine[];
  haben: KundengelderSheetLine[];
  rows?: KundengelderSheetRow[];
  sollSum: number;
  habenSum: number;
  control: number;
  /** Signed end balance. Positive is Soll, negative is Haben. */
  closingBalance?: number;
  openingBalance?: number;
  nextOpeningBalance?: number;
  openingCheck?: KundengelderOpeningCheck;
}

export interface KundengelderExtract {
  year: number;
  eurRate: number;
  accounts: KundengelderAccount[];
  diffs: KundengelderDiff[];
  sheets?: KundengelderSheet[];
}

export interface KundengelderTx {
  id: number;
  bookingDate?: string; // JSON date
  type: string;
  currency?: string;
  amount?: number;
  afterFee?: number;
  instructionId?: string;
  accountServiceRef?: string;
}

export interface KundengelderTxList {
  year: number;
  accountKey: string;
  line: string;
  rows: KundengelderTx[];
}
