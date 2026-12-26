import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from 'i18next';
import type { LayoutConfig } from 'src/contexts/layout-config.context';
import type { PartnerDashboardProps } from 'src/partner-wallets/types';
import { setupLanguages } from 'src/translations';

const mockGetCompanyChallenge = jest.fn();
const mockSignInCompany = jest.fn();
const mockGetPaymentSummary = jest.fn();
const mockIsInstalled = jest.fn();
const mockRequestAccount = jest.fn();
const mockSign = jest.fn();
const mockChangeLanguage = jest.fn();
const mockUseLayoutOptions = jest.fn();
const mockPaymentLoadError = jest.fn();
const mockAvailableLanguages = [
  { id: 1, name: 'Deutsch', symbol: 'DE' },
  { id: 2, name: 'English', symbol: 'eN' },
  { id: 3, name: 'Français', symbol: 'FR' },
  { id: 4, name: 'Italiano', symbol: 'IT' },
];
const mockSettings = {
  availableLanguages: mockAvailableLanguages,
  changeLanguage: mockChangeLanguage,
  language: { symbol: 'DE' },
};
let mockPaymentAbortController = new AbortController();

jest.mock('@dfx.swiss/react', () => ({
  useKycClient: () => ({
    getCompanyChallenge: mockGetCompanyChallenge,
    signInCompany: mockSignInCompany,
    getPaymentSummary: mockGetPaymentSummary,
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { SM: 'sm' },
  StyledLoadingSpinner: () => <span data-testid="sign-in-spinner" />,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => mockSettings,
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: LayoutConfig) => mockUseLayoutOptions(options),
}));

jest.mock('src/hooks/wallets/metamask.hook', () => ({
  useMetaMask: () => ({
    isInstalled: mockIsInstalled,
    requestAccount: mockRequestAccount,
    sign: mockSign,
  }),
}));

jest.mock('src/partner-wallets/partner-dashboard', () => ({
  PartnerDashboard: ({ language, loadPaymentSummary, onLanguageChange, onSignOut }: PartnerDashboardProps) => {
    const { useState } = jest.requireActual<typeof import('react')>('react');
    const [summaryError, setSummaryError] = useState(false);
    return (
      <section>
        <h1>Dashboard {language}</h1>
        {summaryError ? (
          <p data-testid="dashboard-error" role="alert">
            Die WalletPartner-Statistik konnte nicht geladen werden.
          </p>
        ) : null}
        <button
          type="button"
          onClick={() => {
            mockPaymentAbortController.abort();
            onSignOut?.();
          }}
        >
          dashboard-sign-out
        </button>
        <button
          type="button"
          onClick={() =>
            void loadPaymentSummary(90, 'EUR', 'month', mockPaymentAbortController.signal).catch((error) => {
              mockPaymentLoadError(error);
              setSummaryError(true);
            })
          }
        >
          load-summary
        </button>
        <button type="button" onClick={() => onLanguageChange('en')}>
          dashboard-language-en
        </button>
        <button type="button" onClick={() => onLanguageChange('es' as PartnerDashboardProps['language'])}>
          dashboard-language-unknown
        </button>
      </section>
    );
  },
}));

import PartnerDashboardScreen from 'src/screens/partner-dashboard.screen';

setupLanguages();
// The catalogs load on demand (languageCatalogs); in the app LanguageGate waits for them, here the cases do.
beforeAll(() => i18n.loadLanguages(['de', 'fr', 'it']));

function jwt(role: string): string {
  const payload = window.btoa(JSON.stringify({ role })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `header.${payload}.signature`;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

async function signIn(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: /mit wallet anmelden|sign in with wallet/i }));
  await screen.findByRole('heading', { name: /Dashboard/ });
}

