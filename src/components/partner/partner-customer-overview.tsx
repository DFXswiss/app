import { useEffect, useId, useRef, useState, type JSX } from 'react';
import { MdCheck, MdContentCopy, MdExpandMore, MdSearch, MdWarning } from 'react-icons/md';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useClipboard } from 'src/hooks/clipboard.hook';
import {
  PartnerCommission,
  PartnerCommissionState,
  PartnerCommissionSummary,
  PartnerCustomer,
  PartnerCustomerDetail,
  PartnerOnboardingFeeCharge,
  PartnerOnboardingFeeState,
  PartnerRefCommission,
  PartnerTransactionState,
  usePartnerCustomers,
} from 'src/hooks/partner-customer.hook';
import { ONBOARDING_FEE_API_OFF, formatChf, onboardingFeeFailureMessage } from 'src/util/onboarding-fee.util';
import { formatCurrency, formatSwissDate } from 'src/util/utils';
import {
  CARD,
  INPUT,
  LINK_BUTTON,
  ROW_COPY_BUTTON,
  ROW_ICON_BUTTON,
  ROW_PRIMARY_BUTTON,
  ROW_SECONDARY_BUTTON,
} from './partner-ui';
import { VipPartnerCustomerName } from './vip-partner-customer-name';

// Customers one page loads; "Show more" loads the next page.
export const PARTNER_CUSTOMER_PAGE_SIZE = 20;

// How long a copy button shows that the address is on the clipboard.
export const ADDRESS_COPIED_MS = 2000;

// The characters a shortened wallet address keeps at its start and its end: enough to tell two addresses apart at a
// glance (the prefix of the chain, such as 0x or bc1q, and six characters after it, and the last six).
const ADDRESS_HEAD = 8;
const ADDRESS_TAIL = 6;

// A wallet address shortened in the middle for a compact row, or the address itself when it is short already. The
// row keeps the full address for a screen reader, the search, the copy button and the details.
export function shortAddress(address: string): string {
  if (address.length <= ADDRESS_HEAD + ADDRESS_TAIL + 2) return address;
  return `${address.slice(0, ADDRESS_HEAD)}…${address.slice(-ADDRESS_TAIL)}`;
}

// The loaded entries followed by those of the next page that are not loaded yet. The lists are newest first and
// paged by offset, so an entry booked between two pages pushes the last loaded entry into the next page again.
function appendNew<T>(loaded: T[], page: T[], keyOf: (entry: T) => string | number): T[] {
  const keys = new Set(loaded.map(keyOf));
  return [...loaded, ...page.filter((entry) => !keys.has(keyOf(entry)))];
}

const byId = (entry: { id: number }): number => entry.id;

// How far the pages of a customer's buys and commissions were read.
interface HistoryOffsets {
  transactions: number;
  commissions: number;
}

// Commissions and buys one page of a history loads, the largest page the API answers. The API pages through the whole
// history only in its account-wide overview; it then sends the totals that offer the next page.
export const PARTNER_HISTORY_PAGE_SIZE = 100;

interface PartnerCustomerOverviewProps {
  // Raised by the screen after an assignment or removal, so the list shows the new state.
  reloadKey: number;
  // True while the screen saves; the actions are not offered meanwhile.
  isSaving: boolean;
  // The customer of the row, so the assign dialog starts with its address and the fee it has.
  onAssign: (customer: PartnerCustomer) => void;
  onRemove: (address: string) => void;
  // True only for a VipPartner session: then each row shows the name and organization the API sent. Any other caller
  // of the same endpoints (a staff role, the legacy Partner) sees no names, whatever the answer holds.
  showCustomerNames?: boolean;
}

const FEE_STATE_LABELS: Record<PartnerOnboardingFeeState, string> = {
  [PartnerOnboardingFeeState.NOT_ASSIGNED]: 'Not assigned',
  [PartnerOnboardingFeeState.ASSIGNED]: 'Assigned, not yet charged',
  [PartnerOnboardingFeeState.CHARGED]: 'Charged',
};

const FEE_STATE_BADGES: Record<PartnerOnboardingFeeState, string> = {
  [PartnerOnboardingFeeState.NOT_ASSIGNED]: 'bg-dfxGray-300 text-dfxGray-800',
  [PartnerOnboardingFeeState.ASSIGNED]: 'bg-dfxYellow-500/15 text-dfxYellow-700',
  [PartnerOnboardingFeeState.CHARGED]: 'bg-dfxGreen-50 text-dfxGreen-300',
};

