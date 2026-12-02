import { fireEvent, render, screen } from '@testing-library/react';
import { COPY } from './copy';
import { BreakdownPanel, KpiTile, ReferralCard, SegmentedControl } from './ui';

describe('partner dashboard primitives', () => {
  it('renders an accessible segmented control and emits enabled choices', () => {
    const onChange = jest.fn();
    render(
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
  });

  it('renders KPI and referral variants with stable withheld state', () => {
    render(
      <>
        <KpiTile testId="kpi" label="Label" secondary wide withheld>
          Withheld
        </KpiTile>
        <ReferralCard
          testId="referral"
          label="Referral"
          value={null}
          currency="CHF"
          locale="en-CH"
          withheld="Withheld"
        />
      </>,
    );
    expect(screen.getByTestId('kpi')).toHaveAttribute('data-state', 'withheld');
    expect(screen.getByTestId('referral')).toHaveTextContent('Withheld');
  });

  it('renders populated, withheld and empty breakdowns', () => {
    const { rerender } = render(
      <BreakdownPanel
        testId="breakdown"
        title="Assets"
        rows={[
          { key: 'bank-transfer', volume: 100, transactions: 2 },
          { key: 'custom', volume: null, transactions: null },
        ]}
        factor={1}
        currency="CHF"
        locale="en-CH"
        copy={COPY.en}
      />,
    );
    expect(screen.getByTestId('breakdown')).toHaveTextContent('Bank transfer');
    expect(screen.getByTestId('breakdown')).toHaveTextContent('custom');
    expect(screen.getByTestId('breakdown')).toHaveTextContent('Withheld');

    rerender(
      <BreakdownPanel
        testId="breakdown"
        title="Assets"
        rows={[]}
        factor={1}
        currency="CHF"
        locale="en-CH"
        copy={COPY.en}
      />,
    );
    expect(screen.getByTestId('breakdown')).toHaveTextContent('No breakdown available');
  });
});
