jest.mock('@dfx.swiss/react', () => ({
  AssetType: { COIN: 'Coin', TOKEN: 'Token' },
  Blockchain: { BITCOIN: 'Bitcoin', ETHEREUM: 'Ethereum', BASE: 'Base', POLYGON: 'Polygon' },
}));

import {
  assetChoices,
  checkEvmSale,
  chooseAsset,
  EVM_LOGIN_TEXTS,
  EVM_LOGIN_WAYS,
  evmChains,
  evmLinkFault,
  isEvmAsset,
  networkAssets,
  paymentAsset,
} from '../components/home/wallet-trade-kit/evm-trade';

const CONTRACT = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const DEPOSIT = '0x1111111111111111111111111111111111111111';
const OWN = '0x2222222222222222222222222222222222222222';

const asset = (overrides: Record<string, unknown>) => ({ type: 'Token', chainId: CONTRACT, decimals: 6, ...overrides });
const BTC = asset({ id: 1, name: 'BTC', uniqueName: 'Bitcoin/BTC', blockchain: 'Bitcoin', type: 'Coin' }) as never;
const ETH = asset({
  id: 2,
  name: 'ETH',
  uniqueName: 'Ethereum/ETH',
  blockchain: 'Ethereum',
  type: 'Coin',
  chainId: undefined,
  decimals: 18,
}) as never;
const USDC = asset({ id: 3, name: 'USDC', uniqueName: 'Ethereum/USDC', blockchain: 'Ethereum' }) as never;
const USDC_BASE = asset({ id: 4, name: 'USDC', uniqueName: 'Base/USDC', blockchain: 'Base' }) as never;
const ETH_BASE = asset({ id: 5, name: 'ETH', uniqueName: 'Base/ETH', blockchain: 'Base', type: 'Coin' }) as never;
const LIST = [BTC, ETH, USDC, USDC_BASE, ETH_BASE] as never[];

describe('the choice of asset and network', () => {
  it('tells EVM assets from Bitcoin and from an asset without a chain', () => {
    expect([BTC, USDC, {}, undefined].map((item) => isEvmAsset(item as never))).toEqual([false, true, false, false]);
  });

  it('lists every asset once, the chosen one on its own network', () => {
    expect(assetChoices(LIST, BTC)).toEqual([BTC, ETH, USDC]);
    expect(assetChoices(LIST, USDC_BASE)).toEqual([BTC, ETH, USDC_BASE]);
    expect(assetChoices(LIST, undefined)).toEqual([BTC, ETH, USDC]);
  });

  it('offers the networks of the chosen asset', () => {
    expect(networkAssets(LIST, USDC)).toEqual([USDC, USDC_BASE]);
    expect(networkAssets(LIST, BTC)).toEqual([BTC]);
    expect(networkAssets(LIST, undefined)).toEqual([]);
  });

  it('keeps the network where the next asset is listed on it', () => {
    expect(chooseAsset(LIST, 'Ethereum/ETH', USDC_BASE)).toBe('Base/ETH');
    expect(chooseAsset(LIST, 'Ethereum/ETH', BTC)).toBe('Ethereum/ETH');
    expect(chooseAsset(LIST, 'Bitcoin/BTC', USDC_BASE)).toBe('Bitcoin/BTC');
  });

  it('takes only EVM networks as such', () => {
    expect(evmChains(['Ethereum', 'Bitcoin', 'Base'])).toEqual(['Ethereum', 'Base']);
    expect(evmChains(undefined)).toEqual([]);
  });

  it('names a coin without and a token with its contract, and no token without a valid one', () => {
    expect(paymentAsset(ETH)).toEqual({ network: 'Ethereum', contract: null });
    expect(paymentAsset(USDC)).toEqual({ network: 'Ethereum', contract: CONTRACT });
    for (const chainId of [undefined, '', '0x12']) {
      expect(paymentAsset({ ...(USDC as object), chainId } as never)).toBeUndefined();
    }
  });
});

