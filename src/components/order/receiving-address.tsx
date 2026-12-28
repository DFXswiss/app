import { useSettingsContext } from 'src/contexts/settings.context';
import { displayWalletAddress } from 'src/util/lnurl';

interface ReceivingAddressProps {
  address: string;
  blockchain: string;
}

// The read-only receiving address of buy and swap. An embedding partner may hide the address selection
// (`hide-target-selection`), but the customer always sees, in full, the address that receives the asset (SEC-074).
export function ReceivingAddress({ address, blockchain }: ReceivingAddressProps): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <div className="flex w-full flex-col gap-1 text-left" data-testid="receiving-address">
      <p className="text-xs text-dfxGray-700">{translate('screens/buy', 'Receiving address')}</p>
      <p className="break-all font-semibold text-dfxBlue-800">
        {displayWalletAddress(address, { displayLength: address.length })}
      </p>
      <p className="text-xs text-dfxGray-700">{blockchain}</p>
    </div>
  );
}
