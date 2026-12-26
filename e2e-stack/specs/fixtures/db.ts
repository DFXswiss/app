import { AsyncLocalStorage } from 'node:async_hooks';
import { Client } from 'pg';
import type { ClientConfig } from 'pg';

function dbConfig(): ClientConfig {
  return {
    host: process.env.E2E_PG_HOST ?? 'sql-dfx-api-loc',
    port: Number(process.env.E2E_PG_PORT ?? '5432'),
    user: process.env.E2E_PG_USER ?? 'sa',
    password: process.env.E2E_PG_PASSWORD ?? 'LocalDev2026',
    database: process.env.E2E_PG_DATABASE ?? 'dfx',
    ssl: false as const,
  };
}

const sharedClient = new AsyncLocalStorage<Client>();

/**
 * Runs `fn` with one pg client for every query below it (withDb, queryRows, queryOne). For work of many small queries one
 * after the other, where a connection per query costs more than the queries.
 */
export async function withSharedDb<T>(fn: () => Promise<T>): Promise<T> {
  return withDb((client) => sharedClient.run(client, fn));
}

/**
 * Opens a short-lived pg client, runs `fn`, always closes the client in `finally`; inside withSharedDb, runs `fn` on its
 * client.
 */
export async function withDb<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const shared = sharedClient.getStore();
  if (shared) return fn(shared);

  const client = new Client(dbConfig());
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function queryRows<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> {
  return withDb(async (client) => {
    const result = await client.query(sql, params);
    return result.rows as T[];
  });
}

export async function queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined> {
  const rows = await queryRows<T>(sql, params);
  return rows[0];
}

/**
 * Polls until the query returns at least one row, or the timeout elapses.
 * Throws with the last-seen row count and the SQL that was run.
 */
export async function waitForRow<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
  timeoutMs = 15000,
): Promise<T> {
  return waitForMatchingRow<T>(sql, params, () => true, timeoutMs);
}

/**
 * Like waitForRow, but polls until a returned row satisfies `matches`. For conditions Postgres cannot
 * evaluate because the API encrypts the column: select it and compare `decryptPii(...)` in `matches`.
 */
export async function waitForMatchingRow<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] | undefined,
  matches: (row: T) => boolean,
  timeoutMs = 15000,
): Promise<T> {
  const started = Date.now();
  const intervalMs = 500;
  let lastCount = 0;

  while (Date.now() - started < timeoutMs) {
    const rows = await queryRows<T>(sql, params);
    lastCount = rows.length;
    const index = rows.findIndex(matches);
    if (index >= 0) {
      return rows[index];
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  throw new Error(`waitForRow timed out after ${timeoutMs}ms (last row count: ${lastCount}). SQL: ${sql}`);
}
