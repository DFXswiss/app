const mockCreateAccount = jest.fn();
const mockFormatIban = jest.fn((iban?: string) => iban as string | undefined);
const mockOnConfirmed = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Utils: { formatIban: (iban?: string) => mockFormatIban(iban) },
  useBankAccountContext: () => ({ createAccount: (...args: unknown[]) => mockCreateAccount(...args) }),
}));
jest.mock('@dfx.swiss/react-components', () => ({
  StyledButton: ({ label, onClick, isLoading }: any) => (
    <button type="button" aria-busy={Boolean(isLoading)} onClick={onClick}>
      {label}
    </button>
  ),
  StyledButtonColor: {},
  StyledButtonWidth: {},
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: any) => <div data-testid="error-hint">{message}</div>,
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { BankAccountParamConfirmation } from 'src/components/payment/bank-account-param-confirmation';

const IBAN = 'DE89370400440532013000';
const hint =
  'The link you opened suggests this bank account for your payout. Add it only if it is your own account.';

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

function confirmButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Add bank account' });
}

describe('BankAccountParamConfirmation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFormatIban.mockImplementation((iban?: string) => iban);
  });

  it('shows the formatted IBAN and the hint and creates nothing before the confirmation', () => {
    mockFormatIban.mockReturnValue('DE89 3704 0044 0532 0130 00');
    render(<BankAccountParamConfirmation iban={IBAN} onConfirmed={mockOnConfirmed} />);
    expect(screen.getByText(hint)).toBeInTheDocument();
    expect(screen.getByTestId('bank-account-param-iban')).toHaveTextContent('DE89 3704 0044 0532 0130 00');
    expect(mockCreateAccount).not.toHaveBeenCalled();
  });

  it('shows the raw IBAN when it cannot be formatted', () => {
    mockFormatIban.mockReturnValue(undefined);
    render(<BankAccountParamConfirmation iban={IBAN} onConfirmed={mockOnConfirmed} />);
    expect(screen.getByTestId('bank-account-param-iban')).toHaveTextContent(IBAN);
  });

  it('creates the account on confirmation, shows the loading state and hands the account over', async () => {
    const create = deferred<unknown>();
    mockCreateAccount.mockReturnValue(create.promise);
    render(<BankAccountParamConfirmation iban={IBAN} onConfirmed={mockOnConfirmed} />);

    fireEvent.click(confirmButton());
    expect(mockCreateAccount).toHaveBeenCalledWith({ iban: IBAN });
    expect(confirmButton()).toHaveAttribute('aria-busy', 'true');
    expect(mockOnConfirmed).not.toHaveBeenCalled();

    create.resolve({ id: 2, iban: IBAN });
    await settle();
    expect(mockOnConfirmed).toHaveBeenCalledWith({ id: 2, iban: IBAN });
    expect(confirmButton()).toHaveAttribute('aria-busy', 'false');
  });

  it.each([
    { error: { message: 'Multi-account IBAN' }, shown: 'Multi-account IBAN' },
    { error: {}, shown: 'Unknown error' },
  ])('shows the create error $shown and clears it on the next confirmation', async ({ error, shown }) => {
    mockCreateAccount.mockRejectedValueOnce(error);
    render(<BankAccountParamConfirmation iban={IBAN} onConfirmed={mockOnConfirmed} />);

    fireEvent.click(confirmButton());
    await settle();
    expect(screen.getByTestId('error-hint')).toHaveTextContent(shown);
    expect(mockOnConfirmed).not.toHaveBeenCalled();
    expect(confirmButton()).toHaveAttribute('aria-busy', 'false');

    const create = deferred<unknown>();
    mockCreateAccount.mockReturnValueOnce(create.promise);
    fireEvent.click(confirmButton());
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    create.resolve({ id: 3, iban: IBAN });
    await settle();
    expect(mockOnConfirmed).toHaveBeenCalledWith({ id: 3, iban: IBAN });
  });

  it('ignores a create result that arrives after unmount', async () => {
    const create = deferred<unknown>();
    mockCreateAccount.mockReturnValue(create.promise);
    const { unmount } = render(<BankAccountParamConfirmation iban={IBAN} onConfirmed={mockOnConfirmed} />);
    fireEvent.click(confirmButton());
    unmount();

    create.resolve({ id: 2, iban: IBAN });
    await settle();
    expect(mockOnConfirmed).not.toHaveBeenCalled();
  });

  it('ignores a create error that arrives after unmount', async () => {
    const create = deferred<unknown>();
    mockCreateAccount.mockReturnValue(create.promise);
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount } = render(<BankAccountParamConfirmation iban={IBAN} onConfirmed={mockOnConfirmed} />);
    fireEvent.click(confirmButton());
    unmount();

    create.reject({ message: 'late' });
    await settle();
    expect(mockOnConfirmed).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
