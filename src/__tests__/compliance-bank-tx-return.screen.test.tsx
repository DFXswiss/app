// Unit tests for ComplianceBankTxReturnScreen: error mapping and pending-approval banner.

const mockGetTransactionRefundData = jest.fn();
const mockChargebackTransaction = jest.fn();
const mockGoBack = jest.fn();
const mockUseComplianceGuard = jest.fn();
const mockTranslate = jest.fn((ns: string, key: string) => key);
const mockSetValue = jest.fn();

let mockLocationState: unknown = undefined;
let mockRouteId: string | undefined = '9002';
let mockIsSubmitted = false;
let mockErrors: Record<string, unknown> = {};
let mockAllowedCountries: ReadonlyArray<{ symbol: string; name: string }> = [{ symbol: 'DE', name: 'Germany' }];
let mockFormData = {
  iban: 'DE89370400440532013000',
  creditorName: 'Erika Muster',
  creditorStreet: 'Main',
  creditorHouseNumber: '1',
  creditorZip: '10115',
  creditorCity: 'Berlin',
  creditorCountry: { symbol: 'DE' },
};

jest.mock('@dfx.swiss/react', () => ({
  Country: {},
  Utils: { createRules: (r: unknown) => r },
  Validations: { Required: { required: true } },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  Form: ({ children }: { children: React.ReactNode }) => <form>{children}</form>,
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
  StyledButtonColor: { WHITE: 'white' },
  StyledButtonWidth: { FULL: 'full', MD: 'md' },
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('react-hook-form', () => ({
  useForm: () => ({
    control: {},
    handleSubmit: (fn: (data: unknown) => void) => () => fn(mockFormData),
    formState: { isSubmitted: mockIsSubmitted, errors: mockErrors },
    setValue: mockSetValue,
  }),
}));

jest.mock('react-router-dom', () => ({
  useParams: () => ({ id: mockRouteId }),
  useLocation: () => ({ state: mockLocationState }),
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message, code }: { message: string; code?: string }) => (
    <div data-testid="error-hint" data-code={code}>
      {message}
    </div>
  ),
}));

jest.mock('src/components/refund/refund-creditor-fields', () => ({
  RefundCreditorFields: () => <div data-testid="creditor-fields" />,
}));

jest.mock('src/components/refund/refund-data-table', () => ({
  RefundDataTable: () => <div data-testid="refund-data-table" />,
}));

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null } }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: mockTranslate,
    translateError: (k: string) => k,
    allowedCountries: mockAllowedCountries,
  }),
}));

jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({
    getTransactionRefundData: mockGetTransactionRefundData,
    chargebackTransaction: mockChargebackTransaction,
  }),
}));

jest.mock('src/hooks/guard.hook', () => ({
  useComplianceGuard: (...args: unknown[]) => mockUseComplianceGuard(...args),
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: () => undefined,
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ goBack: mockGoBack }),
}));

jest.mock('src/util/validation-rules', () => ({
  ZipValidation: { required: true },
}));

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChargebackBlockReason } from 'src/dto/chargeback.dto';
import ComplianceBankTxReturnScreen from 'src/screens/compliance-bank-tx-return.screen';

const refundPayload = {
  expiryDate: '2020-01-02T01:00:00.000Z',
  fee: { dfx: 3, network: 0, bank: 2 },
  refundAmount: 95,
  refundAsset: { id: 1, name: 'EUR' },
  inputAmount: 100,
  inputAsset: { id: 1, name: 'EUR' },
  refundTarget: 'DE89370400440532013000',
  bankDetails: {
    name: 'Erika Muster',
    address: 'Main',
    houseNumber: '1',
    zip: '10115',
    city: 'Berlin',
    country: 'DE',
    iban: 'DE89370400440532013000',
  },
};

describe('ComplianceBankTxReturnScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLocationState = undefined;
    mockRouteId = '9002';
    mockIsSubmitted = false;
    mockErrors = {};
    mockAllowedCountries = [{ symbol: 'DE', name: 'Germany' }];
    mockFormData = {
      iban: 'DE89370400440532013000',
      creditorName: 'Erika Muster',
      creditorStreet: 'Main',
      creditorHouseNumber: '1',
      creditorZip: '10115',
      creditorCity: 'Berlin',
      creditorCountry: { symbol: 'DE' },
    };
    mockTranslate.mockImplementation((_ns: string, key: string) => key);
    mockGetTransactionRefundData.mockResolvedValue(refundPayload);
    mockChargebackTransaction.mockResolvedValue(undefined);
  });

  it('shows the pending-approval banner when bank details are prefilled from a user request', async () => {
    render(<ComplianceBankTxReturnScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('pending-refund-banner')).toBeInTheDocument();
    });
    expect(screen.getByText('Waiting for manual approval')).toBeInTheDocument();
    expect(screen.getByTestId('refund-data-table')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm refund' })).toHaveClass('dfx-wallet-danger');
    expect(mockSetValue).toHaveBeenCalledWith('iban', 'DE89370400440532013000');
    expect(mockSetValue).toHaveBeenCalledWith('creditorName', 'Erika Muster');
    expect(mockSetValue).toHaveBeenCalledWith('creditorStreet', 'Main');
    expect(mockSetValue).toHaveBeenCalledWith('creditorHouseNumber', '1');
    expect(mockSetValue).toHaveBeenCalledWith('creditorZip', '10115');
    expect(mockSetValue).toHaveBeenCalledWith('creditorCity', 'Berlin');
    expect(mockSetValue).toHaveBeenCalledWith('creditorCountry', { symbol: 'DE', name: 'Germany' });
  });

  it('leaves absent creditor values empty and hides the pending banner', async () => {
    mockGetTransactionRefundData.mockResolvedValueOnce({
      ...refundPayload,
      refundTarget: undefined,
      bankDetails: undefined,
    });
    render(<ComplianceBankTxReturnScreen />);

    expect(await screen.findByTestId('refund-data-table')).toBeInTheDocument();
    expect(mockSetValue).not.toHaveBeenCalled();
    expect(screen.queryByTestId('pending-refund-banner')).not.toBeInTheDocument();
  });

  it('does not prefill the creditor country when the API country is not allowed', async () => {
    mockGetTransactionRefundData.mockResolvedValueOnce({
      ...refundPayload,
      refundTarget: undefined,
      bankDetails: { name: 'Unknown Country Creditor', country: 'ZZ' },
    });
    render(<ComplianceBankTxReturnScreen />);

    expect(await screen.findByTestId('pending-refund-banner')).toHaveTextContent(
      'Creditor name: Unknown Country Creditor',
    );
    expect(mockSetValue).toHaveBeenCalledWith('creditorName', 'Unknown Country Creditor');
    expect(mockSetValue).not.toHaveBeenCalledWith('creditorCountry', expect.anything());
  });

  it('prefills present bank details without setting a missing creditor country', async () => {
    mockGetTransactionRefundData.mockResolvedValueOnce({
      ...refundPayload,
      refundTarget: undefined,
      bankDetails: {
        name: 'Countryless Creditor',
        address: 'Side Street',
        houseNumber: '7',
        zip: '8000',
        city: 'Zurich',
      },
    });
    render(<ComplianceBankTxReturnScreen />);

    expect(await screen.findByTestId('pending-refund-banner')).toHaveTextContent('Creditor name: Countryless Creditor');
    expect(mockSetValue).toHaveBeenCalledWith('creditorName', 'Countryless Creditor');
    expect(mockSetValue).toHaveBeenCalledWith('creditorStreet', 'Side Street');
    expect(mockSetValue).toHaveBeenCalledWith('creditorHouseNumber', '7');
    expect(mockSetValue).toHaveBeenCalledWith('creditorZip', '8000');
    expect(mockSetValue).toHaveBeenCalledWith('creditorCity', 'Zurich');
    expect(mockSetValue).not.toHaveBeenCalledWith('creditorCountry', expect.anything());
  });

  it('does not prefill the creditor name when bank details contain an empty name', async () => {
    mockGetTransactionRefundData.mockResolvedValueOnce({
      ...refundPayload,
      refundTarget: undefined,
      bankDetails: { name: '', country: 'ZZ' },
    });
    render(<ComplianceBankTxReturnScreen />);

    expect(await screen.findByTestId('refund-data-table')).toBeInTheDocument();
    expect(mockSetValue).not.toHaveBeenCalledWith('creditorName', expect.anything());
    expect(screen.queryByTestId('pending-refund-banner')).not.toBeInTheDocument();
  });

  it('highlights name mismatch when opened from the pending list with that block reason', async () => {
    mockLocationState = {
      pendingChargeback: {
        blockReasons: [ChargebackBlockReason.NAME_MISMATCH],
        verifiedName: 'Justus Fixture',
        completeName: 'Justus Fixture',
        creditorName: 'Erika Muster',
        chargebackAmount: 95,
        chargebackAsset: 'EUR',
      },
    };

    render(<ComplianceBankTxReturnScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('pending-refund-banner')).toBeInTheDocument();
    });
    expect(
      screen.getByText(
        'Name mismatch: the creditor name differs from the KYC name. Confirm the recipient before approving.',
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Justus Fixture').length).toBeGreaterThanOrEqual(1);
  });

  it('shows pending fallbacks for a missing creditor, null amount and absent refund asset', async () => {
    mockLocationState = {
      pendingChargeback: {
        blockReasons: [],
        verifiedName: 'Verified User',
      },
    };
    mockGetTransactionRefundData.mockResolvedValueOnce({
      ...refundPayload,
      refundAmount: null,
      refundAsset: undefined,
      bankDetails: undefined,
    });
    const first = render(<ComplianceBankTxReturnScreen />);

    const bannerWithoutAmount = await screen.findByTestId('pending-refund-banner');
    expect(bannerWithoutAmount).toHaveTextContent('Creditor name: -');
    expect(bannerWithoutAmount).not.toHaveTextContent('Requested chargeback amount');
    first.unmount();

    mockGetTransactionRefundData.mockResolvedValueOnce({
      ...refundPayload,
      refundAsset: undefined,
      bankDetails: undefined,
    });
    render(<ComplianceBankTxReturnScreen />);

    const bannerWithoutAsset = await screen.findByTestId('pending-refund-banner');
    expect(bannerWithoutAsset).toHaveTextContent('Requested chargeback amount: 95');
    expect(bannerWithoutAsset).not.toHaveTextContent('95 EUR');
  });

  it('keeps Confirm refund enabled and shows no hint before a submit attempt', async () => {
    render(<ComplianceBankTxReturnScreen />);

    expect(await screen.findByRole('button', { name: 'Confirm refund' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('announces the marked fields after a submit attempt left field errors', async () => {
    mockIsSubmitted = true;
    mockErrors = { creditorCountry: { type: 'required', message: 'required' } };
    render(<ComplianceBankTxReturnScreen />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Please complete the marked fields.');
    expect(screen.getByRole('button', { name: 'Confirm refund' })).toBeEnabled();
  });

  it('maps already-charged-back API errors to plain language', async () => {
    mockGetTransactionRefundData.mockRejectedValue(new Error('Transaction already charged back'));

    render(<ComplianceBankTxReturnScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('error-hint')).toBeInTheDocument();
    });
    expect(mockTranslate).toHaveBeenCalledWith(
      'screens/compliance',
      'This refund has already been approved or paid out and cannot be submitted again.',
    );
  });

  it('shows raw Error and non-Error loading failures', async () => {
    mockGetTransactionRefundData.mockRejectedValueOnce(new Error('Load unavailable'));
    const first = render(<ComplianceBankTxReturnScreen />);
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Load unavailable');
    first.unmount();

    mockGetTransactionRefundData.mockRejectedValueOnce('offline');
    render(<ComplianceBankTxReturnScreen />);
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Unknown error');
  });

  it('submits the visible creditor data, shows success and goes back', async () => {
    render(<ComplianceBankTxReturnScreen />);
    const submit = await screen.findByRole('button', { name: 'Confirm refund' });
    fireEvent.click(submit);

    await waitFor(() =>
      expect(mockChargebackTransaction).toHaveBeenCalledWith(9002, {
        refundTarget: 'DE89370400440532013000',
        creditorData: {
          name: 'Erika Muster',
          address: 'Main',
          houseNumber: '1',
          zip: '10115',
          city: 'Berlin',
          country: 'DE',
        },
      }),
    );
    expect(await screen.findByText('Return initiated successfully')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(mockGoBack).toHaveBeenCalledTimes(1);
  });

  it('omits an empty house number from the submitted creditor data', async () => {
    mockFormData = { ...mockFormData, creditorHouseNumber: '' };
    render(<ComplianceBankTxReturnScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm refund' }));

    await waitFor(() => expect(mockChargebackTransaction).toHaveBeenCalled());
    expect(mockChargebackTransaction.mock.calls[0][1].creditorData.houseNumber).toBeUndefined();
  });

  it('does not submit after the route id disappears', async () => {
    const view = render(<ComplianceBankTxReturnScreen />);
    await screen.findByRole('button', { name: 'Confirm refund' });
    mockRouteId = undefined;
    view.rerender(<ComplianceBankTxReturnScreen />);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    expect(mockChargebackTransaction).not.toHaveBeenCalled();
  });

  it('shows mapped, raw and fallback submit failures', async () => {
    mockChargebackTransaction.mockRejectedValueOnce(new Error('Transaction already charged back'));
    const first = render(<ComplianceBankTxReturnScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm refund' }));
    expect(await screen.findByTestId('error-hint')).toHaveTextContent(
      'This refund has already been approved or paid out and cannot be submitted again.',
    );
    first.unmount();

    mockChargebackTransaction.mockRejectedValueOnce(new Error('Submit unavailable'));
    const second = render(<ComplianceBankTxReturnScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm refund' }));
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Submit unavailable');
    second.unmount();

    mockChargebackTransaction.mockRejectedValueOnce('offline');
    render(<ComplianceBankTxReturnScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm refund' }));
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Unknown error');
  });

  // ErrorHint finds the blocked-bank hint by the code (BIC_NOT_ALLOWED); the screen hands it on with the message.
  it('passes the code of a coded submit refusal on to the error hint', async () => {
    mockChargebackTransaction.mockRejectedValueOnce(
      Object.assign(new Error('BIC not allowed'), { statusCode: 400, code: 'BIC_NOT_ALLOWED' }),
    );
    render(<ComplianceBankTxReturnScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm refund' }));

    const hint = await screen.findByTestId('error-hint');
    expect(hint).toHaveTextContent('BIC not allowed');
    expect(hint).toHaveAttribute('data-code', 'BIC_NOT_ALLOWED');
  });

  it('passes the code of a coded loading refusal on to the error hint', async () => {
    mockGetTransactionRefundData.mockRejectedValueOnce(
      Object.assign(new Error('BIC not allowed'), { statusCode: 400, code: 'BIC_NOT_ALLOWED' }),
    );
    render(<ComplianceBankTxReturnScreen />);

    expect(await screen.findByTestId('error-hint')).toHaveAttribute('data-code', 'BIC_NOT_ALLOWED');
  });

  // A refusal without a code is shown with its message only: the bare 'BIC not allowed' is no known refusal then.
  it('passes no code for a submit refusal without one, also for the bare blocked-bank message', async () => {
    mockChargebackTransaction.mockRejectedValueOnce(new Error('BIC not allowed'));
    render(<ComplianceBankTxReturnScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm refund' }));

    const hint = await screen.findByTestId('error-hint');
    expect(hint).toHaveTextContent('BIC not allowed');
    expect(hint).not.toHaveAttribute('data-code');
  });
});
