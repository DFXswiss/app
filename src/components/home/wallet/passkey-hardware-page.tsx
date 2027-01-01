import { useWalletApi } from '@dfx.swiss/react';
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  DEVICE_ERROR_TEXT,
  DeviceTransportError,
  closeDeviceTransport,
  deviceError,
  openDeviceTransport,
} from '../../../hardware/device-transport';
import { accountKey } from '../../../hardware/hardware-signer';
import type { DeviceSigner } from '../../../hardware/hardware-signer';
import {
  DEVICE_NAMES,
  HARDWARE_DEVICES,
  TRANSPORT_NAME,
  TRANSPORT_TEXT,
  UNSUPPORTED_TEXT,
  deviceSupport,
  documentPolicy,
  readPlatform,
} from '../../../hardware/platform-support';
import type {
  DeviceSupport,
  DeviceTransport,
  HardwareDevice,
  PagePolicy,
  PlatformNavigator,
} from '../../../hardware/platform-support';
import { useNavigation } from '../../../hooks/navigation.hook';
import { addressGroups, bitcoinBlockchain } from './passkey-bitcoin';
import { ADDRESS_COPIED, useCopyFeedback } from './passkey-copy';
import {
  HARDWARE_BACKEND_MISSING,
  descriptorFingerprint,
  deviceAccountQuery,
  hardwareBackend,
  registrationErrorText,
  type HardwareWalletBackend,
  type HardwareWalletEntry,
} from './passkey-hardware-api';
import { GlassDesignContext } from './passkey-glass/context';
import { CopyIconButton, GlassIcon } from './passkey-glass/page-parts';
import { GlassReveal } from './passkey-glass/reveal';
import { walletEnvForHost } from './passkey-host';
import { getOpenPasskey, sameSession, subscribeOpenPasskey, type OpenPasskey } from './passkey-session';
import { askSettings } from './passkey-settings-return';
import { WalletChoice } from './passkey-wallet-choice';
import PasskeyWalletPage from './passkey-wallet-page';

// Ledger, Trezor and BitBox02 accounts beside the passkey wallet, under /wallet/hardware (switch hardwareWallets).
// The device keeps its keys: this page reads the public account key from it, registers that key with wallet-api as an
// xpub wallet and shows what wallet-api answers. Every address check and every signature happens on the device.
//
// The page has two steps: the visitor first chooses the device in the wallet selection of the login screen
// (passkey-wallet-choice.tsx), then is guided through connecting that device, in the words of the app's connect screens
// (connect-ledger.tsx, connect-trezor.tsx, connect-bitbox.tsx). Back returns from the guide to the selection.

// The first step names how the device reaches this browser.
const PLUG_STEP: Record<DeviceTransport, string> = {
  webhid: 'Connect your {{device}} with your computer',
  webusb: 'Connect your {{device}} with your computer',
  bluetooth: 'Switch on Bluetooth and your {{device}}',
};
const CHOOSE_STEP = 'Click on "{{action}}" and choose your {{device}} in the browser window';
const UNLOCK_STEP = 'Unlock your {{device}} with its PIN';
const CONFIRM_STEP = 'Confirm on your {{device}} when it asks you to';

// The steps of the guide, as English source keys of the translation files. A BitBox02 that shows its pairing code gets
// the pairing steps of connect-bitbox.tsx instead.
function guideSteps(device: HardwareDevice, transport: DeviceTransport, pairing: boolean): string[] {
  const plug = PLUG_STEP[transport];
  if (device === 'ledger') return [plug, UNLOCK_STEP, 'Open the {{app}} app on your Ledger', CHOOSE_STEP, CONFIRM_STEP];
  if (device === 'trezor') {
    // Trezor Connect 10 runs in Trezor Suite (desktop app or Suite Web), which asks for the device itself.
    return [
      plug,
      'Click on "{{action}}"',
      'Follow the steps in Trezor Suite (desktop app, or Suite Web in a Chromium browser such as Chrome)',
      CONFIRM_STEP,
    ];
  }
  if (pairing) {
    return [
      'Check that the pairing code below matches the one displayed on your BitBox',
      'Confirm the pairing code on your BitBox',
    ];
  }
  return [plug, CHOOSE_STEP, 'Enter your password on your BitBox', 'Confirm the pairing code'];
}

