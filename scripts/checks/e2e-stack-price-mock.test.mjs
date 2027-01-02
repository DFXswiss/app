// The price mock of the full-stack harness (e2e-stack/images/price-mock/server.mjs) answers the request for the current
// prices as the wallet-api sync service sends it: Bitcoin and every other market asset in one `ids` list. Without a price
// of Bitcoin in that answer the job `price-quotes` fails, and the sync services of the stack turn unhealthy minutes after
// their start. These tests run the real server on free ports, so no container runs here. The step "Check the front-api
// switch set of the full-stack harness" of .github/workflows/pr.yml runs them: its file
// e2e-stack-front-api-feature-env.test.mjs imports this one.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import test from 'node:test';

const SERVER = new URL('../../e2e-stack/images/price-mock/server.mjs', import.meta.url).pathname;
const PRICES = { chf: 72514.31, eur: 77810.2, usd: 90233.5 };

// Two free ports, both held until the two are known, so they differ.
async function freePorts() {
  const servers = [net.createServer(), net.createServer()];
  await Promise.all(servers.map((server) => new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))));
  const ports = servers.map((server) => server.address().port);
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  return ports;
}

// Runs `work` against a price mock of its own, with the functions that ask its two ports.
async function withPriceMock(work) {
  const [pricePort, controlPort] = await freePorts();
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PRICE_MOCK_PORT: String(pricePort), PRICE_MOCK_CONTROL_PORT: String(controlPort) },
    stdio: 'ignore',
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const control = (path, init) => fetch(`http://127.0.0.1:${controlPort}${path}`, init);
  const quote = async (ids) => {
    const query = `ids=${ids}&vs_currencies=chf,eur,usd&include_last_updated_at=true`;
    const answer = await fetch(`http://127.0.0.1:${pricePort}/coingecko/api/v3/simple/price?${query}`);
    return { status: answer.status, body: await answer.json() };
  };
  try {
    // The control port listens last, so its answer means that both do.
    while (!(await control('/health').then((answer) => answer.ok, () => false))) {
      assert.equal(child.exitCode, null, 'the price mock ended before it answered');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await work({ quote, control });
  } finally {
    child.kill();
    await exited;
  }
}

test('the price mock gives the price of Bitcoin, also when other coins are asked for in the same request', async () => {
  await withPriceMock(async ({ quote }) => {
    for (const ids of ['bitcoin', 'bitcoin,ethereum,tether', 'ethereum,bitcoin']) {
      const { status, body } = await quote(ids);
      assert.equal(status, 200, ids);
      // Like the real source, it leaves out a coin it has no price of.
      assert.deepEqual(Object.keys(body), ['bitcoin'], ids);
      const { last_updated_at: updatedAt, ...prices } = body.bitcoin;
      assert.deepEqual(prices, PRICES, ids);
      assert.ok(Number.isInteger(updatedAt), ids);
    }
  });
});

test('the price mock gives no price when Bitcoin is not asked for', async () => {
  await withPriceMock(async ({ quote }) => {
    for (const ids of ['ethereum', 'bitcoin-cash,wrapped-bitcoin', '']) {
      assert.deepEqual(await quote(ids), { status: 200, body: {} }, ids);
    }
  });
});

test('the modes of the price mock hold for a request for several coins as well', async () => {
  await withPriceMock(async ({ quote, control }) => {
    for (const [mode, status] of [
      ['error', 500],
      ['rate-limited', 429],
      ['malformed', 200],
      ['ok', 200],
    ]) {
      const set = await control('/mode', { method: 'PUT', body: JSON.stringify({ mode }) });
      assert.equal(set.status, 200, mode);
      const answer = await quote('bitcoin,ethereum');
      assert.equal(answer.status, status, mode);
      if (mode === 'malformed') assert.deepEqual(answer.body, { bitcoin: { chf: 'not a number' } });
      if (mode === 'ok') assert.equal(answer.body.bitcoin.chf, PRICES.chf);
    }
  });
});
