import { isStepDone, KycInfo, KycSession, KycStep, KycStepStatus, TradingLimit, useKyc } from '@dfx.swiss/react';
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
import { useCustomerUser, useFreshUserForKyc } from '../hooks/customer-user.hook';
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

export function KycStatus({ showStartButton = true }: KycStatusProps): JSX.Element | null {
  const { translate } = useSettingsContext();
  const { user, isSettled: isUserSettled } = useCustomerUser();
  const { getKycInfo } = useKyc();
  const { navigate } = useNavigation();
  const { levelToString, limitToString, canRequestLimitIncrease } = useKycHelper();

  const [answer, setAnswer] = useState<{ code: string; info: KycInfo }>();
  const [isLoading, setIsLoading] = useState(true);

  // an answer of another account's KYC code no longer counts
  const kycInfo = answer && answer.code === user?.kyc.hash ? answer.info : undefined;
  const kycStarted = kycInfo?.kycSteps.some((s) => s.status !== KycStepStatus.NOT_STARTED);
  const allStepsCompleted = kycInfo?.kycSteps.every((s) => isStepDone(s));
  // After the last step the user decides whether a limit request is offered, and it can be older than the KYC info in
  // either direction (an approval or a downgrade since it was loaded): it is loaded again once per KYC info, and what it
  // grants counts only once that load has answered.
  const isUserFresh = useFreshUserForKyc(kycInfo, allStepsCompleted === true);
  // open steps continue the KYC; after the last one the API's requestLimitIncrease of the fresh user decides
  const canContinue = !allStepsCompleted || (canRequestLimitIncrease && isUserFresh);

  useEffect(() => {
    const code = user?.kyc.hash;
    if (!code) {
      setIsLoading(false);
      return;
    }

    let isCurrent = true;
    setIsLoading(true);
    getKycInfo(code)
      .then((info) => {
        if (isCurrent) setAnswer({ code, info });
      })
      .catch(() => {
        // KYC info not available, will use fallback from user object
      })
      .finally(() => {
        if (isCurrent) setIsLoading(false);
      });

    return () => {
      isCurrent = false;
    };
  }, [user?.kyc.hash]);

  function onLimitIncrease() {
    return allStepsCompleted
      ? navigate({ pathname: '/support/issue', search: '?issue-type=LimitRequest' })
      : navigate('/kyc');
  }

  // Without the KYC info the API decides the way of the limit button (capability requestLimitIncrease of /v2/user, read
  // by useKycHelper from the session account's user): the limit request where it is offered, else the KYC flow, which
  // shows the next step. A capability the API does not send counts as not offered. While the customer user is not settled
  // (loading, or disputed with every capability withheld) the button waits: a withheld capability is no denial.
  function onFallbackLimitIncrease() {
    if (!isUserSettled) return;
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
            <StyledIconButton
              icon={IconVariant.ARROW_UP}
              onClick={onFallbackLimitIncrease}
              isLoading={isLoading || !isUserSettled}
            />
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
