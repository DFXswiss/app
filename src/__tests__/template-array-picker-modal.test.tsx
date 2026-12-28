import { fireEvent, render, screen, within } from '@testing-library/react';
import { MutableRefObject, ReactElement } from 'react';
import { TemplateArrayPickerModal } from '../components/support-templates/template-array-picker-modal';
import { LayoutContextProvider } from '../contexts/layout.context';
import { TransactionInfo } from '../hooks/compliance.hook';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

jest.mock('../util/compliance-helpers', () => ({ formatDateTime: (value: string) => `at ${value}` }));

const TRANSACTIONS = [
  { id: 1, uid: 'T-1', type: 'BuyCrypto', amountInChf: 12.5, inputAmount: 100, inputAsset: 'CHF', created: 'd1' },
  { id: 2, uid: 'T-2', created: 'd2' },
  { id: 3, uid: 'T-3', inputAmount: 5, created: 'd3' },
] as unknown as TransactionInfo[];

// The real Modal portals into the layout root, as in the app.
function renderInLayout(ui: ReactElement): void {
  const rootRef: MutableRefObject<HTMLDivElement | null> = { current: null };
  const empty: MutableRefObject<HTMLDivElement | null> = { current: null };
  render(
    <>
      <div ref={rootRef} />
      <LayoutContextProvider modalRootRef={empty} scrollRef={empty} rootRef={rootRef}>
        {ui}
      </LayoutContextProvider>
    </>,
  );
}

describe('TemplateArrayPickerModal', () => {
  it('renders nothing while closed', () => {
    renderInLayout(
      <TemplateArrayPickerModal isOpen={false} transactions={TRANSACTIONS} onSelect={jest.fn()} onCancel={jest.fn()} />,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lists the transactions with their values or dashes and selects the clicked one', () => {
    const onSelect = jest.fn();
    renderInLayout(<TemplateArrayPickerModal isOpen transactions={TRANSACTIONS} onSelect={onSelect} onCancel={jest.fn()} />);

    const dialog = screen.getByRole('dialog', { name: 'Transaktion auswählen' });
    expect(dialog).toHaveClass('bg-white');
    expect(within(dialog).getByRole('heading', { name: 'Transaktion auswählen' })).toBeInTheDocument();

    const [, full, empty, inputOnly] = within(dialog).getAllByRole('row');
    expect(full).toHaveTextContent('1T-1BuyCrypto12.50100 CHFat d1');
    expect(empty).toHaveTextContent('2T-2---at d2');
    expect(inputOnly).toHaveTextContent('3T-3--5 at d3');

    fireEvent.click(empty);
    expect(onSelect).toHaveBeenCalledWith(2);
  });

  it('closes with its close control, Abbrechen, Escape and the backdrop', () => {
    const onCancel = jest.fn();
    renderInLayout(<TemplateArrayPickerModal isOpen transactions={[]} onSelect={jest.fn()} onCancel={onCancel} />);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(screen.getByTestId('modal-backdrop'));
    fireEvent.click(screen.getByTestId('modal-backdrop'));
    expect(onCancel).toHaveBeenCalledTimes(4);
  });
});
