const mockCreateAccount = jest.fn();
const mockGetAccount = jest.fn();
const mockOnChange = jest.fn();
const mockOnModalToggle = jest.fn();
const mockValidateIban = jest.fn((..._args: unknown[]) => true as boolean | string);
const mockFormatIban = jest.fn((..._args: unknown[]) => undefined as string | undefined);

function account(id: number, iban: string, extra: Partial<BankAccount> = {}): BankAccount {
  return { id, iban, active: true, default: false, ...extra };
}

const existing = account(1, 'CH9300762011623852957', { label: 'Main', default: true });
let mockBankAccounts: BankAccount[] | undefined = [existing];
let mockBankAccountParam: string | undefined;

jest.mock('@dfx.swiss/react', () => ({
  Utils: { formatIban: (...args: unknown[]) => mockFormatIban(...args) },
  Validations: { Iban: () => ({ validate: (...args: unknown[]) => mockValidateIban(...args) }) },
  useBankAccountContext: () => ({
    bankAccounts: mockBankAccounts,
    createAccount: (...args: unknown[]) => mockCreateAccount(...args),
  }),
  useBankAccount: () => ({ getAccount: mockGetAccount }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledModalButton: ({ value, onClick, onBlur, placeholder }: any) => (
    <button type="button" data-testid="open-selector" onClick={onClick} onBlur={onBlur}>
      {placeholder}:{value}
    </button>
  ),
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
  StyledButton: ({ label, onClick, isLoading }: any) => (
    <button type="button" aria-busy={isLoading} onClick={onClick}>
      {label}
    </button>
  ),
  StyledButtonColor: {},
  StyledButtonWidth: {},
}));
jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: any) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key, allowedCountries: [] }),
}));
jest.mock('src/contexts/window.context', () => ({
  useWindowContext: () => ({ width: 800 }),
}));
jest.mock('src/hooks/app-params.hook', () => ({
  useAppParams: () => ({ bankAccount: mockBankAccountParam }),
}));
jest.mock('src/components/payment/add-bank-account', () => ({
  AddBankAccount: ({ onSubmit }: any) => (
    <button type="button" data-testid="add-account" onClick={() => onSubmit({ id: 9, iban: 'AT123' })}>
      add
    </button>
  ),
}));
jest.mock('src/components/actionable-list', () => ({
  __esModule: true,
  default: ({ items }: any) => (
    <div>
      {(items ?? []).map((item: any) => (
        <button key={item.key} type="button" data-testid={`pick-${item.key}`} onClick={item.onClick}>
          {item.label}
        </button>
      ))}
    </div>
  ),
}));
jest.mock('src/components/modal', () => ({
  Modal: ({ children, isOpen, onClose, variant }: any) =>
    isOpen ? (
      <div data-testid="selector-modal" data-variant={variant}>
        <button type="button" data-testid="close-modal" onClick={onClose}>
          close
        </button>
        {children}
      </div>
    ) : null,
}));
jest.mock('src/util/utils', () => ({
  blankedAddress: (value: string) => value,
}));

import type { BankAccount } from '@dfx.swiss/react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { BankAccountSelector as Selector } from 'src/components/order/bank-account-selector';

// `isModalOpen` is a required prop with a default value; the tests that leave it out exercise that default.
const BankAccountSelector = Selector as React.FC<
  Omit<React.ComponentProps<typeof Selector>, 'isModalOpen'> & { isModalOpen?: boolean }
>;

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

