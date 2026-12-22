import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { useEffect, useRef, useState } from 'react';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import { BuyCandidateRoute, UnassignedBankTx } from 'src/hooks/bank-tx-assignment.hook';
import { useCompliance, UserSearchResult } from 'src/hooks/compliance.hook';

interface BankTxRoutePickerProps {
  entry: UnassignedBankTx;
  // the buy route id of the form, as text ('' while none is chosen)
  value: string;
  onChange: (buyId: string) => void;
  disabled?: boolean;
}

interface Customer {
  id: number;
  name?: string;
  kycLevel?: number;
}

const fieldClass = 'px-2 py-1.5 text-sm border border-dfxGray-400 rounded bg-white text-dfxBlue-800 w-full';
const linkClass = 'text-xs text-dfxBlue-800 underline hover:text-dfxBlue-400 disabled:opacity-50';
const labelClass = 'text-xs font-semibold text-dfxBlue-800';

// "USDC · Ethereum · 1878-3DE1-3189": what staff recognise a route by.
export function routeLabel(route: BuyCandidateRoute): string {
  return [route.assetName, route.blockchain, route.bankUsage].filter(Boolean).join(' · ');
}

function nameTokens(name?: string): string[] {
  return (name ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1);
}

// A hint only: every word of the shorter name appears in the other, in any order ("MUSTER MAX" and "Max Muster AG").
export function nameMatchesSender(name: string | undefined, senderName: string | undefined): boolean {
  const candidate = nameTokens(name);
  const sender = nameTokens(senderName);
  if (!candidate.length || !sender.length) return false;

  const [shorter, longer] = candidate.length <= sender.length ? [candidate, sender] : [sender, candidate];
  return shorter.every((token) => longer.includes(token));
}

// The candidates whose name matches the sender of the credit first, each group in the order of the search.
export function sortBySenderName(candidates: UserSearchResult[], senderName?: string): UserSearchResult[] {
  const matching = candidates.filter((c) => nameMatchesSender(c.name, senderName));
  return [...matching, ...candidates.filter((c) => !matching.includes(c))];
}

// The route to preselect: the suggested one when the customer has it, else the only one.
export function preselectedRoute(routes: BuyCandidateRoute[], suggestedId?: number): string {
  if (suggestedId != null && routes.some((route) => route.id === suggestedId)) return String(suggestedId);
  return routes.length === 1 ? String(routes[0].id) : '';
}

/**
 * Step 1 customer, step 2 buy route of the staff assignment of an unassigned credit to a buy route. The customer comes
 * from the API's suggestion with its routes (GET bankTx/unassigned, buyCandidateRoutes) or is searched with the staff
 * search (GET support?key=), whose routes come from the customer detail (GET support/:id). It only fills the route id
 * of the form; saving stays the explicit click of the form. The screen keys it by the credit, so an answer that arrives
 * after another credit was opened lands in an unmounted picker, and every request carries an attempt number, so an
 * answer for a customer that was changed meanwhile is dropped.
 */
