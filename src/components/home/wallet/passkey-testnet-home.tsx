import type { JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { MODE_LABELS, NETWORK_LABELS, type WalletNetwork } from './passkey-network-mode';
import { formatBtc } from './passkey-bitcoin';
import {
  MUTINYNET_READ_FAILED,
  NETWORK_UNAVAILABLE,
  TESTNET_VALUE_LABEL,
  useMutinynetAccount,
  type MutinynetRead,
} from './passkey-network-receive';
import type { OpenPasskey } from './passkey-session';
import PasskeyWaystone from './passkey-waystone';
import type { WaystoneSheet } from './passkey-waystone-entry';

// The home page of the wallet on Testnet (switch walletExpertMode, Expert mode with Testnet): only the test networks,
// Bitcoin Testnet (Mutinynet) and Waystone, with their test coins, which have no value. Mutinynet shows its balance and
// Receive, which opens the wallet's Receive page with Mutinynet chosen; sending on it is not offered yet. Nothing of Mainnet shows here:
// no total in a currency, no chart, no asset list, no cash balances and no Mainnet history. Waystone's balance, coins and
// activity are its section; its Receive and Send open the wallet's own Receive and Send pages with Waystone chosen, as
// every network does.
export default function PasskeyTestnetHome({
  open,
  walletApi,
  busy,
  online,
  onAction,
  mutinynet,
}: {
  open: OpenPasskey;
  walletApi: unknown;
  busy: boolean;
  online: boolean;
  onAction: (network: WalletNetwork, sheet: WaystoneSheet) => void;
  // Mutinynet of the unlocked wallet (wallet-client.ts mutinynetAccount); absent: not available (locked, offline,
  // Bitcoin off).
  mutinynet?: MutinynetRead;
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
      <div className={card}>
        {mutinynet && online ? (
          <MutinynetRow
            key={open.token}
            read={mutinynet}
            row={row}
            busy={busy}
            unavailable={unavailable('mutinynet')}
            onReceive={() => onAction('mutinynet', 'receive')}
          />
        ) : (
          unavailable('mutinynet')
        )}
      </div>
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

export const MUTINYNET_LOADING = 'Loading balance …';

// Mutinynet's row: its balance and Receive once wallet-api answered, the same unavailable entry where it does not offer
// Mutinynet, and Try again after a failed read.
function MutinynetRow({
  read,
  row,
  busy,
  unavailable,
  onReceive,
}: {
  read: MutinynetRead;
  row: string;
  busy: boolean;
  unavailable: JSX.Element;
  onReceive: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const state = useMutinynetAccount(read);
  if (state.status === 'unavailable') return unavailable;
  const button =
    'min-h-[44px] shrink-0 rounded-[12px] border border-dfxBlue-800 px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-2 disabled:opacity-50';
  return (
    <div className={row} data-testid="passkey-testnet-network" data-network="mutinynet" data-state={state.status}>
      <div className="grid min-w-0 gap-0.5">
        <b className="font-semibold">{t(NETWORK_LABELS.mutinynet)}</b>
        {state.status === 'ready' ? (
          <span data-testid="passkey-testnet-mutinynet-balance" className="text-sm leading-[1.43] text-dfxBlue-400">
            {formatBtc(state.account.balanceSats)}
          </span>
        ) : state.status === 'error' ? (
          <span role="alert" className="text-sm leading-[1.43] text-dfxRed-100">
            {t(MUTINYNET_READ_FAILED)}
          </span>
        ) : (
          <span role="status" className="text-sm leading-[1.43] text-dfxBlue-400">
            {t(MUTINYNET_LOADING)}
          </span>
        )}
      </div>
      {state.status === 'error' ? (
        <button type="button" className={button} onClick={state.retry}>
          {t('Try again')}
        </button>
      ) : (
        <button type="button" className={button} disabled={busy || state.status !== 'ready'} onClick={onReceive}>
          {t('Receive')}
        </button>
      )}
    </div>
  );
}
