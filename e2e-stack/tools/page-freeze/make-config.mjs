// Writes the test-only configuration of the reproduction: the allowed list of dev carried onto the loopback stand-in
// (as standInListOf of fixtures/environment-stand-in.ts does), the spec files named on the command line switched on.
//   node make-config.mjs <e2e-stack directory> <output directory> <spec> [<spec> ...]
import * as fs from 'node:fs';
import * as path from 'node:path';

const [stack, outputDir, ...specs] = process.argv.slice(2);
const list = JSON.parse(fs.readFileSync(path.join(stack, 'allowed-requests.json'), 'utf8')).dev;
const APP = `127.0.0.1:${process.env.APP_PORT ?? 3901}`;
const API = `127.0.0.1:${process.env.API_PORT ?? 3900}`;
const allowedRequests = [];
const answeredByGuard = [];
for (const entry of list) {
  if (entry.host === 'dev-app.dfx.swiss') allowedRequests.push({ ...entry, host: APP });
  else if (entry.host === 'dev.api.dfx.swiss') allowedRequests.push({ ...entry, host: API });
  else if (entry.method === 'GET') answeredByGuard.push({ ...entry });
}
process.stdout.write(
  JSON.stringify({
    name: 'stand-in',
    appUrl: `http://${APP}/`,
    apiUrl: `http://${API}/`,
    switchSet: 'dev',
    specsDir: path.join(path.resolve(stack), 'specs'),
    specs: Object.fromEntries(specs.map((spec) => [spec, true])),
    allowedRequests,
    answeredByGuard,
    outputDir: path.resolve(outputDir),
  }),
);
