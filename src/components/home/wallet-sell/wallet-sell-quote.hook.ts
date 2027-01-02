import {
  ApiError,
  Asset,
  BankAccount,
  Blockchain,
  Fiat,
  Sell,
  SellPaymentInfo,
  TransactionError,
  useAsset,
  useAssetContext,
  useAuthContext,
  useBankAccount,
  useFiat,
  useSell,
} from '@dfx.swiss/react';
import BigNumber from 'bignumber.js';
import { useEffect, useMemo, useState } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { AssetBalance } from '../../../contexts/balance.context';
import { useSessionUser } from '../../../contexts/session-user.context';
import { useAppParams } from '../../../hooks/app-params.hook';
import useDebounce from '../../../hooks/debounce.hook';
import {
  defaultSellAmount,
  offeredSellAssets,
  receiveSellQuote,
  sellBalance,
  sellQuoteFailure,
  sellQuoteProblem,
  useSellLists,
} from '../../../hooks/sell-shared.hook';
import { useTxHelper } from '../../../hooks/tx-helper.hook';
import { defaultBankAccount } from '../../../util/bank-account-choice';
import { SELL_OFFER_INVALID } from '../../../util/sell-failure';
import type { WalletEvmAsset } from '../wallet/passkey-desk';
import type { EvmSaleCheck } from '../wallet/passkey-sale';
import { hasCapability } from '../wallet-buy/wallet-buy-capabilities';
import { EvmLoginError, type EvmTrade } from '../wallet-trade-kit/evm-orders.hook';
import { checkEvmSale, isEvmAsset, paymentAsset, sendsAsset, type EvmLoginFault } from '../wallet-trade-kit/evm-trade';
import { amountInput, quotableAmount } from './wallet-sell-texts';

// How long the typing settles before a quote is asked for (as the app's sell form).
export const SELL_QUOTE_DEBOUNCE_MS = 500;

// How long a quote request with its exact price may take before the page says DFX could not be reached and offers to
// try again (QUOTE_TIMEOUT_MS of the wallet's bank purchase).
export const SELL_QUOTE_TIMEOUT_MS = 30_000;
// The message of a quote request without an answer in that time (shown as "DFX could not be reached").
export const SELL_QUOTE_TIMED_OUT = 'DFX did not answer in time.';

export { SELL_OFFER_INVALID };
// The text when DFX quoted another amount than the one entered: the sale would send something else than shown.
export const SELL_OFFER_MISMATCH = 'The offer does not match the entered amount. Please try again.';

// What the sale's first step shows.
export type WalletSellQuoteState =
  // No amount, account or currency to quote yet, or an amount above the wallet's balance.
  | { kind: 'idle' }
  // A quote is asked for (or the typing has not settled).
  | { kind: 'loading' }
  // The account's quote; `final` once the exact price came back and passed every check (only a final quote is sold).
  | { kind: 'quote'; sell: Sell; final: boolean }
  // The amount is below the minimum or above the maximum.
  | {
      kind: 'amount';
      sell: Sell;
      error: TransactionError.AMOUNT_TOO_LOW | TransactionError.AMOUNT_TOO_HIGH;
      limit: number;
    }
  // Verification, data, a limit or a restriction stands before the sale (the KYC path), by the quote's own code.
  | { kind: 'kyc'; error: TransactionError }
  // DFX refused (its message) or could not be reached (`unreachable`: no answer or a server fault).
  | { kind: 'error'; message: string; unreachable: boolean }
  // The DFX login was refused: the wallet signs in again.
  | { kind: 'expired' }
  // DFX quoted less than the amount entered (it rounds an amount down): the customer may sell that amount instead.
  | { kind: 'rounded'; amount: string }
  // The wallet's EVM address could not be used for the order.
  | { kind: 'evmLogin'; fault: EvmLoginFault };

export interface WalletSellQuote {
  assetsLoaded: boolean;
  assets: Asset[];
  asset?: Asset;
  setAsset: (uniqueName: string) => void;
  // The wallet holds too little of the network's coin to pay the network fee of this asset's payment.
  feeCoinMissing: boolean;
  // Whether the wallet can say that of an EVM asset: `pending` until it answered for the asset and, with a final offer, for
  // exactly that payment; `unknown` where it could not, `open` while an earlier payment of the wallet has no outcome yet,
  // so that no new one can start. An asset of the wallet's Bitcoin chain pays its fee from itself and is always `known`.
  feeCheck: 'known' | 'pending' | 'unknown' | 'open';
  // Asks the wallet for the balance and the network fee again.
  retryFeeCheck: () => void;
  // The amount as the field shows it; exactly what is quoted, sent and signed.
  amount: string;
  setAmount: (typed: string) => void;
  // What the wallet can spend of the asset; undefined while unknown (the wallet gives no answer).
  balance?: number;
  // The wallet was asked for the balance and has not answered yet: the page keeps the line of the balance free.
  balanceLoading: boolean;
  overBalance: boolean;
  currencies: Fiat[];
  currency?: Fiat;
  setCurrency: (name: string) => void;
  // The bank accounts of the signed-in DFX account; undefined while they load.
  accounts?: BankAccount[];
  account?: BankAccount;
  setAccount: (account: BankAccount) => void;
  // An account added on the page joins the list and becomes the chosen one.
  addAccount: (account: BankAccount) => void;
  listsLoaded: boolean;
  listsFailed: boolean;
  reloadLists: () => void;
  // The notice of the name screening, where the DFX API asks for it for the account of this session.
  screeningNotice: boolean;
  // The account of this session has an e-mail address DFX writes to.
  hasMail: boolean;
  state: WalletSellQuoteState;
  retry: () => void;
}

