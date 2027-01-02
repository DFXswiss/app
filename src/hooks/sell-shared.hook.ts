import {
  ApiError,
  Asset,
  AssetCategory,
  BankAccount,
  Blockchain,
  Fiat,
  Sell,
  SellPaymentInfo,
  TransactionError,
  useAuthContext,
  useBankAccount,
  useBankAccountContext,
  useFiat,
  useSell,
} from '@dfx.swiss/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSubmittedPayment } from '../components/home/wallet/passkey-payment-status';
import {
  dropKeptSellPayment,
  getOpenPasskey,
  keepSellPayment,
  keptSellPayment,
} from '../components/home/wallet/passkey-session';
import { isEvmAsset } from '../components/home/wallet-trade-kit/evm-trade';
import {
  endedNote,
  keptPaymentTxid,
  paymentAlreadyOut,
  paymentCause,
  paymentFailure,
  prepareEnded,
  submitFailureCode,
} from '../components/home/wallet/passkey-submit';
import { CloseType, useAppHandlingContext } from '../contexts/app-handling.context';
import { AssetBalance } from '../contexts/balance.context';
import { useSettingsContext } from '../contexts/settings.context';
import { useWalletContext, WalletType } from '../contexts/wallet.context';
import {
  compareSale,
  type SaleAnswer,
  type SaleAsked,
  salePrepareEnded,
  SELL_FAILED_MANUAL,
  type ShownSale,
  shownSale,
  WALLET_SELL_FAILED,
} from '../util/sell-failure';
import { preparedAgainText, useReviewedPayment } from './reviewed-payment.hook';
import { useTxHelper } from './tx-helper.hook';
import { isWalletChoiceRequiredError, WALLET_CHOICE_REQUIRED } from './wallets/injected-provider';

// The logic of a sell that the app's sell form (src/screens/sell.screen.tsx, also in the wallet mode of /wallet/sell)
// and the passkey wallet's own two-step sale (src/components/home/wallet-sell/, switch walletSellFlow) share: the lists
// of the form, the quote with its exact price, what a quote answer means, the balance check and the payment from the
// wallet. Each screen keeps only how it shows them.

// The texts of a failed payment, shared with /sell-info (src/util/sell-failure.ts).
export { SELL_FAILED_MANUAL, WALLET_SELL_FAILED };

// The text of the wallet's sell page when the DFX API sells no asset of the wallet's chain, instead of an empty form.
export const WALLET_SELL_UNAVAILABLE = 'Selling from this wallet is not available yet.';

// Shown instead of the form when its bank accounts or currencies could not be loaded, with Try again.
export const SELL_FORM_LOAD_FAILED = 'The sell form could not be loaded. Please try again.';

// A signed wallet payment whose submit failed, with the order it pays and its IBAN (see resubmitKept).
export interface KeptSellPayment {
  failure: unknown;
  paymentInfo: Sell;
  iban?: string;
}

// The amount a sell starts with for an asset.
export function defaultSellAmount(asset: Pick<Asset, 'name'>): string {
  return asset.name === 'BTC' ? '0.001' : asset.name === 'ETH' ? '0.1' : '300';
}

// The assets of `assets` within the asset filter of the link (all of them without one).
export function filterSellAssets(
  assets: Asset[],
  filter: string | undefined,
  isSameAsset: (asset: Asset, name: string) => boolean,
): Asset[] {
  if (!filter) return assets;
  const allowedAssets = filter.split(',');
  return assets.filter((a) => allowedAssets.some((f) => isSameAsset(a, f)));
}

// The assets a sell offers on the blockchains: sellable, public (or the asked one), within the link's asset filter.
export function offeredSellAssets(
  getAssets: (blockchains: Blockchain[], filter: { sellable: boolean; comingSoon: boolean }) => Asset[],
  blockchains: Blockchain[],
  assetIn: string | undefined,
  filter: string | undefined,
  isSameAsset: (asset: Asset, name: string) => boolean,
): Asset[] {
  const blockchainAssets = getAssets(blockchains, { sellable: true, comingSoon: false }).filter(
    (a) => a.category === AssetCategory.PUBLIC || a.name === assetIn,
  );
  return filterSellAssets(blockchainAssets, filter, isSameAsset);
}

