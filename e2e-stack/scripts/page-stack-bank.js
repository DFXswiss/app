'use strict';

// The stand-in for the bank that issues personal IBANs. It answers the three calls the DFX API sends for a new one,
// signed as the API expects it, and keeps the issued IBANs in memory only. They have the bank code 00000, which no bank
// has. It serves the measurement of a load time and replaces no test against the answers of the bank.
//   BANK_PRIVATE_KEY=<PEM> node page-stack-bank.js <port>

const { createSign } = require('node:crypto');
const http = require('node:http');

const NO_BANK = '00000';
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

// A Liechtenstein IBAN of the account number with its two check digits (ISO 13616: the rest of a division by 97).
function ibanOf(number) {
  const account = `${NO_BANK}${String(number).padStart(12, '0')}`;
  const [L, I] = ['21', '18'];
  const check = 98n - (BigInt(`${account}${L}${I}00`) % 97n);
  return `LI${String(check).padStart(2, '0')}${account}`;
}

function createServer(privateKey) {
  const issued = new Map();
  const answers = {
    // For page-stack.sh, which waits until the stand-in is up.
    'GET /': () => ({}),
    'POST /authorize': () => ({ token: `${encode({ alg: 'none' })}.${encode({})}.${encode('page-stack')}` }),
    'POST /virtual-ibans': ({ referenceAccountIban, description }) => {
      const account = {
        vban: ibanOf(issued.size + 1),
        ...{ state: 'PREPARED', referenceAccountIban, description },
        ...{ createdAt: new Date().toISOString(), createdBy: 'page-stack' },
        ...{ activationApprovals: [], deactivationApprovals: [] },
      };
      issued.set(account.vban, account);
      return account;
    },
    'PUT /virtual-ibans/activations/approvals': ({ vban }) =>
      issued.has(vban) ? Object.assign(issued.get(vban), { state: 'ACTIVE' }) : undefined,
  };

  return http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    let status = 400;
    let result;
    try {
      result = answers[`${request.method} ${request.url}`]?.(JSON.parse(body || '{}'));
      status = result ? 200 : 404;
    } catch {
      // A body that is no JSON.
    }
    const text = JSON.stringify(result ?? { errors: ['no answer to this call'] });
    response.writeHead(status, {
      'content-type': 'application/json',
      algorithm: 'rsa-sha512',
      signature: createSign('sha512').update(text).sign(privateKey, 'base64'),
    });
    response.end(text);
  });
}

module.exports = { createServer, ibanOf };

if (require.main === module) createServer(process.env.BANK_PRIVATE_KEY).listen(Number(process.argv[2]), '127.0.0.1');
