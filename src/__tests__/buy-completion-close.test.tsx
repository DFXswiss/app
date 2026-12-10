const mockCloseServices = jest.fn();
const mockNavigate = jest.fn();
const mockUseAppHandlingContext = jest.fn();

jest.mock('@dfx.swiss/react', () => ({}));

jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: () => <div data-testid="completion-icon" />,
  IconColor: { BLUE: 'blue' },
  IconSize: { XXL: 'xxl' },
  IconVariant: { PROCESS_DONE: 'process-done' },
  SpinnerSize: { LG: 'lg' },
  StyledButton: ({ label, onClick }: any) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

jest.mock('../contexts/app-handling.context', () => ({
  CloseType: { BUY: 'buy' },
  useAppHandlingContext: () => mockUseAppHandlingContext(),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
  }),
}));

jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

jest.mock('../components/edit/mail.edit', () => ({
  MailEdit: ({ onSubmit, infoText }: { onSubmit: () => void; infoText: string }) => (
    <div data-testid="mail-edit">
      <p>{infoText}</p>
      <button type="button" onClick={onSubmit}>
        Save mail
      </button>
    </div>
  ),
}));
jest.mock('../components/payment/test-simulation', () => ({
  SimulatePayment: ({ buy }: { buy: { id: number } }) => <div data-testid="simulate-payment">{buy.id}</div>,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { BuyCompletion } from '../components/payment/buy-completion';

describe('BuyCompletion close handling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('passes the same payment information to the successful close channel', () => {
    const paymentInfo = { id: 42 } as any;
    mockCloseServices.mockReturnValue(true);
    mockUseAppHandlingContext.mockReturnValue({ closeServices: mockCloseServices });

    renderCompletion(paymentInfo);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(mockCloseServices).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'buy', isComplete: true, buy: paymentInfo }),
      expect.anything(),
    );
    expect(mockCloseServices.mock.calls[0][0].buy).toBe(paymentInfo);
  });

  it('offers the payment simulation for the shown buy and none without payment information', () => {
    mockUseAppHandlingContext.mockReturnValue({ closeServices: mockCloseServices });
    const view = renderCompletion({ id: 42 } as any);
    expect(screen.getByTestId('simulate-payment')).toHaveTextContent('42');
    view.rerender(<BuyCompletion user={{ mail: 'user@example.com' } as any} navigateOnClose={false} />);
    expect(screen.queryByTestId('simulate-payment')).not.toBeInTheDocument();
  });

  function renderCompletion(paymentInfo = { id: 1 } as any) {
    return render(
      <BuyCompletion
        user={{ mail: 'user@example.com' } as any}
        paymentInfo={paymentInfo}
        navigateOnClose={false}
      />,
    );
  }

  it('falls back to the account without blanking the completion when no close channel fired', () => {
    mockCloseServices.mockReturnValue(false);
    // These legacy flags claim a close path exists; only the closeServices result is authoritative.
    mockUseAppHandlingContext.mockReturnValue({
      closeServices: mockCloseServices,
      isEmbedded: true,
      canClose: true,
    });
    renderCompletion();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(mockNavigate).toHaveBeenCalledWith('/account');
    expect(screen.getByTestId('completion-icon')).toBeInTheDocument();
  });

  it('does not navigate to the account when a close channel fired', () => {
    mockCloseServices.mockReturnValue(true);
    // The legacy flags deny a close path, so the old flag-based implementation would navigate.
    mockUseAppHandlingContext.mockReturnValue({
      closeServices: mockCloseServices,
      isEmbedded: false,
      canClose: false,
    });
    renderCompletion();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('completion-icon')).not.toBeInTheDocument();
  });

  it('closes into the passkey wallet on its buy page, also after a mail entry, without the app close channels', () => {
    const onClose = jest.fn();
    mockUseAppHandlingContext.mockReturnValue({ closeServices: mockCloseServices });
    const view = render(
      <BuyCompletion
        user={{ mail: 'user@example.com' } as any}
        paymentInfo={{ id: 3 } as any}
        navigateOnClose={false}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    view.rerender(
      <BuyCompletion
        user={{ mail: undefined } as any}
        paymentInfo={{ id: 3 } as any}
        navigateOnClose={false}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save mail' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(mockCloseServices).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows a spinner and nothing else while the user is not loaded', () => {
    mockUseAppHandlingContext.mockReturnValue({ closeServices: mockCloseServices });
    render(<BuyCompletion paymentInfo={{ id: 7 } as any} navigateOnClose={false} />);

    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    expect(screen.queryByTestId('completion-icon')).not.toBeInTheDocument();
    expect(screen.queryByTestId('simulate-payment')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mail-edit')).not.toBeInTheDocument();
  });

  it('asks a user without mail for an address and closes after it is submitted', () => {
    const paymentInfo = { id: 9 } as any;
    mockCloseServices.mockReturnValue(true);
    mockUseAppHandlingContext.mockReturnValue({ closeServices: mockCloseServices });
    render(<BuyCompletion user={{ mail: undefined } as any} paymentInfo={paymentInfo} navigateOnClose={true} />);

    expect(
      screen.getByText(
        'As soon as the transfer arrives in our bank account, we will transfer your asset to your wallet.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Nice! You are all set! Give us a minute to handle your transaction.'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Enter your email address if you want to be informed about the progress of any purchase or sale',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save mail' }));

    expect(mockCloseServices).toHaveBeenCalledWith({ type: 'buy', isComplete: true, buy: paymentInfo }, true);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('mail-edit')).not.toBeInTheDocument();
  });
});
