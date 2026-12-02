import { fireEvent, render, screen } from '@testing-library/react';
import { COPY } from '../copy';
import { BreakdownPanel, KpiTile, ReferralCard, SegmentedControl } from '../ui';

describe('partner dashboard primitives', () => {
  it('renders an accessible segmented control and emits enabled choices', () => {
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
        disabled={(value) => value === 'one'}
      />,
    );
    expect(screen.getByRole('group', { name: 'Choice' })).toBeInTheDocument();
    expect(screen.getByTestId('choice')).toBeInTheDocument();
    expect(screen.getByTestId('one')).toBeDisabled();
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
    expect(screen.getByRole('button', { name: 'One' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Two' }));
    expect(onChange).toHaveBeenLastCalledWith(2);
  });

  it('renders ready, unavailable KPI and withheld referral variants', () => {
    render(
      <>
        <KpiTile testId="kpi" label="Label" secondary wide unavailable="Unavailable">
          Withheld
        </KpiTile>
        <KpiTile testId="ready-kpi" label="Ready label">
          Ready value
        </KpiTile>
        <ReferralCard
          testId="referral"
          label="Referral"
          value={null}
          currency="CHF"
          locale="en-US"
          unavailable="Unavailable"
          captionTestId="withheld-referral-caption"
        />
        <ReferralCard
          testId="ready-referral"
          label="Ready referral"
          value={12.5}
          currency="CHF"
          locale="en-US"
          unavailable="Unavailable"
          caption="Account-wide"
          captionTestId="ready-referral-caption"
        />
      </>,
    );
    expect(screen.getByTestId('kpi')).toHaveAttribute('data-state', 'unavailable');
    expect(screen.getByTestId('kpi')).toHaveTextContent('–');
    expect(screen.getByTestId('kpi-caption')).toHaveTextContent('Unavailable');
    expect(screen.getByTestId('ready-kpi')).toHaveAttribute('data-state', 'ready');
    expect(screen.getByTestId('ready-kpi')).toHaveTextContent('Ready label');
    expect(screen.getByTestId('ready-kpi')).toHaveTextContent('Ready value');
    expect(screen.getByTestId('referral')).toHaveTextContent('–');
    expect(screen.queryByTestId('withheld-referral-caption')).not.toBeInTheDocument();
    expect(screen.getByTestId('ready-referral')).toHaveAttribute('data-state', 'ready');
    expect(screen.getByText('12.50 CHF', { exact: true })).toBeInTheDocument();
    expect(screen.getByTestId('ready-referral-caption')).toHaveTextContent('Account-wide');
    expect(screen.getAllByTestId('kpi-value')).toHaveLength(2);
    expect(screen.getAllByTestId('kpi-absent')).toHaveLength(2);
  });

  it('renders populated, withheld and empty breakdowns', () => {
    const { container, rerender } = render(
      <BreakdownPanel
        testId="breakdown"
        title="Assets"
        rows={[
          { key: 'bank-transfer', volume: 100, transactions: 2 },
          { key: 'custom', volume: null, transactions: null },
        ]}
        factor={1}
        currency="CHF"
        locale="en-US"
        copy={COPY.en}
      />,
    );
    expect(screen.getByTestId('breakdown')).toHaveTextContent('Bank transfer');
    expect(screen.getByTestId('breakdown')).toHaveTextContent('custom');
    expect(screen.getByTestId('breakdown')).toHaveTextContent('Withheld');
    expect(container.querySelector('.partner-breakdown-value')?.textContent).toBe('100 CHF(2)');

    rerender(
      <BreakdownPanel
        testId="breakdown"
        title="Assets"
        rows={[]}
        factor={1}
        currency="CHF"
        locale="en-US"
        copy={COPY.en}
      />,
    );
    expect(screen.getByTestId('breakdown')).toHaveAttribute('data-state', 'empty');
    expect(screen.getByTestId('breakdown')).toHaveTextContent('No data.');
  });
});
