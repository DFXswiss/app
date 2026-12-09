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
  PartnerTransactionState,
  usePartnerCustomers,
} from 'src/hooks/partner-customer.hook';
import { ONBOARDING_FEE_API_OFF, formatChf, onboardingFeeFailureMessage } from 'src/util/onboarding-fee.util';
import { formatCurrency, formatSwissDate } from 'src/util/utils';

// Customers one page loads; "Show more" loads the next page.
export const PARTNER_CUSTOMER_PAGE_SIZE = 20;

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
// partner's commission in total. Everything shown comes from the API, which also decides every state.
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
  const [isLoadingMore, setIsLoadingMore] = useState(false);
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
    setCommission(undefined);
    setListError(undefined);
    setCommissionError(undefined);
    setDetails({});
    setDetailErrors({});
    setOpenAddress(undefined);
    setIsLoadingMore(false);

    getCustomers(0, PARTNER_CUSTOMER_PAGE_SIZE)
      .then((list) => {
        if (attempt !== attemptRef.current) return;
        setCustomers(list.customers);
        setTotal(list.total);
      })
      .catch((e: unknown) => {
        if (attempt === attemptRef.current)
          setListError(failureMessage(e, translate('screens/partner', 'Failed to load your customers')));
      });

    getCommission()
      .then((summary) => {
        if (attempt === attemptRef.current) setCommission(summary);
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
  async function loadMore(loaded: PartnerCustomer[]): Promise<void> {
    const attempt = attemptRef.current;
    setListError(undefined);
    setIsLoadingMore(true);
    try {
      const list = await getCustomers(loaded.length, PARTNER_CUSTOMER_PAGE_SIZE);
      if (attempt !== attemptRef.current) return;
      setCustomers([...loaded, ...list.customers]);
      setTotal(list.total);
    } catch (e: unknown) {
      if (attempt === attemptRef.current)
        setListError(failureMessage(e, translate('screens/partner', 'Failed to load your customers')));
    } finally {
      if (attempt === attemptRef.current) setIsLoadingMore(false);
    }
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
      if (isCurrent()) setDetails((current) => ({ ...current, [address]: detail }));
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

  // Newest first by date; charges of the same date keep the newest the API lists (it lists them as they happened).
  function newestFirst(charges: PartnerOnboardingFeeCharge[]): PartnerOnboardingFeeCharge[] {
    return [...charges].reverse().sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  }

  // Every charge the API reports, so no amount the customer paid is left out. One charge keeps the one-line form
  // ("Charged: CHF 400 on transaction 210 (date)"); several name the state once and list each charge below it.
  // A charge known by its count only (no entry) shows the state alone.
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
                ...chargeParams(charges[0]),
              })
            : label}
        </p>
      );

    return (
      <div className="w-full flex flex-col gap-1 text-sm text-dfxBlue-800">
        <p>
          {prefix}: {label}
        </p>
        <ul className="flex flex-col gap-1 pl-4 list-disc">
          {newestFirst(charges).map((charge, index) => (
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
          </li>
        ))}
      </ul>
    );
  }

  function renderDetail(detail: PartnerCustomerDetail): JSX.Element {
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
            {renderCommissions(commission.commissions)}
          </>
        )}
      </section>

      <section className="w-full flex flex-col gap-4">
        <h2 className="text-dfxBlue-800 font-semibold text-base">{translate('screens/partner', 'Your customers')}</h2>
        {listError && <ErrorHint message={listError} />}
        {customers && !customers.length && (
          <p className="text-dfxGray-700">{translate('screens/partner', 'You have no customers yet.')}</p>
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
                  <button
                    type="button"
                    className="px-3 py-1 text-sm text-dfxBlue-800 border border-dfxGray-400 rounded-md bg-white hover:bg-dfxGray-300 disabled:opacity-50"
                    onClick={() => onAssign(customer.address)}
                    disabled={isSaving}
                  >
                    {translate('screens/partner', 'Set fee')}
                  </button>
                  {/* Offered for every customer: the API decides whether there is a fee to remove. */}
                  <button
                    type="button"
                    className="px-3 py-1 text-sm text-dfxBlue-800 border border-dfxGray-400 rounded-md bg-white hover:bg-dfxGray-300 disabled:opacity-50"
                    onClick={() => onRemove(customer.address)}
                    disabled={isSaving}
                  >
                    {translate('screens/partner', 'Remove fee')}
                  </button>
                </div>

                {openAddress === customer.address && detailErrors[customer.address] && (
                  <ErrorHint message={detailErrors[customer.address]} />
                )}
                {openAddress === customer.address &&
                  details[customer.address] &&
                  renderDetail(details[customer.address])}
              </li>
            ))}
          </ul>
        )}

        {customers && customers.length < total && (
          <button
            type="button"
            className="px-3 py-1 text-sm text-dfxBlue-800 border border-dfxGray-400 rounded-md bg-white hover:bg-dfxGray-300 disabled:opacity-50"
            onClick={() => loadMore(customers)}
            disabled={isLoadingMore}
          >
            {translate('screens/partner', 'Show more')}
          </button>
        )}
      </section>
    </div>
  );
}
