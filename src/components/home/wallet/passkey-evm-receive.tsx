import { WALLET_EVM_NETWORK_IDS, type WalletEvmNetworkId, type WalletNetworkAvailability } from '@dfx.swiss/core';
import { useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import type { EvmRegistration } from './passkey-evm-registration';
import { walletEnvForHost } from './passkey-host';
import {
  CHOOSE_RECEIVE,
  DerivedDeposit,
  NetworkIdentity,
  PasskeyDepositView,
  type DepositState,
} from './passkey-network-receive';
import { CHOICE_OFF } from './passkey-transfer';

// The EVM view of the Receive page (passkey-network-receive.tsx): the choice of the EVM network, then the one address the
// wallet has on all of them, with the warning that names the networks it receives on. The address is the same whatever
// network is chosen, so the network's name and the warning are what tells the visitor where to send. It shows only once
// wallet-api has stored exactly this address in this session (passkey-evm-registration.ts).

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

// The warning in its place where the networks are simulated (evmSimulated): they carry the names of the real ones, but a
// payment on the real network is not seen by this wallet.
export const EVM_SIMULATED_WARNING =
  'Test environment with simulated networks: {{networks}}. Only test coins without value arrive at this address. Do not send real funds to it.';

export const EVM_REGISTRATION_FAILED =
  'Your EVM address could not be confirmed. It shows here once DFX has registered it.';

// The EVM networks wallet-api reports as on, in the order of the registry.
export function evmNetworksOf(policy: WalletNetworkAvailability): readonly WalletEvmNetworkId[] {
  return WALLET_EVM_NETWORK_IDS.filter((network) => policy[network]);
}

// Whether the EVM networks of this wallet are simulated. wallet-api decides that by its environment alone: they are real
// in Production and simulated everywhere else (DFXswiss/wallet-api docs/evm-foundation.md, section 2). Its config and its
// asset registry do not say so, and the registry answers `testnet: false` for them; so this reads the environment the
// page hands to @dfx.swiss/wallet.
export function evmSimulated(): boolean {
  return walletEnvForHost(window.location.hostname) !== 'prd';
}

// What to mind before the EVM address is used; it goes wherever the address shows in a simulated environment.
export function PasskeyEvmWarning({ networks }: { networks: readonly WalletEvmNetworkId[] }): JSX.Element {
  const { translate } = useSettingsContext();
  const simulated = evmSimulated();
  return (
    <p
      role="note"
      data-testid="passkey-evm-warning"
      data-simulated={simulated}
      className={`w-full shrink-0 rounded-[16px] bg-dfxGray-300 p-3 text-left text-sm leading-[20px] text-dfxBlue-800 ${simulated ? 'font-semibold' : ''}`}
    >
      {translate('screens/home', simulated ? EVM_SIMULATED_WARNING : EVM_RECEIVE_WARNING, {
        networks: networks.map((network) => EVM_NETWORK_NAMES[network]).join(', '),
      })}
    </p>
  );
}

// `networks`: at least one (the desk hands the view over only then). One network shows its address at once, several wait
// for the choice. The choice gives its place to the address once made, so the QR code keeps its size on a small phone;
// Change network brings it back. The focus follows the visitor between the two. Its rows wrap and are centred with
// place-content-center: a direct child of the stage with justify-center is a one-line segment of the glass design
// (wallet-glass.css), which six networks do not fit.
export function PasskeyEvmReceive({
  networks,
  registration,
  onRegister,
  read,
  dfxUnreachable,
}: {
  networks: readonly WalletEvmNetworkId[];
  registration: EvmRegistration;
  // Try again after a failed registration.
  onRegister: () => void;
  read: () => string;
  dfxUnreachable: boolean;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const several = networks.length > 1;
  const [chosen, setChosen] = useState(several ? undefined : networks[0]);
  const [choosing, setChoosing] = useState(several);
  const deposit = (network: WalletEvmNetworkId) => (state: DepositState) => (
    <PasskeyDepositView
      label={EVM_NETWORK_NAMES[network]}
      state={state}
      dfxUnreachable={dfxUnreachable}
      warning={<PasskeyEvmWarning networks={networks} />}
    />
  );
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
      {registration === 'confirmed' && <DerivedDeposit read={read} reading={false} render={deposit(chosen)} />}
      {registration === 'waiting' && deposit(chosen)({ status: 'loading' })}
      {registration === 'failed' &&
        deposit(chosen)({ status: 'error', text: EVM_REGISTRATION_FAILED, retry: onRegister })}
    </>
  );
}
