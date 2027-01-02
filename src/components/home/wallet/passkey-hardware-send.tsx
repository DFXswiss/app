import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { useWalletApi } from '@dfx.swiss/react';
import { useEffect, useRef, useState, type JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useLayoutContext } from '../../../contexts/layout.context';
import { useSettingsContext } from '../../../contexts/settings.context';
import { bitcoinBlockchain } from './passkey-bitcoin';
import { SEND_WITHDRAWN, errorCode, type HardwareWalletEntry } from './passkey-hardware-api';
import type { ConnectedDevice, HardwareDevices } from './passkey-hardware-devices';
import {
  PAYMENT_RECORD_GONE,
  claimPayment,
  forgetPayment,
  holdPayment,
  keepPayment,
  keptFailure,
  keptPayments,
  leavePayment,
  newView,
  resubmitDevice,
  submittedPayment,
  unresolvedPaymentError,
  type KeptPayment,
  type SignedTransaction,
} from './passkey-hardware-kept';
import { outcomeFromDevice, resubmitFromDevice, sendFromDevice } from './passkey-hardware-payment';
import { CONFIRM_AGAIN, CONFIRM_ON_BITBOX, HARDWARE_PRIMARY, HARDWARE_SECONDARY } from './passkey-hardware-style';
import { useLiveVersion } from './passkey-live';
import { newestAnswers } from './passkey-newest';
import { useOnline } from './passkey-offline';
import { isWalletCurrency, readWalletCurrency, type WalletCurrency } from './passkey-price';
import { shownByChain, type SubmittedPayment } from './passkey-outgoing';
import type { OpenPasskey } from './passkey-session';
import {
  paymentFailure,
  provenUnsent,
  submitFailureCode,
  unknownOutcome,
  type KeptSubmitFailure,
} from './passkey-submit';
import {
  DangerNotice,
  PasskeySendPanel,
  paymentErrorText,
  type SendInput,
  type SendPayment,
  type SendProgress,
  type SendResult,
  type SendReview,
} from './passkey-transfer';
import { useWalletFeature } from './passkey-wallet-features';
import {
  createWalletClient,
  type BitcoinAccountKeys,
  type DeviceSend,
  type KeepBeforeSubmit,
  type PreparedBitcoinAccountSend,
} from './wallet-client';

export { CONFIRM_AGAIN, CONFIRM_ON_BITBOX };

// A signed payment as its failure names it, for a submit of the same one again, and what the screen shows of it.
type SignedPayment = Omit<KeptSubmitFailure<PreparedBitcoinAccountSend, SignedTransaction>, 'code' | 'refusal'>;
type Shown = Pick<KeptPayment, 'input' | 'review'>;

