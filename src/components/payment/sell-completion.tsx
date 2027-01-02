import { Sell } from '@dfx.swiss/react';
import {
  CopyButton,
  DfxIcon,
  IconColor,
  IconSize,
  IconVariant,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledHorizontalStack,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useState } from 'react';
import { useWindowContext } from 'src/contexts/window.context';
import { CloseType, useAppHandlingContext } from '../../contexts/app-handling.context';
import { useSettingsContext } from '../../contexts/settings.context';
import { useClipboard } from '../../hooks/clipboard.hook';
import { blankedAddress } from '../../util/utils';
import { SALE_NOT_FINAL } from '../home/wallet/passkey-sale';
import { PAYMENT_NOT_FINAL_HINT } from '../home/wallet/passkey-submit';
import { SimulatePayout } from './test-simulation';

interface SellCompletionProps {
  paymentInfo: Sell;
  navigateOnClose: boolean;
  txId?: string;
  // Close on the passkey wallet's own sell page: back into the wallet, never to the app's account screen.
  onClose?: () => void;
  // Told that the customer closed the completion, beside the close of the service.
  onClosed?: () => void;
  // The payment was sent and refused later, and may still be confirmed (sentNotFinal): no check mark and no promise.
  notFinal?: boolean;
  // The payment is being or was cancelled (saleCancellationTitle): this title of its state alone. DFX receives nothing
  // from a cancelled payment, so no check mark and no promise of a payout; it decides over notFinal.
  cancelled?: string;
}

export function SellCompletion({
  paymentInfo,
  navigateOnClose,
  txId,
  onClose,
  onClosed,
  notFinal,
  cancelled,
}: SellCompletionProps): JSX.Element {
  const { copy } = useClipboard();
  const { translate } = useSettingsContext();
  const { closeServices } = useAppHandlingContext();
  const { width } = useWindowContext();

  const [isClosed, setIsClosed] = useState(false);

  // What the page that called the service learns (README.md, "Closing"): `isComplete: true` says that the payment was
  // executed, and `false` asks the caller to make it. A payment that is being or was cancelled is neither: DFX receives
  // nothing, and a second payment must not follow while the cancellation can still lose against the payment. Nor is a
  // payment with an open outcome (notFinal): no node may have taken it, and it can still be confirmed. So the close of
  // both names no sale at all (`cancel`), the same message as a service left without a payment.
  function close() {
    if (onClose) return onClose();
    closeServices(
      cancelled || notFinal
        ? { type: CloseType.CANCEL }
        : { type: CloseType.SELL, isComplete: true, sell: paymentInfo },
      navigateOnClose,
    );
    setIsClosed(true);
    onClosed?.();
  }

  return isClosed ? (
    <></>
  ) : (
    <StyledVerticalStack gap={4}>
      {cancelled ? (
        <p role="status" className="text-center text-base font-bold text-dfxBlue-800" data-testid="sell-cancelled">
          {translate('screens/home', cancelled)}
        </p>
      ) : notFinal ? (
        <div role="alert" className="text-center text-dfxBlue-800" data-testid="sell-not-final">
          <p className="text-base font-bold">{translate('screens/home', SALE_NOT_FINAL)}</p>
          <p>{translate('screens/home', PAYMENT_NOT_FINAL_HINT)}</p>
        </div>
      ) : (
        <>
          <div className="mx-auto">
            <DfxIcon size={IconSize.XXL} icon={IconVariant.PROCESS_DONE} color={IconColor.BLUE} />
          </div>

          <p className="text-base font-bold text-center text-dfxBlue-800">
            {translate('screens/payment', 'Nice! You are all set! Give us a minute to handle your transaction.')}
          </p>
        </>
      )}

      {txId && (
        <StyledHorizontalStack gap={2} center>
          <p className="text-dfxBlue-800">{translate('screens/sell', 'Transaction hash')}:</p>
          <span className="text-dfxBlue-800 font-bold">{blankedAddress(txId, { width })}</span>
          <CopyButton onCopy={() => copy(txId)} />
        </StyledHorizontalStack>
      )}

      {!notFinal && !cancelled && (
        <>
          <p className="text-center text-dfxBlue-800">
            {!txId &&
              translate(
                'screens/sell',
                'As soon as the transaction arrives in our wallet, we will transfer your money to your bank account.',
              )}{' '}
            {translate('screens/payment', 'We will inform you by email about the progress of your transactions.')}
          </p>

          <SimulatePayout sell={paymentInfo} />
        </>
      )}

      <StyledButton
        label={translate('general/actions', 'Close')}
        onClick={close}
        color={StyledButtonColor.STURDY_WHITE}
        width={StyledButtonWidth.FULL}
      />
    </StyledVerticalStack>
  );
}
