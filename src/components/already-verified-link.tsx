import { StyledLink } from '@dfx.swiss/react-components';
import { useSettingsContext } from '../contexts/settings.context';
import { useCustomerUser } from '../hooks/customer-user.hook';
import { useNavigation } from '../hooks/navigation.hook';
import { customerKycCapabilities } from '../util/customer-kyc-capability.util';

// The link to an already verified account. The API decides whether the account may still be linked
// (canLinkVerifiedAccount of GET /v2/user of the session's account, useCustomerUser); a missing or malformed field hides
// the link. It reads the settled answer only, as the trade screens do for their own condition: while the user of the
// session's account is loading, the link is hidden.
export function AlreadyVerifiedLink(): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const { user, isSettled } = useCustomerUser();
  const canLink = isSettled && customerKycCapabilities(user).canLinkVerifiedAccount;

  if (!canLink) return <></>;

  const label = translate('screens/kyc', 'I am already verified with DFX');
  const onClick = () => navigate('/link', { setRedirect: true });

  return <StyledLink label={label} onClick={onClick} dark />;
}
