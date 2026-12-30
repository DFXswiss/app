// useSafe: the custody address of the Safe (created or switched to once), the account list with its loads, the derived
// asset lists and the order calls. The SDK hooks are replaced; useCustody sends each call to
// mockCall, with the paths and account ids of the SDK.
// A pending staff session (its token waits for the hardware-key proof) gets no custody address and no switch: both
// would mint a token from the pending one.

interface MockCallOptions {
  url: string;
  method: string;
  data?: unknown;
  token?: string;
}

const mockCall = jest.fn();
const mockChangeUserAddress = jest.fn();
const mockReloadUser = jest.fn();
const mockDownloadPdf = jest.fn();
const mockStore: Record<string, string | undefined> = {};
const mockTokenStore = {
  get: (key: string) => mockStore[key],
  set: (key: string, value: string) => {
    mockStore[key] = value;
  },
};

const mockAssets = [
  { name: 'ZCHF', blockchain: 'Ethereum' },
  { name: 'dEURO', blockchain: 'Ethereum' },
  { name: 'WBTC', blockchain: 'Ethereum' },
];
const mockGetAssets = jest.fn();

const mockState: {
  token?: string;
  session?: { address?: string };
  user?: object;
  isUserLoading: boolean;
  isLoggedIn: boolean;
  custodyAddresses: { address: string }[];
  currencies?: { name: string }[];
} = { isUserLoading: false, isLoggedIn: true, custodyAddresses: [] };

const mockGet = (url: string) => mockCall({ url, method: 'GET' });
const mockPost = (url: string, data: unknown, token: string) => mockCall({ url, method: 'POST', data, token });
const mockPdf = (url: string, { currency, date }: { currency: string; date: Date }) =>
  mockGet(`${url}?currency=${currency}&date=${date.toISOString()}`);

jest.mock('@dfx.swiss/react', () => {
  const { CustodyAccessLevel, CustodyAddressType, CustodyOrderType, CustodyUrl, CustodyValueCurrency, ...actual } =
    jest.requireActual('@dfx.swiss/react');
  const mockCustody = {
    signup: (data: unknown) => mockCall({ url: CustodyUrl.signup, method: 'POST', data }),
    getAccounts: () => mockGet(CustodyUrl.account),
    getBalance: () => mockGet(CustodyUrl.balance),
    getAccountBalance: (id: unknown) => mockGet(CustodyUrl.accountBalance(id)),
    getHistory: () => mockGet(CustodyUrl.history),
    getAccountHistory: (id: unknown) => mockGet(CustodyUrl.accountHistory(id)),
    getOrders: () => mockGet(CustodyUrl.order),
    getAccountOrders: (id: unknown) => mockGet(CustodyUrl.accountOrder(id)),
    createOrder: (data: unknown, token: string) => mockPost(CustodyUrl.order, data, token),
    createAccountOrder: (id: unknown, data: unknown, token: string) =>
      mockPost(CustodyUrl.accountOrder(id), data, token),
    confirmOrder: (id: number, token: string) => mockCall({ url: CustodyUrl.confirmOrder(id), method: 'POST', token }),
    getPdf: (query: never) => mockPdf(CustodyUrl.pdf, query),
    getAccountPdf: (id: unknown, query: never) => mockPdf(CustodyUrl.accountPdf(id), query),
  };

  return {
    Blockchain: { ETHEREUM: 'Ethereum', CITREA: 'Citrea' },
    CustodyAccessLevel,
    CustodyAddressType,
    CustodyOrderType,
    CustodyValueCurrency,
    LegacyCustodyAccountId: actual.LegacyCustodyAccountId,
    toCustodyAccountId: actual.toCustodyAccountId,
    useCustody: () => mockCustody,
    useBuy: () => ({ currencies: mockState.currencies }),
    useAuthContext: () => ({ session: mockState.session, getAuthToken: () => mockState.token }),
    useUser: () => ({ changeUserAddress: mockChangeUserAddress }),
    useAssetContext: () => ({ getAssets: mockGetAssets }),
    useUserContext: () => ({
      user: mockState.user,
      isUserLoading: mockState.isUserLoading,
      reloadUser: mockReloadUser,
      custodyAddresses: mockState.custodyAddresses,
    }),
    useSessionContext: () => ({ isLoggedIn: mockState.isLoggedIn, tokenStore: mockTokenStore }),
  };
});

jest.mock('src/util/utils', () => ({
  downloadPdfFromString: (...args: unknown[]) => mockDownloadPdf(...args),
}));

