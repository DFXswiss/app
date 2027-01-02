import { IconColor, StyledInfoText } from '@dfx.swiss/react-components';
import type { JSX } from 'react';
import { useSettingsContext } from '../contexts/settings.context';
import { useCustomerUser } from '../hooks/customer-user.hook';
import { customerKycCapabilities } from '../util/customer-kyc-capability.util';

// The API decides whether the notice applies (capability screeningNoticeRequired of /v2/user), read only from the user
// of the current session's account (useCustomerUser), never from a user the SDK still holds from another account. While
// that user is not settled (loading, a running refresh, a dispute) the notice waits and shows nothing, so an answer held
// from before the refresh decides nothing until the new one is in.
export function SanctionHint(): JSX.Element {
  const { translate } = useSettingsContext();
  const { user, isSettled } = useCustomerUser();

  return isSettled && customerKycCapabilities(user).screeningNoticeRequired ? (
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
