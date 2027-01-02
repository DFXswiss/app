import type { WalletBitcoinOutgoing } from '@dfx.swiss/core';
import { useWalletApi } from '@dfx.swiss/react';
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { DEVICE_ERROR_TEXT, DeviceTransportError, deviceError } from '../../../hardware/device-transport';
import { accountKey, holdsAccount } from '../../../hardware/hardware-signer';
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
import { bitcoinBlockchain } from './passkey-bitcoin';
import { PASSKEY_ERROR_FOREIGN_DEVICE } from './passkey-error-text';
import PasskeyHardwareAccount, { type AccountView } from './passkey-hardware-account';
import {
  HARDWARE_NOT_AVAILABLE,
  HARDWARE_OFFLINE,
  WITHDRAWN_SEND_TEXTS,
  descriptorFingerprint,
  deviceAccountQuery,
  errorCode,
  hardwareReceive,
  registrationErrorText,
  sendsFromDevice,
  withdrawnSendText,
  type HardwareWalletEntry,
} from './passkey-hardware-api';
import { GlassDesignContext } from './passkey-glass/context';
import { GlassIcon } from './passkey-glass/page-parts';
import { useHardwareDevices, type ConnectedDevice } from './passkey-hardware-devices';
import { forgetPayments, keptPayments, submittedPayment, type KeptPayment } from './passkey-hardware-kept';
import PasskeyHardwareReceive, {
  CHECK_ON_BITBOX,
  CHECK_ON_DEVICE,
  CONNECT_TO_CHECK,
  type AddressCheck,
} from './passkey-hardware-receive';
import PasskeyHardwareSend from './passkey-hardware-send';
import { HARDWARE_ALERT, HARDWARE_PRIMARY, HARDWARE_SECONDARY, HARDWARE_TEXT } from './passkey-hardware-style';
import { passkeyMessage } from './passkey-host';
import { accountNews, liveVersionPolled, noteNews, useLiveVersion, usePasskeyLiveUpdates } from './passkey-live';
import { newestAnswers } from './passkey-newest';
import { useOnline } from './passkey-offline';
import { accountPayment, shownByChain, type SubmittedPayment } from './passkey-outgoing';
import { readUntilAnswered, sessionOver } from './passkey-read-again';
import { preloadSendGlass } from './passkey-send-views';
import { getOpenPasskey, sameSession, subscribeOpenPasskey, type OpenPasskey } from './passkey-session';
import { askSettings } from './passkey-settings-return';
import { WalletChoice } from './passkey-wallet-choice';
import { useWalletFeature, useWalletFeatureState } from './passkey-wallet-features';
import PasskeyWalletPage from './passkey-wallet-page';

// Ledger, Trezor and BitBox02 accounts beside the passkey wallet, under /wallet/hardware (switch hardwareWallets).
// The device keeps its keys: this page reads the public account key from it, registers that key with wallet-api as an
// xpub wallet and shows what wallet-api answers. Every address check and every signature happens on the device.
//
// The visitor first chooses the device in the wallet selection of the login screen (passkey-wallet-choice.tsx), then is
// guided through connecting that device, in the words of the app's connect screens (connect-ledger.tsx,
// connect-trezor.tsx, connect-bitbox.tsx), and comes to its account: balance, history, Receive, and for a BitBox02 whose
// key is confirmed for this wallet account also Send. Back returns step by step.
//
// Everything is offered only as wallet-api reports it: the page asks for nothing until its config names
// `walletManagement`, and a function whose field the wallet list does not carry is not offered.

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

export const DEVICE_WAITING = 'Follow the steps on your BitBox02.';
export const REMOVE_PENDING = 'A payment of this wallet is not final yet. Please try again later.';

// Glass design: the title of a section and the icons of an account's row.
const GLASS_TITLE = 'text-sm font-semibold leading-[1.43]';
const DEVICE_ICON = 'M7 3h10v18H7zM10 7h4M12 17h.01';
const CHEVRON_RIGHT = 'M9 6l6 6-6 6';

type View = 'overview' | 'receive' | 'send' | 'remove';

interface PasskeyHardwarePageProps {
  // A test or the handbook passes its own browser; the page reads `navigator` otherwise.
  platform?: PlatformNavigator;
  // A test passes the page's Permissions-Policy; the page reads the document's otherwise.
  policy?: PagePolicy;
}

interface SessionPageProps extends PasskeyHardwarePageProps {
  open: OpenPasskey | undefined;
  online: boolean;
  // Why the last payment ended before its submit: with the session, the internet or the right to send.
  ended: string | undefined;
  onEnded: (sentence: string | undefined) => void;
}

// The sentence of a device error, else the one of the wallet's error table.
function errorText(error: unknown): string {
  if (error instanceof DeviceTransportError || errorCode(error)?.startsWith('hardware-')) {
    return DEVICE_ERROR_TEXT[deviceError(error).code];
  }
  return passkeyMessage(error);
}

// The reads of one value, for the defect log of the live updates (noteNews): the live version the last one ran for, what
// the newest answer said, and the mark of a read that something else than the safety poll asked for. The mark stays until
// a read that started after it is answered: what a later poll finds until then was announced, only not read yet.
interface LiveReads {
  live: number;
  seen: { current: string | undefined };
  owed?: object;
}

