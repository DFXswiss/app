// Reachable CHF/Yapeal success copy and fail-loud missing-currency behavior.
// Bank Frick EUR issuance belongs to the explicit quote-selector flow, not this endpoint.

jest.mock('@dfx.swiss/react-components', () => ({
  IconColor: { BLUE: 'blue' },
  SpinnerSize: { LG: 'lg' },
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledButton: ({ label, onClick }: { label: string; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  StyledInfoText: ({ children }: { children: React.ReactNode }) => <div data-testid="styled-info-text">{children}</div>,
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('../components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('../hooks/guard.hook', () => ({
  useAddressGuard: () => undefined,
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, interpolation?: Record<string, string | number>) => {
      if (!interpolation) return key;
      return Object.entries(interpolation).reduce(
        (text, [k, v]) => text.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(v)),
        key,
      );
    },
  }),
}));

jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: () => undefined,
}));

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
}));

const mockCreatePersonalIban = jest.fn();
jest.mock('@dfx.swiss/react', () => ({
  useBuy: () => ({ createPersonalIban: mockCreatePersonalIban }),
}));

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import PersonalIbanScreen from '../screens/personal-iban.screen';

const OWN_NAME_SUCCESS =
  'Your personal IBAN for CHF transactions is now available. Future bank transfers will be made to this IBAN in your own name.';

const MISSING_CURRENCY = 'No currency specified. Please go back and select a currency.';

const MOCK_IBAN = {
  id: 1,
  iban: 'CH9300762011623852957',
  currency: 'CHF',
  active: true,
};

function renderAt(path: string) {
  const router = createMemoryRouter([{ path: '/buy/personal-iban', element: <PersonalIbanScreen /> }], {
    initialEntries: [path],
  });
  return render(<RouterProvider router={router} />);
}

describe('PersonalIbanScreen currency copy and missing-currency fail-loud', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreatePersonalIban.mockResolvedValue(MOCK_IBAN);
  });

  it('CHF: shows the legacy "in your own name" success text byte-identically and does not show missing-currency error', async () => {
    renderAt('/buy/personal-iban?currency=CHF');

    await waitFor(() => {
      expect(screen.getByText(OWN_NAME_SUCCESS)).toBeInTheDocument();
    });

    expect(mockCreatePersonalIban).toHaveBeenCalledWith({ currency: 'CHF' });
    expect(screen.queryByText(MISSING_CURRENCY)).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.queryByText(/dedicated IBAN/)).not.toBeInTheDocument();
  });

  it('missing currency: fails loudly, does not call createPersonalIban, never claims "in your own name"', async () => {
    renderAt('/buy/personal-iban');

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toHaveTextContent(MISSING_CURRENCY);
    });

    expect(mockCreatePersonalIban).not.toHaveBeenCalled();
    expect(screen.queryByText(/in your own name/)).not.toBeInTheDocument();
    expect(screen.queryByText(/dedicated IBAN/)).not.toBeInTheDocument();
  });
});

describe('PersonalIbanScreen refusals of the API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('leads to the verification when the API asks for a higher KYC level', async () => {
    mockCreatePersonalIban.mockRejectedValue({ statusCode: 400, message: 'KYC level 50 or higher required' });
    renderAt('/buy/personal-iban?currency=CHF');

    fireEvent.click(await screen.findByRole('button', { name: 'Complete verification' }));
    expect(mockNavigate).toHaveBeenCalledWith('/kyc', { setRedirect: true });

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it.each([
    [{ statusCode: 400, message: 'Currency not supported' }, 'Currency not supported'],
    [{ statusCode: 400 }, 'Unknown error'],
    [{ statusCode: 500, message: 'KYC level could not be read' }, 'KYC level could not be read'],
  ])('shows the error %j and asks again on request', async (error, message) => {
    mockCreatePersonalIban.mockRejectedValueOnce(error).mockResolvedValueOnce(MOCK_IBAN);
    renderAt('/buy/personal-iban?currency=CHF');

    expect(await screen.findByTestId('error-hint')).toHaveTextContent(message);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(MOCK_IBAN.iban)).toBeInTheDocument();
    expect(mockCreatePersonalIban).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });
});
