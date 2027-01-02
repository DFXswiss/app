import {
  DfxContextProvider,
  useAssetContext,
  useBankAccountContext,
  useFiatContext,
  useLanguageContext,
  useUserContext,
} from '@dfx.swiss/react';
import { act, renderHook } from '@testing-library/react';
import { PropsWithChildren, type JSX } from 'react';

// The installed @dfx.swiss/react repeats the loads its provider makes once (DFXswiss/packages, `retryLoad`, in the app
// since the pin 2.0.0-beta.76): the user, the assets, the currencies, the languages and the bank accounts of
// DfxContextProvider, which src/App.tsx mounts around every page. After a network error or an answer 5xx a load is
// asked again after 1, 2, 4, 8 and 15 seconds, so at most six times within 30 seconds of pauses; any other answer ends
// it at once. While it is repeated, the loading state of the user, the assets and the bank accounts stays on. These
// cases run the published bytes of the provider as the app mounts it, with a stored session; only the network (`fetch`)
// is replaced. They prove what the provider does with such answers, not how the DFX API answers or what a page shows.

const LOADS = ['user', 'asset', 'fiat', 'language', 'bankAccount'] as const;
type Load = (typeof LOADS)[number];

const PAUSES_MS = [1000, 2000, 4000, 8000, 15000];

