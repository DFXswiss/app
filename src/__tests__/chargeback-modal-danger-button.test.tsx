const mockGetTransactionRefundData = jest.fn();
const mockChargebackTransaction = jest.fn();
const mockSetValue = jest.fn();
const mockReset = jest.fn();

let mockFormData: Record<string, unknown> = {};
let mockIsSubmitted = false;
let mockErrors: Record<string, unknown> = {};
let mockAllowedCountries: ReadonlyArray<{ symbol: string; name: string }> | undefined = [];

jest.mock('@dfx.swiss/react', () => ({
  Utils: { createRules: (rules: unknown) => rules },
  Validations: { Required: { required: true } },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  Form: ({ children, onSubmit }: { children: React.ReactNode; onSubmit?: () => void }) => (
    <form
      data-testid="chargeback-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
    >
      {children}
    </form>
  ),
  SpinnerSize: { LG: 'lg' },
  StyledButton: ({
    label,
    onClick,
    className,
    disabled,
    isLoading,
  }: {
    label: string;
    onClick?: () => void;
    className?: string;
    disabled?: boolean;
    isLoading?: boolean;
  }) => (
    <button type="button" onClick={onClick} className={className} disabled={disabled || isLoading}>
      {label}
    </button>
  ),
  StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full' },
  StyledHorizontalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  StyledInput: ({ name }: { name: string }) => <input aria-label={name} />,
  StyledLoadingSpinner: () => <div>Loading</div>,
  StyledSearchDropdown: ({
    name,
    items,
    labelFunc,
    filterFunc,
    matchFunc,
    unmatchedMessage,
  }: {
    name: string;
    items: ReadonlyArray<{ symbol: string; name: string }>;
    labelFunc: (item: { symbol: string; name: string }) => string;
    filterFunc: (item: { symbol: string; name: string }, search: string) => boolean;
    matchFunc: (item: { symbol: string; name: string }, search?: string) => boolean;
    unmatchedMessage?: string;
  }) => (
    <div data-testid={`${name}-dropdown`} data-unmatched-message={unmatchedMessage}>
      {items.map((item) => (
        <span key={item.symbol}>
          {labelFunc(item)}:{String(filterFunc(item, ''))}:{String(filterFunc(item, 'ger'))}:
          {String(filterFunc(item, 'de'))}:{String(filterFunc(item, 'zzz'))}:
          {String(matchFunc(item, item.name.toUpperCase()))}:{String(matchFunc(item, undefined))}
        </span>
      ))}
    </div>
  ),
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('react-hook-form', () => ({
  useForm: () => ({
    control: {},
    handleSubmit: (submit: (data: Record<string, unknown>) => void) => () => submit(mockFormData),
    formState: { isSubmitted: mockIsSubmitted, errors: mockErrors },
    setValue: mockSetValue,
    reset: mockReset,
  }),
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message, code }: { message: string; code?: string }) => (
    <div data-testid="error-hint" data-code={code}>
      {message}
    </div>
  ),
}));

jest.mock('src/components/modal', () => ({
  Modal: ({ children }: { children: React.ReactNode }) => <div data-testid="modal">{children}</div>,
}));

jest.mock('src/components/refund/refund-data-table', () => ({
  RefundDataTable: () => <div data-testid="refund-data" />,
}));

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null } }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, key: string) => key,
    translateError: (key: string) => key,
    allowedCountries: mockAllowedCountries,
  }),
}));

jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    getTransactionRefundData: mockGetTransactionRefundData,
    chargebackTransaction: mockChargebackTransaction,
  }),
}));

