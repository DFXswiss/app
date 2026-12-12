import { type JSX, useState } from 'react';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useRealunitCompliance } from 'src/hooks/realunit-compliance.hook';

// Download of the customers with their first REALU purchase in a period, as a CSV file for an import into HubSpot.
export function CustomerExportPanel(): JSX.Element {
  const { translate } = useSettingsContext();
  const { exportCustomers } = useRealunitCompliance();

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string>();

  // the API decides on the period; the button waits only for both dates
  const isComplete = !!from && !!to;

  // a refusal names the period it refused, so a new date removes it; the dates are fixed while a download runs, so its
  // answer always belongs to the period shown
  function changePeriod(set: (value: string) => void, value: string): void {
    set(value);
    setError(undefined);
  }

  function handleExport(): void {
    setIsLoading(true);
    setError(undefined);
    exportCustomers(from, to)
      // an empty message (a proxy's error page over HTTP/2 has no status text) still shows the hint
      .catch((e: Error) => setError(e.message || translate('screens/compliance', 'Unknown error')))
      .finally(() => setIsLoading(false));
  }

  return (
    <div className="bg-white rounded-lg shadow-sm p-3 flex flex-col gap-2 text-sm text-dfxBlue-800">
      <span className="font-semibold">{translate('screens/compliance', 'Customer export (first purchase)')}</span>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-1.5">
          {translate('screens/compliance', 'From')}
          <input
            type="date"
            className="px-2 py-1 border border-dfxGray-400 rounded bg-white"
            value={from}
            disabled={isLoading}
            onChange={(e) => changePeriod(setFrom, e.target.value)}
          />
        </label>
        <label className="flex items-center gap-1.5">
          {translate('screens/compliance', 'Until')}
          <input
            type="date"
            className="px-2 py-1 border border-dfxGray-400 rounded bg-white"
            value={to}
            disabled={isLoading}
            onChange={(e) => changePeriod(setTo, e.target.value)}
          />
        </label>
        <button
          type="button"
          className="px-4 py-1.5 bg-dfxBlue-400 text-white rounded text-sm hover:bg-dfxBlue-800 transition-colors disabled:opacity-50 whitespace-nowrap"
          onClick={handleExport}
          disabled={!isComplete || isLoading}
        >
          {isLoading ? '…' : translate('screens/compliance', 'Download CSV')}
        </button>
      </div>
      {error && <ErrorHint message={error} />}
    </div>
  );
}
