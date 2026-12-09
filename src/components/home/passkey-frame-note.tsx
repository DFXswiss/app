import type { JSX } from 'react';
import { StyledVerticalStack } from '@dfx.swiss/react-components';
import { useSettingsContext } from '../../contexts/settings.context';
import { appOrigin } from '../../util/app-origin';
import { WALLET_ROOT } from './wallet/passkey-wallet-routes';

export const PASSKEY_FRAMED_BODY =
  'The wallet does not open inside another page. Open it in its own tab to log in with your passkey.';
export const PASSKEY_FRAMED_LINK = 'Open in its own tab';

// The wallet embedded in another site (a frame, or the widget inside the integrator's own page): no passkey
// ceremony and no desk, only a link that opens the wallet of this app in its own tab, where the /wallet
// response headers refuse any framing. The link is absolute because the widget runs on the integrator's host. An
// invitation the frame came with goes with it: the tab does not see the frame's storage.
export default function PasskeyFrameNote({ invite }: { invite?: string }): JSX.Element {
  const { translate } = useSettingsContext();
  const href = `${appOrigin()}${WALLET_ROOT}${invite ? `?invite=${encodeURIComponent(invite)}` : ''}`;

  return (
    <StyledVerticalStack gap={2} center>
      <p className="text-center text-dfxGray-700">{translate('screens/home', PASSKEY_FRAMED_BODY)}</p>
      <a href={href} target="_blank" rel="noopener" className="text-center font-bold text-dfxBlue-800 underline">
        {translate('screens/home', PASSKEY_FRAMED_LINK)}
      </a>
    </StyledVerticalStack>
  );
}
