import { useOrderUIContext } from 'src/contexts/order-ui.context';
import { useSafeForm } from 'src/contexts/safe.context';
import { useSettingsContext } from 'src/contexts/settings.context';
import { SafeOperationType } from 'src/dto/safe.dto';
import { OrderType } from 'src/hooks/order.hook';
import { OrderInterface } from '../order/order-interface';

export const DepositInterface = () => {
  const { translate } = useSettingsContext();
  const { availableCurrencies, fetchPaymentInfo, confirmPayment, pairMap } = useSafeForm();
  const { setCompletionType } = useOrderUIContext();

  async function onConfirmPayment(): Promise<void> {
    if (await confirmPayment()) setCompletionType(SafeOperationType.DEPOSIT);
  }

  return (
    <OrderInterface
      orderType={OrderType.DEPOSIT}
      sourceInputLabel={translate('screens/payment', 'Amount')}
      sourceAssets={availableCurrencies}
      pairMap={pairMap}
      hideAddressSelection={true}
      confirmPayment={onConfirmPayment}
      onFetchPaymentInfo={fetchPaymentInfo}
    />
  );
};
