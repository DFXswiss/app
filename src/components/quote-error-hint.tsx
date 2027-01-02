import type { JSX } from 'react';
import { TransactionError, TransactionType } from '@dfx.swiss/react';
import {
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledInfoText,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useSettingsContext } from '../contexts/settings.context';
import { useWalletDesign } from '../contexts/wallet-design.context';
import { useKycHelper } from '../hooks/kyc-helper.hook';
import {
  QUOTE_ERROR_ACTION_LABELS,
  quoteErrorAction,
  useQuoteErrorActions,
  useQuoteErrorText,
} from '../hooks/quote-error.hook';
import { useReportDisplayedError } from '../hooks/report-displayed-error.hook';
import { AlreadyVerifiedLink } from './already-verified-link';

export {
  QUOTE_ERROR_ACTION_LABELS,
  quoteErrorAction,
  useQuoteErrorActions,
  useQuoteErrorText,
  type QuoteErrorAction,
} from '../hooks/quote-error.hook';

export function QuoteErrorHint({
  type,
  error,
  message,
  showAlreadyVerifiedLink = true,
}: {
  type: TransactionType;
  error: TransactionError;
  /** Optional feature-specific explanation; keeps the standard KYC/limit actions. */
  message?: string;
  /** Suppresses the customer link until the standalone identity matches the quote. */
  showAlreadyVerifiedLink?: boolean;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const { canRequestLimitIncrease } = useKycHelper();
  const getHint = useQuoteErrorText(type);
  const runAction = useQuoteErrorActions();
  const walletDesign = useWalletDesign();
  const standalonePrimaryColor = walletDesign ? StyledButtonColor.BLUE : undefined;

  const hint = message ?? getHint(error);
  useReportDisplayedError(hint != null ? hint || String(error) : undefined, 'QuoteError');
  const action = quoteErrorAction(error, canRequestLimitIncrease);

  return hint != null ? (
    <StyledVerticalStack gap={4} full center>
      {hint && <StyledInfoText invertedIcon>{hint}</StyledInfoText>}

      {action === 'none' ? (
        <></>
      ) : (
        <>
          <StyledButton
            width={StyledButtonWidth.FULL}
            label={translate('screens/kyc', QUOTE_ERROR_ACTION_LABELS[action])}
            onClick={() => runAction(action)}
            color={walletDesign && action === 'kyc' ? StyledButtonColor.RED : standalonePrimaryColor}
          />
          {(action === 'kyc' || action === 'limit' || action === 'userData') && showAlreadyVerifiedLink && (
            <AlreadyVerifiedLink />
          )}
        </>
      )}
    </StyledVerticalStack>
  ) : (
    <></>
  );
}
