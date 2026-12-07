/**
 * The Bitcoin regtest chain of the harness (bitcoind in compose.yml), reached over JSON-RPC from the tests
 * container. It stands in for the Bitcoin network: a test pays the passkey wallet from the funding wallet,
 * mines blocks, and checks what arrived at an address of its own. The wallet itself never talks to bitcoind:
 * the app talks to wallet-api, and only wallet-api's sync service reads the chain, through electrs.
 *
 * Play money only. `scripts/up.sh` creates the wallet `e2e-funding` and mines its first 101 blocks.
 */

const RPC_URL = process.env.E2E_BITCOIND_RPC_URL ?? 'http://bitcoind:18443';
const RPC_USER = process.env.E2E_BITCOIND_RPC_USER ?? 'e2e';
const RPC_PASSWORD = process.env.E2E_BITCOIND_RPC_PASSWORD ?? 'e2e-regtest';

/** The wallet scripts/up.sh funds with the first 101 blocks. */
export const FUNDING_WALLET = 'e2e-funding';
/** A wallet of the tests that receives what the passkey wallet sends. */
export const RECEIVER_WALLET = 'e2e-receiver';

export const SATS_PER_BTC = 100_000_000;

export class BitcoinRpcError extends Error {
  constructor(
    readonly method: string,
    readonly code: number,
    message: string,
  ) {
    super(`bitcoind ${method}: ${message} (${code})`);
  }
}

export async function bitcoinRpc<T>(method: string, params: unknown[] = [], wallet?: string): Promise<T> {
  const url = wallet ? `${RPC_URL}/wallet/${encodeURIComponent(wallet)}` : RPC_URL;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Basic ${Buffer.from(`${RPC_USER}:${RPC_PASSWORD}`).toString('base64')}`,
    },
    body: JSON.stringify({ jsonrpc: '1.0', id: method, method, params }),
  });
  const text = await response.text();
  let body: { result?: T; error?: { code: number; message: string } | null };
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`bitcoind ${method}: HTTP ${response.status} ${text.slice(0, 200)}`);
  }
  if (body.error) throw new BitcoinRpcError(method, body.error.code, body.error.message);
  return body.result as T;
}

async function ensureWallet(name: string): Promise<void> {
  const loaded = await bitcoinRpc<string[]>('listwallets');
  if (loaded.includes(name)) return;
  try {
    await bitcoinRpc('loadwallet', [name]);
  } catch (error) {
    // -18: the wallet does not exist yet.
    if (!(error instanceof BitcoinRpcError) || error.code !== -18) throw error;
    await bitcoinRpc('createwallet', [name]);
  }
}

/** A new P2WPKH (`bcrt1q…`) address of the receiver wallet, an address outside the passkey wallet. */
export async function receiverAddress(): Promise<string> {
  await ensureWallet(RECEIVER_WALLET);
  return bitcoinRpc<string>('getnewaddress', ['', 'bech32'], RECEIVER_WALLET);
}

/** Mines `count` blocks to the funding wallet and returns their hashes. */
export async function mineBlocks(count = 1): Promise<string[]> {
  await ensureWallet(FUNDING_WALLET);
  const address = await bitcoinRpc<string>('getnewaddress', ['', 'bech32'], FUNDING_WALLET);
  return bitcoinRpc<string[]>('generatetoaddress', [count, address]);
}

export async function blockCount(): Promise<number> {
  return bitcoinRpc<number>('getblockcount');
}

/** Pays `sats` from the funding wallet to `address` and returns the txid; the payment stays in the mempool. */
export async function payTo(address: string, sats: number): Promise<string> {
  await ensureWallet(FUNDING_WALLET);
  return bitcoinRpc<string>('sendtoaddress', [address, sats / SATS_PER_BTC], FUNDING_WALLET);
}

export async function mempoolTxids(): Promise<string[]> {
  return bitcoinRpc<string[]>('getrawmempool');
}

/** The sats the receiver wallet received on `address` with at least `minConfirmations` confirmations. */
export async function receivedSats(address: string, minConfirmations = 0): Promise<number> {
  await ensureWallet(RECEIVER_WALLET);
  const btc = await bitcoinRpc<number>('getreceivedbyaddress', [address, minConfirmations], RECEIVER_WALLET);
  return Math.round(btc * SATS_PER_BTC);
}

/** A transaction as the node decodes it, from the mempool or (with its block hash) from a block. */
export async function decodedTransaction(
  txid: string,
  blockHash?: string,
): Promise<{ txid: string; vout: { value: number; scriptPubKey: { address?: string } }[] }> {
  return bitcoinRpc('getrawtransaction', blockHash ? [txid, true, blockHash] : [txid, true]);
}
