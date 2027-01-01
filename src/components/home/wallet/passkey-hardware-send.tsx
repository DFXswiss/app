import { useWalletApi } from '@dfx.swiss/react';
import { useEffect, useRef, useState, type JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useLayoutContext } from '../../../contexts/layout.context';
import { useSettingsContext } from '../../../contexts/settings.context';
import { bitcoinBlockchain } from './passkey-bitcoin';
import { SEND_WITHDRAWN, errorCode, type HardwareWalletEntry } from './passkey-hardware-api';
import type { ConnectedDevice, HardwareDevices } from './passkey-hardware-devices';
import { resubmitFromDevice, sendFromDevice } from './passkey-hardware-payment';
import { HARDWARE_PRIMARY, HARDWARE_SECONDARY } from './passkey-hardware-style';
import { useLiveVersion } from './passkey-live';
import { newestAnswers } from './passkey-newest';
import { useOnline } from './passkey-offline';
import { isWalletCurrency, readWalletCurrency, type WalletCurrency } from './passkey-price';
import type { OpenPasskey } from './passkey-session';
import { submitFailureCode } from './passkey-submit';
import {
  DangerNotice,
  PasskeySendPanel,
  paymentErrorText,
  type SendPayment,
  type SendResult,
} from './passkey-transfer';
import { useWalletFeature } from './passkey-wallet-features';
import { createWalletClient, type BitcoinAccountKeys, type DeviceSend } from './wallet-client';

export const CONFIRM_ON_BITBOX = 'Check the recipient, the amount and the fee on your BitBox02 and confirm there.';
export const CONFIRM_AGAIN = 'Confirm again';

interface PasskeyHardwareSendProps {
  session: OpenPasskey;
  // The balance of the account as wallet-api answered it last, in sats.
  availableSats: string | undefined;
  devices: HardwareDevices;
  // Whether wallet-api's newest answer still lets this account send. Once it does not, a payment before its submit ends,
  // also while the device shows it; the page keeps this view only for one that was submitted.
  offered: boolean;
  // The BitBox02 of the account, connected now where this tab holds none; undefined when the page was left meanwhile.
  accountDevice: () => Promise<ConnectedDevice | undefined>;
  // The wallet as wallet-api lists it now: a payment takes its change only at an address that list names as unused.
  loadWallet: () => Promise<HardwareWalletEntry>;
  // The payment ended because the wallet was locked, the internet is gone or the account can send no more, before anything
  // was submitted: the page keeps the sentence, as this view goes. undefined when a payment starts: a sentence of an
  // earlier one does not speak of it.
  onEnded: (sentence: string | undefined) => void;
  // Whether this view holds a payment that is being sent, or whose outcome it shows: only this view says how that payment
  // ended and submits it again (Try again), so the page keeps it on the screen, as the desk keeps its send page.
  onHeld: (held: boolean) => void;
  // Glass design: whether the screen of the send that shows now fits the viewport, for the page's frame.
  onFit: (fit: boolean) => void;
  // A payment was handed to wallet-api, or may have been.
  onSubmitted: () => void;
  onDone: () => void;
}