describe('evmLinkFault', () => {
  it.each([
    [401, 'SESSION_ACCOUNT_MISMATCH', 'session', 'leave'],
    [401, 'ACCOUNT_MERGED', 'merged', 'leave'],
    [403, 'ACCOUNT_CANNOT_ADD_ADDRESS', 'denied', 'none'],
    [409, 'ADDRESS_LINKED_TO_OTHER_ACCOUNT', 'taken', 'none'],
    [409, 'ACCOUNT_UPDATE_IN_PROGRESS', 'busy', 'retry'],
    [400, 'INVALID_SIGNATURE', 'signature', 'retry'],
    [401, 'INVALID_CREDENTIALS', 'signature', 'retry'],
    [403, 'IP_COUNTRY_NOT_ALLOWED', 'country', 'none'],
    [403, 'LOGIN_DENIED', 'blocked', 'none'],
    // A refusal without a code of this request, or with none at all, is the general one.
    [403, 'TFA_REQUIRED', 'failed', 'retry'],
    [403, 'toString', 'failed', 'retry'],
    [401, undefined, 'failed', 'retry'],
    [409, undefined, 'failed', 'retry'],
    [429, 7, 'failed', 'retry'],
  ] as const)('reads %s %s of a request that names the account as %s', (statusCode, code, fault, way) => {
    expect(evmLinkFault({ statusCode, code }, true)).toBe(fault);
    expect(EVM_LOGIN_WAYS[fault]).toBe(way);
  });

  it('reads a conflict of a request without the account as the address of another one, and any other refusal as failed', () => {
    expect(evmLinkFault({ statusCode: 409 }, false)).toBe('taken');
    for (const statusCode of [400, 401, 403, 429]) expect(evmLinkFault({ statusCode }, false)).toBe('failed');
    // A code of the request with the account says nothing here.
    expect(evmLinkFault({ statusCode: 401, code: 'ACCOUNT_MERGED' }, false)).toBe('failed');
  });

  it('reads the refusals of every sign-in also without the account', () => {
    expect(evmLinkFault({ statusCode: 403, code: 'IP_COUNTRY_NOT_ALLOWED' }, false)).toBe('country');
    expect(evmLinkFault({ statusCode: 403, code: 'LOGIN_DENIED' }, false)).toBe('blocked');
  });

  it('knows nothing of the address without an answer of the API', () => {
    for (const statusCode of [undefined, 0, 500, 503]) {
      expect(evmLinkFault({ statusCode, code: 'ACCOUNT_MERGED' }, true)).toBeUndefined();
      expect(evmLinkFault({ statusCode }, false)).toBeUndefined();
    }
  });

  it('has a text of its own for every fault', () => {
    const texts = Object.values(EVM_LOGIN_TEXTS);
    expect(new Set(texts).size).toBe(Object.keys(EVM_LOGIN_WAYS).length);
  });
});

describe('checkEvmSale', () => {
  const order = (overrides: Record<string, unknown> = {}) => ({
    isValid: true,
    asset: USDC,
    blockchain: 'Ethereum',
    amount: 12.5,
    depositAddress: DEPOSIT,
    ...overrides,
  });
  const check = (overrides?: Record<string, unknown>, more: Record<string, unknown> = {}) =>
    checkEvmSale({ order: order(overrides), asset: USDC, amount: 12.5, ownAddress: OWN, ...more } as never);

  it('answers the payment of a token and of a coin', () => {
    expect(check()).toEqual({
      payment: { network: 'Ethereum', contract: CONTRACT, to: DEPOSIT, amount: '12.5' },
    });
    // A small amount goes out in full, never in exponent form.
    expect(check({ asset: ETH, amount: 1e-9 }, { asset: ETH, amount: 1e-9 })).toEqual({
      payment: { network: 'Ethereum', contract: null, to: DEPOSIT, amount: '0.000000001' },
    });
  });

  it('takes the contract in any spelling, and pays the one of the list', () => {
    const lower = { ...(USDC as object), chainId: CONTRACT.toLowerCase() };
    expect(check({ asset: lower })).toMatchObject({ payment: { contract: CONTRACT } });
  });

  it.each([
    ['an invalid order', { isValid: false }, 'invalid'],
    ['an order without isValid', { isValid: undefined }, 'invalid'],
    ['an order with an error', { error: 'KycRequired' }, 'invalid'],
    ['another asset', { asset: ETH }, 'asset'],
    ['another contract', { asset: { ...(USDC as object), chainId: DEPOSIT } }, 'asset'],
    ['a coin instead of the token', { asset: { ...(USDC as object), type: 'Coin' } }, 'asset'],
    ['another network of the order', { blockchain: 'Base' }, 'network'],
    ['another network of its asset', { asset: { ...(USDC as object), blockchain: 'Base' } }, 'network'],
    ['another amount', { amount: 12.4 }, 'amount'],
    ['no deposit address', { depositAddress: undefined }, 'address'],
    ['a Bitcoin address', { depositAddress: 'bc1qdeposit' }, 'address'],
    ['the zero address', { depositAddress: `0x${'0'.repeat(40)}` }, 'address'],
    ['the contract of the token', { depositAddress: CONTRACT.toLowerCase() }, 'address'],
    ['the wallet itself', { depositAddress: OWN }, 'address'],
  ])('refuses %s', (_name, overrides, fault) => {
    expect(check(overrides)).toEqual({ fault });
  });

  it('refuses an amount that is none or has more decimals than the asset, and an asset of the list it cannot pay', () => {
    for (const amount of [0, -1, NaN, Infinity, 0.1234567]) {
      expect(check({ amount }, { amount })).toEqual({ fault: 'amount' });
    }
    const broken = { ...(USDC as object), chainId: undefined };
    expect(check({ asset: broken }, { asset: broken })).toEqual({ fault: 'asset' });
    expect(check({ asset: BTC, blockchain: 'Bitcoin' }, { asset: BTC })).toEqual({ fault: 'network' });
    const unknown = { ...(USDC as object), decimals: undefined };
    expect(check({ asset: unknown }, { asset: unknown })).toMatchObject({ payment: { amount: '12.5' } });
  });
});