// Whether the safety poll alone asks for the read that starts now.
function startRead(reads: LiveReads, live: number): boolean {
  const polled = reads.live !== live && liveVersionPolled() && reads.owed === undefined;
  reads.live = live;
  return polled;
}

// Takes the newest answer in: `owed` is the mark as its read started, `news` what the answer says, if anything.
function endRead(reads: LiveReads, owed: object | undefined, polled: boolean, news: string | undefined): void {
  const byPoll = polled && reads.owed === undefined;
  if (reads.owed === owed) reads.owed = undefined;
  if (news === undefined) reads.seen.current = undefined;
  else noteNews(reads.seen, news, byPoll);
}

// Send opens once the device has answered whether a payment of the account may not be on the network, and the account
// what became of it. While the device cannot answer, no form shows: a second payment could pay twice. What it opens on is
// decided once: a later account answer reaches the view itself.
function KeptPaymentGate({
  walletId,
  reading,
  submittedRow,
  children,
}: {
  walletId: string;
  // The account answer that follows the last action is still to come.
  reading: boolean;
  submittedRow: (payment: SubmittedPayment) => WalletBitcoinOutgoing | undefined;
  children: (kept: KeptPayment | undefined) => JSX.Element;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const [read, setRead] = useState<{ payments: KeptPayment[]; error?: string }>();
  const [opened, setOpened] = useState<{ kept?: KeptPayment }>();
  useEffect(() => {
    let current = true;
    keptPayments(walletId).then(
      (payments) => current && setRead({ payments }),
      (error: unknown) => current && setRead({ payments: [], error: passkeyMessage(error) }),
    );
    return () => {
      current = false;
    };
  }, [walletId]);
  useEffect(() => {
    if (opened || !read || read.error !== undefined || (reading && read.payments.length > 0)) return;
    setOpened({ kept: read.payments.find((payment) => !shownByChain(submittedRow(submittedPayment(payment)))) });
  }, [read, reading]);
  if (opened) return children(opened.kept);
  return (
    <p
      role={read?.error !== undefined ? 'alert' : 'status'}
      className={`mt-6 px-4 text-center ${read?.error !== undefined ? HARDWARE_ALERT : HARDWARE_TEXT}`}
      data-testid="hardware-send-opening"
    >
      {translate('screens/home', read?.error ?? 'Loading…')}
    </p>
  );
}

// The column of every view, as wide as the wallet's own subpages whatever a view holds.
const COLUMN = 'mx-auto w-full max-w-[560px] pb-10 text-left text-dfxBlue-800';
// The glass design has frames for them, as the desk uses them (passkey-desk.tsx): the one of the wallet's settings pages,
// and the one of a screen of the send that fits the viewport and brings its own padding.
const PULL_UP = 'max-sm:-mt-[var(--dfx-page-padding-top,1.25rem)]';
const GLASS_MAIN = `relative mx-auto w-full max-w-[560px] text-left text-dfxBlue-800 passkey-step-main ${PULL_UP} [font-family:var(--passkey-font)]`;
const GLASS_SEND_FIT = `relative text-left text-dfxBlue-800 passkey-fit-main ${PULL_UP}`;

// The session, not the object: a change of the same session (the receive index after address discovery) replaces the
// object but leaves the session and its devices as they are.
const keyOf = (open: OpenPasskey | undefined) => open && JSON.stringify([open.token, open.credentialId]);

// The page of one session at a time. Another session, or none, gets a page of its own: nothing of the session before
// (its accounts, an error, the chosen device or account, a request that runs) reaches it, from its first render on.
export default function PasskeyHardwarePage(props: PasskeyHardwarePageProps): JSX.Element {
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const online = useOnline();
  const sessionKey = keyOf(open);
  // Kept beyond the page of the session that ended, until a wallet is open and online again.
  const [ended, setEnded] = useState<string>();
  useEffect(() => {
    if (online && sessionKey !== undefined) setEnded(undefined);
  }, [online, sessionKey]);

  return (
    <SessionPage
      {...props}
      key={sessionKey ?? 'closed'}
      open={open}
      online={online}
      ended={ended}
      onEnded={(sentence) => {
        // The sentence of a payment that ends as another session opens does not speak of that one.
        const now = getOpenPasskey();
        if (now === undefined || keyOf(now) === sessionKey) setEnded(sentence);
      }}
    />
  );
}

function SessionPage({ platform, policy, open, online, ended, onEnded }: SessionPageProps): JSX.Element {
  const glass = useContext(GlassDesignContext) !== null;
  const { translate } = useSettingsContext();
  const { navigate } = useNavigation();
  const t = (key: string, params?: Record<string, string>) => translate('screens/home', key, params);
  const offered = useWalletFeatureState('walletManagement');
  // The functions of a device account besides the field `device` of its wallet: the proof and the send.
  const deviceAccounts = useWalletFeature('hardwareWallets');
  // The same for an action that waited: what wallet-api offers now, not when the action started.
  const proofOffered = useRef(deviceAccounts);
  proofOffered.current = deviceAccounts;
  const walletApi = useWalletApi(open?.token);
  usePasskeyLiveUpdates(open?.token);
  const live = useLiveVersion();
  const support = useMemo<DeviceSupport[]>(() => {
    const browser = readPlatform(platform ?? navigator, policy ?? documentPolicy());
    return HARDWARE_DEVICES.map((device) => deviceSupport(device, browser));
  }, [platform, policy]);
  const bitbox = support.find((entry) => entry.device === 'bitbox02') as DeviceSupport;
  // `answered`: how many of the reads the visitor waits for the shown answer, or failure, is an answer to.
  const [list, setList] = useState<{ items?: HardwareWalletEntry[]; failed: boolean; answered: number }>({
    failed: false,
    answered: -1,
  });
  // The same accounts for an action that waited: what the newest list names now, also before it is rendered.
  const listed = useRef<HardwareWalletEntry[]>([]);
  const listedNow = (id: string) => listed.current.find((item) => item.id === id);
  const [account, setAccount] = useState<{ id: string; answered: number } & AccountView>();
  // Every change this page made at wallet-api: the end of such an action reads the data again.
  const [reloads, setReloads] = useState(0);
  // Every opening of Receive reads the list, which names the address (RCV-4).
  const [receives, setReceives] = useState(0);
  // What was asked for when a read starts, also one that an older render started (`loadWallet` of the send).
  const wanted = useRef({ list: 0, account: 0 });
  wanted.current = { list: reloads + receives, account: reloads };
  // The opened account and the view of it; the device the visitor chose in the selection shows its guide while set.
  const [opened, setOpened] = useState<{ id: string; view: View }>();
  const [chosen, setChosen] = useState<HardwareDevice>();
  const [busy, setBusy] = useState(false);
  // The BitBox02 that shows a request of this page (a proof, an address). Back gives the request up.
  const [asked, setAsked] = useState<ConnectedDevice>();
  const givenUp = useRef<ConnectedDevice | undefined>(undefined);
  // The addresses a device of this session showed differently. Only a check that matches takes one out, no left view
  // and no failed check.
  const [refused, setRefused] = useState<{ session: OpenPasskey; addresses: readonly string[] }>();
  const [alert, setAlert] = useState<string>();
  // The send view holds a payment that is being sent, or shows its outcome.
  const [held, setHeld] = useState(false);
  // Glass design: the screen of the send that shows now fits the viewport.
  const [sendFit, setSendFit] = useState(false);
  const column = glass ? GLASS_MAIN : COLUMN;
  const [newestList] = useState(newestAnswers);
  const [newestAccount] = useState(newestAnswers);
  // The reads of the list, and those of the opened account: another account starts its own.
  const listReads = useRef<LiveReads>({ live, seen: { current: undefined } });
  const accountReads = useRef<LiveReads & { id?: string }>({ live, seen: { current: undefined } });
  const stepHeading = useRef<HTMLHeadingElement>(null);
  // Set by a step change of the visitor: the heading of the new step takes the focus, so a screen reader announces it.
  const focusStep = useRef(false);
  // The device whose guide the visitor left last, and the selection its choice is in.
  const leftDevice = useRef<HardwareDevice | undefined>(undefined);
  const choices = useRef<HTMLDivElement>(null);

  const loads = open !== undefined && online && offered === 'on';
  const named = opened && list.items?.find((item) => item.id === opened.id);
  const openedId = named?.id;
  // A held payment keeps its account as the list named it last, also once the list names it no more.
  const lastNamed = useRef<HardwareWalletEntry | undefined>(undefined);
  if (named) lastNamed.current = named;
  const wallet = named ?? (held && lastNamed.current?.id === opened?.id ? lastNamed.current : undefined);
  // Such a payment keeps its view without internet, while wallet-api offers the page no more, as on the desk
  // (sendOutcomeShown in passkey-desk.tsx), and when another session removed its account: after a submit without an
  // answer it is the only place that says the payment may have been sent, and without it the visitor may pay twice. A
  // payment that ended before its submit gives the view up itself. Only the view is kept, never a device: an outcome,
  // and Try again, need none.
  const paying = held && open !== undefined && wallet !== undefined;
  const devices = useHardwareDevices(loads ? 'shown' : undefined);
  const blockchain = open && bitcoinBlockchain(open.bitcoinNetwork);
  const receive = open && wallet && hardwareReceive(wallet, open.bitcoinNetwork);
  const stillOpen = (session: OpenPasskey): boolean => sameSession(getOpenPasskey(), session);
  // Taken when an action with a device starts: whether the page still shows what it was started in. An unmount, a lock,
  // another session, a lost connection and a page wallet-api offers no more end it; the devices are closed then, and a
  // step that comes after neither asks a device nor binds a key.
  const alive = (session: OpenPasskey): (() => boolean) => {
    const life = devices.life();
    return () => life() && stillOpen(session);
  };

  // The device accounts wallet-api answers for the open blockchain (it filters by kind and blockchain): on opening the
  // page, on every change wallet-api reports (passkey-live.ts), after an action of this page and on opening Receive. No
  // timer of this page asks again, also not while an account is scanned; only a read that failed is repeated until one
  // succeeds (readUntilAnswered), because no other event announces again what it missed. The page offers no reload of its
  // own: wallet-api has no call that compares a Bitcoin account with the node anew (the hard rule on events,
  // CONTRIBUTING.md, point 4). What the safety poll of the live updates finds changed here is logged as a defect of the
  // event path (noteNews, point 6).
  useEffect(() => {
    const polled = startRead(listReads.current, live);
    if (!loads || !open) return undefined;
    if (!polled) listReads.current.owed = {};
    const newest = newestList();
    const answered = wanted.current.list;
    return readUntilAnswered(
      () => readList(open, newest, polled),
      () => undefined,
      (error) => {
        if (newest()) setList(({ items }) => ({ items, failed: true, answered }));
        return sessionOver(error);
      },
    );
  }, [loads, live, reloads, receives]);

  // The list as wallet-api answers it now, which the page shows as well: whatever it offers follows the newest answer.
  async function readList(session: OpenPasskey, newest: () => boolean, polled = false): Promise<HardwareWalletEntry[]> {
    const answered = wanted.current.list;
    const { owed } = listReads.current;
    const { items } = await walletApi.getWallets(deviceAccountQuery(bitcoinBlockchain(session.bitcoinNetwork)));
    if (newest()) {
      endRead(listReads.current, owed, polled, JSON.stringify(items));
      listed.current = items;
      setList({ items, failed: false, answered });
    }
    return items;
  }

  // Balance, history and payments of the opened account, asked beside the list and not after it, and like it again after
  // a failure. That an account has too many addresses is wallet-api's answer, no failure of the read.
  useEffect(() => {
    if (accountReads.current.id !== openedId) {
      accountReads.current = { id: openedId, live, seen: { current: undefined } };
    }
    const reads = accountReads.current;
    const polled = startRead(reads, live);
    if (!loads || !open || !blockchain || openedId === undefined) return undefined;
    if (!polled) reads.owed = {};
    const newest = newestAccount();
    const answered = wanted.current.account;
    const show = (view: (before: AccountView | undefined) => AccountView) => {
      if (!newest()) return;
      setAccount((before) => ({ id: openedId, answered, ...view(before?.id === openedId ? before : undefined) }));
    };
    return readUntilAnswered(
      () => {
        const { owed } = reads;
        return walletApi.getBitcoinAccount(blockchain, { importId: openedId }).then(
          (answer) => {
            if (newest()) endRead(reads, owed, polled, accountNews(answer));
            // A block holds the payment, or what replaced it.
            void forgetPayments(openedId, (kept) => {
              const status = accountPayment(answer, submittedPayment(kept))?.status;
              return status === 'confirmed' || status === 'replaced';
            });
            show(() => ({ account: answer }));
          },
          (error: unknown) => {
            if (errorCode(error) !== 'TooManyAddresses') throw error;
            if (newest()) endRead(reads, owed, polled, undefined);
            show(() => ({ capped: true }));
          },
        );
      },
      () => undefined,
      (error) => {
        show((before) => ({ account: before?.account, error: passkeyMessage(error) }));
        return sessionOver(error);
      },
    );
  }, [loads, live, reloads, openedId]);

  // A read the visitor waits for: the first one, the one after an action and the opening of Receive. The view says so
  // until the answer or the failure is in. A later read that a live update started answers it as well.
  const listPending = list.answered < reloads + receives;
  const ownAccount = account !== undefined && account.id === openedId ? account : undefined;
  const accountPending = openedId !== undefined && (ownAccount === undefined || ownAccount.answered < reloads);
  const reading = listPending || accountPending;

  // Glass design: the code of the send pages comes with an account that can send, so Send opens without waiting for it.
  const sends = deviceAccounts && bitbox.supported && sendsFromDevice(named);
  useEffect(() => {
    if (glass && sends) void preloadSendGlass();
  }, [glass, sends]);

  // The newest answer no longer lets the account of the send view send: the overview takes its place and says why. A
  // payment that is being sent, or whose outcome is still to be seen, keeps the view until then (`held`).
  const withdrawn = wallet !== undefined && opened?.view === 'send' && !sends && !held;
  useEffect(() => {
    if (!withdrawn) return;
    setOpened({ id: wallet.id, view: 'overview' });
    setAlert(withdrawnSendText(wallet));
  }, [withdrawn]);
  // That sentence goes once the account can send again: Send is offered beside it.
  useEffect(() => {
    if (sends) setAlert((now) => (now !== undefined && WITHDRAWN_SEND_TEXTS.includes(now) ? undefined : now));
  }, [sends]);

  // The account whose request a BitBox02 shows is gone from the list: nothing waits for the answer any more.
  useEffect(() => {
    if (openedId === undefined) giveUp();
  }, [asked, openedId]);

  // A device belongs to an account of the list: one whose account another session removed is closed. A payment that it
  // still shows ends in the same step, before the closed device can fail it (`offered` of the send view).
  useEffect(() => {
    if (list.items) devices.closeOthers(list.items.map(({ id }) => id));
  }, [list.items]);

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
    setAlert(undefined);
    setChosen(device);
  }

  // Back leads to the settings, which opened this page, in the glass design. Without an open wallet there are none.
  function leave(): void {
    if (glass && open) askSettings();
    navigate('/wallet');
  }

  // The sentences of what happened before go with the next step of the visitor.
  function clear(): void {
    setAlert(undefined);
    onEnded(undefined);
  }

  function show(id: string, view: View): void {
    clear();
    setHeld(false);
    setOpened({ id, view });
  }

  const reload = () => setReloads((count) => count + 1);

  // A change this page made at wallet-api, shown before the list is read again; a list asked for before it is dropped.
  function changeList(change: (items: HardwareWalletEntry[]) => HardwareWalletEntry[]): void {
    newestList()();
    const items = change(listed.current);
    listed.current = items;
    setList((before) => ({ ...before, items }));
    reload();
  }

  function replaceWallet(next: HardwareWalletEntry): void {
    changeList((items) =>
      items.some((item) => item.id === next.id)
        ? items.map((item) => (item.id === next.id ? next : item))
        : [...items, next],
    );
  }

  // One action of the visitor at a time.
  async function act(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    clear();
    try {
      await action();
    } catch (error) {
      setAlert(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  // One request to a device; undefined when the visitor gave it up with Back or the page was left meanwhile. The device
  // is disconnected then, so nothing waits for it, and what it still answers is dropped.
  async function askDevice<T>(
    device: ConnectedDevice,
    request: Parameters<typeof devices.ask<T>>[1],
  ): Promise<T | undefined> {
    const shown = devices.life();
    if (device.device === 'bitbox02') setAsked(device);
    try {
      return await devices.ask(device, request);
    } catch (error) {
      if (givenUp.current === device || !shown()) return undefined;
      throw error;
    } finally {
      setAsked((now) => (now === device ? undefined : now));
    }
  }

  // Keeps an open device for an account, unless the list named the account no more while the device connected.
  async function holdFor(id: string, device: ConnectedDevice): Promise<void> {
    await devices.hold(id, device);
    if (!listedNow(id)) await devices.close(device);
  }

  function giveUp(): void {
    if (!asked) return;
    givenUp.current = asked;
    void devices.close(asked);
  }

  // Binds the account to this wallet account: its BitBox02 signs wallet-api's request, which it shows. Without a valid
  // signature the account stays watch-only. `still` is the life of the action that asks; each step looks at it, at
  // whether wallet-api still offers the proof, and at whether its newest list still names the account with an
  // unconfirmed key: an account that was removed meanwhile asks no device and binds nothing.
  async function confirmKey(target: HardwareWalletEntry, device: ConnectedDevice, still: () => boolean): Promise<void> {
    const wanted = () => still() && proofOffered.current && listedNow(target.id)?.device?.bound === false;
    const { challengeId, message } = await walletApi.getWalletDeviceChallenge(target.id);
    if (!wanted()) return;
    const signature = await askDevice(device, (signer) => {
      if (!signer.signKeyProof) throw new DeviceTransportError('failed', `${device.device} signs no key proof`);
      return signer.signKeyProof(message);
    });
    if (signature === undefined || !wanted()) return;
    replaceWallet(await walletApi.bindWalletDevice(target.id, { challengeId, signature }));
  }

  // Reads the public account key from the device and sends it to wallet-api, which decides whether it registers it; the
  // page opens the account it answers - a new one, or the xpub wallet it holds for this key already - or shows its
  // refusal (the key held in another form, docs/hardware-wallets.md). The device stays connected in this tab, until the
  // page is left: then it is closed, and the registration goes no further than what was sent already.
  async function connectDevice(entry: DeviceSupport & { supported: true }, session: OpenPasskey): Promise<void> {
    const still = alive(session);
    const connected = await devices.open(entry, session.bitcoinNetwork);
    if (!connected || !still()) return;
    let added: HardwareWalletEntry;
    try {
      // Checked before any wallet-api call: only a public account key is ever sent. The package writes the account key
      // with its origin (`originKey()`), the form wallet-api takes.
      const extendedKey = accountKey(connected.signer.account()?.originKey());
      added = await walletApi.createXpubWallet({
        blockchain: bitcoinBlockchain(session.bitcoinNetwork),
        extendedKey,
        scriptType: 'wpkh',
      });
    } catch (error) {
      await devices.close(connected);
      setAlert(registrationErrorText(error));
      return;
    }
    // wallet-api holds the account now, whatever became of the page.
    replaceWallet(added);
    await holdFor(added.id, connected);
    if (!still()) return;
    setChosen(undefined);
    setOpened({ id: added.id, view: 'overview' });
    if (proofOffered.current && entry.device === 'bitbox02' && listedNow(added.id)?.device?.bound === false) {
      await confirmKey(added, connected, still);
    }
  }

  // The BitBox02 of a device account: the one this tab holds, else it is connected now, by the click that asked for it.
  // Another BitBox02 is refused and closed: it signs nothing and shows no address.
  async function accountDevice(
    session: OpenPasskey,
    target: HardwareWalletEntry,
  ): Promise<ConnectedDevice | undefined> {
    const held = devices.of(target.id);
    if (held?.device === 'bitbox02') return held;
    const connected = await devices.open(bitbox as DeviceSupport & { supported: true }, session.bitcoinNetwork);
    if (!connected) return undefined;
    if (!holdsAccount(connected.signer, target.descriptor)) {
      await devices.close(connected);
      throw new Error(PASSKEY_ERROR_FOREIGN_DEVICE);
    }
    await holdFor(target.id, connected);
    // None when the page was left while an earlier device still closed, or the account was removed meanwhile.
    return devices.of(target.id);
  }

  // The device shows the address of `index` and answers it; the page compares it with the address it asked for.
  async function checkAddress(
    session: OpenPasskey,
    target: HardwareWalletEntry,
    address: string,
    index: number,
  ): Promise<AddressCheck> {
    let found: AddressCheck;
    setBusy(true);
    try {
      const device = devices.of(target.id) ?? (await accountDevice(session, target));
      const shown = device && (await askDevice(device, (signer) => signer.showAddress(0, index)));
      if (shown !== undefined) found = { matched: shown === address };
    } catch (error) {
      const mismatch = errorCode(error)?.startsWith('hardware-') === true && deviceError(error).code === 'mismatch';
      found = mismatch ? { matched: false } : { error: errorText(error) };
    }
    if (found !== undefined && 'matched' in found) {
      const { matched } = found;
      setRefused((before) => {
        const others = (before && sameSession(before.session, session) ? before.addresses : []).filter(
          (entry) => entry !== address,
        );
        return { session, addresses: matched ? others : [...others, address] };
      });
    }
    setBusy(false);
    return found;
  }

  // A wallet wallet-api no longer knows (removed on another device) is gone as well.
  async function removeWallet(target: HardwareWalletEntry): Promise<void> {
    await walletApi.deleteWallet(target.id).catch((error: unknown) => {
      if (errorCode(error) !== 'WalletNotFound') throw error;
    });
    // wallet-api removes no account with a payment it still sends.
    void forgetPayments(target.id);
    const device = devices.of(target.id);
    if (device) void devices.close(device);
    changeList((items) => items.filter((item) => item.id !== target.id));
    setOpened(undefined);
  }

  async function removeAccount(target: HardwareWalletEntry): Promise<void> {
    try {
      await removeWallet(target);
    } catch (error) {
      if (errorCode(error) !== 'WalletPaymentPending') throw error;
      setAlert(REMOVE_PENDING);
    }
  }

  const readingLine = reading && (
    <p role="status" className={`mt-6 text-center ${HARDWARE_TEXT}`} data-testid="hardware-reading">
      {t('Loading…')}
    </p>
  );
  // A failure of before goes while the next read runs.
  const listFailedLine = list.failed && !listPending && (
    <p role="alert" className={`mt-4 ${HARDWARE_ALERT}`}>
      {t('Your hardware wallet accounts could not be loaded. Try again later.')}
    </p>
  );
  const alertLine = alert !== undefined && (
    <p role="alert" className={`mt-3 ${HARDWARE_ALERT}`}>
      {t(alert)}
    </p>
  );
  const { connecting } = devices;
  const connectingLine = connecting && (
    <p role="status" className="mt-3 text-sm leading-[1.43]">
      {connecting.pairingCode
        ? t('Check that your device shows this pairing code, then confirm it there: {{code}}', {
            code: connecting.pairingCode,
          })
        : connecting.earlierRequest
          ? t(DEVICE_ERROR_TEXT['earlier-request'])
          : t('Unlock your device, open the Bitcoin app and confirm on the device.')}
    </p>
  );
  const note = (text: string, role?: 'status' | 'alert') => (
    <p role={role} className="mt-4 rounded-[16px] bg-dfxGray-300 p-4 text-sm leading-[1.43]">
      {t(text)}
    </p>
  );
  const accountName = (item: HardwareWalletEntry): string => {
    const fingerprint = descriptorFingerprint(item.descriptor);
    return fingerprint ? t('Bitcoin account {{fingerprint}}', { fingerprint }) : t('Bitcoin account');
  };

  if ((!online || offered !== 'on') && !paying) {
    return (
      <main className={column}>
        <PasskeyWalletPage title={t('Hardware wallets')} onBack={leave}>
          {ended !== undefined && note(ended, 'alert')}
          {!online
            ? note(HARDWARE_OFFLINE, 'status')
            : note(offered === 'loading' ? 'Loading…' : HARDWARE_NOT_AVAILABLE, 'status')}
        </PasskeyWalletPage>
      </main>
    );
  }

  if (open && opened && wallet && receive) {
    const { view } = opened;
    const device = devices.of(wallet.id);
    const bound = wallet.device?.bound === true;
    const overview = () => show(wallet.id, 'overview');
    // Out of the send: the view of an account another session removed does not come back with a later list.
    const leaveSend = () => {
      overview();
      if (!listedNow(wallet.id)) setOpened(undefined);
    };
    const submittedRow = (payment: SubmittedPayment) =>
      ownAccount?.account && accountPayment(ownAccount.account, payment);
    const canConfirm =
      deviceAccounts &&
      wallet.device?.bound === false &&
      device?.signer.signKeyProof !== undefined &&
      holdsAccount(device.signer, wallet.descriptor);
    if (view === 'send' && !withdrawn) {
      return (
        <main className={sendFit ? GLASS_SEND_FIT : `relative ${COLUMN} ${PULL_UP}`}>
          <PasskeyWalletPage key="send" title={t('Send')} fit={sendFit} onBack={leaveSend}>
            {connectingLine && <div className="px-4 pb-3">{connectingLine}</div>}
            <KeptPaymentGate walletId={wallet.id} reading={accountPending} submittedRow={submittedRow}>
              {(kept) => (
                <PasskeyHardwareSend
                  session={open}
                  wallet={wallet}
                  kept={kept}
                  submittedRow={submittedRow}
                  availableSats={ownAccount?.account && String(ownAccount.account.balance.total)}
                  devices={devices}
                  offered={sends && offered === 'on'}
                  accountDevice={() =>
                    accountDevice(open, wallet).catch((error: unknown) => {
                      throw new Error(errorText(error));
                    })
                  }
                  loadWallet={async () => {
                    const items = await readList(open, newestList());
                    const fresh = items.find((item) => item.id === wallet.id);
                    // The refusals wallet-api itself has for them; the page follows the same answer.
                    if (!fresh) throw Object.assign(new Error('WalletNotFound'), { code: 'WalletNotFound' });
                    if (!sendsFromDevice(fresh)) {
                      throw Object.assign(new Error('ProofRequired'), { code: 'ProofRequired' });
                    }
                    return fresh;
                  }}
                  onEnded={onEnded}
                  onHeld={(next) => {
                    setHeld(next);
                    // The view of a removed account does not come back with a later list: that would show a blank form.
                    if (!next && !listedNow(wallet.id)) setOpened(undefined);
                  }}
                  onFit={setSendFit}
                  onSubmitted={reload}
                  onLeave={leaveSend}
                  onDone={overview}
                />
              )}
            </KeptPaymentGate>
          </PasskeyWalletPage>
        </main>
      );
    }
    if (view === 'receive') {
      const name = device ? device.device : bound ? 'bitbox02' : undefined;
      return (
        <main className={column}>
          <PasskeyWalletPage
            key="receive"
            title={t('Receive')}
            busy={busy && !asked}
            onBack={() => {
              giveUp();
              overview();
            }}
          >
            <PasskeyHardwareReceive
              receive={receive}
              busy={busy}
              refused={
                'address' in receive &&
                refused !== undefined &&
                sameSession(refused.session, open) &&
                refused.addresses.includes(receive.address)
              }
              action={
                name === undefined
                  ? { line: CONNECT_TO_CHECK }
                  : !device && !bitbox.supported
                    ? { line: UNSUPPORTED_TEXT[bitbox.reason] }
                    : { label: name === 'bitbox02' ? CHECK_ON_BITBOX : CHECK_ON_DEVICE }
              }
              onCheck={(address, index) => checkAddress(open, wallet, address, index)}
            />
            {connectingLine}
            {listFailedLine}
            {readingLine}
          </PasskeyWalletPage>
        </main>
      );
    }
    if (view === 'remove') {
      return (
        <main className={column}>
          <PasskeyWalletPage key="remove" title={t('Remove wallet')} busy={busy} onBack={overview}>
            <p className="mt-2 text-base">{t('Remove {{name}} from this account?', { name: accountName(wallet) })}</p>
            <p className={`mt-3 ${HARDWARE_TEXT}`}>
              {t('Its coins stay on the blockchain. Only this view is removed.')}
            </p>
            {alertLine}
            <button
              type="button"
              className={`${HARDWARE_PRIMARY} mt-4`}
              disabled={busy}
              onClick={() => void act(() => removeAccount(wallet))}
            >
              {t(busy ? 'Removing…' : 'Remove')}
            </button>
            <button type="button" className={`${HARDWARE_SECONDARY} mt-3`} disabled={busy} onClick={overview}>
              {t('Cancel')}
            </button>
          </PasskeyWalletPage>
        </main>
      );
    }
    return (
      <main className={column}>
        <PasskeyWalletPage
          key="account"
          title={accountName(wallet)}
          busy={busy && !asked}
          onBack={() => {
            giveUp();
            clear();
            setOpened(undefined);
          }}
        >
          <div data-hardware-account={wallet.id}>
            {device && (
              <p role="status" className="mt-2 text-sm leading-[1.43]">
                {t('Your {{device}} is connected. Check the address on the device before you use it.', {
                  device: DEVICE_NAMES[device.device],
                })}
              </p>
            )}
            {asked && (
              <p role="status" className="mt-2 text-sm font-semibold leading-[1.43]">
                {t(DEVICE_WAITING)}
              </p>
            )}
            {/* What became of a payment says more than that the account cannot send. */}
            {ended !== undefined ? note(ended, 'alert') : alertLine}
            <PasskeyHardwareAccount
              wallet={wallet}
              view={{ ...ownAccount, error: accountPending ? undefined : ownAccount?.error }}
              busy={busy}
              onReceive={() => {
                show(wallet.id, 'receive');
                setReceives((count) => count + 1);
              }}
              onSend={sends ? () => show(wallet.id, 'send') : undefined}
              onConfirm={canConfirm ? () => void act(() => confirmKey(wallet, device, alive(open))) : undefined}
              onRemove={() => show(wallet.id, 'remove')}
            />
            {bound && !bitbox.supported && (
              <p className={`mt-3 ${HARDWARE_TEXT}`}>{t(UNSUPPORTED_TEXT[bitbox.reason])}</p>
            )}
            {/* The account view says its own failure; one sentence is enough when both reads failed. */}
            {ownAccount?.error === undefined && listFailedLine}
            {/* The balance says itself that its first answer is awaited. */}
            {ownAccount !== undefined && readingLine}
          </div>
        </PasskeyWalletPage>
      </main>
    );
  }

  const guide = chosen ? support.find((entry) => entry.device === chosen) : undefined;
  const action = guide?.supported ? (glass ? TRANSPORT_NAME : TRANSPORT_TEXT)[guide.transport] : '';

  return (
    <main className={column}>
      <PasskeyWalletPage
        key="devices"
        title={t('Hardware wallets')}
        busy={busy}
        onBack={guide ? () => choose(undefined) : leave}
      >
        <p className={glass ? 'passkey-lead' : `mt-2 ${HARDWARE_TEXT}`}>
          {t('Your device keeps its keys. Every address check and every payment is confirmed on the device.')}
        </p>
        {/* With the wallet open: a payment that ended because its account was removed. */}
        {ended !== undefined && (!open || !guide) && note(ended, 'alert')}
        {!open && (
          <div className="mt-4 rounded-[16px] bg-dfxGray-300 p-4">
            <p className="text-base leading-[1.5]">{t('Open your wallet first to add a hardware wallet.')}</p>
            <button type="button" className={`${HARDWARE_PRIMARY} mt-4`} onClick={() => navigate('/wallet')}>
              {t('Open wallet')}
            </button>
          </div>
        )}
        {/* Which device this browser can reach is shown also before the wallet is open; connecting needs it open. */}
        {!guide ? (
          <section aria-labelledby="hardware-choice-title" className="mt-6">
            <h2
              id="hardware-choice-title"
              ref={stepHeading}
              tabIndex={-1}
              className={`${glass ? GLASS_TITLE : 'text-base font-bold'} focus:outline-none`}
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
              <p className={`mt-3 ${HARDWARE_TEXT}`}>{t(UNSUPPORTED_TEXT[guide.reason])}</p>
            ) : (
              <>
                {/* The step list of the connect screens (ConnectInstructions of connect-shared.tsx). */}
                <ol aria-label={t('Steps')} className="mt-3 ml-6 list-decimal text-left font-bold text-dfxBlue-800">
                  {guideSteps(guide.device, guide.transport, !!connecting?.pairingCode).map((step) => (
                    <li key={step} className="mt-1">
                      {t(step, {
                        device: DEVICE_NAMES[guide.device],
                        app: 'Bitcoin',
                        action: t(action),
                      })}
                    </li>
                  ))}
                </ol>
                {connectingLine}
                {alertLine}
                {open && (
                  <button
                    type="button"
                    className={`${HARDWARE_PRIMARY} mt-4`}
                    disabled={busy}
                    onClick={() => void act(() => connectDevice(guide, open))}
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
        {open && !guide && (
          <>
            {listFailedLine}
            {!!list.items?.length && (
              <section aria-labelledby="hardware-accounts-title" className="mt-6">
                <h2 id="hardware-accounts-title" className={glass ? GLASS_TITLE : 'text-base font-bold'}>
                  {t('Your hardware wallet accounts')}
                </h2>
                <ul className={glass ? 'passkey-row-card mt-2' : 'mt-2 flex flex-col gap-2'}>
                  {list.items.map((item) => (
                    <li key={item.id} className={glass ? undefined : 'rounded-[16px] bg-dfxGray-300'}>
                      <button
                        type="button"
                        className={
                          glass
                            ? 'passkey-row'
                            : 'w-full rounded-[16px] p-4 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800'
                        }
                        data-hardware-account={item.id}
                        onClick={() => show(item.id, 'overview')}
                      >
                        {glass && (
                          <span className="passkey-row-tile">
                            <GlassIcon path={DEVICE_ICON} />
                          </span>
                        )}
                        <span className={glass ? 'min-w-0 flex-1' : undefined}>
                          <span className={`block text-base ${glass ? 'font-medium' : 'font-bold'}`}>
                            {accountName(item)}
                          </span>
                          <span className="block text-sm text-dfxGray-800">
                            {t(item.syncState === 'synced' ? 'Up to date' : 'Still loading this account')}
                          </span>
                        </span>
                        {glass && <GlassIcon path={CHEVRON_RIGHT} className="h-[18px] w-[18px] shrink-0" />}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {readingLine}
          </>
        )}
      </PasskeyWalletPage>
    </main>
  );
}
