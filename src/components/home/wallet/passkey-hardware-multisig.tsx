import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { UNSUPPORTED_TEXT, deviceSupport, documentPolicy, readPlatform } from '../../../hardware/platform-support';
import { PASSKEY_ERROR_WALLET_NOT_LOADED } from './passkey-error-text';
import { KEYS_CHANGED, type OwnKeys } from './passkey-hardware-multisig-account';
import PasskeyHardwareMultisigAdd from './passkey-hardware-multisig-add';
import PasskeyHardwareMultisigSend from './passkey-hardware-multisig-send';
import PasskeyHardwareMultisigSetup from './passkey-hardware-multisig-setup';
import PasskeyHardwareMultisigWallet, { type KeySetView } from './passkey-hardware-multisig-wallet';
import type { OpenPasskey } from './passkey-session';
import { SendPageStepContext, useSendPageStep } from './passkey-wallet-page';
import type { MultisigDeviceKey } from '../../../hardware/multisig-transport';
import { HARDWARE_OFFLINE, type KeySet, readKeySet } from './passkey-hardware-multisig-api';
import { useMultisigDevice } from './passkey-hardware-multisig-device';
import { AlertLine, HARDWARE_SECONDARY, HARDWARE_TEXT } from './passkey-hardware-multisig-parts';

/** What the visitor chose on the page of DFX Ultra: a new wallet (three BitBox02, or two and this wallet), an existing one, or one of the list. */
export type OwnKeysStart = 'three-devices' | 'two-devices-and-wallet' | 'existing' | { id: string };

interface PasskeyHardwareMultisigProps {
  session: OpenPasskey;
  keys: OwnKeys;
  online: boolean;
  start: OwnKeysStart;
  onHeld: (held: boolean) => void;
  // How a payment ended that did not reach its submit, for the page around where this part closes with it; undefined once
  // the visitor has gone on.
  onEnded: (sentence: string | undefined) => void;
  // Back from the first view of this part.
  onLeave: () => void;
}

