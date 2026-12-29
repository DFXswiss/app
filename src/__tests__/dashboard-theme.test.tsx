// The dashboard screens in both themes: what each one loads and shows, and that its text, its cards and its charts
// follow the theme. ApexCharts, the SDK session and the hooks of the app shell are replaced.

const mockUseSessionContext = jest.fn();
jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => mockUseSessionContext(),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: () => <div data-testid="loading-spinner" />,
}));

const mockCharts: { options: ApexOptions }[] = [];
jest.mock('react-apexcharts', () => ({
  __esModule: true,
  default: (props: { options: ApexOptions }) => {
    mockCharts.push(props);
    return <div data-testid="chart" />;
  },
}));

const mockApi = {
  getFinancialLog: jest.fn(),
  getFinancialLogChart: jest.fn(),
  getFinancialChanges: jest.fn(),
  getLatestBalance: jest.fn(),
};
jest.mock('src/hooks/dashboard.hook', () => ({ useDashboard: () => mockApi }));

const mockUseAdminGuard = jest.fn();
jest.mock('src/hooks/guard.hook', () => ({ useAdminGuard: () => mockUseAdminGuard() }));

const mockUseLayoutOptions = jest.fn();
jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (options: unknown) => mockUseLayoutOptions(options),
}));

const mockNavigate = jest.fn();
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApexOptions } from 'apexcharts';
import { ComponentType } from 'react';
import { ThemeContextProvider } from 'src/contexts/theme.context';
import { FinancialChangesEntry, FinancialLogEntry, LatestBalanceResponse } from 'src/dto/dashboard.dto';
import DashboardFinancialHistoryScreen from 'src/screens/dashboard-financial-history.screen';
import DashboardFinancialLiquidityScreen from 'src/screens/dashboard-financial-liquidity.screen';
import DashboardFinancialLiveScreen from 'src/screens/dashboard-financial-live.screen';
import DashboardFinancialOverviewScreen from 'src/screens/dashboard-financial-overview.screen';
import DashboardFinancialScreen from 'src/screens/dashboard-financial.screen';
import DashboardScreen from 'src/screens/dashboard.screen';
import { formatChfOrDash, formatSwissDateTimeWithSeconds } from 'src/util/utils';

const T1 = '2026-12-01T00:00:00.000Z';
const T2 = '2026-12-02T00:00:00.000Z';

function logEntry(timestamp: string, byType = true): FinancialLogEntry {
  return {
    timestamp,
    totalBalanceChf: 30,
    btcPriceChf: 90000,
    plusBalanceChf: 50,
    minusBalanceChf: 20,
    ...(byType && { balancesByType: { CHF: { plusBalanceChf: 50, minusBalanceChf: 20 } } }),
  };
}

const CHANGES = [T1, T2].map(
  (timestamp) =>
    ({
      timestamp,
      total: 1,
      plus: { total: 4, buyCrypto: 1, buyFiat: 1, paymentLink: 1, trading: 1 },
      minus: { total: 3, ref: { total: 1 }, binance: { total: 1 }, blockchain: { total: 1 } },
    }) as FinancialChangesEntry,
);

const LATEST: LatestBalanceResponse = {
  timestamp: T2,
  byType: [
    { name: 'CHF', plusBalanceChf: 500, minusBalanceChf: 100, netBalanceChf: 400 },
    { name: 'BTC', plusBalanceChf: 300, minusBalanceChf: 50, netBalanceChf: 250 },
  ],
  byBlockchain: [{ name: 'Bitcoin', plusBalanceChf: 300, minusBalanceChf: 50, netBalanceChf: 250 }],
};

function renderScreen(Screen: ComponentType, dark: boolean): HTMLElement {
  window.localStorage.setItem('dfx.srv.darkMode', String(dark));
  return render(
    <ThemeContextProvider>
      <Screen />
    </ThemeContextProvider>,
  ).container;
}

function chartModes(): (string | undefined)[] {
  return Array.from(new Set(mockCharts.map(({ options }) => options.theme?.mode)));
}