// The balance of an asset in the paying wallet's balances. Only a balance answer that names the asset is a balance: a
// missing one is no balance of 0.
export function sellBalance(balances: AssetBalance[] | undefined, asset: Pick<Asset, 'id'>): number | undefined {
  return balances?.find((b) => b.asset.id === asset.id)?.amount;
}

// Whether a quote asks more than the paying wallet holds. The check leaves out the network fee, which only wallet-api
// knows when it prepares the payment: an amount that fits the balance but not with the fee is refused by wallet-api.
// Declared deviation from "Where the logic lives" (owner's order for app#2017), until wallet-api answers the amount a
// payment can send.
export function exceedsSellBalance(sell: Sell, balances: AssetBalance[] | undefined, walletPays: boolean): boolean {
  const balance = sellBalance(balances, sell.asset);
  return walletPays && balance !== undefined && sell.amount > balance;
}

// What a quote answer itself says stands before the sell: the amount is out of the limits, or verification, data, a
// limit or a restriction (the KYC path).
export type SellQuoteProblem =
  | { kind: 'amount'; error: TransactionError.AMOUNT_TOO_LOW | TransactionError.AMOUNT_TOO_HIGH; limit: number }
  | { kind: 'kyc'; error: TransactionError };

export function sellQuoteProblem(sell: Sell): SellQuoteProblem | undefined {
  switch (sell.error) {
    case TransactionError.AMOUNT_TOO_LOW:
      return { kind: 'amount', error: sell.error, limit: sell.minVolume };

    case TransactionError.AMOUNT_TOO_HIGH:
      return { kind: 'amount', error: sell.error, limit: sell.maxVolume };

    case TransactionError.LIMIT_EXCEEDED:
    case TransactionError.KYC_REQUIRED:
    case TransactionError.KYC_DATA_REQUIRED:
    case TransactionError.KYC_REQUIRED_INSTANT:
    case TransactionError.BANK_TRANSACTION_MISSING:
    case TransactionError.BANK_TRANSACTION_OR_VIDEO_MISSING:
    case TransactionError.VIDEO_IDENT_REQUIRED:
    case TransactionError.NATIONALITY_NOT_ALLOWED:
    case TransactionError.IBAN_CURRENCY_MISMATCH:
    case TransactionError.PAYMENT_METHOD_NOT_ALLOWED:
    case TransactionError.TRADING_NOT_ALLOWED:
    case TransactionError.RECOMMENDATION_REQUIRED:
    case TransactionError.EMAIL_REQUIRED:
    case TransactionError.TAX_RESIDENCE_REQUIRED:
      return { kind: 'kyc', error: sell.error };
  }
  return undefined;
}

// What a refused quote request means. PUT /v1/sell/paymentInfos sends no coded KYC or ident-data rejection: its KYC
// limits come in the quote's error field (sellQuoteProblem), so every refusal is DFX's message, except a refused login
// (`expired`: a retry would resend the same request, so the customer signs in again). `unreachable`: DFX gave no answer
// or a server fault.
export type SellQuoteFailure = { kind: 'expired' } | { kind: 'error'; message: string; unreachable: boolean };

export function sellQuoteFailure(error: ApiError): SellQuoteFailure {
  if (error.statusCode === 401) return { kind: 'expired' };
  return {
    kind: 'error',
    message: error.message ?? 'Unknown error',
    unreachable: error.statusCode === undefined || error.statusCode >= 500,
  };
}

// The quote of a sell: the plain quote first, then its exact price. `plain` sees the plain quote and says whether the
// exact price is asked for (not when the request is no longer current, or when the quote is held as information, for
// example above the paying wallet's balance). Resolves to the exact quote, or undefined when none was asked for.
export function receiveSellQuote(
  receiveFor: (info: SellPaymentInfo) => Promise<Sell>,
  data: SellPaymentInfo,
  plain: (sell: Sell | undefined) => boolean,
): Promise<Sell | undefined> {
  return receiveFor(data).then((sell) => (plain(sell) ? receiveFor({ ...data, exactPrice: true }) : undefined));
}

// The bank accounts the screen loaded itself, with the DFX account they belong to.
interface OwnBankAccounts {
  account: number | undefined;
  list: BankAccount[];
}

