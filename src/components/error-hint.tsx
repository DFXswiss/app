import { StyledButton, StyledButtonColor } from '@dfx.swiss/react-components';
import type { JSX } from 'react';
import { useSettingsContext } from '../contexts/settings.context';
import { useReportDisplayedError } from '../hooks/report-displayed-error.hook';
import { findKnownRejection, KnownRejectionType } from '../util/known-rejections';
import { mapWalletErrorMessage, PENDING_WALLET_REQUEST_HINT } from '../util/pending-wallet-request';

export function ErrorHint({
  message: rawMessage,
  code,
  onBack,
}: {
  message: string;
  code?: string; // the stable code of the API refusal, when the caller has one
  onBack?: () => void;
}): JSX.Element {
  const message = mapWalletErrorMessage(rawMessage);
  const isPendingWalletRequest = message === PENDING_WALLET_REQUEST_HINT;
  const knownRejection = findKnownRejection(message, code);
  useReportDisplayedError(message, knownRejection && KnownRejectionType);
  const { translate } = useSettingsContext();

  return (
    <div>
      {isPendingWalletRequest ? (
        <p className="text-dfxRed-100">{translate('screens/home', message)}</p>
      ) : knownRejection ? (
        <p className="text-dfxRed-100">{translate('general/errors', knownRejection.hint)}</p>
      ) : (
        <>
          <p className="text-dfxRed-100">
            {translate(
              'general/errors',
              'Something went wrong. Please try again. If the issue persists please reach out to our support.',
            )}
          </p>
          <p className="text-dfxGray-800 text-sm">{message}</p>
        </>
      )}
      {onBack && (
        <div className="flex justify-center">
          <StyledButton
            className="mt-4"
            label={translate('general/actions', 'Back')}
            color={StyledButtonColor.GRAY_OUTLINE}
            onClick={onBack}
          />
        </div>
      )}
    </div>
  );
}
