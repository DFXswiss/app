const mockCall = jest.fn();
const mockFetchJson = jest.fn();
let mockSearchParams = new URLSearchParams();

// the reads of the SDK, sent through the same mock as the calls of the page, with the query the SDK builds
const mockRead = (path: string) => (query: object) =>
  mockCall({ method: 'GET', url: `${path}${jest.requireActual('@dfx.swiss/react').Utils.buildQuery(query)}` });
const mockPaymentRoutes = {
  getPaymentLinkHistory: mockRead('paymentLink/history'),
  waitForPaymentLinkPayment: mockRead('paymentLink/payment/wait'),
};

jest.mock('@dfx.swiss/react', () => ({
  PaymentLinkPaymentStatus: {
    PENDING: 'Pending',
    COMPLETED: 'Completed',
    CANCELLED: 'Cancelled',
    EXPIRED: 'Expired',
  },
  useApi: () => ({ call: mockCall }),
  usePaymentRoutes: () => mockPaymentRoutes,
}));

jest.mock('react-router-dom', () => ({
  useSearchParams: () => [mockSearchParams],
}));

jest.mock('src/config/api', () => ({ Api: { url: 'https://api.example.com', version: 'v1' } }));

jest.mock('src/util/utils', () => ({
  ...jest.requireActual('src/util/utils'),
  fetchJson: (...args: unknown[]) => mockFetchJson(...args),
}));

import { act, render, waitFor } from '@testing-library/react';
import PaymentLinkPosContext, { usePaymentPosContext } from 'src/contexts/payment-link-pos.context';
import { Lnurl } from 'src/util/lnurl';

type ContextValue = ReturnType<typeof usePaymentPosContext>;
interface CallRequest {
  url: string;
  method: string;
  data?: unknown;
}

const PAY_URL = 'https://api.example.com/v1/lnurlp/pl_1';
const LIGHTNING = Lnurl.encode(PAY_URL);
const payRequest = { id: 'pl_1', externalId: 'ext-1', displayName: 'Shop' };

const olderPayment = { id: 'p1', status: 'Completed', date: '2026-01-01T00:00:00Z' };
const newerPayment = { id: 'p2', status: 'Pending', date: '2026-02-01T00:00:00Z' };

function renderContext(): { current: () => ContextValue; unmount: () => void } {
  let value: ContextValue | undefined;

  function Consumer(): null {
    value = usePaymentPosContext();
    return null;
  }

  const { unmount } = render(
    <PaymentLinkPosContext>
      <Consumer />
    </PaymentLinkPosContext>,
  );

  return { current: () => value as ContextValue, unmount };
}

// answers the API calls by method and path; a function answer gets the request
function routeCalls(routes: Record<string, unknown>): void {
  mockCall.mockImplementation(async (request: CallRequest) => {
    const key = `${request.method} ${request.url.split('?')[0]}`;
    if (!(key in routes)) throw new Error(`unexpected call ${key}`);
    const answer = routes[key];
    return typeof answer === 'function' ? answer(request) : answer;
  });
}

function callsTo(method: string, path: string): CallRequest[] {
  return mockCall.mock.calls
    .map(([request]) => request as CallRequest)
    .filter((request) => request.method === method && request.url.startsWith(`${path}?`));
}

function apiError(statusCode: number): Error & { statusCode: number } {
  return Object.assign(new Error(`HTTP ${statusCode}`), { statusCode });
}

