// BankAccountSelector through the real Modal: the overlay the wallet's sell page opens as a dialog (#1905) and the
// app's sell page opens full screen. bank-account-selector.test.tsx covers the selection logic with a stand-in Modal.
const mockOnChange = jest.fn();
const mockOnModalToggle = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Utils: { formatIban: () => undefined },
  Validations: { Iban: () => ({ validate: () => true }) },
  useBankAccountContext: () => ({ bankAccounts: [] }),
  useBankAccount: () => ({ getAccount: () => undefined }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledModalButton: ({ placeholder, onClick }: { placeholder: string; onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      {placeholder}
    </button>
  ),
  StyledVerticalStack: ({ children, marginX }: { children: React.ReactNode; marginX?: number }) => (
    <div data-testid="selector-stack" data-margin-x={marginX}>
      {children}
    </div>
  ),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key, allowedCountries: [] }),
}));
jest.mock('src/contexts/window.context', () => ({ useWindowContext: () => ({ width: 800 }) }));
jest.mock('src/hooks/app-params.hook', () => ({ useAppParams: () => ({}) }));
jest.mock('src/components/payment/add-bank-account', () => ({
  AddBankAccount: () => <label htmlFor="iban">IBAN</label>,
}));
jest.mock('src/components/actionable-list', () => ({ __esModule: true, default: () => null }));

import { fireEvent, render, screen } from '@testing-library/react';
import React, { MutableRefObject } from 'react';
import { BankAccountSelector } from 'src/components/order/bank-account-selector';
import { LayoutContextProvider } from 'src/contexts/layout.context';

function renderSelector(modalVariant?: 'fullscreen' | 'dialog'): void {
  const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
  const empty: MutableRefObject<HTMLDivElement | null> = { current: null };
  render(
    <>
      <div ref={rootRef} />
      <LayoutContextProvider modalRootRef={empty} scrollRef={empty} rootRef={rootRef}>
        <BankAccountSelector
          placeholder="Add or select your IBAN"
          isModalOpen
          onChange={mockOnChange}
          onModalToggle={mockOnModalToggle}
          modalVariant={modalVariant}
        />
      </LayoutContextProvider>
    </>,
  );
}

describe('BankAccountSelector in the real Modal', () => {
  beforeEach(() => jest.clearAllMocks());

  it('opens a named, opaque dialog with its title, its padding and a close control on the wallet sell page', () => {
    renderSelector('dialog');

    const dialog = screen.getByRole('dialog', { name: 'Select payment account' });
    expect(dialog).toHaveClass('bg-white', 'max-w-lg');
    expect(screen.getByRole('heading', { name: 'Select payment account' })).toBeInTheDocument();
    expect(screen.getByText('IBAN')).toBeInTheDocument();
    const stack = screen.getByTestId('selector-stack');
    expect(stack).toHaveAttribute('data-margin-x', '0');
    expect(stack.parentElement).toHaveClass('px-6', 'pb-6');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(screen.getByTestId('modal-backdrop'));
    fireEvent.click(screen.getByTestId('modal-backdrop'));
    expect(mockOnModalToggle.mock.calls).toEqual([[false], [false], [false]]);
  });

  it('opens full screen in the app below its header: no title of its own, the wide list, and a close control', () => {
    renderSelector();

    const page = screen.getByRole('dialog', { name: 'Select payment account' });
    expect(page).toHaveClass('max-w-screen-md');
    expect(screen.getByTestId('modal-backdrop')).toHaveClass('bg-white');
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    const stack = screen.getByTestId('selector-stack');
    expect(stack).toHaveAttribute('data-margin-x', '9');
    expect(stack.parentElement).not.toHaveClass('px-6');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mockOnModalToggle).toHaveBeenCalledWith(false);
  });
});
