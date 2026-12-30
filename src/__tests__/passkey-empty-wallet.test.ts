import type { WalletPortfolio } from '@dfx.swiss/react';
import { walletEmpty, type WalletHoldings } from '../components/home/wallet/passkey-empty-wallet';

type Account = NonNullable<WalletHoldings['account']>;

const account = (total = 0, history: unknown[] = [], more: Partial<Account> = {}): Account =>
  ({ balance: { total }, history, ...more }) as unknown as Account;
const portfolio = (balances: (string | null)[], state = 'synced') => ({
  data: { state, assets: balances.map((balance) => ({ balance })) } as unknown as WalletPortfolio,
});
const cash = (available: string | null, reserved: string | null = '0', pending: string | null = '0', state = 'ok') =>
  ({ state, balances: [{ currency: 'CHF', available, reserved, pending }] }) as unknown as WalletHoldings['fiat'];
const merged = (rows: unknown[] = [], truncated = false) =>
  ({ list: 'merged', rows, truncated }) as unknown as WalletHoldings['history'];
const bitcoin = { list: 'bitcoin' } as unknown as WalletHoldings['history'];

const empty: WalletHoldings = {
  account: account(),
  portfolio: portfolio(['0', '0.00000000']),
  fiat: 'off',
  history: merged(),
  spark: false,
};

describe('walletEmpty', () => {
  it.each<[string, Partial<WalletHoldings>]>([
    ['a zero balance without history', {}],
    ['the Bitcoin account alone', { portfolio: 'off', history: bitcoin }],
    ['no linked cash account', { fiat: { state: 'notLinked' } as unknown as WalletHoldings['fiat'] }],
    ['zero cash balances', { fiat: cash('0.00') }],
    ['an empty Spark wallet that the portfolio and the merged history cover', { spark: true }],
  ])('greets with %s', (_, more) => {
    expect(walletEmpty({ ...empty, ...more })).toBe(true);
  });

  it.each<[string, Partial<WalletHoldings>]>([
    ['a balance above zero', { account: account(1) }],
    ['a zero balance with a past or incoming payment', { account: account(0, [{ txid: 'a' }]) }],
    ['a zero balance with an entry of the merged history', { history: merged([{ id: 'a' }]) }],
    ['a merged history that is cut', { history: merged([], true) }],
    ['another asset above zero', { portfolio: portfolio(['0', '0.5']) }],
    ['cash above zero', { fiat: cash('5') }],
    ['reserved cash', { fiat: cash('0', '5') }],
    ['pending cash', { fiat: cash('0', '0', '5') }],
  ])('shows the normal home with %s', (_, more) => {
    expect(walletEmpty({ ...empty, ...more })).toBe(false);
  });

  it.each<[string, Partial<WalletHoldings>]>([
    ['the account loads or failed', { account: undefined }],
    ['the account still syncs', { account: account(0, [], { complete: false }) }],
    ['the history of the account still syncs', { account: account(0, [], { historyComplete: false }) }],
    ['the portfolio loads', { portfolio: {} }],
    ['no portfolio was asked for yet', { portfolio: undefined }],
    ['the portfolio failed after an answer', { portfolio: { ...portfolio(['0']), failed: true } }],
    ['the portfolio still syncs', { portfolio: portfolio(['0'], 'syncing') }],
    ['the balance of an asset is not known', { portfolio: portfolio([null]) }],
    ['the cash balances load', { fiat: 'loading' as unknown as WalletHoldings['fiat'] }],
    ['the cash balances are not known', { fiat: cash('0', '0', '0', 'unavailable') }],
    ['a cash balance is not known', { fiat: cash(null) }],
    ['the history loads or failed', { history: undefined }],
    ['Spark is on and only the Bitcoin history is known', { spark: true, history: bitcoin }],
    ['Spark is on and nothing merged is known', { spark: true, history: undefined }],
    ['Spark is on and only the Bitcoin account is known', { spark: true, portfolio: 'off' }],
  ])('does not greet while %s', (_, more) => {
    expect(walletEmpty({ ...empty, ...more })).toBe(false);
  });
});
