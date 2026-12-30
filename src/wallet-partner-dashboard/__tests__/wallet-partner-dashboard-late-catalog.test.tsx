import type { PaymentSummary } from '@dfx.swiss/react';
import { act, render, screen } from '@testing-library/react';
import i18n from 'i18next';
import { setupLanguages } from 'src/translations';
import type { WalletPartnerChartProps } from '../types';

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'sm' },
  StyledLoadingSpinner: () => <span data-testid="sign-in-spinner" />,
}));

jest.mock('../wallet-partner-chart', () => ({
  WalletPartnerChart: ({ labels }: WalletPartnerChartProps) => <h2>{labels.volumeTitle}</h2>,
}));

import { dashboardCopy } from '../copy';
import { WalletPartnerDashboard } from '../wallet-partner-dashboard';
import { WalletPartnerDashboardController } from '../wallet-partner-dashboard-controller';

// Unlike the other cases of the dashboard, this file loads no catalog ahead: the German texts arrive while the page
// already shows, as in the app when the language changes and its catalog is fetched on demand.
setupLanguages();

const SUMMARY: PaymentSummary = {
  from: '2026-11-03T00:00:00.000Z',
  to: '2026-12-02T23:59:59.999Z',
  currency: 'CHF',
  granularity: 'day',
  volume: '1200.00',
  transactions: 3,
  averageVolume: '600.00',
  incompleteAmounts: 0,
  assets: [{ key: 'BTC', volume: '1200.00', transactions: 2 }],
  fiats: [],
  blockchains: [],
  paymentMethods: [{ key: 'bank-transfer', volume: '1200.00', transactions: 2 }],
  buckets: [
    {
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-01T23:59:59.999Z',
      volume: { buy: '1000.00', sell: '200.00', total: '1200.00' },
      transactions: { buy: 1, sell: 1, swap: 1, total: 3 },
    },
  ],
};

async function catalogArrives(language: string): Promise<void> {
  await act(async () => {
    await i18n.changeLanguage(language);
  });
}

describe('WalletPartner dashboard with a catalog that arrives late', () => {
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en');
    });
  });

  it('turns the sign-in card into the language once its catalog has arrived', async () => {
    expect(i18n.hasResourceBundle('de', 'translation')).toBe(false);
    render(
      <WalletPartnerDashboardController
        language="de"
        onLanguageChange={jest.fn()}
        getCompanyChallenge={jest.fn()}
        getPaymentSummary={jest.fn()}
        signInCompany={jest.fn()}
        onUnavailable={jest.fn()}
        wallet={{ isInstalled: () => true, requestAccount: jest.fn(), sign: jest.fn() }}
      />,
    );
    // until the catalog is there the texts are the English keys
    expect(screen.getByRole('button', { name: 'Sign in with wallet' })).toBeInTheDocument();

    await catalogArrives('de');
    expect(await screen.findByRole('button', { name: 'Mit Wallet anmelden' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in with wallet' })).not.toBeInTheDocument();
  });

  it('turns the statistics into the language once its catalog has arrived', async () => {
    render(
      <WalletPartnerDashboard
        language="it"
        loadPaymentSummary={jest.fn().mockResolvedValue(SUMMARY)}
        onLanguageChange={jest.fn()}
        onSignOut={jest.fn()}
      />,
    );
    expect(await screen.findByText('Total volume')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Non-Custodial WalletPartner Program');
    expect(screen.getByText('Bank transfer')).toBeInTheDocument();

    await catalogArrives('it');
    expect(await screen.findByText('Volume totale')).toBeInTheDocument();
    expect(screen.queryByText('Total volume')).not.toBeInTheDocument();
    expect(screen.queryByText('Bank transfer')).not.toBeInTheDocument();
  });

  it('names a swap with one German term in the note and in the chart', async () => {
    await catalogArrives('de');
    const copy = dashboardCopy('de');
    expect(copy.chart.swap).toBe('Tausch');
    expect(copy.amountsNote).toContain('Krypto-Tausch');
    expect(`${copy.amountsNote} ${copy.chart.swap}`).not.toMatch(/swap/i);
  });

  it('has its own text for a refused wallet connection in every language', async () => {
    const texts: Record<string, string> = {
      de: 'Wallet-Verbindung abgelehnt. Bestätige die Verbindung in deiner Wallet, um dich anzumelden.',
      fr: 'Connexion au portefeuille refusée. Confirmez la connexion dans votre portefeuille pour vous connecter.',
      it: 'Connessione al wallet rifiutata. Conferma la connessione nel tuo wallet per accedere.',
    };
    for (const [language, text] of Object.entries(texts)) {
      await catalogArrives(language);
      expect(dashboardCopy(language as 'de' | 'fr' | 'it').connectionRejected).toBe(text);
    }
  });
});
