import { useSessionContext } from '@dfx.swiss/react';
import type { JSX, ReactNode } from 'react';
import { useSettingsContext } from '../../contexts/settings.context';
import type { BuyPageState } from '../../hooks/buy-page.hook';
import { useErrorText } from '../../hooks/error-text.hook';
import { useNavigation } from '../../hooks/navigation.hook';
import { SESSION_EXPIRED_ERROR } from '../../util/session-expired';
import { Button, Notice } from '../design';

/** An error the app has words for, or a general sentence with the message of the API below it. */
export function ErrorNotice({ message, action }: { message: string; action?: ReactNode }): JSX.Element {
  const { text, detail } = useErrorText(message);

  return (
    <Notice kind="error" title={text} action={action}>
      {detail}
    </Notice>
  );
}

/** An offer that could not be loaded, or whose transfer could not be confirmed, with the way on. */
export function RequestErrorNotice({ buy, message }: { buy: BuyPageState; message: string }): JSX.Element {
  const { translate } = useSettingsContext();
  const { logout } = useSessionContext();
  const { navigate } = useNavigation();

  if (buy.isUnrecognizedBlocked) {
    return (
      <ErrorNotice
        message={message}
        action={
          <Button kind="text" onClick={buy.onIgnoreUnrecognizedIban}>
            {translate('screens/payment', 'Continue without personal IBAN')}
          </Button>
        }
      />
    );
  }

  if (message === SESSION_EXPIRED_ERROR) {
    return (
      <Notice
        kind="error"
        title={translate('general/errors', 'Your login has expired. Please sign in again.')}
        action={
          <Button
            kind="text"
            onClick={() => {
              logout();
              navigate('/login', { setRedirect: true });
            }}
          >
            {translate('general/actions', 'Login')}
          </Button>
        }
      />
    );
  }

  return (
    <ErrorNotice
      message={message}
      action={
        <div className="flex flex-wrap gap-x-ds-gutter">
          {buy.isPersonalIbanUnavailable && (
            <Button kind="text" onClick={buy.onShowAvailableIban}>
              {translate('screens/payment', 'Show available IBAN')}
            </Button>
          )}
          <Button kind="text" onClick={buy.onRetry}>
            {translate('general/actions', 'Retry')}
          </Button>
        </div>
      }
    />
  );
}