// The logos of the wallet selection (public/images/wallets), as on the login screen. Each address is written out: the
// wallet client rule reads every image address of a wallet file.
function DeviceLogo({ device }: { device: HardwareDevice }): JSX.Element {
  if (device === 'ledger')
    return <img className="dfx-wallet-auth-choice-logo" src="/images/wallets/ledger.svg" alt="" />;
  if (device === 'trezor')
    return <img className="dfx-wallet-auth-choice-logo" src="/images/wallets/trezor.svg" alt="" />;
  return <img className="dfx-wallet-auth-choice-logo" src="/images/wallets/bitbox.svg" alt="" />;
}

// The frame of the wallet's other settings pages (passkey-desk.tsx).
const GLASS_MAIN =
  'relative mx-auto w-full max-w-[560px] text-left text-dfxBlue-800 passkey-step-main max-sm:-mt-[var(--dfx-page-padding-top,1.25rem)] [font-family:var(--passkey-font)]';

const DEVICE_ICON = 'M7 3h10v18H7zM10 7h4M12 17h.01';

// One connected device per wallet-api wallet, for this tab only.
interface ConnectedDevice {
  device: HardwareDevice;
  signer: DeviceSigner;
}

type ConnectState =
  | { step: 'idle' }
  | { step: 'connecting'; device: HardwareDevice; pairingCode?: string }
  | { step: 'error'; device: HardwareDevice; message: string };

type VerifyState =
  | { step: 'idle' }
  | { step: 'verifying' }
  | { step: 'matched' }
  | { step: 'mismatch' }
  | { step: 'error'; message: string };

interface PasskeyHardwarePageProps {
  // A test or the handbook passes its own browser; the page reads `navigator` otherwise.
  platform?: PlatformNavigator;
  // A test passes the page's Permissions-Policy; the page reads the document's otherwise.
  policy?: PagePolicy;
}

function errorMessage(error: unknown): string {
  if (error instanceof DeviceTransportError) return DEVICE_ERROR_TEXT[error.code];
  return registrationErrorText(error);
}

