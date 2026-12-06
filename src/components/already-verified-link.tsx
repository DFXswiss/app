import { useUserContext } from '@dfx.swiss/react';
import { StyledLink } from '@dfx.swiss/react-components';
import { useSettingsContext } from '../contexts/settings.context';
import { useNavigation } from '../hooks/navigation.hook';
import type { JSX } from 'react';

export function AlreadyVerifiedLink({
  kycLevel,
}: {
  kycLevel?: number;
} = {}): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const { user } = useUserContext();
  const activeKycLevel = kycLevel ?? user?.kyc.level;
  const isUnlinked = activeKycLevel === 0;

  if (!isUnlinked) return <></>;

  const label = translate('screens/kyc', 'I am already verified with DFX');
  const onClick = () => navigate('/link', { setRedirect: true });

  return <StyledLink label={label} onClick={onClick} dark />;
}
