import {
  isStepDone,
  KycInfo,
  KycSession,
  KycStep,
  KycStepStatus,
  TradingLimit,
  useKyc,
  User,
  useUserContext,
} from '@dfx.swiss/react';
import {
  AlignContent,
  IconSize,
  IconVariant,
  StyledButton,
  StyledButtonWidth,
  StyledDataTable,
  StyledDataTableExpandableRow,
  StyledDataTableRow,
  StyledIconButton,
} from '@dfx.swiss/react-components';
import { useEffect, useState } from 'react';
import { useSettingsContext } from '../contexts/settings.context';
import { useKycHelper } from '../hooks/kyc-helper.hook';
import { useNavigation } from '../hooks/navigation.hook';

export function useKycStepIcon() {
  const { translate } = useSettingsContext();

  return function stepIcon(step: KycStep): { icon: IconVariant | undefined; label: string; size: IconSize } {
    switch (step.status) {
      case KycStepStatus.NOT_STARTED:
        return { icon: IconVariant.CHECKBOX_EMPTY, label: translate('screens/kyc', 'Not started'), size: IconSize.MD };
      case KycStepStatus.IN_PROGRESS:
        return { icon: IconVariant.EDIT, label: translate('screens/kyc', 'In progress'), size: IconSize.MD };
      case KycStepStatus.IN_REVIEW:
        return { icon: IconVariant.REVIEW, label: translate('screens/kyc', 'In review'), size: IconSize.XS };
      case KycStepStatus.COMPLETED:
        return { icon: IconVariant.CHECKBOX_CHECKED, label: translate('screens/kyc', 'Completed'), size: IconSize.MD };
      case KycStepStatus.FAILED:
        return { icon: IconVariant.CLOSE, label: translate('screens/kyc', 'Failed'), size: IconSize.MD };
      case KycStepStatus.OUTDATED:
        return { icon: IconVariant.REPEAT, label: translate('screens/kyc', 'Outdated'), size: IconSize.MD };
      case KycStepStatus.DATA_REQUESTED:
        return { icon: IconVariant.HELP, label: translate('screens/kyc', 'Data requested'), size: IconSize.MD };
      case KycStepStatus.ON_HOLD:
        return { icon: IconVariant.CHECKBOX_EMPTY, label: '', size: IconSize.MD };
    }
  };
}

interface KycStatusTableProps {
  kycInfo: KycInfo | KycSession;
  tradingLimit: TradingLimit;
  showLabel?: boolean;
  /** Shows the limit button; the caller passes it only where the customer may go on (open steps or a limit request). */
  onLimitIncrease?: () => void;
  isLoading?: boolean;
}

export function KycStatusTable({
  kycInfo,
  tradingLimit,
  showLabel = true,
  onLimitIncrease,
  isLoading = false,
}: KycStatusTableProps): JSX.Element {
  const { translate } = useSettingsContext();
  const { levelToString, limitToString, nameToString, typeToString } = useKycHelper();
  const stepIcon = useKycStepIcon();

  return (
    <StyledDataTable
      label={showLabel ? translate('screens/home', 'KYC') : undefined}
      alignContent={AlignContent.RIGHT}
      showBorder
      minWidth={false}
    >
      <StyledDataTableExpandableRow
        label={translate('screens/kyc', 'KYC level')}
        expansionItems={
          kycInfo.kycSteps.length
            ? kycInfo.kycSteps.map((step) => {
                const icon = stepIcon(step);
                return {
                  label: `${nameToString(step.name)}${step.type ? ` (${typeToString(step.type)})` : ''}`,
                  text: icon?.label || '',
                  icon: icon?.icon,
                };
              })
            : []
        }
      >
        <p>{levelToString(kycInfo.kycLevel)}</p>
      </StyledDataTableExpandableRow>
      <StyledDataTableRow label={translate('screens/kyc', 'Trading limit')}>
        <div className="flex flex-row gap-1 items-center">
          <p>{limitToString(tradingLimit)}</p>
          {onLimitIncrease && (
            <StyledIconButton icon={IconVariant.ARROW_UP} onClick={onLimitIncrease} isLoading={isLoading} />
          )}
        </div>
      </StyledDataTableRow>
    </StyledDataTable>
  );
}

interface KycStatusProps {
  showStartButton?: boolean;
}

// Per KYC code the last completed KYC answer (level and step states) for which the user was loaded again, with the user
// held before that load, for the life of the app.
const refreshedKycAnswers = new Map<string, { answer: string; staleUser: User }>();

// The SDK's reloadUser tells no failure, but a successful load puts a new user object into its context: one that is
// still the object held before the load was not loaded. Such a load does not count as done, so the next time the status
// is shown the user is loaded again. The mount that finds the failure only forgets it: loading again right there would
// repeat without end while the load keeps failing, as every load mounts the status again.
function forgetFailedReload(user: User): void {
  if (user.kyc.hash && refreshedKycAnswers.get(user.kyc.hash)?.staleUser === user)
    refreshedKycAnswers.delete(user.kyc.hash);
}

