import type { WalletUltraPreparedPayment } from '@dfx.swiss/core';
import type { MultisigWallet } from '@dfx.swiss/wallet';
import { useEffect, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatBtc } from './passkey-bitcoin';
import { formatTime } from './passkey-business';
import type { OwnKeys } from './passkey-hardware-multisig-account';
import PasskeyHardwareMultisigProof from './passkey-hardware-multisig-proof';
import KeySetReceive, { CHECK_ON_BITBOX, type AddressCheck } from './passkey-hardware-multisig-receive';
import type { OpenPasskey } from './passkey-session';
import PasskeyWalletHistory from './passkey-wallet-history';
import { createWalletClient } from './wallet-client';
import { deviceError } from '../../../hardware/device-transport';
import type { MultisigDeviceKey } from '../../../hardware/multisig-transport';
import {
  errorCode,
  type KeySet,
  multisigErrorText,
  namedReceive,
  REMOVE_PENDING,
  SCANNING_RELOAD_MS,
} from './passkey-hardware-multisig-api';
import { GivenUpError, type MultisigDevice, useMultisigRun } from './passkey-hardware-multisig-device';
import {
  accountHistory,
  AlertLine,
  DeviceLine,
  HARDWARE_PRIMARY,
  HARDWARE_SECONDARY,
  HARDWARE_TEXT,
  HardwareBalance,
  KeyList,
  ON_THE_DEVICE,
  PART_CARD,
  StepTitle,
  WalletSheet,
} from './passkey-hardware-multisig-parts';

export const NOTHING_SPENDABLE =
  'Your coins cannot be sent yet: they are unconfirmed or held by a payment that is not final.';
export const PREPARED_PAYMENT =
  'A payment of this wallet is prepared and holds its coins. Discard it to start a new one.';

export type KeySetView = 'overview' | 'receive' | 'send' | 'sheet' | 'remove';

interface KeySetProps {
  session: OpenPasskey;
  wallet: KeySet;
  keySet: MultisigWallet;
  walletKey: MultisigDeviceKey | undefined;
  device: MultisigDevice;
  unsupported: string | undefined;
  keys: OwnKeys;
  onShow: (view: KeySetView) => void;
  // The key set is no longer in this account.
  onRemoved: () => void;
}

