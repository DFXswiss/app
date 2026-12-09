import { useMemo } from 'react';
import { useGuardedApi } from './guarded-api.hook';

// The answer of POST support/debug: the column names in the order of the query's select, and the rows with the
// values in the same order (DebugQueryResult of the API).
export interface DebugQueryResult {
  keys: string[];
  rows: unknown[][];
}

// Sends a structured debug query (Debug, Support, Compliance, Admin and SuperAdmin). The API checks the query against
// its own allowlist and caps and answers 400 with the reason; 403 "Endpoint disabled" while its SupportDebug process is
// off. The SDK has no hook for this staff route, so it goes through useGuardedApi like the other staff hooks.
export function useDebugQuery(): { runQuery: (query: unknown) => Promise<DebugQueryResult> } {
  const { call } = useGuardedApi();

  return useMemo(
    () => ({
      runQuery: (query: unknown) => call<DebugQueryResult>({ url: 'support/debug', method: 'POST', data: query }),
    }),
    [call],
  );
}
