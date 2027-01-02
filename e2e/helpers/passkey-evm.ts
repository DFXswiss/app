import { hkdfSync } from 'node:crypto';
import { entropyToMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import type { Page, Route } from '@playwright/test';
import { HDNodeWallet, Interface, Transaction, type TransactionLike } from 'ethers';
import { DESK_PRF_BYTES } from '../passkey-desk-authenticator';
import { BITCOIN_ONLY, fulfillJson, type WalletConfigFixture } from './passkey-wallet';

// wallet-api's EVM routes for the visual gate (family `evm`): the account, the prepared payment, its replacements and
// the submit. The wallet package runs as it is: it checks the unsigned transaction of these answers against what was
// typed, computes its signing hash itself and signs it with the key of the desk's test seed. So the answers here are
// real transactions of that seed on the simulated chains, which every environment but Production uses.

const SIMULATED_OFFSET = 900_000_000;
const CHAINS = { Ethereum: 1, Polygon: 137 } as const;
type Network = keyof typeof CHAINS;

const TOKENS = { 'Ethereum:ZCHF': '0xB58E61C3098d85632Df34EecfB899A1Ed80921cB' } as const;

export const EVM_RECIPIENT = '0x1111111111111111111111111111111111111111';

export const EVM_CONFIG: WalletConfigFixture = {
  ...BITCOIN_ONLY,
  networks: { ...BITCOIN_ONLY.networks, Ethereum: true, Polygon: true } as WalletConfigFixture['networks'],
  families: { bitcoin: true, evm: true, spark: false },
  // The confirmation has its own states (passkey-wallet.spec.ts); these cases show the pages.
  features: { transactionPasskeyConfirmation: false },
};

const asset = (network: Network, symbol: string, name: string, contractAddress: string | null) => ({
  id: `${network}:${symbol}`,
  asset: symbol,
  network,
  family: 'evm',
  symbol,
  name,
  decimals: 18,
  type: contractAddress ? 'token' : 'native',
  contractAddress,
  send: true,
  receive: true,
  sortOrder: 1,
});

const REGISTRY = {
  networks: [
    { id: 'Ethereum', name: 'Ethereum', family: 'evm', testnet: false },
    { id: 'Polygon', name: 'Polygon', family: 'evm', testnet: false },
  ],
  assets: [
    asset('Ethereum', 'ETH', 'Ether', null),
    asset('Ethereum', 'ZCHF', 'Frankencoin', TOKENS['Ethereum:ZCHF']),
    asset('Polygon', 'POL', 'Polygon Ecosystem Token', null),
  ],
  updatedAt: '2026-12-01T10:00:00.000Z',
};

// The EVM account of the desk's test seed (deskWalletAccount in passkey-wallet.ts), m/44'/60'/0'/0/0.
function deskEvmWallet(): HDNodeWallet {
  const entropy = new Uint8Array(
    hkdfSync('sha256', Uint8Array.from(DESK_PRF_BYTES), 'dfx.swiss/passkey-seed/hkdf/v1', 'bip39-entropy-128', 16),
  );
  return HDNodeWallet.fromPhrase(entropyToMnemonic(entropy, wordlist));
}

interface Action {
  type: 'transfer';
  assetId: string;
  recipient: string;
  amount: string;
}

const TRANSFER = new Interface(['function transfer(address to, uint256 amount)']);

// The transaction of a payment at `price` gwei; a cancellation moves nothing to the own address.
function transactionOf(network: Network, action: Action, price: number, cancelTo?: string): TransactionLike {
  const token = (TOKENS as Record<string, string>)[action.assetId];
  const moves = token
    ? { to: token, value: 0n, data: TRANSFER.encodeFunctionData('transfer', [action.recipient, action.amount]) }
    : { to: action.recipient, value: BigInt(action.amount), data: '0x' };
  return {
    type: 2,
    chainId: SIMULATED_OFFSET + CHAINS[network],
    nonce: 7,
    gasLimit: token && !cancelTo ? 65_000n : 21_000n,
    maxFeePerGas: BigInt(price) * 1_000_000_000n,
    maxPriorityFeePerGas: (BigInt(price) * 1_000_000_000n) / 10n,
    ...(cancelTo ? { to: cancelTo, value: 0n, data: '0x' } : moves),
  };
}

function signingOf(transaction: Transaction): Record<string, unknown> {
  return {
    transaction: {
      type: 'eip1559',
      chainId: Number(transaction.chainId),
      nonce: transaction.nonce,
      to: transaction.to,
      value: transaction.value.toString(),
      data: transaction.data,
      gasLimit: transaction.gasLimit.toString(),
      maxFeePerGas: transaction.maxFeePerGas?.toString(),
      maxPriorityFeePerGas: transaction.maxPriorityFeePerGas?.toString(),
    },
    signingHash: transaction.unsignedHash,
  };
}

const POSSIBLE = { possible: true };
const PAID: Action = {
  type: 'transfer',
  assetId: 'Ethereum:ETH',
  recipient: EVM_RECIPIENT,
  amount: '250000000000000000',
};

export interface EvmRouteOptions {
  /**
   * A payment that is in no block yet; `cancelling` once its cancellation was sent, `refused` when nothing helps it;
   * `cancelled` once the cancellation is in a block.
   */
  outgoing?: 'open' | 'cancelling' | 'refused' | 'cancelled';
  /** wallet-api refuses to prepare: the coin of the network does not cover the fee. */
  feeMissing?: boolean;
  /** The submit: carried out (default), without an answer until the end, or its answer lost. */
  submit?: 'hold' | 'lost';
  /** The registry of assets cannot be read. */
  registryFails?: boolean;
}

/** Answers wallet-api's EVM routes. Install it after the desk's routes (openDesk), which it goes in front of. */
export async function installEvmRoutes(page: Page, options: EvmRouteOptions = {}): Promise<void> {
  const wallet = deskEvmWallet();
  const from = wallet.address;

  const payment = (network: Network, change: Record<string, unknown> = {}) => ({
    prepareId: 'evm-1',
    network,
    from,
    state: 'broadcast',
    kind: 'payment',
    replaces: null,
    versionTransactions: [],
    action: PAID,
    signing: null,
    fee: null,
    speedUp: POSSIBLE,
    cancel: POSSIBLE,
    refusal: null,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    hash: `0x${'5a'.repeat(32)}`,
    confirmations: 0,
    ...change,
  });

  const prepared = async (network: Network, kind: 'payment' | 'speedUp' | 'cancel', action: Action) => {
    const price = kind === 'payment' ? 2 : 4;
    const unsigned = Transaction.from(transactionOf(network, action, price, kind === 'cancel' ? from : undefined));
    const ceiling = unsigned.gasLimit * (unsigned.maxFeePerGas ?? 0n);
    return payment(network, {
      prepareId: `evm-${kind}`,
      state: 'prepared',
      kind,
      replaces: kind === 'payment' ? null : 'evm-1',
      versionTransactions: kind === 'payment' ? [] : [await wallet.signTransaction(transactionOf(network, action, 2))],
      action,
      signing: signingOf(unsigned),
      fee: { assetId: network === 'Ethereum' ? 'Ethereum:ETH' : 'Polygon:POL', ceiling: `${ceiling}`, l1DataFee: '0' },
      fiat: {
        chf: { amount: '700.25', fee: kind === 'payment' ? '0.12' : '0.24' },
        eur: { amount: '748.10', fee: kind === 'payment' ? '0.13' : '0.26' },
        usd: { amount: '880.40', fee: kind === 'payment' ? '0.15' : '0.30' },
        sourceTime: '2026-12-01T10:00:00.000Z',
        stale: false,
        testValue: false,
      },
      hash: null,
    });
  };

  const outgoing = () => {
    if (options.outgoing === 'cancelling')
      return [payment('Ethereum', { prepareId: 'evm-2', kind: 'cancel', replaces: 'evm-1' }), payment('Ethereum')];
    if (options.outgoing === 'cancelled')
      return [
        payment('Ethereum', { prepareId: 'evm-2', kind: 'cancel', replaces: 'evm-1', state: 'confirmed' }),
        payment('Ethereum', { state: 'replaced' }),
      ];
    if (options.outgoing === 'refused')
      return [
        payment('Ethereum', {
          state: 'queued',
          speedUp: { possible: false, reason: 'PaymentNotBroadcast' },
          cancel: { possible: false, reason: 'PaymentNotBroadcast' },
        }),
      ];
    return options.outgoing === 'open' ? [payment('Ethereum')] : [];
  };

  const balances: Record<Network, { assetId: string; amount: string }[]> = {
    Ethereum: [
      { assetId: 'Ethereum:ETH', amount: '1250000000000000000' },
      { assetId: 'Ethereum:ZCHF', amount: '480500000000000000000' },
    ],
    Polygon: [{ assetId: 'Polygon:POL', amount: '32000000000000000000' }],
  };

  await page.route('**/v1/wallet/assets', (route) =>
    options.registryFails ? fulfillJson(route, { code: 'InternalServerError' }, 500) : fulfillJson(route, REGISTRY),
  );
  let kindSent: { kind: 'payment' | 'speedUp' | 'cancel'; action: Action } = { kind: 'payment', action: PAID };
  await page.route('**/v1/wallet/evm/**', async (route: Route) => {
    const [network, ...rest] = new URL(route.request().url()).pathname.split('/wallet/evm/')[1].split('/') as [
      Network,
      ...string[],
    ];
    const path = rest.join('/');
    const body = (route.request().postDataJSON() ?? {}) as Record<string, string | boolean>;
    if (path === 'account') {
      return fulfillJson(route, {
        network,
        address: from,
        chainId: SIMULATED_OFFSET + CHAINS[network],
        syncedAt: '2026-12-01T10:00:00.000Z',
        complete: true,
        balances: balances[network],
        outgoing: network === 'Ethereum' ? outgoing() : [],
        // wallet-api prepares nothing on a network while it still sends a payment there.
        unresolved: network === 'Ethereum' && options.outgoing === 'refused',
      });
    }
    if (path === 'prepare') {
      const action: Action = {
        type: 'transfer',
        assetId: String(body.assetId),
        recipient: String(body.recipient),
        amount: body.max === true ? '1249958000000000000' : String(body.amount),
      };
      if (options.feeMissing) {
        const refusal = { code: 'InsufficientFundsForFee', assetId: 'Ethereum:ETH', missing: '42000000000000' };
        return fulfillJson(route, payment(network, { state: 'refused', action, refusal, hash: null }));
      }
      kindSent = { kind: 'payment', action };
      return fulfillJson(route, await prepared(network, 'payment', action));
    }
    if (path === 'payments/evm-1/speed-up' || path === 'payments/evm-1/cancel') {
      const kind = path.endsWith('cancel') ? 'cancel' : 'speedUp';
      kindSent = { kind, action: PAID };
      return fulfillJson(route, await prepared(network, kind, PAID));
    }
    if (path === 'submit' && body.transaction) {
      if (options.submit === 'hold') return undefined;
      if (options.submit === 'lost') return route.abort('connectionreset');
      return fulfillJson(
        route,
        payment(network, {
          ...kindSent,
          prepareId: body.prepareId,
          replaces: kindSent.kind === 'payment' ? null : 'evm-1',
          hash: Transaction.from(String(body.transaction)).hash,
        }),
      );
    }
    return fulfillJson(route, {});
  });
}
