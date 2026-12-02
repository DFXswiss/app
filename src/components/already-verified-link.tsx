import { KycLevel, useUserContext } from '@dfx.swiss/react';
import { StyledLink } from '@dfx.swiss/react-components';
import { useSettingsContext } from '../contexts/settings.context';
import { useNavigation } from '../hooks/navigation.hook';

export function AlreadyVerifiedLink({
  kycLevel,
  showForIncomplete = false,
}: {
  kycLevel?: number;
  showForIncomplete?: boolean;
} = {}): JSX.Element {
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const { user } = useUserContext();
  const activeKycLevel = kycLevel ?? user?.kyc.level;
  const isUnlinked = activeKycLevel === 0;
  const isIncomplete =
    showForIncomplete &&
    activeKycLevel !== undefined &&
    activeKycLevel > 0 &&
    activeKycLevel < KycLevel.Completed;

  if (!isUnlinked && !isIncomplete) return <></>;

  const label = translate('screens/kyc', 'I am already verified with DFX');
  const onClick = () => navigate(isUnlinked ? '/link' : '/login', { setRedirect: true });

  return <StyledLink label={label} onClick={onClick} dark />;
}
