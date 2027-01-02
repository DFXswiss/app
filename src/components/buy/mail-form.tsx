import type { JSX, ReactNode } from 'react';
import { useController } from 'react-hook-form';
import { useSettingsContext } from '../../contexts/settings.context';
import { useMailEdit } from '../../hooks/mail-edit.hook';
import { Button, Page, TextField } from '../design';
import { ErrorNotice } from './request-error-notice';

interface MailFormProps {
  title: string;
  onDone: () => void;
  /** What the page shows above the field. */
  children: ReactNode;
}

/** The page on which a customer may leave a first e-mail address: entry, confirmation, and what the API says to it. */
export function MailForm({ title, onDone, children }: MailFormProps): JSX.Element {
  const { translate, translateError } = useSettingsContext();
  const mail = useMailEdit(() => onDone(), true);
  const { field, fieldState } = useController({ control: mail.control, name: 'email', rules: mail.rules.email });

  if (mail.showAccountHint || mail.showLinkHint) {
    return (
      <Page title={title} action={<Button onClick={onDone}>{translate('general/actions', 'OK')}</Button>}>
        <p>
          {mail.showAccountHint ? (
            translate(
              'screens/kyc',
              'This account already has an email address. You can change it in your account settings.',
            )
          ) : (
            <>
              {translate('screens/kyc', 'It looks like you already have an account with DFX.')}{' '}
              {translate(
                'screens/kyc',
                'We have just sent you an email. To continue with your existing account, please confirm your email address by clicking on the link sent.',
              )}
            </>
          )}
        </p>
      </Page>
    );
  }

  const { pendingEmail } = mail;
  if (pendingEmail) {
    return (
      <Page
        title={title}
        action={
          <div className="flex flex-col gap-ds-close">
            <Button loading={mail.isSaving || mail.isUserUpdating} onClick={() => void mail.saveUser(pendingEmail)}>
              {translate('general/actions', 'Confirm')}
            </Button>
            <Button kind="secondary" onClick={mail.onChange}>
              {translate('general/actions', 'Change')}
            </Button>
          </div>
        }
      >
        <p>{translate('screens/kyc', 'Is this email address correct?')}</p>
        <p className="break-all text-ds-title">{pendingEmail}</p>
        {mail.error && <ErrorNotice message={mail.error} />}
      </Page>
    );
  }

  return (
    <form className="w-full" noValidate onSubmit={mail.onEnter}>
      <Page
        title={title}
        action={
          <Button type="submit" loading={mail.isUserUpdating}>
            {translate('general/actions', 'Finish')}
          </Button>
        }
      >
        {children}
        <TextField
          type="email"
          autoComplete="email"
          label={translate('screens/kyc', 'Email address')}
          hint={translate(
            'screens/payment',
            'Enter your email address if you want to be informed about the progress of any purchase or sale',
          )}
          error={fieldState.error?.message && translateError(fieldState.error.message)}
          {...field}
          value={field.value ?? ''}
        />
      </Page>
    </form>
  );
}
