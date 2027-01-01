import type { WalletUltraAccount } from '@dfx.swiss/core';
import { KeyRingMultisigSigner, type KeyRing, type MultisigWallet } from '@dfx.swiss/wallet';
import { useWalletApi } from '@dfx.swiss/react';
import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useLayoutContext } from '../../../contexts/layout.context';
import { useSettingsContext } from '../../../contexts/settings.context';
import { bitcoinBlockchain } from './passkey-bitcoin';
import { formatTime } from './passkey-business';
import { PASSKEY_ERROR_PAYMENT_OPEN, PASSKEY_ERROR_PAYMENT_PREPARED } from './passkey-error-text';
import { WALLET_IDLE_MINUTES } from './passkey-guard';
import { liveVersionFromPoll, reportPollFinding, useLiveVersion } from './passkey-live';
import { setEndedPayment } from './passkey-lock';
import { outgoingTitle } from './passkey-outgoing';
import { isWalletCurrency, readWalletCurrency, type WalletCurrency } from './passkey-price';
import { getOpenPasskey, type OpenPasskey } from './passkey-session';
import { submitFailureCode } from './passkey-submit';
import {
  DangerNotice,
  PasskeySendPanel,
  paymentErrorText,
  SendLines,
  type SendPayment,
  type SendResult,
  type SendReview,
} from './passkey-transfer';
import { useWalletFeature } from './passkey-wallet-features';
import { SendPageStepContext, useSendPageStep } from './passkey-wallet-page';
import { createWalletClient } from './wallet-client';
import type { MultisigDeviceKey } from '../../../hardware/multisig-transport';
import { atEnd, coded, errorCode, isOver, type KeySet, secondSignerText } from './passkey-hardware-multisig-api';
import { type MultisigDevice, useMultisigRun, useViewDevice } from './passkey-hardware-multisig-device';
import {
  AlertLine,
  CompareKeys,
  DeviceButton,
  DeviceLine,
  HARDWARE_PRIMARY,
  HARDWARE_SECONDARY,
  HARDWARE_TEXT,
} from './passkey-hardware-multisig-parts';
import {
  discardPrepared,
  keySetReview,
  type KeySetSend,
  type KeySetSigners,
  type KeySetSubmitFailure,
  listsPayment,
  openPayments,
  resubmitKeySet,
  sendFromKeySet,
  sentStatusOf,
} from './passkey-hardware-multisig-payment';

export const CONFIRM_ON_BITBOX = 'Check the recipient, the amount and the fee on your BitBox02 and confirm there.';
export const CONFIRM_AGAIN = 'Confirm again';
export const SIGN_WITH_TWO = 'Sign with two BitBox02 instead';
export const SIGN_WITH_WALLET = 'Sign with this wallet and one BitBox02';
export const CONNECT_TO_SIGN = 'Connect a BitBox02 of this wallet to sign.';
export const CONNECT_NEXT_TO_SIGN = 'Unplug the BitBox02 that has signed and connect another one of this wallet.';
export const KEY_SET_WITHDRAWN = 'This multisig wallet can no longer send from this account. Nothing was sent.';
export const LOCK_NOTE =
  'This wallet locks after {{minutes}} minutes without input, also while a BitBox02 waits for you. The payment then ends.';

/** What the log names when the safety poll brings another display currency to an open send ({@link reportPollFinding}). */
export const SEND_CURRENCY_POLL_FINDING = 'the display currency of a send';

interface MultisigSendProps {
  session: OpenPasskey;
  wallet: KeySet;
  keySet: MultisigWallet;
  walletKey: MultisigDeviceKey | undefined;
  device: MultisigDevice;
  unsupported: string | undefined;
  // The newest answer lists `wallet`; without it, it is the one of an answer before.
  listed: boolean;
  // The newest answer lets this account send from it: own-key wallets are offered, and this one is listed and bound.
  // Without that no key signs any more; the view stays for the payment it holds.
  offered: boolean;
  load: () => Promise<WalletUltraAccount>;
  // Whether this view holds a payment that is being sent, or whose outcome it shows: only this view says how that payment
  // ended and submits it again, so the page keeps it on the screen, also without internet.
  onHeld: (held: boolean) => void;
  // The lost internet, or an answer that takes the wallet away, ended a payment before its submit, and how: this view is
  // over with it.
  onEnded: (sentence: string) => void;
  onDone: () => void;
}

