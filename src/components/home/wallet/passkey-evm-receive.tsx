import { WALLET_EVM_NETWORK_IDS, type WalletEvmNetworkId, type WalletNetworkAvailability } from '@dfx.swiss/core';
import { useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { CHOOSE_RECEIVE, DerivedDeposit, NetworkIdentity, PasskeyDepositView } from './passkey-network-receive';
import { CHOICE_OFF } from './passkey-transfer';

// The EVM view of the Receive page (passkey-network-receive.tsx): the choice of the EVM network, then the one address the
// wallet has on all of them, with the warning that names the networks it receives on. The address is the same whatever
// network is chosen, so the network's name and the warning are what tells the visitor where to send.

// The names of wallet-api's registry (`networks` of GET /v1/wallet/assets), proper names in every language.
export const EVM_NETWORK_NAMES: Readonly<Record<WalletEvmNetworkId, string>> = {
  Ethereum: 'Ethereum',
  BinanceSmartChain: 'BNB Smart Chain',
  Polygon: 'Polygon',
  Arbitrum: 'Arbitrum',
  Optimism: 'Optimism',
  Base: 'Base',
};

export const EVM_RECEIVE_WARNING =
  'This address receives on: {{networks}}. Assets on other networks and assets DFX does not list do not show in this wallet.';

// The EVM networks wallet-api reports as on, in the order of the registry.
export function evmNetworksOf(policy: WalletNetworkAvailability): readonly WalletEvmNetworkId[] {
  return WALLET_EVM_NETWORK_IDS.filter((network) => policy[network]);
}

// `networks`: at least one (the desk hands the view over only then). One network shows its address at once, several wait
// for the choice. The choice gives its place to the address once made, so the QR code keeps its size on a small phone;
// Change network brings it back. The focus follows the visitor between the two. Its rows wrap and are centred with
// place-content-center: a direct child of the stage with justify-center is a one-line segment of the glass design
// (wallet-glass.css), which six networks do not fit.
export function PasskeyEvmReceive({
  networks,
  read,
  dfxUnreachable,
}: {
  networks: readonly WalletEvmNetworkId[];
  read: () => string;
  dfxUnreachable: boolean;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const several = networks.length > 1;
  const [chosen, setChosen] = useState(several ? undefined : networks[0]);
  const [choosing, setChoosing] = useState(several);
  if (choosing || chosen === undefined) {
    return (
      <>
        <p data-testid="passkey-network-hint" className="shrink-0 px-5 pb-3 pt-2 text-center text-sm text-dfxGray-800">
          {translate('screens/home', CHOOSE_RECEIVE)}
        </p>
        <div
          role="group"
          aria-label={translate('screens/home', 'EVM network')}
          data-testid="passkey-evm-network-choice"
          className="flex shrink-0 flex-wrap place-content-center items-center gap-2 px-5 pb-3"
        >
          {networks.map((network) => (
            <button
              key={network}
              type="button"
              data-network={network}
              autoFocus={network === chosen}
              className={CHOICE_OFF}
              onClick={() => {
                setChosen(network);
                setChoosing(false);
              }}
            >
              {EVM_NETWORK_NAMES[network]}
            </button>
          ))}
        </div>
      </>
    );
  }
  return (
    <>
      <div className="flex shrink-0 flex-wrap place-content-center items-center gap-x-3 px-5 pb-2">
        <NetworkIdentity network={chosen} label={EVM_NETWORK_NAMES[chosen]} />
        {several && (
          <button type="button" autoFocus className={`mb-2 ${CHOICE_OFF}`} onClick={() => setChoosing(true)}>
            {translate('screens/home', 'Change network')}
          </button>
        )}
      </div>
      <DerivedDeposit
        read={read}
        reading={false}
        render={(state) => (
          <PasskeyDepositView
            label={EVM_NETWORK_NAMES[chosen]}
            state={state}
            dfxUnreachable={dfxUnreachable}
            warning={
              <p
                role="note"
                data-testid="passkey-evm-warning"
                className="w-full shrink-0 rounded-[16px] bg-dfxGray-300 p-3 text-left text-sm leading-[20px] text-dfxBlue-800"
              >
                {translate('screens/home', EVM_RECEIVE_WARNING, {
                  networks: networks.map((network) => EVM_NETWORK_NAMES[network]).join(', '),
                })}
              </p>
            }
          />
        )}
      />
    </>
  );
}
