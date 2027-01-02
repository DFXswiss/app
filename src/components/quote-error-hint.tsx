import type { JSX } from 'react';
import { KycStepName, KycStepType, TransactionError, TransactionType } from '@dfx.swiss/react';
import {
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledInfoText,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useSessionUser } from '../contexts/session-user.context';
import { useSettingsContext } from '../contexts/settings.context';
import { useWalletDesign } from '../contexts/wallet-design.context';
import { useCustomerUser } from '../hooks/customer-user.hook';
import { useKycHelper } from '../hooks/kyc-helper.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { useReportDisplayedError } from '../hooks/report-displayed-error.hook';
import { AlreadyVerifiedLink } from './already-verified-link';

// What a quote error lets the customer do: nothing (a restriction verification does not lift), a video
// identification, a recommendation, the tax residence, an email, the missing user data, a higher limit, or the KYC
// process.
export type QuoteErrorAction =
  'none' | 'video' | 'recommendation' | 'taxResidence' | 'email' | 'userData' | 'limit' | 'kyc';

// canRequestLimitIncrease is the API's requestLimitIncrease of the session's account: a higher limit is asked for with
// a limit request where the API allows it, otherwise through the KYC process.
export function quoteErrorAction(error: TransactionError, canRequestLimitIncrease: boolean): QuoteErrorAction {
  switch (error) {
    case TransactionError.NATIONALITY_NOT_ALLOWED:
    case TransactionError.IBAN_CURRENCY_MISMATCH:
    case TransactionError.BANK_TRANSACTION_MISSING:
    case TransactionError.PAYMENT_METHOD_NOT_ALLOWED:
      return 'none';
    case TransactionError.BANK_TRANSACTION_OR_VIDEO_MISSING:
    case TransactionError.VIDEO_IDENT_REQUIRED:
      return 'video';
    case TransactionError.RECOMMENDATION_REQUIRED:
      return 'recommendation';
    case TransactionError.TAX_RESIDENCE_REQUIRED:
      return 'taxResidence';
    case TransactionError.EMAIL_REQUIRED:
      return 'email';
    case TransactionError.KYC_DATA_REQUIRED:
      return 'userData';
    default:
      return canRequestLimitIncrease ? 'limit' : 'kyc';
  }
}

// The English label of the button of an action (screens/kyc); none for 'none'.
export const QUOTE_ERROR_ACTION_LABELS: Record<Exclude<QuoteErrorAction, 'none'>, string> = {
  video: 'Start video identification',
  recommendation: 'Enter recommendation',
  taxResidence: 'Declare tax residence',
  email: 'Enter email',
  userData: 'Enter user data',
  limit: 'Increase limit',
  kyc: 'Complete KYC',
};

// Runs the action of a quote error on the existing KYC path: the KYC steps, the profile, or the limit request.
export function useQuoteErrorActions(): (action: Exclude<QuoteErrorAction, 'none'>) => void {
  const { start, startStep } = useKycHelper();
  const { navigate } = useNavigation();
  return (action) => {
    switch (action) {
      case 'video':
        return startStep(KycStepName.IDENT, KycStepType.SUMSUB_VIDEO);
      case 'recommendation':
        return startStep(KycStepName.RECOMMENDATION);
      case 'taxResidence':
        return startStep(KycStepName.TAX_RESIDENCE);
      case 'email':
        return startStep(KycStepName.CONTACT_DATA);
      case 'userData':
        return navigate('/profile', { setRedirect: true });
      case 'limit':
        return navigate({ pathname: '/support/issue', search: '?issue-type=LimitRequest' });
      case 'kyc':
        return start();
    }
  };
}

