import type { JSX } from 'react';
import PasskeyWaystonePage from 'src/components/home/wallet/passkey-waystone-page';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';

// /wallet/waystone (wallet-api's switch waystoneRegtest, no switch of this app): the route's loader answers 404 while
// the switch is off, its config is not loaded, this app version lacks the experiment or the page is production, so this
// screen never loads then.
export default function WaystoneExperimentScreen(): JSX.Element {
  // The page draws its own heading and back button, like the passkey wallet pages, so the app bar is left out.
  useLayoutOptions({ hasPageHeading: true, noHeader: true });

  return <PasskeyWaystonePage />;
}
