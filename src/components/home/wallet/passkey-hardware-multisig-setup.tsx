import { MultisigWallet } from '@dfx.swiss/wallet';
import { useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { PASSKEY_ERROR_DEVICE_REPEATED } from './passkey-error-text';
import PasskeyHardwareMultisigProof from './passkey-hardware-multisig-proof';
import type { OpenPasskey } from './passkey-session';
import { multisigAccountKey, type MultisigDeviceKey } from '../../../hardware/multisig-transport';
import { registerKeySet } from './passkey-hardware-multisig-account';
import { coded, errorCode, type KeySet } from './passkey-hardware-multisig-api';
import { type MultisigDevice, useMultisigRun, useViewDevice } from './passkey-hardware-multisig-device';
import {
  AlertLine,
  CHECK_WALLET_KEY,
  DeviceButton,
  DeviceLine,
  HARDWARE_PRIMARY,
  HARDWARE_SECONDARY,
  HARDWARE_TEXT,
  KeyList,
  ONE_AT_A_TIME,
  StepTitle,
  WalletSheet,
} from './passkey-hardware-multisig-parts';

export const COMPARE_KEYS =
  'Each BitBox02 shows the three keys before it takes the wallet. Compare them with the keys the other BitBox02 show and, once you have it, with your wallet sheet. Never compare with this page alone.';
export const REGISTER_AGAIN = 'Connect each BitBox02 of the wallet once more, so it takes the wallet too.';
export const REGISTER_BITBOX = 'Add the wallet to this BitBox02';
export const PROOF_LATER = 'Not now';
export const NOT_CONFIRMED =
  'This wallet is not confirmed for this account yet. Open it to confirm it with one of its keys. Until then it cannot send.';

interface MultisigSetupProps {
  session: OpenPasskey;
  // The key of the open wallet, which is one of the three (configuration B); absent, three BitBox02 hold them (C).
  walletKey: MultisigDeviceKey | undefined;
  // The key sets of this account, from the newest answer.
  wallets: KeySet[];
  device: MultisigDevice;
  unsupported: string | undefined;
  // The key set was stored at wallet-api or bound.
  onStored: () => void;
  // The end of the setup; without an id wallet-api lists no wallet of it for this account.
  onDone: (id: string | undefined) => void;
}

// A new 2-of-3 wallet of own keys: read the keys of the BitBox02, one device at a time, have every BitBox02 register the
// wallet, store it at wallet-api and bind it with the proof of one key, then show the wallet sheet.
export default function PasskeyHardwareMultisigSetup({
  session,
  walletKey,
  wallets,
  device,
  unsupported,
  onStored,
  onDone,
}: MultisigSetupProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const network = session.bitcoinNetwork;
  const { busy, alert, run } = useMultisigRun(network);
  useViewDevice(device);
  const devices = walletKey ? 2 : 3;
  const [keys, setKeys] = useState<MultisigDeviceKey[]>([]);
  const [wallet, setWallet] = useState<MultisigWallet>();
  const [registered, setRegistered] = useState<string[]>([]);
  const [step, setStep] = useState<'devices' | 'store' | 'proof' | 'sheet'>('devices');
  const stored = useRef<string | undefined>(undefined);
  const [bound, setBound] = useState(false);
  // Another device of this account can confirm the wallet too: the newest answer then says so, and nothing is asked here.
  const confirmed = wallets.find((listed) => listed.bound && listed.descriptor === wallet?.descriptor);
  if (confirmed && (!bound || step === 'proof')) {
    stored.current = confirmed.id;
    setBound(true);
    if (step === 'proof') setStep('sheet');
  }

  async function repeated(): Promise<never> {
    await device.close();
    throw new Error(PASSKEY_ERROR_DEVICE_REPEATED);
  }

  // One BitBox02 after the other. The last one stays connected: it registers the wallet first.
  const readKey = () =>
    run(async (check) => {
      const signer = await device.connect(network);
      check();
      try {
        const key = multisigAccountKey(signer.key());
        if (keys.some(({ fingerprint }) => fingerprint === key.fingerprint)) return repeated();
        // A BitBox02 with the recovery words of the open wallet: taken into the list, no other one could complete it.
        if (key.fingerprint === walletKey?.fingerprint) throw coded('multisig-key-repeated');
        const read = [...keys, key];
        if (read.length === devices) {
          setWallet(MultisigWallet.create(walletKey ? [...read, walletKey] : read, network, { walletKey }));
        }
        setKeys(read);
        if (read.length < devices) await device.close();
      } catch (error) {
        // The keys read before stay, so another BitBox02 can take the place of this one.
        await device.close();
        throw error;
      }
    });

  async function store(created: MultisigWallet, check: () => void): Promise<void> {
    setStep('store');
    try {
      stored.current = await registerKeySet(session, created.descriptor);
    } catch (error) {
      // Another wallet account holds this key set: only the proof brings it here.
      if (errorCode(error) !== 'DescriptorRegisteredElsewhere') throw error;
    }
    // The account holds it now, also when this view was left meanwhile.
    if (stored.current !== undefined) onStored();
    check();
    setStep('proof');
  }

  const register = (created: MultisigWallet) =>
    run(async (check) => {
      await device.connect(network);
      check();
      const { fingerprint } = await device.member(created);
      if (registered.includes(fingerprint)) return repeated();
      // A BitBox02 with the recovery words of the open wallet holds its key and passes as a key of the wallet: counted, the
      // wallet would be stored while one of the BitBox02 read before has never taken it.
      if (!keys.some((key) => key.fingerprint === fingerprint)) {
        await device.close();
        throw coded('multisig-key-repeated');
      }
      await device.ask((signer) => signer.register(created));
      check();
      const done = [...registered, fingerprint];
      setRegistered(done);
      if (done.length < devices) return device.close();
      // The last BitBox02 stays connected: with three of them it signs the proof.
      await store(created, check);
    });

  if (!wallet) {
    return (
      <div data-testid="multisig-setup-keys">
        <StepTitle key="keys">{t(walletKey ? 'Two BitBox02 and this wallet' : 'Three BitBox02')}</StepTitle>
        <p className={`mt-2 ${HARDWARE_TEXT}`}>{t(ONE_AT_A_TIME)}</p>
        <p className="mt-4 text-base font-semibold" role="status">
          {t('{{count}} of {{total}} BitBox02 read', { count: String(keys.length), total: String(devices) })}
        </p>
        <KeyList keys={walletKey ? [walletKey, ...keys] : keys} walletKey={walletKey} />
        <AlertLine text={alert} />
        <DeviceLine device={device} />
        <DeviceButton unsupported={unsupported} disabled={busy} onClick={() => void readKey()} />
      </div>
    );
  }

  const name = t('Multisig wallet {{checksum}}', { checksum: wallet.checksum });
  const checkWalletKey = walletKey && (
    <p className={`mt-3 ${HARDWARE_TEXT}`}>{t(CHECK_WALLET_KEY, { path: walletKey.path })}</p>
  );

  if (step === 'devices') {
    return (
      <div data-testid="multisig-setup-register">
        <StepTitle key="register">{name}</StepTitle>
        <p className={`mt-2 ${HARDWARE_TEXT}`}>{t(COMPARE_KEYS)}</p>
        {checkWalletKey}
        <KeyList
          keys={wallet.keys}
          walletKey={walletKey}
          marked={(fingerprint) => (registered.includes(fingerprint) ? 'Added' : undefined)}
        />
        {!device.connected && <p className={`mt-4 ${HARDWARE_TEXT}`}>{t(REGISTER_AGAIN)}</p>}
        <AlertLine text={alert} />
        <DeviceLine device={device} />
        <DeviceButton
          label={device.connected ? REGISTER_BITBOX : undefined}
          unsupported={unsupported}
          disabled={busy}
          onClick={() => void register(wallet)}
        />
      </div>
    );
  }

  if (step === 'store') {
    return (
      <div data-testid="multisig-setup-store">
        <StepTitle key="store">{name}</StepTitle>
        {busy ? (
          <p role="status" className="mt-4 text-base">
            {t('Saving the wallet…')}
          </p>
        ) : (
          <>
            <AlertLine text={alert} />
            <button
              type="button"
              className={`${HARDWARE_PRIMARY} mt-4`}
              onClick={() => void run((check) => store(wallet, check))}
            >
              {t('Try again')}
            </button>
          </>
        )}
      </div>
    );
  }

  if (step === 'proof') {
    return (
      <div data-testid="multisig-setup-proof">
        <StepTitle key="proof">{name}</StepTitle>
        <PasskeyHardwareMultisigProof
          session={session}
          wallet={wallet}
          walletKey={walletKey}
          device={device}
          unsupported={unsupported}
          auto
          // Also after Not now: the sheet then says no longer that the wallet is not confirmed.
          onStored={(id) => {
            stored.current = id;
            setBound(true);
            onStored();
          }}
          onBound={() => setStep('sheet')}
        />
        <button type="button" className={`${HARDWARE_SECONDARY} mt-3`} onClick={() => setStep('sheet')}>
          {t(PROOF_LATER)}
        </button>
      </div>
    );
  }

  return (
    <div data-testid="multisig-setup-sheet">
      <StepTitle key="sheet">{t('Your wallet sheet')}</StepTitle>
      {!bound && stored.current !== undefined && (
        <p role="note" className="mt-2 text-sm font-semibold leading-[1.43]">
          {t(NOT_CONFIRMED)}
        </p>
      )}
      <WalletSheet wallet={wallet} />
      <button type="button" className={`${HARDWARE_PRIMARY} mt-4`} onClick={() => onDone(stored.current)}>
        {t('Done')}
      </button>
    </div>
  );
}
