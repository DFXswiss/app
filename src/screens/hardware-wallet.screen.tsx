import type { JSX } from 'react';
import PasskeyHardwarePage from 'src/components/home/wallet/passkey-hardware-page';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';

// /wallet/hardware (switch hardwareWallets): the route's loader answers 404 while the switch is off, so this screen
// and the device SDKs behind it never load then.
export default function HardwareWalletScreen(): JSX.Element {
  // The page draws its own heading and back button, like the passkey wallet pages, so the app bar is left out.
  useLayoutOptions({ hasPageHeading: true, noHeader: true });

  return <PasskeyHardwarePage />;
}
