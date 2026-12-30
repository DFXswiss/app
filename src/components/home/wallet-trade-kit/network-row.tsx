import type { Asset } from '@dfx.swiss/react';
import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useBlockchain } from '../../../hooks/blockchain.hook';
import { isEvmAsset, networkAssets } from './evm-trade';
import { TradeUnit } from './trade-parts';

// The texts of a wallet whose EVM address could not be used for an order (evmLogin of the quotes), in screens/buy.
export const EVM_ADDRESS_TAKEN =
  'The EVM address of this wallet already belongs to another DFX account. Nothing was changed. Choose Bitcoin, or contact DFX support.';
export const EVM_LOGIN_FAILED =
  'The EVM address of this wallet could not be added to your DFX account. Nothing was ordered. Please try again.';

// The network of the chosen asset, in the card of its amount: as text where DFX lists the asset on one network, as a
// menu where it lists it on several. Nothing for the wallet's Bitcoin, which has one network and names it itself.
export function NetworkRow({
  assets,
  asset,
  onChange,
}: {
  assets: Asset[];
  asset: Asset | undefined;
  // None while the choice is held.
  onChange?: (uniqueName: string) => void;
}): JSX.Element | null {
  const { translate } = useSettingsContext();
  const { toString } = useBlockchain();
  if (asset === undefined || !isEvmAsset(asset)) return null;
  const listed = networkAssets(assets, asset);
  // An order that is held may name an asset the list no longer has: its own network still shows.
  const options = (listed.some((item) => item.uniqueName === asset.uniqueName) ? listed : [asset]).map((item) => ({
    value: item.uniqueName,
    symbol: toString(item.blockchain),
    name: toString(item.blockchain),
  }));
  return (
    <div className="wtk-network" data-testid="wallet-trade-network">
      <span>{translate('screens/home', 'Network')}</span>
      <TradeUnit
        options={options}
        value={asset.uniqueName}
        onChange={onChange}
        menuLabel={translate('screens/buy', 'Choose a network')}
        changeLabel={(option) => translate('screens/buy', '{{name}}, change', { name: option.name })}
      />
    </div>
  );
}