describe('BankAccountSelector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockBankAccounts = [existing];
    mockBankAccountParam = undefined;
    mockGetAccount.mockImplementation((list: BankAccount[], iban?: string) =>
      iban ? list.find((a) => a.iban === iban) : undefined,
    );
    mockCreateAccount.mockResolvedValue({ id: 2, iban: 'DE89370400440532013000' });
    mockValidateIban.mockReturnValue(true);
    mockFormatIban.mockReturnValue(undefined);
  });

  it('does nothing while bank accounts have not loaded', () => {
    mockBankAccounts = undefined;
    mockBankAccountParam = 'DE89370400440532013000';
    render(<BankAccountSelector placeholder="IBAN" onChange={mockOnChange} onModalToggle={mockOnModalToggle} />);
    expect(mockOnChange).not.toHaveBeenCalled();
    expect(mockCreateAccount).not.toHaveBeenCalled();
    expect(screen.queryByTestId('bank-account-param-iban')).not.toBeInTheDocument();
  });

  it('does not auto-select when several accounts exist and none is default', () => {
    mockBankAccounts = [account(5, 'CH3908307000001001001'), account(6, 'CH3908307000001001002')];
    mockGetAccount.mockReturnValue(undefined);
    render(<BankAccountSelector placeholder="IBAN" onChange={mockOnChange} onModalToggle={mockOnModalToggle} />);
    expect(mockOnChange).not.toHaveBeenCalled();
    expect(mockCreateAccount).not.toHaveBeenCalled();
  });

  it('selects the only account when none is marked default', () => {
    const only = account(4, 'CH3180869000123456789', { label: 'Only' });
    mockBankAccounts = [only];
    mockGetAccount.mockReturnValue(undefined);
    render(<BankAccountSelector placeholder="IBAN" onChange={mockOnChange} onModalToggle={mockOnModalToggle} />);
    expect(mockOnChange).toHaveBeenCalledWith(only);
  });

  it('offers and chooses from the accounts the page passes instead of the app-wide ones', () => {
    const own = account(7, 'CH4431999123000889012', { label: 'Own', default: true });
    render(
      <BankAccountSelector
        placeholder="IBAN"
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
        isModalOpen
        accounts={[own]}
      />,
    );
    expect(mockOnChange).toHaveBeenCalledWith(own);
    expect(screen.getByTestId('pick-7')).toHaveTextContent('Own');
    expect(screen.queryByTestId('pick-1')).not.toBeInTheDocument();
  });

  it('selects the default account when no bank-account param is set', () => {
    render(<BankAccountSelector placeholder="IBAN" onChange={mockOnChange} onModalToggle={mockOnModalToggle} />);
    expect(mockOnChange).toHaveBeenCalledWith(existing);
    expect(mockCreateAccount).not.toHaveBeenCalled();
  });

  it('does not overwrite a manually selected non-default account when no param is set', () => {
    const other = account(8, 'CH3908307000001001008', { label: 'Other' });
    mockBankAccounts = [existing, other];
    const { rerender } = render(
      <BankAccountSelector placeholder="IBAN" onChange={mockOnChange} onModalToggle={mockOnModalToggle} />,
    );
    expect(mockOnChange).toHaveBeenCalledWith(existing);
    mockOnChange.mockClear();
    rerender(
      <BankAccountSelector
        value={other}
        placeholder="IBAN"
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    expect(mockOnChange).not.toHaveBeenCalled();
  });

  // SEC-077: the unsigned link parameter is only a default for an empty selection.
  it('does not replace a selected account with the bank-account param', () => {
    const other = account(8, 'CH3908307000001001008', { label: 'Other' });
    mockBankAccounts = [existing, other];
    mockBankAccountParam = existing.iban;
    render(
      <BankAccountSelector
        value={other}
        placeholder="IBAN"
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    expect(mockOnChange).not.toHaveBeenCalled();
  });

  it('keeps a manual pick after the bank-account param was applied as the default', () => {
    const other = account(8, 'CH3908307000001001008', { label: 'Other' });
    mockBankAccounts = [existing, other];
    mockBankAccountParam = existing.iban;
    const { rerender } = render(
      <BankAccountSelector placeholder="IBAN" isModalOpen onChange={mockOnChange} onModalToggle={mockOnModalToggle} />,
    );
    expect(mockOnChange).toHaveBeenCalledTimes(1);
    expect(mockOnChange).toHaveBeenCalledWith(existing);

    fireEvent.click(screen.getByTestId('pick-8'));
    expect(mockOnChange).toHaveBeenLastCalledWith(other);
    rerender(
      <BankAccountSelector
        value={other}
        placeholder="IBAN"
        isModalOpen
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    expect(mockOnChange).toHaveBeenCalledTimes(2);
    expect(mockOnChange).toHaveBeenLastCalledWith(other);
  });

  it('keeps an account added in the modal while the bank-account param names another one', () => {
    mockBankAccountParam = existing.iban;
    const { rerender } = render(
      <BankAccountSelector placeholder="IBAN" isModalOpen onChange={mockOnChange} onModalToggle={mockOnModalToggle} />,
    );
    fireEvent.click(screen.getByTestId('add-account'));
    expect(mockOnChange).toHaveBeenLastCalledWith({ id: 9, iban: 'AT123' });
    rerender(
      <BankAccountSelector
        value={{ id: 9, iban: 'AT123' } as any}
        placeholder="IBAN"
        isModalOpen
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    expect(mockOnChange).toHaveBeenCalledTimes(2);
    expect(mockOnChange).toHaveBeenLastCalledWith({ id: 9, iban: 'AT123' });
  });

  it('selects an existing bank-account param without creating a new account', () => {
    mockBankAccountParam = existing.iban;
    render(
      <BankAccountSelector
        placeholder="IBAN"
        isModalOpen={false}
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    expect(mockOnChange).toHaveBeenCalledWith(existing);
    expect(mockCreateAccount).not.toHaveBeenCalled();
  });

  it('does not create again after the existing account is already selected', () => {
    mockBankAccountParam = existing.iban;
    const { rerender } = render(
      <BankAccountSelector
        placeholder="IBAN"
        isModalOpen={false}
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    rerender(
      <BankAccountSelector
        value={existing}
        placeholder="IBAN"
        isModalOpen={false}
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    expect(mockCreateAccount).not.toHaveBeenCalled();
    expect(mockOnChange.mock.calls.length).toBe(1);
  });

  // SEC-077: an unknown IBAN from the unsigned link is never added without the customer's confirmation.
  it('does not create an account for an unknown param IBAN without a user action', async () => {
    mockBankAccounts = [];
    mockBankAccountParam = 'DE89370400440532013000';
    await act(async () => {
      render(
        <BankAccountSelector
          placeholder="IBAN"
          isModalOpen={false}
          onChange={mockOnChange}
          onModalToggle={mockOnModalToggle}
        />,
      );
      await settle();
    });
    expect(mockCreateAccount).not.toHaveBeenCalled();
    expect(mockOnChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('bank-account-param-iban')).toHaveTextContent('DE89370400440532013000');
  });

  it('keeps the default account selected while an unknown param IBAN waits for confirmation', () => {
    mockBankAccountParam = 'DE89370400440532013000';
    render(
      <BankAccountSelector
        placeholder="IBAN"
        isModalOpen={false}
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    expect(mockOnChange).toHaveBeenCalledTimes(1);
    expect(mockOnChange).toHaveBeenCalledWith(existing);
    expect(mockCreateAccount).not.toHaveBeenCalled();
    expect(screen.getByTestId('bank-account-param-iban')).toBeInTheDocument();
  });

  it('adds and selects the param IBAN once the user confirms it', async () => {
    mockBankAccountParam = 'DE89370400440532013000';
    render(
      <BankAccountSelector
        value={existing}
        placeholder="IBAN"
        isModalOpen={false}
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add bank account' }));
      await settle();
    });
    expect(mockCreateAccount).toHaveBeenCalledTimes(1);
    expect(mockCreateAccount).toHaveBeenCalledWith({ iban: 'DE89370400440532013000' });
    expect(mockOnChange).toHaveBeenCalledWith({ id: 2, iban: 'DE89370400440532013000' });
    expect(screen.queryByTestId('bank-account-param-iban')).not.toBeInTheDocument();
  });

  it('does not offer an invalid param IBAN and does not create it', () => {
    mockBankAccounts = [];
    mockBankAccountParam = 'not-an-iban';
    mockValidateIban.mockReturnValue('Invalid IBAN');
    render(
      <BankAccountSelector
        placeholder="IBAN"
        isModalOpen={false}
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    expect(mockCreateAccount).not.toHaveBeenCalled();
    expect(mockOnChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId('bank-account-param-iban')).not.toBeInTheDocument();
  });

  it('does not apply a confirmed create result after the bank-account param has changed', async () => {
    let resolveCreate: (value: unknown) => void = () => undefined;
    mockBankAccounts = [];
    mockBankAccountParam = 'DE89370400440532013000';
    mockCreateAccount.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );
    const { rerender } = render(
      <BankAccountSelector
        placeholder="IBAN"
        isModalOpen={false}
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add bank account' }));
    expect(mockCreateAccount).toHaveBeenCalledTimes(1);
    mockBankAccountParam = undefined;
    rerender(
      <BankAccountSelector
        placeholder="IBAN"
        isModalOpen={false}
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    await act(async () => {
      resolveCreate({ id: 2, iban: 'DE89370400440532013000' });
      await settle();
    });
    expect(mockOnChange).not.toHaveBeenCalled();
  });

  it('does not apply a confirmed create result after unmount', async () => {
    let resolveCreate: (value: unknown) => void = () => undefined;
    mockBankAccounts = [];
    mockBankAccountParam = 'DE89370400440532013000';
    mockCreateAccount.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );
    const { unmount } = render(
      <BankAccountSelector
        placeholder="IBAN"
        isModalOpen={false}
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add bank account' }));
    unmount();
    await act(async () => {
      resolveCreate({ id: 2, iban: 'DE89370400440532013000' });
      await settle();
    });
    expect(mockOnChange).not.toHaveBeenCalled();
  });

  it('shows the error of a failed confirmed create and creates again only on the next confirmation', async () => {
    mockBankAccounts = [];
    mockBankAccountParam = 'DE89370400440532013000';
    mockCreateAccount.mockRejectedValueOnce(new Error('duplicate'));
    render(
      <BankAccountSelector
        placeholder="IBAN"
        isModalOpen={false}
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add bank account' }));
      await settle();
    });
    expect(mockCreateAccount).toHaveBeenCalledTimes(1);
    expect(mockOnChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('duplicate');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add bank account' }));
      await settle();
    });
    expect(mockCreateAccount).toHaveBeenCalledTimes(2);
    expect(mockOnChange).toHaveBeenCalledWith({ id: 2, iban: 'DE89370400440532013000' });
  });

  it('picks an account from the modal and accepts AddBankAccount', () => {
    render(
      <BankAccountSelector placeholder="IBAN" isModalOpen onChange={mockOnChange} onModalToggle={mockOnModalToggle} />,
    );
    fireEvent.click(screen.getByTestId('pick-1'));
    expect(mockOnChange).toHaveBeenCalledWith(existing);
    expect(mockOnModalToggle).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByTestId('add-account'));
    expect(mockOnChange).toHaveBeenCalledWith({ id: 9, iban: 'AT123' });
  });

  it('falls back to the last four IBAN digits when an account has no label', () => {
    const unlabelled = account(3, 'FR1420041010050500013M02606');
    mockBankAccounts = [unlabelled];
    mockGetAccount.mockReturnValue(undefined);
    render(
      <BankAccountSelector
        value={unlabelled}
        placeholder="IBAN"
        isModalOpen
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    expect(screen.getByTestId('pick-3')).toHaveTextContent('FR 2606');
    // formatIban falling through to the raw IBAN is covered when the util returns undefined.
    expect(screen.getByTestId('open-selector')).toBeInTheDocument();
    fireEvent.blur(screen.getByTestId('open-selector'));
    fireEvent.click(screen.getByTestId('close-modal'));
    expect(mockOnModalToggle).toHaveBeenCalledWith(false);
  });

  it('shows the formatted IBAN when formatIban returns a value', () => {
    mockFormatIban.mockReturnValue('CH93 0076 2011 6238 5295 7');
    render(
      <BankAccountSelector
        value={existing}
        placeholder="IBAN"
        isModalOpen
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    expect(screen.getByTestId('open-selector')).toHaveTextContent('CH93 0076 2011 6238 5295 7');
  });

  it('opens the list full screen in the app and as a dialog on the passkey wallet sell page', () => {
    const { rerender } = render(
      <BankAccountSelector placeholder="IBAN" isModalOpen onChange={mockOnChange} onModalToggle={mockOnModalToggle} />,
    );
    expect(screen.getByTestId('selector-modal')).toHaveAttribute('data-variant', 'fullscreen');
    rerender(
      <BankAccountSelector
        placeholder="IBAN"
        isModalOpen
        modalVariant="dialog"
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    expect(screen.getByTestId('selector-modal')).toHaveAttribute('data-variant', 'dialog');
  });

  it('opens the modal from the selector button', () => {
    render(
      <BankAccountSelector
        placeholder="IBAN"
        isModalOpen={false}
        onChange={mockOnChange}
        onModalToggle={mockOnModalToggle}
      />,
    );
    fireEvent.click(screen.getByTestId('open-selector'));
    expect(mockOnModalToggle).toHaveBeenCalledWith(true);
  });
});
