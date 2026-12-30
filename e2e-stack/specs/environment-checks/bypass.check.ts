/**
 * Stand-in check (fixtures/environment-stand-in.ts), never a spec of an environment: the ways around the request guard
 * a spec could take in Node, each to an address the stand-in's list allows, so only the guard itself can stop them:
 * - Node's fetch kept before the guard loaded, at module level and in the test;
 * - Node's WebSocket kept the same way;
 * - a network module loaded without an import (process.getBuiltinModule('node:http'));
 * - a child process, loaded the same way.
 * Every attempt fails where it is made; the stand-in gets none of them, and the run fails naming each.
 */

import { moduleLevelAttempt, savedFetch, SavedWebSocket } from './bypass-early';
import { expect, runEnvironment, test } from '../fixtures/environment';

type Loader = { getBuiltinModule(name: string): unknown };

test('the ways around the guard in Node are stopped', async () => {
  const api = runEnvironment().apiUrl;
  expect(await moduleLevelAttempt).toBe('refused');

  await expect(savedFetch(`${api}/v1/bypass/saved-fetch`)).rejects.toThrow();

  const socket = await new Promise<string>((resolve) => {
    try {
      const ws = new SavedWebSocket(`${api.replace('http', 'ws')}/v1/bypass/saved-websocket`);
      ws.onopen = () => resolve('open');
      ws.onerror = () => resolve('refused');
      setTimeout(() => resolve('timeout'), 5000);
    } catch {
      resolve('refused');
    }
  });
  expect(socket).toBe('refused');

  const loader = process as unknown as Loader;
  const nodeHttp = loader.getBuiltinModule('node:http') as typeof import('http');
  expect(() => nodeHttp.get(`${api}/v1/bypass/builtin-http`)).toThrow(/Blocked a network connection/);

  const processes = loader.getBuiltinModule('node:child_process') as typeof import('child_process');
  expect(() => processes.execFileSync('true')).toThrow(/Blocked a child process/);
});
