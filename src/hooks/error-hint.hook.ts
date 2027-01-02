import { useSettingsContext } from '../contexts/settings.context';
import { findKnownRejection, KnownRejectionType } from '../util/known-rejections';
import { mapWalletErrorMessage, PENDING_WALLET_REQUEST_HINT } from '../util/pending-wallet-request';
import { useReportDisplayedError } from './report-displayed-error.hook';

// The texts of a failed request, the same in every look: `text` says what happened, and `detail` is the message of the
// failure where the app knows no better text for it. Showing them reports the failure.
export function useErrorHint(rawMessage: string, code?: string): { text: string; detail?: string } {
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
