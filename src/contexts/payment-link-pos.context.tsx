import {
  ApiError,
  PaymentLink,
  PaymentLinkHistory,
  PaymentLinkPayment,
  PaymentLinkPaymentStatus,
  PaymentLinkPayRequest,
  useApi,
  usePaymentRoutes,
} from '@dfx.swiss/react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type JSX } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ExtendedPaymentLinkStatus, NoPaymentLinkPaymentStatus } from 'src/dto/payment-link.dto';
import { Lnurl } from 'src/util/lnurl';
import { InvalidPaymentLink, isDfxPaymentUrl } from 'src/util/payment-link-origin';
import { fetchJson, url } from 'src/util/utils';

interface PaymentPosContextType {
  isLoading: boolean;
  isAuthenticated: boolean;
  paymentStatus: ExtendedPaymentLinkStatus | undefined;
  payRequest: PaymentLinkPayRequest | undefined;
  paymentLinkApiUrl: string | undefined;
  posUrl: string | undefined;
  error: string | undefined;
  fetchTransactionHistory: () => Promise<PaymentLinkHistory | undefined>;
  createPayment: (data: { amount: number }) => Promise<void>;
  cancelPayment: () => Promise<unknown>;
  checkAuthentication: (key: string) => Promise<any>;
}

export const PaymentPosContext = createContext<PaymentPosContextType>(undefined as any);

export function usePaymentPosContext() {
  return useContext(PaymentPosContext);
}

