import { useKycClient } from '@dfx.swiss/react';
import type { JSX } from 'react';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useMetaMask } from 'src/hooks/wallets/metamask.hook';
import { dashboardLanguage, PartnerDashboardController } from 'src/partner-wallets/partner-dashboard-controller';
import { dashboardCopy } from 'src/partner-wallets/copy';

export default function PartnerDashboardScreen(): JSX.Element {
  const { availableLanguages, changeLanguage, language: appLanguage } = useSettingsContext();
  const language = dashboardLanguage(appLanguage?.symbol);
  const { getCompanyChallenge, getPaymentSummary, signInCompany } = useKycClient();
  const wallet = useMetaMask();
  useLayoutOptions({ title: dashboardCopy(language).title, noMaxWidth: true });

  const onLanguageChange = (nextLanguage: typeof language) => {
    const selectedAppLanguage = availableLanguages.find(
      ({ symbol }) => symbol.toLowerCase() === nextLanguage.toLowerCase(),
    );
    if (selectedAppLanguage) changeLanguage(selectedAppLanguage);
  };

  return (
    <PartnerDashboardController
      language={language}
      onLanguageChange={onLanguageChange}
      getCompanyChallenge={getCompanyChallenge}
      getPaymentSummary={getPaymentSummary}
      signInCompany={signInCompany}
      wallet={wallet}
    />
  );
}
