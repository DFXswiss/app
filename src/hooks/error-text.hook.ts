import { useSettingsContext } from '../contexts/settings.context';
import { findKnownRejection, KnownRejectionType } from '../util/known-rejections';
import { mapWalletErrorMessage, PENDING_WALLET_REQUEST_HINT } from '../util/pending-wallet-request';
import { useReportDisplayedError } from './report-displayed-error.hook';

interface ErrorText {
  text: string;
  /** The message itself, where the app has no words of its own for it. */
  detail?: string;
}

/** What an error says to the customer; the error is reported as shown. `code`: the stable code of the API refusal. */
export function useErrorText(rawMessage: string, code?: string): ErrorText {
  const message = mapWalletErrorMessage(rawMessage);
  const knownRejection = findKnownRejection(message, code);
  useReportDisplayedError(message, knownRejection && KnownRejectionType);
  const { translate } = useSettingsContext();

  if (message === PENDING_WALLET_REQUEST_HINT) return { text: translate('screens/home', message) };
  if (knownRejection) return { text: translate('general/errors', knownRejection.hint) };
  return {
    text: translate(
      'general/errors',
      'Something went wrong. Please try again. If the issue persists please reach out to our support.',
    ),
    detail: message,
  };
}
