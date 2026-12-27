import { fireEvent, render, screen } from '@testing-library/react';
import { setupLanguages } from 'src/translations';
import { dashboardCopy } from '../copy';
import { BreakdownPanel, KpiTile, SegmentedControl } from '../ui';

setupLanguages();

describe('WalletPartner dashboard primitives', () => {
  const copy = dashboardCopy('en');
  it('renders an accessible segmented control and emits string and numeric choices', () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <SegmentedControl
        ariaLabel="Choice"
        value="one"
        options={[
          { value: 'one', label: 'One', testId: 'one' },
          { value: 'two', label: 'Two', testId: 'two' },
        ]}
        onChange={onChange}
        testId="choice"
      />,
    );
    expect(screen.getByTestId('choice')).toHaveAttribute('aria-label', 'Choice');
    expect(screen.getByTestId('one')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('two'));
    expect(onChange).toHaveBeenCalledWith('two');

    rerender(
      <SegmentedControl
        ariaLabel="Numeric choice"
        value={1}
        options={[
          { value: 1, label: 'One' },
          { value: 2, label: 'Two' },
        ]}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Two' }));
    expect(onChange).toHaveBeenLastCalledWith(2);
  });

  it('renders KPI values with and without a caption', () => {
    render(
      <>
        <KpiTile testId="with-caption" label="Active" caption="distinct addresses">
          4
        </KpiTile>
        <KpiTile testId="plain" label="Volume">
          10 CHF
        </KpiTile>
      </>,
    );
    expect(screen.getByTestId('with-caption')).toHaveTextContent('Active4distinct addresses');
    expect(screen.getByTestId('plain')).toHaveTextContent('Volume10 CHF');
    expect(screen.getAllByTestId('kpi-value')).toHaveLength(2);
  });

  it('renders selected-currency and own-currency breakdown rows plus an empty panel', () => {
    const { rerender } = render(
      <BreakdownPanel
        testId="breakdown"
        title="Assets"
        rows={[
          { key: 'bank-transfer', volume: '100.00', transactions: 2 },
          { key: 'EUR', volume: '40.00', transactions: 1, currency: 'EUR' },
        ]}
        currency="CHF"
        locale="en-US"
        copy={copy}
      />,
    );
    expect(screen.getByTestId('breakdown')).toHaveTextContent('Bank transfer100.00 CHF(2)');
    expect(screen.getByTestId('breakdown')).toHaveTextContent('EUR40.00 EUR(1)');
    expect(screen.getAllByTestId('bar-row')).toHaveLength(2);
    expect(document.querySelectorAll('.wallet-partner-bar')).toHaveLength(2);

    rerender(
      <BreakdownPanel
        testId="breakdown"
        title="Fiat"
        rows={[
          { key: 'CHF', volume: '100.00', transactions: 2, currency: 'CHF' },
          { key: 'USD', volume: '500.00', transactions: 1, currency: 'USD' },
        ]}
        currency="CHF"
        locale="en-US"
        copy={copy}
        comparable={false}
      />,
    );
    expect(screen.getAllByTestId('bar-row').map((row) => row.textContent)).toEqual([
      'CHF100.00 CHF(2)',
      'USD500.00 USD(1)',
    ]);
    expect(document.querySelector('.wallet-partner-bar')).not.toBeInTheDocument();

    rerender(<BreakdownPanel testId="breakdown" title="Assets" rows={[]} currency="CHF" locale="en-US" copy={copy} />);
    expect(screen.getByTestId('breakdown')).toHaveAttribute('data-state', 'empty');
    expect(screen.getByTestId('breakdown')).toHaveTextContent('No data.');
  });
});