// Whether an answer of the quote may be sold as it is, or what stands before it. Every answer is checked, the exact
// one as well: its error, `isValid`, the limits it names itself and that it quotes exactly the amount entered.
export function judgeSellAnswer(sell: Sell, amount: number): WalletSellQuoteState | undefined {
  const problem = sellQuoteProblem(sell);
  if (problem?.kind === 'amount') return { kind: 'amount', sell, error: problem.error, limit: problem.limit };
  if (problem?.kind === 'kyc') return { kind: 'kyc', error: problem.error };
  if (sell.amount < sell.minVolume)
    return { kind: 'amount', sell, error: TransactionError.AMOUNT_TOO_LOW, limit: sell.minVolume };
  if (sell.amount > sell.maxVolume)
    return { kind: 'amount', sell, error: TransactionError.AMOUNT_TOO_HIGH, limit: sell.maxVolume };
  // An answer that is no valid offer for a reason the page has no sentence for: a general sentence, never the API's
  // code as it came.
  if (!sell.isValid) return { kind: 'error', message: SELL_OFFER_INVALID, unreachable: false };
  // Written out in full: a small amount in exponent form is none the field takes.
  if (sell.amount > 0 && sell.amount < amount) return { kind: 'rounded', amount: new BigNumber(sell.amount).toFixed() };
  if (sell.amount !== amount) return { kind: 'error', message: SELL_OFFER_MISMATCH, unreachable: false };
  return undefined;
}

// The same for a sale of an EVM asset, whose answer must also be payable as it is: exactly this asset on this network,
// to an address the wallet can pay (checkEvmSale).
export function judgeEvmSellAnswer(
  sell: Sell,
  amount: number,
  asset: Asset,
  ownAddress: string,
): WalletSellQuoteState | undefined {
  const problem = judgeSellAnswer(sell, amount);
  if (problem) return problem;
  return 'fault' in checkEvmSale({ order: sell, asset, amount, ownAddress })
    ? { kind: 'error', message: SELL_OFFER_INVALID, unreachable: false }
    : undefined;
}