export default function PasskeyHardwarePage({ platform, policy }: PasskeyHardwarePageProps): JSX.Element {
  const glass = useContext(GlassDesignContext) !== null;
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  // The session, not the object: a change of the same session (the receive index after address discovery) replaces
  // the object but leaves the session and its devices as they are.
  const sessionKey = open ? JSON.stringify([open.token, open.credentialId]) : undefined;
  const walletApi = useWalletApi(open?.token);
  const backend = useMemo(() => hardwareBackend(walletApi), [walletApi]);
  const support = useMemo<DeviceSupport[]>(() => {
    const browser = readPlatform(platform ?? navigator, policy ?? documentPolicy());
    return HARDWARE_DEVICES.map((device) => deviceSupport(device, browser));
  }, [platform, policy]);
  const [accounts, setAccounts] = useState<HardwareWalletEntry[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [connect, setConnect] = useState<ConnectState>({ step: 'idle' });
  const [selected, setSelected] = useState<string>();
  const [verify, setVerify] = useState<VerifyState>({ step: 'idle' });
  // The addresses a device showed differently. Only a check that matches takes one out, no closed row and no failed check.
  const [refused, setRefused] = useState<readonly string[]>([]);
  // The device the visitor chose in the selection; its guide shows while it is set.
  const [chosen, setChosen] = useState<HardwareDevice>();
  const stepHeading = useRef<HTMLHeadingElement>(null);
  // Set by a step change of the visitor: the heading of the new step takes the focus, so a screen reader announces it.
  const focusStep = useRef(false);
  // The device whose guide the visitor left last, and the selection its choice is in.
  const leftDevice = useRef<HardwareDevice | undefined>(undefined);
  const choices = useRef<HTMLDivElement>(null);
  const { feedback: copied, copy, reset: resetCopied } = useCopyFeedback();
  const connected = useRef(new Map<string, ConnectedDevice>());
  // Counts the sessions this page has left: a connect that ends after the page unmounted or the open wallet changed
  // closes its device instead of keeping it.
  const generation = useRef(0);

  // No device stays held by this tab: leaving the page or the open wallet closes every connected device.
  useEffect(() => {
    const devices = connected.current;
    const left = generation;
    return () => {
      left.current += 1;
      for (const { signer } of devices.values()) void closeDeviceTransport(signer);
      devices.clear();
    };
  }, [sessionKey]);

  // Shows the device accounts wallet-api answers for the open blockchain (it filters by kind and blockchain); an answer
  // for a session that is no longer open is dropped.
  async function load(api: HardwareWalletBackend, session: OpenPasskey): Promise<void> {
    try {
      const { items } = await api.getWallets(deviceAccountQuery(bitcoinBlockchain(session.bitcoinNetwork)));
      if (!sameSession(getOpenPasskey(), session)) return;
      setAccounts(items);
      setLoadFailed(false);
    } catch {
      if (sameSession(getOpenPasskey(), session)) setLoadFailed(true);
    }
  }

  // A new session starts with a clean page at the selection: nothing of the session before (its accounts, a load or
  // connect error, the chosen device or account, an address check) is shown in it.
  useEffect(() => {
    setAccounts(undefined);
    setLoadFailed(false);
    setConnect({ step: 'idle' });
    setSelected(undefined);
    setVerify({ step: 'idle' });
    setRefused([]);
    setChosen(undefined);
    if (open && backend) void load(backend, open);
  }, [sessionKey, backend]);

  // A guide focuses its heading; Back to the selection focuses the device the visitor left, where the keyboard was.
  useEffect(() => {
    if (!focusStep.current) return;
    focusStep.current = false;
    const left = choices.current?.querySelector<HTMLButtonElement>(`[data-hardware-device="${leftDevice.current}"]`);
    (left ?? stepHeading.current)?.focus();
  }, [chosen]);

  // Opens the guide of a device, or with none returns to the selection.
  function choose(device: HardwareDevice | undefined): void {
    focusStep.current = true;
    leftDevice.current = chosen;
    setChosen(device);
    // Glass design: a list of accounts that arrives after Back opens no address.
    if (glass && !device) setSelected(undefined);
  }

  // Reads the public account key from the device and sends it to wallet-api, which decides whether it registers it; the
  // page shows the wallet it answers - a new one, or the xpub wallet it holds for this key already - or its refusal (the
  // key held in another form, docs/hardware-wallets.md). The device stays connected in this tab for the address check of
  // the answered wallet.
  async function connectDevice(
    entry: DeviceSupport & { supported: true },
    session: OpenPasskey,
    api: HardwareWalletBackend,
  ): Promise<void> {
    const { device, transport } = entry;
    const started = generation.current;
    // True once the page or the session was left: such a connect only closes its device. It writes nothing and shows
    // nothing, also not its end: the new session started clean, and a connect started there keeps its own status.
    const stale = () => generation.current !== started;
    const abandon = (opened: DeviceSigner): Promise<void> => closeDeviceTransport(opened);
    setConnect({ step: 'connecting', device });
    setVerify({ step: 'idle' });
    // A device this tab still holds is closed first, so it can be opened again.
    for (const [id, held] of connected.current) {
      if (held.device !== device) continue;
      connected.current.delete(id);
      await closeDeviceTransport(held.signer);
    }
    let signer: DeviceSigner | undefined;
    try {
      // The signer opens the device and reads its public account (xpub, master fingerprint, path).
      signer = await openDeviceTransport(device, transport, {
        bitcoinNetwork: session.bitcoinNetwork,
        env: walletEnvForHost(window.location.hostname),
        onPairingCode: (pairingCode: string) => {
          if (!stale()) setConnect({ step: 'connecting', device, pairingCode });
        },
      });
      // Checked after every wait: a connect the page or the session left asks and writes nothing more.
      if (stale()) return await abandon(signer);
      // Checked before any wallet-api call: only a public account key is ever sent.
      // The package writes the account key with its origin (`originKey()`), the form wallet-api takes.
      const extendedKey = accountKey(signer.account()?.originKey());
      const blockchain = bitcoinBlockchain(session.bitcoinNetwork);
      const wallet = await api.createXpubWallet({ blockchain, extendedKey, scriptType: 'wpkh' });
      if (stale()) return await abandon(signer);
      // The same account on another device (one seed on two devices): only the device connected last stays open.
      // It is stored before the earlier one is closed, so leaving the page during that close still closes it.
      const previous = connected.current.get(wallet.id);
      connected.current.set(wallet.id, { device, signer });
      if (previous) await closeDeviceTransport(previous.signer);
      setSelected(wallet.id);
      setConnect({ step: 'idle' });
      await load(api, session);
    } catch (error) {
      if (signer) await closeDeviceTransport(signer);
      if (!stale()) setConnect({ step: 'error', device, message: errorMessage(error) });
    }
  }

  async function verifyAddress(device: ConnectedDevice, address: string, index: number): Promise<void> {
    const started = generation.current;
    const answer = (step: 'matched' | 'mismatch') => {
      setVerify({ step });
      setRefused((before) => [...before.filter((item) => item !== address), ...(step === 'mismatch' ? [address] : [])]);
    };
    setVerify({ step: 'verifying' });
    try {
      // The signer has the device show the address and compares it with the one the account derives itself.
      const shown = await device.signer.showAddress(0, index);
      // A check the page or the session left (its device is closed by then) shows nothing in the next one.
      if (generation.current !== started) return;
      answer(shown === address ? 'matched' : 'mismatch');
    } catch (error) {
      if (generation.current !== started) return;
      const mapped = deviceError(error);
      if (mapped.code === 'mismatch') answer('mismatch');
      else setVerify({ step: 'error', message: errorMessage(mapped) });
    }
  }

  // Back leads to the settings, which opened this screen, in the glass design. Without an open wallet there are none.
  function leave(): void {
    if (glass && open) askSettings();
    navigate('/wallet');
  }

  const button =
    'min-h-[52px] rounded-[12px] px-4 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
  const busy = connect.step === 'connecting' || verify.step === 'verifying';
  const guide = chosen ? support.find((entry) => entry.device === chosen) : undefined;
  // The guide shows the accounts its device is connected for in this tab; the selection shows every account.
  const guideAccounts = guide
    ? (accounts ?? []).filter((wallet) => connected.current.get(wallet.id)?.device === guide.device)
    : [];
  const shownAccounts = guide ? guideAccounts : (accounts ?? []);

  const action = guide?.supported ? (glass ? TRANSPORT_NAME : TRANSPORT_TEXT)[guide.transport] : '';
  const accountName = (wallet: HardwareWalletEntry): string => {
    const fingerprint = descriptorFingerprint(wallet.descriptor);
    return fingerprint ? t('Bitcoin account {{fingerprint}}', { fingerprint }) : t('Bitcoin account');
  };
  const receiveOf = (wallet: HardwareWalletEntry) =>
    wallet.addresses.find((entry) => entry.chain === 0 && entry.index === 0);

  // What the check of the address on the device says, or that it runs. `mismatch`: the device showed another address.
  const verifyNote = (mismatch: boolean) => (
    <>
      {verify.step === 'verifying' && (
        <p role="status" className="mt-2 text-sm">
          {t('Compare the address on the device with the one shown here.')}
        </p>
      )}
      {verify.step === 'matched' && (
        <p role="status" className="mt-2 text-sm">
          {t('The device shows the same address.')}
        </p>
      )}
      {mismatch && (
        <p role="alert" className="mt-2 text-sm text-dfxRed-100">
          {t('The device shows another address. Do not use this address.')}
        </p>
      )}
      {verify.step === 'error' && (
        <p role="alert" className="mt-2 text-sm text-dfxRed-100">
          {t(verify.message)}
        </p>
      )}
    </>
  );
  const connectFirst = (
    <p className="mt-2 text-sm leading-[1.43] text-dfxGray-800">
      {t('Connect the device of this account to check the address on it.')}
    </p>
  );
  const noAddress = (
    <p className="text-sm leading-[1.43] text-dfxGray-800">
      {t('This account has no address yet. Try again in a moment.')}
    </p>
  );
  const checkButton = (device: ConnectedDevice, address: string) => (
    <button
      className={`${button} mt-3 w-full bg-dfxBlue-800 text-white`}
      disabled={busy}
      onClick={() => void verifyAddress(device, address, 0)}
    >
      {t('Check the address on the device')}
    </button>
  );

  function toggleAccount(wallet: HardwareWalletEntry): void {
    setSelected(selected === wallet.id ? undefined : wallet.id);
    setVerify({ step: 'idle' });
    resetCopied();
  }

  // Glass design: the row of an account unfolds its address, in full in groups of four, and the check on the device.
  function accountRow(wallet: HardwareWalletEntry): JSX.Element {
    const receive = receiveOf(wallet);
    const isSelected = selected === wallet.id;
    const device = connected.current.get(wallet.id);
    const id = `hardware-account-${wallet.id}`;
    // An address the device is still checking, or showed differently in its last answer, cannot be copied.
    const verifying = verify.step === 'verifying';
    const mismatch = receive !== undefined && refused.includes(receive.address);
    const unsafe = verifying || mismatch;
    return (
      <li key={wallet.id} data-hardware-account={wallet.id}>
        <button
          type="button"
          className="passkey-row"
          disabled={busy}
          aria-expanded={isSelected}
          aria-controls={id}
          onClick={() => toggleAccount(wallet)}
        >
          <span className="passkey-row-tile">
            <GlassIcon path={DEVICE_ICON} />
          </span>
          <span className="min-w-0 flex-1 text-base font-medium">
            {accountName(wallet)}
            <small className="block text-sm font-normal leading-[1.43] text-dfxGray-800">
              {t(wallet.syncState === 'synced' ? 'Up to date' : 'Still loading this account')}
            </small>
          </span>
          <GlassIcon path="M6 9l6 6 6-6" className="passkey-turn h-5 w-5 shrink-0" />
        </button>
        <GlassReveal id={id} open={isSelected} className="passkey-hardware-panel">
          {receive ? (
            <>
              <div className="passkey-hardware-address">
                <p className="text-sm font-semibold leading-[1.43]">{t('Address')}</p>
                <p
                  role="group"
                  className="break-words font-mono text-sm leading-[1.43] [font-feature-settings:'calt'_0]"
                  aria-label={receive.address}
                  data-testid="hardware-receive-address"
                >
                  {addressGroups(receive.address).join(' ')}
                </p>
                <CopyIconButton
                  name={t('Copy address')}
                  disabled={unsafe}
                  onCopy={() => void copy(receive.address, ADDRESS_COPIED)}
                />
              </div>
              {isSelected && copied && !unsafe && (
                <p role="status" className="text-sm leading-[1.43] text-dfxGray-800">
                  {t(copied.text)}
                </p>
              )}
              {device ? (
                <button
                  type="button"
                  className="passkey-glass-button mt-3 w-full"
                  disabled={busy}
                  onClick={() => void verifyAddress(device, receive.address, 0)}
                >
                  {t('Check the address on the device')}
                </button>
              ) : (
                connectFirst
              )}
              {isSelected && verifyNote(mismatch && !verifying)}
            </>
          ) : (
            noAddress
          )}
        </GlassReveal>
      </li>
    );
  }

  const content = (
    <PasskeyWalletPage
      key="devices"
      title={t('Hardware wallets')}
      busy={busy}
      onBack={guide ? () => choose(undefined) : leave}
    >
      <p className={glass ? 'passkey-lead' : 'mt-2 text-sm leading-[1.43] text-dfxGray-800'}>
        {t('Your device keeps its keys. Every address check and every payment is confirmed on the device.')}
      </p>
      {!open ? (
        <div className="mt-4 rounded-[16px] bg-dfxGray-300 p-4">
          <p className="text-base leading-[1.5]">{t('Open your wallet first to add a hardware wallet.')}</p>
          <button className={`${button} mt-4 w-full bg-dfxBlue-800 text-white`} onClick={() => navigate('/wallet')}>
            {t('Open wallet')}
          </button>
        </div>
      ) : (
        !backend && (
          <p role="status" className="mt-4 rounded-[16px] bg-dfxGray-300 p-4 text-sm leading-[1.43]">
            {t(HARDWARE_BACKEND_MISSING)}
          </p>
        )
      )}
      {/* Which device this browser can reach is shown also before the wallet is open; connecting needs it open. */}
      {!guide ? (
        <section aria-labelledby="hardware-choice-title" className="mt-6">
          <h2
            id="hardware-choice-title"
            ref={stepHeading}
            tabIndex={-1}
            className={`${glass ? 'text-sm font-semibold leading-[1.43]' : 'text-base font-bold'} focus:outline-none`}
          >
            {t('Choose your hardware wallet')}
          </h2>
          <div
            ref={choices}
            role="group"
            aria-label={t('Devices')}
            className={`dfx-wallet-auth-choices ${glass ? 'mt-2' : 'mt-3'}`}
          >
            {support.map((entry) => (
              <WalletChoice
                key={entry.device}
                data-hardware-device={entry.device}
                icon={<DeviceLogo device={entry.device} />}
                label={DEVICE_NAMES[entry.device]}
                note={entry.supported ? undefined : t('Not available in this browser')}
                onClick={() => choose(entry.device)}
              />
            ))}
          </div>
        </section>
      ) : (
        <section
          aria-labelledby="hardware-guide-title"
          className="mt-6 rounded-[16px] bg-dfxGray-300 p-4"
          data-hardware-device={guide.device}
        >
          <div className="flex items-center gap-3">
            <span className="dfx-wallet-auth-choice-icon" aria-hidden="true">
              <DeviceLogo device={guide.device} />
            </span>
            <h2
              id="hardware-guide-title"
              ref={stepHeading}
              tabIndex={-1}
              className="text-base font-bold focus:outline-none"
            >
              {t('Connect your {{device}}', { device: DEVICE_NAMES[guide.device] })}
            </h2>
          </div>
          {!guide.supported ? (
            <p className="mt-3 text-sm leading-[1.43] text-dfxGray-800">{t(UNSUPPORTED_TEXT[guide.reason])}</p>
          ) : (
            <>
              {/* The step list of the connect screens (ConnectInstructions of connect-shared.tsx). */}
              <ol aria-label={t('Steps')} className="mt-3 ml-6 list-decimal text-left font-bold text-dfxBlue-800">
                {guideSteps(
                  guide.device,
                  guide.transport,
                  connect.step === 'connecting' && connect.device === guide.device && !!connect.pairingCode,
                ).map((step) => (
                  <li key={step} className="mt-1">
                    {t(step, {
                      device: DEVICE_NAMES[guide.device],
                      app: 'Bitcoin',
                      action: t(action),
                    })}
                  </li>
                ))}
              </ol>
              {connect.step === 'connecting' && connect.device === guide.device && (
                <p role="status" className="mt-3 text-sm leading-[1.43]">
                  {connect.pairingCode
                    ? t('Check that your device shows this pairing code, then confirm it there: {{code}}', {
                        code: connect.pairingCode,
                      })
                    : t('Unlock your device, open the Bitcoin app and confirm on the device.')}
                </p>
              )}
              {connect.step === 'error' && connect.device === guide.device && (
                <p role="alert" className="mt-3 text-sm leading-[1.43] text-dfxRed-100">
                  {t(connect.message)}
                </p>
              )}
              {/* Shown while this device is connected for an account, whatever another device did; a connect of this
                  device closes it first, so the note is gone while it connects again or after that failed. */}
              {guideAccounts.length > 0 && (
                <p role="status" className="mt-3 text-sm leading-[1.43]">
                  {t('Your {{device}} is connected. Check the address on the device before you use it.', {
                    device: DEVICE_NAMES[guide.device],
                  })}
                </p>
              )}
              {open && backend && (
                <button
                  className={`${button} mt-4 w-full bg-dfxBlue-800 text-white`}
                  disabled={busy}
                  onClick={() => void connectDevice(guide, open, backend)}
                  aria-label={
                    glass
                      ? t('Connect {{device}} with {{transport}}', {
                          device: DEVICE_NAMES[guide.device],
                          transport: action,
                        })
                      : undefined
                  }
                >
                  {t(action)}
                </button>
              )}
            </>
          )}
        </section>
      )}
      {open && (
        <>
          {loadFailed && (
            <p role="alert" className="mt-4 text-sm leading-[1.43] text-dfxRed-100">
              {t('Your hardware wallet accounts could not be loaded. Try again later.')}
            </p>
          )}
          {shownAccounts.length > 0 && (
            <section aria-labelledby="hardware-accounts-title" className="mt-6">
              <h2
                id="hardware-accounts-title"
                className={glass ? 'text-sm font-semibold leading-[1.43]' : 'text-base font-bold'}
              >
                {t('Your hardware wallet accounts')}
              </h2>
              <ul className={glass ? 'passkey-row-card mt-2' : 'mt-2 flex flex-col gap-2'}>
                {shownAccounts.map((wallet) => {
                  if (glass) return accountRow(wallet);
                  const receive = receiveOf(wallet);
                  const isSelected = selected === wallet.id;
                  const device = connected.current.get(wallet.id);
                  return (
                    <li key={wallet.id} className="rounded-[16px] bg-dfxGray-300 p-4" data-hardware-account={wallet.id}>
                      <p className="text-base font-bold">{accountName(wallet)}</p>
                      <p className="text-sm text-dfxGray-800">
                        {t(wallet.syncState === 'synced' ? 'Up to date' : 'Still loading this account')}
                      </p>
                      <button
                        className={`${button} mt-3 w-full border border-dfxGray-500 bg-white`}
                        disabled={busy}
                        aria-expanded={isSelected}
                        onClick={() => toggleAccount(wallet)}
                      >
                        {t('Receive')}
                      </button>
                      {isSelected && (
                        <div className="mt-3">
                          {receive ? (
                            <>
                              <p className="break-all font-mono text-sm" data-testid="hardware-receive-address">
                                {receive.address}
                              </p>
                              {device ? checkButton(device, receive.address) : connectFirst}
                              {verifyNote(verify.step === 'mismatch')}
                            </>
                          ) : (
                            noAddress
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
    </PasskeyWalletPage>
  );
  return glass ? <main className={GLASS_MAIN}>{content}</main> : content;
}