export interface SellLists {
  // The bank accounts of the signed-in DFX account; undefined while they load (or failed).
  bankAccounts?: BankAccount[];
  // The currencies a sell pays out in; undefined while they load (or failed).
  sellableCurrencies?: Fiat[];
  // A list could not be loaded: the screen says so with Try again (reload).
  formLoadFailed: boolean;
  // Whether the screen offers the accounts it loaded itself rather than the app-wide ones.
  usesOwnAccounts: boolean;
  reload: () => void;
  // An account added on the page (or confirmed from a link) joins the list the screen loaded itself.
  addAccount: (account: BankAccount) => void;
}

// The bank accounts and currencies of a sell. The app-wide bank accounts (BankAccountContext) load only when a DFX
// session starts, keep a failed load silent and stay as they are when a sign-in replaces an open session of another DFX
// account, as the passkey wallet's own DFX sign-in does. The app-wide currencies (FiatContext) load once when the app
// starts and keep a failure silent too. So the wallet's page (`ownAccounts`), and every page after Try again, loads the
// bank accounts of the signed-in DFX account itself, and the screen loads the currencies itself when the app has none.
export function useSellLists(ownAccounts: boolean): SellLists {
  const { session, isLoggedIn } = useAuthContext();
  const { bankAccounts: contextBankAccounts, error: contextBankAccountsError } = useBankAccountContext();
  const { getAccounts } = useBankAccount();
  const { getCurrencies } = useFiat();
  const { currencies: contextCurrencies } = useSell();
  const customerIdentity = typeof session?.account === 'number' ? session.account : undefined;

  const [loadRound, setLoadRound] = useState(0);
  const [own, setOwn] = useState<OwnBankAccounts>();
  const [ownCurrencies, setOwnCurrencies] = useState<Fiat[]>();
  const [accountsLoadFailed, setAccountsLoadFailed] = useState(false);
  const [currenciesLoadFailed, setCurrenciesLoadFailed] = useState(false);
  const usesOwnAccounts = ownAccounts || loadRound > 0;
  const bankAccounts = usesOwnAccounts
    ? own?.account === customerIdentity
      ? own?.list
      : undefined
    : contextBankAccounts;
  const currencies = contextCurrencies ?? ownCurrencies;
  const sellableCurrencies = useMemo(() => currencies?.filter((c) => c.sellable), [currencies]);
  const formLoadFailed =
    (currenciesLoadFailed && currencies === undefined) ||
    (bankAccounts === undefined &&
      (accountsLoadFailed || (!usesOwnAccounts && contextBankAccountsError !== undefined)));

  useEffect(() => {
    if (!usesOwnAccounts || !isLoggedIn) return;
    let isCurrent = true;
    const account = customerIdentity;
    setAccountsLoadFailed(false);
    getAccounts()
      .then((list) => {
        if (isCurrent) setOwn({ account, list: list.filter((a) => a.active) });
      })
      .catch(() => {
        if (isCurrent) setAccountsLoadFailed(true);
      });
    return () => {
      isCurrent = false;
    };
  }, [usesOwnAccounts, isLoggedIn, customerIdentity, loadRound]);

  useEffect(() => {
    if (contextCurrencies || ownCurrencies) return;
    let isCurrent = true;
    setCurrenciesLoadFailed(false);
    getCurrencies()
      .then((list) => {
        if (isCurrent) setOwnCurrencies(list);
      })
      .catch(() => {
        if (isCurrent) setCurrenciesLoadFailed(true);
      });
    return () => {
      isCurrent = false;
    };
  }, [loadRound]);

  return {
    bankAccounts,
    sellableCurrencies,
    formLoadFailed,
    usesOwnAccounts,
    reload: () => setLoadRound((round) => round + 1),
    addAccount: (account) =>
      setOwn((current) =>
        current && !current.list.some((a) => a.id === account.id)
          ? { ...current, list: [...current.list, account] }
          : current,
      ),
  };
}

// How a payment ended: it went through, it is kept for a resubmit, nothing was sent (a failure or the customer's
// refusal), the confirmed quote no longer holds and nothing was sent (onRequote), the payment had to be prepared again
// and nothing of it is signed until the next pay() confirms the fee that is shown now (walletError, reviewedFee), or the
// order was handed to the integrator's wallet.
export type SellPaymentResult = 'done' | 'kept' | 'failed' | 'requoted' | 'review' | 'handoff';

