const mockCloseServices = jest.fn();
const mockCopy = jest.fn();

jest.mock('@dfx.swiss/react', () => ({}));
// passkey-submit reads its texts from passkey-host, which names the package's relying parties.
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

jest.mock('@dfx.swiss/react-components', () => ({
  CopyButton: ({ onCopy }: { onCopy: () => void }) => (
    <button type="button" onClick={onCopy}>
      copy
    </button>
  ),
  DfxIcon: () => <div data-testid="completion-icon" />,
  IconColor: { BLUE: 'blue' },
  IconSize: { XXL: 'xxl' },
  IconVariant: { PROCESS_DONE: 'process-done' },
  StyledButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledHorizontalStack: ({ children }: any) => <div>{children}</div>,
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

jest.mock('src/contexts/window.context', () => ({ useWindowContext: () => ({ width: 1000 }) }));
jest.mock('../contexts/app-handling.context', () => ({
  CloseType: { SELL: 'sell', CANCEL: 'cancel' },
  useAppHandlingContext: () => ({ closeServices: mockCloseServices }),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_namespace: string, text: string) => text }),
}));
jest.mock('../hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: mockCopy }) }));
jest.mock('../util/utils', () => ({ blankedAddress: (value: string) => value }));
jest.mock('../components/payment/test-simulation', () => ({
  SimulatePayout: ({ sell }: { sell: { routeId: number } }) => <div data-testid="simulate-payout">{sell.routeId}</div>,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { SellCompletion } from '../components/payment/sell-completion';

describe('SellCompletion', () => {
  beforeEach(() => jest.clearAllMocks());

  it('offers the payout simulation for the sell route and shows the transaction hash', () => {
    const paymentInfo = { id: 1, routeId: 88 } as never;
    render(<SellCompletion paymentInfo={paymentInfo} navigateOnClose={false} txId="txid-1" />);

    expect(screen.getByTestId('simulate-payout')).toHaveTextContent('88');
    expect(screen.getByText('txid-1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'copy' }));
    expect(mockCopy).toHaveBeenCalledWith('txid-1');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockCloseServices).toHaveBeenCalledWith({ type: 'sell', isComplete: true, sell: paymentInfo }, false);
    expect(screen.queryByTestId('simulate-payout')).not.toBeInTheDocument();
  });

  it('closes into the passkey wallet on its sell page, without the close channels of the app', () => {
    const onClose = jest.fn();
    render(<SellCompletion paymentInfo={{ id: 1, routeId: 88 } as never} navigateOnClose={false} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockCloseServices).not.toHaveBeenCalled();
  });

  it('promises nothing for a payment with an open outcome and keeps its transaction and Close', () => {
    render(
      <SellCompletion paymentInfo={{ id: 1, routeId: 88 } as never} navigateOnClose={false} txId="t-1" notFinal />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Sale sent, outcome open');
    expect(screen.getByRole('alert')).toHaveTextContent('please do not pay again');
    expect(screen.getByText('t-1')).toBeInTheDocument();
    expect(screen.queryByTestId('completion-icon')).not.toBeInTheDocument();
    expect(screen.queryByText(/You are all set/)).not.toBeInTheDocument();
    expect(screen.queryByText(/We will inform you by email/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('simulate-payout')).not.toBeInTheDocument();
    // Review 2 at 13892493: neither paid (`isComplete: true`) nor pay again (`false`) for an open outcome.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockCloseServices).toHaveBeenCalledTimes(1);
    expect(mockCloseServices).toHaveBeenCalledWith({ type: 'cancel' }, false);
  });

  // Review 2 at b82aa665: a payment that is being or was cancelled pays nothing to DFX.
  it.each(['Sale cancelled', 'Sale is being cancelled…'])(
    'shows «%s» alone for a cancelled payment: no success, no promise, and it decides over an open outcome',
    (title) => {
      render(
        <SellCompletion
          paymentInfo={{ id: 1, routeId: 88 } as never}
          navigateOnClose={false}
          txId="t-1"
          cancelled={title}
          notFinal
        />,
      );
      expect(screen.getByTestId('sell-cancelled')).toHaveTextContent(title);
      expect(screen.getByRole('status')).toHaveTextContent(title);
      expect(screen.getByText('t-1')).toBeInTheDocument();
      expect(screen.queryByTestId('sell-not-final')).not.toBeInTheDocument();
      expect(screen.queryByTestId('completion-icon')).not.toBeInTheDocument();
      expect(screen.queryByText(/You are all set/)).not.toBeInTheDocument();
      expect(screen.queryByText(/We will inform you by email/)).not.toBeInTheDocument();
      expect(screen.queryByText(/we will transfer your money/)).not.toBeInTheDocument();
      expect(screen.queryByTestId('simulate-payout')).not.toBeInTheDocument();
      // Review 2 at 292cb89e: the caller learns of no sale, neither an executed one nor one it has to pay.
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(mockCloseServices).toHaveBeenCalledTimes(1);
      expect(mockCloseServices).toHaveBeenCalledWith({ type: 'cancel' }, false);
    },
  );

  it('explains the payout while no transaction hash exists', () => {
    render(<SellCompletion paymentInfo={{ id: 1, routeId: 5 } as never} navigateOnClose />);
    expect(
      screen.getByText(/As soon as the transaction arrives in our wallet, we will transfer your money/),
    ).toBeInTheDocument();
  });
});
