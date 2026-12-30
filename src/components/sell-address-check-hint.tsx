import { Blockchain } from '@dfx.swiss/react';
import { IconColor, StyledInfoText } from '@dfx.swiss/react-components';
import { useSettingsContext } from '../contexts/settings.context';
import { SELL_ADDRESS_CHECK_WARNING, useSellAddressCheck } from '../hooks/sell-address-check.hook';

interface SellAddressCheckHintProps {
  blockchain?: Blockchain;
}

// Shows a banner when deposits from the connected wallet will likely be returned. The check runs in parallel to
// the sell flow and never blocks it: a pending, failed or non-LikelyReturn answer renders nothing.
export function SellAddressCheckHint({ blockchain }: SellAddressCheckHintProps): JSX.Element {
  const { translate } = useSettingsContext();
  const likelyReturn = useSellAddressCheck(blockchain);

  return likelyReturn ? (
    <div className="w-full rounded-lg border-2 border-dfxRed-100 p-3" data-testid="sell-address-check-banner">
      <StyledInfoText iconColor={IconColor.RED}>{translate('screens/sell', SELL_ADDRESS_CHECK_WARNING)}</StyledInfoText>
    </div>
  ) : (
    <></>
  );
}