export interface SellPayment {
  // A payment runs (from the click on, also a resubmit).
  isProcessing: boolean;
  // A signed wallet payment whose submit failed and that waits to be submitted again (resubmitKept).
  keptPayment?: KeptSellPayment;
  // A resubmit of the kept payment that failed without a submit code; the payment stays kept.
  keptError?: string;
  // Why the wallet sent nothing, when the cause is known: on the wallet's page wallet-api's sentence or the text of
  // its code, on every page the browser wallet that must be chosen again and a payment that is out already. Also what a
  // payment that was prepared again changed, while it waits for its confirmation (preparedAgainText).
  walletError?: string;
  setWalletError: (error: string | undefined) => void;
  // The network fee in sats of the payment that waits for its confirmation.
  reviewedFee?: string;
  // While walletError says that the payment of this order is out already (paymentAlreadyOut): the page offers neither a
  // second payment of it nor a transfer by hand. pay() refuses that order also after the page cleared walletError.
  alreadyOut: boolean;
  // The sell went through: the order it paid and the payment's transaction.
  isTxDone: boolean;
  confirmedPaymentInfo?: Sell;
  sellTxId?: string;
  // wallet-api's row of the passkey payment that went through, once it is known. The network can refuse the payment
  // after its submit: the sale then stays done with an open outcome (sentNotFinal), and the form does not come back.
  sentPayment: ReturnType<typeof useSubmittedPayment>;
  // Pays the quote: keeps the payout currency on the bank account, then the wallet pays (or the integrator's wallet
  // gets the order handed off, or the customer transfers by hand on the app's /sell). `asked`: the side the quote was
  // asked by, the quote's own amount when absent. `shown`: what the page shows at the click (shownSale); when absent the
  // quote's own figures with this account and currency. The passkey wallet pays only an order that is exactly that.
  pay: (
    paymentInfo: Sell,
    account: BankAccount | undefined,
    currency: Fiat | undefined,
    asked?: SaleAsked,
    shown?: ShownSale,
  ) => Promise<SellPaymentResult>;
  // Undefined while another resubmit runs.
  resubmitKept: (kept: KeptSellPayment) => Promise<SellPaymentResult | undefined>;
}

