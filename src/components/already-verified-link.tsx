import { useUserContext } from '@dfx.swiss/react';
import { StyledLink } from '@dfx.swiss/react-components';
import { useSettingsContext } from '../contexts/settings.context';
import { useNavigation } from '../hooks/navigation.hook';
import { customerKycCapabilities } from '../util/customer-kyc-capability.util';

// The link to an already verified account. The API decides whether the account may still be linked
// (canLinkVerifiedAccount of GET /v2/user); a missing value hides the link.
export function AlreadyVerifiedLink(): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const { user } = useUserContext();

  if (!customerKycCapabilities(user).canLinkVerifiedAccount) return <></>;

  const label = translate('screens/kyc', 'I am already verified with DFX');
  const onClick = () => navigate('/link', { setRedirect: true });

  return <StyledLink label={label} onClick={onClick} dark />;
}
