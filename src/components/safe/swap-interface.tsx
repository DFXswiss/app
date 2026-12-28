import { useOrderUIContext } from 'src/contexts/order-ui.context';
import { useSafeForm } from 'src/contexts/safe.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { SafeOperationType } from 'src/dto/safe.dto';
import { OrderType } from 'src/hooks/order.hook';
import { findCustodyBalanceString } from 'src/util/utils';
import { OrderInterface } from '../order/order-interface';

export const SwapInterface = () => {
  const { translate } = useSettingsContext();
  const {
    swappableSourceAssets,
    swappableTargetAssets,
    setSelectedSourceAsset,
    fetchSwapInfo,
    confirmSwap,
    portfolio,
  } = useSafeForm();
  const { setCompletionType } = useOrderUIContext();

  async function onConfirmPayment(): Promise<void> {
    if (await confirmSwap()) setCompletionType(SafeOperationType.SWAP);
  }

  return (
    <OrderInterface
      orderType={OrderType.SWAP}
      sourceInputLabel={translate('screens/buy', 'You spend')}
      targetInputLabel={translate('screens/buy', 'You get about')}
      sourceAssets={swappableSourceAssets}
      targetAssets={swappableTargetAssets}
      hideAddressSelection={true}
      confirmPayment={onConfirmPayment}
      onFetchPaymentInfo={fetchSwapInfo}
      balanceFunc={(asset) => findCustodyBalanceString(asset, portfolio.balances)}
      onSourceAssetChange={setSelectedSourceAsset}
    />
  );
};