describe('PartnerDashboardScreen', () => {
  let storageSet: jest.SpiedFunction<Storage['setItem']>;

  beforeEach(() => {
    mockSettings.language.symbol = 'DE';
    mockGetCompanyChallenge.mockReset().mockResolvedValue('synthetic challenge');
    mockSignInCompany.mockReset().mockResolvedValue({ accessToken: jwt('ClientCompany') });
    mockGetPaymentSummary.mockReset().mockResolvedValue({});
    mockIsInstalled.mockReset().mockReturnValue(true);
    mockRequestAccount.mockReset().mockResolvedValue('0xSyntheticCompany');
    mockSign.mockReset().mockResolvedValue('0xSyntheticSignature');
    mockChangeLanguage.mockReset();
    mockUseLayoutOptions.mockReset();
    mockPaymentLoadError.mockReset();
    mockPaymentAbortController = new AbortController();
    storageSet = jest.spyOn(Storage.prototype, 'setItem');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('uses the opaque company token returned by the API and keeps it in memory', async () => {
    const token = 'opaque-company-token';
    mockSignInCompany.mockResolvedValue({ accessToken: token });
    render(<PartnerDashboardScreen />);

    await signIn();
    expect(mockRequestAccount).toHaveBeenCalledTimes(1);
    expect(mockGetCompanyChallenge).toHaveBeenCalledWith('0xSyntheticCompany');
    expect(mockSign).toHaveBeenCalledWith('0xSyntheticCompany', 'synthetic challenge');
    expect(mockSignInCompany).toHaveBeenCalledWith('0xSyntheticCompany', '0xSyntheticSignature');
    expect(
      (storageSet.mock.calls as Array<[string, string]>).some(([key, value]) => key === token || value === token),
    ).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'load-summary' }));
    await waitFor(() => expect(mockGetPaymentSummary).toHaveBeenCalledTimes(1));
    expect(mockGetPaymentSummary.mock.calls[0][0]).toBe(token);
    expect(mockGetPaymentSummary.mock.calls[0][1]).toEqual({ days: 90, currency: 'EUR', granularity: 'month' });
    expect(mockGetPaymentSummary.mock.calls[0][1]).not.toHaveProperty('from');
    expect(mockGetPaymentSummary.mock.calls[0][1]).not.toHaveProperty('to');
  });

  it('shows the no-wallet message in the app language without requesting an account', async () => {
    mockSettings.language.symbol = 'EN';
    mockIsInstalled.mockReturnValue(false);
    render(<PartnerDashboardScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with wallet' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No browser wallet found. Install MetaMask or a compatible wallet.',
    );
    expect(mockRequestAccount).not.toHaveBeenCalled();
  });

  it('changes the app language from the dashboard and ignores an unavailable language', async () => {
    render(<PartnerDashboardScreen />);
    await signIn();

    fireEvent.click(screen.getByRole('button', { name: 'dashboard-language-en' }));
    expect(mockChangeLanguage).toHaveBeenCalledWith(mockAvailableLanguages[1]);

    fireEvent.click(screen.getByRole('button', { name: 'dashboard-language-unknown' }));
    expect(mockChangeLanguage).toHaveBeenCalledTimes(1);
  });

  it('keeps the navigation title on the current settings language', () => {
    const { rerender } = render(<PartnerDashboardScreen />);
    expect(mockUseLayoutOptions).toHaveBeenLastCalledWith({
      title: 'Non-Custodial WalletPartner-Programm',
      noMaxWidth: true,
    });

    mockSettings.language.symbol = 'EN';
    rerender(<PartnerDashboardScreen />);
    expect(mockUseLayoutOptions).toHaveBeenLastCalledWith({
      title: 'Non-Custodial WalletPartner Program',
      noMaxWidth: true,
    });
  });

  it('maps an unregistered company address to its dedicated message', async () => {
    mockGetCompanyChallenge.mockRejectedValue({ statusCode: 400 });
    render(<PartnerDashboardScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Mit Wallet anmelden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Diese Adresse ist keinem WalletPartner-Konto zugeordnet.');
    expect(mockSign).not.toHaveBeenCalled();
  });

  it('maps an EIP-1193 signature rejection to its dedicated message', async () => {
    mockSign.mockRejectedValue({ code: 4001 });
    render(<PartnerDashboardScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Mit Wallet anmelden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Signatur abgelehnt.');
    expect(mockSignInCompany).not.toHaveBeenCalled();
  });

  it.each<[string, () => unknown]>([
    ['missing address', () => mockRequestAccount.mockResolvedValue(undefined)],
    ['challenge failure', () => mockGetCompanyChallenge.mockRejectedValue({ statusCode: 500 })],
    ['signature failure', () => mockSign.mockRejectedValue(new Error('wallet failed'))],
    ['sign-in failure', () => mockSignInCompany.mockRejectedValue(new Error('API failed'))],
  ])('shows the generic failure for %s', async (_label: string, arrange: () => unknown) => {
    arrange();
    render(<PartnerDashboardScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Mit Wallet anmelden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Anmeldung fehlgeschlagen. Bitte versuche es erneut.');
  });

  it('disables the button and shows a spinner while sign-in is pending', async () => {
    const account = deferred<string>();
    mockRequestAccount.mockReturnValue(account.promise);
    render(<PartnerDashboardScreen />);
    const button = screen.getByRole('button', { name: 'Mit Wallet anmelden' });
    act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('sign-in-spinner')).toBeInTheDocument();
    expect(mockRequestAccount).toHaveBeenCalledTimes(1);
    account.resolve('0xSyntheticCompany');
    await screen.findByRole('heading', { name: /Dashboard/ });
  });

  it('returns to the sign-in card with an expiry message after a summary 401', async () => {
    mockGetPaymentSummary.mockRejectedValue({ statusCode: 401 });
    render(<PartnerDashboardScreen />);
    await signIn();
    fireEvent.click(screen.getByRole('button', { name: 'load-summary' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sitzung abgelaufen. Bitte erneut anmelden.');
    expect(screen.getByRole('button', { name: 'Mit Wallet anmelden' })).toBeInTheDocument();
  });

  it('shows the dashboard summary error for a 403 without expiring the session', async () => {
    mockGetPaymentSummary.mockRejectedValue({ statusCode: 403 });
    render(<PartnerDashboardScreen />);
    await signIn();
    fireEvent.click(screen.getByRole('button', { name: 'load-summary' }));
    expect(await screen.findByTestId('dashboard-error')).toHaveTextContent(
      'Die WalletPartner-Statistik konnte nicht geladen werden.',
    );
    expect(screen.getByRole('heading', { name: /Dashboard/ })).toBeInTheDocument();
    expect(screen.queryByText('Sitzung abgelaufen. Bitte erneut anmelden.')).not.toBeInTheDocument();
  });

  it('keeps a newer company session when an aborted summary request later rejects with 401', async () => {
    const pending = deferred<never>();
    const newerToken = jwt('KycClientCompany');
    mockGetPaymentSummary.mockReturnValueOnce(pending.promise);
    render(<PartnerDashboardScreen />);
    await signIn();
    const staleSignal = mockPaymentAbortController.signal;
    fireEvent.click(screen.getByRole('button', { name: 'load-summary' }));
    await waitFor(() => expect(mockGetPaymentSummary).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'dashboard-sign-out' }));
    expect(staleSignal.aborted).toBe(true);
    mockPaymentAbortController = new AbortController();
    mockSignInCompany.mockResolvedValueOnce({ accessToken: newerToken });
    await signIn();

    await act(async () => {
      pending.reject({ statusCode: 401 });
      await Promise.resolve();
    });
    expect(screen.getByRole('heading', { name: /Dashboard/ })).toBeInTheDocument();
    expect(screen.queryByText('Sitzung abgelaufen. Bitte erneut anmelden.')).not.toBeInTheDocument();
  });

  it('rejects a summary that resolves after abort instead of delivering stale state or expiring the session', async () => {
    const pending = deferred<{ stale: true }>();
    mockGetPaymentSummary.mockReturnValueOnce(pending.promise);
    render(<PartnerDashboardScreen />);
    await signIn();
    const staleSignal = mockPaymentAbortController.signal;
    fireEvent.click(screen.getByRole('button', { name: 'load-summary' }));
    await waitFor(() => expect(mockGetPaymentSummary).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'dashboard-sign-out' }));
    expect(staleSignal.aborted).toBe(true);
    mockPaymentAbortController = new AbortController();
    await signIn();

    await act(async () => {
      pending.resolve({ stale: true });
      await pending.promise;
      await Promise.resolve();
    });
    expect(mockPaymentLoadError).toHaveBeenCalledTimes(1);
    expect(mockPaymentLoadError.mock.calls[0][0]).toMatchObject({ name: 'AbortError' });
    expect(screen.getByRole('heading', { name: /Dashboard/ })).toBeInTheDocument();
    expect(screen.queryByText('Sitzung abgelaufen. Bitte erneut anmelden.')).not.toBeInTheDocument();
  });

  it('keeps the active company session after a non-authentication summary failure', async () => {
    mockGetPaymentSummary.mockRejectedValue({ statusCode: 500 });
    render(<PartnerDashboardScreen />);
    await signIn();
    fireEvent.click(screen.getByRole('button', { name: 'load-summary' }));
    await waitFor(() => expect(mockGetPaymentSummary).toHaveBeenCalled());
    expect(screen.getByRole('heading', { name: /Dashboard/ })).toBeInTheDocument();
  });

  it.each([new Error('provider failed'), { message: 'provider failed' }, 'provider failed', null])(
    'keeps the active session when a summary failure has no status code (%p)',
    async (failure: unknown) => {
      mockGetPaymentSummary.mockRejectedValue(failure);
      render(<PartnerDashboardScreen />);
      await signIn();
      fireEvent.click(screen.getByRole('button', { name: 'load-summary' }));
      await waitFor(() => expect(mockGetPaymentSummary).toHaveBeenCalled());
      expect(screen.getByRole('heading', { name: /Dashboard/ })).toBeInTheDocument();
    },
  );

  it('signs out by clearing only the in-memory token', async () => {
    render(<PartnerDashboardScreen />);
    await signIn();
    fireEvent.click(screen.getByRole('button', { name: 'dashboard-sign-out' }));
    expect(screen.getByRole('button', { name: 'Mit Wallet anmelden' })).toBeInTheDocument();
    expect(storageSet).not.toHaveBeenCalled();
  });

  it('falls back to English for an unsupported app language', () => {
    mockSettings.language.symbol = 'ES';
    render(<PartnerDashboardScreen />);
    expect(screen.getByRole('button', { name: 'Sign in with wallet' })).toBeInTheDocument();
  });

  it.each<[string, string]>([
    ['FR', 'Se connecter avec le portefeuille'],
    ['IT', 'Accedi con il wallet'],
  ])('uses the %s dashboard copy on the sign-in card', (symbol: string, button: string) => {
    mockSettings.language.symbol = symbol;
    render(<PartnerDashboardScreen />);
    expect(screen.getByRole('button', { name: button })).toBeInTheDocument();
  });
});
