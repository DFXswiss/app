import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { MODE_LABELS, NETWORK_LABELS, type WalletNetwork } from './passkey-network-mode';
import { NETWORK_UNAVAILABLE, TESTNET_VALUE_LABEL } from './passkey-network-receive';
import type { OpenPasskey } from './passkey-session';
import PasskeyWaystone from './passkey-waystone';
import type { WaystoneSheet } from './passkey-waystone-entry';

// The home page of the wallet on Testnet (switch walletExpertMode, Expert mode with Testnet): only the test networks,
// Bitcoin Testnet (Mutinynet) and Waystone, with their test coins, which have no value. Nothing of Mainnet shows here:
// no total in a currency, no chart, no asset list, no cash balances and no Mainnet history. Waystone's balance, coins and
// activity are its section; its Receive and Send open the wallet's own Receive and Send pages with Waystone chosen, as
// every network does.
export default function PasskeyTestnetHome({
  open,
  walletApi,
  busy,
  online,
  onAction,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  busy: boolean;
  online: boolean;
  onAction: (network: WalletNetwork, sheet: WaystoneSheet) => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const row =
    'flex min-h-[60px] items-center justify-between gap-3 border-b border-dfxGray-400 px-4 py-3 last:border-b-0';
  const card = 'mt-3 overflow-hidden rounded-[16px] bg-dfxGray-300';
  const unavailable = (network: WalletNetwork) => (
    <div className={row} data-testid="passkey-testnet-network" data-network={network} data-state="unavailable">
      <b className="font-semibold">{t(NETWORK_LABELS[network])}</b>
      <span className="text-right text-sm leading-[1.43] text-dfxBlue-400">
        {t(NETWORK_UNAVAILABLE, { network: t(NETWORK_LABELS[network]) })}
      </span>
    </div>
  );
  return (
    <section data-testid="passkey-testnet" aria-labelledby="passkey-testnet-title" className="mt-6">
      <h2 id="passkey-testnet-title" className="text-[20px] font-bold leading-[1.3]">
        {t(MODE_LABELS.testnet)}
      </h2>
      <p className="mt-1 text-sm font-bold leading-[1.43] text-dfxRedBlue-400">{t(TESTNET_VALUE_LABEL)}</p>
      {/* Bitcoin Testnet (Mutinynet) comes with the Mutinynet key ring of the DFX packages (DFXswiss/packages#393). */}
      <div className={card}>{unavailable('mutinynet')}</div>
      {/* Waystone's section, or the same unavailable entry where it shows nothing (another environment, wallet-api's
          switch off, another mode, offline): Testnet always names both of its networks. */}
      {online ? (
        <PasskeyWaystone
          key={open.token}
          open={open}
          walletApi={walletApi}
          busy={busy}
          onAction={(sheet) => onAction('waystone', sheet)}
          fallback={<div className={card}>{unavailable('waystone')}</div>}
        />
      ) : (
        <div className={card}>{unavailable('waystone')}</div>
      )}
    </section>
  );
}
