import { useKycClient } from '@dfx.swiss/react';
import { type JSX, useCallback, useState } from 'react';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useMetaMask } from 'src/hooks/wallets/metamask.hook';
import {
  dashboardLanguage,
  WalletPartnerDashboardController,
} from 'src/wallet-partner-dashboard/wallet-partner-dashboard-controller';
import { dashboardCopy } from 'src/wallet-partner-dashboard/copy';
import ErrorScreen from 'src/screens/error.screen';

// The WalletPartner statistics follow the API's signal alone (src/util/payment-summary-capability.util.ts): when the company
// sign-in does not grant them, the page answers with the app's screen for an unknown path, sends no summary request
// and shows no error of its own (CONTRIBUTING.md, "No app pull request waits for the backend").
export default function WalletPartnerDashboardScreen(): JSX.Element {
  const { availableLanguages, changeLanguage, language: appLanguage } = useSettingsContext();
  const language = dashboardLanguage(appLanguage?.symbol);
  const { getCompanyChallenge, getPaymentSummary, signInCompany } = useKycClient();
  const wallet = useMetaMask();
  const [unavailable, setUnavailable] = useState(false);
  const onUnavailable = useCallback(() => setUnavailable(true), []);
  // the dashboard draws its own design; without the signal ErrorScreen takes over with the layout of an unknown path
  useLayoutOptions({ title: dashboardCopy(language).title, noMaxWidth: true, noWalletDesign: true }, !unavailable);

  const onLanguageChange = (nextLanguage: typeof language) => {
    const selectedAppLanguage = availableLanguages.find(
      ({ symbol }) => symbol.toLowerCase() === nextLanguage.toLowerCase(),
    );
    if (selectedAppLanguage) changeLanguage(selectedAppLanguage);
  };

  if (unavailable) return <ErrorScreen />;

  return (
    <WalletPartnerDashboardController
      language={language}
      onLanguageChange={onLanguageChange}
      getCompanyChallenge={getCompanyChallenge}
      getPaymentSummary={getPaymentSummary}
      signInCompany={signInCompany}
      onUnavailable={onUnavailable}
      wallet={wallet}
    />
  );
}