import { CustodyAccessLevel, CustodyAccount, CustodyValueCurrency } from '@dfx.swiss/react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useSafe } from 'src/hooks/safe.hook';

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`;
}

const PENDING_TOKEN = jwt({ role: 'Account', account: 7, hardwareKeyUser: 12 });
const USER_TOKEN = jwt({ role: 'User', account: 7, address: '0xUser' });

const BALANCE = {
  totalValue: { chf: 5, eur: 5, usd: 5 },
  balances: [
    { asset: { name: 'ZCHF' }, balance: 5 },
    { asset: { name: 'WBTC' }, balance: 0 },
  ],
};
const HISTORY = [{ date: '2026-12-01', value: { chf: 1, eur: 1, usd: 1 } }];
const ORDERS = [{ orderId: 1 }];

const OWN: CustodyAccount = {
  id: 6,
  title: 'Own',
  isLegacy: false,
  accessLevel: CustodyAccessLevel.WRITE,
  isOwner: true,
};
// The API sends the owner on the caller's own accounts as well; only isOwner tells them apart.
const OWN_WITH_OWNER: CustodyAccount = { ...OWN, id: 9, title: 'Own with owner', owner: { id: 100 } };
const FOREIGN_READ = {
  id: 5,
  title: 'Foreign',
  isLegacy: false,
  accessLevel: CustodyAccessLevel.READ,
  isOwner: false,
  owner: { id: 1, name: 'Other' },
} as unknown as CustodyAccount;
const FOREIGN_WRITE: CustodyAccount = {
  id: 4,
  title: 'Mandate',
  isLegacy: false,
  accessLevel: CustodyAccessLevel.WRITE,
  isOwner: false,
};
const LEGACY: CustodyAccount = {
  id: null,
  title: 'Legacy',
  isLegacy: true,
  accessLevel: CustodyAccessLevel.WRITE,
  isOwner: true,
};
const NULL_ID: CustodyAccount = {
  id: null,
  title: 'No id',
  isLegacy: false,
  accessLevel: CustodyAccessLevel.WRITE,
  isOwner: true,
};

let mockAccounts: CustodyAccount[] = [OWN];
// answers a test sets for one request ("METHOD url"), else the defaults of route()
let mockOverrides: Record<string, () => Promise<unknown>> = {};

function route({ url, method }: MockCallOptions): Promise<unknown> {
  const override = mockOverrides[`${method} ${url.split('?')[0]}`];
  if (override) return override();
  if (method === 'POST' && url === 'custody') return Promise.resolve({ accessToken: 'created-token' });
  if (url === 'custody/account') return Promise.resolve(mockAccounts);
  if (method === 'POST' && url.endsWith('/confirm')) return Promise.resolve({});
  if (method === 'POST') return Promise.resolve({ orderId: 9 });
  if (url.includes('pdf')) return Promise.resolve({ pdfData: 'pdf-data' });
  if (url.endsWith('history')) return Promise.resolve({ totalValue: HISTORY });
  if (url.endsWith('order')) return Promise.resolve(ORDERS);
  return Promise.resolve(BALANCE);
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve: (v: T) => void = () => undefined;
  let reject: (e: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function urls(method?: string): string[] {
  return (mockCall.mock.calls as [MockCallOptions][])
    .filter(([o]) => method === undefined || o.method === method)
    .map(([o]) => o.url);
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function renderLoaded() {
  const view = renderHook(() => useSafe());
  await waitFor(() => expect(view.result.current.isAccountsLoaded).toBe(true));
  await waitFor(() => expect(view.result.current.isLoadingOrderHistory).toBe(false));
  await waitFor(() => expect(view.result.current.isLoadingPortfolio).toBe(false));
  await waitFor(() => expect(view.result.current.isLoadingHistory).toBe(false));
  return view;
}

beforeEach(() => {
  mockCall.mockReset().mockImplementation(route);
  mockChangeUserAddress.mockReset().mockResolvedValue({ accessToken: 'switched-token' });
  mockReloadUser.mockReset().mockResolvedValue(undefined);
  mockDownloadPdf.mockReset();
  mockGetAssets.mockReset().mockReturnValue(mockAssets);
  Object.keys(mockStore).forEach((key) => delete mockStore[key]);
  mockState.token = USER_TOKEN;
  mockState.session = { address: '0xUser' };
  mockState.user = { addresses: [] };
  mockState.isUserLoading = false;
  mockState.isLoggedIn = true;
  mockState.custodyAddresses = [{ address: '0xCustody' }];
  mockState.currencies = [{ name: 'EUR' }, { name: 'CHF' }, { name: 'USD' }];
  mockAccounts = [OWN];
  mockOverrides = {};
});

describe('useSafe initialisation', () => {
  it('switches once to the custody address and keeps its token', async () => {
    const { result } = await renderLoaded();

    expect(mockChangeUserAddress).toHaveBeenCalledTimes(1);
    expect(mockChangeUserAddress).toHaveBeenCalledWith('0xCustody');
    expect(mockStore.custody).toBe('switched-token');
    expect(result.current.isInitialized).toBe(true);
    expect(result.current.custodyAddress).toBe('0xCustody');
    expect(result.current.custodyBlockchains).toEqual(['Ethereum', 'Citrea']);
    expect(urls('POST')).not.toContain('custody');
  });

  it('does not switch again with a stored custody token', async () => {
    mockStore.custody = 'stored-token';
    await renderLoaded();
    expect(mockChangeUserAddress).not.toHaveBeenCalled();
    expect(mockStore.custody).toBe('stored-token');
  });

  it('does not switch when the session is on the custody address already', async () => {
    mockState.session = { address: '0xCustody' };
    await renderLoaded();
    expect(mockChangeUserAddress).not.toHaveBeenCalled();
  });

  it('creates a custody address for an account without one', async () => {
    mockState.custodyAddresses = [];
    const { result } = await renderLoaded();

    expect(mockCall).toHaveBeenCalledWith({ url: 'custody', method: 'POST', data: { addressType: 'EVM' } });
    expect(mockStore.custody).toBe('created-token');
    expect(mockReloadUser).toHaveBeenCalledTimes(1);
    expect(mockChangeUserAddress).not.toHaveBeenCalled();
    expect(result.current.custodyAddress).toBeUndefined();
  });

  it.each([
    [{ message: 'Switch refused' }, 'Switch refused'],
    [{}, 'Unknown error'],
  ])('shows a failed switch (%#) and still initialises', async (error, message) => {
    mockChangeUserAddress.mockRejectedValue(error);
    const { result } = renderHook(() => useSafe());

    await waitFor(() => expect(result.current.isInitialized).toBe(true));
    expect(result.current.error).toBe(message);
  });

  it.each([
    ['the user is loading', () => (mockState.isUserLoading = true)],
    ['there is no session', () => (mockState.session = undefined)],
    ['the user is not loaded', () => (mockState.user = undefined)],
    ['the session is signed out', () => (mockState.isLoggedIn = false)],
  ])('waits while %s', async (_name, arrange) => {
    arrange();
    const { result } = renderHook(() => useSafe());
    await flush();

    expect(mockChangeUserAddress).not.toHaveBeenCalled();
    expect(mockCall).not.toHaveBeenCalled();
    expect(result.current.isInitialized).toBe(false);
  });

  // DEV 2026-12-12: a pending staff session re-minted its token in a loop through POST /v1/user/change
  describe('pending staff session', () => {
    beforeEach(() => {
      mockState.token = PENDING_TOKEN;
      mockState.session = {};
    });

    it('does not switch to the custody address (no POST /v1/user/change)', async () => {
      const { result } = renderHook(() => useSafe());
      await flush();

      expect(mockChangeUserAddress).not.toHaveBeenCalled();
      expect(mockStore.custody).toBeUndefined();
      expect(result.current.isInitialized).toBe(false);
    });

    it('does not create a custody address (no POST custody)', async () => {
      mockState.custodyAddresses = [];
      renderHook(() => useSafe());
      await flush();

      expect(urls('POST')).not.toContain('custody');
      expect(mockCall).not.toHaveBeenCalled();
    });

    it('switches once the proof replaced the pending token', async () => {
      const { result, rerender } = renderHook(() => useSafe());
      await flush();
      expect(mockChangeUserAddress).not.toHaveBeenCalled();

      mockState.token = jwt({ role: 'Admin', account: 7, address: '0xUser', hardwareKey: 3 });
      mockState.session = { address: '0xUser' };
      rerender();

      await waitFor(() => expect(result.current.isInitialized).toBe(true));
      expect(mockChangeUserAddress).toHaveBeenCalledTimes(1);
      expect(mockChangeUserAddress).toHaveBeenCalledWith('0xCustody');
    });
  });
});

describe('useSafe accounts and loads', () => {
  it('selects the own account and loads through its account routes', async () => {
    mockAccounts = [FOREIGN_READ, OWN];
    const { result } = await renderLoaded();

    expect(result.current.custodyAccounts).toEqual([FOREIGN_READ, OWN]);
    expect(result.current.selectedAccount).toBe(OWN);
    expect(result.current.canTransact).toBe(true);
    expect(urls('GET')).toEqual(
      expect.arrayContaining(['custody/account/6/balance', 'custody/account/6/history', 'custody/account/6/order']),
    );
    expect(result.current.portfolio).toEqual(BALANCE);
    expect(result.current.history).toEqual(HISTORY);
    expect(result.current.orderHistory).toEqual(ORDERS);
  });

  it('selects the own account the API marks with isOwner even when it carries its owner', async () => {
    mockAccounts = [FOREIGN_READ, OWN_WITH_OWNER];
    const { result } = await renderLoaded();

    expect(result.current.selectedAccount).toBe(OWN_WITH_OWNER);
    expect(urls('GET')).toEqual(expect.arrayContaining(['custody/account/9/balance']));
  });

  it('does not take a foreign write mandate without owner for the own account', async () => {
    mockAccounts = [FOREIGN_READ, FOREIGN_WRITE, OWN];
    const { result } = await renderLoaded();

    expect(result.current.selectedAccount).toBe(OWN);
  });

  it('takes the first account when only foreign ones are listed; Read access cannot transact', async () => {
    mockAccounts = [FOREIGN_READ];
    const { result } = await renderLoaded();

    expect(result.current.selectedAccount).toBe(FOREIGN_READ);
    expect(result.current.canTransact).toBe(false);
  });

  it('reads the own Safe through the plain routes while no account is listed', async () => {
    mockAccounts = [];
    const { result } = await renderLoaded();

    expect(urls('GET')).toEqual(expect.arrayContaining(['custody', 'custody/history', 'custody/order']));
    expect(urls('GET').filter((u) => u.startsWith('custody/account/'))).toEqual([]);
    expect(result.current.canTransact).toBe(false);
  });

  it.each([
    ['the legacy Safe', LEGACY],
    ['an account without id', NULL_ID],
  ])('reads %s through the legacy marker, never through a null id', async (_name, account) => {
    mockAccounts = [account];
    const { result } = await renderLoaded();

    expect(urls('GET').filter((u) => u !== 'custody/account')).toEqual([
      'custody/account/legacy/balance',
      'custody/account/legacy/history',
      'custody/account/legacy/order',
    ]);
    expect(result.current.canTransact).toBe(true);
  });

  it.each([
    [{ message: 'No accounts' }, 'No accounts'],
    [{}, 'Unknown error'],
  ])('shows a failed account list (%#)', async (error, message) => {
    mockOverrides['GET custody/account'] = () => Promise.reject(error);
    const { result } = renderHook(() => useSafe());

    await waitFor(() => expect(result.current.error).toBe(message));
    expect(result.current.isAccountsLoaded).toBe(false);
  });

  it('ignores an account list answer of a user it no longer shows', async () => {
    const first = deferred<CustodyAccount[]>();
    const second = deferred<CustodyAccount[]>();
    const lists = [first, second];
    mockOverrides['GET custody/account'] = () => (lists.shift() as typeof first).promise;
    const { result, rerender } = renderHook(() => useSafe());
    await waitFor(() => expect(result.current.isInitialized).toBe(true));

    mockState.user = { addresses: [] };
    rerender();
    await flush();
    await act(async () => {
      first.resolve([FOREIGN_READ]);
      first.reject(new Error('late'));
    });
    await flush();
    expect(result.current.isAccountsLoaded).toBe(false);

    await act(async () => second.resolve([OWN]));
    await waitFor(() => expect(result.current.selectedAccount).toBe(OWN));
  });

  it('ignores a failed account list of a user it no longer shows', async () => {
    const first = deferred<CustodyAccount[]>();
    const lists = [first.promise, Promise.resolve([OWN])];
    mockOverrides['GET custody/account'] = () => lists.shift() as Promise<CustodyAccount[]>;
    const { result, rerender } = renderHook(() => useSafe());
    await waitFor(() => expect(result.current.isInitialized).toBe(true));

    mockState.user = { addresses: [] };
    rerender();
    await waitFor(() => expect(result.current.isAccountsLoaded).toBe(true));
    await act(async () => first.reject({ message: 'late failure' }));
    await flush();

    expect(result.current.error).toBeUndefined();
  });

  it('loads nothing more once the user or the session went away', async () => {
    const { result, rerender } = await renderLoaded();
    const calls = mockCall.mock.calls.length;

    mockState.user = undefined;
    rerender();
    await flush();
    mockState.user = { addresses: [] };
    mockState.isLoggedIn = false;
    rerender();
    await flush();

    expect(mockCall.mock.calls.length).toBe(calls);
    expect(result.current.isAccountsLoaded).toBe(true);
  });

  it('loads the selected account after a switch and drops the late answer of the one before', async () => {
    mockAccounts = [OWN, { ...OWN, id: 8, title: 'Second' }];
    const late = deferred<typeof BALANCE>();
    mockOverrides['GET custody/account/6/balance'] = () => late.promise;
    const { result } = renderHook(() => useSafe());
    await waitFor(() => expect(result.current.isAccountsLoaded).toBe(true));

    act(() => result.current.selectAccount(mockAccounts[1]));
    await waitFor(() => expect(result.current.isLoadingPortfolio).toBe(false));
    expect(urls('GET')).toContain('custody/account/8/balance');

    await act(async () => late.resolve({ ...BALANCE, balances: [] }));
    await flush();
    expect(result.current.portfolio).toEqual(BALANCE);
  });

  it.each([
    [{ message: 'Balance failed' }, 'Balance failed'],
    [{}, 'Unknown error'],
  ])('shows a failed load (%#) and ends its spinner', async (error, message) => {
    mockOverrides['GET custody/account/6/balance'] = () => Promise.reject(error);
    const { result } = renderHook(() => useSafe());

    await waitFor(() => expect(result.current.error).toBe(message));
    await waitFor(() => expect(result.current.isLoadingPortfolio).toBe(false));
  });

  it('drops a late failure of a replaced load', async () => {
    mockAccounts = [OWN, { ...OWN, id: 8, title: 'Second' }];
    const late = deferred<typeof BALANCE>();
    mockOverrides['GET custody/account/6/balance'] = () => late.promise;
    const { result } = renderHook(() => useSafe());
    await waitFor(() => expect(result.current.isAccountsLoaded).toBe(true));

    act(() => result.current.selectAccount(mockAccounts[1]));
    await waitFor(() => expect(result.current.isLoadingPortfolio).toBe(false));
    await act(async () => late.reject({ message: 'late' }));
    await flush();

    expect(result.current.error).toBeUndefined();
  });

  it('offers nothing of the Safe selected before while the balances of the new one load', async () => {
    mockAccounts = [OWN, { ...OWN, id: 8, title: 'Second' }];
    const second = deferred<typeof BALANCE>();
    mockOverrides['GET custody/account/8/balance'] = () => second.promise;
    const { result } = await renderLoaded();
    expect(result.current.sendableAssets).toEqual([mockAssets[0]]);

    act(() => result.current.selectAccount(mockAccounts[1]));
    expect(result.current.portfolio.balances).toEqual([]);
    expect(result.current.sendableAssets).toEqual([]);

    await act(async () => second.resolve(BALANCE));
    await waitFor(() => expect(result.current.portfolio).toEqual(BALANCE));
  });

  it('reloads the balances by hand and shows the known ones until the answer', async () => {
    const { result } = await renderLoaded();
    const reloaded = { ...BALANCE, balances: [{ asset: { name: 'WBTC' }, balance: 2 }] };
    mockOverrides['GET custody/account/6/balance'] = () => Promise.resolve(reloaded);

    act(() => result.current.reloadPortfolio());
    expect(result.current.isLoadingPortfolio).toBe(true);
    expect(result.current.portfolio).toEqual(BALANCE);

    await waitFor(() => expect(result.current.portfolio).toEqual(reloaded));
    expect(result.current.isLoadingPortfolio).toBe(false);
  });

  it('reloads the order history by hand and keeps the newest answer', async () => {
    const { result } = await renderLoaded();
    const reloaded = [{ orderId: 2 }];
    mockOverrides['GET custody/account/6/order'] = () => Promise.resolve(reloaded);

    act(() => result.current.reloadOrderHistory());
    expect(result.current.isLoadingOrderHistory).toBe(true);

    await waitFor(() => expect(result.current.orderHistory).toEqual(reloaded));
    expect(result.current.isLoadingOrderHistory).toBe(false);
  });

  it('applies no answer after the screen went away', async () => {
    const late = deferred<typeof ORDERS>();
    const view = await renderLoaded();
    mockOverrides['GET custody/account/6/order'] = () => late.promise;
    act(() => view.result.current.reloadOrderHistory());

    view.unmount();
    await act(async () => late.resolve([{ orderId: 3 }]));
    await flush();

    expect(view.result.current.orderHistory).toEqual(ORDERS);
  });
});

describe('useSafe asset lists', () => {
  it('offers nothing of the Safe before its custody chains are known', () => {
    mockState.isUserLoading = true;
    const { result } = renderHook(() => useSafe());

    expect(result.current.receiveableAssets).toEqual([]);
    expect(result.current.withdrawableAssets).toEqual([]);
    expect(result.current.swappableSourceAssets).toEqual([]);
    expect(result.current.swappableTargetAssets).toEqual([]);
    expect(result.current.sendableAssets).toEqual([]);
    expect(result.current.availableAssets).toEqual([mockAssets[0], mockAssets[1]]);
    expect(result.current.availableCurrencies).toEqual([{ name: 'EUR' }, { name: 'CHF' }]);
    expect(result.current.withdrawableCurrencies).toEqual([]);
  });

  it('derives the lists from the custody chains and the balances', async () => {
    const { result } = await renderLoaded();

    expect(result.current.receiveableAssets).toEqual(mockAssets);
    expect(result.current.withdrawableAssets).toEqual([mockAssets[0]]);
    expect(result.current.withdrawableCurrencies).toEqual([{ name: 'CHF' }]);
    expect(result.current.swappableSourceAssets).toEqual([mockAssets[0]]);
    expect(result.current.sendableAssets).toEqual([mockAssets[0]]);
    expect(result.current.swappableTargetAssets).toEqual(mockAssets);

    act(() => result.current.setSelectedSourceAsset('ZCHF'));
    expect(result.current.swappableTargetAssets).toEqual([mockAssets[1], mockAssets[2]]);
  });

  it('maps a currency to its custody asset and a custody asset to its currency', async () => {
    const { result } = renderHook(() => useSafe());
    await flush();

    expect(result.current.pairMap('EUR')).toEqual(mockAssets[1]);
    expect(result.current.pairMap('ZCHF')).toEqual({ name: 'CHF' });
    expect(result.current.pairMap('WBTC')).toBeUndefined();
  });

  it('has no currencies before the buy currencies are loaded', async () => {
    mockState.currencies = undefined;
    const { result } = renderHook(() => useSafe());
    await flush();

    expect(result.current.availableCurrencies).toBeUndefined();
    expect(result.current.withdrawableCurrencies).toEqual([]);
    expect(result.current.pairMap('ZCHF')).toBeUndefined();
  });
});

describe('useSafe orders', () => {
  const zchf = { name: 'ZCHF', blockchain: 'Ethereum' } as never;
  const eur = { name: 'EUR' } as never;

  function lastCall(): MockCallOptions {
    return (mockCall.mock.calls as [MockCallOptions][]).at(-1)?.[0] as MockCallOptions;
  }

  it('places a deposit with the custody token and confirms it once', async () => {
    mockStore.custody = 'stored-token';
    const { result } = await renderLoaded();

    await act(async () => {
      await expect(
        result.current.fetchPaymentInfo({
          sourceAsset: eur,
          targetAsset: zchf,
          sourceAmount: '10',
          paymentMethod: 'Bank' as never,
        }),
      ).resolves.toEqual({ orderId: 9 });
    });
    expect(lastCall()).toEqual({
      url: 'custody/account/6/order',
      method: 'POST',
      data: { type: 'Deposit', sourceAsset: 'EUR', targetAsset: 'dEURO', sourceAmount: 10, paymentMethod: 'Bank' },
      token: 'stored-token',
    });

    await act(() => result.current.confirmPayment());
    expect(lastCall()).toEqual({ url: 'custody/order/9/confirm', method: 'POST', token: 'stored-token' });

    const calls = mockCall.mock.calls.length;
    await act(() => result.current.confirmPayment());
    expect(mockCall.mock.calls.length).toBe(calls);
  });

  it('places receive, swap, withdrawal and send orders with the one amount given', async () => {
    const { result } = await renderLoaded();
    const confirms: (() => Promise<boolean>)[] = [
      result.current.confirmReceive,
      result.current.confirmSwap,
      result.current.confirmWithdraw,
      result.current.confirmSend,
    ];

    await act(() => result.current.fetchReceiveInfo({ sourceAsset: zchf, targetAsset: zchf, sourceAmount: '2' }));
    expect(lastCall().data).toEqual({ type: 'Receive', sourceAsset: 'ZCHF', targetAsset: 'ZCHF', sourceAmount: 2 });
    await act(() => confirms[0]());
    expect(lastCall().url).toBe('custody/order/9/confirm');

    await act(() => result.current.fetchSwapInfo({ sourceAsset: zchf, targetAsset: eur, sourceAmount: '3' }));
    expect(lastCall().data).toEqual({
      type: 'Swap',
      sourceAsset: 'ZCHF',
      targetAsset: 'EUR',
      sourceAmount: 3,
    });
    await act(() => result.current.fetchSwapInfo({ sourceAsset: zchf, targetAsset: eur, targetAmount: '4' }));
    expect(lastCall().data).toEqual({ type: 'Swap', sourceAsset: 'ZCHF', targetAsset: 'EUR', targetAmount: 4 });
    await act(() => confirms[1]());
    expect(lastCall().url).toBe('custody/order/9/confirm');

    await act(() =>
      result.current.fetchWithdrawInfo({
        sourceAsset: zchf,
        targetAsset: eur,
        sourceAmount: '5',
        bankAccount: { iban: 'CH00' } as never,
      }),
    );
    expect(lastCall().data).toEqual({
      type: 'Withdrawal',
      sourceAsset: 'ZCHF',
      targetAsset: 'CHF',
      sourceAmount: 5,
      targetIban: 'CH00',
    });
    await act(() =>
      result.current.fetchWithdrawInfo({
        sourceAsset: zchf,
        targetAsset: eur,
        targetAmount: '6',
        bankAccount: { iban: 'CH00' } as never,
      }),
    );
    expect(lastCall().data).toEqual({
      type: 'Withdrawal',
      sourceAsset: 'ZCHF',
      targetAsset: 'CHF',
      targetAmount: 6,
      targetIban: 'CH00',
    });
    await act(() => confirms[2]());
    expect(lastCall().url).toBe('custody/order/9/confirm');

    await act(() => result.current.fetchSendInfo({ asset: zchf, amount: '7', address: '0xTarget' }));
    expect(lastCall().data).toEqual({
      type: 'Send',
      sourceAsset: 'ZCHF',
      targetAsset: 'ZCHF',
      sourceAmount: 7,
      targetAddress: '0xTarget',
      targetBlockchain: 'Ethereum',
    });
    await act(() => result.current.fetchSendInfo({ asset: zchf, targetAmount: '8', address: '0xTarget' }));
    expect(lastCall().data).toEqual({
      type: 'Send',
      sourceAsset: 'ZCHF',
      targetAsset: 'ZCHF',
      targetAmount: 8,
      targetAddress: '0xTarget',
      targetBlockchain: 'Ethereum',
    });
    await act(() => confirms[3]());
    expect(lastCall().url).toBe('custody/order/9/confirm');
  });

  const swap = { sourceAsset: zchf, targetAsset: eur, sourceAmount: '3' };

  it.each([
    ['a foreign Safe under a write mandate', FOREIGN_WRITE, 'custody/account/4/order'],
    ['the legacy Safe', LEGACY, 'custody/order'],
  ])('books an order on %s through its route', async (_name, account, url) => {
    mockAccounts = [account];
    const { result } = await renderLoaded();

    await act(() => result.current.fetchSwapInfo(swap));
    expect(lastCall()).toEqual(expect.objectContaining({ url, method: 'POST', token: 'switched-token' }));
  });

  it('books an order on the own Safe while no account is listed', async () => {
    mockAccounts = [];
    const { result } = await renderLoaded();

    await act(() => result.current.fetchSwapInfo(swap));
    expect(lastCall().url).toBe('custody/order');
  });

  it('orders with the session token when the session is on the custody address', async () => {
    mockState.session = { address: '0xCustody' };
    const { result } = await renderLoaded();

    await act(() => result.current.fetchSwapInfo(swap));
    expect(lastCall().token).toBe(USER_TOKEN);
    await act(() => result.current.confirmSwap());
    expect(lastCall()).toEqual({ url: 'custody/order/9/confirm', method: 'POST', token: USER_TOKEN });
  });

  describe('an order form that is gone', () => {
    const POST_ORDER = 'POST custody/account/6/order';

    it('leaves neither its order nor its source asset to the next form', async () => {
      const { result } = await renderLoaded();
      act(() => result.current.setSelectedSourceAsset('ZCHF'));
      await act(() => result.current.fetchSwapInfo(swap));

      act(() => result.current.endOrderForm());
      expect(result.current.swappableTargetAssets).toEqual(mockAssets);

      await act(() => result.current.confirmSwap());
      expect(urls('POST').filter((url) => url.endsWith('/confirm'))).toEqual([]);
    });

    it('has its order never confirmed when the answer comes late', async () => {
      const late = deferred<{ orderId: number }>();
      const { result } = await renderLoaded();
      mockOverrides[POST_ORDER] = () => late.promise;
      const lateOrder = result.current.fetchSwapInfo(swap);

      act(() => result.current.endOrderForm());
      delete mockOverrides[POST_ORDER];
      await act(() => result.current.fetchSwapInfo(swap));
      late.resolve({ orderId: 5 });
      await expect(lateOrder).resolves.toEqual({ orderId: 5 });

      await act(() => result.current.confirmSwap());
      expect(urls('POST').filter((url) => url.endsWith('/confirm'))).toEqual(['custody/order/9/confirm']);
    });

    it('keeps the order of the next form when its own confirmation ends late', async () => {
      const confirmation = deferred<object>();
      const { result } = await renderLoaded();
      await act(() => result.current.fetchSwapInfo(swap));
      mockOverrides['POST custody/order/9/confirm'] = () => confirmation.promise;
      const confirmed = result.current.confirmSwap();

      act(() => result.current.endOrderForm());
      mockOverrides[POST_ORDER] = () => Promise.resolve({ orderId: 10 });
      await act(() => result.current.fetchSwapInfo(swap));
      confirmation.resolve({});
      await act(() => expect(confirmed).resolves.toBe(false));

      await act(() => expect(result.current.confirmSwap()).resolves.toBe(true));
      expect(lastCall().url).toBe('custody/order/10/confirm');
    });

    it('has the Safe loaded again when its confirmation ends late: no completion does it', async () => {
      const confirmation = deferred<object>();
      const { result } = await renderLoaded();
      await act(() => result.current.fetchSwapInfo(swap));
      mockOverrides['POST custody/order/9/confirm'] = () => confirmation.promise;
      const confirmed = result.current.confirmSwap();
      act(() => result.current.endOrderForm());
      const loads = urls('GET').length;

      confirmation.resolve({});
      await act(() => expect(confirmed).resolves.toBe(false));

      expect(urls('GET').slice(loads)).toEqual(['custody/account/6/balance', 'custody/account/6/order']);
    });
  });

  it('sends no order without a custody token, an amount or the bank account of a withdrawal', async () => {
    const { result } = await renderLoaded();
    const calls = mockCall.mock.calls.length;

    await expect(result.current.fetchSwapInfo({ sourceAsset: zchf, targetAsset: eur })).rejects.toThrow(
      'Order needs an amount',
    );
    await expect(result.current.fetchWithdrawInfo(swap)).rejects.toThrow('Withdrawal needs a bank account');
    delete mockStore.custody;
    await expect(result.current.fetchSwapInfo(swap)).rejects.toThrow('Custody session is not available');
    expect(mockCall.mock.calls.length).toBe(calls);
  });

  it('refuses the balance report before the account list arrived', async () => {
    mockState.isUserLoading = true;
    const { result } = renderHook(() => useSafe());

    await expect(
      result.current.downloadPdf({ date: '2026-12-01', currency: CustodyValueCurrency.CHF }),
    ).rejects.toThrow('Accounts are still loading');
  });

  it('downloads the balance report of the selected account', async () => {
    const { result } = await renderLoaded();

    await act(() => result.current.downloadPdf({ date: '2026-12-01', currency: CustodyValueCurrency.EUR }));

    expect(lastCall()).toEqual({
      url: 'custody/account/6/pdf?currency=EUR&date=2026-12-01T00:00:00.000Z',
      method: 'GET',
    });
    expect(mockDownloadPdf).toHaveBeenCalledWith('pdf-data', '2026-12-01_DFX_Safe_Balance_Report.pdf');
  });

  it('downloads the balance report of the own Safe while no account is listed', async () => {
    mockAccounts = [];
    const { result } = await renderLoaded();

    await act(() => result.current.downloadPdf({ date: '2026-12-01', currency: CustodyValueCurrency.EUR }));

    expect(lastCall().url).toBe('custody/pdf?currency=EUR&date=2026-12-01T00:00:00.000Z');
  });
});
