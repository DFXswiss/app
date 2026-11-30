import { StyledVerticalStack } from '@dfx.swiss/react-components';
import { useSettingsContext } from '../../../contexts/settings.context';
import { WALLET_ROOT } from './passkey-wallet-routes';

export const PASSKEY_FRAMED_BODY =
  'The wallet does not open inside another page. Open it in its own tab to log in with your passkey.';
export const PASSKEY_FRAMED_LINK = 'Open in its own tab';

// The wallet in a frame of another site: no passkey ceremony and no desk, only a link that opens the
// wallet in its own tab, where the /wallet response headers refuse any framing.
export default function PasskeyFrameNote(): JSX.Element {
  const { translate } = useSettingsContext();

  return (
    <StyledVerticalStack gap={2} center>
      <p className="text-center text-dfxGray-700">{translate('screens/home', PASSKEY_FRAMED_BODY)}</p>
      <a href={WALLET_ROOT} target="_blank" rel="noopener" className="text-center font-bold text-dfxBlue-800 underline">
        {translate('screens/home', PASSKEY_FRAMED_LINK)}
      </a>
    </StyledVerticalStack>
  );
}
