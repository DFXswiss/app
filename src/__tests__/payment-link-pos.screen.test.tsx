// Unit tests for PaymentLinkPosScreen (/pl/pos): the checkout of a merchant, who signs in with an access key, creates and
// cancels payments and sees the latest transactions of the link.

const mockCopy = jest.fn();
const mockContext: Record<string, unknown> = {};
let mockFormData: Record<string, unknown> = {};
let mockRules: Record<string, unknown[]> = {};

jest.mock('@dfx.swiss/react', () => ({
  PaymentLinkPaymentStatus: {
    PENDING: 'Pending',
    COMPLETED: 'Completed',
    CANCELLED: 'Cancelled',
    EXPIRED: 'Expired',
  },
  Utils: {
    createRules: (rules: Record<string, unknown[]>) => (mockRules = rules),
    formatAmount: (amount: number) => amount.toFixed(2),
  },
  Validations: { Required: 'required', Custom: (validate: unknown) => validate },
}));

jest.mock('@dfx.swiss/react-components', () => {
  const Block = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    AlignContent: { RIGHT: 'right' },
    Form: ({ children, onSubmit }: { children: React.ReactNode; onSubmit: () => void }) => (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        {children}
      </form>
    ),
    SpinnerSize: { LG: 'lg' },
    StyledButton: ({ label, onClick, isLoading }: { label: string; onClick: () => void; isLoading?: boolean }) => (
      <button type="button" onClick={onClick} data-loading={String(isLoading)}>
        {label}
      </button>
    ),
    StyledButtonColor: { STURDY_WHITE: 'white' },
    StyledButtonWidth: { FULL: 'full' },
    StyledDataTable: Block,
    StyledDataTableRow: ({ label, children }: { label?: string; children?: React.ReactNode }) => (
      <div data-testid={label ? `row-${label}` : 'transaction'}>
        {label}
        {children}
      </div>
    ),
    StyledInput: ({ label }: { label: string }) => <input aria-label={label} />,
    StyledLoadingSpinner: () => <div data-testid="spinner" />,
    StyledVerticalStack: Block,
  };
});

jest.mock('react-hook-form', () => ({
  useForm: () => ({
    control: {},
    handleSubmit: (fn: (data: unknown) => void) => () => fn(mockFormData),
    formState: { errors: {}, isValid: true },
  }),
}));

jest.mock('react-icons/go', () => ({
  GoCheckCircleFill: ({ size }: { size?: number }) => <i data-testid={size ? 'success' : 'icon-completed'} />,
  GoClockFill: () => <i data-testid="icon-pending" />,
  GoXCircleFill: () => <i data-testid="icon-ended" />,
}));

jest.mock('src/components/circular-countdown', () => ({
  CircularCountdown: ({ duration }: { duration: number }) => <div data-testid="countdown">{duration}</div>,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

jest.mock('src/components/modal', () => ({
  Modal: ({ isOpen, onClose, children }: { isOpen: boolean; onClose: () => void; children: React.ReactNode }) =>
    isOpen ? (
      <div data-testid="modal">
        <button type="button" onClick={onClose}>
          Close
        </button>
        {children}
      </div>
    ) : null,
}));

jest.mock('src/components/payment/qr-code', () => ({
  QrBasic: ({ data }: { data: string }) => <div data-testid="qr">{data}</div>,
}));

jest.mock('src/contexts/payment-link-pos.context', () => ({ usePaymentPosContext: () => mockContext }));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) => key,
  }),
}));

jest.mock('src/hooks/clipboard.hook', () => ({ useClipboard: () => ({ copy: mockCopy }) }));

jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));

jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: undefined }) }));

jest.mock('src/util/lnurl', () => ({
  Lnurl: { encode: (url: string) => `encoded(${url})`, prependLnurl: (lnurl: string) => `link:${lnurl}` },
}));

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import PaymentLinkPosScreen from 'src/screens/payment-link-pos.screen';