describe('PaymentLinkPosContext', () => {
  const originalPublicUrl = process.env.REACT_APP_PUBLIC_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCall.mockReset();
    mockFetchJson.mockReset();
    mockFetchJson.mockResolvedValue(payRequest);
    process.env.REACT_APP_PUBLIC_URL = 'https://app.example.com';
    mockSearchParams = new URLSearchParams();
  });

  afterAll(() => {
    process.env.REACT_APP_PUBLIC_URL = originalPublicUrl;
  });

  describe('the lightning parameter', () => {
    it('loads nothing without a lightning parameter', () => {
      const context = renderContext();

      expect(mockFetchJson).not.toHaveBeenCalled();
      expect(context.current().isLoading).toBe(true);
      expect(context.current().paymentLinkApiUrl).toBeUndefined();
      expect(context.current().posUrl).toBeUndefined();
      expect(context.current().error).toBeUndefined();
    });

    it.each([
      ['a foreign host', Lnurl.encode('https://evil.example.org/v1/lnurlp/pl_1')],
      ['a look-alike host', Lnurl.encode('https://api.example.com.evil.example.org/v1/lnurlp/pl_1')],
      ['plain HTTP on the API host name', Lnurl.encode('http://api.example.com/v1/lnurlp/pl_1')],
      ['a value that is no LNURL', 'not-an-lnurl'],
    ])('rejects a link to %s without loading it or showing it as QR code', async (_, lightning) => {
      mockSearchParams = new URLSearchParams({ lightning });

      const context = renderContext();

      await waitFor(() => expect(context.current().error).toBe('Invalid payment link'));
      expect(mockFetchJson).not.toHaveBeenCalled();
      expect(mockCall).not.toHaveBeenCalled();
      expect(context.current().payRequest).toBeUndefined();
      expect(context.current().paymentLinkApiUrl).toBeUndefined();
    });

    it('loads a DFX link and offers it without a key', async () => {
      mockSearchParams = new URLSearchParams({ lightning: LIGHTNING });

      const context = renderContext();

      await waitFor(() => expect(context.current().isLoading).toBe(false));
      expect(mockFetchJson).toHaveBeenCalledWith(`${PAY_URL}?timeout=0`);
      expect(context.current().payRequest).toEqual(payRequest);
      expect(context.current().paymentStatus).toBe('Pending');
      expect(context.current().paymentLinkApiUrl).toBe(PAY_URL);
      expect(context.current().isAuthenticated).toBe(false);
      expect(context.current().posUrl).toBeUndefined();
      expect(context.current().error).toBeUndefined();
      expect(mockCall).not.toHaveBeenCalled();
    });

    it.each([[400], [404]])('shows no payment for a %i answer', async (statusCode) => {
      mockSearchParams = new URLSearchParams({ lightning: LIGHTNING });
      mockFetchJson.mockResolvedValue({ statusCode, message: 'No payment' });

      const context = renderContext();

      await waitFor(() => expect(context.current().paymentStatus).toBe('NoPayment'));
    });

    it.each([
      [new Error('network down'), 'network down'],
      [{}, 'Unknown Error'],
    ])('shows the error of a failed load', async (failure, message) => {
      mockSearchParams = new URLSearchParams({ lightning: LIGHTNING });
      mockFetchJson.mockRejectedValue(failure);

      const context = renderContext();

      await waitFor(() => expect(context.current().error).toBe(message));
    });
  });

  describe('with a key', () => {
    beforeEach(() => {
      mockSearchParams = new URLSearchParams({ lightning: LIGHTNING, key: 'secret' });
    });

    it('authenticates, builds the POS link and shows no payment when none is pending', async () => {
      routeCalls({ 'GET paymentLink/history': [] });

      const context = renderContext();

      await waitFor(() => expect(context.current().paymentStatus).toBe('NoPayment'));
      expect(context.current().isAuthenticated).toBe(true);
      expect(context.current().isLoading).toBe(false);
      expect(context.current().posUrl).toBe(`https://app.example.com/pl/pos?lightning=${LIGHTNING}&key=secret`);
      expect(callsTo('GET', 'paymentLink/history')[0].url).toBe('paymentLink/history?externalLinkId=ext-1&key=secret');
      expect(callsTo('GET', 'paymentLink/history')[1].url).toBe(
        'paymentLink/history?externalLinkId=ext-1&status=Pending&key=secret',
      );
    });

    it('stays unauthenticated when the key is refused', async () => {
      routeCalls({
        'GET paymentLink/history': () => {
          throw apiError(401);
        },
      });

      const context = renderContext();

      await waitFor(() => expect(context.current().isLoading).toBe(false));
      expect(context.current().isAuthenticated).toBe(false);
      expect(callsTo('GET', 'paymentLink/payment/wait')).toHaveLength(0);
    });

    describe('waiting for a payment', () => {
      const waits = () => callsTo('GET', 'paymentLink/payment/wait');

      beforeEach(() => jest.useFakeTimers());
      afterEach(() => jest.useRealTimers());

      // passes the time, then lets the answers and the renders they cause settle, one round per request of a wait
      async function advance(ms: number): Promise<void> {
        act(() => {
          jest.advanceTimersByTime(ms);
        });
        for (let round = 0; round < 5; round++) {
          await act(async () => {
            for (let i = 0; i < 10; i++) await Promise.resolve();
          });
        }
      }

      it.each([
        ['the payment is still pending', () => ({ payment: { status: 'Pending' } })],
        [
          'the wait fails',
          () => {
            throw apiError(500);
          },
        ],
      ])('asks again after two seconds when %s', async (_, firstAnswer) => {
        routeCalls({
          'GET paymentLink/history': [{ payments: [newerPayment] }],
          'GET paymentLink/payment/wait': () =>
            waits().length === 1 ? firstAnswer() : { payment: { status: 'Completed' } },
        });

        const context = renderContext();
        await advance(0);
        expect(waits().map((request) => request.url)).toEqual([
          'paymentLink/payment/wait?externalLinkId=ext-1&key=secret',
        ]);
        expect(context.current().paymentStatus).toBe('Pending');

        await advance(1999);
        expect(waits()).toHaveLength(1);
        await advance(1);
        expect(waits()).toHaveLength(2);
        expect(context.current().paymentStatus).toBe('Completed');

        await advance(60_000);
        expect(waits()).toHaveLength(2);
      });

      it('asks again when the check for a pending payment fails', async () => {
        let historyCalls = 0;
        routeCalls({
          'GET paymentLink/history': () => {
            historyCalls += 1;
            // the first call authenticates
            if (historyCalls === 2) throw apiError(500);
            return [{ payments: [newerPayment] }];
          },
          'GET paymentLink/payment/wait': { payment: { status: 'Completed' } },
        });

        const context = renderContext();
        await advance(0);
        expect(waits()).toHaveLength(0);

        await advance(2000);
        expect(context.current().paymentStatus).toBe('Completed');
      });

      it('does not ask again once the session is gone', async () => {
        routeCalls({
          'GET paymentLink/history': [{ payments: [newerPayment] }],
          'GET paymentLink/payment/wait': () => {
            throw apiError(401);
          },
        });

        const context = renderContext();
        await advance(0);
        expect(context.current().isAuthenticated).toBe(false);
        const calls = mockCall.mock.calls.length;

        await advance(60_000);
        expect(waits()).toHaveLength(1);
        expect(mockCall).toHaveBeenCalledTimes(calls);
      });

      it('asks no more after the page is left, neither from a pause nor after an open wait', async () => {
        let answerWait: (answer: unknown) => void = () => undefined;
        routeCalls({
          'GET paymentLink/history': [{ payments: [newerPayment] }],
          'GET paymentLink/payment/wait': () =>
            waits().length === 1
              ? { payment: { status: 'Pending' } }
              : new Promise((resolve) => {
                  answerWait = resolve;
                }),
        });

        const paused = renderContext();
        await advance(0);
        paused.unmount();
        await advance(60_000);
        expect(waits()).toHaveLength(1);

        const open = renderContext();
        await advance(0);
        expect(waits()).toHaveLength(2);
        open.unmount();
        answerWait({ payment: { status: 'Pending' } });
        await advance(60_000);
        expect(waits()).toHaveLength(2);
      });

      it('ends the older wait when a new payment starts one', async () => {
        const answers: Array<{ resolve: (answer: unknown) => void; reject: (error: unknown) => void }> = [];
        routeCalls({
          'GET paymentLink/history': [{ payments: [newerPayment] }],
          'GET paymentLink/payment/wait': () =>
            new Promise((resolve, reject) => {
              answers.push({ resolve, reject });
            }),
          'POST paymentLink/payment': {},
        });
        const context = renderContext();
        await advance(0);
        await act(async () => context.current().createPayment({ amount: 5 }));
        await act(async () => context.current().createPayment({ amount: 6 }));
        await advance(0);
        expect(answers).toHaveLength(3);

        // the first payment was cancelled, and the wait of the second one failed
        answers[0].resolve({ payment: { status: 'Cancelled' } });
        answers[1].reject(apiError(500));
        await advance(60_000);
        expect(context.current().paymentStatus).toBe('Pending');
        expect(answers).toHaveLength(3);

        answers[2].resolve({ payment: { status: 'Completed' } });
        await advance(0);
        expect(context.current().paymentStatus).toBe('Completed');
      });

      // the check for a pending payment of the first wait stays open until the test answers it
      function holdFirstCheck(): { resolve: (answer: unknown) => void; reject: (error: unknown) => void } {
        const check = { resolve: (_: unknown): void => undefined, reject: (_: unknown): void => undefined };
        let historyCalls = 0;
        routeCalls({
          'GET paymentLink/history': () => {
            historyCalls += 1;
            // the first call authenticates
            if (historyCalls !== 2) return [{ payments: [newerPayment] }];
            return new Promise((resolve, reject) => Object.assign(check, { resolve, reject }));
          },
          'GET paymentLink/payment/wait': () => new Promise(() => undefined),
          'POST paymentLink/payment': {},
        });
        return check;
      }

      it.each([
        [
          'finds a payment',
          (check: ReturnType<typeof holdFirstCheck>) => check.resolve([{ payments: [newerPayment] }]),
        ],
        ['is refused', (check: ReturnType<typeof holdFirstCheck>) => check.reject(apiError(401))],
      ])('does nothing more when the check of an older wait %s late', async (_, answer) => {
        const check = holdFirstCheck();
        const context = renderContext();
        await advance(0);
        await act(async () => context.current().createPayment({ amount: 5 }));
        await advance(0);
        expect(waits()).toHaveLength(1);

        answer(check);
        await advance(60_000);
        expect(waits()).toHaveLength(1);
        expect(context.current().isAuthenticated).toBe(true);
      });

      it('starts no wait when the page is left during the check for a pending payment', async () => {
        const check = holdFirstCheck();
        const context = renderContext();
        await advance(0);
        context.unmount();

        check.resolve([{ payments: [newerPayment] }]);
        await advance(60_000);
        expect(waits()).toHaveLength(0);
      });
    });

    it('logs out when the wait is refused', async () => {
      let historyCalls = 0;
      routeCalls({
        'GET paymentLink/history': () => {
          historyCalls += 1;
          // the first call authenticates; the pending check afterwards finds no payment
          return historyCalls === 2 ? [{ payments: [newerPayment] }] : [];
        },
        'GET paymentLink/payment/wait': () => {
          throw apiError(401);
        },
      });

      const context = renderContext();

      await waitFor(() => expect(callsTo('GET', 'paymentLink/payment/wait')).toHaveLength(1));
      await waitFor(() => expect(context.current().isAuthenticated).toBe(false));
    });

    async function authenticated(routes: Record<string, unknown> = {}) {
      routeCalls({ 'GET paymentLink/history': [], ...routes });
      const context = renderContext();
      await waitFor(() => expect(context.current().paymentStatus).toBe('NoPayment'));
      return context;
    }

    it('creates a payment and reloads the request', async () => {
      const context = await authenticated({ 'POST paymentLink/payment': {} });
      mockFetchJson.mockClear();

      await act(async () => context.current().createPayment({ amount: '12.5' as unknown as number }));

      const [create] = callsTo('POST', 'paymentLink/payment');
      expect(create.url).toBe('paymentLink/payment?externalLinkId=ext-1&key=secret');
      expect(create.data).toEqual({ amount: 12.5, externalId: expect.any(String) });
      await waitFor(() => expect(mockFetchJson).toHaveBeenCalledWith(`${PAY_URL}?timeout=0`));
    });

    it('logs out when creating a payment is refused', async () => {
      const context = await authenticated({
        'POST paymentLink/payment': () => {
          throw apiError(401);
        },
      });

      await act(async () =>
        expect(context.current().createPayment({ amount: 5 })).rejects.toMatchObject({ statusCode: 401 }),
      );

      expect(context.current().isAuthenticated).toBe(false);
    });

    it('keeps the session for any other failure', async () => {
      const context = await authenticated({
        'POST paymentLink/payment': () => {
          throw apiError(500);
        },
      });

      await act(async () =>
        expect(context.current().createPayment({ amount: 5 })).rejects.toMatchObject({ statusCode: 500 }),
      );

      expect(context.current().isAuthenticated).toBe(true);
    });

    it('cancels a payment and reloads the request', async () => {
      const context = await authenticated({ 'DELETE paymentLink/payment': {} });
      mockFetchJson.mockClear();

      await act(async () => context.current().cancelPayment());

      expect(callsTo('DELETE', 'paymentLink/payment')[0].url).toBe(
        'paymentLink/payment?externalLinkId=ext-1&key=secret',
      );
      expect(mockFetchJson).toHaveBeenCalledWith(`${PAY_URL}?timeout=0`);
    });

    it('logs out when cancelling is refused', async () => {
      const context = await authenticated({
        'DELETE paymentLink/payment': () => {
          throw apiError(401);
        },
      });

      await act(async () => expect(context.current().cancelPayment()).rejects.toMatchObject({ statusCode: 401 }));

      expect(context.current().isAuthenticated).toBe(false);
    });

    it('reads the history newest first', async () => {
      const context = await authenticated();
      routeCalls({
        'GET paymentLink/history': [{ id: 'pl_1', payments: [olderPayment, newerPayment] }],
      });

      const history = await context.current().fetchTransactionHistory();

      expect(history?.payments.map((payment) => payment.id)).toEqual(['p2', 'p1']);
      expect(callsTo('GET', 'paymentLink/history').pop()?.url).toBe(
        'paymentLink/history?externalLinkId=ext-1&status=Pending,Completed,Cancelled,Expired&key=secret',
      );
    });

    it.each([[[]], [undefined]])('reads no history from %j', async (answer) => {
      const context = await authenticated();
      routeCalls({ 'GET paymentLink/history': answer });

      await expect(context.current().fetchTransactionHistory()).resolves.toBeUndefined();
    });

    it('logs out when the history is refused', async () => {
      const context = await authenticated();
      routeCalls({
        'GET paymentLink/history': () => {
          throw apiError(401);
        },
      });

      await act(async () =>
        expect(context.current().fetchTransactionHistory()).rejects.toMatchObject({ statusCode: 401 }),
      );

      expect(context.current().isAuthenticated).toBe(false);
    });

    it('authenticates with a key that is entered later', async () => {
      const context = await authenticated();

      await act(async () => context.current().checkAuthentication('other'));

      expect(callsTo('GET', 'paymentLink/history').pop()?.url).toBe(
        'paymentLink/history?externalLinkId=ext-1&key=other',
      );
      expect(context.current().isAuthenticated).toBe(true);
    });
  });

  describe('without a key or a request', () => {
    it('does nothing that needs a key', async () => {
      mockSearchParams = new URLSearchParams({ lightning: LIGHTNING });
      const context = renderContext();
      await waitFor(() => expect(context.current().isLoading).toBe(false));

      await act(async () => {
        await expect(context.current().createPayment({ amount: 5 })).resolves.toBeUndefined();
        await expect(context.current().cancelPayment()).resolves.toBeUndefined();
        await expect(context.current().fetchTransactionHistory()).resolves.toBeUndefined();
      });

      expect(mockCall).not.toHaveBeenCalled();

      // a key entered on the page authenticates, but without a key in the link no payment is looked up
      routeCalls({ 'GET paymentLink/history': [] });
      await act(async () => context.current().checkAuthentication('entered'));

      await waitFor(() => expect(context.current().paymentStatus).toBe('NoPayment'));
      expect(context.current().isAuthenticated).toBe(true);
      expect(mockCall).toHaveBeenCalledTimes(1);
    });

    it('does nothing that needs a loaded request', async () => {
      mockSearchParams = new URLSearchParams({ key: 'secret' });
      const context = renderContext();

      await act(async () => {
        await expect(context.current().createPayment({ amount: 5 })).resolves.toBeUndefined();
        await expect(context.current().cancelPayment()).resolves.toBeUndefined();
        await expect(context.current().fetchTransactionHistory()).resolves.toBeUndefined();
      });

      expect(mockCall).not.toHaveBeenCalled();

      routeCalls({ 'GET paymentLink/history': [] });
      await act(async () => context.current().checkAuthentication('secret'));

      await waitFor(() => expect(context.current().paymentStatus).toBe('NoPayment'));
      expect(callsTo('GET', 'paymentLink/history')).toHaveLength(1);
    });
  });
});
