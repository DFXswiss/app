import {
  ApiError,
  Blockchain,
  PaymentLinkMerchantInfo,
  PaymentLinkPaymentStatus,
  PaymentStandardType,
  usePaymentRoutes,
} from '@dfx.swiss/react';
import {
  createContext,
  type JSX,
  MutableRefObject,
  PropsWithChildren,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useMatch, useSearchParams } from 'react-router-dom';
import { Api } from 'src/config/api';
import { CloseType, useAppHandlingContext } from 'src/contexts/app-handling.context';
import {
  ExtendedPaymentLinkStatus,
  NoPaymentLinkPaymentStatus,
  PaymentLinkPayRequest,
  PaymentLinkPayTerminal,
  PaymentLinkWalletPayment,
  PaymentLinkWalletPaymentState,
  PaymentStandard,
} from 'src/dto/payment-link.dto';
import { usePolling } from 'src/hooks/polling';
import { useSessionStore } from 'src/hooks/session-store.hook';
import { ApiErrorCode, hasApiErrorCode } from 'src/util/api-error';
import { lightningAddressOfLink } from 'src/util/lightning-address-link';
import { Lnurl } from 'src/util/lnurl';
import { InvalidPaymentLink, isDfxPaymentUrl } from 'src/util/payment-link-origin';
import { mapWalletErrorMessage } from 'src/util/pending-wallet-request';
import { hasUserRejectedCode } from 'src/util/user-rejection';
import { fetchJson, url } from 'src/util/utils';
import { useAppParams } from '../hooks/app-params.hook';
import { Timer, useCountdown } from '../hooks/countdown.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { useMetaMask, WalletType } from '../hooks/wallets/metamask.hook';

// The body of `PUT /paymentLink/assign` as the backend requires it (SEC-068): the published
// `AssignPaymentLink` type of @dfx.swiss/react does not carry `uniqueId` yet, so it is added here.
type AssignPaymentLinkBody = Parameters<ReturnType<typeof usePaymentRoutes>['assignPaymentLink']>[0] & {
  uniqueId: string;
};

// the in-app wallet's state of one payment: the API's answer for the wallet, the error of the last wallet check and the
// error of the last payment attempt
interface MetaMaskPayment {
  answer?: PaymentLinkWalletPayment;
  checkError?: string;
  payError?: string;
}

// a transfer the in-app wallet sent for a payment, which the API has not confirmed yet: the query of its report
// (GET lnurlp/tx/<id>), kept in the session store; message: the error of its last report, shown until a reload
interface HeldReport {
  payment: string;
  quote: string;
  method: string;
  tx: string;
  account: string;
  message?: string;
}

// the result of a request to the wallet endpoint; applies: it is the newest request and the page shows a quote
interface WalletResult {
  applies: boolean;
  account?: string;
  answer?: PaymentLinkWalletPayment;
  error?: Error;
}

type AnswerError = Error & { statusCode?: number };

// the body of an answer of the API, or its message (and status) as the error of a refused request
async function fetchAnswer<T>(target: string): Promise<T> {
  const answer = await fetchJson(target);
  if (answer.statusCode)
    throw Object.assign(new Error(answer.message ?? 'Failed to get payment information'), {
      statusCode: answer.statusCode,
    });
  return answer;
}

// the payment states in which a payment ended
const ENDED_PAYMENT_STATUSES: ExtendedPaymentLinkStatus[] = [
  PaymentLinkPaymentStatus.COMPLETED,
  PaymentLinkPaymentStatus.CANCELLED,
  PaymentLinkPaymentStatus.EXPIRED,
];

async function fetchPaymentStandards(): Promise<PaymentStandard[]> {
  const apiUrl = url({
    base: Api.url,
    path: `/${Api.version}/paymentLink/standard`,
  });

  const response = await fetch(apiUrl);
  if (!response.ok) throw new Error(`Failed to fetch payment standards: HTTP ${response.status}`);

  return response.json();
}