// One grid for the column headings and every row from the lg breakpoint on: a table on a desktop, a compact card on a
// phone or tablet, from the same markup, so nothing is rendered twice. Every row is a grid of its own, so no column may
// size to its content: the actions take a fixed width, and the columns line up from row to row and with the headings.
// The table starts at lg, where the number columns keep room for their headings; below it the cards show. The actions
// wrap inside their column, so a longer label (German, French, Italian) takes a second line instead of covering the
// columns before it. The customer column holds the shortened address with its copy button and the longest ref label
// (German "Empfehlungscode: …") on one line each, down to the smallest table width.
const ROW_GRID =
  'lg:grid-cols-[minmax(0,2fr)_minmax(0,1.6fr)_minmax(0,0.5fr)_minmax(0,1fr)_minmax(0,1fr)_17rem] lg:gap-x-4';

// The label of a cell: above the value on a phone, read by a screen reader only next to the column headings.
const CELL_LABEL = 'text-xs font-medium text-dfxGray-800 lg:sr-only';

// A number of a row: its digits aligned from row to row, its currency in a quieter colour. Currency and digits each
// stay whole; a cell too narrow for both puts the digits on a second line instead of running into the next cell.
const FIGURE = 'text-sm tabular-nums';

const TRANSACTION_STATE_LABELS: Record<PartnerTransactionState, string> = {
  [PartnerTransactionState.PENDING]: 'Pending',
  [PartnerTransactionState.PAID_OUT]: 'Paid out',
  [PartnerTransactionState.RETURN_PENDING]: 'Return pending',
  [PartnerTransactionState.RETURNED]: 'Returned',
  [PartnerTransactionState.FAILED]: 'Failed',
};

const COMMISSION_STATE_LABELS: Record<PartnerCommissionState, string> = {
  [PartnerCommissionState.CREATED]: 'Created',
  [PartnerCommissionState.PENDING]: 'Pending',
  [PartnerCommissionState.COMPLETE]: 'Complete',
  [PartnerCommissionState.FAILED]: 'Failed',
};