// The quote of the passkey wallet's own sale on /wallet/sell (switch walletSellFlow): the asset of the wallet's chain,
// the amount, the payout account and currency, the wallet's balance and DFX's quote with its exact price. The lists,
// the quote's request and what an answer means are the app's sell form's (sell-shared.hook.ts).
// `paused`: the page shows no offer (a payment is kept or went through), so none is asked for; the offer is asked for
// again once the form shows again.
// `evm`: the wallet's EVM side (evm-orders.hook.ts). Its networks add their assets once the wallet can pay them, and an
// order of such an asset is asked for with the wallet's EVM address.
export function useWalletSellQuote(blockchain: Blockchain, paused = false, evm?: EvmTrade): WalletSellQuote {
  const { currency: prefCurrency } = useSettingsContext();
  const { session } = useAuthContext();
  const { assets: assetMap, assetsLoading, getAssets } = useAssetContext();
  const { isSameAsset } = useAsset();
  const { getAccount } = useBankAccount();
  const { getCurrency, getDefaultCurrency } = useFiat();
  const { receiveFor } = useSell();
  const { getBalances } = useTxHelper();
  const { bankAccount: paramIban } = useAppParams();
  const lists = useSellLists(true);
  // What the page says about the account comes from the user of this session only (session-user.context.tsx): the
  // app-wide user can belong to another DFX account after the wallet's own sign-in. The notice of the name screening
  // is the API's capability, never a KYC level read in the app (CONTRIBUTING.md, "The app holds no authority"); without
  // that user there is no notice and no e-mail sentence.
  const { user: sessionUser } = useSessionUser();
  const screeningNotice = hasCapability(sessionUser, 'screeningNoticeRequired');
  const hasMail = Boolean(sessionUser?.mail);

  const [typed, setTyped] = useState<string>();
  const [currencyName, setCurrencyName] = useState<string>();
  const [accountId, setAccountId] = useState<number>();
  const [balances, setBalances] = useState<AssetBalance[]>();
  // The asset the wallet last answered a balance for (or none: `answered` false), and whether its fee coin is missing.
  const [balanceFor, setBalanceFor] = useState<{ id: number; answered: boolean; feeCoinMissing: boolean }>();
  const [balanceToken, setBalanceToken] = useState(0);
  // The offer the wallet last checked its own payment for, and the answer.
  const [feeFor, setFeeFor] = useState<{ sell: Sell; answer: EvmSaleCheck | 'unknown' }>();
  const [assetName, setAssetName] = useState<string>();
  const [state, setState] = useState<WalletSellQuoteState>({ kind: 'idle' });
  const [retryToken, setRetryToken] = useState(0);

  // The assets a sale offers: sellable and public, from the DFX API's list, on the wallet's chain and then on the EVM
  // networks the wallet can pay on, where only those wallet-api lets the wallet send.
  const evmNetworks = evm?.payments ? evm.networks : undefined;
  const sent = evm?.payments?.assets;
  const sentList = JSON.stringify(sent);
  const assets = useMemo(() => {
    const listed = (chains: Blockchain[]) => offeredSellAssets(getAssets, chains, undefined, undefined, isSameAsset);
    const payable = sent && evmNetworks?.length ? listed(evmNetworks).filter((item) => sendsAsset(sent, item)) : [];
    return [...listed([blockchain]), ...payable];
    // `sent` is a new list with every render of the wallet; its content decides.
  }, [getAssets, blockchain, evmNetworks, sentList, assetMap]);
  const assetsLoaded = !assetsLoading && assetMap.size > 0;
  const asset = assets.find((item) => item.uniqueName === assetName) ?? assets[0];
  const evmAsset = evm && isEvmAsset(asset) ? asset : undefined;
  const amount = typed ?? (asset ? defaultSellAmount(asset) : '');
  const amountValue = quotableAmount(amount);

  // What the wallet can spend (passkey-spendable.ts, through the balance of a sell). The passkey wallet pays from its
  // own addresses, so the request names none.
  useEffect(() => {
    if (!asset) return;
    let current = true;
    const show = (answer: AssetBalance[] | undefined, feeCoinMissing = false) => {
      if (!current) return;
      setBalances(answer);
      setBalanceFor({ id: asset.id, answered: answer !== undefined, feeCoinMissing });
    };
    if (evm && isEvmAsset(asset)) {
      evm.payments?.spendable(paymentAsset(asset) as WalletEvmAsset).then(
        (answer) =>
          show(answer && [{ asset, amount: new BigNumber(answer.amount).toNumber() }], answer?.feeCoinMissing === true),
        () => show(undefined),
      );
    } else {
      void getBalances([asset], undefined).then((answer) => show(answer));
    }
    return () => {
      current = false;
    };
  }, [asset?.id, balanceToken]);
  const balanceLoading = asset === undefined || balanceFor?.id !== asset.id;
  const noFeeCoin = !balanceLoading && balanceFor?.feeCoinMissing === true;

  // The network fee of an EVM payment depends on its asset, amount and recipient, and only wallet-api knows it once it
  // prepares the payment. So every final offer of an EVM asset is checked once as exactly the payment it asks for
  // (WalletEvmPayments.check), and no amount that is still being typed is.
  const offer = evmAsset && state.kind === 'quote' && state.final ? state.sell : undefined;
  const toCheck = !balanceLoading && balanceFor?.answered && !noFeeCoin ? offer : undefined;
  useEffect(() => {
    if (!evm || !toCheck) return undefined;
    let current = true;
    evm.check(toCheck, evmAsset, amountValue as number).then(
      (answer) => {
        if (current && answer) setFeeFor({ sell: toCheck, answer });
      },
      () => {
        if (current) setFeeFor({ sell: toCheck, answer: 'unknown' });
      },
    );
    return () => {
      current = false;
    };
  }, [toCheck]);
  const feeAnswer = offer !== undefined && feeFor?.sell === offer ? feeFor.answer : undefined;
  const feeCoinMissing = noFeeCoin || feeAnswer === 'feeCoinMissing';

  function checkOfFee(): WalletSellQuote['feeCheck'] {
    if (!evmAsset) return 'known';
    if (balanceLoading) return 'pending';
    if (!balanceFor?.answered) return 'unknown';
    if (offer === undefined || feeCoinMissing) return 'known';
    if (feeAnswer === undefined) return 'pending';
    return feeAnswer === 'unknown' || feeAnswer === 'open' ? feeAnswer : 'known';
  }

  const balance = asset ? sellBalance(balances, asset) : undefined;
  const overBalance = balance !== undefined && amountValue !== undefined && amountValue > balance;

  const accounts = lists.bankAccounts;
  const account =
    accounts?.find((item) => item.id === accountId) ??
    (accounts ? defaultBankAccount(accounts, paramIban, getAccount) : undefined);

  // The payout currency: the one chosen, else the account's preferred one, else the one of the settings.
  const currencies = lists.sellableCurrencies ?? [];
  const currency =
    getCurrency(currencies, currencyName) ??
    getCurrency(currencies, account?.preferredCurrency?.name) ??
    getCurrency(currencies, prefCurrency?.name) ??
    getDefaultCurrency(currencies);

  // The quote belongs to exactly this amount, currency, account and DFX session: a change of any of them asks anew,
  // and an answer to an earlier request is dropped.
  const request =
    !paused && asset && currency && account && amountValue !== undefined && !overBalance
      ? JSON.stringify({
          amount: amountValue,
          currency: currency.name,
          asset: asset.uniqueName,
          iban: account.iban,
          session: session?.account,
        })
      : undefined;
  const settled = useDebounce(request, SELL_QUOTE_DEBOUNCE_MS);

  useEffect(() => {
    let current = true;
    if (!request || !asset || !currency || !account || amountValue === undefined) {
      setState({ kind: 'idle' });
      return;
    }
    setState({ kind: 'loading' });
    if (settled !== request) return;

    // The quote and its exact price have SELL_QUOTE_TIMEOUT_MS together, as the wallet's bank purchase: without a
    // decided answer by then the page says DFX could not be reached and offers Try again, and a later answer of this
    // request changes nothing any more. A decided answer and the end of this request clear the timer.
    const deadline = setTimeout(() => {
      current = false;
      setState({ kind: 'error', message: SELL_QUOTE_TIMED_OUT, unreachable: true });
    }, SELL_QUOTE_TIMEOUT_MS);
    const decide = (next: WalletSellQuoteState) => {
      clearTimeout(deadline);
      setState(next);
    };

    const data: SellPaymentInfo = { amount: amountValue, currency, asset, iban: account.iban };
    const receive = evm && evmAsset ? evm.receiveSell : receiveFor;
    const judge = (sell: Sell) =>
      evm && evmAsset
        ? judgeEvmSellAnswer(sell, amountValue, evmAsset, evm.address as string)
        : judgeSellAnswer(sell, amountValue);
    receiveSellQuote(receive, data, (sell) => {
      if (!current || !sell) return false;
      const problem = judge(sell);
      if (problem) {
        decide(problem);
        return false;
      }
      setState({ kind: 'quote', sell, final: false });
      return true;
    })
      .then((exact) => {
        if (!current || !exact) return;
        decide(judge(exact) ?? { kind: 'quote', sell: exact, final: true });
      })
      .catch((error: ApiError) => {
        if (!current) return;
        if (error instanceof EvmLoginError) {
          decide({ kind: 'evmLogin', fault: error.fault });
          return;
        }
        // A refused login, or DFX's message as it came (sellQuoteFailure): the request carries no coded KYC refusal.
        decide(sellQuoteFailure(error));
      });
    // Leaving the page or a new request: no answer of this one asks further or sets the state.
    return () => {
      current = false;
      clearTimeout(deadline);
    };
  }, [request, settled, retryToken]);

  // Drops what the wallet answered and asks it again, then also for the network fee.
  const askBalanceAnew = () => {
    setBalanceFor(undefined);
    setFeeFor(undefined);
    setBalanceToken((token) => token + 1);
  };

  return {
    assetsLoaded,
    assets,
    asset,
    // An amount belongs to the asset it was typed for, and so does the wallet's answer: also a return to an asset asks
    // anew, never taking the answer of its earlier visit.
    setAsset: (uniqueName) => {
      setAssetName(uniqueName);
      setTyped(undefined);
      askBalanceAnew();
    },
    feeCoinMissing,
    feeCheck: checkOfFee(),
    retryFeeCheck: askBalanceAnew,
    amount,
    setAmount: (next) => setTyped(amountInput(amount, next, evmAsset?.decimals)),
    balance,
    balanceLoading,
    overBalance,
    currencies,
    currency,
    setCurrency: setCurrencyName,
    accounts,
    account,
    setAccount: (next) => {
      setAccountId(next.id);
      setCurrencyName(undefined);
    },
    addAccount: (next) => {
      lists.addAccount(next);
      setAccountId(next.id);
      setCurrencyName(undefined);
    },
    listsLoaded: accounts !== undefined && lists.sellableCurrencies !== undefined,
    listsFailed: lists.formLoadFailed,
    reloadLists: lists.reload,
    screeningNotice,
    hasMail,
    state,
    retry: () => setRetryToken((token) => token + 1),
  };
}
