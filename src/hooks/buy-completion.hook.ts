import { Buy, User } from '@dfx.swiss/react';
import { useState } from 'react';
import { CloseType, useAppHandlingContext } from '../contexts/app-handling.context';
import { useSettingsContext } from '../contexts/settings.context';
import { useNavigation } from './navigation.hook';

interface BuyCompletionState {
  /** The page was handed back to its opener and shows nothing any more. */
  isClosed: boolean;
  isLoading: boolean;
  hasMail: boolean;
  header: string;
  close: () => void;
}

/** What the page does once the customer confirmed the transfer; `onClose` replaces the app's own way out. */
export function useBuyCompletion(
  user: User | undefined,
  paymentInfo: Buy | undefined,
  navigateOnClose: boolean,
  onClose?: () => void,
): BuyCompletionState {
  const { translate } = useSettingsContext();
  const { closeServices } = useAppHandlingContext();
  const { navigate } = useNavigation();

  const [isClosed, setIsClosed] = useState(false);

  const isLoading = !user;
  const hasMail = user?.mail != null;

  function getHeader(): string {
    return hasMail
      ? translate('screens/payment', 'Nice! You are all set! Give us a minute to handle your transaction.')
      : translate(
          'screens/buy',
          'As soon as the transfer arrives in our bank account, we will transfer your asset to your wallet.',
        );
  }

  function close() {
    if (onClose) return onClose();
    const closed = closeServices({ type: CloseType.BUY, isComplete: true, buy: paymentInfo }, navigateOnClose);

    // Blanking the screen would strand the user — the completion suppresses the back button — so fall
    // back to the account screen whenever no close channel actually fired.
    if (!closed) return navigate('/account');

    setIsClosed(true);
  }

  return { isClosed, isLoading, hasMail, header: getHeader(), close };
}
