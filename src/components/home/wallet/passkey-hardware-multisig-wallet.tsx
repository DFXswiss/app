import type { WalletUltraPreparedPayment } from '@dfx.swiss/core';
import type { MultisigWallet } from '@dfx.swiss/wallet';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatBtc } from './passkey-bitcoin';
import { formatTime } from './passkey-business';
import type { OwnKeys } from './passkey-hardware-multisig-account';
import { discardPrepared } from './passkey-hardware-multisig-payment';
import PasskeyHardwareMultisigProof from './passkey-hardware-multisig-proof';
import KeySetReceive, { CHECK_ON_BITBOX, type AddressCheck } from './passkey-hardware-multisig-receive';
import type { OpenPasskey } from './passkey-session';
import PasskeyWalletHistory from './passkey-wallet-history';
import { createWalletClient } from './wallet-client';
import { deviceError } from '../../../hardware/device-transport';
import type { MultisigDeviceKey } from '../../../hardware/multisig-transport';
import {
  atEnd,
  errorCode,
  isOver,
  type KeySet,
  multisigErrorText,
  namedReceive,
  REMOVE_PENDING,
} from './passkey-hardware-multisig-api';
import { GivenUpError, type MultisigDevice, useMultisigRun, useViewDevice } from './passkey-hardware-multisig-device';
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
  // The proof of a key is stored: the list is read again.
  onStored: () => void;
  onShow: (view: KeySetView) => void;
  // The key set is no longer in this account.
  onRemoved: () => void;
}

// A payment of this wallet that wallet-api holds prepared: its signatures, if any, were in a tab that is gone. Why it was
// not discarded goes with it, so nothing of it is said of the next one.
function PreparedPayment({
  session,
  payment,
  load,
}: {
  session: OpenPasskey;
  payment: WalletUltraPreparedPayment;
  load: OwnKeys['load'];
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const { busy, alert, run } = useMultisigRun(session.bitcoinNetwork);

  const discard = () =>
    run(async () => {
      await discardPrepared(session, payment.preparedId);
      // The list is read again also when this view was left meanwhile.
      await load().catch(() => undefined);
    });

  return (
    <li className={PART_CARD} data-prepared={payment.preparedId}>
      <span className="block text-base font-bold tabular-nums">{formatBtc(payment.amount)}</span>
      <span className="block break-all font-mono text-xs leading-[1.5]">{payment.destination}</span>
      <span className="block text-sm leading-[1.43] text-dfxGray-800">
        {t('Prepared until {{time}}', { time: formatTime(payment.expiresAt, locale) ?? '' })}
      </span>
      <button type="button" className={`${HARDWARE_SECONDARY} mt-3`} disabled={busy} onClick={() => void discard()}>
        {t('Discard')}
      </button>
      <AlertLine text={alert} />
    </li>
  );
}

// The prepared payments that still hold coins. wallet-api names the end of each and sends no event for it, so the view
// follows it by itself: at that moment the payment is shown no longer, and the account is read for what its coins do now.
// A read that fails is repeated until one answers (useOwnKeys); after an answer, whatever it says, this payment is not
// read for again.
function useHeldPayments(
  { prepared = [] }: KeySet,
  loadUntilAnswered: OwnKeys['loadUntilAnswered'],
): WalletUltraPreparedPayment[] {
  const [, setPassed] = useState(0);
  const asked = useRef(new Set<string>());
  const held = prepared.filter(({ expiresAt }) => !isOver(expiresAt));
  // The next end; a time that cannot be read is none.
  const ends = held.map(({ expiresAt }) => Date.parse(expiresAt)).filter((end) => end > 0);
  const next = ends.length > 0 ? new Date(Math.min(...ends)).toISOString() : undefined;
  const over = prepared.filter((payment) => !held.includes(payment)).map(({ preparedId }) => preparedId);

  useEffect(() => (next === undefined ? undefined : atEnd(next, () => setPassed((count) => count + 1))), [next]);
  useEffect(() => {
    if (over.every((id) => asked.current.has(id))) return;
    over.forEach((id) => asked.current.add(id));
    loadUntilAnswered();
  }, [over.join()]);

  return held;
}

function Overview({
  session,
  wallet,
  keySet,
  walletKey,
  device,
  unsupported,
  keys,
  onStored,
  onShow,
}: KeySetProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const { spendable = 0, bound } = wallet;
  const prepared = useHeldPayments(wallet, keys.loadUntilAnswered);
  const blocked = wallet.balance.total > 0 && spendable === 0;
  const history = accountHistory(wallet, t, locale);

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
              <PreparedPayment key={payment.preparedId} session={session} payment={payment} load={keys.load} />
            ))}
          </ul>
        </section>
      )}
      {!bound && (
        <PasskeyHardwareMultisigProof
          session={session}
          wallet={keySet}
          walletKey={walletKey}
          device={device}
          unsupported={unsupported}
          onStored={onStored}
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
  useViewDevice(device);

  // Opening Receive reads the account once (RCV-4): the address shown is wallet-api's of now, also without live updates.
  // Whether the read failed says `keys.failed`; the address of the read before stays until then.
  const loadRef = useRef(keys.load);
  loadRef.current = keys.load;
  useEffect(() => {
    loadRef.current().catch(() => undefined);
  }, []);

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
      // The list is read again also when this view was left meanwhile.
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
