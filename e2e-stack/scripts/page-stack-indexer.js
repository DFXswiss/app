'use strict';

// The stand-in for the RealUnit indexer, an external service the RealUnit pages read their holders from: a few
// synthetic holders, answered in the form of the five queries the DFX API sends.
//   node page-stack-indexer.js <port>

const http = require('node:http');

const DAY_S = 24 * 60 * 60;
const HOLDERS = [500, 300, 150, 50].map((balance, index) => ({
  address: `0x${String(index + 1).repeat(40)}`,
  balance: `${balance}`,
}));
const SUPPLY = `${HOLDERS.reduce((sum, { balance }) => sum + Number(balance), 0)}`;
const PAGE = { startCursor: 'first', endCursor: 'last', hasNextPage: false, hasPreviousPage: false };
const HASH = `0x${'0'.repeat(64)}`;

const paged = (items) => ({ items, totalCount: items.length, pageInfo: PAGE });

function answer(query, { id } = {}, now = Math.floor(Date.now() / 1000)) {
  const name = /query (\w+)/.exec(query)?.[1];
  const bought = now - 30 * DAY_S;
  const holder = HOLDERS.find(({ address }) => address === id);
  const account = holder && { ...holder, addressType: '1', lastUpdated: bought };
  const supply = { items: [{ value: SUPPLY, timestamp: bought }] };
  switch (name) {
    case 'HoldersInformationPaginated':
      return { totalSupplys: supply, accounts: paged(HOLDERS) };
    case 'TokenInfo':
      return {
        changeTotalShares: { items: [{ total: SUPPLY, timestamp: bought, txHash: HASH }] },
        totalSupplys: supply,
      };
    case 'HolderBalances':
      return { historicalBalances: paged(HOLDERS.map((item) => ({ ...item, timestamp: bought }))) };
    case 'AccountSummary':
      return {
        account: account
          ? { ...account, historicalBalances: paged([{ balance: holder.balance, timestamp: bought }]) }
          : null,
      };
    case 'AccountHistory': {
      const transfer = { from: `0x${'0'.repeat(40)}`, to: id, value: holder?.balance };
      const event = { id: `${id}-1`, timestamp: bought, eventType: 'transfer', txHash: HASH, transfer };
      return { account: account ? { ...account, history: paged([event]) } : null };
    }
    default:
      return undefined;
  }
}

function createServer() {
  return http.createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const { query, variables } = body ? JSON.parse(body) : {};
    const data = answer(query, variables);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(data ? { data } : { errors: [{ message: 'unknown query' }] }));
  });
}

module.exports = { HOLDERS, createServer };

if (require.main === module) createServer().listen(Number(process.argv[2]), '127.0.0.1');
