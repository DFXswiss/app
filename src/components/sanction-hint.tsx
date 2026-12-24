import { useAuthContext, useUserContext } from '@dfx.swiss/react';
import { IconColor, StyledInfoText } from '@dfx.swiss/react-components';
import type { JSX } from 'react';
import { useSettingsContext } from '../contexts/settings.context';
import { customerKycCapabilities, sessionCustomer } from '../util/customer-kyc-capability.util';

// The API decides whether the notice applies (capability screeningNoticeRequired of /v2/user), read only from the user
// of the current session's account (sessionCustomer).
export function SanctionHint(): JSX.Element {
  const { translate } = useSettingsContext();
  const { user } = useUserContext();
  const { session } = useAuthContext();

  return customerKycCapabilities(sessionCustomer(user, session?.account)).screeningNoticeRequired ? (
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