const BODIES: Record<Load, unknown> = {
  user: { accountId: 7, mail: 'person@example.com', addresses: [], disabledAddresses: [] },
  asset: [{ id: 1, name: 'BTC', uniqueName: 'Bitcoin/BTC', blockchain: 'Bitcoin', buyable: true, sellable: true }],
  fiat: [{ id: 1, name: 'CHF', buyable: true, sellable: true }],
  language: [{ id: 1, symbol: 'EN', name: 'English', enable: true }],
  bankAccount: [{ id: 1, iban: 'CH0000000000000000000', active: true }],
};

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.x`;
}

function answer(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    json: () => Promise.resolve(body),
  };
}

// Which of the five loads a request is; undefined for any other request of the provider.
function loadOf(url: string): Load | undefined {
  const [path] = url.split('?');
  return LOADS.find((load) => path.endsWith(`/${load}`));
}

let requests: Record<Load, number>;
// The status of each answer of a load, in order; the last one repeats.
let statuses: Record<Load, number[]>;
// The network of a case; set before each case, because the Jest of this app resets every mock before a test.
const fetchMock = jest.fn();
function respond(url: unknown) {
  const load = loadOf(String(url));
  if (!load) return Promise.resolve(answer(200, {}));
  // The assets are asked for once before the provider has read the stored session and once with it (their load follows
  // `isLoggedIn`); the first load is ended unanswered, so the order of the answers counts from the second request.
  const asked = load === 'asset' ? Math.max(0, requests[load] - 1) : requests[load];
  const status = statuses[load][Math.min(asked, statuses[load].length - 1)];
  requests[load] += 1;
  return Promise.resolve(answer(status, status === 200 ? BODIES[load] : { statusCode: status, message: 'refused' }));
}

function answerAll(...order: number[]): void {
  statuses = { user: order, asset: order, fiat: order, language: order, bankAccount: order };
}

function wrapper({ children }: PropsWithChildren): JSX.Element {
  // As src/App.tsx mounts it.
  return (
    <DfxContextProvider api={{}} data={{}} includePrivateAssets={true}>
      {children}
    </DfxContextProvider>
  );
}

function mount() {
  return renderHook(
    () => ({
      user: useUserContext(),
      assets: useAssetContext(),
      fiat: useFiatContext(),
      languages: useLanguageContext(),
      bankAccounts: useBankAccountContext(),
    }),
    { wrapper },
  );
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    for (let round = 0; round < 100; round++) await Promise.resolve();
  });
}

// How often each load was asked for after `count` attempts; the assets one more (the load before the session was read).
const all = (count: number): Record<Load, number> => ({
  user: count,
  asset: count === 0 ? 0 : count + 1,
  fiat: count,
  language: count,
  bankAccount: count,
});

// The errors of the API a load logged when it gave up.
function loggedErrors(spy: jest.SpyInstance): unknown[] {
  return spy.mock.calls
    .map(([error]) => error as { statusCode?: unknown } | undefined)
    .filter((error) => typeof error?.statusCode === 'number');
}

describe('the repeated loads of the installed DfxContextProvider', () => {
  let logged: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
    localStorage.setItem('dfx.authenticationToken', jwt({ account: 7, exp: Math.floor(Date.now() / 1000) + 3600 }));
    requests = all(0);
    fetchMock.mockReset();
    fetchMock.mockImplementation(respond);
    global.fetch = fetchMock as unknown as typeof fetch;
    logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logged.mockRestore();
    jest.useRealTimers();
  });

  it('asks each load again one second after a 503 and then shows its data', async () => {
    answerAll(503, 200);
    const { result } = mount();
    await advance(0);

    // The first answers were 503: nothing is there yet, and the three loading states stay on.
    expect(requests).toEqual(all(1));
    expect(result.current.user.isUserLoading).toBe(true);
    expect(result.current.assets.assetsLoading).toBe(true);
    expect(result.current.bankAccounts.isLoading).toBe(true);
    expect(result.current.user.user).toBeUndefined();
    expect(result.current.bankAccounts.bankAccounts).toBeUndefined();

    await advance(PAUSES_MS[0] - 1);
    expect(requests).toEqual(all(1));
    await advance(1);
    expect(requests).toEqual(all(2));

    expect(result.current.user.isUserLoading).toBe(false);
    expect(result.current.assets.assetsLoading).toBe(false);
    expect(result.current.bankAccounts.isLoading).toBe(false);
    expect(result.current.user.user).toMatchObject({ accountId: 7 });
    expect(result.current.assets.assets.size).toBe(1);
    expect(result.current.fiat.currencies).toHaveLength(1);
    expect(result.current.languages.languages).toHaveLength(1);
    expect(result.current.bankAccounts.bankAccounts).toHaveLength(1);
    expect(result.current.bankAccounts.error).toBeUndefined();

    // A load that was answered is not asked again.
    await advance(60_000);
    expect(requests).toEqual(all(2));
    expect(loggedErrors(logged)).toHaveLength(0);
  });

  it('gives a load up after six answers 503 within 30 seconds of pauses, and keeps the loading states on until then', async () => {
    answerAll(503);
    const { result } = mount();
    await advance(0);
    expect(requests).toEqual(all(1));

    for (const [index, pause] of PAUSES_MS.entries()) {
      await advance(pause - 1);
      expect(requests).toEqual(all(index + 1));
      // Until the last answer the user sees the loading state, not an error.
      expect(result.current.user.isUserLoading).toBe(true);
      expect(result.current.assets.assetsLoading).toBe(true);
      expect(result.current.bankAccounts.isLoading).toBe(true);
      expect(result.current.bankAccounts.error).toBeUndefined();
      await advance(1);
      expect(requests).toEqual(all(index + 2));
    }

    // 30 seconds after the first answer, with the sixth: the loading states end, and the bank accounts name their error.
    expect(PAUSES_MS.reduce((sum, pause) => sum + pause, 0)).toBe(30_000);
    expect(result.current.user.isUserLoading).toBe(false);
    expect(result.current.assets.assetsLoading).toBe(false);
    expect(result.current.bankAccounts.isLoading).toBe(false);
    expect(result.current.bankAccounts.error).toBe('refused');
    expect(result.current.bankAccounts.bankAccounts).toBeUndefined();
    expect(result.current.user.user).toBeUndefined();
    expect(result.current.assets.assets.size).toBe(0);
    // The user, the assets, the currencies and the languages log the error that ended their load.
    expect(loggedErrors(logged)).toHaveLength(4);

    await advance(60_000);
    expect(requests).toEqual(all(6));
  });

  it('does not repeat a load the API refused with 403: its loading state ends at once', async () => {
    answerAll(403);
    const { result } = mount();
    await advance(0);

    expect(requests).toEqual(all(1));
    expect(result.current.user.isUserLoading).toBe(false);
    expect(result.current.assets.assetsLoading).toBe(false);
    expect(result.current.bankAccounts.isLoading).toBe(false);
    expect(result.current.bankAccounts.error).toBe('refused');

    await advance(60_000);
    expect(requests).toEqual(all(1));
  });

  it('ends the repeats when the provider unmounts', async () => {
    answerAll(503);
    const { unmount } = mount();
    await advance(0);
    expect(requests).toEqual(all(1));

    unmount();
    await advance(60_000);
    expect(requests).toEqual(all(1));
  });
});
