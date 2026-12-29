import { useSessionContext } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { type JSX, useEffect, useMemo, useState } from 'react';
import { BalanceByTypeMinusChart, BalanceByTypePlusChart, BalanceByTypeTotalChart } from 'src/components/dashboard/balance-by-type-area-chart';
import { FinancialChangesMinusChart, FinancialChangesPlusChart, FinancialChangesTotalChart } from 'src/components/dashboard/financial-changes-chart';
import { TotalBalanceLongChart } from 'src/components/dashboard/total-balance-long-chart';
import { ShortTermMinusChart, ShortTermPlusChart, ShortTermTotalChart } from 'src/components/dashboard/total-balance-short-chart';
import { useThemeContext } from 'src/contexts/theme.context';
import { FinancialChangesEntry, FinancialLogEntry, FinancialLogEntryWithBalancesByType } from 'src/dto/dashboard.dto';
import { useDashboard } from 'src/hooks/dashboard.hook';
import { useAdminGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { getFromDateByTimeframe, isDailySample, Timeframe, TimeRange } from 'src/util/chart';

const TIMEFRAME_OPTIONS = [Timeframe.DAY, Timeframe.THREE_DAYS, Timeframe.WEEK, Timeframe.MONTH] as const;

function hasBalancesByType(entry: FinancialLogEntry): entry is FinancialLogEntryWithBalancesByType {
  return entry.balancesByType !== undefined;
}

export default function DashboardFinancialLogScreen(): JSX.Element {
  useAdminGuard();
  useLayoutOptions({ title: 'Financial Log', noMaxWidth: true });

  const { navigate } = useNavigation();
  const { isLoggedIn } = useSessionContext();
  const { getFinancialLog, getFinancialChanges } = useDashboard();
  const { isDark, tokens } = useThemeContext();

  const [timeframe, setTimeframe] = useState<Timeframe>(Timeframe.DAY);
  const [logEntries, setLogEntries] = useState<FinancialLogEntry[]>([]);
  const [changesEntries, setChangesEntries] = useState<FinancialChangesEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!isLoggedIn) return;

    setIsLoading(true);

    const from = new Date(getFromDateByTimeframe(timeframe)).toISOString();
    const dailySample = isDailySample(timeframe);

    Promise.all([getFinancialLog(from, dailySample), getFinancialChanges(from, dailySample)])
      .then(([logData, changesData]) => {
        setLogEntries(logData.entries);
        setChangesEntries(changesData.entries);
      })
      .finally(() => setIsLoading(false));
  }, [isLoggedIn, timeframe]);

  const timeRange = useMemo((): TimeRange | undefined => {
    const allTimestamps = [
      ...logEntries.map((e) => new Date(e.timestamp).getTime()),
      ...changesEntries.map((e) => new Date(e.timestamp).getTime()),
    ];
    if (allTimestamps.length === 0) return undefined;
    return { min: Math.min(...allTimestamps), max: Math.max(...allTimestamps) };
  }, [logEntries, changesEntries]);

  const inactiveBtnBg = isDark ? '#082948' : '#f3f4f6';
  const inactiveBtnColor = isDark ? '#D6DBE2' : '#374151';

  const balanceByTypeLogEntries = useMemo((): FinancialLogEntryWithBalancesByType[] | undefined => {
    const result: FinancialLogEntryWithBalancesByType[] = [];
    for (const entry of logEntries) {
      if (!hasBalancesByType(entry)) return undefined;
      result.push(entry);
    }
    return result;
  }, [logEntries]);

  return (
    <div className="space-y-4 p-4 w-full self-stretch" style={{ color: tokens.textPrimary }}>
      {/* Timeframe Selector */}
      <div className="flex gap-2">
        {TIMEFRAME_OPTIONS.map((tf) => (
          <button
            key={tf}
            onClick={() => setTimeframe(tf)}
            className="px-4 py-1.5 rounded text-sm font-medium transition-colors"
            style={{
              background: tf === timeframe ? '#3b82f6' : inactiveBtnBg,
              color: tf === timeframe ? '#ffffff' : inactiveBtnColor,
            }}
          >
            {tf}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="flex justify-center items-center w-full h-96">
          <StyledLoadingSpinner size={SpinnerSize.LG} />
        </div>
      ) : (
        <>
          {/* Fee Income */}
          <div className="bg-white dark:bg-dfxBlue-700 rounded-lg shadow p-4">
            <FinancialChangesPlusChart entries={changesEntries} timeRange={timeRange} dark={isDark} />
          </div>
          <div className="bg-white dark:bg-dfxBlue-700 rounded-lg shadow p-4">
            <FinancialChangesMinusChart entries={changesEntries} timeRange={timeRange} dark={isDark} onDetails={() => navigate('/dashboard/financial/history/expenses')} />
          </div>
          <div className="bg-white dark:bg-dfxBlue-700 rounded-lg shadow p-4">
            <FinancialChangesTotalChart entries={changesEntries} timeRange={timeRange} dark={isDark} />
          </div>

          {/* Total Balance vs BTC */}
          <div className="bg-white dark:bg-dfxBlue-700 rounded-lg shadow p-4">
            <TotalBalanceLongChart entries={logEntries} timeRange={timeRange} dark={isDark} />
          </div>

          {/* Balance Breakdown */}
          <div className="bg-white dark:bg-dfxBlue-700 rounded-lg shadow p-4">
            <ShortTermPlusChart entries={logEntries} timeRange={timeRange} dark={isDark} />
          </div>
          <div className="bg-white dark:bg-dfxBlue-700 rounded-lg shadow p-4">
            <ShortTermMinusChart entries={logEntries} timeRange={timeRange} dark={isDark} />
          </div>
          <div className="bg-white dark:bg-dfxBlue-700 rounded-lg shadow p-4">
            <ShortTermTotalChart entries={logEntries} timeRange={timeRange} dark={isDark} />
          </div>

          {/* Balance by Financial Type */}
          {balanceByTypeLogEntries ? (
            <>
              <div className="bg-white dark:bg-dfxBlue-700 rounded-lg shadow p-4">
                <BalanceByTypePlusChart entries={balanceByTypeLogEntries} timeRange={timeRange} dark={isDark} />
              </div>
              <div className="bg-white dark:bg-dfxBlue-700 rounded-lg shadow p-4">
                <BalanceByTypeMinusChart entries={balanceByTypeLogEntries} timeRange={timeRange} dark={isDark} />
              </div>
              <div className="bg-white dark:bg-dfxBlue-700 rounded-lg shadow p-4">
                <BalanceByTypeTotalChart entries={balanceByTypeLogEntries} timeRange={timeRange} dark={isDark} />
              </div>
            </>
          ) : (
            <div className="bg-white dark:bg-dfxBlue-700 rounded-lg shadow p-4">
              Balance by financial type is unavailable because the response did not include balancesByType.
            </div>
          )}
        </>
      )}
    </div>
  );
}
