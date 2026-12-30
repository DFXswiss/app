import i18n from 'i18next';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChartLabels, Granularity, Language, Period } from './types';

export interface DashboardCopy {
  title: string;
  language: string;
  currency: string;
  period: string;
  granularity: string;
  amountsNote: string;
  signOut: string;
  signInIntro: string;
  signIn: string;
  noWallet: string;
  addressNotRegistered: string;
  connectionRejected: string;
  signatureRejected: string;
  signInFailed: string;
  sessionExpired: string;
  periods: Record<Period, string>;
  granularities: Record<Granularity, string>;
  totalVolume: string;
  transactions: string;
  averageVolume: string;
  assets: string;
  fiat: string;
  blockchains: string;
  paymentMethods: string;
  loading: string;
  empty: string;
  dataError: string;
  retry: string;
  noRows: string;
  incompleteAmounts: (count: number) => string;
  chart: ChartLabels;
  rowLabels: Record<string, string>;
}

export const LOCALES: Record<Language, string> = {
  de: 'de-CH',
  en: 'en-US',
  fr: 'fr-FR',
  it: 'it-IT',
};

const NAMESPACE = 'screens/wallet-partner-dashboard';

export function dashboardCopy(language: Language): DashboardCopy {
  const fixedT = i18n.getFixedT(language);
  const translate = (key: string): string => fixedT(`${NAMESPACE}.${key}`, key);

  return {
    title: translate('Non-Custodial WalletPartner Program'),
    language: translate('Language'),
    currency: translate('Currency'),
    period: translate('Period'),
    granularity: translate('Grouping'),
    amountsNote: translate(
      'Amounts are exact in the selected currency and include only payments in that currency. Crypto swaps count without an amount.',
    ),
    signOut: translate('Sign out'),
    signInIntro: translate(
      'Sign in with the company address in your browser wallet to open the WalletPartner statistics.',
    ),
    signIn: translate('Sign in with wallet'),
    noWallet: translate('No browser wallet found. Install MetaMask or a compatible wallet.'),
    addressNotRegistered: translate('This address is not linked to a WalletPartner account.'),
    connectionRejected: translate('Wallet connection rejected. Approve the connection in your wallet to sign in.'),
    signatureRejected: translate('Signature rejected.'),
    signInFailed: translate('Sign-in failed. Please try again.'),
    sessionExpired: translate('Session expired. Please sign in again.'),
    periods: { 30: translate('30 days'), 90: translate('90 days'), 365: translate('365 days') },
    granularities: { day: translate('Day'), week: translate('Week'), month: translate('Month') },
    totalVolume: translate('Total volume'),
    transactions: translate('Transactions'),
    averageVolume: translate('Average transaction volume'),
    assets: translate('Volume by cryptocurrency'),
    fiat: translate('Fiat currencies'),
    blockchains: translate('Blockchains'),
    paymentMethods: translate('Payment methods'),
    loading: translate('Loading WalletPartner statistics …'),
    empty: translate('No data is available for this period.'),
    dataError: translate('The WalletPartner statistics could not be loaded.'),
    retry: translate('Try again'),
    noRows: translate('No data.'),
    incompleteAmounts: (count) =>
      translate(
        count === 1
          ? '{{count}} completed payment has no amount and is counted but not included in the volume.'
          : '{{count}} completed payments have no amount and are counted but not included in the volume.',
      ).replace('{{count}}', new Intl.NumberFormat(LOCALES[language]).format(count)),
    chart: {
      metric: translate('Metric'),
      count: translate('Count'),
      volume: translate('Volume'),
      transactions: translate('Transactions'),
      volumeTitle: translate('Volume over time'),
      transactionsTitle: translate('Transaction history'),
      showTable: translate('Show as table'),
      hideTable: translate('Hide table'),
      noData: translate('No data in the selected period.'),
      date: translate('Date'),
      buy: translate('Buy'),
      sell: translate('Sell'),
      swap: translate('Swap'),
      total: translate('Total'),
    },
    rowLabels: {
      'bank-transfer': translate('Bank transfer'),
      'instant-transfer': translate('Instant transfer'),
      'on-chain': translate('On-chain'),
      card: translate('Card'),
    },
  };
}

// The catalogs load on demand: a language's texts can arrive after the first render. useTranslation gives a new t once
// they are there, so the texts are made again then, as the settings context does for translate.
export function useDashboardCopy(language: Language): DashboardCopy {
  const { t } = useTranslation();
  return useMemo(() => dashboardCopy(language), [language, t]);
}
