import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { SEND_QUIET } from './passkey-transfer';
import { useSendPageStep } from './passkey-wallet-page';
import { WALLET_TITLES } from './passkey-wallet-routes';

// The way from the Send page to sending on the EVM networks, above the camera. Once the user is in a step of the Bitcoin
// payment (amount, review, result), it is gone.
export default function EvmSendEntry({ onOpen }: { onOpen: () => void }): JSX.Element | null {
  const { translate } = useSettingsContext();
  if (useSendPageStep()?.formShown) return null;
  return (
    <button type="button" className={SEND_QUIET} data-testid="passkey-evm-entry" onClick={onOpen}>
      {translate('screens/home', WALLET_TITLES['send-evm'])}
    </button>
  );
}