const NOW = new Date('2026-12-26T12:00:00Z');

function button(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

async function renderScreen(context: Record<string, unknown> = {}): Promise<HTMLElement> {
  Object.assign(mockContext, context);
  let container!: HTMLElement;
  await act(async () => {
    container = render(<PaymentLinkPosScreen />).container;
  });
  return container;
}

describe('PaymentLinkPosScreen', () => {
  const createPayment = jest.fn();
  const cancelPayment = jest.fn();
  const checkAuthentication = jest.fn();
  const fetchTransactionHistory = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    mockFormData = {};
    fetchTransactionHistory.mockResolvedValue(undefined);
    Object.assign(mockContext, {
      error: undefined,
      isLoading: false,
      isAuthenticated: true,
      payRequest: { displayName: 'Cafe', currency: 'chf' },
      paymentLinkApiUrl: 'https://api.example.com/pl_1',
      posUrl: undefined,
      paymentStatus: 'NoPayment',
      createPayment,
      cancelPayment,
      checkAuthentication,
      fetchTransactionHistory,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('page', () => {
    it('shows the error of the link alone', async () => {
      await renderScreen({ error: 'Invalid payment link' });

      expect(screen.getByText('Invalid payment link')).toBeInTheDocument();
      expect(screen.queryByTestId('qr')).not.toBeInTheDocument();
    });

    it.each([
      ['no pay request is there', { payRequest: undefined }],
      ['the link loads', { isLoading: true }],
    ])('shows the spinner while %s', async (_case, context) => {
      await renderScreen(context);

      expect(screen.getByTestId('spinner')).toBeInTheDocument();
      expect(screen.queryByTestId('qr')).not.toBeInTheDocument();
    });

    it.each([
      ['https://api.example.com/pl_1', 'link:encoded(https://api.example.com/pl_1)'],
      [undefined, 'link:encoded()'],
    ])('shows the name and the QR code of the link %s', async (paymentLinkApiUrl, expected) => {
      await renderScreen({ paymentLinkApiUrl });

      expect(screen.getByText('Cafe')).toBeInTheDocument();
      expect(screen.getByTestId('qr')).toHaveTextContent(expected);
    });

    it('copies the link of the checkout', async () => {
      await renderScreen({ posUrl: 'https://app.example.com/pl/pos?key=secret' });

      fireEvent.click(button('Copy POS link'));

      expect(mockCopy).toHaveBeenCalledWith('https://app.example.com/pl/pos?key=secret');
      expect(button('Copy POS link')).toHaveAttribute('data-loading', 'true');

      await act(async () => jest.advanceTimersByTime(200));

      expect(button('Copy POS link')).toHaveAttribute('data-loading', 'false');
    });

    it('offers no copy without a link of the checkout', async () => {
      await renderScreen();

      expect(screen.queryByRole('button', { name: 'Copy POS link' })).not.toBeInTheDocument();
    });
  });

  describe('create a payment', () => {
    it('creates the payment through the button and stays loading', async () => {
      createPayment.mockResolvedValue(undefined);
      mockFormData = { amount: 5 };
      await renderScreen();

      await act(async () => fireEvent.click(button('Create Payment')));

      expect(createPayment).toHaveBeenCalledWith({ amount: 5 });
      expect(button('Create Payment')).toHaveAttribute('data-loading', 'true');
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it('creates the payment through the form', async () => {
      createPayment.mockResolvedValue(undefined);
      mockFormData = { amount: 7 };
      const container = await renderScreen();

      await act(async () => {
        fireEvent.submit(container.querySelector('form') as HTMLFormElement);
      });

      expect(createPayment).toHaveBeenCalledWith({ amount: 7 });
    });

    it.each([
      [{ message: 'Amount too low' }, 'Amount too low'],
      [{}, 'Unknown error'],
    ])('shows the failure %j', async (failure, message) => {
      createPayment.mockRejectedValue(failure);
      await renderScreen();

      await act(async () => fireEvent.click(button('Create Payment')));

      expect(screen.getByTestId('error-hint')).toHaveTextContent(message);
      expect(button('Create Payment')).toHaveAttribute('data-loading', 'false');
    });

    it('takes only a number as the amount', async () => {
      await renderScreen();

      const [required, isNumber] = mockRules.amount as [string, (value: string) => boolean | string];

      expect(required).toBe('required');
      expect(isNumber('12.50')).toBe(true);
      expect(isNumber('abc')).toBe('pattern');
    });

    it('shows the success of a completed payment for two seconds, then the form', async () => {
      await renderScreen({ paymentStatus: 'Completed' });

      expect(screen.getByTestId('success')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Create Payment' })).not.toBeInTheDocument();

      await act(async () => jest.advanceTimersByTime(2000));

      expect(screen.queryByTestId('success')).not.toBeInTheDocument();
      expect(button('Create Payment')).toBeInTheDocument();
    });
  });

  describe('pending payment', () => {
    const payRequest = {
      displayName: 'Cafe',
      quote: { expiration: '2026-12-26T12:01:30Z' },
      requestedAmount: { asset: 'CHF', amount: 12 },
    };

    it('shows the remaining time and the amount', async () => {
      await renderScreen({ paymentStatus: 'Pending', payRequest });

      expect(screen.getByTestId('countdown')).toHaveTextContent('90');
      expect(screen.getByTestId('row-Amount')).toHaveTextContent('CHF 12.-');
    });

    it('shows no time left without an expiration and no currency without an asset', async () => {
      await renderScreen({
        paymentStatus: 'Pending',
        payRequest: { displayName: 'Cafe', quote: {}, requestedAmount: { amount: 12 } },
      });

      expect(screen.getByTestId('countdown').textContent).toBe('0');
      expect(screen.getByTestId('row-Amount').textContent).toBe('Amount 12.-');
    });

    it('cancels the payment', async () => {
      let resolve: () => void = () => undefined;
      cancelPayment.mockReturnValue(new Promise<void>((r) => (resolve = r)));
      await renderScreen({ paymentStatus: 'Pending', payRequest });

      fireEvent.click(button('Cancel'));

      expect(cancelPayment).toHaveBeenCalledTimes(1);
      expect(button('Cancel')).toHaveAttribute('data-loading', 'true');

      await act(async () => resolve());

      expect(button('Cancel')).toHaveAttribute('data-loading', 'false');
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it.each([
      [{ message: 'Payment already completed' }, 'Payment already completed'],
      [{}, 'Unknown error'],
    ])('shows the failure %j of the cancellation', async (failure, message) => {
      cancelPayment.mockRejectedValue(failure);
      await renderScreen({ paymentStatus: 'Pending', payRequest });

      await act(async () => fireEvent.click(button('Cancel')));

      expect(screen.getByTestId('error-hint')).toHaveTextContent(message);
      expect(button('Cancel')).toHaveAttribute('data-loading', 'false');
    });
  });

  describe('latest transactions', () => {
    const payment = (id: string, status: string, date: Date) => ({ id, status, currency: 'chf', amount: 3, date });

    it('shows the spinner until the history is there', async () => {
      fetchTransactionHistory.mockReturnValue(new Promise(() => undefined));
      await renderScreen();

      expect(screen.getByTestId('spinner')).toBeInTheDocument();
      expect(screen.queryByText('Latest transactions')).not.toBeInTheDocument();
    });

    it.each([
      [{ message: 'Forbidden' }, 'Forbidden'],
      [{}, 'Unknown error'],
    ])('shows the failure %j of the history', async (failure, message) => {
      fetchTransactionHistory.mockRejectedValue(failure);
      await renderScreen();

      expect(screen.getByTestId('error-hint')).toHaveTextContent(message);
    });

    it('names a link without a history as one without transactions', async () => {
      await renderScreen();

      expect(screen.getByTestId('row-No transactions yet')).toBeInTheDocument();
      expect(screen.queryByTestId('row-Total amount')).not.toBeInTheDocument();
    });

    it('shows each payment with its state, amount and time, today with the hour and before with the day', async () => {
      const yesterday = new Date(NOW.getTime() - 24 * 60 * 60 * 1000);
      fetchTransactionHistory.mockResolvedValue({
        payments: [
          payment('1', 'Pending', NOW),
          payment('2', 'Completed', yesterday),
          payment('3', 'Cancelled', yesterday),
          payment('4', 'Expired', yesterday),
        ],
        totalCompletedAmount: 3,
      });
      await renderScreen();

      const rows = screen.getAllByTestId('transaction');
      expect(rows).toHaveLength(4);
      expect(rows[0]).toHaveTextContent('Pending');
      expect(rows[0]).toHaveTextContent('CHF 3.-');
      expect(rows[0]).toHaveTextContent(NOW.toLocaleTimeString());
      expect(rows[1]).toHaveTextContent(yesterday.toLocaleDateString());
      ['icon-pending', 'icon-completed', 'icon-ended', 'icon-ended'].forEach((icon, index) =>
        expect(within(rows[index]).getByTestId(icon)).toBeInTheDocument(),
      );
    });

    it.each([
      [{ currency: 'chf' }, 'Total amountCHF 3.-'],
      [{ requestedAmount: { asset: 'EUR' } }, 'Total amountEUR 3.-'],
      [{}, 'Total amount 3.-'],
    ])('shows the total in the currency of the pay request %j', async (payRequest, expected) => {
      fetchTransactionHistory.mockResolvedValue({ payments: [], totalCompletedAmount: 3 });
      await renderScreen({ payRequest });

      expect(screen.getByTestId('row-Total amount').textContent).toBe(expected);
    });
  });

  describe('authentication', () => {
    async function openForm(): Promise<HTMLElement> {
      await renderScreen({ isAuthenticated: false });
      fireEvent.click(button('Authenticate'));
      return screen.getByTestId('modal');
    }

    it('shows neither the form of a payment nor the transactions before it', async () => {
      await renderScreen({ isAuthenticated: false });

      expect(screen.queryByRole('button', { name: 'Create Payment' })).not.toBeInTheDocument();
      expect(fetchTransactionHistory).not.toHaveBeenCalled();
      expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
      expect(mockRules).toEqual({ key: ['required'] });
    });

    it.each([['Close'], ['Cancel']])('closes the form with %s', async (name) => {
      const modal = await openForm();

      fireEvent.click(within(modal).getByRole('button', { name }));

      expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
    });

    it('checks the access key through the button and ends loading', async () => {
      let resolve: () => void = () => undefined;
      checkAuthentication.mockReturnValue(new Promise<void>((r) => (resolve = r)));
      mockFormData = { key: 'secret' };
      const modal = await openForm();
      const submit = within(modal).getByRole('button', { name: 'Authenticate' });

      fireEvent.click(submit);

      expect(checkAuthentication).toHaveBeenCalledWith('secret');
      expect(submit).toHaveAttribute('data-loading', 'true');

      await act(async () => resolve());

      expect(submit).toHaveAttribute('data-loading', 'false');
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it.each([
      [{ message: 'Unauthorized' }, 'Unauthorized'],
      [{}, 'Unknown error'],
    ])('shows the failure %j of the form', async (failure, message) => {
      checkAuthentication.mockRejectedValue(failure);
      mockFormData = { key: 'wrong' };
      const modal = await openForm();

      await act(async () => {
        fireEvent.submit(modal.querySelector('form') as HTMLFormElement);
      });

      expect(checkAuthentication).toHaveBeenCalledWith('wrong');
      expect(screen.getByTestId('error-hint')).toHaveTextContent(message);
    });
  });
});
