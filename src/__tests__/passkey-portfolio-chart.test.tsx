import type { WalletPortfolioHistory } from '@dfx.swiss/react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import PasskeyPortfolioChart from '../components/home/wallet/passkey-portfolio-chart';

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    locale: 'en-US',
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

function renderChart(props: Partial<Parameters<typeof PasskeyPortfolioChart>[0]> = {}) {
  const onPeriodChange = jest.fn();
  const view = render(<PasskeyPortfolioChart currency="CHF" period="1w" onPeriodChange={onPeriodChange} {...props} />);
  return { ...view, onPeriodChange };
}

const SYNCED_AT = '2026-12-07T12:00:00.000Z';

function history(patch: Partial<WalletPortfolioHistory> = {}): WalletPortfolioHistory {
  return {
    currency: 'chf',
    period: '1w',
    state: 'synced',
    syncedAt: SYNCED_AT,
    pricesSyncedAt: SYNCED_AT,
    pricesStale: false,
    testValue: false,
    points: [
      { time: 1, value: 10 },
      { time: 2, value: 8 },
      { time: 3, value: 12 },
    ],
    ...patch,
  };
}

const syncedAtText = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(
  new Date(SYNCED_AT),
);

describe('PasskeyPortfolioChart', () => {
  it('shows a skeleton of the chart height while loading, with an accessible note', () => {
    const { container } = renderChart();
    const skeleton = screen.getByTestId('passkey-portfolio-skeleton');
    expect(skeleton).toHaveAttribute('aria-busy', 'true');
    expect(skeleton).toHaveClass('h-24');
    expect(skeleton).toHaveTextContent('Loading chart');
    expect(container.querySelectorAll('.animate-pulse')).toHaveLength(2);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByTestId('passkey-portfolio-note')).not.toBeInTheDocument();
  });

  it('draws the total value with its current value and summary', () => {
    renderChart({ history: history() });
    const chart = screen.getByRole('img', { name: 'Total balance over 1W: from CHF 10.00 to CHF 12.00.' });
    expect(chart).toHaveAttribute('data-state', 'synced');
    expect(chart).toHaveClass('h-24');
    expect(chart.querySelectorAll('path')).toHaveLength(2);
    expect(screen.getByText('CHF 12.00')).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-portfolio-note')).not.toBeInTheDocument();
  });

  describe('in the glass design', () => {
    const line = (props: Partial<Parameters<typeof PasskeyPortfolioChart>[0]>) => {
      const { container, unmount } = render(
        <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
          <PasskeyPortfolioChart currency="CHF" period="1w" onPeriodChange={jest.fn()} {...props} />
        </GlassDesignContext.Provider>,
      );
      const text = container.querySelector('.h-6')?.textContent;
      unmount();
      return text;
    };

    // The card names the total above the chart. The chart takes the place its skeleton had.
    it('repeats no total below the drawn chart or while it loads, and keeps the line of every other state', () => {
      expect(line({ history: history() })).toBeUndefined();
      expect(line({})).toBeUndefined();
      expect(line({ history: history({ state: 'syncing' }) })).toBe('Total balanceSyncing…');
      expect(line({ history: history({ state: 'syncing', points: [] }) })).toBe('Total balance');
      expect(line({ history: history({ points: [] }) })).toBe('Total balance');
      expect(line({ failed: true })).toBe('Total balance');
    });
  });

  it('says syncing instead of a value while a wallet syncs, and never draws a zero', () => {
    renderChart({ history: history({ state: 'syncing', syncedAt: null, points: [{ time: 1, value: null }] }) });
    const syncing = screen.getByTestId('passkey-portfolio-syncing');
    expect(syncing).toHaveTextContent('Syncing…');
    expect(syncing).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByText(/0\.00/)).not.toBeInTheDocument();
  });

  it('draws the known points of a syncing account and says syncing instead of its last value', () => {
    renderChart({
      history: history({
        state: 'syncing',
        points: [
          { time: 1, value: 10 },
          { time: 2, value: null },
        ],
      }),
    });
    expect(screen.getByRole('img')).toHaveAttribute('data-state', 'syncing');
    expect(screen.getByText('Syncing…')).toBeInTheDocument();
    expect(screen.queryByText('CHF 10.00')).not.toBeInTheDocument();
  });

  it('keeps the values of a stale answer and says since when they are not current', () => {
    renderChart({ history: history({ state: 'stale', pricesStale: true }) });
    expect(screen.getByRole('img')).toHaveAttribute('data-state', 'stale');
    expect(screen.getByText('CHF 12.00')).toBeInTheDocument();
    expect(screen.getByTestId('passkey-portfolio-note')).toHaveTextContent(
      `Not current: last synchronized ${syncedAtText}. Prices are not current.`,
    );
  });

  it('names only the prices when they are not current, and no time for a stale answer without one', () => {
    const view = renderChart({ history: history({ pricesStale: true }) });
    expect(screen.getByTestId('passkey-portfolio-note')).toHaveTextContent(/^Prices are not current\.$/);
    view.rerender(
      <PasskeyPortfolioChart
        history={history({ state: 'stale', syncedAt: null })}
        currency="CHF"
        period="1w"
        onPeriodChange={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('passkey-portfolio-note')).not.toBeInTheDocument();
  });

  it('says there is no history yet for an account without a wallet', () => {
    renderChart({ history: history({ points: [] }) });
    expect(screen.getByTestId('passkey-portfolio-empty')).toHaveTextContent('No history yet');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('says the chart is not available after a failure or without a known value', () => {
    const view = renderChart({ failed: true });
    expect(screen.getByTestId('passkey-portfolio-error')).toHaveTextContent('Chart not available');
    expect(screen.getByTestId('passkey-portfolio-error')).toHaveClass('h-24');
    view.rerender(
      <PasskeyPortfolioChart
        history={history({ state: 'stale', points: [{ time: 1, value: null }] })}
        currency="CHF"
        period="1w"
        onPeriodChange={jest.fn()}
      />,
    );
    expect(screen.getByTestId('passkey-portfolio-error')).toBeInTheDocument();
  });

  it('switches the period', () => {
    const { onPeriodChange } = renderChart({ history: history(), period: 'all' });
    const group = screen.getByRole('group', { name: 'Period' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['1D', '1W', '1M', '1Y', 'All']);
    expect(within(group).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: '1W' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(within(group).getByRole('button', { name: '1D' }));
    expect(onPeriodChange).toHaveBeenCalledWith('1d');
  });
});