// Where the payment stands: until when its keys can sign, how many have, and why the last signer gave no signature.
interface Signing {
  preparedId: string;
  expiresAt: string;
  feeRate: SendReview['feeRate'];
  change: SendReview['change'];
  signatures: number;
  // The visitor confirmed the payment: its keys sign now.
  confirmed: boolean;
  waiting: boolean;
  failure?: string;
}

type Signer = Awaited<ReturnType<KeySetSigners>>;

interface Waiter {
  signedBy: string[];
  // The asked key has signed.
  onSigned: () => void;
  resolve: (signer: Signer) => void;
  reject: (error: unknown) => void;
}

// The send of a 2-of-3 wallet of own keys: the send panel of the wallet, with the payment prepared from the confirmed
// coins of the key set and signed by two of its keys in turn: the key of the open wallet, where it is one of them, and
// BitBox02 that are connected one after the other. A lock ends the payment at once, also while a device still shows it.
export default function PasskeyHardwareMultisigSend({
  session,
  wallet,
  keySet,
  walletKey,
  device,
  unsupported,
  listed,
  offered,
  load,
  onHeld,
  onEnded,
  onDone,
}: MultisigSendProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const scrollRef = useLayoutContext()?.scrollRef;
  const walletApi = useWalletApi(session.token);
  const destinationCheck = useWalletFeature('destinationCheck');
  const network = session.bitcoinNetwork;
  const blockchain = bitcoinBlockchain(network);
  const [currency, setCurrency] = useState<WalletCurrency>(() =>
    FeatureFlags.walletDataCentral ? 'CHF' : readWalletCurrency(),
  );
  const [signing, setSigning] = useState<Signing>();
  const connection = useMultisigRun(network, signing?.signatures ? secondSignerText : undefined);
  const [again, setAgain] = useState<{ reason: string; answer: (yes: boolean) => void }>();
  const holdsWalletKey = walletKey !== undefined && keySet.position(walletKey) >= 0;
  const [withWallet, setWithWallet] = useState(holdsWalletKey);
  // The choice as it stands when the payment is confirmed: the review offers it.
  const walletSigns = useRef(withWallet);
  walletSigns.current = withWallet;
  useViewDevice(device);
  const running = useRef<KeySetSend | undefined>(undefined);
  // The payment this view runs: the next one, or leaving the view, takes its turn away.
  const turn = useRef(0);
  // A confirmed payment, or its submit once more, is on its way.
  const busySend = useRef(false);
  const waiter = useRef<Waiter | undefined>(undefined);
  // The payments this view prepared and did not submit: the next one releases them, where wallet-api lists them still.
  const mine = useRef(new Set<string>());
  // The payment submitted here, whose outcome shows. It follows the account view: one whose submit failed was sent once
  // that lists it, and its status is the one listed. Of a wallet that is no longer listed nothing is known.
  const [outcome, setOutcome] = useState<{ txid: string; failed: boolean }>();
  const settled =
    outcome?.failed && listsPayment(wallet, outcome.txid) ? { txid: outcome.txid, alreadySubmitted: true } : undefined;
  const sentStatus = outcome && (listed ? sentStatusOf(wallet, outcome.txid) : null);
  // A payment runs in this view, from its start to its end.
  const [paying, setPaying] = useState(false);
  // The payments of this wallet the network refused or wallet-api gave up: they can still confirm, so the view shows them
  // and no form while it runs no payment and shows no outcome of its own. A new payment is refused by the fresh account
  // answer as well (`payment` below), whatever this view has drawn.
  const stillOpen = listed ? openPayments(wallet) : [];
  const blocked = stillOpen.length > 0 && !paying && outcome === undefined;

  // That the page keeps this view for a payment is no permission to sign it. What is not submitted ends here, with the
  // request on its device; a submit that has started is left to its answer.
  const withdrawn = useRef(false);
  useEffect(() => {
    withdrawn.current = !offered;
    if (offered) return;
    running.current?.end();
    void device.close();
  }, [offered]);

  // The live version of wallet-api's events: what this view reads from wallet-api besides the account (the display
  // currency here; the fees, the prices and the value of the typed amount in the panel) is read again each time it
  // changes, never only once when the view opens (hard rule on events, CONTRIBUTING.md). The panel leaves a payment that
  // is prepared alone.
  const live = useLiveVersion();

  // The display currency the account keeps at wallet-api; CHF until it answers. Read again on each live version, so a
  // change made in another tab or on another device reaches an open send. The newest read counts: an answer that a
  // later read overtook is dropped, and a failed read keeps the currency shown. A currency that only the safety poll
  // brought, after wallet-api had answered another one, is logged as a defect of the event path (point 6 of that rule).
  const currencyLive = useRef(live);
  const currencyAnswered = useRef<WalletCurrency | undefined>(undefined);
  useEffect(() => {
    const fromPoll = currencyLive.current !== live && liveVersionFromPoll();
    currencyLive.current = live;
    if (!FeatureFlags.walletDataCentral || !FeatureFlags.walletFiatValues) return undefined;
    let newest = true;
    createWalletClient()
      .walletSettings(session)
      .then(
        (settings) => {
          if (!newest || !isWalletCurrency(settings.currency)) return;
          const before = currencyAnswered.current;
          if (fromPoll && before !== undefined && before !== settings.currency) {
            reportPollFinding(SEND_CURRENCY_POLL_FINDING);
          }
          currencyAnswered.current = settings.currency;
          setCurrency(settings.currency);
        },
        () => undefined,
      );
    return () => {
      newest = false;
    };
  }, [session.token, live]);

  function takeTurn(): () => boolean {
    const own = ++turn.current;
    running.current?.end();
    running.current?.release();
    running.current = undefined;
    return () => turn.current === own;
  }

  // What this view keeps of the payment it runs, with the connect that is on its way for it.
  function forget(): void {
    busySend.current = false;
    waiter.current = undefined;
    connection.end();
    setSigning(undefined);
    setAgain(undefined);
  }

  useEffect(
    () => () => {
      takeTurn();
      onHeld(false);
    },
    [],
  );

  // One payment at a time: a prepared one that is not of this view (of another tab or device, or from before a lock) is
  // released by the visitor on the page of the wallet, never by the way.
  async function releaseMine({ prepared = [] }: KeySet): Promise<void> {
    if (prepared.some(({ preparedId }) => !mine.current.has(preparedId))) {
      throw new Error(PASSKEY_ERROR_PAYMENT_PREPARED);
    }
    // One that is not released ends the new payment here, with the reason wallet-api gives.
    for (const { preparedId } of prepared) await discardPrepared(session, preparedId);
  }

  const payment: SendPayment = async (input, confirm) => {
    const current = takeTurn();
    onHeld(false);
    setEndedPayment(undefined);
    // Nothing of an earlier payment reaches this one: no connect on its way, no sentence and no choice of its signers.
    forget();
    setWithWallet(holdsWalletKey);
    setOutcome(undefined);
    setPaying(true);
    const stay = () => {
      if (!current()) throw coded('sign-check-refused');
    };
    let send: KeySetSend;
    let fresh: KeySet;
    try {
      const { ownKeys, wallets } = await load();
      const found = wallets.find(({ id }) => id === wallet.id);
      stay();
      if (!ownKeys || !found) throw coded('DescriptorNotRegistered');
      if (!found.bound) throw coded('ProofRequired');
      // A payment the network refused, or wallet-api gave up, can still confirm: a second one from other coins could pay
      // the recipient twice, so none is prepared beside it.
      if (openPayments(found).length > 0) throw new Error(PASSKEY_ERROR_PAYMENT_OPEN);
      await releaseMine(found);
      stay();
      fresh = found;
      send = createWalletClient().multisigSend(session);
    } catch (error) {
      if (current()) setPaying(false);
      throw error;
    }
    running.current = send;
    let askWallet = false;
    let expired = false;
    let ended: string | undefined;
    let refuseAgain: ((error: unknown) => void) | undefined;
    let stopExpiry: (() => void) | undefined;
    const update = (next: Partial<Signing>) => {
      if (current()) setSigning((now) => now && { ...now, ...next });
    };

    const signers: KeySetSigners = ({ signatures, signedBy, failure }) => {
      if (expired) throw coded('prepare-expired');
      update({ signatures, failure: failure === undefined ? undefined : secondSignerText(failure, network) });
      if (askWallet) {
        askWallet = false;
        return new KeyRingMultisigSigner(session.keys as KeyRing);
      }
      return new Promise((resolve, reject) => {
        waiter.current = { signedBy, onSigned: () => update({ signatures: signatures + 1 }), resolve, reject };
        update({ waiting: true });
      });
    };

    try {
      const result = await sendFromKeySet(
        send,
        fresh,
        input,
        async (prepared) => {
          const { preparedId, expiresAt } = prepared.prepare;
          mine.current.add(preparedId);
          if (!current()) return false;
          const review = keySetReview(prepared);
          const { feeRate, change } = review;
          setSigning({ preparedId, expiresAt, feeRate, change, signatures: 0, confirmed: false, waiting: false });
          // No key can sign after this time: the review, the wait for a BitBox02 and a request on one end with it, and so
          // does every other step before the submit (a confirmation with the passkey, the two signatures put together).
          const over = new Promise<false>((resolve) => {
            stopExpiry = atEnd(expiresAt, () => {
              expired = true;
              resolve(false);
              waiter.current?.reject(coded('prepare-expired'));
              refuseAgain?.(coded('prepare-expired'));
              send.end();
              void device.close();
            });
          });
          const yes = await Promise.race([confirm(review), over]);
          askWallet = walletSigns.current;
          if (yes && current()) {
            busySend.current = true;
            update({ confirmed: true });
            onHeld(true);
          }
          return yes;
        },
        signers,
        (cause) =>
          new Promise<boolean>((resolve, reject) => {
            // After its expiry no confirmation can send it any more.
            if (expired) return reject(coded('prepare-expired'));
            refuseAgain = reject;
            const answer = (yes: boolean) => {
              setAgain(undefined);
              resolve(yes);
            };
            setAgain({ reason: paymentErrorText(cause), answer });
          }),
      );
      if (current()) setOutcome({ txid: result.txid, failed: false });
      return result;
    } catch (error) {
      const failure = expired && submitFailureCode(error) === undefined ? coded('prepare-expired') : error;
      // A payment that may have been sent is not released by the next one; without a submit there is no outcome to keep.
      if (submitFailureCode(error)) {
        const { preparedId, txid } = (error as KeySetSubmitFailure).prepared.prepare;
        mine.current.delete(preparedId);
        if (current()) setOutcome({ txid, failed: true });
      } else if (current()) {
        // The page closes this view with the wallet and says how the payment ended, once the device is closed.
        if (withdrawn.current && getOpenPasskey()) ended = expired ? paymentErrorText(failure) : KEY_SET_WITHDRAWN;
        else onHeld(false);
      }
      if (send.closed && errorCode(failure) === 'sign-check-refused') {
        // After a lock the page is gone with the session: the login says how the payment ended. Without internet the page
        // says it, once the device is closed.
        if (getOpenPasskey()) ended = paymentErrorText(failure);
        else setEndedPayment(paymentErrorText(failure));
      }
      throw failure;
    } finally {
      stopExpiry?.();
      if (current()) {
        setPaying(false);
        forget();
        void load().catch(() => undefined);
      }
      // What a device still shows is dropped with its connection.
      await device.close();
      if (ended !== undefined) onEnded(ended);
    }
  };

  // The same payment once more, as long as this view runs it, its session is open and the browser online. A new
  // confirmation also needs what the first one needed: a wallet that may send, and time left to sign.
  async function resubmit(failure: unknown): Promise<SendResult> {
    const send = running.current as KeySetSend;
    const { prepared } = failure as KeySetSubmitFailure;
    const { expiresAt } = prepared.prepare;
    const own = turn.current;
    const current = () => turn.current === own;
    busySend.current = true;
    const stopExpiry = atEnd(expiresAt, () => send.end());
    try {
      const result = await resubmitKeySet(
        send,
        wallet.id,
        failure as KeySetSubmitFailure,
        load,
        (step) => current() && send.open && (step === 'repeat' || (!withdrawn.current && !isOver(expiresAt))),
      );
      if (current()) setOutcome({ txid: result.txid, failed: false });
      return result;
    } finally {
      stopExpiry();
      if (current()) {
        busySend.current = false;
        void load().catch(() => undefined);
      }
    }
  }

  // The next BitBox02: one that is no key of the wallet, or that has signed, is told so here and asked for nothing.
  const connectSigner = () =>
    connection.run(async (check) => {
      await device.connect(network);
      check();
      const { fingerprint } = await device.member(keySet);
      check();
      // The payment waits for a signer as long as this run goes on: `forget` ends both.
      const waiting = waiter.current as Waiter;
      if (waiting.signedBy.includes(fingerprint)) {
        await device.close();
        throw coded('multisig-already-signed');
      }
      waiter.current = undefined;
      setSigning((now) => now && { ...now, waiting: false, failure: undefined });
      waiting.resolve({
        multisigKey: (own, live) => device.ask((signer) => signer.multisigKey(own, live)),
        register: (own, live) => device.ask((signer) => signer.register(own, live)),
        // Closed after its turn: only one BitBox02 is connected at a time.
        signPsbt: async (psbt, context) => {
          const signed = await device.ask((signer) => signer.signPsbt(psbt, context)).finally(() => device.close());
          waiting.onSigned();
          return signed;
        },
      });
    });

  // Back gives the payment up, also a signed one, and releases it; a payment whose submit has started goes on.
  function giveUp(): void {
    if (again) return again.answer(false);
    if (signing) void running.current?.sender.cancel(signing.preparedId).catch(() => undefined);
  }

  // Back of the page header, for this view: a confirmed payment is given up by it and never left to run behind the page.
  // The panel names each of its steps there too, and one before the review ends the hold of a payment and its outcome.
  const giveUpRef = useRef(giveUp);
  giveUpRef.current = giveUp;
  const onHeldRef = useRef(onHeld);
  onHeldRef.current = onHeld;
  const outer = useSendPageStep();
  // Both stay the same functions while the page around changes its frame, as those of the page do.
  const steps = useMemo(
    () =>
      outer && {
        setBack: (handler: (() => void) | undefined) =>
          outer.setBack(handler && (() => (busySend.current ? giveUpRef.current() : handler()))),
        report: (heading: string | null | undefined, options?: { inset?: boolean }) => {
          if (heading && heading !== 'Check the payment') onHeldRef.current(false);
          outer.report(heading, options);
        },
      },
    [outer?.setBack, outer?.report],
  );
  const pageStep = useMemo(() => outer && { ...outer, ...steps }, [outer, steps]);

  const time = signing && formatTime(signing.expiresAt, locale);
  const count = t('{{count}} of 2 signatures', { count: String(signing?.signatures ?? 0) });

  // Above the payment: the key that signs next, or the confirmation that is asked again. The panel holds its own buttons
  // while the payment runs, so this part has the one that ends it.
  const status = again ? (
    <div className="grid gap-2" data-testid="multisig-send-again">
      <DangerNotice title={t(again.reason)} />
      <button type="button" className={HARDWARE_PRIMARY} onClick={() => again.answer(true)}>
        {t(CONFIRM_AGAIN)}
      </button>
      <button type="button" className={HARDWARE_SECONDARY} onClick={() => again.answer(false)}>
        {t('Cancel')}
      </button>
    </div>
  ) : signing?.confirmed ? (
    <div data-testid="multisig-send-signing">
      <p role="status" className="text-base font-semibold leading-[1.5]">
        {count}
      </p>
      {signing.waiting && (
        <>
          <p className={`mt-1 ${HARDWARE_TEXT}`}>
            {t(signing.signatures > 0 && !withWallet ? CONNECT_NEXT_TO_SIGN : CONNECT_TO_SIGN)}
          </p>
          <AlertLine text={connection.alert ?? signing.failure} />
          <DeviceButton unsupported={unsupported} disabled={connection.busy} onClick={() => void connectSigner()} />
        </>
      )}
      {!signing.waiting && device.asked ? (
        <p role="status" className="mt-1 text-base leading-[1.5]">
          {t(CONFIRM_ON_BITBOX)}
        </p>
      ) : (
        <DeviceLine device={device} />
      )}
      {signing.signatures < 2 && (
        <>
          <CompareKeys />
          <button type="button" className={`${HARDWARE_SECONDARY} mt-2`} onClick={giveUp}>
            {t('Cancel')}
          </button>
        </>
      )}
    </div>
  ) : null;
  const details = signing && (
    <div className="grid gap-2" data-testid="multisig-send-details">
      <SendLines
        lines={[
          { label: t('Fee rate'), value: t('{{rate}} sat/vB', { rate: String(signing.feeRate) }) },
          { label: t('Change'), value: `${signing.change} ${t('sats')}` },
          { label: t('Can be signed until'), value: time },
          { label: t('Signatures'), value: count, testId: 'multisig-send-signatures' },
        ]}
      />
      <p className={HARDWARE_TEXT}>{t(LOCK_NOTE, { minutes: String(WALLET_IDLE_MINUTES) })}</p>
      {!signing.confirmed && holdsWalletKey && (
        <button type="button" className={HARDWARE_SECONDARY} onClick={() => setWithWallet((now) => !now)}>
          {t(withWallet ? SIGN_WITH_TWO : SIGN_WITH_WALLET)}
        </button>
      )}
    </div>
  );

  const panel = blocked ? (
    <div className="grid gap-2" data-testid="multisig-send-open">
      <DangerNotice title={t(PASSKEY_ERROR_PAYMENT_OPEN)} />
      <SendLines lines={stillOpen.map((row) => ({ label: t(outgoingTitle(row)), value: row.txid }))} />
      <button type="button" className={HARDWARE_SECONDARY} onClick={onDone}>
        {t('Back')}
      </button>
    </div>
  ) : (
    <PasskeySendPanel
      // Glass design: the page opens on the form with the amount and the address, as the send of the wallet.
      form
      scrollRef={scrollRef}
      loadFees={() => walletApi.getBitcoinFees(blockchain)}
      send={payment}
      resubmit={resubmit}
      settled={settled}
      sentStatus={sentStatus}
      onDone={onDone}
      sellDisabled
      network={network}
      availableSats={wallet.spendable === undefined ? undefined : String(wallet.spendable)}
      fiat={FeatureFlags.walletFiatValues ? { currency, load: walletApi.getBtcValue, blockchain } : undefined}
      checkDestination={destinationCheck ? (input) => walletApi.checkDestination({ input, blockchain }) : undefined}
      availableOnly
      live={live}
      reviewStatus={status}
      reviewDetails={details}
    />
  );
  return <SendPageStepContext.Provider value={pageStep}>{panel}</SendPageStepContext.Provider>;
}
