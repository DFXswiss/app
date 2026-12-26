const mockCreateRecall = jest.fn();
const mockNavigate = jest.fn();
const mockReset = jest.fn();
const mockCustomValidators: Array<(value: string) => true | string> = [];

let mockRouteId: string | undefined = '42';
let mockFormData = { reason: 'CustomerRequest', comment: 'n.a.', fee: '500' };
let mockIsValid = true;

jest.mock('@dfx.swiss/react', () => ({
  Utils: { createRules: (rules: unknown) => rules },
  Validations: {
    Required: { required: true },
    Custom: (validate: (value: string) => true | string) => {
      mockCustomValidators.push(validate);
      return { validate };
    },
  },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  Form: ({ children }: { children: React.ReactNode }) => <form>{children}</form>,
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
  StyledButtonColor: { WHITE: 'white', STURDY_WHITE: 'sturdy-white' },
  StyledButtonWidth: { FULL: 'full', MD: 'md' },
  StyledDropdown: ({
    items,
    labelFunc,
  }: {
    items: ReadonlyArray<string>;
    labelFunc: (item: string) => string;
  }) => <div data-testid="recall-reasons">{items.map(labelFunc).join(',')}</div>,
  StyledInput: ({ name }: { name: string }) => <input aria-label={name} />,
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('react-hook-form', () => ({
  useForm: () => ({
    control: {},
    handleSubmit: (submit: (data: typeof mockFormData) => void) => () => submit(mockFormData),
    formState: { isValid: mockIsValid, errors: {} },
    reset: mockReset,
  }),
}));

jest.mock('react-router-dom', () => ({
  useParams: () => ({ id: mockRouteId }),
  // opened directly: the way back (useBackNavigation) opens the parent page
  useLocation: () => ({ pathname: '/compliance/bank-tx/42/recall', key: 'default' }),
  UNSAFE_DataRouterContext: jest.requireActual('react').createContext(undefined),
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('src/components/modal', () => ({
  Modal: ({ children }: { children: React.ReactNode }) => <div data-testid="recall-modal">{children}</div>,
}));

jest.mock('src/contexts/layout.context', () => ({
  useLayoutContext: () => ({ rootRef: { current: null } }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, key: string) => key,
    translateError: (key: string) => key,
  }),
}));

jest.mock('src/hooks/compliance.hook', () => ({
  useCompliance: () => ({ createRecall: mockCreateRecall }),
}));

jest.mock('src/hooks/guard.hook', () => ({
  useComplianceGuard: () => undefined,
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: () => undefined,
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RecallModal } from 'src/components/compliance/recall-modal';
import ComplianceBankTxRecallScreen from 'src/screens/compliance-bank-tx-recall.screen';

describe('recall danger actions and outcomes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCustomValidators.splice(0);
    mockRouteId = '42';
    mockFormData = { reason: 'CustomerRequest', comment: 'n.a.', fee: '500' };
    mockIsValid = true;
    mockCreateRecall.mockResolvedValue(undefined);
  });

  it('submits the recall screen, shows success and navigates back', async () => {
    render(<ComplianceBankTxRecallScreen />);

    const create = screen.getByRole('button', { name: 'Create recall' });
    expect(create).toHaveClass('dfx-wallet-danger');
    expect(screen.getByTestId('recall-reasons')).not.toHaveTextContent('Unknown');
    fireEvent.click(create);

    await waitFor(() =>
      expect(mockCreateRecall).toHaveBeenCalledWith({
        bankTxId: 42,
        sequence: 1,
        reason: 'CustomerRequest',
        comment: 'n.a.',
        fee: 500,
      }),
    );
    expect(await screen.findByText('Recall created successfully')).toBeInTheDocument();
    // the way back is the header's (CONTRIBUTING.md, "Navigation: the way back"): no Back at the bottom
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  });

  it('does not submit the recall screen without a route id and keeps cancel available', () => {
    mockRouteId = undefined;
    render(<ComplianceBankTxRecallScreen />);

    fireEvent.click(screen.getByRole('button', { name: 'Create recall' }));
    expect(mockCreateRecall).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // opened directly, Cancel leads to the transaction it belongs to, never nowhere
    expect(mockNavigate).toHaveBeenCalledWith('/compliance/bank-tx/42', { replace: true });
  });

  it('shows Error and non-Error failures from the recall screen', async () => {
    mockCreateRecall.mockRejectedValueOnce(new Error('Recall rejected'));
    const first = render(<ComplianceBankTxRecallScreen />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create recall' })));
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Recall rejected');
    first.unmount();

    mockCreateRecall.mockRejectedValueOnce('offline');
    render(<ComplianceBankTxRecallScreen />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create recall' })));
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Unknown error');
  });

  it('submits the recall modal and calls its success callback', async () => {
    const onSuccess = jest.fn();
    render(<RecallModal isOpen bankTxId={42} onClose={jest.fn()} onSuccess={onSuccess} />);

    const create = screen.getByRole('button', { name: 'Create recall' });
    expect(create).toHaveClass('dfx-wallet-danger');
    fireEvent.click(create);

    await waitFor(() => {
      expect(mockCreateRecall).toHaveBeenCalled();
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });
  });

  it('does not submit the recall modal without a transaction id', () => {
    render(<RecallModal isOpen bankTxId={undefined} onClose={jest.fn()} onSuccess={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Create recall' }));
    expect(mockCreateRecall).not.toHaveBeenCalled();
  });

  it('shows Error and non-Error failures from the recall modal', async () => {
    mockCreateRecall.mockRejectedValueOnce(new Error('Modal recall rejected'));
    const first = render(<RecallModal isOpen bankTxId={42} onClose={jest.fn()} onSuccess={jest.fn()} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create recall' })));
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Modal recall rejected');
    first.unmount();

    mockCreateRecall.mockRejectedValueOnce('offline');
    render(<RecallModal isOpen bankTxId={42} onClose={jest.fn()} onSuccess={jest.fn()} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create recall' })));
    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Unknown error');
  });

  it('resets and closes the modal through Cancel, then clears it when closed', () => {
    const onClose = jest.fn();
    const view = render(<RecallModal isOpen bankTxId={42} onClose={onClose} onSuccess={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockReset).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    mockReset.mockClear();
    view.rerender(<RecallModal isOpen={false} bankTxId={42} onClose={onClose} onSuccess={jest.fn()} />);
    expect(screen.queryByTestId('recall-modal')).not.toBeInTheDocument();
    expect(mockReset).toHaveBeenCalled();
  });

  it('validates numeric fees in both recall forms and disables invalid submits', () => {
    mockIsValid = false;
    const first = render(<ComplianceBankTxRecallScreen />);
    expect(screen.getByRole('button', { name: 'Create recall' })).toBeDisabled();
    expect(mockCustomValidators).toHaveLength(1);
    expect(mockCustomValidators[0]('500')).toBe(true);
    expect(mockCustomValidators[0]('not-a-number')).toBe('pattern');
    first.unmount();

    render(<RecallModal isOpen bankTxId={42} onClose={jest.fn()} onSuccess={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Create recall' })).toBeDisabled();
    expect(mockCustomValidators).toHaveLength(2);
    expect(mockCustomValidators[1]('500')).toBe(true);
    expect(mockCustomValidators[1]('not-a-number')).toBe('pattern');
  });
});
