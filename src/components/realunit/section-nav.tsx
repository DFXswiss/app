import { NavLink } from 'react-router-dom';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useRealunitAccess } from 'src/hooks/realunit-access.hook';

function navClass({ isActive }: { isActive: boolean }): string {
  return `shrink-0 px-2 py-2.5 text-sm whitespace-nowrap border-b-2 ${
    isActive
      ? 'border-dfxBlue-800 text-dfxBlue-800 font-semibold'
      : 'border-transparent text-dfxGray-700 hover:text-dfxBlue-800'
  }`;
}

// The section tabs follow the RealUnit staff capabilities of the session (src/util/realunit-capability.util.ts): the
// tabs of the dashboard for its area, the pending transactions for theirs. No tab while the capabilities load or are
// missing.
export function RealunitSectionNav(): JSX.Element {
  const { translate } = useSettingsContext();
  const { state, capabilities } = useRealunitAccess();
  const wide = state === 'ready' && capabilities.dashboard.available;
  const quotes = state === 'ready' && capabilities.quotes.available;

  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-dfxGray-400">
      {wide && (
        <NavLink to="/realunit" end className={navClass}>
          {translate('screens/realunit', 'Overview')}
        </NavLink>
      )}
      {wide && (
        <NavLink to="/realunit/treasury" className={navClass}>
          {translate('screens/realunit', 'Treasury')}
        </NavLink>
      )}
      {wide && (
        <NavLink to="/realunit/insights" className={navClass}>
          {translate('screens/realunit', 'Insights')}
        </NavLink>
      )}
      {wide && (
        <NavLink to="/realunit/holders" className={navClass}>
          {translate('screens/realunit', 'Holders')}
        </NavLink>
      )}
      {quotes && (
        <NavLink to="/realunit/quotes" className={navClass}>
          {translate('screens/realunit', 'Pending Transactions')}
        </NavLink>
      )}
      {wide && (
        <NavLink to="/realunit/transactions" className={navClass}>
          {translate('screens/realunit', 'Received Transactions')}
        </NavLink>
      )}
      {wide && <div aria-hidden className="w-px self-center h-4 bg-dfxGray-400 mx-1" />}
      {wide && (
        <NavLink to="/realunit/support" className={navClass}>
          {translate('screens/support', 'RealUnit Support')}
        </NavLink>
      )}
      {wide && (
        <NavLink to="/realunit/compliance" className={navClass}>
          {translate('screens/compliance', 'RealUnit Compliance')}
        </NavLink>
      )}
      {wide && (
        <NavLink to="/realunit/promo" className={navClass}>
          {translate('screens/referral', 'Promo codes')}
        </NavLink>
      )}
      {wide && (
        <NavLink to="/realunit/referral" className={navClass}>
          {translate('screens/referral', 'Referrals')}
        </NavLink>
      )}
    </nav>
  );
}
