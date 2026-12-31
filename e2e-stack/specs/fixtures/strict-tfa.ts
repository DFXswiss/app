import { lookup } from 'node:dns/promises';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { withDb } from './db';

/**
 * The addresses the API sees for a request of the browser: the browser calls localhost:3000, which the tests container
 * forwards to front-api (E2E_LOOPBACK_UPSTREAM), so the API's peer is front-api; without that variable the forwarder
 * goes to the API directly and the peer is this container.
 */
async function browserRequestIps(): Promise<string[]> {
  const upstream = new URL(process.env.E2E_LOOPBACK_UPSTREAM ?? process.env.E2E_API_URL ?? 'http://front-api:3000');
  const upstreamIps = (await lookup(upstream.hostname, { all: true }).catch(() => [])).map((a) => a.address);
  const ownIps = Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .map((i) => i.address);
  return [...new Set([...upstreamIps, ...ownIps].filter((ip) => isIPv4(ip)))];
}

/**
 * Starting state: a strict 2FA of the account for the addresses the browser's requests come from. The API asks for it
 * as soon as a BeneficialOwner step is open (KycService.verify2faIfRequired); the 2FA screen itself is covered in
 * auth.spec.ts.
 */
export async function seedStrictTfa(userDataId: number): Promise<void> {
  const ips = await browserRequestIps();
  await withDb(async (client) => {
    for (const ip of ips) {
      await client.query(
        `INSERT INTO kyc_log (type, comment, "userDataId", "ipAddress", created, updated)
         VALUES ('TfaLog', 'Strict (App)', $1, $2, NOW(), NOW())`,
        [userDataId, ip],
      );
    }
  });
}
