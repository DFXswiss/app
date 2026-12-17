import { useEffect, useRef, useState, type JSX } from 'react';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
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

// Customers one page loads; "Show more" loads the next page.
export const PARTNER_CUSTOMER_PAGE_SIZE = 20;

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
  onAssign: (address: string) => void;
  onRemove: (address: string) => void;
}

const FEE_STATE_LABELS: Record<PartnerOnboardingFeeState, string> = {
  [PartnerOnboardingFeeState.NOT_ASSIGNED]: 'Not assigned',
  [PartnerOnboardingFeeState.ASSIGNED]: 'Assigned, not yet charged',
  [PartnerOnboardingFeeState.CHARGED]: 'Charged',
};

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
}: PartnerCustomerOverviewProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { getCustomers, getCustomer, getCommission } = usePartnerCustomers();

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
  }, [reloadKey]);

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

  // Every charge the API reports, so no amount the customer paid is left out. One charge keeps the one-line form
  // ("Charged: CHF 400 on transaction 210 (date)"); several name the state once and list each charge below it,
  // in the order the API sends them, oldest first. A charge known by its count only (no entry) shows the state alone.
  function renderCharges(charges: PartnerOnboardingFeeCharge[]): JSX.Element {
    const prefix = translate('screens/partner', 'Onboarding fee');
    const label = translate('screens/partner', FEE_STATE_LABELS[PartnerOnboardingFeeState.CHARGED]);

    if (charges.length < 2)
      return (
        <p className="text-sm text-dfxBlue-800">
          {prefix}:{' '}
          {charges.length
            ? translate('screens/partner', '{{state}}: {{amount}} on transaction {{id}} ({{date}})', {
                state: label,
                // The API sends the charges oldest first, so the last entry is the newest (here the only one).
                ...chargeParams(charges[charges.length - 1]),
              })
            : label}
        </p>
      );

    return (
      <div className="w-full flex flex-col gap-1 text-sm text-dfxBlue-800">
        <p>
          {prefix}: {label}
        </p>
        {/* In the order the API sends them, oldest first; the frontend does not re-order them. */}
        <ul className="flex flex-col gap-1 pl-4 list-disc">
          {charges.map((charge, index) => (
            <li key={`${charge.transactionId}-${index}`}>
              {translate('screens/partner', '{{amount}} on transaction {{id}} ({{date}})', chargeParams(charge))}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  function renderFee(customer: PartnerCustomer): JSX.Element {
    const { state, amount, charges } = customer.onboardingFee;
    if (state === PartnerOnboardingFeeState.CHARGED && charges.length) return renderCharges(charges);

    const label = translate('screens/partner', FEE_STATE_LABELS[state]);
    return (
      <p className="text-sm text-dfxBlue-800">
        {translate('screens/partner', 'Onboarding fee')}: {amount != null ? `${label}: ${formatChf(amount)}` : label}
      </p>
    );
  }

  // A fee assigned after earlier ones were charged: the assigned fee is not yet charged, the earlier ones were,
  // so every earlier charge is shown next to the assigned fee instead of being left out.
  function renderEarlierCharges(customer: PartnerCustomer): JSX.Element | null {
    const { state, chargeCount, charges } = customer.onboardingFee;
    if (state !== PartnerOnboardingFeeState.ASSIGNED || chargeCount < 1) return null;
    return renderCharges(charges);
  }

  function renderCommissions(commissions: PartnerCommission[]): JSX.Element {
    if (!commissions.length)
      return <p className="text-dfxGray-700 text-sm">{translate('screens/partner', 'No commission yet.')}</p>;

    return (
      <ul className="w-full flex flex-col gap-1 text-sm">
        {commissions.map((c) => (
          <li key={c.id} className="flex flex-wrap justify-between gap-2 text-dfxBlue-800">
            <span>{formatSwissDate(c.date)}</span>
            <span className="break-all">
              {c.customerAddress ?? translate('screens/partner', 'Referral credit payout')}
            </span>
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
      <div className="w-full flex flex-col gap-3 pt-2">
        <h4 className="text-dfxBlue-800 font-semibold text-sm">{translate('screens/partner', 'Buys')}</h4>
        {detail.transactions.length ? (
          <ul className="w-full flex flex-col gap-1 text-sm">
            {detail.transactions.map((t) => (
              <li key={t.id} className="flex flex-wrap justify-between gap-2 text-dfxBlue-800">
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
          <p className="text-dfxGray-700 text-sm">{translate('screens/partner', 'No buys yet.')}</p>
        )}

        <h4 className="text-dfxBlue-800 font-semibold text-sm">{translate('screens/partner', 'Commission')}</h4>
        {renderCommissions(detail.commissions)}

        {hasMoreHistory && (
          <button
            type="button"
            className="px-3 py-1 text-sm text-dfxBlue-800 border border-dfxGray-400 rounded-md bg-white hover:bg-dfxGray-300 disabled:opacity-50"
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
      <div className="w-full flex flex-col gap-1 text-sm text-dfxBlue-800">
        <h3 className="font-semibold">{translate('screens/partner', 'Commission per ref')}</h3>
        <ul className="w-full flex flex-col gap-1">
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

  // The root carries the gap of the screen's stack (gap 6), so both sections keep their spacing.
  return (
    <div data-testid="partner-customer-overview" className="w-full flex flex-col gap-6">
      <section className="w-full flex flex-col gap-4">
        <h2 className="text-dfxBlue-800 font-semibold text-base">{translate('screens/partner', 'Your commission')}</h2>
        {commissionError && <ErrorHint message={commissionError} />}
        {commission && (
          <>
            <dl className="w-full grid grid-cols-2 gap-2 text-sm text-dfxBlue-800">
              <dt>{translate('screens/partner', 'Total')}</dt>
              <dd className="text-right">{chfText(commission.totalChf)}</dd>
              <dt>{translate('screens/partner', 'Paid out')}</dt>
              <dd className="text-right">{chfText(commission.completeChf)}</dd>
              <dt>{translate('screens/partner', 'Open')}</dt>
              <dd className="text-right">{chfText(commission.openChf)}</dd>
              <dt>{translate('screens/partner', 'Failed')}</dt>
              <dd className="text-right">{chfText(commission.failedChf)}</dd>
              <dt>{translate('screens/partner', 'Credit not yet paid out')}</dt>
              <dd className="text-right">{eurText(commission.openCreditEur)}</dd>
            </dl>
            {commission.refs && renderRefCommissions(commission.refs)}
            {renderCommissions(commission.commissions)}
            {hasMore(commissionOffset, commission.commissionTotal) && (
              <button
                type="button"
                className="px-3 py-1 text-sm text-dfxBlue-800 border border-dfxGray-400 rounded-md bg-white hover:bg-dfxGray-300 disabled:opacity-50"
                onClick={() => loadMoreCommissions(commission, commissionOffset)}
                disabled={isLoadingMoreCommissions}
              >
                {translate('screens/partner', 'Show more commissions')}
              </button>
            )}
          </>
        )}
      </section>

      <section className="w-full flex flex-col gap-4">
        <h2 className="text-dfxBlue-800 font-semibold text-base">{translate('screens/partner', 'Your customers')}</h2>
        {listError && <ErrorHint message={listError} />}
        {customers && !customers.length && (
          <p className="text-dfxGray-700">{translate('screens/partner', 'You have no customers yet.')}</p>
        )}
        {!!customers?.length && accountTotal != null && (
          <p className="text-sm text-dfxGray-700">
            {translate('screens/partner', 'Wallets: {{wallets}}, customer accounts: {{accounts}}', {
              wallets: String(total),
              accounts: String(accountTotal),
            })}
          </p>
        )}

        {!!customers?.length && (
          <ul className="w-full flex flex-col gap-3">
            {customers.map((customer) => (
              <li
                key={customer.address}
                data-testid="partner-customer"
                className="w-full flex flex-col gap-2 p-3 border border-dfxGray-400 rounded-md"
              >
                <p className="text-dfxBlue-800 font-semibold break-all">{customer.address}</p>
                <p className="text-sm text-dfxGray-700">
                  {translate('screens/partner', 'Registered on {{date}}', {
                    date: formatSwissDate(customer.registered),
                  })}
                </p>
                {customer.ref && (
                  <p className="text-sm text-dfxGray-700">
                    {translate('screens/partner', 'Ref: {{ref}}', { ref: customer.ref })}
                  </p>
                )}
                {renderFee(customer)}
                {renderEarlierCharges(customer)}
                {customer.onboardingFee.chargeCount > 1 && (
                  <p className="text-sm text-dfxRed-100">
                    {translate('screens/partner', 'The onboarding fee was charged {{count}} times.', {
                      count: String(customer.onboardingFee.chargeCount),
                    })}
                  </p>
                )}
                <p className="text-sm text-dfxBlue-800">
                  {translate('screens/partner', 'Buys: {{count}}, commission: {{commission}}, bonus: {{bonus}}', {
                    count: String(customer.transactionCount),
                    commission: eurText(customer.commissionEur),
                    bonus: chfText(customer.bonusChf),
                  })}
                </p>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="px-3 py-1 text-sm text-dfxBlue-800 border border-dfxGray-400 rounded-md bg-white hover:bg-dfxGray-300"
                    onClick={() => toggleDetails(customer.address)}
                  >
                    {openAddress === customer.address
                      ? translate('screens/partner', 'Hide details')
                      : translate('screens/partner', 'Show details')}
                  </button>
                  {/* The account-wide overview names the customers whose fee the caller may manage; without it the
                      actions are offered for every customer and the API decides whether there is a fee to remove. */}
                  {customer.canManageOnboardingFee !== false && (
                    <>
                      <button
                        type="button"
                        className="px-3 py-1 text-sm text-dfxBlue-800 border border-dfxGray-400 rounded-md bg-white hover:bg-dfxGray-300 disabled:opacity-50"
                        onClick={() => onAssign(customer.address)}
                        disabled={isSaving}
                      >
                        {translate('screens/partner', 'Set fee')}
                      </button>
                      <button
                        type="button"
                        className="px-3 py-1 text-sm text-dfxBlue-800 border border-dfxGray-400 rounded-md bg-white hover:bg-dfxGray-300 disabled:opacity-50"
                        onClick={() => onRemove(customer.address)}
                        disabled={isSaving}
                      >
                        {translate('screens/partner', 'Remove fee')}
                      </button>
                    </>
                  )}
                </div>
                {customer.canManageOnboardingFee === false && (
                  <p className="text-sm text-dfxGray-700">
                    {translate('screens/partner', 'The onboarding fee of this customer is managed through its ref.')}
                  </p>
                )}

                {openAddress === customer.address && detailErrors[customer.address] && (
                  <ErrorHint message={detailErrors[customer.address]} />
                )}
                {openAddress === customer.address &&
                  details[customer.address] &&
                  renderDetail(customer.address, details[customer.address], historyOffsets[customer.address])}
              </li>
            ))}
          </ul>
        )}

        {customers && customerOffset < total && (
          <button
            type="button"
            className="px-3 py-1 text-sm text-dfxBlue-800 border border-dfxGray-400 rounded-md bg-white hover:bg-dfxGray-300 disabled:opacity-50"
            onClick={() => loadMore(customers, customerOffset)}
            disabled={isLoadingMore}
          >
            {translate('screens/partner', 'Show more')}
          </button>
        )}
      </section>
    </div>
  );
}