// The payment of a sell from the paying wallet. `wallet`: the passkey wallet's own page /wallet/sell, which never ends
// in a manual transfer; its `onBusy` holds the wallet's Back while a payment runs or waits to be submitted again.
// `setErrorMessage` shows the general failure on the screen. `onRequote`: the newest quote is not what the customer of the
// passkey wallet was shown, and nothing was sent; `answer` says whether the screen shows it for a new confirmation or goes
// back to its entry (compareSale). `onQuoteFailed`: the request for that quote failed and nothing was sent; the screen
// shows the error as one of its own quote requests.
// `externalTransactionId` goes with that quote as with the screen's own.
// `evm`: how the wallet's page asks again for the quote of an order of an EVM asset (with the wallet's EVM address, to
// which the DFX API binds such an order) and pays it. Such an order never takes the way of the wallet's Bitcoin, also
// without `evm`: it is refused then.
export function useSellPayment({
  wallet,
  onBusy,
  setErrorMessage,
  onRequote,
  onQuoteFailed,
  externalTransactionId,
  evm,
}: {
  wallet: boolean;
  onBusy?: (busy: boolean) => void;
  setErrorMessage: (message: string | undefined) => void;
  onRequote: (quote: Sell, answer: Exclude<SaleAnswer, 'same'>) => void;
  onQuoteFailed: (error: ApiError) => void;
  externalTransactionId?: string;
  evm?: {
    receive: (info: SellPaymentInfo) => Promise<Sell>;
    pay: (order: Sell) => Promise<string>;
    resubmit: (failure: unknown) => Promise<string>;
  };
}): SellPayment {
  const { translate } = useSettingsContext();
  const { handOff } = useAppHandlingContext();
  const { updateAccount } = useBankAccountContext();
  const { activeWallet } = useWalletContext();
  const { receiveFor } = useSell();
  const { sendTransaction, resubmitTransaction, canSendTransaction } = useTxHelper();

  const [isProcessing, setIsProcessing] = useState(false);
  const [isTxDone, setTxDone] = useState<boolean>(false);
  const [confirmedPaymentInfo, setConfirmedPaymentInfo] = useState<Sell>();
  const [sellTxId, setSellTxId] = useState<string>();
  // A signed wallet payment whose submit failed, with the order it pays and its IBAN. While it is kept, the page shows
  // only that order and Try again: no field to edit, no new quote. It is also stored for the open passkey session
  // (passkey-session.ts), so a return to the page restores it.
  const [keptPayment, setKeptPaymentState] = useState<KeptSellPayment | undefined>(
    () => keptSellPayment(getOpenPasskey()) as KeptSellPayment | undefined,
  );
  function setKeptPayment(next: KeptSellPayment | undefined): void {
    const session = getOpenPasskey();
    if (next && session) keepSellPayment(session, next);
    else dropKeptSellPayment(session);
    setKeptPaymentState(next);
  }
  const [keptError, setKeptError] = useState<string>();
  const [walletError, setWalletError] = useState<string>();
  // The sentence of a payment that is out already; it counts only while the page shows it.
  const [outSentence, setOutSentence] = useState<string>();
  // The orders of the sale paid last: the confirmed one and each newer quote asked for at its confirmations. Once its
  // payment is out, all of them are kept with the sentence for as long as the page is open: pay() refuses them, also when
  // the page cleared the sentence meanwhile (Back and Continue with the same offer).
  const saleOrders = useRef(new Set<number>());
  const outOrders = useRef(new Map<number, string>());
  const resubmitting = useRef(false);
  // A Bitcoin payment that had to be prepared again waits here for the customer's confirmation of its fee.
  const reviewed = useReviewedPayment();

  function followSale(orderId: number): void {
    if (!saleOrders.current.has(orderId)) saleOrders.current = new Set([orderId]);
  }

  // The wallet holds its Back while a payment runs, from the click on, and while a payment that may already be on its
  // way waits to be submitted again: leaving would drop it.
  const held = isProcessing || keptPayment !== undefined;
  useEffect(() => {
    onBusy?.(held);
  }, [held, onBusy]);
  useEffect(() => () => onBusy?.(false), [onBusy]);

  const evmOrder = (order: Sell) => wallet && isEvmAsset(order.asset);
  function evmRoute(): NonNullable<typeof evm> {
    if (!evm) throw new Error('This wallet cannot send EVM payments.');
    return evm;
  }

  // The payment of this order is out already (paymentAlreadyOut): the sentence on every page, never a manual transfer.
  function showAlreadyOut(error: unknown): void {
    const sentence = translate('screens/home', paymentFailure(error).text);
    saleOrders.current.forEach((id) => outOrders.current.set(id, sentence));
    showOutSentence(sentence);
  }

  function showOutSentence(sentence: string): void {
    setOutSentence(sentence);
    setWalletError(sentence);
  }

  // Whether the payment of this order is out already; then its sentence shows again and nothing may be sent.
  function refusedAsOut(order: Sell): boolean {
    const sentence = outOrders.current.get(order.id);
    if (sentence !== undefined) showOutSentence(sentence);
    return sentence !== undefined;
  }

  // A payment wallet-api refused for good: its sentence on the wallet's page (walletError), the manual transfer on the
  // app's /sell.
  function showFinalFailure(error: unknown): void {
    reviewed.noteEnded(error);
    if (paymentAlreadyOut(error)) showAlreadyOut(error);
    else if (wallet && prepareEnded(error)) setWalletError(salePrepareEnded(translate, endedNote(error)));
    else if (wallet) setWalletError(translate('screens/home', paymentFailure(error).text));
    else setErrorMessage(translate('screens/sell', SELL_FAILED_MANUAL));
  }

  // A payment that failed before signing (wallet-api refused the prepare, for example for too little balance, or the
  // wallet refused it itself): nothing was sent. The wallet's page names the cause, wallet-api's sentence or else the
  // text of the error's code; only an error without a known cause shows the general failure, which offers to try the
  // payment again. The app's /sell offers the manual transfer.
  function showPaymentFailure(error: unknown): void {
    if (paymentAlreadyOut(error)) {
      showAlreadyOut(error);
      return;
    }
    if (wallet && prepareEnded(error)) {
      setWalletError(salePrepareEnded(translate, endedNote(error)));
      return;
    }
    const cause = wallet ? paymentCause(error) : undefined;
    if (cause) setWalletError(translate('screens/home', cause));
    else setErrorMessage(translate('screens/sell', wallet ? WALLET_SELL_FAILED : SELL_FAILED_MANUAL));
  }

  // A passkey payment that failed after signing may already be on its way (submit-unknown) or was refused unsent
  // (submit-refused). Its signed transaction is kept, and the next click submits that same payment again for the
  // order it was made for; neither a new quote nor a new payment follows (BitcoinSend's contract, CONTRIBUTING.md).
  // The payment stays kept while wallet-api allows it again (paymentFailure(error).retry, with the newer failure) or
  // when a resubmit got no answer about it (the error shown in the kept view), because the earlier attempt may already
  // be on its way. It is dropped once it went through, or when wallet-api refused it for good: then nothing was sent and
  // the form comes back with wallet-api's sentence. One run at a time; a second click before the first renders busy
  // does nothing.
  async function resubmitKept(kept: KeptSellPayment): Promise<SellPaymentResult | undefined> {
    if (resubmitting.current) return undefined;
    resubmitting.current = true;
    setIsProcessing(true);
    setKeptError(undefined);
    followSale(kept.paymentInfo.id);
    try {
      const txId = await (evmOrder(kept.paymentInfo) ? evmRoute().resubmit : resubmitTransaction)(kept.failure);
      setKeptPayment(undefined);
      setSellTxId(txId);
      setConfirmedPaymentInfo(kept.paymentInfo);
      setTxDone(true);
      return 'done';
    } catch (error) {
      if (!submitFailureCode(error)) {
        // No answer about this payment (another payment holds the wallet, the wallet closed): it stays kept.
        setKeptError(translate('screens/sell', WALLET_SELL_FAILED));
        return 'kept';
      } else if (paymentFailure(error).retry) {
        setKeptPayment({ ...kept, failure: error });
        return 'kept';
      } else {
        // wallet-api refused it for good: nothing was sent, or the payment was made by another version of it
        // (alreadyOut). The form comes back with wallet-api's sentence.
        setKeptPayment(undefined);
        showFinalFailure(error);
        return 'failed';
      }
    } finally {
      resubmitting.current = false;
      setIsProcessing(false);
    }
  }

  // wallet-api's Bitcoin account does not know an EVM payment: only a Bitcoin payment is followed.
  const followed =
    isTxDone && activeWallet === WalletType.PASSKEY && !(confirmedPaymentInfo && evmOrder(confirmedPaymentInfo));
  // A kept Bitcoin payment whose outcome is not known is followed too, from the moment it is kept, by the transaction it
  // was prepared as (keptPaymentTxid): wallet-api's row of it says that the payment was sent, so the sale is shown as
  // paid without Try again. The hook repeats a failed read of that row and reads it on every live event.
  const keptTxid =
    !isTxDone && activeWallet === WalletType.PASSKEY && keptPayment && !evmOrder(keptPayment.paymentInfo)
      ? keptPaymentTxid(keptPayment.failure)
      : undefined;
  const sentPayment = useSubmittedPayment(followed ? sellTxId : keptTxid);
  const arrivedTxid = keptTxid === undefined ? undefined : sentPayment?.txid;

  // Not while Try again runs: its answer settles the payment itself, and this runs again when it ends.
  // The row that names the payment can also say that it is being or was cancelled. The sale then leaves the kept view
  // all the same (Try again would submit a payment that is over), and the row stays followed as `sentPayment`: the page
  // shows its cancellation instead of a success (saleCancellationTitle).
  useEffect(() => {
    if (arrivedTxid === undefined || !keptPayment || isProcessing) return;
    setKeptPayment(undefined);
    setKeptError(undefined);
    setSellTxId(arrivedTxid);
    setConfirmedPaymentInfo(keptPayment.paymentInfo);
    setTxDone(true);
  }, [arrivedTxid, isProcessing]);

  async function pay(
    confirmed: Sell,
    account: BankAccount | undefined,
    currency: Fiat | undefined,
    asked: SaleAsked = { amount: confirmed.amount },
    shown: ShownSale = shownSale(confirmed, { account: account?.iban, currency: currency?.name }),
  ): Promise<SellPaymentResult> {
    // The order that is paid: the confirmed one, or for the passkey wallet the DFX API's newest quote of the same sale.
    let paymentInfo = confirmed;
    setErrorMessage(undefined);
    if (refusedAsOut(confirmed)) return 'failed';
    followSale(confirmed.id);
    setIsProcessing(true);
    setWalletError(undefined);

    try {
      // Without an account this throws before anything is sent, as the form's update of the account always did.
      await updateAccount((account as BankAccount).id, { preferredCurrency: currency as Fiat });

      // The wallet's page never ends in a manual transfer: a wallet that cannot pay (closed meanwhile, or a DFX
      // session that is not its own) sends nothing and the order is not marked as paid.
      if (wallet && !canSendTransaction()) {
        setErrorMessage(translate('screens/sell', WALLET_SELL_FAILED));
        return 'failed';
      }

      if (canSendTransaction() && !activeWallet) {
        handOff({ type: CloseType.SELL, isComplete: false, sell: paymentInfo });
        return 'handoff';
      }

      if (activeWallet === WalletType.PASSKEY && canSendTransaction()) {
        const { asset, currency: payout } = confirmed;
        const iban = (account as BankAccount).iban;
        const receive = evmOrder(confirmed) ? evmRoute().receive : receiveFor;
        let newest: Sell;
        try {
          newest = await receive({
            ...asked,
            asset,
            currency: payout,
            iban,
            externalTransactionId,
            exactPrice: true,
          });
        } catch (error) {
          // No payment was started: the DFX API's answer to the quote, never a failure of the wallet's payment.
          onQuoteFailed(error as ApiError);
          return 'failed';
        }
        if (refusedAsOut(newest)) return 'failed';
        saleOrders.current.add(newest.id);
        const answer = compareSale(newest, shown);
        if (answer !== 'same') {
          // A payment that waits for its confirmation was prepared for the sale shown before.
          reviewed.drop();
          onRequote(newest, answer);
          return 'requoted';
        }
        paymentInfo = newest;
      }

      if (canSendTransaction()) {
        const order = paymentInfo;
        const txId = evmOrder(order)
          ? await evmRoute().pay(order)
          : activeWallet === WalletType.PASSKEY
            ? await reviewed.pay(order, (review) => sendTransaction(order, { review }))
            : await sendTransaction(order);
        // The payment had to be prepared again: the page shows its fee, and the next pay() confirms exactly it.
        if (txId === undefined && activeWallet === WalletType.PASSKEY) return 'review';
        setSellTxId(txId);
      }
      setConfirmedPaymentInfo(paymentInfo);
      setTxDone(true);
      return 'done';
    } catch (error: any) {
      // User rejected in wallet - silently return, user stays on form
      if (error.code === 4001) return 'failed';
      // Several browser wallets could belong to this session after a reload: no wallet was asked, and neither Retry nor
      // the manual transfer settles it, only signing in again with the chosen wallet does.
      if (isWalletChoiceRequiredError(error)) {
        setWalletError(translate('general/errors', WALLET_CHOICE_REQUIRED));
        return 'failed';
      }
      // A signed passkey payment that failed on submit is kept for the same payment again when wallet-api allows it
      // (see resubmitKept); a final refusal sent nothing and ends here with wallet-api's sentence.
      if (submitFailureCode(error)) {
        if (paymentFailure(error).retry) {
          setKeptPayment({ failure: error, paymentInfo, iban: account?.iban });
          return 'kept';
        }
        showFinalFailure(error);
        return 'failed';
      }
      showPaymentFailure(error);
      return 'failed';
    } finally {
      setIsProcessing(false);
    }
  }

  return {
    isProcessing,
    keptPayment,
    keptError,
    walletError: walletError ?? (reviewed.again && preparedAgainText(translate, reviewed.again)),
    // A page that clears the sentence has moved on (another sale, Back): a payment that waits is given up with it.
    setWalletError: (error) => {
      reviewed.drop();
      setWalletError(error);
    },
    reviewedFee: reviewed.again?.fee,
    alreadyOut: outSentence !== undefined && walletError === outSentence,
    isTxDone,
    confirmedPaymentInfo,
    sellTxId,
    sentPayment,
    pay,
    resubmitKept,
  };
}