interface PasskeyHardwareSendProps {
  session: OpenPasskey;
  // The account whose coins are sent, as the page lists it.
  wallet: HardwareWalletEntry;
  // Its payment that is not known to be on the network, as the device kept it: the view opens on it and not on the form.
  kept?: KeptPayment;
  // The row of a submitted payment in the newest account answer; undefined while it has no news of it.
  submittedRow: (payment: SubmittedPayment) => WalletBitcoinOutgoing | undefined;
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
  submittedRow,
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
  // The payment this view handed over last, or opened on: what the panel follows by its transaction.
  const submitted = useRef<SubmittedPayment | undefined>(kept && submittedPayment(kept));
  // This view in the record of a payment it submits: another tab can hold the same one.
  const [view] = useState(newView);
  const newestRow = useRef(submittedRow);
  newestRow.current = submittedRow;
  // The network has this payment, or its end: another one may be sent beside it.
  const landed = (payment: KeptPayment) => shownByChain(newestRow.current(submittedPayment(payment)));
  const [restored] = useState<SendProgress | undefined>(() => {
    if (!kept) return undefined;
    // wallet-api took it. The panel follows its row, and names one the network refused as open.
    if (submittedRow(submittedPayment(kept))) {
      return { status: 'done', input: kept.input, review: kept.review, result: { txid: kept.signed.txid } };
    }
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

  // wallet-api's answer to the submit of a payment. That it took the payment is no end of it: the record stays until the
  // account shows the payment in a block (passkey-hardware-page.tsx), or this answer does. It counts also for a view that
  // was left meanwhile.
  async function accepted(prepareId: string | undefined, { status }: SendResult): Promise<void> {
    if (prepareId !== undefined && status === 'confirmed') await forgetPayment(listed.id, prepareId);
  }

  // Before every submit of this view: a payment that may have been sent needs the record the device has of it, any other
  // one is written. One whose record is gone is put back before its outcome is asked.
  async function keep(
    ...[prepared, signed, confirmation, maybeSent, shown]: [...Parameters<KeepBeforeSubmit>, Shown]
  ): Promise<void> {
    if (!maybeSent) return keepPayment(listed.id, view, prepared, signed, confirmation, shown, landed);
    try {
      await claimPayment(listed.id, view, prepared.prepare.prepareId);
    } catch (error) {
      if (errorCode(error) === PAYMENT_RECORD_GONE) {
        await holdPayment(listed.id, prepared, signed, confirmation, shown);
      }
      throw error;
    }
  }

  // What the failure of a signed payment comes to, with the record brought in line: the payment was sent after all, or the
  // failure this view shows. wallet-api's answer that it never takes the payment ends it for every tab. Any other proof
  // that nothing was sent speaks of this view alone (`lost`: not of an earlier submit whose answer never came), so it
  // counts only once this view has removed the record as the last one in it. Else the payment stays open and its record
  // holds the next one off. wallet-api is asked for the outcome where the record says nothing of the payment, and after a
  // final refusal, which every further submit would only meet again.
  async function settle(
    error: unknown,
    signed: SignedPayment,
    shown: Shown,
    lost: boolean,
    send: DeviceSend,
  ): Promise<SendResult> {
    const { prepared, signed: transaction, confirmation } = signed;
    const { prepareId } = prepared.prepare;
    const proof = provenUnsent(error);
    if (proof === 'over') {
      await forgetPayment(listed.id, prepareId);
      throw error;
    }
    const leaving = proof === 'unsent' && !lost ? await leavePayment(listed.id, view, prepareId) : undefined;
    if (leaving === 'unsent') throw error;
    await holdPayment(listed.id, prepared, transaction, confirmation, shown);
    if (submitFailureCode(error) === 'submit-unknown') throw error;
    const open = unknownOutcome(signed, error);
    if (proof === 'unsent' && leaving !== 'unknown') throw open;
    let sent: SendResult;
    try {
      sent = await outcomeFromDevice(send, open);
    } catch (answer) {
      if (provenUnsent(answer) !== 'over') throw answer;
      await forgetPayment(listed.id, prepareId);
      // Never a failure that offers to submit it again: the question ended the payment.
      throw paymentFailure(error).retry ? answer : error;
    }
    await accepted(prepareId, sent);
    return sent;
  }

  const payment: SendPayment = async (input, confirm) => {
    const current = takeTurn();
    onEnded(undefined);
    onHeld(false);
    readCurrency();
    const left = () => Object.assign(new Error('left'), { code: 'sign-check-refused' });
    // Another tab may have left a payment of this account without an outcome since the view opened, and the network may
    // have refused one it had.
    if (!(await keptPayments(listed.id)).every(landed)) throw unresolvedPaymentError();
    if (!current()) throw left();
    const device = await accountDevice();
    const account = device?.signer.account();
    if (!current() || !device || !account) throw left();
    const wallet = await loadWallet();
    if (!current()) throw left();
    let asking = false;
    let shown: SendReview | undefined;
    let handed: SignedPayment | undefined;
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
      (prepared, signed, confirmation, maybeSent) => {
        handed = { prepared, signed, confirmation };
        if (current()) submitted.current = { prepareId: prepared.prepare.prepareId, txid: signed.txid };
        return keep(prepared, signed, confirmation, maybeSent, { input, review: shown as SendReview });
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
            // The package asks again only where no submit of this view can have arrived.
            if (handed) void leavePayment(listed.id, view, handed.prepared.prepare.prepareId);
            setAgain({ reason: paymentErrorText(cause), answer: resolve });
          }),
        FeatureFlags.walletFiatValues,
      );
      await accepted(handed?.prepared.prepare.prepareId, sent);
      return sent;
    } catch (caught) {
      let error: unknown = caught;
      if (handed) {
        try {
          return await settle(caught, handed, { input, review: shown as SendReview }, false, send);
        } catch (settled) {
          error = settled;
        }
      }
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
    running.current = createWalletClient().deviceSend(session, device, (...submit) =>
      keep(...submit, { input, review }),
    );
    return running.current;
  }

  async function resubmit(failure: unknown, input: SendInput, review: SendReview): Promise<SendResult> {
    const signed = failure as SignedPayment;
    const lost = submitFailureCode(failure) === 'submit-unknown';
    onHeld(true);
    const send = resubmitter(input, review);
    try {
      const sent = await resubmitFromDevice(send, failure);
      await accepted(signed.prepared.prepare.prepareId, sent);
      return sent;
    } catch (error) {
      // Nothing was submitted now, which says nothing of the earlier submit: the panel keeps that failure.
      if (lost && submitFailureCode(error) === undefined) throw error;
      return await settle(error, signed, { input, review }, lost, send);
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
      submittedRow={(txid) => submittedRow(submitted.current?.txid === txid ? submitted.current : { txid })}
      onDone={onDone}
      onLeave={onLeave}
      form
      onFit={onFit}
      sellDisabled
      live={live}
      estimatesInReview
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