export default function PaymentLinkPosContext({ children }: { children: React.ReactNode }): JSX.Element {
  const { call } = useApi();
  const { getPaymentLinkHistory, waitForPaymentLinkPayment } = usePaymentRoutes();

  const [payRequest, setPayRequest] = useState<PaymentLinkPayRequest>();
  const [paymentStatus, setPaymentStatus] = useState<ExtendedPaymentLinkStatus>();
  const [apiUrl, setApiUrl] = useState<string>();
  const [urlParams] = useSearchParams();
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [error, setError] = useState<string>();
  const [isLoading, setIsLoading] = useState(true);

  const lightning = urlParams.get('lightning') ?? undefined;
  const key = urlParams.get('key') ?? '';

  // the number of the newest wait: a newer wait and the end of the page end every older one
  const waitRun = useRef(0);
  const waitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const endWait = () => {
    waitRun.current += 1;
    clearTimeout(waitTimer.current);
  };

  useEffect(() => endWait, []);

  const fetchPayRequest = async (url: string) => {
    const api = new URL(url);
    api.searchParams.set('timeout', '0');
    const response = await fetchJson(api.toString());
    setPayRequest(response);

    const newStatus = [400, 404].includes(response.statusCode)
      ? NoPaymentLinkPaymentStatus.NO_PAYMENT
      : PaymentLinkPaymentStatus.PENDING;
    setPaymentStatus(newStatus);
  };

  const unauthorizedResponse = (e: ApiError) => {
    if (e.statusCode === 401) setIsAuthenticated(false);
    throw e;
  };

  const checkIsPendingPayment = async () => {
    if (!key || !payRequest) return;

    const history = await getPaymentLinkHistory({
      externalLinkId: payRequest.externalId,
      status: [PaymentLinkPaymentStatus.PENDING],
      key,
    });

    return history?.[0]?.payments[0] ? payRequest.externalId : undefined;
  };

  // The API holds the wait for a limited time only and then answers with the state on hand, so `Pending` means "ask
  // again", as an error does. Both ask again after a pause, so an answer that comes back at once is no tight loop. A 401
  // signs out and ends the wait: the same key would only be refused again. An ended wait does nothing more, whatever
  // its open request answers.
  const fetchWait = async (): Promise<void> => {
    endWait();
    const run = waitRun.current;
    const isEnded = (): boolean => run !== waitRun.current;
    let isWaiting: boolean;

    try {
      const status = await fetchWaitStatus(isEnded);
      if (isEnded()) return;

      setPaymentStatus(status);
      isWaiting = status === PaymentLinkPaymentStatus.PENDING;
    } catch (e) {
      if (isEnded()) return;

      isWaiting = (e as ApiError).statusCode !== 401;
      if (!isWaiting) setIsAuthenticated(false);
    }

    if (isWaiting) waitTimer.current = setTimeout(fetchWait, 2 * 1000);
  };

  // Answers undefined when the wait ended meanwhile: it then asks for no payment any more.
  const fetchWaitStatus = async (isEnded: () => boolean): Promise<ExtendedPaymentLinkStatus | undefined> => {
    const externalLinkId = await checkIsPendingPayment();
    if (isEnded()) return undefined;
    if (!externalLinkId) return NoPaymentLinkPaymentStatus.NO_PAYMENT;

    // the API answers the wait with the link and the payment it waited for
    const { payment } = await waitForPaymentLinkPayment({ externalLinkId, key });

    return (payment as PaymentLinkPayment).status;
  };

  // Creating and cancelling a payment with an access key: the SDK sends no `key` for these two yet.
  const createPayment = useCallback(
    async (data: { amount: number }) => {
      if (!key || !payRequest) return;

      const params = new URLSearchParams({
        externalLinkId: payRequest.externalId as string,
        key: key,
      });

      return call<PaymentLink>({
        url: `paymentLink/payment?${params.toString()}`,
        method: 'POST',
        data: {
          amount: +data.amount,
          externalId: Math.random().toString(36).substring(2, 15),
        },
      })
        .then(() => {
          fetchPayRequest(apiUrl as string);
          fetchWait();
        })
        .catch(unauthorizedResponse);
    },
    [apiUrl, key, payRequest, call, fetchPayRequest, fetchWait],
  );

  const cancelPayment = async () => {
    if (!key || !payRequest) return;

    const params = new URLSearchParams({
      externalLinkId: payRequest.externalId as string,
      key: key,
    });

    return call({
      url: `paymentLink/payment?${params.toString()}`,
      method: 'DELETE',
    })
      .then(() => fetchPayRequest(apiUrl as string))
      .catch(unauthorizedResponse);
  };

  const fetchTransactionHistory = useCallback(async () => {
    if (!key || !payRequest) return;

    return getPaymentLinkHistory({
      externalLinkId: payRequest.externalId,
      status: [
        PaymentLinkPaymentStatus.PENDING,
        PaymentLinkPaymentStatus.COMPLETED,
        PaymentLinkPaymentStatus.CANCELLED,
        PaymentLinkPaymentStatus.EXPIRED,
      ],
      key,
    })
      .then((response) => {
        if (!response?.length) return undefined;

        return {
          ...response[0],
          payments: response[0].payments.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
        };
      })
      .catch(unauthorizedResponse);
  }, [key, payRequest, getPaymentLinkHistory]);

  const checkAuthentication = useCallback(
    async (key: string) => {
      return getPaymentLinkHistory({ externalLinkId: payRequest?.externalId, key }).then(() => {
        setIsAuthenticated(true);
      });
    },
    [payRequest],
  );

  // Initialization
  useEffect(() => {
    if (!lightning) return;
    const decodedUrl = Lnurl.decode(lightning);
    // every later load and the QR code use this address, so only a DFX one is kept
    if (!decodedUrl || !isDfxPaymentUrl(decodedUrl)) return setError(InvalidPaymentLink);

    fetchPayRequest(decodedUrl).catch((e) => setError(e.message ?? 'Unknown Error'));
    setApiUrl(decodedUrl);
  }, [lightning]);

  // To track authentication status
  useEffect(() => {
    if (isAuthenticated || !payRequest || !apiUrl) return;

    if (!key) {
      setIsLoading(false);
      return;
    }

    checkAuthentication(key)
      .then(() => setIsAuthenticated(true))
      .catch(() => setIsAuthenticated(false))
      .finally(() => setIsLoading(false));
  }, [checkAuthentication]);

  // To track payment status
  useEffect(() => {
    if (isAuthenticated) fetchWait();
  }, [isAuthenticated]);

  return (
    <PaymentPosContext.Provider
      value={{
        isLoading,
        isAuthenticated,
        paymentStatus,
        payRequest: payRequest as PaymentLinkPayRequest,
        paymentLinkApiUrl: apiUrl,
        posUrl: lightning && key ? url({ path: 'pl/pos', params: new URLSearchParams({ lightning, key }) }) : undefined,
        error,
        fetchTransactionHistory,
        createPayment,
        cancelPayment,
        checkAuthentication,
      }}
    >
      {children}
    </PaymentPosContext.Provider>
  );
}
