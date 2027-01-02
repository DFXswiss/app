import { renderHook } from '@testing-library/react';
import { useEvmTrade } from '../components/home/wallet-trade-kit/evm-orders.hook';

// What leaves the device for an order of an EVM asset: the published bytes of the SDK's hooks and of its useApi run; only
// its session store (the auth context), its currencies and the network are replaced. Both tokens are of one account, the
// only case in which the SDK would send a call refused with 401 again with the open session: such an order would belong
// to the wallet's Bitcoin address.

const mockGetAuthToken = jest.fn<string | undefined, []>();
const mockSetAuthToken = jest.fn<void, [string | undefined]>();

jest.mock('@dfx.swiss/react/dist/contexts/auth.context', () => ({
  useAuthContext: () => ({ getAuthToken: mockGetAuthToken, setAuthToken: mockSetAuthToken }),
}));
jest.mock('@dfx.swiss/react/dist/contexts/fiat.context', () => ({ useFiatContext: () => ({}) }));
jest.mock('../contexts/session-user.context', () => ({ useSessionUser: () => ({ user: undefined }) }));

const ADDRESS = '0xAbCd000000000000000000000000000000000001';
const jwt = (address: string) =>
  `x.${Buffer.from(JSON.stringify({ account: 7, address, wallet: 12, exp: 4102444800 })).toString('base64url')}.x`;
const SESSION = jwt('bc1qlogin');
const EVM_TOKEN = jwt(ADDRESS);

const fetchMock = jest.fn();
let answers: Record<string, [number, unknown]>;

const SIGN_IN = [
  ['GET', '/v1/auth/signMessage', ''],
  ['GET', '/v2/user', `Bearer ${SESSION}`],
  ['POST', '/v1/auth', `Bearer ${SESSION}`],
];

function sent() {
  return fetchMock.mock.calls.map(([url, init]) => [init.method, new URL(url).pathname, init.headers.Authorization]);
}

function trade() {
  const evm = { address: ADDRESS, loginAddress: 'bc1qlogin', networks: ['Ethereum'], signLogin: () => '0xsignature' };
  return renderHook(() => useEvmTrade({ ...evm, sessionEnded: jest.fn() } as never)).result.current;
}

type Trade = ReturnType<typeof trade>;
const ORDERS: [string, (own: Trade) => Promise<unknown>, string][] = [
  ['the offer of a purchase', (own) => own.receiveBuy({ amount: 100 } as never), '/v1/buy/paymentInfos'],
  ['the confirmation of a purchase', (own) => own.confirmBuy(1), '/v1/buy/paymentInfos/1/confirm'],
  ['the offer of a sale', (own) => own.receiveSell({ amount: 5 } as never), '/v1/sell/paymentInfos'],
];

describe('the requests of an EVM order of the installed @dfx.swiss/react', () => {
  beforeEach(() => {
    mockGetAuthToken.mockReset().mockReturnValue(SESSION);
    mockSetAuthToken.mockReset();
    answers = {
      '/v1/auth/signMessage': [200, { message: 'login text' }],
      '/v2/user': [200, { accountId: 7, capabilities: { canAddLoginAddress: true } }],
      '/v1/auth': [201, { accessToken: EVM_TOKEN }],
    };
    fetchMock.mockReset().mockImplementation(async (url: string) => {
      const [status, body] = answers[new URL(url).pathname] ?? [200, { id: 1 }];
      return { ok: status < 300, status, statusText: '', json: () => Promise.resolve(body) };
    });
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it.each(ORDERS)('sends %s with the token of the EVM address', async (_name, order, path) => {
    await order(trade());

    expect(sent()).toEqual([...SIGN_IN, ['PUT', path, `Bearer ${EVM_TOKEN}`]]);
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({
      address: ADDRESS,
      signature: '0xsignature',
      walletId: 12,
      accountId: 7,
    });
  });

  it.each(ORDERS)('never sends %s again with the open session after a 401', async (_name, order, path) => {
    answers[path] = [401, { statusCode: 401, message: 'Unauthorized' }];

    await expect(order(trade())).rejects.toMatchObject({ fault: 'refused' });

    expect(sent()).toEqual([...SIGN_IN, ['PUT', path, `Bearer ${EVM_TOKEN}`]]);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'SESSION_ACCOUNT_MISMATCH', 'session'],
    [409, 'ADDRESS_LINKED_TO_OTHER_ACCOUNT', 'taken'],
  ])('asks once to add the address, and keeps the open session, after %s %s', async (status, code, fault) => {
    answers['/v1/auth'] = [status, { statusCode: status, code }];

    await expect(trade().receiveBuy({} as never)).rejects.toMatchObject({ fault });

    expect(sent()).toEqual(SIGN_IN);
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it('adds nothing and ends the open session when DFX refuses that session itself', async () => {
    answers['/v2/user'] = [401, { statusCode: 401, message: 'Unauthorized' }];

    await expect(trade().receiveBuy({} as never)).rejects.toMatchObject({ statusCode: 401 });

    expect(sent()).toEqual(SIGN_IN.slice(0, 2));
    expect(mockSetAuthToken).toHaveBeenCalledWith(undefined);
  });
});