// A payment of this wallet that wallet-api holds prepared: its signatures, if any, were in a tab that is gone.
function PreparedPayment({
  payment,
  busy,
  onDiscard,
}: {
  payment: WalletUltraPreparedPayment;
  busy: boolean;
  onDiscard: () => void;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  return (
    <li className={PART_CARD} data-prepared={payment.preparedId}>
      <span className="block text-base font-bold tabular-nums">{formatBtc(payment.amount)}</span>
      <span className="block break-all font-mono text-xs leading-[1.5]">{payment.destination}</span>
      <span className="block text-sm leading-[1.43] text-dfxGray-800">
        {t('Prepared until {{time}}', { time: formatTime(payment.expiresAt, locale) ?? '' })}
      </span>
      <button type="button" className={`${HARDWARE_SECONDARY} mt-3`} disabled={busy} onClick={onDiscard}>
        {t('Discard')}
      </button>
    </li>
  );
}

function Overview({ session, wallet, keySet, walletKey, device, unsupported, keys, onShow }: KeySetProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const { busy, alert, run } = useMultisigRun(session.bitcoinNetwork);
  const reload = () => void keys.load().catch(() => undefined);
  const { prepared = [], spendable = 0, bound } = wallet;
  const blocked = wallet.balance.total > 0 && spendable === 0;
  const elsewhere = keys.wallets.some(
    ({ id, outgoing }) => id !== wallet.id && outgoing.some(({ txid }) => txid === keys.unresolved?.txid),
  );
  const history = accountHistory(
    // The unresolved payment of the account is shown here unless it is one of another of its key sets.
    { ...wallet, unresolvedPayment: elsewhere ? null : keys.unresolved },
    t,
    locale,
  );

  const discard = (preparedId: string) =>
    run(async (check) => {
      try {
        await createWalletClient().ultraDiscard(session, preparedId);
      } catch (error) {
        // It is over already: wallet-api holds no coins for it.
        if (!['PrepareNotFound', 'PrepareExpired'].includes(errorCode(error) ?? '')) throw error;
      }
      check();
      await keys.load().catch(() => undefined);
    });

  return (
    <div data-testid="multisig-wallet" data-key-set={wallet.id}>
      <StepTitle>{t('Multisig wallet {{checksum}}', { checksum: keySet.checksum })}</StepTitle>
      <HardwareBalance balance={wallet.balance} synced={wallet.complete}>
        {bound && (
          <p className="mt-2 flex justify-between gap-3 text-sm font-semibold leading-[1.43]">
            <span>{t('Can be sent now')}</span>
            <span className="tabular-nums" data-testid="multisig-spendable">
              {formatBtc(spendable)}
            </span>
          </p>
        )}
      </HardwareBalance>
      {bound && blocked && (
        <p role="note" className={`mt-3 ${HARDWARE_TEXT}`}>
          {t(NOTHING_SPENDABLE)}
        </p>
      )}
      {prepared.length > 0 && (
        <section aria-label={t('Prepared payment')} className="mt-3">
          <p className={HARDWARE_TEXT}>{t(PREPARED_PAYMENT)}</p>
          <ul className="mt-2 grid gap-2">
            {prepared.map((payment) => (
              <PreparedPayment
                key={payment.preparedId}
                payment={payment}
                busy={busy}
                onDiscard={() => void discard(payment.preparedId)}
              />
            ))}
          </ul>
        </section>
      )}
      <AlertLine text={alert} />
      {!bound && (
        <PasskeyHardwareMultisigProof
          session={session}
          wallet={keySet}
          walletKey={walletKey}
          device={device}
          unsupported={unsupported}
          onBound={reload}
        />
      )}
      <div className="mt-3 grid gap-2">
        <button type="button" className={HARDWARE_SECONDARY} onClick={() => onShow('receive')}>
          {t('Receive')}
        </button>
        {bound && !blocked && prepared.length === 0 && unsupported === undefined && (
          <button type="button" className={HARDWARE_SECONDARY} onClick={() => onShow('send')}>
            {t('Send')}
          </button>
        )}
      </div>
      {bound && unsupported !== undefined && <p className={`mt-3 ${HARDWARE_TEXT}`}>{t(unsupported)}</p>}
      <PasskeyWalletHistory history={history} />
      <div className="mt-6 grid gap-2">
        <button type="button" className={HARDWARE_SECONDARY} onClick={() => onShow('sheet')}>
          {t('Wallet sheet')}
        </button>
        <button type="button" className={HARDWARE_SECONDARY} onClick={reload}>
          {t('Reload data')}
        </button>
        <button type="button" className={HARDWARE_SECONDARY} onClick={() => onShow('remove')}>
          {t('Remove from this account')}
        </button>
      </div>
    </div>
  );
}

function Receive({ session, wallet, keySet, device, unsupported, keys }: KeySetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const network = session.bitcoinNetwork;
  const [checking, setChecking] = useState(false);
  const receive = namedReceive(wallet, network);
  const scanning = 'line' in receive && receive.scanning;

  useEffect(() => {
    if (!scanning) return;
    const timer = setTimeout(() => void keys.load().catch(() => undefined), SCANNING_RELOAD_MS);
    return () => clearTimeout(timer);
  }, [scanning, wallet, keys.failed]);

  // Any BitBox02 of the wallet shows the address; one that does not hold the wallet yet registers it first.
  async function check(address: string, index: number): Promise<AddressCheck> {
    setChecking(true);
    try {
      await device.connect(network);
      await device.member(keySet);
      return { matched: (await device.ask((signer) => signer.showAddress(keySet, 0, index))) === address };
    } catch (error) {
      if (error instanceof GivenUpError) return undefined;
      const other = errorCode(error) === 'hardware-address-mismatch' && deviceError(error).code === 'mismatch';
      return other ? { matched: false } : { error: multisigErrorText(error, network) };
    } finally {
      setChecking(false);
    }
  }

  return (
    <div data-testid="multisig-receive">
      <StepTitle>{t('Receive')}</StepTitle>
      <KeySetReceive
        receive={receive}
        busy={checking}
        action={unsupported === undefined ? { label: CHECK_ON_BITBOX } : { line: unsupported }}
        onCheck={check}
      />
      {device.connecting ? (
        <DeviceLine device={device} />
      ) : (
        device.asked && (
          <p role="status" className="mt-3 text-sm font-semibold leading-[1.43]">
            {t(ON_THE_DEVICE)}
          </p>
        )
      )}
      <button
        type="button"
        className={`${HARDWARE_SECONDARY} mt-6`}
        onClick={() => void keys.load().catch(() => undefined)}
      >
        {t('Reload data')}
      </button>
    </div>
  );
}

function Remove({ session, wallet, keySet, keys, onShow, onRemoved }: KeySetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const { busy, alert, run } = useMultisigRun(session.bitcoinNetwork);
  const [pending, setPending] = useState(false);

  const remove = () =>
    run(async (check) => {
      setPending(false);
      try {
        await createWalletClient().ultraRemove(session, wallet.id);
      } catch (error) {
        const code = errorCode(error);
        check();
        if (code === 'WalletPaymentPending') return setPending(true);
        // Removed on another device already.
        if (code !== 'DescriptorNotRegistered') throw error;
      }
      check();
      await keys.load().catch(() => undefined);
      check();
      onRemoved();
    });

  return (
    <div data-testid="multisig-remove">
      <StepTitle>{t('Remove from this account')}</StepTitle>
      <p className="mt-2 text-base">
        {t('Remove {{name}} from this account?', {
          name: t('Multisig wallet {{checksum}}', { checksum: keySet.checksum }),
        })}
      </p>
      <p className={`mt-3 ${HARDWARE_TEXT}`}>
        {t('Its coins stay on the blockchain. Adding the wallet again with its wallet sheet finds them.')}
      </p>
      <AlertLine text={pending ? REMOVE_PENDING : alert} />
      <button type="button" className={`${HARDWARE_PRIMARY} mt-4`} disabled={busy} onClick={() => void remove()}>
        {t(busy ? 'Removing…' : 'Remove')}
      </button>
      <button type="button" className={`${HARDWARE_SECONDARY} mt-3`} disabled={busy} onClick={() => onShow('overview')}>
        {t('Cancel')}
      </button>
    </div>
  );
}

// One 2-of-3 wallet of own keys: balance, history, payments, receive address, wallet sheet and removal. A key set that is
// not bound to this account shows no amount that can be sent and offers the proof in place of Send.
export default function PasskeyHardwareMultisigWallet({
  view,
  ...props
}: KeySetProps & { view: Exclude<KeySetView, 'send'> }): JSX.Element {
  const { translate } = useSettingsContext();
  if (view === 'receive') return <Receive {...props} />;
  if (view === 'remove') return <Remove {...props} />;
  if (view === 'overview') return <Overview {...props} />;
  return (
    <div data-testid="multisig-sheet">
      <StepTitle>{translate('screens/home', 'Wallet sheet')}</StepTitle>
      <WalletSheet wallet={props.keySet} />
      <KeyList keys={props.keySet.keys} walletKey={props.walletKey} />
    </div>
  );
}