export function KycStatus({ showStartButton = true }: KycStatusProps): JSX.Element | null {
  const { translate } = useSettingsContext();
  const { user, reloadUser } = useUserContext();
  const { getKycInfo } = useKyc();
  const { navigate } = useNavigation();
  const { levelToString, limitToString, canRequestLimitIncrease } = useKycHelper();

  const [kycInfo, setKycInfo] = useState<KycInfo>();
  const [isLoading, setIsLoading] = useState(true);

  const kycStarted = kycInfo?.kycSteps.some((s) => s.status !== KycStepStatus.NOT_STARTED);
  const allStepsCompleted = kycInfo?.kycSteps.every((s) => isStepDone(s));
  // open steps continue the KYC; after the last one the API's requestLimitIncrease decides whether a request is offered
  const canContinue = !allStepsCompleted || canRequestLimitIncrease;

  // The KYC info is loaded fresh, the user can be older: an approval after the login completes the KYC while the
  // user's capabilities still say no. The user of the same account is then loaded again, once per KYC code, level and
  // state of its steps: the level can rise without a step (set by staff, or stored after the last step). The screen
  // around this component unmounts it while the user loads, so the answers already refreshed are kept outside of it: a
  // remount with the same answer loads the user no second time.
  const staleCompletedAnswer =
    user?.kyc.hash && kycInfo && allStepsCompleted && !canRequestLimitIncrease
      ? `${kycInfo.kycLevel}|${kycInfo.kycSteps.map((s) => `${s.name}:${s.status}`).join(',')}`
      : undefined;

  useEffect(() => {
    if (!user?.kyc.hash || staleCompletedAnswer === undefined) return;

    if (refreshedKycAnswers.get(user.kyc.hash)?.answer === staleCompletedAnswer) {
      forgetFailedReload(user);
      return;
    }

    refreshedKycAnswers.set(user.kyc.hash, { answer: staleCompletedAnswer, staleUser: user });
    reloadUser();
  }, [user?.kyc.hash, staleCompletedAnswer]);

  useEffect(() => {
    if (!user?.kyc.hash) {
      setIsLoading(false);
      return;
    }

    let isMounted = true;
    setIsLoading(true);
    getKycInfo(user.kyc.hash)
      .then(setKycInfo)
      .catch(() => {
        // KYC info not available, will use fallback from user object
        if (isMounted) forgetFailedReload(user);
      })
      .finally(() => setIsLoading(false));

    return () => {
      isMounted = false;
    };
  }, [user?.kyc.hash]);

  function onLimitIncrease() {
    return allStepsCompleted
      ? navigate({ pathname: '/support/issue', search: '?issue-type=LimitRequest' })
      : navigate('/kyc');
  }

  // Without the KYC info the API decides the way of the limit button (capability requestLimitIncrease of /v2/user, read
  // by useKycHelper from the session account's user): the limit request where it is offered, else the KYC flow, which
  // shows the next step. A capability the API does not send counts as not offered.
  function onFallbackLimitIncrease() {
    return canRequestLimitIncrease
      ? navigate({ pathname: '/support/issue', search: '?issue-type=LimitRequest' })
      : navigate('/kyc');
  }

  if (!user) return null;

  // Show fallback while loading or if kycInfo failed to load
  if (!kycInfo) {
    return (
      <StyledDataTable
        label={translate('screens/home', 'KYC')}
        alignContent={AlignContent.RIGHT}
        showBorder
        minWidth={false}
      >
        <StyledDataTableRow label={translate('screens/kyc', 'KYC level')}>
          <p>{levelToString(user.kyc.level)}</p>
        </StyledDataTableRow>
        <StyledDataTableRow label={translate('screens/kyc', 'Trading limit')}>
          <div className="flex flex-row gap-1 items-center">
            <p>{limitToString(user.tradingLimit)}</p>
            <StyledIconButton icon={IconVariant.ARROW_UP} onClick={onFallbackLimitIncrease} isLoading={isLoading} />
          </div>
        </StyledDataTableRow>
      </StyledDataTable>
    );
  }

  return (
    <>
      <KycStatusTable
        kycInfo={kycInfo}
        tradingLimit={kycInfo.tradingLimit}
        onLimitIncrease={canContinue ? onLimitIncrease : undefined}
        isLoading={isLoading}
      />
      {showStartButton && !allStepsCompleted && (
        <StyledButton
          width={StyledButtonWidth.FULL}
          label={translate('general/actions', kycStarted ? 'Continue' : 'Start')}
          onClick={() => navigate('/kyc')}
          isLoading={isLoading}
        />
      )}
    </>
  );
}