// The sentence of a quote error (empty for missing user data, which the button says), or undefined for an error that
// has no hint.
export function useQuoteErrorText(type: TransactionType): (error: TransactionError) => string | undefined {
  const { translate } = useSettingsContext();
  const { limit, defaultLimit, limitToString, canRequestLimitIncrease } = useKycHelper();

  return function getHint(error: TransactionError): string | undefined {
    switch (error) {
      case TransactionError.LIMIT_EXCEEDED:
        return canRequestLimitIncrease
          ? translate(
              'screens/kyc',
              'This transaction exceeds your trading limit of {{limit}}. If you would like to increase your limit, please submit a request using the button below.',
              {
                limit: limit ?? '',
              },
            )
          : translate(
              'screens/kyc',
              'Your account needs to get verified once your transaction volume exceeds {{limit}}. If you want to increase your trading limit, please complete our KYC (Know-Your-Customer) process.',
              { limit: limit ?? '' },
            );

      case TransactionError.TRADING_NOT_ALLOWED:
      case TransactionError.KYC_REQUIRED:
        return translate(
          'screens/kyc',
          'This transaction is only possible with a verified account. Please complete our KYC (Know-Your-Customer) process.',
        );

      case TransactionError.RECOMMENDATION_REQUIRED:
        return translate('screens/kyc', 'To trade, you need a recommendation from an existing DFX customer.');

      case TransactionError.EMAIL_REQUIRED:
        return translate('screens/kyc', 'To trade, please enter your email address.');

      case TransactionError.TAX_RESIDENCE_REQUIRED:
        // the API sends it only while its switch kycTaxResidence is on
        return translate(
          'screens/kyc',
          'To trade, please declare the countries in which you are resident for tax purposes (tax self-certification).',
        );

      case TransactionError.KYC_DATA_REQUIRED:
        return '';

      case TransactionError.KYC_REQUIRED_INSTANT:
        return translate(
          'screens/kyc',
          'Instant bank transactions are only possible with a verified account. If you would like to use SEPA Instant, please complete our KYC (Know-Your-Customer) process.',
        );

      case TransactionError.BANK_TRANSACTION_MISSING:
        return translate('screens/kyc', 'A buy bank transaction is required.');

      case TransactionError.BANK_TRANSACTION_OR_VIDEO_MISSING:
        return translate(
          'screens/kyc',
          'A buy bank transaction or identification by video is required once {{volume}} exceeds {{limit}}.',
          {
            volume: translate(
              'screens/kyc',
              type === TransactionType.SELL
                ? 'your sell transaction volume'
                : type === TransactionType.SWAP
                  ? 'your swap transaction volume'
                  : 'your credit card transaction volume',
            ),
            limit: limitToString(defaultLimit),
          },
        );

      case TransactionError.VIDEO_IDENT_REQUIRED:
        return translate(
          'screens/kyc',
          'Identification by video is required once your transaction volume exceeds {{limit}}.',
          {
            limit: limitToString(defaultLimit),
          },
        );

      case TransactionError.NATIONALITY_NOT_ALLOWED:
        return translate(
          'screens/kyc',
          'We are unable to process this transaction due to restrictions based on your nationality.',
        );

      case TransactionError.IBAN_CURRENCY_MISMATCH:
        return translate('screens/kyc', 'This IBAN cannot be used with this currency.');

      case TransactionError.PAYMENT_METHOD_NOT_ALLOWED:
        return translate('screens/kyc', 'This payment method is not allowed for your account.');
    }
  };
}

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
  const { isSettled } = useCustomerUser();
  const { session } = useSessionUser();
  const getHint = useQuoteErrorText(type);
  const runAction = useQuoteErrorActions();
  const walletDesign = useWalletDesign();
  const standalonePrimaryColor = walletDesign ? StyledButtonColor.BLUE : undefined;

  // An error whose text and action follow the user's capability (the limit request or the KYC process, with the user's
  // limit) waits while a signed-in session's user is not settled (loading, a running refresh, a dispute): it shows and
  // reports nothing until the answer is in, so an unsettled user reads neither as denied nor as granted. Without a
  // session there is no user to wait for, and the hint follows the missing user as before.
  const waitsForUser =
    session !== undefined && !isSettled && quoteErrorAction(error, true) !== quoteErrorAction(error, false);

  const hint = waitsForUser ? undefined : (message ?? getHint(error));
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
