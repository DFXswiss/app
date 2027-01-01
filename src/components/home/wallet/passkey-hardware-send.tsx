import { useWalletApi } from '@dfx.swiss/react';
import { useEffect, useRef, useState, type JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useLayoutContext } from '../../../contexts/layout.context';
import { useSettingsContext } from '../../../contexts/settings.context';
import { bitcoinBlockchain } from './passkey-bitcoin';
import { SEND_WITHDRAWN, errorCode, type HardwareWalletEntry } from './passkey-hardware-api';
import type { ConnectedDevice, HardwareDevices } from './passkey-hardware-devices';
import {
  forgetPayment,
  keepPayment,
  keptFailure,
  keptPayment,
  resubmitDevice,
  unresolvedPaymentError,
  type KeptPayment,
} from './passkey-hardware-kept';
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
  type SendInput,
  type SendPayment,
  type SendProgress,
  type SendResult,
  type SendReview,
  type SentStatus,
} from './passkey-transfer';
import { useWalletFeature } from './passkey-wallet-features';
import { createWalletClient, type BitcoinAccountKeys, type DeviceSend } from './wallet-client';

export const CONFIRM_ON_BITBOX = 'Check the recipient, the amount and the fee on your BitBox02 and confirm there.';
export const CONFIRM_AGAIN = 'Confirm again';

interface PasskeyHardwareSendProps {
  session: OpenPasskey;
  // The account whose coins are sent, as the page lists it.
  wallet: HardwareWalletEntry;
  // Its payment whose outcome is not known, as the device kept it: the view opens on it and not on the form.
  kept?: KeptPayment;
  // What the newest account answer says of a transaction; undefined while it lists none or only says that it waits.
  sentStatus: (txid: string) => SentStatus | undefined;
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
  // Back from a payment whose outcome is not known: it leads out of the view, never to the form.
  onLeave: () => void;
  onDone: () => void;
}

// The send of a device account: the send panel of the wallet, with the payment prepared from the coins of this account
// and signed on its BitBox02 (passkey-hardware-payment.ts). No amount is reserved for the desk and no lock is held off:
// a lock ends the payment at once, also while the device still shows it.
export default function PasskeyHardwareSend({
  session,
  wallet: listed,
  kept,
  sentStatus,
  availableSats,
  devices,
  offered,
  accountDevice,
  loadWallet,
  onEnded,
  onHeld,
  onFit,
  onSubmitted,
  onLeave,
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
  const [restored] = useState<SendProgress | undefined>(() => {
    if (!kept) return undefined;
    const failure = keptFailure(kept);
    return {
      status: 'failed',
      input: kept.input,
      review: kept.review,
      error: paymentErrorText(failure),
      failure,
    };
  });

  // The display currency the account keeps at wallet-api, as the desk reads it; CHF until it answers. wallet-api sends no
  // event when another session changes it: it is read when the view opens, again with every live version, so with every
  // `ready` as well, and before a payment is prepared. Of answers that overtake each other the one asked last counts; one
  // of another session never does.
  const [takeSettingsTurn] = useState(newestAnswers);
  const token = useRef(session.token);
  token.current = session.token;
  function readCurrency(): void {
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
  }
  useEffect(readCurrency, [session.token, live]);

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

  // wallet-api's answer to the submit of a payment: once it says what became of it, nothing of it is kept. It counts also
  // for a view that was left meanwhile.
  async function settled(txid: string | undefined, error?: unknown): Promise<void> {
    if (txid !== undefined && submitFailureCode(error) !== 'submit-unknown') await forgetPayment(listed.id, [txid]);
  }

  const payment: SendPayment = async (input, confirm) => {
    const current = takeTurn();
    onEnded(undefined);
    onHeld(false);
    readCurrency();
    const left = () => Object.assign(new Error('left'), { code: 'sign-check-refused' });
    // Another tab may have left a payment of this account without an answer since the view opened.
    if (await keptPayment(listed.id)) throw unresolvedPaymentError();
    if (!current()) throw left();
    const device = await accountDevice();
    const account = device?.signer.account();
    if (!current() || !device || !account) throw left();
    const wallet = await loadWallet();
    if (!current()) throw left();
    let asking = false;
    let shown: SendReview | undefined;
    let signedTxid: string | undefined;
    const send = createWalletClient().deviceSend(
      session,
      {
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
      },
      (prepared, signed, confirmation) => {
        signedTxid = signed.txid;
        return keepPayment(listed.id, prepared, signed, confirmation, { input, review: shown as SendReview });
      },
    );
    running.current = send;
    let confirmed = false;
    try {
      const sent = await sendFromDevice(
        send,
        wallet,
        input,
        async (review) => {
          shown = review;
          confirmed = await confirm(review);
          if (confirmed && current()) onHeld(true);
          return confirmed;
        },
        (cause) =>
          new Promise<boolean>((resolve) => {
            // The package asks again only where no submit can have arrived.
            void settled(signedTxid);
            setAgain({ reason: paymentErrorText(cause), answer: resolve });
          }),
        FeatureFlags.walletFiatValues,
      );
      await settled(signedTxid);
      return sent;
    } catch (error) {
      await settled(signedTxid, error);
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

  // The send that signed the payment submits it again. A payment the device kept over the end of its view has none: the
  // public account key of the list is enough for a submit, which asks no device.
  function resubmitter(input: SendInput, review: SendReview): DeviceSend {
    if (running.current) return running.current;
    const device = resubmitDevice(listed.descriptor, network);
    if (!device) throw unresolvedPaymentError();
    running.current = createWalletClient().deviceSend(session, device, (prepared, signed, confirmation) =>
      keepPayment(listed.id, prepared, signed, confirmation, { input, review }),
    );
    return running.current;
  }

  async function resubmit(failure: unknown, input: SendInput, review: SendReview): Promise<SendResult> {
    const { txid } = (failure as { signed: { txid: string } }).signed;
    onHeld(true);
    try {
      const sent = await resubmitFromDevice(resubmitter(input, review), failure);
      await settled(txid);
      return sent;
    } catch (error) {
      // Only an answer of wallet-api to this payment ends it.
      if (submitFailureCode(error) === 'submit-refused') await settled(txid, error);
      throw error;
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
      progress={restored}
      sentStatus={sentStatus}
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
        onLeave,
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