export function BankTxRoutePicker({ entry, value, onChange, disabled }: BankTxRoutePickerProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { search, getUserData } = useCompliance();

  const suggested = entry.buyCandidateUserDataId;
  const [customer, setCustomer] = useState<Customer | undefined>(suggested != null ? { id: suggested } : undefined);
  const [routes, setRoutes] = useState<BuyCandidateRoute[] | undefined>(
    suggested != null ? entry.buyCandidateRoutes : undefined,
  );
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<UserSearchResult[]>();
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [manual, setManual] = useState(false);

  const attempt = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // When the picker opens and whenever a customer's routes arrive, the form takes the preselected route or none (also an
  // id typed before the type became BuyCrypto is cleared), so it never holds an id the list does not show.
  useEffect(() => {
    if (!manual) onChange(routes ? preselectedRoute(routes, entry.buyCandidateId) : '');
    // runs only when the routes arrive: the manual switch and the form's callback must not choose a route again
  }, [routes]);

  async function run<T>(request: () => Promise<T>, apply: (result: T) => void): Promise<void> {
    const current = ++attempt.current;
    setIsBusy(true);
    setError(undefined);
    try {
      const result = await request();
      if (mounted.current && current === attempt.current) apply(result);
    } catch (e: unknown) {
      if (mounted.current && current === attempt.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mounted.current && current === attempt.current) setIsBusy(false);
    }
  }

  function changeCustomer(): void {
    attempt.current++;
    setCustomer(undefined);
    setRoutes(undefined);
    setCandidates(undefined);
    setError(undefined);
    setIsBusy(false);
    // the routes effect clears the chosen route (not an id typed in the manual mode)
  }

  function searchCustomers(): void {
    const key = query.trim();
    if (!key) return;

    void run(
      () => search(key),
      (result) => setCandidates(sortBySenderName(result.userDatas ?? [], entry.name)),
    );
  }

  function chooseCustomer(candidate: UserSearchResult): void {
    setCustomer({ id: candidate.id, name: candidate.name, kycLevel: candidate.kycLevel });
    setCandidates(undefined);

    void run(
      () => getUserData(candidate.id),
      (detail) =>
        setRoutes(
          (detail.buyRoutes ?? [])
            .filter((route) => route.active)
            .map(({ id, assetName, blockchain, bankUsage }) => ({ id, assetName, blockchain, bankUsage })),
        ),
    );
  }

  function renderCustomer(): JSX.Element {
    if (customer) {
      return (
        <div className="flex flex-wrap items-center gap-2 text-sm text-dfxBlue-800">
          <span data-testid="route-picker-customer">
            #{customer.id}
            {customer.name ? ` · ${customer.name}` : ''}
            {customer.kycLevel != null ? ` · ${translate('screens/compliance', 'KYC level')} ${customer.kycLevel}` : ''}
          </span>
          <button type="button" className={linkClass} disabled={disabled} onClick={changeCustomer}>
            {translate('screens/compliance', 'Change customer')}
          </button>
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          <input
            id={`route-picker-search-${entry.id}`}
            aria-label={translate('screens/compliance', 'Search customer')}
            className={fieldClass}
            type="text"
            placeholder={translate('screens/compliance', 'Name, e-mail, IBAN or customer ID')}
            value={query}
            disabled={disabled}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                searchCustomers();
              }
            }}
          />
          <button
            type="button"
            className="px-3 py-1.5 bg-white border border-dfxGray-400 text-dfxBlue-800 rounded text-sm hover:bg-dfxGray-300 disabled:opacity-50"
            disabled={disabled || isBusy || !query.trim()}
            onClick={searchCustomers}
          >
            {translate('screens/compliance', 'Search')}
          </button>
        </div>
        {candidates && candidates.length === 0 && (
          <span className="text-xs text-dfxGray-700">{translate('screens/compliance', 'No customer found')}</span>
        )}
        {candidates && candidates.length > 0 && (
          <ul className="flex flex-col gap-1" aria-label={translate('screens/compliance', 'Customers')}>
            {candidates.map((candidate) => (
              <li key={candidate.id}>
                <button
                  type="button"
                  className="w-full text-left px-2 py-1 text-sm border border-dfxGray-400 rounded bg-white text-dfxBlue-800 hover:bg-dfxGray-300 disabled:opacity-50"
                  disabled={disabled}
                  onClick={() => chooseCustomer(candidate)}
                >
                  #{candidate.id}
                  {candidate.name ? ` · ${candidate.name}` : ''}
                  {candidate.kycLevel != null
                    ? ` · ${translate('screens/compliance', 'KYC level')} ${candidate.kycLevel}`
                    : ''}
                  {nameMatchesSender(candidate.name, entry.name) && (
                    <span className="ml-2 text-xs text-dfxGray-700">
                      {translate('screens/compliance', 'Name matches sender')}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  function renderRoute(): JSX.Element | null {
    if (manual) {
      return (
        <div className="flex flex-col gap-1">
          <label className={labelClass} htmlFor={`route-picker-manual-${entry.id}`}>
            {translate('screens/compliance', 'Buy route ID')}
          </label>
          <input
            id={`route-picker-manual-${entry.id}`}
            className={fieldClass}
            type="text"
            inputMode="numeric"
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      );
    }

    if (!customer)
      return (
        <span className="text-xs text-dfxGray-700">{translate('screens/compliance', 'Choose a customer first')}</span>
      );
    if (!routes) return null;

    if (routes.length === 0) {
      return (
        <span className="text-sm text-dfxRed-100" role="status">
          {translate(
            'screens/compliance',
            'This customer has no active buy route, so the credit cannot be assigned to a buy route.',
          )}
        </span>
      );
    }

    return (
      <div className="flex flex-col gap-1">
        <label className={labelClass} htmlFor={`route-picker-route-${entry.id}`}>
          {translate('screens/compliance', 'Buy route')}
        </label>
        <select
          id={`route-picker-route-${entry.id}`}
          className={fieldClass}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">{translate('screens/compliance', 'Select a buy route')}</option>
          {routes.map((route) => (
            <option key={route.id} value={String(route.id)}>
              {routeLabel(route)}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 text-left" data-testid="route-picker">
      <div className="flex flex-col gap-1">
        <span className={labelClass}>{translate('screens/compliance', 'Customer')}</span>
        {renderCustomer()}
      </div>
      {isBusy && <StyledLoadingSpinner size={SpinnerSize.SM} />}
      {error && <ErrorHint message={error} />}
      {renderRoute()}
      <button
        type="button"
        className={`${linkClass} self-start`}
        disabled={disabled}
        onClick={() => {
          setManual(!manual);
          onChange(manual && routes ? preselectedRoute(routes, entry.buyCandidateId) : '');
        }}
      >
        {manual
          ? translate('screens/compliance', 'Choose the buy route from the list')
          : translate('screens/compliance', 'Enter the buy route ID manually')}
      </button>
    </div>
  );
}