// The 2-of-3 wallets of the user's own keys, as steps of /wallet/ultra. The devices keep their keys: this part reads
// public keys from them, wallet-api stores the descriptor made of those, and every signature is made on a BitBox02 or
// with the key of the open wallet on this device.
export default function PasskeyHardwareMultisig({
  session,
  keys,
  online,
  start,
  onHeld,
  onEnded,
  onLeave,
}: PasskeyHardwareMultisigProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const pageStep = useSendPageStep();
  const network = session.bitcoinNetwork;
  const [opened, setOpened] = useState(typeof start === 'object' ? start.id : undefined);
  const [view, setView] = useState<KeySetView>('overview');
  // The send view holds a payment that is being sent, or shows its outcome: it stays without internet too.
  const [held, setHeld] = useState(false);
  // How the payment ended that the lost internet or a fresh answer of wallet-api stopped, until the visitor goes on.
  const [ended, setEnded] = useState<string>();
  const [retrying, setRetrying] = useState(false);
  const device = useMultisigDevice(online || held ? session.token : undefined);
  // Read once from the open key ring: after a lock there is none to read.
  const [walletKey] = useState<MultisigDeviceKey | undefined>(() => session.keys?.bitcoinMultisigAccount());
  const unsupported = useMemo(() => {
    const support = deviceSupport('bitbox02', readPlatform(navigator, documentPolicy()));
    return support.supported ? undefined : UNSUPPORTED_TEXT[support.reason];
  }, []);
  // The wallet of the send view while it holds a payment, whatever a later answer lists. That it stays on the screen is no
  // permission to sign: `offered` of the send view says whether the newest answer still lets this account send.
  const shown = useRef<KeySet | undefined>(undefined);
  const listed = keys.wallets.find(({ id }) => id === opened);
  if (listed || !held) shown.current = listed;
  const wallet = shown.current;
  const keySet = useMemo(() => wallet && readKeySet(wallet.descriptor, network), [wallet?.descriptor, network]);
  // wallet-api names other keys for this wallet than before: nothing of it is shown, and no device is asked for it.
  const changed = !held && opened !== undefined && keys.changed.includes(opened);
  // A wallet the account listed and lists no longer, against one of a setup that no answer lists yet.
  const known = useRef<string | undefined>(undefined);
  if (listed) known.current = listed.id;
  // The answer asked for after a setup is there: a wallet it does not list has left the account meanwhile.
  const [answered, setAnswered] = useState<string>();
  const gone = !wallet && !changed && opened !== undefined && [known.current, answered].includes(opened);
  // A wallet that is no longer confirmed for this account cannot send: its overview offers the proof in place of the form.
  if (view === 'send' && !held && (changed || wallet?.bound === false)) setView('overview');

  function say(sentence: string | undefined): void {
    setEnded(sentence);
    onEnded(sentence);
  }

  function show(next: KeySetView): void {
    void device.close();
    say(undefined);
    setView(next);
  }

  function hold(next: boolean): void {
    setHeld(next);
    onHeld(next);
  }

  // Back online, or still online, the wallet shows, with the payment to discard where a key had signed it, and no empty
  // form.
  function paymentEnded(sentence: string): void {
    setView('overview');
    say(sentence);
    hold(false);
  }

  const back = () => {
    if (opened !== undefined && view !== 'overview') return show('overview');
    void device.close();
    say(undefined);
    onLeave();
  };
  const backRef = useRef(back);
  backRef.current = back;
  // A step inside (the send panel) replaces Back while it shows, and gives it back to this part and not to the page.
  const setBack = useCallback(
    (handler: (() => void) | undefined) => pageStep?.setBack(handler ?? (() => backRef.current())),
    [pageStep?.setBack],
  );
  const step = useMemo(() => pageStep && { ...pageStep, setBack }, [pageStep, setBack]);
  useEffect(() => setBack(undefined), [setBack, view, opened]);
  // The page of DFX Ultra lists what the account still has. Offline this view stays: it says how a payment ended.
  const leaves = gone && online;
  useEffect(() => {
    if (leaves) onLeave();
  }, [leaves]);

  // Whether it failed says `keys.failed`.
  const load = () => keys.load().catch(() => undefined);
  // The request of a first load that failed, once more. No view offers a reload of its own beside it: wallet-api has no
  // call that compares a key set with the node anew (the hard rule on events, CONTRIBUTING.md, point 4).
  const retry = () => {
    setRetrying(true);
    void load().finally(() => setRetrying(false));
  };
  const onStored = () => void load();
  const onDone = (id: string | undefined) => {
    if (id === undefined) return onLeave();
    void load().then((account) => account && setAnswered(id));
    setOpened(id);
  };

  if (!online && !held) {
    return (
      <div className="px-4" data-testid="passkey-ultra-own">
        <AlertLine text={ended} />
        <p role="status" className="mt-4 rounded-[16px] bg-dfxGray-300 p-4 text-sm leading-[1.43]">
          {t(HARDWARE_OFFLINE)}
        </p>
      </div>
    );
  }

  const common = { session, walletKey, device, unsupported };
  if (opened === undefined) {
    return (
      <div className="px-4" data-testid="passkey-ultra-own">
        {start === 'existing' ? (
          <PasskeyHardwareMultisigAdd {...common} wallets={keys.wallets} onStored={onStored} onDone={onDone} />
        ) : (
          <PasskeyHardwareMultisigSetup
            {...common}
            wallets={keys.wallets}
            walletKey={start === 'two-devices-and-wallet' ? walletKey : undefined}
            onStored={onStored}
            onDone={onDone}
          />
        )}
      </div>
    );
  }

  if (changed) {
    return (
      <div className="px-4" data-testid="passkey-ultra-own">
        <AlertLine text={ended} />
        <AlertLine text={KEYS_CHANGED} />
      </div>
    );
  }

  if (!wallet || !keySet) {
    const failed = !wallet && keys.failed && !retrying;
    return (
      <div className="px-4" data-testid="passkey-ultra-own">
        {wallet || failed ? (
          <AlertLine text={PASSKEY_ERROR_WALLET_NOT_LOADED} />
        ) : (
          <p role="status" className={`mt-4 ${HARDWARE_TEXT}`}>
            {t('Loading…')}
          </p>
        )}
        {failed && (
          <button type="button" className={`${HARDWARE_SECONDARY} mt-4`} onClick={retry}>
            {t('Try again')}
          </button>
        )}
      </div>
    );
  }

  if (view === 'send') {
    return (
      <SendPageStepContext.Provider value={step}>
        <PasskeyHardwareMultisigSend
          {...common}
          wallet={wallet}
          keySet={keySet}
          listed={keys.offered && listed !== undefined}
          offered={keys.offered && listed?.bound === true}
          load={keys.load}
          onHeld={hold}
          onEnded={paymentEnded}
          onDone={() => show('overview')}
        />
      </SendPageStepContext.Provider>
    );
  }
  return (
    <div className="px-4" data-testid="passkey-ultra-own">
      <AlertLine text={ended} />
      <AlertLine
        text={keys.failed ? 'Your multisig wallets could not be loaded again. The data shown is older.' : undefined}
      />
      <PasskeyHardwareMultisigWallet
        key={wallet.id}
        {...common}
        view={view}
        wallet={wallet}
        keySet={keySet}
        keys={keys}
        onStored={onStored}
        onShow={show}
        onRemoved={onLeave}
      />
    </div>
  );
}