// The send of a device account: the send panel of the wallet, with the payment prepared from the coins of this account
// and signed on its BitBox02 (passkey-hardware-payment.ts). No amount is reserved for the desk and no lock is held off:
// a lock ends the payment at once, also while the device still shows it.
export default function PasskeyHardwareSend({
  session,
  availableSats,
  devices,
  offered,
  accountDevice,
  loadWallet,
  onEnded,
  onHeld,
  onFit,
  onSubmitted,
  onDone,
}: PasskeyHardwareSendProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const scrollRef = useLayoutContext()?.scrollRef;
  const walletApi = useWalletApi(session.token);
  const destinationCheck = useWalletFeature('destinationCheck');
  const live = useLiveVersion();
  const network = session.bitcoinNetwork;
  const blockchain = bitcoinBlockchain(network);
  const [currency, setCurrency] = useState<WalletCurrency>(() =>
    FeatureFlags.walletDataCentral ? 'CHF' : readWalletCurrency(),
  );
  // The device shows the payment, or the signed payment waits for its confirmation.
  const [onDevice, setOnDevice] = useState(false);
  const [again, setAgain] = useState<{ reason: string; answer: (yes: boolean) => void }>();
  const running = useRef<DeviceSend | undefined>(undefined);
  // The payment this view runs: the next one, or leaving the view, takes its turn away.
  const turn = useRef(0);

  // The display currency the account keeps at wallet-api, as the desk reads it; CHF until it answers. wallet-api sends no
  // event when another session changes it: it is read again with every live version, so with every `ready` as well. Of
  // answers that overtake each other the one asked last counts; one of another session never does.
  const [takeSettingsTurn] = useState(newestAnswers);
  const token = useRef(session.token);
  token.current = session.token;
  useEffect(() => {
    if (!FeatureFlags.walletDataCentral || !FeatureFlags.walletFiatValues) return;
    const newest = takeSettingsTurn();
    createWalletClient()
      .walletSettings(session)
      .then(
        ({ currency: kept }) => {
          if (token.current === session.token && isWalletCurrency(kept) && newest()) setCurrency(kept);
        },
        () => undefined,
      );
  }, [session.token, live]);

  // Ends the payment before, where it was not handed over yet, and answers whether the new turn is still the current one.
  function takeTurn(): () => boolean {
    const own = ++turn.current;
    running.current?.end();
    running.current?.release();
    running.current = undefined;
    return () => turn.current === own;
  }

  // Leaving the view ends its payment, also one that still waits for its device or the wallet list, with the connect of
  // that device, and holds the page no longer, whichever way it was left.
  useEffect(
    () => () => {
      takeTurn();
      devices.giveUpConnect();
      onHeld(false);
    },
    [],
  );

  // A payment whose submit has started keeps the answer of the submit.
  const withdrawn = useRef(false);
  useEffect(() => {
    withdrawn.current = !offered;
    if (!offered) running.current?.end();
  }, [offered]);

  // The page closes its devices with the lost internet. The payment ends in the same step, before the closed device can
  // fail its request: what is said then is that the payment ended, not that the device did not answer.
  const online = useOnline();
  useEffect(() => {
    if (!online) running.current?.end();
  }, [online]);

  const payment: SendPayment = async (input, confirm) => {
    const current = takeTurn();
    onEnded(undefined);
    onHeld(false);
    const left = () => Object.assign(new Error('left'), { code: 'sign-check-refused' });
    const device = await accountDevice();
    const account = device?.signer.account();
    if (!current() || !device || !account) throw left();
    const wallet = await loadWallet();
    if (!current()) throw left();
    let asking = false;
    const send = createWalletClient().deviceSend(session, {
      account: account as BitcoinAccountKeys,
      signer: {
        signPsbt: async (psbt, context) => {
          asking = true;
          setOnDevice(true);
          try {
            return await devices.ask(device, (signer) => signer.signPsbt(psbt, context));
          } finally {
            asking = false;
            if (current()) setOnDevice(false);
          }
        },
      },
    });
    running.current = send;
    let confirmed = false;
    try {
      return await sendFromDevice(
        send,
        wallet,
        input,
        async (review) => {
          confirmed = await confirm(review);
          if (confirmed && current()) onHeld(true);
          return confirmed;
        },
        (cause) =>
          new Promise<boolean>((resolve) => {
            setAgain({ reason: paymentErrorText(cause), answer: resolve });
          }),
        FeatureFlags.walletFiatValues,
      );
    } catch (error) {
      // Only this code says that nothing was sent; a payment whose submit had started keeps the answer of the submit.
      if (errorCode(error) === 'sign-check-refused') {
        if (send.closed) onEnded(paymentErrorText(error));
        else if (withdrawn.current && current()) onEnded(SEND_WITHDRAWN);
      }
      // Without a submit there is no outcome to keep.
      if (submitFailureCode(error) === undefined && current()) onHeld(false);
      // What the device still shows is dropped with its connection, and the account counts as not connected.
      if (send.ended.aborted && asking) await devices.close(device);
      throw error;
    } finally {
      if (current()) {
        setOnDevice(false);
        setAgain(undefined);
      }
      if (confirmed) onSubmitted();
    }
  };

  async function resubmit(failure: unknown): Promise<SendResult> {
    try {
      return await resubmitFromDevice(running.current as DeviceSend, failure);
    } finally {
      onSubmitted();
    }
  }

  function decide(yes: boolean): void {
    again?.answer(yes);
    setAgain(undefined);
  }

  return (
    <PasskeySendPanel
      scrollRef={scrollRef}
      loadFees={() => walletApi.getBitcoinFees(blockchain)}
      send={payment}
      resubmit={resubmit}
      onDone={onDone}
      form
      onFit={onFit}
      sellDisabled
      live={live}
      network={network}
      availableSats={availableSats}
      fiat={FeatureFlags.walletFiatValues ? { currency, load: walletApi.getBtcValue, blockchain } : undefined}
      checkDestination={destinationCheck ? (input) => walletApi.checkDestination({ input, blockchain }) : undefined}
      signing={{
        // Back gives the payment up: a signed one is released, any other step of it ends at once.
        onBack: () => (again ? decide(false) : running.current?.end()),
        // The outcome was seen: what follows is a form with the balance of the account, which the page shows only online.
        onForm: () => onHeld(false),
        note: again ? (
          <div className="grid gap-2" data-testid="hardware-send-again">
            <DangerNotice title={t(again.reason)} />
            <button type="button" className={HARDWARE_PRIMARY} onClick={() => decide(true)}>
              {t(CONFIRM_AGAIN)}
            </button>
            <button type="button" className={HARDWARE_SECONDARY} onClick={() => decide(false)}>
              {t('Cancel')}
            </button>
          </div>
        ) : onDevice ? (
          <p role="status" className="text-base leading-[1.5]" data-testid="hardware-send-device">
            {t(CONFIRM_ON_BITBOX)}
          </p>
        ) : null,
      }}
    />
  );
}
