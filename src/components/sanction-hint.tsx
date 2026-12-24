import { IconColor, StyledInfoText } from '@dfx.swiss/react-components';
import type { JSX } from 'react';
import { useSessionUser } from '../contexts/session-user.context';
import { useSettingsContext } from '../contexts/settings.context';
import { customerKycCapabilities } from '../util/customer-kyc-capability.util';

// The API decides whether the notice applies (capability screeningNoticeRequired of /v2/user), read only from the user
// the current session loaded (SessionUserProvider), never from a user the SDK still holds from another session.
export function SanctionHint(): JSX.Element {
  const { translate } = useSettingsContext();
  const { user } = useSessionUser();

  return customerKycCapabilities(user).screeningNoticeRequired ? (
    <StyledInfoText iconColor={IconColor.BLUE}>
      {translate(
        'screens/kyc',
        'Note: Your account is not verified. Your transaction will only be processed if you do not have the same name as a sanctioned or politically exposed person.',
      )}
    </StyledInfoText>
  ) : (
    <></>
  );
}
