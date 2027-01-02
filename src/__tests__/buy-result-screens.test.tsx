// The result pages of a card purchase (/buy/success, /buy/failure). Both keep the way back of the header
// (CONTRIBUTING.md, "Navigation: the way back"): opened from the payment provider's redirect, it leads to /buy.

const mockNavigate = jest.fn();
const mockCloseServices = jest.fn();
const mockGetTransactionByCkoId = jest.fn();
const mockLayoutOptions = jest.fn();
const mockAddressGuard = jest.fn();
let mockParams = new URLSearchParams();

jest.mock('@dfx.swiss/react', () => ({
  useTransaction: () => ({ getTransactionByCkoId: mockGetTransactionByCkoId }),
  useUserContext: () => ({ user: { id: 1 } }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: ({ icon }: { icon: string }) => <span data-testid={`icon-${icon}`} />,
  IconColor: { BLUE: 'blue' },
  IconSize: { XXL: 'xxl' },
  IconVariant: { PROCESS_FAILED: 'process-failed' },
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="spinner" />,
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  StyledButtonWidth: { FULL: 'full' },
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('react-router-dom', () => ({
  useSearchParams: () => [mockParams],
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('src/components/payment/buy-completion', () => ({
  BuyCompletion: ({ navigateOnClose }: { navigateOnClose: boolean }) => (
    <div data-testid="buy-completion">{String(navigateOnClose)}</div>
  ),
}));

jest.mock('src/contexts/app-handling.context', () => ({
  CloseType: { BUY: 'buy' },
  useAppHandlingContext: () => ({ closeServices: mockCloseServices }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, key: string) => key }),
}));

jest.mock('src/hooks/guard.hook', () => ({
  useAddressGuard: (...args: unknown[]) => mockAddressGuard(...args),
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockLayoutOptions(options),
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import BuyFailureScreen from 'src/screens/buy-failure.screen';
import BuySuccessScreen from 'src/screens/buy-success.screen';

describe('BuyFailureScreen', () => {
  beforeEach(() => jest.clearAllMocks());

  it('keeps the way back of the header and retries the purchase', () => {
    render(<BuyFailureScreen />);
    expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'Failed!', textStart: true });
    expect(mockLayoutOptions.mock.calls[0][0]).not.toHaveProperty('backButton');
    expect(screen.getByText('Your payment has failed. Please try again.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mockNavigate).toHaveBeenCalledWith('/buy');
  });
});

describe('BuySuccessScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    mockParams = new URLSearchParams();
  });

  it('shows the completion with the way back of the header without a card payment', () => {
    render(<BuySuccessScreen />);
    expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'Done!', textStart: true });
    expect(mockLayoutOptions.mock.calls[0][0]).not.toHaveProperty('backButton');
    expect(mockAddressGuard).toHaveBeenCalledWith('/', true);
    expect(screen.getByTestId('buy-completion')).toHaveTextContent('true');
    expect(mockGetTransactionByCkoId).not.toHaveBeenCalled();
    expect(mockCloseServices).not.toHaveBeenCalled();
  });

  it('waits for the card payment, reports it complete and opens its transaction', async () => {
    mockParams = new URLSearchParams('cko-payment-id=pay_1&cko-session-id=s');
    mockGetTransactionByCkoId.mockResolvedValue({ uid: 'T1' });
    render(<BuySuccessScreen />);
    expect(mockLayoutOptions).toHaveBeenCalledWith({ title: 'Buy', textStart: true });
    expect(mockAddressGuard).toHaveBeenCalledWith('/', false);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(mockCloseServices).toHaveBeenCalledWith({ type: 'buy', isComplete: true }, false);
    await act(async () => undefined);
    expect(mockNavigate).toHaveBeenCalledWith(
      { pathname: '/tx/T1' },
      { clearParams: ['cko-payment-id', 'cko-session-id'] },
    );
  });

  it('asks again while the transaction is not there yet (404)', async () => {
    jest.useFakeTimers();
    mockParams = new URLSearchParams('cko-payment-id=pay_2');
    mockGetTransactionByCkoId.mockRejectedValueOnce({ statusCode: 404 }).mockResolvedValueOnce({ uid: 'T2' });
    render(<BuySuccessScreen />);
    await act(async () => undefined);
    expect(mockGetTransactionByCkoId).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(mockGetTransactionByCkoId).toHaveBeenCalledTimes(2);
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/tx/T2' }, expect.anything());
  });

  it('shows another error, and a generic one without a message', async () => {
    mockParams = new URLSearchParams('cko-payment-id=pay_3');
    mockGetTransactionByCkoId.mockRejectedValueOnce({ statusCode: 400, message: 'Server error' });
    const view = render(<BuySuccessScreen />);
    await act(async () => undefined);
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Server error');
    view.unmount();

    mockGetTransactionByCkoId.mockRejectedValueOnce({ statusCode: 400 });
    render(<BuySuccessScreen />);
    await act(async () => undefined);
    expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
  });
});

// One failed answer that can pass (a network error or a 5xx) must not end the wait for the card payment with an error.
describe('BuySuccessScreen after a failed answer that can pass', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    mockParams = new URLSearchParams('cko-payment-id=pay_4');
  });

  it('asks for the card payment again and opens its transaction, without an error', async () => {
    mockGetTransactionByCkoId
      .mockRejectedValueOnce({ statusCode: 503, message: 'Service Unavailable' })
      .mockResolvedValueOnce({ uid: 'T4' });
    render(<BuySuccessScreen />);

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/tx/T4' }, expect.anything()), {
      timeout: 3000,
    });
    expect(mockGetTransactionByCkoId).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });
});