// The partner's own customers with their onboarding fee, buys and the commission they earned, and the
// partner's commission in total. Everything shown comes from the API, which also decides every state. In the
// account-wide overview the API covers every ref of the partner's account: it then names the ref of each customer and
// commission, counts the customer accounts next to the wallets, sends the commission per ref and the history totals
// that offer the next page, and names the customers whose fee the caller may manage.
export function PartnerCustomerOverview({
  reloadKey,
  isSaving,
  onAssign,
  onRemove,
  showCustomerNames = false,
}: PartnerCustomerOverviewProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { getCustomers, getCustomer, getCommission } = usePartnerCustomers();
  const { copy } = useClipboard();
  // The address whose copy button shows, for a moment, that it is on the clipboard.
  const [copiedAddress, setCopiedAddress] = useState<string>();

  const [customers, setCustomers] = useState<PartnerCustomer[]>();
  const [total, setTotal] = useState(0);
  // The offsets of the pages read so far, apart from the lists shown: a repeated entry the de-duplication drops still
  // moves the offset, so the next page continues where the API stopped and the paging ends at the total.
  const [customerOffset, setCustomerOffset] = useState(0);
  const [commissionOffset, setCommissionOffset] = useState(0);
  const [historyOffsets, setHistoryOffsets] = useState<Record<string, HistoryOffsets>>({});
  const [accountTotal, setAccountTotal] = useState<number>();
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isLoadingMoreCommissions, setIsLoadingMoreCommissions] = useState(false);
  // Per address: the customers whose next history page is loading.
  const [loadingHistoryOf, setLoadingHistoryOf] = useState<Record<string, boolean>>({});
  const [listError, setListError] = useState<string>();
  const [commission, setCommission] = useState<PartnerCommissionSummary>();
  const [commissionError, setCommissionError] = useState<string>();
  const [openAddress, setOpenAddress] = useState<string>();
  const [details, setDetails] = useState<Record<string, PartnerCustomerDetail>>({});
  // Per address: an answer that arrives after the partner opened another customer stays with its own customer.
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});
  // The search over the loaded customers, by wallet address or ref; it sends no request.
  const [query, setQuery] = useState('');
  // Raised by "Retry" after a failed load: the same load as a reload of the screen.
  const [retryKey, setRetryKey] = useState(0);
  const searchId = useId();

  // Every (re)load raises the attempt; an answer of an earlier attempt or after unmount changes nothing.
  const attemptRef = useRef(0);
  const detailRequestRef = useRef<Record<string, number>>({});

  function failureMessage(e: unknown, fallback: string): string {
    const message = onboardingFeeFailureMessage(e, fallback);
    return message === ONBOARDING_FEE_API_OFF ? translate('screens/partner', ONBOARDING_FEE_API_OFF) : message;
  }

  useEffect(() => {
    const attempt = ++attemptRef.current;
    // The earlier list and sums are not current any more (a fee was just assigned or removed): drop them, so a
    // failed reload never shows them next to its error and "Show more" starts again from the first page.
    setCustomers(undefined);
    setTotal(0);
    setCustomerOffset(0);
    setCommissionOffset(0);
    setHistoryOffsets({});
    setAccountTotal(undefined);
    setCommission(undefined);
    setListError(undefined);
    setCommissionError(undefined);
    setDetails({});
    setDetailErrors({});
    setOpenAddress(undefined);
    setIsLoadingMore(false);
    setIsLoadingMoreCommissions(false);
    setLoadingHistoryOf({});

    getCustomers(0, PARTNER_CUSTOMER_PAGE_SIZE)
      .then((list) => {
        if (attempt !== attemptRef.current) return;
        setCustomers(list.customers);
        setCustomerOffset(list.customers.length);
        setTotal(list.total);
        setAccountTotal(list.accountTotal);
      })
      .catch((e: unknown) => {
        if (attempt === attemptRef.current)
          setListError(failureMessage(e, translate('screens/partner', 'Failed to load your customers')));
      });

    getCommission()
      .then((summary) => {
        if (attempt !== attemptRef.current) return;
        setCommission(summary);
        setCommissionOffset(summary.commissions.length);
      })
      .catch((e: unknown) => {
        if (attempt === attemptRef.current)
          setCommissionError(failureMessage(e, translate('screens/partner', 'Failed to load your commission')));
      });

    return () => {
      attemptRef.current++;
    };
  }, [reloadKey, retryKey]);

  useEffect(() => {
    if (!copiedAddress) return;
    const timer = setTimeout(() => setCopiedAddress(undefined), ADDRESS_COPIED_MS);
    return () => clearTimeout(timer);
  }, [copiedAddress]);

  function copyAddress(address: string): void {
    copy(address);
    setCopiedAddress(address);
  }

  // Only offered below a loaded list, which it extends.
  async function loadMore(loaded: PartnerCustomer[], offset: number): Promise<void> {
    const attempt = attemptRef.current;
    setListError(undefined);
    setIsLoadingMore(true);
    try {
      const list = await getCustomers(offset, PARTNER_CUSTOMER_PAGE_SIZE);
      if (attempt !== attemptRef.current) return;
      setCustomers(appendNew(loaded, list.customers, (c) => c.address));
      setCustomerOffset(offset + list.customers.length);
      setTotal(list.total);
      setAccountTotal(list.accountTotal);
    } catch (e: unknown) {
      if (attempt === attemptRef.current)
        setListError(failureMessage(e, translate('screens/partner', 'Failed to load your customers')));
    } finally {
      if (attempt === attemptRef.current) setIsLoadingMore(false);
    }
  }

  // Only offered below a loaded commission list the API reports more commissions for. The sums come with every page
  // and replace the earlier ones.
  async function loadMoreCommissions(loaded: PartnerCommissionSummary, offset: number): Promise<void> {
    const attempt = attemptRef.current;
    setCommissionError(undefined);
    setIsLoadingMoreCommissions(true);
    try {
      const page = await getCommission({ skip: offset, take: PARTNER_HISTORY_PAGE_SIZE });
      if (attempt !== attemptRef.current) return;
      setCommission({ ...page, commissions: appendNew(loaded.commissions, page.commissions, byId) });
      setCommissionOffset(offset + page.commissions.length);
    } catch (e: unknown) {
      if (attempt === attemptRef.current)
        setCommissionError(failureMessage(e, translate('screens/partner', 'Failed to load your commission')));
    } finally {
      if (attempt === attemptRef.current) setIsLoadingMoreCommissions(false);
    }
  }

  // Only offered below an open customer whose buys or commissions the API reports more of: the next page of both,
  // appended to what is loaded. An answer after a reload changes nothing.
  async function loadMoreHistory(
    address: string,
    loaded: PartnerCustomerDetail,
    offsets: HistoryOffsets,
  ): Promise<void> {
    const attempt = attemptRef.current;
    setDetailErrors(({ [address]: _previous, ...others }) => others);
    setLoadingHistoryOf((current) => ({ ...current, [address]: true }));
    try {
      const page = await getCustomer(address, {
        transactionSkip: offsets.transactions,
        commissionSkip: offsets.commissions,
        take: PARTNER_HISTORY_PAGE_SIZE,
      });
      if (attempt !== attemptRef.current) return;
      setHistoryOffsets((current) => ({
        ...current,
        [address]: {
          transactions: offsets.transactions + page.transactions.length,
          commissions: offsets.commissions + page.commissions.length,
        },
      }));
      setDetails((current) => ({
        ...current,
        [address]: {
          ...page,
          transactions: appendNew(loaded.transactions, page.transactions, byId),
          commissions: appendNew(loaded.commissions, page.commissions, byId),
        },
      }));
    } catch (e: unknown) {
      if (attempt === attemptRef.current) {
        const message = failureMessage(e, translate('screens/partner', 'Failed to load the customer details'));
        setDetailErrors((current) => ({ ...current, [address]: message }));
      }
    } finally {
      if (attempt === attemptRef.current) setLoadingHistoryOf(({ [address]: _done, ...others }) => others);
    }
  }

  // Whether the API reports more entries of a history than are loaded; never without its total.
  function hasMore(loaded: number, total?: number): boolean {
    return total != null && loaded < total;
  }

  async function toggleDetails(address: string): Promise<void> {
    if (openAddress === address) {
      setOpenAddress(undefined);
      return;
    }

    setOpenAddress(address);
    if (details[address]) return;

    // Only the newest request of this address, of the current load, may write its answer: a customer that is
    // closed and opened again asks again, and the earlier answer arriving late changes nothing.
    const attempt = attemptRef.current;
    const request = (detailRequestRef.current[address] ?? 0) + 1;
    detailRequestRef.current[address] = request;
    const isCurrent = (): boolean => attempt === attemptRef.current && detailRequestRef.current[address] === request;

    setDetailErrors(({ [address]: _previous, ...others }) => others);
    try {
      const detail = await getCustomer(address);
      if (!isCurrent()) return;
      setDetails((current) => ({ ...current, [address]: detail }));
      setHistoryOffsets((current) => ({
        ...current,
        [address]: { transactions: detail.transactions.length, commissions: detail.commissions.length },
      }));
    } catch (e: unknown) {
      if (isCurrent()) {
        const message = failureMessage(e, translate('screens/partner', 'Failed to load the customer details'));
        setDetailErrors((current) => ({ ...current, [address]: message }));
      }
    }
  }

  // Up to eight decimals: a commission paid in crypto is often far below one unit.
  function amountText(amount?: number, asset?: string): string {
    if (amount == null) return '-';
    const value = amount.toLocaleString('de-CH', { maximumFractionDigits: 8 });
    return asset ? `${value} ${asset}` : value;
  }

  function chfText(amount?: number): string {
    return amount != null ? `CHF ${formatCurrency(amount, 2, 2)}` : '-';
  }

  function eurText(amount?: number): string {
    return amount != null ? `EUR ${formatCurrency(amount, 2, 2)}` : '-';
  }

  function chargeParams(charge: PartnerOnboardingFeeCharge): Record<string, string> {
    return {
      amount: formatChf(charge.amount),
      id: String(charge.transactionId),
      date: formatSwissDate(charge.date),
    };
  }

  // An amount of a row: the currency in a quieter colour before the digits; the line breaks only between the two.
  function money(currency: string, amount?: number): JSX.Element {
    if (amount == null) return <span className={FIGURE}>-</span>;
    return (
      <span className={FIGURE}>
        <span className="whitespace-nowrap text-dfxGray-800">{currency}</span>{' '}
        <span className="whitespace-nowrap">{formatCurrency(amount, 2, 2)}</span>
      </span>
    );
  }

  function feeBadge(state: PartnerOnboardingFeeState): JSX.Element {
    return (
      <span
        className={`inline-flex w-fit items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${FEE_STATE_BADGES[state]}`}
      >
        {translate('screens/partner', FEE_STATE_LABELS[state])}
      </span>
    );
  }

  // A wallet address on one line: shortened in the middle where it is long, with the full address for a screen reader
  // and as the tooltip. The full address also stays in the text of the row, so a search of the page finds it.
  function addressText(address: string, className: string, Tag: 'p' | 'span' = 'p'): JSX.Element {
    const short = shortAddress(address);
    if (short === address) return <Tag className={`font-mono ${className}`}>{address}</Tag>;
    return (
      <Tag className={`font-mono whitespace-nowrap ${className}`} title={address}>
        <span aria-hidden="true">{short}</span>
        <span className="sr-only">{address}</span>
      </Tag>
    );
  }

  function copyButton(address: string): JSX.Element {
    const copied = copiedAddress === address;
    const label = copied
      ? translate('screens/partner', 'Address copied')
      : translate('screens/partner', 'Copy address');
    return (
      <button
        type="button"
        className={ROW_COPY_BUTTON}
        aria-label={label}
        title={label}
        onClick={() => copyAddress(address)}
      >
        {copied ? <MdCheck aria-hidden="true" /> : <MdContentCopy aria-hidden="true" />}
      </button>
    );
  }

  // The warning of a fee charged more than once, short enough for the row; the details say it in full.
  function repeatedChargeWarning(chargeCount: number): JSX.Element {
    return (
      <span
        data-testid="partner-customer-repeated-charge"
        className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-full bg-dfxRed-100/10 px-2 py-0.5 text-xs font-semibold text-dfxRed-100"
      >
        <MdWarning aria-hidden="true" />
        {translate('screens/partner', 'Charged {{count}} times', { count: String(chargeCount) })}
      </span>
    );
  }

  // Whether charges exist that the current state does not name: a fee assigned after earlier charges, or a fee removed
  // after it was charged. Charges stay when a fee changes, so such a customer is never shown as one who never paid.
  function hasEarlierCharges({ state, chargeCount }: PartnerCustomer['onboardingFee']): boolean {
    return state !== PartnerOnboardingFeeState.CHARGED && chargeCount > 0;
  }

  // The fee of a customer in its row: its state and amount, the Charged state of earlier charges the current state does
  // not name, and a warning when the fee was charged more than once. The charges themselves are in the details.
  function renderFee(customer: PartnerCustomer): JSX.Element {
    const { state, amount, chargeCount } = customer.onboardingFee;
    const earlierCharges = hasEarlierCharges(customer.onboardingFee);

    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {feeBadge(state)}
        {amount != null && (
          <span className="whitespace-nowrap text-sm font-semibold tabular-nums">{formatChf(amount)}</span>
        )}
        {earlierCharges && feeBadge(PartnerOnboardingFeeState.CHARGED)}
        {chargeCount > 1 && repeatedChargeWarning(chargeCount)}
      </div>
    );
  }

  // The fee of a customer in full, in its details: state and amount, every charge the API reports, so no amount the
  // customer paid is left out, the warning of a repeated charge in a sentence, and who manages the fee. A fee assigned
  // after earlier ones were charged shows those charges too, under their own state. The charges keep the order the API
  // sends them, oldest first; the frontend does not re-order them. A charge known by its count only (no entry) shows
  // the state alone.
  function renderFeeDetail(customer: PartnerCustomer, canManage: boolean): JSX.Element {
    const { state, amount, chargeCount, charges } = customer.onboardingFee;
    const earlierCharges = hasEarlierCharges(customer.onboardingFee);

    return (
      <div className="flex flex-col gap-1.5 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          {feeBadge(state)}
          {amount != null && <span className="font-semibold tabular-nums">{formatChf(amount)}</span>}
          {earlierCharges && feeBadge(PartnerOnboardingFeeState.CHARGED)}
        </div>
        {!!charges.length && (
          <ul aria-label={translate('screens/partner', 'Charged')} className="flex flex-col gap-0.5 tabular-nums">
            {charges.map((charge, index) => (
              <li key={`${charge.transactionId}-${index}`} className="text-dfxGray-800">
                {translate('screens/partner', '{{amount}} on transaction {{id}} ({{date}})', chargeParams(charge))}
              </li>
            ))}
          </ul>
        )}
        {chargeCount > 1 && (
          <p className="font-medium text-dfxRed-100">
            {translate('screens/partner', 'The onboarding fee was charged {{count}} times.', {
              count: String(chargeCount),
            })}
          </p>
        )}
        {!canManage && (
          <p className="text-dfxGray-800">
            {translate('screens/partner', 'The onboarding fee of this customer is managed through its ref.')}
          </p>
        )}
      </div>
    );
  }

  function renderCommissions(commissions: PartnerCommission[]): JSX.Element {
    if (!commissions.length)
      return <p className="text-dfxGray-800 text-sm">{translate('screens/partner', 'No commission yet.')}</p>;

    return (
      <ul className="w-full flex flex-col divide-y divide-dfxGray-400 text-sm">
        {commissions.map((c) => (
          <li key={c.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 text-dfxBlue-800 tabular-nums">
            <span>{formatSwissDate(c.date)}</span>
            {c.customerAddress ? (
              addressText(c.customerAddress, '', 'span')
            ) : (
              <span>{translate('screens/partner', 'Referral credit payout')}</span>
            )}
            <span>{chfText(c.amountChf)}</span>
            <span>{amountText(c.amount, c.asset)}</span>
            <span>{translate('screens/partner', COMMISSION_STATE_LABELS[c.state])}</span>
            {c.ref && <span>{translate('screens/partner', 'Ref: {{ref}}', { ref: c.ref })}</span>}
          </li>
        ))}
      </ul>
    );
  }

  function renderDetail(address: string, detail: PartnerCustomerDetail, offsets: HistoryOffsets): JSX.Element {
    const hasMoreHistory =
      hasMore(offsets.transactions, detail.transactionTotal) || hasMore(offsets.commissions, detail.commissionTotal);

    return (
      <div className="w-full flex flex-col gap-3">
        <h4 className="text-dfxBlue-800 font-semibold text-sm">{translate('screens/partner', 'Buys')}</h4>
        {detail.transactions.length ? (
          <ul className="w-full flex flex-col divide-y divide-dfxGray-400 text-sm">
            {detail.transactions.map((t) => (
              <li
                key={t.id}
                className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 text-dfxBlue-800 tabular-nums"
              >
                <span>{formatSwissDate(t.date)}</span>
                <span>{amountText(t.inputAmount, t.inputAsset)}</span>
                <span>{translate('screens/partner', TRANSACTION_STATE_LABELS[t.state])}</span>
                <span>
                  {translate('screens/partner', 'Fee')}: {amountText(t.feeAmount, t.feeAsset)}
                </span>
                <span>
                  {translate('screens/partner', 'Commission')}: {eurText(t.commissionEur)}
                </span>
                {t.onboardingFeeCharged && (
                  <span className="text-dfxRed-100">{translate('screens/partner', 'Onboarding fee charged')}</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-dfxGray-800 text-sm">{translate('screens/partner', 'No buys yet.')}</p>
        )}

        <h4 className="text-dfxBlue-800 font-semibold text-sm">{translate('screens/partner', 'Commission')}</h4>
        {renderCommissions(detail.commissions)}

        {hasMoreHistory && (
          <button
            type="button"
            className={`${LINK_BUTTON} self-start`}
            onClick={() => loadMoreHistory(address, detail, offsets)}
            disabled={!!loadingHistoryOf[address]}
          >
            {translate('screens/partner', 'Show more history')}
          </button>
        )}
      </div>
    );
  }

  // The commission of each ref of the partner account, sent only by the account-wide overview: the CHF rewards and,
  // apart from them, the EUR credit not yet paid out.
  function renderRefCommissions(refs: PartnerRefCommission[]): JSX.Element {
    return (
      <div className={`${CARD} flex flex-col gap-2 px-4 py-3 text-sm text-dfxBlue-800`}>
        <h3 className="text-sm font-semibold">{translate('screens/partner', 'Commission per ref')}</h3>
        <ul className="w-full flex flex-col gap-1 tabular-nums">
          {refs.map((r) => (
            <li key={r.ref} data-testid="partner-ref-commission">
              {translate('screens/partner', '{{ref}}: total {{total}}, credit not yet paid out {{credit}}', {
                ref: r.ref,
                total: chfText(r.totalChf),
                credit: eurText(r.openCreditEur),
              })}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  // The customers the search finds among the loaded ones: a part of the wallet address or of the ref, in any case.
  function matches(customer: PartnerCustomer, needle: string): boolean {
    return customer.address.toLowerCase().includes(needle) || !!customer.ref?.toLowerCase().includes(needle);
  }

  function renderCustomer(customer: PartnerCustomer): JSX.Element {
    const { address } = customer;
    const isOpen = openAddress === address;
    const detailId = `${searchId}-detail-${address}`;
    // The account-wide overview names the customers whose fee the caller may manage; without it the actions are
    // offered for every customer.
    const canManage = customer.canManageOnboardingFee !== false;
    // Removal is offered where there is a fee to remove; a customer without one keeps only the assignment.
    const hasFee = customer.onboardingFee.state !== PartnerOnboardingFeeState.NOT_ASSIGNED;

    return (
      <li
        key={address}
        data-testid="partner-customer"
        className={`grid grid-cols-3 gap-x-3 gap-y-2 px-4 py-3 lg:items-center ${ROW_GRID}`}
      >
        <div className="col-span-3 flex min-w-0 flex-col lg:col-span-1">
          <div className="flex min-w-0 items-center gap-1">
            {addressText(address, 'min-w-0 truncate text-sm font-medium text-dfxBlue-800')}
            {copyButton(address)}
          </div>
          {showCustomerNames && <VipPartnerCustomerName customer={customer} />}
          <div className="flex flex-wrap gap-x-3 text-xs text-dfxGray-800">
            {customer.ref && (
              <p className="font-medium text-dfxBlue-800">
                {translate('screens/partner', 'Ref: {{ref}}', { ref: customer.ref })}
              </p>
            )}
            <p>
              {translate('screens/partner', 'Registered on {{date}}', { date: formatSwissDate(customer.registered) })}
            </p>
          </div>
        </div>

        <div className="col-span-3 flex flex-col gap-1 lg:col-span-1">
          <span className={CELL_LABEL}>{translate('screens/partner', 'Onboarding fee')}</span>
          {renderFee(customer)}
        </div>

        <div className="flex flex-col gap-0.5 lg:text-right">
          <span className={CELL_LABEL}>{translate('screens/partner', 'Buys')}</span>
          <span className={FIGURE}>{customer.transactionCount}</span>
        </div>

        <div data-testid="partner-customer-commission" className="flex flex-col gap-0.5 lg:text-right">
          <span className={CELL_LABEL}>{translate('screens/partner', 'Commission')}</span>
          {money('EUR', customer.commissionEur)}
        </div>

        <div data-testid="partner-customer-bonus" className="flex flex-col gap-0.5 lg:text-right">
          <span className={CELL_LABEL}>{translate('screens/partner', 'Bonus')}</span>
          {money('CHF', customer.bonusChf)}
        </div>

        <div
          data-testid="partner-customer-actions"
          className="col-span-3 flex min-w-0 flex-wrap items-center gap-2 lg:col-span-1 lg:justify-end"
        >
          {canManage ? (
            <>
              <button
                type="button"
                className={`${ROW_PRIMARY_BUTTON} flex-1 lg:flex-none`}
                onClick={() => onAssign(customer)}
                disabled={isSaving}
              >
                {translate('screens/partner', 'Assign fee')}
              </button>
              {hasFee && (
                <button
                  type="button"
                  className={ROW_SECONDARY_BUTTON}
                  onClick={() => onRemove(address)}
                  disabled={isSaving}
                >
                  {translate('screens/partner', 'Remove fee')}
                </button>
              )}
            </>
          ) : (
            // The reason in full is in the details; the row says it in a few words.
            <p className="min-w-0 flex-1 text-xs text-dfxGray-800 lg:flex-none lg:text-right">
              {translate('screens/partner', 'Managed via ref')}
            </p>
          )}
          <button
            type="button"
            className={ROW_ICON_BUTTON}
            aria-expanded={isOpen}
            aria-controls={detailId}
            aria-label={
              isOpen ? translate('screens/partner', 'Hide details') : translate('screens/partner', 'Show details')
            }
            title={isOpen ? translate('screens/partner', 'Hide details') : translate('screens/partner', 'Show details')}
            onClick={() => toggleDetails(address)}
          >
            <MdExpandMore aria-hidden="true" className={`text-xl transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {isOpen && (
          <div id={detailId} className="col-span-3 flex flex-col gap-3 border-t border-dfxGray-400 pt-3 lg:col-span-6">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-xs font-medium text-dfxGray-800">
                  {translate('screens/partner', 'Wallet address')}
                </dt>
                <dd className="flex min-w-0 items-start gap-1">
                  <code className="min-w-0 break-all font-mono text-dfxBlue-800">{address}</code>
                  {copyButton(address)}
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-xs font-medium text-dfxGray-800">
                  {translate('screens/partner', 'Onboarding fee')}
                </dt>
                <dd>{renderFeeDetail(customer, canManage)}</dd>
              </div>
            </dl>
            {detailErrors[address] && <ErrorHint message={detailErrors[address]} />}
            {details[address] && renderDetail(address, details[address], historyOffsets[address])}
          </div>
        )}
      </li>
    );
  }

  function renderCustomers(loaded: PartnerCustomer[]): JSX.Element {
    const needle = query.trim().toLowerCase();
    const shown = needle ? loaded.filter((customer) => matches(customer, needle)) : loaded;

    return (
      <>
        <div className="relative">
          <label htmlFor={searchId} className="sr-only">
            {translate('screens/partner', 'Search customers')}
          </label>
          <MdSearch
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xl text-dfxGray-800"
          />
          <input
            id={searchId}
            type="search"
            autoComplete="off"
            spellCheck={false}
            className={`${INPUT} pl-10`}
            placeholder={translate('screens/partner', 'Search by wallet address or ref')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {needle && customerOffset < total && (
          <p className="text-xs text-dfxGray-800">
            {translate(
              'screens/partner',
              'The search covers the {{count}} loaded customers. Show more to search all {{total}}.',
              { count: String(loaded.length), total: String(total) },
            )}
          </p>
        )}

        {shown.length ? (
          <div className={`${CARD} overflow-hidden`}>
            <div
              aria-hidden="true"
              className={`hidden border-b border-dfxGray-400 bg-dfxGray-300 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-dfxGray-800 lg:grid ${ROW_GRID}`}
            >
              <span>{translate('screens/partner', 'Customer')}</span>
              <span>{translate('screens/partner', 'Onboarding fee')}</span>
              <span className="text-right">{translate('screens/partner', 'Buys')}</span>
              <span className="text-right">{translate('screens/partner', 'Commission')}</span>
              <span className="text-right">{translate('screens/partner', 'Bonus')}</span>
              <span />
            </div>
            <ul
              aria-label={translate('screens/partner', 'Your customers')}
              className="flex flex-col divide-y divide-dfxGray-400 text-dfxBlue-800"
            >
              {shown.map(renderCustomer)}
            </ul>
          </div>
        ) : (
          <div className={`${CARD} flex flex-col items-center gap-3 px-4 py-8 text-center`}>
            <p className="text-sm text-dfxGray-800">
              {translate('screens/partner', 'No customer matches your search.')}
            </p>
            <button type="button" className={LINK_BUTTON} onClick={() => setQuery('')}>
              {translate('screens/partner', 'Clear search')}
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <div data-testid="partner-customer-overview" className="w-full flex flex-col gap-8">
      {/* A screen reader hears that the address is on the clipboard; the button's new label alone is not announced. */}
      <span data-testid="partner-copy-status" aria-live="polite" className="sr-only">
        {copiedAddress ? translate('screens/partner', 'Address copied') : ''}
      </span>
      <section aria-labelledby={`${searchId}-customers`} className="w-full flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id={`${searchId}-customers`} className="text-dfxBlue-800 font-semibold text-lg">
            {translate('screens/partner', 'Your customers')}
          </h2>
          {!!customers?.length && accountTotal != null && (
            <p className="text-sm text-dfxGray-800">
              {translate('screens/partner', 'Wallets: {{wallets}}, customer accounts: {{accounts}}', {
                wallets: String(total),
                accounts: String(accountTotal),
              })}
            </p>
          )}
        </div>

        {listError && (
          <div className={`${CARD} flex flex-col items-start gap-3 p-4`}>
            <ErrorHint message={listError} />
            {!customers && (
              <button type="button" className={LINK_BUTTON} onClick={() => setRetryKey((key) => key + 1)}>
                {translate('general/actions', 'Retry')}
              </button>
            )}
          </div>
        )}

        {!customers && !listError && (
          <div role="status" className={`${CARD} flex flex-col gap-3 p-4`}>
            <span className="sr-only">{translate('screens/partner', 'Loading your customers…')}</span>
            {[0, 1, 2].map((row) => (
              <div key={row} aria-hidden="true" className="h-12 w-full animate-pulse rounded-md bg-dfxGray-300" />
            ))}
          </div>
        )}

        {customers && !customers.length && (
          <div className={`${CARD} px-4 py-8 text-center`}>
            <p className="text-sm text-dfxGray-800">{translate('screens/partner', 'You have no customers yet.')}</p>
          </div>
        )}

        {!!customers?.length && renderCustomers(customers)}

        {customers && customerOffset < total && (
          <button
            type="button"
            className={`${LINK_BUTTON} self-center`}
            onClick={() => loadMore(customers, customerOffset)}
            disabled={isLoadingMore}
          >
            {translate('screens/partner', 'Show more')}
          </button>
        )}
      </section>

      <section aria-labelledby={`${searchId}-commission`} className="w-full flex flex-col gap-3">
        <h2 id={`${searchId}-commission`} className="text-dfxBlue-800 font-semibold text-lg">
          {translate('screens/partner', 'Your commission')}
        </h2>
        {commissionError && <ErrorHint message={commissionError} />}
        {commission && (
          <>
            <dl className="w-full grid grid-cols-2 gap-2 sm:grid-cols-5">
              {[
                ['Total', chfText(commission.totalChf)],
                ['Paid out', chfText(commission.completeChf)],
                ['Open', chfText(commission.openChf)],
                ['Failed', chfText(commission.failedChf)],
                ['Credit not yet paid out', eurText(commission.openCreditEur)],
              ].map(([label, value]) => (
                <div key={label} className={`${CARD} flex flex-col gap-1 px-3 py-2`}>
                  <dt className="text-xs font-medium text-dfxGray-800">{translate('screens/partner', label)}</dt>
                  <dd className="text-base font-semibold tabular-nums text-dfxBlue-800">{value}</dd>
                </div>
              ))}
            </dl>
            {commission.refs && renderRefCommissions(commission.refs)}
            <div className={`${CARD} px-4 py-1`}>{renderCommissions(commission.commissions)}</div>
            {hasMore(commissionOffset, commission.commissionTotal) && (
              <button
                type="button"
                className={`${LINK_BUTTON} self-center`}
                onClick={() => loadMoreCommissions(commission, commissionOffset)}
                disabled={isLoadingMoreCommissions}
              >
                {translate('screens/partner', 'Show more commissions')}
              </button>
            )}
          </>
        )}
      </section>
    </div>
  );
}
