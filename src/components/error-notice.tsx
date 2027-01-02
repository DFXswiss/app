import type { JSX } from 'react';
import { Notice } from 'src/components/design';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useReportDisplayedError } from 'src/hooks/report-displayed-error.hook';
import { findKnownRejection, KnownRejectionType } from 'src/util/known-rejections';
import { mapWalletErrorMessage, PENDING_WALLET_REQUEST_HINT } from 'src/util/pending-wallet-request';

// A failure of the API on a migrated page (DESIGN.md, "Notice"): the same texts and the same report as the ErrorHint of
// the other pages.
export function ErrorNotice({ message: rawMessage, code }: { message: string; code?: string }): JSX.Element {
  const message = mapWalletErrorMessage(rawMessage);
  const knownRejection = findKnownRejection(message, code);
  useReportDisplayedError(message, knownRejection && KnownRejectionType);
  const { translate } = useSettingsContext();

  if (message === PENDING_WALLET_REQUEST_HINT)
    return <Notice kind="error" title={translate('screens/home', message)} />;
  if (knownRejection) return <Notice kind="error" title={translate('general/errors', knownRejection.hint)} />;
  return (
    <Notice
      kind="error"
      title={translate(
        'general/errors',
        'Something went wrong. Please try again. If the issue persists please reach out to our support.',
      )}
    >
      {message}
    </Notice>
  );
}