interface PaymentLinkInterface {
  error: string | undefined;
  lightningAddress: string | undefined;
  merchant: string | undefined;
  merchantInfo: PaymentLinkMerchantInfo | undefined;
  payRequest: PaymentLinkPayRequest | PaymentLinkPayTerminal | undefined;
  isMerchantMode: boolean;
  showAssets: boolean;
  showMap: boolean;
  timer: Timer;
  paymentLinkApiUrl: MutableRefObject<string>;
  callbackUrl: MutableRefObject<string | undefined>;
  paymentStandards: PaymentStandard[] | undefined;
  paymentIdentifier: string | undefined;
  isLoadingPaymentIdentifier: boolean;
  paymentStatus: ExtendedPaymentLinkStatus;
  isLoadingMetaMask: boolean;
  metaMaskPayment: PaymentLinkWalletPayment | undefined;
  metaMaskError: string | undefined;
  isMetaMaskPaying: boolean;
  isMetaMaskReportHeld: boolean;
  paymentHasQuote: (request?: PaymentLinkPayTerminal | PaymentLinkPayRequest) => request is PaymentLinkPayRequest;
  setPaymentIdentifier: (id: string | undefined) => void;
  setSessionApiUrl: (url?: string) => void;
  fetchPayRequest: (url: string) => Promise<void>;
  fetchPaymentIdentifier: (
    payRequest: PaymentLinkPayTerminal | PaymentLinkPayRequest,
    selectedPaymentMethod?: Blockchain,
    selectedAsset?: string,
  ) => Promise<void>;
  payWithMetaMask: () => Promise<void>;
  reportMetaMaskPaymentAgain: () => Promise<void>;
  assignLink: (uniqueId: string, externalId: string | null | undefined, publicName: string) => Promise<void>;
}

const PaymentLinkContext = createContext<PaymentLinkInterface>(undefined as any);

export function usePaymentLinkContext(): PaymentLinkInterface {
  return useContext(PaymentLinkContext);
}

