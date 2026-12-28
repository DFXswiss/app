/**
 * Loaded by bypass.check.ts before fixtures/environment.ts (which the static check forbids for a spec of dev, stg or
 * prd, and which this stand-in check does on purpose): it keeps Node's own fetch and WebSocket before the guard
 * replaces them, and tries a request at module level, before any test. The Node guard (fixtures/node-guard.cjs), loaded
 * into the worker before this file, must stop all of them.
 */

export const savedFetch = globalThis.fetch;
export const SavedWebSocket = globalThis.WebSocket;

const api = process.env.E2E_STAND_IN_URL ?? '';
export const moduleLevelAttempt = savedFetch(`${api}/v1/bypass/module-level`).then(
  () => 'sent',
  () => 'refused',
);
