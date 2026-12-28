import { ApiError, BankAccount, Utils, useBankAccountContext } from '@dfx.swiss/react';
import {
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useEffect, useRef, useState } from 'react';
import { useSettingsContext } from 'src/contexts/settings.context';
import { ErrorHint } from '../error-hint';

interface BankAccountParamConfirmationProps {
  iban: string;
  onConfirmed: (account: BankAccount) => void;
}

// The `bank-account` link parameter is unsigned: anyone can put an IBAN into a link. It is shown here and added to
// the account only when the customer confirms it, never by the link alone (SEC-077).
export function BankAccountParamConfirmation({ iban, onConfirmed }: BankAccountParamConfirmationProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { createAccount } = useBankAccountContext();

  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string>();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function confirm(): void {
    setError(undefined);
    setIsCreating(true);
    createAccount({ iban })
      .then((account) => {
        if (mountedRef.current) onConfirmed(account);
      })
      .catch((e: ApiError) => {
        if (mountedRef.current) setError(e.message ?? 'Unknown error');
      })
      .finally(() => {
        if (mountedRef.current) setIsCreating(false);
      });
  }

  return (
    <StyledVerticalStack gap={2} full>
      <p className="text-dfxGray-700 text-sm">
        {translate(
          'screens/sell',
          'The link you opened suggests this bank account for your payout. Add it only if it is your own account.',
        )}
      </p>
      <p className="text-dfxBlue-800 font-semibold" data-testid="bank-account-param-iban">
        {Utils.formatIban(iban) ?? iban}
      </p>
      {error && <ErrorHint message={error} />}
      <StyledButton
        color={StyledButtonColor.RED}
        width={StyledButtonWidth.FULL}
        label={translate('general/actions', 'Add bank account')}
        onClick={confirm}
        isLoading={isCreating}
      />
    </StyledVerticalStack>
  );
}