describe('dashboard screens', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCharts.length = 0;
    mockUseSessionContext.mockReturnValue({ isLoggedIn: true });
    mockApi.getFinancialLog.mockResolvedValue({ entries: [logEntry(T1), logEntry(T2)] });
    mockApi.getFinancialLogChart.mockResolvedValue({ entries: [logEntry(T1), logEntry(T2)] });
    mockApi.getFinancialChanges.mockResolvedValue({ entries: CHANGES });
    mockApi.getLatestBalance.mockResolvedValue(LATEST);
  });

  afterEach(() => window.localStorage.clear());

  it.each([
    [false, '#111827', '#6b7280'],
    [true, '#ffffff', '#9AA5B8'],
  ])('the hub pages take their text colours from the theme (dark: %s)', (dark, text, muted) => {
    const dashboard = renderScreen(DashboardScreen, dark);
    expect(dashboard.firstElementChild).toHaveStyle({ color: text });
    expect(screen.getByText('Balance overview, history, liquidity & expenses')).toHaveStyle({ color: muted });
    fireEvent.click(screen.getByText('Financial'));
    expect(mockNavigate).toHaveBeenCalledWith('/dashboard/financial');

    const financial = renderScreen(DashboardFinancialScreen, dark);
    expect(financial.firstElementChild).toHaveStyle({ color: text });
    expect(screen.getByText('Balance history over time')).toHaveStyle({ color: muted });
    fireEvent.click(screen.getByText('Balance history over time'));
    expect(mockNavigate).toHaveBeenLastCalledWith('/dashboard/financial/history');
    expect(mockUseAdminGuard).toHaveBeenCalled();
  });

  describe('history', () => {
    it.each([
      [false, '#111827', '#f3f4f6', [undefined, 'light']],
      [true, '#ffffff', '#082948', ['dark']],
    ])('draws all ten charts in the theme (dark: %s)', async (dark, text, inactive, modes) => {
      const container = renderScreen(DashboardFinancialHistoryScreen, dark);

      await waitFor(() => expect(screen.getAllByTestId('chart')).toHaveLength(10));
      expect(container.firstElementChild).toHaveStyle({ color: text });
      expect(screen.getByRole('button', { name: '24h' })).toHaveStyle({ background: '#3b82f6' });
      expect(screen.getByRole('button', { name: '1W' })).toHaveStyle({ background: inactive });
      expect(chartModes()).toEqual(modes);
    });

    it('loads the chosen time frame and opens the expenses', async () => {
      renderScreen(DashboardFinancialHistoryScreen, false);
      fireEvent.click(await screen.findByRole('button', { name: 'Details' }));
      expect(mockNavigate).toHaveBeenCalledWith('/dashboard/financial/history/expenses');
      expect(mockApi.getFinancialLog).toHaveBeenLastCalledWith(expect.any(String), false);

      fireEvent.click(screen.getByRole('button', { name: '1M' }));

      await waitFor(() => expect(mockApi.getFinancialLog).toHaveBeenLastCalledWith(expect.any(String), true));
      expect(mockApi.getFinancialChanges).toHaveBeenLastCalledWith(expect.any(String), true);
      await waitFor(() => expect(screen.getAllByTestId('chart')).toHaveLength(10));
    });

    it('says that the balance by type is missing when an entry has none', async () => {
      mockApi.getFinancialLog.mockResolvedValue({ entries: [logEntry(T1), logEntry(T2, false)] });
      renderScreen(DashboardFinancialHistoryScreen, true);

      expect(await screen.findByText(/did not include balancesByType/)).toBeInTheDocument();
      expect(screen.getAllByTestId('chart')).toHaveLength(7);
    });

    it('draws the charts without a time range when there are no entries', async () => {
      mockApi.getFinancialLog.mockResolvedValue({ entries: [] });
      mockApi.getFinancialChanges.mockResolvedValue({ entries: [] });
      renderScreen(DashboardFinancialHistoryScreen, false);

      await waitFor(() => expect(screen.getAllByTestId('chart')).toHaveLength(10));
      for (const { options } of mockCharts) expect(options.xaxis).not.toHaveProperty('min');
    });
  });

  describe.each([
    ['live', DashboardFinancialLiveScreen, 'Balance by Type'],
    ['liquidity', DashboardFinancialLiquidityScreen, 'Liquidity by Provider'],
  ])('%s', (_name, Screen, heading) => {
    it.each([
      [false, '#111827', 'light'],
      [true, '#ffffff', 'dark'],
    ])('shows the balances and the chart in the theme (dark: %s)', async (dark, text, mode) => {
      const container = renderScreen(Screen, dark);

      expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
      expect(container.firstElementChild).toHaveStyle({ color: text });
      expect(screen.getByText(formatChfOrDash(650))).toHaveStyle({ color: text });
      expect(chartModes()).toEqual([mode]);
    });

    it('shows dashes when the balance cannot be loaded', async () => {
      mockApi.getLatestBalance.mockRejectedValue(new Error('offline'));
      renderScreen(Screen, false);

      expect((await screen.findAllByText('-')).length).toBeGreaterThan(0);
      expect(screen.queryByTestId('chart')).toBeNull();
    });
  });

  describe('overview', () => {
    afterEach(() => jest.useRealTimers());

    it('is the same dark design in both themes', async () => {
      jest.useFakeTimers({ now: new Date(T2) });
      const pages: string[] = [];
      for (const dark of [false, true]) {
        const container = renderScreen(DashboardFinancialOverviewScreen, dark);
        await act(async () => undefined);
        expect(screen.getAllByTestId('chart')).toHaveLength(2);
        expect(container.firstElementChild).toHaveClass('bg-[#072440]');
        expect(container.querySelector('.bg-white')).toBeNull();
        expect(screen.getByText(formatChfOrDash(650))).toHaveStyle({ color: '#ffffff' });
        pages.push(container.innerHTML);
        cleanup();
      }

      expect(pages[1]).toBe(pages[0]);
      expect(chartModes()).toEqual(['dark']);
    });

    it('loads the chosen time frame, and again every minute', async () => {
      jest.useFakeTimers({ now: new Date(T2) });
      renderScreen(DashboardFinancialOverviewScreen, false);
      await act(async () => undefined);
      expect(mockApi.getFinancialLogChart).toHaveBeenLastCalledWith(expect.any(String), false);

      fireEvent.click(screen.getByRole('button', { name: 'All' }));
      await act(async () => undefined);
      expect(mockApi.getFinancialLogChart).toHaveBeenLastCalledWith(undefined, true);
      expect(mockApi.getFinancialLogChart).toHaveBeenCalledTimes(2);

      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(mockApi.getFinancialLogChart).toHaveBeenCalledTimes(3);
      expect(mockApi.getLatestBalance).toHaveBeenCalledTimes(3);
    });

    it('spans the time from the first to the last entry in any order', async () => {
      mockApi.getFinancialLogChart.mockResolvedValue({ entries: [logEntry(T2), logEntry(T1)] });
      renderScreen(DashboardFinancialOverviewScreen, false);

      await waitFor(() => expect(screen.getAllByTestId('chart')).toHaveLength(2));
      const range = { min: new Date(T1).getTime(), max: new Date(T2).getTime() };
      expect(mockCharts.map(({ options }) => options.xaxis)).toContainEqual(expect.objectContaining(range));
    });

    it('shows dashes and only the empty balance chart when nothing can be loaded', async () => {
      mockApi.getLatestBalance.mockRejectedValue(new Error('offline'));
      mockApi.getFinancialLogChart.mockRejectedValue(new Error('offline'));
      renderScreen(DashboardFinancialOverviewScreen, false);

      expect(await screen.findAllByTestId('chart')).toHaveLength(1);
      expect(mockCharts[0].options.xaxis).not.toHaveProperty('min');
      expect(screen.getAllByText('-')).toHaveLength(4);
    });
  });

  it('live shows the plus and minus sums and the time of the balance', async () => {
    renderScreen(DashboardFinancialLiveScreen, false);

    expect(await screen.findByText(formatChfOrDash(800))).toBeInTheDocument();
    expect(screen.getByText(formatChfOrDash(150))).toBeInTheDocument();
    expect(screen.getByText(formatSwissDateTimeWithSeconds(T2))).toBeInTheDocument();
  });

  it.each([
    ['history', DashboardFinancialHistoryScreen],
    ['live', DashboardFinancialLiveScreen],
    ['liquidity', DashboardFinancialLiquidityScreen],
    ['overview', DashboardFinancialOverviewScreen],
  ])('%s loads nothing while logged out', (_name, Screen) => {
    mockUseSessionContext.mockReturnValue({ isLoggedIn: false });
    renderScreen(Screen, false);

    expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    for (const load of Object.values(mockApi)) expect(load).not.toHaveBeenCalled();
  });
});
