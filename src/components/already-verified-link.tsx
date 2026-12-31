import { useUserContext } from '@dfx.swiss/react';
import { StyledLink } from '@dfx.swiss/react-components';
import { useSettingsContext } from '../contexts/settings.context';
import { useNavigation } from '../hooks/navigation.hook';
import { customerKycCapabilities } from '../util/customer-kyc-capability.util';

// The link to an already verified account. The API decides whether the account may still be linked
// (canLinkVerifiedAccount of GET /v2/user) once it sends the field.
export function AlreadyVerifiedLink(): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const { user } = useUserContext();
  const activeKycLevel = user?.kyc.level;
  // an API without the field keeps the former rule, KYC level 0, until DFXswiss/backend#7485 is deployed
  const canLink = customerKycCapabilities(user).canLinkVerifiedAccount ?? activeKycLevel === 0;

  if (!canLink) return <></>;

  const label = translate('screens/kyc', 'I am already verified with DFX');
  const onClick = () => navigate('/link', { setRedirect: true });

  return <StyledLink label={label} onClick={onClick} dark />;
}
