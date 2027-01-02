import { StyledButton, StyledButtonColor } from '@dfx.swiss/react-components';
import type { JSX } from 'react';
import { useSettingsContext } from '../contexts/settings.context';
import { useErrorText } from '../hooks/error-text.hook';

export function ErrorHint({
  message: rawMessage,
  code,
  onBack,
}: {
  message: string;
  code?: string; // the stable code of the API refusal, when the caller has one
  onBack?: () => void;
}): JSX.Element {
  const { text, detail } = useErrorText(rawMessage, code);
  const { translate } = useSettingsContext();

  return (
    <div>
      <p className="text-dfxRed-100">{text}</p>
      {detail !== undefined && <p className="text-dfxGray-800 text-sm">{detail}</p>}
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
