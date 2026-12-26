// Unit tests for PaymentLinkAssignScreen (/pl/assign): the form a merchant fills to assign a blank
// payment link after scanning its QR code (SEC-068: the link is identified by its random uniqueId, the
// `id` of the backend's "Payment link not assigned" answer; the externalId only narrows the lookup).

const mockNavigate = jest.fn();
const mockAssignLink = jest.fn();
let mockPayRequest: Record<string, unknown> | undefined;
let mockFormData: { publicName?: string };

jest.mock('@dfx.swiss/react', () => ({
  hasPaymentQuote: jest.requireActual('@dfx.swiss/react').hasPaymentQuote,
  Utils: { createRules: (rules: unknown) => rules },
  Validations: { Required: 'required' },
}));

jest.mock('@dfx.swiss/react-components', () => ({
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
  StyledButton: ({
    label,
    onClick,
    disabled,
    isLoading,
  }: {
    label: string;
    onClick: () => void;
    disabled: boolean;
    isLoading: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled} data-loading={String(isLoading)}>
      {label}
    </button>
  ),
  StyledButtonWidth: { FULL: 'full' },
  StyledInput: ({ label, placeholder }: { label: string; placeholder: string }) => (
    <input aria-label={label} placeholder={placeholder} />
  ),
  StyledVerticalStack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('react-hook-form', () => ({
  useForm: () => ({
    control: {},
    handleSubmit: (fn: (data: { publicName?: string }) => void) => () => fn(mockFormData),
    formState: { errors: {}, isValid: true },
  }),
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <p data-testid="error-hint">{message}</p>,
}));

jest.mock('src/contexts/payment-link.context', () => ({
  usePaymentLinkContext: () => ({ payRequest: mockPayRequest, assignLink: mockAssignLink }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string, params?: Record<string, string>) =>
      params ? key.replace(/{{(\w+)}}/g, (_m, name: string) => params[name]) : key,
    translateError: (key: string) => key,
  }),
}));

jest.mock('src/hooks/layout-config.hook', () => ({ useLayoutOptions: () => undefined }));

jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

import { act, fireEvent, render, screen } from '@testing-library/react';
import PaymentLinkAssignScreen from 'src/screens/payment-link-assign.screen';

const NOT_ASSIGNED = { statusCode: 400, message: 'Payment link not assigned' };

function clickAssign(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
}

describe('PaymentLinkAssignScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPayRequest = undefined;
    mockFormData = { publicName: 'Shop' };
  });

  describe('redirect effect', () => {
    it('sends a visit without a pending pay request to the root', () => {
      render(<PaymentLinkAssignScreen />);

      expect(mockNavigate).toHaveBeenCalledWith('/');
    });

    it('sends a link that is not "not assigned" back to /pl', () => {
      mockPayRequest = { id: 'pl_active', statusCode: 404, message: 'Payment link not found' };

      render(<PaymentLinkAssignScreen />);

      expect(mockNavigate).toHaveBeenCalledWith('/pl');
    });

    it('sends a link with a quoted payment back to /pl', () => {
      mockPayRequest = { id: 'pl_active', quote: { id: 'quote-1' } };

      render(<PaymentLinkAssignScreen />);

      expect(mockNavigate).toHaveBeenCalledWith('/pl');
    });

    it('stays on the form for a "not assigned" answer', () => {
      mockPayRequest = { id: 'pl_blank', externalId: 'ext-1', ...NOT_ASSIGNED };

      render(<PaymentLinkAssignScreen />);

      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  describe('heading', () => {
    it('names the externalId when the blank has one', () => {
      mockPayRequest = { id: 'pl_blank', externalId: 'ext-1', ...NOT_ASSIGNED };

      render(<PaymentLinkAssignScreen />);

      expect(screen.getByRole('heading', { name: "Assign payment link 'ext-1'" })).toBeInTheDocument();
    });

    it('shows the heading without an id for a blank with externalId null', () => {
      mockPayRequest = { id: 'pl_blank', externalId: null, ...NOT_ASSIGNED };

      render(<PaymentLinkAssignScreen />);

      expect(screen.getByRole('heading', { name: 'Assign payment link' })).toBeInTheDocument();
      expect(screen.queryByText(/undefined|null/)).not.toBeInTheDocument();
    });

    it('shows the heading without an id when no pay request is loaded', () => {
      render(<PaymentLinkAssignScreen />);

      expect(screen.getByRole('heading', { name: 'Assign payment link' })).toBeInTheDocument();
    });
  });

  describe('assign', () => {
    it('does not assign without a pay request', () => {
      render(<PaymentLinkAssignScreen />);

      clickAssign();

      expect(mockAssignLink).not.toHaveBeenCalled();
    });

    it('does not assign a pay request without an id', () => {
      mockPayRequest = { externalId: 'ext-1', ...NOT_ASSIGNED };
      render(<PaymentLinkAssignScreen />);

      clickAssign();

      expect(mockAssignLink).not.toHaveBeenCalled();
    });

    it('does not assign without a public name', () => {
      mockPayRequest = { id: 'pl_blank', externalId: 'ext-1', ...NOT_ASSIGNED };
      mockFormData = {};
      render(<PaymentLinkAssignScreen />);

      clickAssign();

      expect(mockAssignLink).not.toHaveBeenCalled();
    });

    it('assigns by uniqueId with the externalId as narrowing and ends loading', async () => {
      mockPayRequest = { id: 'pl_blank', externalId: 'ext-1', ...NOT_ASSIGNED };
      let resolve: () => void = () => undefined;
      mockAssignLink.mockReturnValue(new Promise<void>((r) => (resolve = r)));
      render(<PaymentLinkAssignScreen />);

      clickAssign();

      expect(mockAssignLink).toHaveBeenCalledWith('pl_blank', 'ext-1', 'Shop');
      expect(screen.getByRole('button', { name: 'Assign' })).toHaveAttribute('data-loading', 'true');

      await act(async () => resolve());

      expect(screen.getByRole('button', { name: 'Assign' })).toHaveAttribute('data-loading', 'false');
      expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    });

    it('assigns a blank without externalId by its uniqueId alone', async () => {
      mockPayRequest = { id: 'pl_blank', ...NOT_ASSIGNED };
      mockAssignLink.mockResolvedValue(undefined);
      render(<PaymentLinkAssignScreen />);

      await act(async () => clickAssign());

      expect(mockAssignLink).toHaveBeenCalledWith('pl_blank', undefined, 'Shop');
    });

    it('passes externalId null on to the context, which drops it from the query', async () => {
      mockPayRequest = { id: 'pl_blank', externalId: null, ...NOT_ASSIGNED };
      mockAssignLink.mockResolvedValue(undefined);
      render(<PaymentLinkAssignScreen />);

      await act(async () => clickAssign());

      expect(mockAssignLink).toHaveBeenCalledWith('pl_blank', null, 'Shop');
    });

    it('shows the API error message and ends loading when the assignment fails', async () => {
      mockPayRequest = { id: 'pl_blank', ...NOT_ASSIGNED };
      mockAssignLink.mockRejectedValue({ statusCode: 404, message: 'Payment link not found' });
      render(<PaymentLinkAssignScreen />);

      await act(async () => clickAssign());

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Payment link not found');
      expect(screen.getByRole('button', { name: 'Assign' })).toHaveAttribute('data-loading', 'false');
    });

    it("falls back to 'Unknown error' when the failure carries no message", async () => {
      mockPayRequest = { id: 'pl_blank', ...NOT_ASSIGNED };
      mockAssignLink.mockRejectedValue({ statusCode: 500 });
      render(<PaymentLinkAssignScreen />);

      await act(async () => clickAssign());

      expect(screen.getByTestId('error-hint')).toHaveTextContent('Unknown error');
    });

    it('submits through the form as well as through the button', async () => {
      mockPayRequest = { id: 'pl_blank', ...NOT_ASSIGNED };
      mockAssignLink.mockResolvedValue(undefined);
      const { container } = render(<PaymentLinkAssignScreen />);

      await act(async () => {
        fireEvent.submit(container.querySelector('form') as HTMLFormElement);
      });

      expect(mockAssignLink).toHaveBeenCalledWith('pl_blank', undefined, 'Shop');
    });
  });
});
