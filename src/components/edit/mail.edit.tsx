import {
  Form,
  IconColor,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledHorizontalStack,
  StyledInfoText,
  StyledInput,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import type { JSX } from 'react';
import { useSettingsContext } from '../../contexts/settings.context';
import { useMailEdit } from '../../hooks/mail-edit.hook';
import { ErrorHint } from '../error-hint';

interface MailEditProps {
  infoText?: string;
  infoTextIconColor?: IconColor;
  infoTextPlacement?: MailEditInfoTextPlacement;
  showCancelButton?: boolean;
  hideLabels?: boolean;
  isOptional?: boolean;
  onSubmit: (email?: string) => void;
  onCancel?: () => void;
}

export enum MailEditInfoTextPlacement {
  ABOVE_INPUT,
  BELOW_INPUT,
}

export function MailEdit({
  onSubmit,
  onCancel,
  showCancelButton = false,
  hideLabels = false,
  isOptional = false,
  infoText,
  infoTextIconColor = IconColor.RED,
  infoTextPlacement = MailEditInfoTextPlacement.ABOVE_INPUT,
}: MailEditProps): JSX.Element {
  const { translate, translateError } = useSettingsContext();
  const { control, errors, isValid, rules, onEnter, isUserUpdating, isSaving, error, pendingEmail, ...steps } =
    useMailEdit(onSubmit, isOptional);

  if (steps.showAccountHint) {
    return (
      <StyledVerticalStack gap={6} full>
        <p className="text-dfxGray-700">
          {translate(
            'screens/kyc',
            'This account already has an email address. You can change it in your account settings.',
          )}
        </p>
        <StyledButton
          width={StyledButtonWidth.MIN}
          label={translate('general/actions', 'OK')}
          onClick={() => onSubmit()}
        />
      </StyledVerticalStack>
    );
  }

  if (steps.showLinkHint) {
    return (
      <StyledVerticalStack gap={6} full>
        <p className="text-dfxGray-700">
          {translate('screens/kyc', 'It looks like you already have an account with DFX.')}{' '}
          {translate(
            'screens/kyc',
            'We have just sent you an email. To continue with your existing account, please confirm your email address by clicking on the link sent.',
          )}
        </p>
        <StyledButton
          width={StyledButtonWidth.MIN}
          label={translate('general/actions', 'OK')}
          onClick={() => onSubmit()}
        />
      </StyledVerticalStack>
    );
  }

  if (pendingEmail) {
    return (
      <StyledVerticalStack gap={6} center>
        <p className="text-dfxGray-700 text-center">{translate('screens/kyc', 'Is this email address correct?')}</p>
        <p className="text-lg font-bold text-dfxBlue-800 break-all text-center">{pendingEmail}</p>

        {error && (
          <StyledVerticalStack full center>
            <ErrorHint message={error} />
          </StyledVerticalStack>
        )}

        <StyledHorizontalStack gap={4}>
          <StyledButton
            label={translate('general/actions', 'Change')}
            onClick={steps.onChange}
            color={StyledButtonColor.STURDY_WHITE}
            width={StyledButtonWidth.FULL}
            caps
          />
          <StyledButton
            label={translate('general/actions', 'Confirm')}
            onClick={() => steps.saveUser(pendingEmail)}
            isLoading={isSaving || isUserUpdating}
            width={StyledButtonWidth.FULL}
            caps
          />
        </StyledHorizontalStack>
      </StyledVerticalStack>
    );
  }

  return (
    <Form control={control} errors={errors} rules={rules} onSubmit={onEnter} translate={translateError}>
      <StyledVerticalStack gap={6}>
        {infoText && infoTextPlacement === MailEditInfoTextPlacement.ABOVE_INPUT && (
          <InfoTextElement text={infoText} iconColor={infoTextIconColor} />
        )}
        <StyledInput
          label={translate('screens/kyc', 'Contact information')}
          placeholder={translate('screens/kyc', 'Email address')}
          name="email"
          autocomplete="email"
          hideLabel={hideLabels}
        />
        {infoText && infoTextPlacement === MailEditInfoTextPlacement.BELOW_INPUT && (
          <InfoTextElement text={infoText} iconColor={infoTextIconColor} />
        )}
        <StyledHorizontalStack gap={4}>
          {showCancelButton && onCancel && (
            <StyledButton
              label={translate('general/actions', 'Cancel')}
              onClick={onCancel}
              color={StyledButtonColor.STURDY_WHITE}
              width={StyledButtonWidth.FULL}
              caps
            />
          )}
          <StyledButton
            type="submit"
            disabled={!isValid}
            label={isOptional ? translate('general/actions', 'Finish') : translate('general/actions', 'Save')}
            onClick={onEnter}
            isLoading={isUserUpdating}
            width={StyledButtonWidth.FULL}
            caps
          />
        </StyledHorizontalStack>
      </StyledVerticalStack>
    </Form>
  );
}

function InfoTextElement({ text, iconColor }: { text: string; iconColor: IconColor }): JSX.Element {
  return <StyledInfoText iconColor={iconColor}>{text}</StyledInfoText>;
}
