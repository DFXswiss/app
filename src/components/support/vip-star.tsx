import type { JSX } from 'react';
import { GoStarFill } from 'react-icons/go';
import { useSettingsContext } from 'src/contexts/settings.context';

// Marks the ticket of a VIP customer. The API decides who is one (`isVipCustomer`); this has nothing to do with the
// role `VIP` of a wallet. Sized and aligned by the text it precedes, so a row keeps its height.
export function VipStar({ isVipCustomer }: { isVipCustomer?: boolean }): JSX.Element | null {
  const { translate } = useSettingsContext();
  if (!isVipCustomer) return null;

  const label = translate('screens/support', 'VIP customer');

  return (
    <span role="img" aria-label={label} title={label} className="mr-1">
      <GoStarFill
        aria-hidden
        size="1em"
        strokeWidth={1}
        className="inline align-[-0.125em] overflow-visible fill-dfxYellow-500 stroke-dfxYellow-700"
      />
    </span>
  );
}