jest.mock('src/util/validation-rules', () => ({
  ZipValidation: { required: true },
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChargebackModal } from 'src/components/compliance/chargeback-modal';

const refundData = {
  inputAmount: 100,
  inputAsset: { name: 'EUR' },
  refundAmount: 95,
  refundAsset: { name: 'EUR' },
};

function renderModal(overrides: Partial<React.ComponentProps<typeof ChargebackModal>> = {}): ReturnType<typeof render> {
  return render(
    <ChargebackModal
      isOpen
      transactionId={42}
      transactionType="BuyCrypto"
      sourceType="Bank"
      onClose={jest.fn()}
      onSuccess={jest.fn()}
      {...overrides}
    />,
  );
}

describe('ChargebackModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFormData = {
      iban: 'DE89370400440532013000',
      creditorName: 'Erika Muster',
      creditorAddress: 'Main 12',
      creditorZip: '10115',
      creditorCity: 'Berlin',
      creditorCountry: { symbol: 'DE', name: 'Germany' },
    };
    mockIsSubmitted = false;
    mockErrors = {};
    mockAllowedCountries = [{ symbol: 'DE', name: 'Germany' }];
    mockGetTransactionRefundData.mockResolvedValue(refundData);
    mockChargebackTransaction.mockResolvedValue(undefined);
  });

  it('marks Confirm refund as a wallet danger action and closes through the visible cancel action', async () => {
    const onClose = jest.fn();
    renderModal({ onClose });

    expect(await screen.findByRole('button', { name: 'Confirm refund' })).toHaveClass('dfx-wallet-danger');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(mockReset).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('clears modal state when it closes', async () => {
    const view = renderModal();
    await screen.findByTestId('refund-data');

    view.rerender(<ChargebackModal isOpen={false} transactionId={42} onClose={jest.fn()} onSuccess={jest.fn()} />);

    expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
    expect(mockReset).toHaveBeenCalled();
  });

  it('prefills every bank creditor field and exposes country filtering outcomes', async () => {
    mockGetTransactionRefundData.mockResolvedValue({
      ...refundData,
      refundTarget: 'DE89370400440532013000',
      bankDetails: {
        name: 'Erika Muster',
        address: 'Main',
        houseNumber: '12',
        zip: '10115',
        city: 'Berlin',
        country: 'DE',
      },
    });

    renderModal();
    expect(await screen.findByTestId('creditorCountry-dropdown')).toHaveTextContent(
      'Germany:true:true:true:false:true:false',
    );
    expect(screen.getByTestId('creditorCountry-dropdown')).toHaveAttribute(
      'data-unmatched-message',
      'Please select a country from the list',
    );
    expect(mockSetValue).toHaveBeenCalledWith('iban', 'DE89370400440532013000');
    expect(mockSetValue).toHaveBeenCalledWith('creditorName', 'Erika Muster');
    expect(mockSetValue).toHaveBeenCalledWith('creditorAddress', 'Main 12');
    expect(mockSetValue).toHaveBeenCalledWith('creditorZip', '10115');
    expect(mockSetValue).toHaveBeenCalledWith('creditorCity', 'Berlin');
    expect(mockSetValue).toHaveBeenCalledWith('creditorCountry', { symbol: 'DE', name: 'Germany' });
  });

  it('does not invent missing bank values or an unknown country', async () => {
    mockGetTransactionRefundData.mockResolvedValue({
      ...refundData,
      bankDetails: { houseNumber: '12', country: 'ZZ' },
    });

    renderModal();
    await screen.findByTestId('refund-data');

    expect(mockSetValue).toHaveBeenCalledWith('creditorAddress', '12');
    expect(mockSetValue).not.toHaveBeenCalledWith('creditorCountry', expect.anything());
    expect(screen.getByTestId('creditorCountry-dropdown')).toHaveTextContent('Germany');
  });

  it('renders an empty country picker when settings have no country list', async () => {
    mockAllowedCountries = undefined;
    mockGetTransactionRefundData.mockResolvedValue({ ...refundData, bankDetails: {} });

    renderModal();
    await screen.findByTestId('refund-data');

    expect(screen.getByTestId('creditorCountry-dropdown')).toBeEmptyDOMElement();
  });

  it('prefills the crypto target selected by transaction type and by source type', async () => {
    mockGetTransactionRefundData.mockResolvedValue({ ...refundData, refundTarget: '0xrefund' });
    const first = renderModal({ transactionType: 'BuyFiat' });
    await screen.findByLabelText('refundAddress');
    expect(mockSetValue).toHaveBeenCalledWith('refundAddress', '0xrefund');
    first.unmount();

    mockSetValue.mockClear();
    renderModal({ transactionType: 'Sell', sourceType: 'CryptoInput' });
    await waitFor(() => expect(mockSetValue).toHaveBeenCalledWith('refundAddress', '0xrefund'));
  });

  it('leaves the crypto target empty when the API returns none', async () => {
    renderModal({ transactionType: 'BuyFiat' });
    await screen.findByLabelText('refundAddress');

    expect(mockSetValue).not.toHaveBeenCalledWith('refundAddress', expect.anything());
  });

  it('shows mapped, raw and fallback loading errors', async () => {
    mockGetTransactionRefundData.mockRejectedValueOnce(new Error('Transaction already charged back'));
    const first = renderModal();
    expect(await screen.findByTestId('error-hint')).toHaveTextContent(
      'This refund has already been approved or paid out and cannot be submitted again.',
    );
    first.unmount();

    mockGetTransactionRefundData.mockRejectedValueOnce(new Error('Server unavailable'));
    const second = renderModal();
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Server unavailable');
    second.unmount();

    mockGetTransactionRefundData.mockRejectedValueOnce('offline');
    renderModal();
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Failed to load refund data');
  });

  it('submits bank creditor data and a valid manual amount', async () => {
    const onSuccess = jest.fn();
    mockFormData = {
      iban: 'DE89370400440532013000',
      creditorName: 'Erika Muster',
      creditorAddress: 'Main 12',
      creditorZip: '10115',
      creditorCity: 'Berlin',
      creditorCountry: { symbol: 'DE', name: 'Germany' },
    };
    renderModal({ onSuccess });
    await screen.findByTestId('refund-data');
    fireEvent.change(screen.getByPlaceholderText('95 EUR'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));

    await waitFor(() =>
      expect(mockChargebackTransaction).toHaveBeenCalledWith(42, {
        refundTarget: 'DE89370400440532013000',
        creditorData: {
          name: 'Erika Muster',
          address: 'Main 12',
          zip: '10115',
          city: 'Berlin',
          country: 'DE',
        },
        chargebackAmount: 50,
      }),
    );
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  });

  it('submits crypto and card refunds with their visible mode-specific outcomes', async () => {
    mockFormData = { refundAddress: '0xrefund' };
    const crypto = renderModal({ transactionType: 'BuyFiat' });
    await screen.findByLabelText('refundAddress');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    await waitFor(() =>
      expect(mockChargebackTransaction).toHaveBeenCalledWith(42, {
        refundTarget: '0xrefund',
        creditorData: undefined,
        chargebackAmount: undefined,
      }),
    );
    crypto.unmount();

    mockChargebackTransaction.mockClear();
    renderModal({ transactionType: 'Sell', sourceType: 'CheckoutTx' });
    expect(await screen.findByText('Refund will be processed back to the original card.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    await waitFor(() =>
      expect(mockChargebackTransaction).toHaveBeenCalledWith(42, {
        refundTarget: undefined,
        creditorData: undefined,
        chargebackAmount: undefined,
      }),
    );
  });

  it('rejects invalid manual amounts and ignores non-numeric edits', async () => {
    renderModal();
    await screen.findByTestId('refund-data');
    const amount = screen.getByPlaceholderText('95 EUR');

    fireEvent.change(amount, { target: { value: 'abc' } });
    expect(amount).toHaveValue('');
    fireEvent.change(amount, { target: { value: '0' } });
    expect(screen.getByText('Amount must be greater than 0')).toBeInTheDocument();
    fireEvent.submit(screen.getByTestId('chargeback-form'));
    expect(mockChargebackTransaction).not.toHaveBeenCalled();

    fireEvent.change(amount, { target: { value: '101' } });
    expect(screen.getByText(/Amount must not exceed the transaction amount/)).toHaveTextContent('100 EUR');
    fireEvent.submit(screen.getByTestId('chargeback-form'));
    expect(mockChargebackTransaction).not.toHaveBeenCalled();

    fireEvent.change(amount, { target: { value: '' } });
    expect(screen.queryByText('Amount must be greater than 0')).not.toBeInTheDocument();
  });

  it('shows empty amount fallbacks when refund and input assets are absent', async () => {
    mockGetTransactionRefundData.mockResolvedValue({
      ...refundData,
      inputAsset: undefined,
      refundAmount: undefined,
      refundAsset: undefined,
    });

    const view = renderModal();
    await screen.findByTestId('refund-data');
    const amount = view.container.querySelector<HTMLInputElement>('input[inputmode="decimal"]');
    if (!amount) throw new Error('Manual refund amount field not rendered');
    expect(amount).toHaveAttribute('placeholder', ' ');

    fireEvent.change(amount, { target: { value: '101' } });
    const error = screen.getByText(/Amount must not exceed the transaction amount/);
    expect(error).toHaveTextContent(/Amount must not exceed the transaction amount \(100\s*\)/);
    expect(error).not.toHaveTextContent('EUR');
  });

  it('does not submit after the transaction id is removed', async () => {
    const view = renderModal();
    await screen.findByTestId('refund-data');
    view.rerender(<ChargebackModal isOpen transactionId={undefined} onClose={jest.fn()} onSuccess={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    expect(mockChargebackTransaction).not.toHaveBeenCalled();
  });

  it('shows mapped, raw and fallback submit errors without reporting success', async () => {
    const onSuccess = jest.fn();
    mockChargebackTransaction.mockRejectedValueOnce(new Error('Transaction already charged back'));
    const first = renderModal({ onSuccess });
    await screen.findByTestId('refund-data');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' })));
    expect(await screen.findByTestId('error-hint')).toHaveTextContent(
      'This refund has already been approved or paid out and cannot be submitted again.',
    );
    first.unmount();

    mockChargebackTransaction.mockRejectedValueOnce(new Error('Server unavailable'));
    const second = renderModal({ onSuccess });
    await screen.findByTestId('refund-data');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' })));
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Server unavailable');
    second.unmount();

    mockChargebackTransaction.mockRejectedValueOnce('offline');
    renderModal({ onSuccess });
    await screen.findByTestId('refund-data');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' })));
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Chargeback failed');
    expect(onSuccess).not.toHaveBeenCalled();
  });

  // ErrorHint finds the blocked-bank hint by the code (BIC_NOT_ALLOWED); the modal hands it on with the message.
  it('passes the code of a coded submit refusal on to the error hint', async () => {
    mockChargebackTransaction.mockRejectedValueOnce(
      Object.assign(new Error('BIC not allowed'), { statusCode: 400, code: 'BIC_NOT_ALLOWED' }),
    );
    renderModal();
    await screen.findByTestId('refund-data');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' })));

    const hint = await screen.findByTestId('error-hint');
    expect(hint).toHaveTextContent('BIC not allowed');
    expect(hint).toHaveAttribute('data-code', 'BIC_NOT_ALLOWED');
  });

  it('passes the code of a coded loading refusal on to the error hint', async () => {
    mockGetTransactionRefundData.mockRejectedValueOnce(
      Object.assign(new Error('BIC not allowed'), { statusCode: 400, code: 'BIC_NOT_ALLOWED' }),
    );
    renderModal();

    expect(await screen.findByTestId('error-hint')).toHaveAttribute('data-code', 'BIC_NOT_ALLOWED');
  });

  // A refusal without a code is shown with its message only: the bare 'BIC not allowed' is no known refusal then.
  it('passes no code for a submit refusal without one, also for the bare blocked-bank message', async () => {
    mockChargebackTransaction.mockRejectedValueOnce(new Error('BIC not allowed'));
    renderModal();
    await screen.findByTestId('refund-data');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' })));

    const hint = await screen.findByTestId('error-hint');
    expect(hint).toHaveTextContent('BIC not allowed');
    expect(hint).not.toHaveAttribute('data-code');
  });

  it('keeps Confirm refund enabled and shows no hint before a submit attempt', async () => {
    renderModal();
    expect(await screen.findByRole('button', { name: 'Confirm refund' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('announces the marked fields after a submit attempt left field errors', async () => {
    mockIsSubmitted = true;
    mockErrors = { creditorCountry: { type: 'required', message: 'required' } };
    renderModal();

    expect(await screen.findByRole('alert')).toHaveTextContent('Please complete the marked fields.');
    expect(screen.getByRole('button', { name: 'Confirm refund' })).toBeEnabled();
  });
});
