import { StyledButton, StyledButtonWidth, StyledVerticalStack } from '@dfx.swiss/react-components';
import { useState } from 'react';
import { DebugQueryResult, useDebugQuery } from 'src/hooks/debug-query.hook';
import { useDebugQueryGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';

export const EXAMPLE_QUERY = JSON.stringify(
  {
    table: 'asset',
    select: [
      { kind: 'column', column: 'id' },
      { kind: 'column', column: 'uniqueName' },
    ],
    orderBy: [{ column: 'id', direction: 'ASC' }],
    limit: 5,
  },
  null,
  2,
);

// The text of a failed query: the message of the ApiException that useApi of @dfx.swiss/react throws (for a 400 with
// several failed checks, the package hands them on as one text joined by commas), else a fixed text.
export function errorText(error: unknown): string {
  const message = (error as { message?: unknown } | undefined)?.message;
  return typeof message === 'string' && message !== '' ? message : 'The query failed.';
}

export function cellText(value: unknown): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
}

// Internal staff page: sends the structured query in the text field to POST support/debug and shows the answer.
export default function SupportDebugScreen(): JSX.Element {
  useDebugQueryGuard();
  useLayoutOptions({ title: 'Debug Query', backButton: true, noMaxWidth: true });

  const { runQuery } = useDebugQuery();
  const [query, setQuery] = useState(EXAMPLE_QUERY);
  const [result, setResult] = useState<DebugQueryResult>();
  const [error, setError] = useState<string>();
  const [isRunning, setIsRunning] = useState(false);

  async function run(): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(query);
    } catch {
      setResult(undefined);
      setError('The query is not valid JSON.');
      return;
    }

    setIsRunning(true);
    setError(undefined);
    setResult(undefined);
    try {
      setResult(await runQuery(parsed));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <StyledVerticalStack gap={4} full>
      <label className="w-full text-left text-sm font-semibold text-dfxBlue-800" htmlFor="debug-query">
        Query (JSON)
      </label>
      <textarea
        id="debug-query"
        className="w-full font-mono text-sm p-2 border border-dfxGray-500 rounded"
        rows={12}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        spellCheck={false}
      />
      <StyledButton label="Run" onClick={run} isLoading={isRunning} width={StyledButtonWidth.MIN} />

      {error && (
        <p role="alert" className="w-full text-left text-dfxRed-100">
          {error}
        </p>
      )}

      {result && (
        <div className="w-full overflow-x-auto">
          <table className="w-full border-collapse bg-white text-left text-sm text-dfxBlue-800" aria-label="Result">
            <thead>
              <tr className="bg-dfxGray-300">
                {result.keys.map((key, columnIndex) => (
                  // by position: the API may return the same column name twice
                  <th key={columnIndex} className="px-2 py-1 font-semibold">
                    {key}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-b border-dfxGray-300">
                  {row.map((value, columnIndex) => (
                    <td key={columnIndex} className="px-2 py-1 font-mono">
                      {cellText(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </StyledVerticalStack>
  );
}
