/**
 * Unit test of the control port of the link between front-api and wallet-api (images/wallet-link/wallet-link.mjs). It
 * needs no stack, no browser and no network beyond 127.0.0.1, so it runs in the project `coverage-gate` with the light
 * checks. The script runs for real with `node`, on free ports of 127.0.0.1; its upstreams are never contacted here.
 *
 * Covered: `upstream` takes exactly the strings `primary`, `alternate` and `waystone`; any other value (another string,
 * one in another case, an array holding a valid name, a number, true, null, an object) is refused with 400 and leaves
 * the link where it was; a named upstream the link has no variable for is refused with 409; a configured one is taken
 * and `primary` restores it.
 */

import { ChildProcess, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';

const SCRIPT = join(__dirname, '..', 'images', 'wallet-link', 'wallet-link.mjs');

/** A port of 127.0.0.1 nothing listens on right now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port')),
      );
    });
  });
}

/** Starts the link with `env` and waits for its health answer; returns its control URL and the process. */
async function startLink(env: Record<string, string>): Promise<{ control: string; child: ChildProcess }> {
  const [port, controlPort] = [await freePort(), await freePort()];
  const child = spawn(process.execPath, [SCRIPT], {
    env: {
      PATH: process.env.PATH ?? '',
      WALLET_LINK_PORT: String(port),
      WALLET_LINK_CONTROL_PORT: String(controlPort),
      WALLET_LINK_UPSTREAM: 'http://127.0.0.1:9',
      ...env,
    },
    stdio: 'ignore',
  });
  const control = `http://127.0.0.1:${controlPort}`;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      if ((await fetch(`${control}/health`)).ok) return { control, child };
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  child.kill();
  throw new Error('wallet-link did not answer its health check');
}

async function put(control: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${control}/wallet-api`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function upstreamOf(control: string): Promise<unknown> {
  return ((await (await fetch(`${control}/wallet-api`)).json()) as { upstream: unknown }).upstream;
}

let child: ChildProcess | undefined;
test.afterEach(() => {
  child?.kill();
  child = undefined;
});

test('takes only the exact names as upstream and refuses every other value', async () => {
  const link = await startLink({
    WALLET_LINK_ALTERNATE: 'http://127.0.0.1:9',
    WALLET_LINK_WAYSTONE: 'http://127.0.0.1:9',
  });
  child = link.child;
  for (const upstream of [['waystone'], ['alternate'], 1, true, null, {}, 'other', 'Waystone', 'waystone ', '']) {
    const answer = await put(link.control, { upstream });
    expect(answer.status, JSON.stringify(upstream)).toBe(400);
    expect(await upstreamOf(link.control)).toBe('primary');
  }
  expect(await put(link.control, { upstream: 'waystone' })).toEqual({
    status: 200,
    body: { reachable: true, upstream: 'waystone' },
  });
  // A refused value leaves the link where it was.
  expect((await put(link.control, { upstream: ['primary'] })).status).toBe(400);
  expect(await upstreamOf(link.control)).toBe('waystone');
  expect((await put(link.control, { upstream: 'alternate' })).status).toBe(200);
  expect(await upstreamOf(link.control)).toBe('alternate');
  expect((await put(link.control, { upstream: 'primary' })).status).toBe(200);
  expect(await upstreamOf(link.control)).toBe('primary');
});

test('refuses a named upstream the link has no variable for', async () => {
  const link = await startLink({});
  child = link.child;
  for (const upstream of ['alternate', 'waystone']) {
    const answer = await put(link.control, { upstream });
    expect(answer.status).toBe(409);
    expect(answer.body.error).toContain(upstream === 'waystone' ? 'WALLET_LINK_WAYSTONE' : 'WALLET_LINK_ALTERNATE');
  }
  expect(await upstreamOf(link.control)).toBe('primary');
});
