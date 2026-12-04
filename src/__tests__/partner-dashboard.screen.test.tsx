import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { LayoutConfig } from 'src/contexts/layout-config.context';
import type { PartnerDashboardProps } from 'src/partner-wallets/types';
import { setupLanguages } from 'src/translations';

const mockGetCompanyChallenge = jest.fn();
const mockSignInCompany = jest.fn();
const mockGetPayments = jest.fn();
const mockIsInstalled = jest.fn();
const mockRequestAccount = jest.fn();
const mockSign = jest.fn();
const mockChangeLanguage = jest.fn();
const mockUseLayoutOptions = jest.fn();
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
    getPayments: mockGetPayments,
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
  PartnerDashboard: ({ language, loadPayments, onLanguageChange, onSignOut }: PartnerDashboardProps) => (
    <section>
      <h1>Dashboard {language}</h1>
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
        onClick={() => void loadPayments(30, mockPaymentAbortController.signal).catch(() => undefined)}
      >
        load-payments
      </button>
      <button type="button" onClick={() => onLanguageChange('en')}>
        dashboard-language-en
      </button>
      <button type="button" onClick={() => onLanguageChange('es' as PartnerDashboardProps['language'])}>
        dashboard-language-unknown
      </button>
    </section>
  ),
}));

import { decodeJwtRole } from 'src/partner-wallets/partner-dashboard-controller';
import PartnerDashboardScreen from 'src/screens/partner-dashboard.screen';

setupLanguages();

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
    mockGetPayments.mockReset().mockResolvedValue([]);
    mockIsInstalled.mockReset().mockReturnValue(true);
    mockRequestAccount.mockReset().mockResolvedValue('0xSyntheticCompany');
    mockSign.mockReset().mockResolvedValue('0xSyntheticSignature');
    mockChangeLanguage.mockReset();
    mockUseLayoutOptions.mockReset();
    mockPaymentAbortController = new AbortController();
    storageSet = jest.spyOn(Storage.prototype, 'setItem');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(['ClientCompany', 'KycClientCompany'] as const)(
    'signs in a supported %s role and keeps its token in memory',
    async (role: 'ClientCompany' | 'KycClientCompany') => {
      const token = jwt(role);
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

      fireEvent.click(screen.getByRole('button', { name: 'load-payments' }));
      await waitFor(() => expect(mockGetPayments).toHaveBeenCalledTimes(1));
      expect(mockGetPayments.mock.calls[0][0]).toBe(token);
      expect(mockGetPayments.mock.calls[0][1]).toMatchObject({ limit: 1000 });
      expect(mockGetPayments.mock.calls[0][1].from).toBeInstanceOf(Date);
      expect(mockGetPayments.mock.calls[0][1].to).toBeInstanceOf(Date);
    },
  );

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
      title: 'Non-Custodial Partnerprogramm',
      noMaxWidth: true,
    });

    mockSettings.language.symbol = 'EN';
    rerender(<PartnerDashboardScreen />);
    expect(mockUseLayoutOptions).toHaveBeenLastCalledWith({
      title: 'Non-Custodial Partner Program',
      noMaxWidth: true,
    });
  });

  it('maps an unregistered company address to its dedicated message', async () => {
    mockGetCompanyChallenge.mockRejectedValue({ statusCode: 400 });
    render(<PartnerDashboardScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Mit Wallet anmelden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Diese Adresse ist keinem Partnerkonto zugeordnet.');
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
    ['wrong role', () => mockSignInCompany.mockResolvedValue({ accessToken: jwt('User') })],
    ['invalid token', () => mockSignInCompany.mockResolvedValue({ accessToken: 'invalid' })],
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

  it('returns to the sign-in card with an expiry message after a payment 401', async () => {
    mockGetPayments.mockRejectedValue({ statusCode: 401 });
    render(<PartnerDashboardScreen />);
    await signIn();
    fireEvent.click(screen.getByRole('button', { name: 'load-payments' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sitzung abgelaufen. Bitte erneut anmelden.');
    expect(screen.getByRole('button', { name: 'Mit Wallet anmelden' })).toBeInTheDocument();
  });

  it('keeps a newer company session when an aborted payment request later rejects with 401', async () => {
    const pending = deferred<never>();
    const newerToken = jwt('KycClientCompany');
    mockGetPayments.mockReturnValueOnce(pending.promise);
    render(<PartnerDashboardScreen />);
    await signIn();
    const staleSignal = mockPaymentAbortController.signal;
    fireEvent.click(screen.getByRole('button', { name: 'load-payments' }));
    await waitFor(() => expect(mockGetPayments).toHaveBeenCalledTimes(1));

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

  it('keeps the active company session after a non-authentication payment failure', async () => {
    mockGetPayments.mockRejectedValue({ statusCode: 500 });
    render(<PartnerDashboardScreen />);
    await signIn();
    fireEvent.click(screen.getByRole('button', { name: 'load-payments' }));
    await waitFor(() => expect(mockGetPayments).toHaveBeenCalled());
    expect(screen.getByRole('heading', { name: /Dashboard/ })).toBeInTheDocument();
  });

  it.each([new Error('provider failed'), { message: 'provider failed' }, 'provider failed', null])(
    'keeps the active session when a payment failure has no status code (%p)',
    async (failure: unknown) => {
      mockGetPayments.mockRejectedValue(failure);
      render(<PartnerDashboardScreen />);
      await signIn();
      fireEvent.click(screen.getByRole('button', { name: 'load-payments' }));
      await waitFor(() => expect(mockGetPayments).toHaveBeenCalled());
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

  it('decodes base64url JWT roles and rejects malformed tokens', () => {
    expect(decodeJwtRole(jwt('ClientCompany'))).toBe('ClientCompany');
    expect(() => decodeJwtRole('missing-payload')).toThrow('Invalid JWT');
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
