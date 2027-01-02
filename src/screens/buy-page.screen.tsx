import { lazy, type JSX } from 'react';
import { BuyDone } from '../components/buy/buy-done';
import { BuyOffer } from '../components/buy/buy-offer';
import { Button, Page } from '../components/design';
import { useSettingsContext } from '../contexts/settings.context';
import { useWalletDesign } from '../contexts/wallet-design.context';
import { useBuyPage } from '../hooks/buy-page.hook';
import { useLayoutOptions } from '../hooks/layout-config.hook';

// The look of the page inside other pages and brands. It loads only where it is shown.
const EmbeddedBuy = lazy(() => import('./buy.screen'));

// /buy. The layout decides whether the page has the design of the standalone app (DESIGN.md, "Where this design
// applies"). The passkey wallet's own page /wallet/buy is no case of it: it shows buy.screen.tsx itself.
export default function BuyPageScreen(): JSX.Element {
  return useWalletDesign() ? <BuyPage /> : <EmbeddedBuy />;
}

function BuyPage(): JSX.Element {
  const buy = useBuyPage();
  const { translate } = useSettingsContext();

  useLayoutOptions({ title: buy.title, hasPageHeading: true, noPadding: true });

  if (buy.showsSwitchScreen) {
    return (
      <Page
        title={buy.title}
        action={
          <div className="flex flex-col gap-ds-close">
            <Button onClick={buy.onAddressSwitch}>{translate('general/actions', 'Yes')}</Button>
            <Button kind="secondary" onClick={buy.onCloseSwitchScreen}>
              {translate('general/actions', 'No')}
            </Button>
          </div>
        }
      >
        <p>{translate('screens/buy', 'Are you sure you want to send to a different address?')}</p>
      </Page>
    );
  }

  // The raw user: one filtered by the identity would leave the customer with a wait that never ends.
  if (buy.completedPaymentInfo) {
    return <BuyDone title={buy.title} user={buy.user} paymentInfo={buy.completedPaymentInfo} />;
  }

  return <BuyOffer buy={buy} />;
}