export function PaymentLinkProvider(props: PropsWithChildren): JSX.Element {
  const { navigate } = useNavigation();
  const { timer, startTimer } = useCountdown();
  const { closeServices } = useAppHandlingContext();
  const { paymentLinkApiUrlStore, paymentLinkReportStore } = useSessionStore();
  const { redirectUri } = useAppParams();
  const { assignPaymentLink, getPaymentMerchantInfo } = usePaymentRoutes();

  const { isInstalled, getWalletType, onWalletChange, requestAccount, requestChainId, sendTransaction } = useMetaMask();

  const { init: initPaymentPolling, stop: stopPaymentPolling } = usePolling();
  const { init: initWaitPolling, stop: stopWaitPolling } = usePolling({ timeInterval: 2000 });

  const [error, setError] = useState<string>();
  const [merchant, setMerchant] = useState<string>();
  const [merchantInfo, setMerchantInfo] = useState<PaymentLinkMerchantInfo>();
  const [showAssets, setShowAssets] = useState<boolean>(false);
  const [showMap, setShowMap] = useState<boolean>(false);
  const [urlParams, setUrlParams] = useSearchParams();
  // A `?lightning=` link of a passkey wallet's own Lightning address (the QR code of its Receive screen), read once per
  // mount like the rest of the URL: the page shows the address and loads no payment link (lightning-address-link.ts).
  // The merchant page keeps its precedence, and /pl/assign (the child route of this provider) handles the link as before;
  // the router itself decides whether it shows that route (useMatch on the router's location), so case, trailing slashes
  // and percent-encoding follow the router.
  const isAssignRoute = !!useMatch('/pl/assign');
  const [lightningAddress] = useState(() =>
    urlParams.get('merchant') || isAssignRoute ? undefined : lightningAddressOfLink(urlParams.get('lightning')),
  );
  const [apiPaymentStandards, setApiPaymentStandards] = useState<Record<string, PaymentStandard>>({});
  const [paymentStandards, setPaymentStandards] = useState<PaymentStandard[]>();
  const [payRequest, setPayRequest] = useState<PaymentLinkPayTerminal | PaymentLinkPayRequest>();
  const [paymentStatus, setPaymentStatus] = useState<ExtendedPaymentLinkStatus>(PaymentLinkPaymentStatus.PENDING);

  const [paymentIdentifier, setPaymentIdentifier] = useState<string>();
  const [isLoadingPaymentIdentifier, setIsLoadingPaymentIdentifier] = useState(false);

  const [isLoadingMetaMask, setIsLoadingMetaMask] = useState(false);
  const [isMetaMaskPaying, setIsMetaMaskPaying] = useState(false);
  // per payment, so an answer or an error that arrives after the page moved on to another payment is not shown for it
  const [metaMaskPayments, setMetaMaskPayments] = useState<Record<string, MetaMaskPayment>>({});
  // The page holds only the wallet's own hash of a sent transfer, from the moment the wallet returns it until the API
  // has it (its report got an answer, or the API answers Sent): only the wallet knows the hash until then. While it is
  // held, also across a reload of the page, the visitor reports the same transfer again instead of paying a second
  // time. The API decides everything else.
  const [heldReport, setHeldReport] = useState<HeldReport | undefined>(readHeldReport);
  const shownPayment = hasQuote(payRequest) ? payRequest.quote.payment : undefined;
  const shownMetaMaskPayment = shownPayment ? metaMaskPayments[shownPayment] : undefined;
  const shownHeldReport = heldReport?.payment === shownPayment ? heldReport : undefined;
  const metaMaskPayment = shownMetaMaskPayment?.answer;
  const metaMaskError = shownHeldReport?.message ?? shownMetaMaskPayment?.payError ?? shownMetaMaskPayment?.checkError;
  // the pay request the page shows now, read when a payment attempt ends
  const shownPayRequest = useRef(payRequest);
  shownPayRequest.current = payRequest;
  // the number of the newest request to the wallet endpoint: only its answer is applied
  const walletRequest = useRef(0);

  // A held hash is dropped when the page shows another payment, or when the payment it shows ended (completed,
  // cancelled, expired); never for an error answer of the pay request or of the wait for the payment.
  useEffect(() => {
    if (shownPayment) dropHeldReport((payment) => payment !== shownPayment);
  }, [shownPayment]);
  useEffect(() => {
    if (ENDED_PAYMENT_STATUSES.includes(paymentStatus)) dropHeldReport(() => true);
  }, [paymentStatus]);

  function readHeldReport(): HeldReport | undefined {
    const stored = paymentLinkReportStore.get();
    try {
      return stored ? JSON.parse(stored) : undefined;
    } catch {
      return undefined;
    }
  }

  function holdReport(held: HeldReport) {
    const { payment, quote, method, tx, account } = held;
    setHeldReport(held);
    paymentLinkReportStore.set(JSON.stringify({ payment, quote, method, tx, account }));
  }

  // drops the held report when `drop` says so for its payment
  function dropHeldReport(drop: (payment: string) => boolean) {
    setHeldReport((held) => (held && drop(held.payment) ? undefined : held));
    const stored = readHeldReport();
    if (stored && drop(stored.payment)) paymentLinkReportStore.remove();
  }

  const sessionApiUrl = useRef<string>(paymentLinkApiUrlStore.get() ?? '');

  const callbackUrl = useRef<string | undefined>(undefined);

  useEffect(() => {
    // the address page offers no payment standard
    if (lightningAddress) return;

    fetchPaymentStandards()
      .then((standards) => {
        const standardsMap = Object.fromEntries(standards.map((standard) => [standard.id, standard]));
        setApiPaymentStandards(standardsMap);
      })
      .catch((error) => console.error('Failed to load payment standards:', error));
  }, []);

  useEffect(() => {
    if (Object.keys(apiPaymentStandards).length > 0 && payRequest) {
      setPaymentStandardSelection(payRequest);
    }
  }, [apiPaymentStandards, payRequest]);

  const setSessionApiUrl = (newUrl?: string) => {
    sessionApiUrl.current = newUrl || '';
    newUrl ? paymentLinkApiUrlStore.set(newUrl) : paymentLinkApiUrlStore.remove();
  };

  // a link or callback outside DFX is neither fetched nor polled, and nothing of it stays stored
  const rejectPaymentLink = () => {
    setSessionApiUrl(undefined);
    stopPaymentPolling();
    stopWaitPolling();
    setPayRequest(undefined);
    setError(InvalidPaymentLink);
  };

  const hasDfxCallback = (request: PaymentLinkPayTerminal | PaymentLinkPayRequest) =>
    !hasQuote(request) || isDfxPaymentUrl(request.callback);

  const isPaymentInvoiceRequest = (params: URLSearchParams) => {
    const routeId = params.get('routeId') || params.get('route') || params.get('r');
    const externalId = params.get('externalId') || params.get('e') || params.get('message') || params.get('m');
    const amount = params.get('amount') || params.get('a');

    return routeId && externalId && amount;
  };

  const merchantUrlParam = urlParams.get('merchant');

  // Handle URL parameters
  useEffect(() => {
    const lightningUrlParam = urlParams.get('lightning');
    const showAssets = urlParams.has('showAssets');
    const showMap = urlParams.has('showMap');

    setShowAssets(showAssets);
    setShowMap(showMap);

    if (showAssets || showMap) {
      const newParams = new URLSearchParams(urlParams);
      newParams.delete('showAssets');
      newParams.delete('showMap');
      setUrlParams(newParams);
    }

    if (merchantUrlParam) {
      // the merchant page has no payment, so no stored payment URL is reused from here
      setSessionApiUrl(undefined);
      return;
    }

    // The address page sends no request (also none to the address domain), writes nothing to the session store and
    // does not show a payment link kept there instead of the address.
    if (lightningAddress) return;

    let apiUrl: string | undefined = sessionApiUrl.current;
    if (lightningUrlParam) {
      apiUrl = Lnurl.decode(lightningUrlParam);
    } else if (isPaymentInvoiceRequest(urlParams)) {
      apiUrl = url({
        base: Api.url,
        path: `/${Api.version}/paymentLink/payment`,
        params: urlParams,
      });
      setUrlParams(new URLSearchParams());
    }

    setSessionApiUrl(apiUrl);

    if (sessionApiUrl.current) {
      fetchPayRequest(sessionApiUrl.current);
    } else {
      navigate('/', { replace: true });
    }

    return () => {
      setSessionApiUrl(undefined);
      stopPaymentPolling();
      stopWaitPolling();
    };
  }, []);

  // Merchant page, reloaded when the merchant route in the URL changes. A provider opened for a
  // payment keeps it: it reads its URL once per mount and is not built to switch to a merchant.
  useEffect(() => {
    if (!merchantUrlParam || sessionApiUrl.current) return;

    // an answer for a route the URL no longer shows is dropped
    let isCurrent = true;
    setMerchant(merchantUrlParam);
    setMerchantInfo(undefined);
    setError(undefined);

    getPaymentMerchantInfo(merchantUrlParam)
      .then((info) => isCurrent && setMerchantInfo(info))
      .catch((e: ApiError) => isCurrent && setError(e.message || 'Unknown Error'));

    return () => {
      isCurrent = false;
    };
  }, [merchantUrlParam]);

  // MetaMask in-app browser
  useEffect(() => {
    if (!hasQuote(payRequest) || !isInstalled() || getWalletType() !== WalletType.IN_APP_BROWSER) return;

    loadMetaMaskPayment(payRequest);
    // after a switch of the wallet the new check decides what is shown, not the error of an earlier tap
    return onWalletChange(() => {
      updateMetaMaskPayment(payRequest.quote.payment, { payError: undefined });
      loadMetaMaskPayment(payRequest);
    });
  }, [payRequest, isInstalled, getWalletType]);

  async function fetchPayRequest(url: string): Promise<void> {
    setError(undefined);

    // also guards the URL restored from the session store and every reload of it
    if (!isDfxPaymentUrl(url)) return rejectPaymentLink();

    try {
      const urlObj = new URL(url);
      urlObj.searchParams.set('timeout', '0');
      const payRequest = await fetchJson<PaymentLinkPayRequest>(urlObj);
      if (!hasDfxCallback(payRequest)) return rejectPaymentLink();

      if (hasApiErrorCode(payRequest, ApiErrorCode.PAYMENT_LINK_NOT_ASSIGNED)) {
        setPayRequest(payRequest);
        navigate('/pl/assign');
        return;
      }

      const status = getStatusFromPayRequest(payRequest);

      setPayRequest(payRequest);
      setPaymentStatus(status);

      if (status === PaymentLinkPaymentStatus.PENDING) {
        return waitPayment(payRequest);
      }

      urlObj.searchParams.set('timeout', '10');
      initPaymentPolling(urlObj, (response) => {
        if (!hasDfxCallback(response)) return rejectPaymentLink();
        setPayRequest(response);

        const status = getStatusFromPayRequest(response);
        setPaymentStatus(status);

        switch (status) {
          case PaymentLinkPaymentStatus.PENDING:
            stopPaymentPolling();
            waitPayment(response);
            break;
          case PaymentLinkPaymentStatus.COMPLETED:
            stopPaymentPolling();
            break;
        }
      });
    } catch (error: any) {
      setError(error.message ?? 'Unknown Error');
    }
  }

  function setPaymentStandardSelection(data: PaymentLinkPayRequest | PaymentLinkPayTerminal) {
    if (!hasQuote(data) || paymentStandards) return;

    const possibleStandards: PaymentStandard[] = data.possibleStandards.flatMap((type: PaymentStandardType) => {
      const paymentStandard = apiPaymentStandards[type];

      if (!paymentStandard) return [];

      if (type !== PaymentStandardType.PAY_TO_ADDRESS) {
        return paymentStandard;
      } else {
        return data.transferAmounts
          .filter((ta) => ta.method !== 'Lightning')
          .filter((ta) => ta.available !== false)
          .map((ta) => {
            return {
              ...paymentStandard,
              blockchain: ta.method as Blockchain,
            };
          });
      }
    });

    setPaymentStandards(possibleStandards);
  }

  async function waitPayment(paymentRequest: PaymentLinkPayRequest) {
    setPaymentStatus(PaymentLinkPaymentStatus.PENDING);
    startTimer(new Date(paymentRequest.quote.expiration));

    const lnurlpUrl = url({
      base: Api.url,
      path: `${Api.version}/lnurlp/wait/${paymentRequest.quote.payment}`,
    });

    initWaitPolling(lnurlpUrl, (response) => {
      // The wait endpoint caps how long it blocks and answers 408 while the payment is
      // still pending. That is not a result — keep the poll running, otherwise the
      // payment would never be picked up (init() ignores a repeat call for the same URL).
      if (response.statusCode === 408) return;

      stopWaitPolling();

      if (response.status === PaymentLinkPaymentStatus.COMPLETED && redirectUri) {
        setPaymentStatus(PaymentLinkPaymentStatus.COMPLETED);
        closeServices({ type: CloseType.PAYMENT }, false);
      } else if (response.status) {
        setPaymentStatus(response.status);
        setTimeout(() => fetchPayRequest(sessionApiUrl.current), 3 * 1000);
      } else {
        fetchPayRequest(sessionApiUrl.current);
      }
    });
  }

  function hasQuote(request?: PaymentLinkPayTerminal | PaymentLinkPayRequest): request is PaymentLinkPayRequest {
    return !!request && 'quote' in request;
  }

  const getStatusFromPayRequest = (payRequest: PaymentLinkPayRequest | PaymentLinkPayTerminal) => {
    if (hasQuote(payRequest)) {
      return PaymentLinkPaymentStatus.PENDING;
    } else if (payRequest.message?.toLowerCase().includes('payment complete')) {
      return PaymentLinkPaymentStatus.COMPLETED;
    } else {
      return NoPaymentLinkPaymentStatus.NO_PAYMENT;
    }
  };

  async function invokeCallback(_callbackUrl: string): Promise<string | undefined> {
    if (!isDfxPaymentUrl(_callbackUrl)) {
      rejectPaymentLink();
      return;
    }
    if (callbackUrl.current === _callbackUrl) return;
    callbackUrl.current = _callbackUrl;

    setIsLoadingPaymentIdentifier(true);
    setPaymentIdentifier(undefined);
    return fetchJson(_callbackUrl)
      .then((response) => {
        if (response && response.statusCode !== 409 && _callbackUrl === callbackUrl.current) {
          const identifier = response.uri ?? response.pr;
          setPaymentIdentifier(identifier);
          return identifier;
        }
      })
      .catch((error) => {
        setError(error.message);
        setPaymentIdentifier(undefined);
      })
      .finally(() => setIsLoadingPaymentIdentifier(false));
  }

  async function fetchPaymentIdentifier(
    payRequest: PaymentLinkPayTerminal | PaymentLinkPayRequest,
    selectedPaymentMethod?: Blockchain,
    selectedAsset?: string,
  ): Promise<void> {
    if (!hasQuote(payRequest)) return;

    switch (payRequest.standard) {
      case PaymentStandardType.OPEN_CRYPTO_PAY:
        callbackUrl.current = payRequest.callback;
        setPaymentIdentifier(Lnurl.prependLnurl(Lnurl.encode(simplifyPaymentLinkUrl(sessionApiUrl.current))));
        break;
      case PaymentStandardType.LIGHTNING_BOLT11:
        invokeCallback(
          url({
            base: payRequest.callback,
            params: new URLSearchParams({ quote: payRequest.quote.id, amount: payRequest.minSendable.toString() }),
          }),
        );
        break;
      case PaymentStandardType.PAY_TO_ADDRESS:
        if (!selectedPaymentMethod || !selectedAsset) return;

        invokeCallback(
          url({
            base: payRequest.callback,
            params: new URLSearchParams({
              quote: payRequest.quote.id,
              method: selectedPaymentMethod,
              asset: selectedAsset,
            }),
          }),
        );
        break;
    }
  }

  function simplifyPaymentLinkUrl(url: string): string {
    const replacementMap: { [key: string]: string } = {
      [`/${Api.version}/paymentLink/payment`]: `/${Api.version}/plp`,
      routeId: 'r',
      externalId: 'e',
      message: 'm',
      amount: 'a',
      currency: 'c',
      expiryDate: 'd',
    };

    const urlObj = new URL(url);
    const newPath = replacementMap[urlObj.pathname] || urlObj.pathname;
    const newParams = new URLSearchParams();
    urlObj.searchParams.forEach((value, key) => {
      const shortKey = replacementMap[key] || key;
      newParams.append(shortKey, value);
    });

    return `${urlObj.origin}${newPath}?${newParams.toString()}`;
  }

  // --- META MASK IN-APP BROWSER --- //
  function updateMetaMaskPayment(payment: string, update: MetaMaskPayment) {
    setMetaMaskPayments((payments) => ({ ...payments, [payment]: { ...payments[payment], ...update } }));
  }

  // asks the API how the wallet pays the quote; with send, the API activates the quote and builds the transaction
  async function requestWalletPayment(payRequest: PaymentLinkPayRequest, send?: boolean) {
    const account = await requestAccount();
    if (!account) throw new Error('Failed to get account');
    const chain = await requestChainId();

    const params = new URLSearchParams({ quote: payRequest.quote.id, account, chain: chain.toString() });
    if (send) params.set('send', 'true');
    const answer = await fetchAnswer<PaymentLinkWalletPayment>(
      url({ base: payRequest.callback.replace('/cb/', '/wallet/'), params }),
    );

    return { account, answer };
  }

  // every request to the wallet endpoint gets a number: only the newest one applies its answer, and only its answer ends
  // the loading state; every new quote the page shows starts a request, so the newest one is for that quote, and an
  // answer that arrives once the page shows no quote any more is dropped
  async function askWallet(payRequest: PaymentLinkPayRequest, send?: boolean): Promise<WalletResult> {
    const request = ++walletRequest.current;
    const result: Omit<WalletResult, 'applies'> = await requestWalletPayment(payRequest, send).catch(
      (error: Error) => ({ error }),
    );

    const isNewest = request === walletRequest.current;
    if (isNewest) setIsLoadingMetaMask(false);
    const shown = shownPayRequest.current;
    return { ...result, applies: isNewest && hasQuote(shown) };
  }

  async function loadMetaMaskPayment(payRequest: PaymentLinkPayRequest): Promise<PaymentLinkWalletPayment | undefined> {
    setIsLoadingMetaMask(true);

    const { applies, answer, error } = await askWallet(payRequest);
    if (applies)
      updateMetaMaskPayment(
        payRequest.quote.payment,
        error
          ? { answer: undefined, checkError: mapWalletErrorMessage(error.message) }
          : { answer, checkError: undefined },
      );
    // the API has the transfer: its hash is no longer held
    if (answer?.state === PaymentLinkWalletPaymentState.SENT)
      dropHeldReport((payment) => payment === payRequest.quote.payment);

    return answer;
  }

  // Reports the sent transfer, then asks the API for its answer for the wallet and shows it. Once the API answered the
  // report (200, 400, 404, ...) the page holds the hash no more: the API has it and decides. The report's error, if
  // any, shows only with an answer that is not Sent (Pay for Payable): a 404 alone is no reason for Pay, the report of
  // a quote that expired while the wallet sent answers 404 although the API recorded it. When the wallet check fails
  // after an answered report, its error shows without Pay, and the next check decides. Only a report that got no
  // answer of the API (a network error, 429 or 5xx) keeps the hash held until the API answers Sent.
  async function reportAndCheck(callback: string, held: HeldReport) {
    const { payment, quote, method, tx, account } = held;
    const failure = await fetchAnswer(
      url({ base: callback.replace('/cb', '/tx'), params: new URLSearchParams({ quote, method, tx, account }) }),
    ).then(
      () => undefined,
      (e: AnswerError) => e,
    );
    const statusCode = failure?.statusCode;
    const isUnanswered = !!failure && (!statusCode || statusCode === 429 || statusCode >= 500);
    if (!isUnanswered) dropHeldReport((heldPayment) => heldPayment === payment);

    const shown = shownPayRequest.current;
    if (!hasQuote(shown)) return;
    const answer = await loadMetaMaskPayment(shown);
    if (shown.quote.payment !== payment || answer?.state === PaymentLinkWalletPaymentState.SENT) return;

    // the API did not get the report: the hash stays held, with the report's error
    if (isUnanswered) holdReport({ ...held, message: (failure as AnswerError).message });
    else if (failure && answer) updateMetaMaskPayment(payment, { payError: failure.message });
  }

  async function payWithMetaMask() {
    // no second transfer while the report of a sent one did not reach the API
    if (!hasQuote(payRequest) || shownHeldReport) return;

    const payment = payRequest.quote.payment;
    updateMetaMaskPayment(payment, { payError: undefined });
    setIsMetaMaskPaying(true);

    try {
      const { applies, account, answer, error } = await askWallet(payRequest, true);
      if (error) throw error;

      const tapAnswer = answer as PaymentLinkWalletPayment;
      if (tapAnswer.state !== PaymentLinkWalletPaymentState.PAYABLE) {
        if (applies) updateMetaMaskPayment(payment, { answer: tapAnswer });
        return;
      }
      if (!tapAnswer.transaction) throw new Error('Failed to get payment information');

      const tx = await sendTransaction(tapAnswer.transaction);

      // held before it is reported, so a reload while the report is on its way offers no second payment
      const held = {
        payment,
        quote: payRequest.quote.id,
        method: tapAnswer.blockchain as string,
        tx,
        account: account as string,
      };
      const shown = shownPayRequest.current;
      if (hasQuote(shown) && shown.quote.payment === payment) holdReport(held);
      await reportAndCheck(payRequest.callback, held);
    } catch (e) {
      // a transfer the visitor cancelled in the wallet ends without an error and without a report
      if (!hasUserRejectedCode(e))
        updateMetaMaskPayment(payment, { payError: mapWalletErrorMessage((e as Error).message) });
    } finally {
      setIsMetaMaskPaying(false);
    }
  }

  // reports the held transfer again (also after a reload): the same quote, method, hash and account
  async function reportMetaMaskPaymentAgain() {
    if (!shownHeldReport) return;

    setIsMetaMaskPaying(true);
    await reportAndCheck((payRequest as PaymentLinkPayRequest).callback, shownHeldReport);
    setIsMetaMaskPaying(false);
  }

  // The backend authenticates the anonymous assignment by the blank's random uniqueId (the `id` of the
  // "not assigned" answer, taken from its QR code); the externalId only narrows the lookup. That answer
  // carries `"externalId": null` for a blank without one, and the query builder drops only `undefined`,
  // so a null is sent as no narrowing instead of `externalLinkId=null`.
  async function assignLink(
    uniqueId: string,
    externalId: string | null | undefined,
    publicName: string,
  ): Promise<void> {
    const body: AssignPaymentLinkBody = { uniqueId, publicName };
    await assignPaymentLink(body, undefined, externalId ?? undefined);
    await fetchPayRequest(sessionApiUrl.current);
  }

  const context = useMemo(
    () => ({
      error,
      lightningAddress,
      merchant,
      merchantInfo,
      payRequest,
      isMerchantMode: !!merchant,
      showAssets,
      showMap,
      timer,
      paymentLinkApiUrl: sessionApiUrl,
      callbackUrl,
      paymentStandards,
      paymentIdentifier,
      isLoadingPaymentIdentifier,
      paymentStatus,
      isLoadingMetaMask,
      metaMaskPayment,
      metaMaskError,
      isMetaMaskPaying,
      isMetaMaskReportHeld: !!shownHeldReport,
      paymentHasQuote: hasQuote,
      setPaymentIdentifier,
      setSessionApiUrl,
      fetchPayRequest,
      fetchPaymentIdentifier,
      payWithMetaMask,
      reportMetaMaskPaymentAgain,
      assignLink,
    }),
    [
      error,
      lightningAddress,
      merchant,
      merchantInfo,
      payRequest,
      timer,
      paymentStandards,
      paymentIdentifier,
      isLoadingPaymentIdentifier,
      paymentStatus,
      isLoadingMetaMask,
      metaMaskPayment,
      metaMaskError,
      isMetaMaskPaying,
      shownHeldReport,
      showAssets,
      showMap,
    ],
  );

  return <PaymentLinkContext.Provider value={context}>{props.children}</PaymentLinkContext.Provider>;
}
