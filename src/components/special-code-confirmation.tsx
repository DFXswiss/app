import { ApiError, useSessionContext, useUserContext } from '@dfx.swiss/react';
import {
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledHorizontalStack,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import { useEffect, useRef, useState } from 'react';
import { useSettingsContext } from '../contexts/settings.context';
import { useAppParams } from '../hooks/app-params.hook';
import { ErrorHint } from './error-hint';

// A special code changes the fees of the account, and a link is written by whoever sent it: the code of a link is
// shown to a signed-in customer and added only when they confirm it (SEC-082).
export function SpecialCodeConfirmation(): JSX.Element | null {
  const { isLoggedIn } = useSessionContext();
  const { addSpecialCode } = useUserContext();
  const { specialCode, setParams } = useAppParams();
  const { translate } = useSettingsContext();

  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string>();
  // an answer that arrives after the confirmation is gone (another code, sign-out, another screen) changes nothing
  const attempt = useRef(0);

  useEffect(() => {
    attempt.current++;
    setIsAdding(false);
    setError(undefined);
  }, [specialCode, isLoggedIn]);

  if (!isLoggedIn || !specialCode) return null;

  function dismiss(): void {
    setParams({ specialCode: undefined });
  }

  function add(code: string): void {
    const current = ++attempt.current;
    setIsAdding(true);
    setError(undefined);

    addSpecialCode(code)
      .then(() => current === attempt.current && dismiss())
      .catch((e: ApiError) => current === attempt.current && setError(e.message ?? 'Unknown error'))
      .finally(() => current === attempt.current && setIsAdding(false));
  }

  return (
    <div
      role="dialog"
      aria-label={translate('components/special-code', 'Special code')}
      data-testid="special-code-confirmation"
      className="w-full rounded-md border border-dfxGray-400 bg-dfxGray-300 px-3 py-3"
    >
      <StyledVerticalStack gap={3} full center>
        <p className="text-dfxGray-700 text-sm">
          {translate(
            'components/special-code',
            'The link you opened contains a special code. Add it to your account only if you trust the sender.',
          )}
        </p>
        <p className="text-lg font-bold text-dfxBlue-800 break-all" data-testid="special-code-value">
          {specialCode}
        </p>

        {error && <ErrorHint message={error} />}

        <StyledHorizontalStack gap={4} spanAcross>
          <StyledButton
            label={translate('components/special-code', 'Dismiss')}
            onClick={dismiss}
            color={StyledButtonColor.STURDY_WHITE}
            width={StyledButtonWidth.FULL}
          />
          <StyledButton
            label={translate('components/special-code', 'Add special code')}
            onClick={() => add(specialCode)}
            isLoading={isAdding}
            width={StyledButtonWidth.FULL}
          />
        </StyledHorizontalStack>
      </StyledVerticalStack>
    </div>
  );
}
