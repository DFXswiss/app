import { useWalletApi } from '@dfx.swiss/react';
import { SpinnerSize, SpinnerVariant, StyledLoadingSpinner, StyledVerticalStack } from '@dfx.swiss/react-components';
import { checkPasskeyPlatform, passkeyDiagnostic, type KeyRing, type PlatformReport } from '@dfx.swiss/wallet';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useSettingsContext } from '../../../contexts/settings.context';
import { useNavigation } from '../../../hooks/navigation.hook';
import PasskeyBalanceChart from './passkey-balance-chart';
import type { PasskeyAddressBookSource } from './passkey-address-book';
import {
  bitcoinBlockchain,
  bitcoinLabel,
  discoverAccount,
  formatBtc,
  historyItems,
  walletTxPath,
  type PasskeyBitcoinBlockchain,
} from './passkey-bitcoin';
import PasskeyChoiceList, { type PasskeyChoice } from './passkey-choice-list';
import {
  DEFAULT_PERIOD,
  chartCacheKey,
  clearChartCache,
  loadWalletChart,
  readChartCache,
  writeChartCache,
  type WalletChart,
  type WalletPeriod,
} from './passkey-chart';
import { usePasskeyDfxAccount } from './passkey-dfx-account';
import { passkeyMessage, walletEnvForHost } from './passkey-host';
import { passkeySend } from './passkey-payment';
import { fiatKey, formatWalletAmount, readWalletCurrency, storeWalletCurrency, type WalletCurrency } from './passkey-price';
import { sendReview } from './passkey-send-review';
import PasskeyRevokeSheet from './passkey-revoke-sheet';
import {
  getOpenPasskey,
  sameSession,
  setOpenPasskey,
  subscribeOpenPasskey,
  updateOpenPasskey,
  type OpenPasskey,
} from './passkey-session';
import PasskeySettingsSheet from './passkey-settings-sheet';
import {
  PasskeyReceivePanel,
  PasskeySendPanel,
  RECEIVE_FAMILIES,
  receiveAddress,
  type ReceiveFamily,
  type SendPayment,
  type SendProgress,
  type SendResult,
  type SendReview,
} from './passkey-transfer';
import PasskeyWalletActions, { WalletAction } from './passkey-wallet-actions';
import PasskeyWalletCard from './passkey-wallet-card';
import PasskeyWalletHistory, { PasskeyHistory } from './passkey-wallet-history';
import PasskeyWalletPage from './passkey-wallet-page';
import {
  openedFromParent,
  walletPage,
  WALLET_PARENT,
  WALLET_PATHS,
  WALLET_TITLES,
  type WalletNavigationState,
  type WalletPage,
  type WalletSubpage,
} from './passkey-wallet-routes';
import PasskeyWordsSheet from './passkey-words-sheet';
import { createWalletClient, type WalletClient } from './wallet-client';

// The desk action each page belongs to; coming back to /wallet focuses that action again.
const PAGE_ACTION: Partial<Record<WalletPage, WalletAction>> = {
  receive: 'Receive',
  'receive-address': 'Receive',
  buy: 'Receive',
  send: 'Send',
  'send-address': 'Send',
  sell: 'Send',
};

// The DFX API screen each hand-off page opens after the passkey sign-in.
const HANDOFF_TARGET: Partial<Record<WalletPage, '/buy' | '/sell'>> = { buy: '/buy', sell: '/sell' };

export const DFX_HANDOFF_PENDING = 'Connecting to your DFX account…';

const TOAST_DURATION_MS = 4000;
export const ADDRESS_REUSE_HINT =
  'All Bitcoin addresses of this wallet are used. This address is shown again; payments to a reused address are easier to link to you.';

// One address registration per key ring, shared by every desk in this tab. A new sign-in replaces the ring.
const addressSyncStarted = new WeakSet<object>();

type WalletApiHook = ReturnType<typeof useWalletApi>;
type BitcoinAccount = Awaited<ReturnType<WalletApiHook['getBitcoinAccount']>>;
type WalletConfig = Awaited<ReturnType<WalletApiHook['getConfig']>>;
type DiagnosticPayload = Parameters<WalletClient['diagnostics']>[1];
type NoteKind = 'message' | 'refresh' | 'status' | 'diagnostics' | 'receive';

interface ShownAsset {
  name: string;
  amount: string;
  chf?: number;
  eur?: number;
  usd?: number;
  network?: string;
}

function fiatField(currency: WalletCurrency, value: number | undefined): Pick<ShownAsset, 'chf' | 'eur' | 'usd'> {
  return { [fiatKey(currency)]: value };
}

// The addresses the last discovery asked wallet-api about, and the session it ran in; each discovery
// is a new source, so a reload or a send also reloads the chart without its cached answers.
interface ChartSource {
  blockchain: PasskeyBitcoinBlockchain;
  addresses: string[];
  session: OpenPasskey;
}

// The chart answer for one cache key. A key of undefined belongs to a wallet that failed to load.
interface ChartState {
  key?: string;
  data?: WalletChart;
  failed?: boolean;
}

type ShownReceive =
  { family: ReceiveFamily; label: string; address: string } | { family: ReceiveFamily; label: string; error: string };

export interface PasskeyDeskProps {
  balance?: { chf: number; eur: number; usd?: number };
  assets?: ShownAsset[];
  history?: PasskeyHistory;
  receiveError?: ReceiveFamily;
  send?: SendPayment;
  addressBook?: PasskeyAddressBookSource;
  onCancel: () => void;
  onHome?: () => void;
  onRevoked: () => void;
}

function canUseKeys(open: OpenPasskey): open is OpenPasskey & { keys: KeyRing } {
  return open.keys !== undefined;
}

// The app offers exactly the families GET /v1/wallet/config enables; none is assumed.
export function enabledFamilies(config: WalletConfig): ReceiveFamily[] {
  return RECEIVE_FAMILIES.filter((family) => config.families[family] === true);
}

function diagnosticPrf(prf: PlatformReport['prf']): boolean | undefined {
  if (prf === 'yes') return true;
  if (prf === 'no') return false;
  return undefined;
}

async function readClientCapabilities(): Promise<Record<string, boolean> | undefined> {
  const credential = window.PublicKeyCredential as
    { getClientCapabilities?: () => Promise<Record<string, boolean>> } | undefined;
  if (credential === undefined) return undefined;
  if (typeof credential.getClientCapabilities !== 'function') return undefined;
  return credential.getClientCapabilities();
}

function diagnosticRecord(report: PlatformReport, capabilities: Record<string, boolean> | undefined): DiagnosticPayload {
  const prf = diagnosticPrf(report.prf);
  return passkeyDiagnostic({
    stage: 'Capability',
    outcome: 'completed',
    ...(prf === undefined ? {} : { prf }),
    ...(report.os === undefined ? {} : { os: report.os }),
    ...(capabilities === undefined ? {} : { clientCapabilities: capabilities }),
  }) as DiagnosticPayload;
}

// Keys stay in tab memory. Account data, fees and the prepared payment come from wallet-api.
export default function PasskeyDesk({
  onCancel,
  onHome = onCancel,
  onRevoked,
  balance,
  assets,
  history,
  addressBook,
  receiveError,
  send: handbookSend,
}: PasskeyDeskProps): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const { navigate } = useNavigation();
  const location = useLocation();
  const page = walletPage(location.pathname);
  const open = useSyncExternalStore(subscribeOpenPasskey, getOpenPasskey, getOpenPasskey);
  const walletApi = useWalletApi(open?.token);
  const dfxAccount = usePasskeyDfxAccount();
  const [currentSymbol, setCurrentSymbol] = useState<WalletCurrency>(readWalletCurrency);
  const [period, setPeriod] = useState<WalletPeriod>(DEFAULT_PERIOD);
  const [chartSource, setChartSource] = useState<ChartSource>();
  const [chart, setChart] = useState<ChartState>();
  // The source whose answers the chart cache holds; a newer source starts without them.
  const cachedSource = useRef<ChartSource>();
  const [expanded, setExpanded] = useState(false);
  // Settings, recovery words and revoke stay sheets over /wallet; Receive and Send are pages with routes.
  const [sheet, setSheet] = useState<'settings' | 'words' | 'revoke'>();
  const [toast, setToast] = useState<string>();
  const [revokeAcknowledged, setRevokeAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNoteValue] = useState<string>();
  const [noteKind, setNoteKind] = useState<NoteKind>('message');
  const [words, setWords] = useState<string[]>();
  const [families, setFamilies] = useState<ReceiveFamily[]>();
  const [account, setAccount] = useState<BitcoinAccount>();
  const [sendProgress, setSendProgress] = useState<SendProgress>();
  const busyRef = useRef(false);
  const sendOperation = useRef<Promise<SendResult>>();
  const mounted = useRef(false);
  const sheetRef = useRef<typeof sheet>();
  const sheetSession = useRef<OpenPasskey>();
  const sheetOrigin = useRef<HTMLElement | null>(null);
  const sheetGeneration = useRef(0);
  const wordsGeneration = useRef(0);
  const wordsKeys = useRef<KeyRing>();
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const noteKindRef = useRef(noteKind);
  const shownPage = useRef(page);
  const currentPage = useRef(page);
  const handoffStarted = useRef<string>();
  const walletApiRef = useRef(walletApi);
  walletApiRef.current = walletApi;
  currentPage.current = page;
  // The page this render leaves, read before the page effect below records the new one.
  const leftPage = shownPage.current === page ? undefined : shownPage.current;

  function clearToastTimer(): void {
    if (toastTimer.current !== undefined) {
      clearTimeout(toastTimer.current);
      toastTimer.current = undefined;
    }
  }

  function displayToast(message: string): void {
    clearToastTimer();
    setToast(message);
    toastTimer.current = setTimeout(() => {
      toastTimer.current = undefined;
      setToast(undefined);
    }, TOAST_DURATION_MS);
  }

  function displayPaymentToast(message: string): void {
    if (currentPage.current !== 'send-address') displayToast(message);
  }

  function dismissToast(): void {
    clearToastTimer();
    setToast(undefined);
  }

  function setNote(message?: string, kind: NoteKind = 'message'): void {
    noteKindRef.current = kind;
    setNoteValue(message);
    setNoteKind(kind);
  }

  function closeSheet(): void {
    sheetGeneration.current += 1;
    sheetRef.current = undefined;
    sheetSession.current = undefined;
    wordsGeneration.current += 1;
    wordsKeys.current = undefined;
    setSheet(undefined);
    setWords(undefined);
    setRevokeAcknowledged(false);
    setNote(undefined);
  }

  useEffect(() => {
    mounted.current = true;
    const unsubscribe = subscribeOpenPasskey(() => {
      if (sheetRef.current && sheetSession.current && !sameSession(getOpenPasskey(), sheetSession.current)) {
        closeSheet();
        return;
      }
      if (!wordsKeys.current) return;
      const current = getOpenPasskey();
      if (!current || current.keys !== wordsKeys.current) {
        wordsGeneration.current += 1;
        wordsKeys.current = undefined;
        setWords(undefined);
        if (sheetRef.current === 'words') {
          sheetGeneration.current += 1;
          sheetRef.current = undefined;
        }
        setSheet((currentSheet) => (currentSheet === 'words' ? undefined : currentSheet));
      }
    });
    return () => {
      mounted.current = false;
      sheetGeneration.current += 1;
      wordsGeneration.current += 1;
      wordsKeys.current = undefined;
      clearToastTimer();
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (shownPage.current === page) return;
    shownPage.current = page;
    // Leaving a page ends what it was doing: an open sheet, its note and the result of a run it started.
    closeSheet();
  }, [page]);

  function isLive(session: OpenPasskey): boolean {
    return mounted.current && sameSession(getOpenPasskey(), session);
  }

  async function run(
    action: (client: WalletClient, session: OpenPasskey, isCurrent: () => boolean) => Promise<void>,
  ): Promise<void> {
    const session = getOpenPasskey();
    if (!session || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNote(undefined);
    let generation = sheetGeneration.current;
    const isCurrent = () => generation === sheetGeneration.current && sameSession(getOpenPasskey(), session);
    try {
      const result = action(createWalletClient(), session, isCurrent);
      generation = sheetGeneration.current;
      await result;
    } catch (caught) {
      // Every run starts from an open sheet (settings, words, revoke) or the buy/sell hand-off page, and
      // closing the sheet or leaving the page makes the run stale, so a current failure always has a place
      // to show it.
      if (!isCurrent()) return;
      setNote(passkeyMessage(caught));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  // Families, then the Bitcoin account with the device's gap-limit discovery. wallet-api answers
  // balance, used flags and history; the device only chooses which of its addresses to ask about.
  // The discovered addresses then feed the balance history (total and chart, see the effect below).
  async function loadWallet(session: OpenPasskey): Promise<void> {
    const api = walletApiRef.current;
    const config = await api.getConfig();
    if (!isLive(session)) return;
    const enabled = enabledFamilies(config);
    setFamilies(enabled);
    if (!enabled.includes('bitcoin') || !canUseKeys(session)) return;
    const blockchain = bitcoinBlockchain(session.bitcoinNetwork);
    const found = await discoverAccount(session.keys, session.receiveIndex ?? 0, (addresses) =>
      api.getBitcoinAccount(blockchain, { addresses }),
    );
    if (!isLive(session)) return;
    setAccount(found.account);
    setChartSource({ blockchain, addresses: found.addresses, session });
    updateOpenPasskey(session, {
      receiveIndex: found.receiveIndex,
      addressLimitReached: found.addressLimitReached || undefined,
    });
  }

  // A wallet that could not load has no balance history: the chart says so instead of loading forever.
  // Only for the session that is still open; a later one shows its own state.
  function markChartFailed(session: OpenPasskey): boolean {
    if (!isLive(session)) return false;
    setChart({ failed: true });
    return true;
  }

  // «Reload data» and the reload after a send start a new source at once: total, fiat row and chart
  // drop the value from before (and its cache) and wait for the fresh answer, not only once discovery
  // has finished. A failed reload shows the chart as not available instead of the old total.
  async function reloadWallet(session: OpenPasskey): Promise<void> {
    clearChartCache();
    cachedSource.current = undefined;
    setChartSource(undefined);
    setChart(undefined);
    try {
      await loadWallet(session);
    } catch (caught) {
      markChartFailed(session);
      throw caught;
    }
  }

  // Buy and sell stay on the DFX API: the hand-off page signs in with the passkey login address and
  // replaces itself with /buy or /sell, so Back from there returns to the Receive or Send page.
  async function openDfx(path: '/buy' | '/sell'): Promise<void> {
    await run(async (_client, session, isCurrent) => {
      if (!canUseKeys(session)) return;
      await dfxAccount.connect(session.keys);
      if (isCurrent()) navigate(path, { replace: true });
    });
  }

  const token = open?.token;
  const keys = open?.keys;
  const handoff = HANDOFF_TARGET[page];

  useEffect(() => {
    const session = getOpenPasskey();
    setSendProgress(undefined);
    if (!session) return;
    setFamilies(undefined);
    setAccount(undefined);
    setChartSource(undefined);
    setChart(undefined);
    loadWallet(session).catch((caught) => {
      if (markChartFailed(session)) displayToast(translate('screens/home', passkeyMessage(caught)));
    });
    if (session.keys && !addressSyncStarted.has(session.keys)) {
      addressSyncStarted.add(session.keys);
      createWalletClient()
        .syncAddresses(session, session.keys)
        .catch((caught: unknown) => {
          if (isLive(session)) displayToast(translate('screens/home', passkeyMessage(caught)));
        });
    }
  }, [token, keys]);

  // The hand-off starts once per visit and session: on arrival, after a reload and unlock, and for a
  // session that replaced the one it started with. A failure stays on the page with Try again.
  // The running sign-in is read from busyRef, not from the busy state: a session replaced during the
  // sign-in re-renders before busy=true does, and run() would drop an attempt recorded in that render.
  // busy stays a dependency so the effect runs again once the sign-in ends.
  useEffect(() => {
    if (!handoff) {
      handoffStarted.current = undefined;
      return;
    }
    const attempt = `${handoff}:${token}`;
    if (!token || busyRef.current || handoffStarted.current === attempt) return;
    handoffStarted.current = attempt;
    void openDfx(handoff);
  }, [handoff, token, busy]);

  // Total and chart for the chosen currency and period, from the wallet-api balance history (or the
  // BTC price history for an empty wallet). On a currency or period change a cached answer of the same
  // source paints at once and is replaced by the fresh one. A new source (sign-in, reload, after a send)
  // drops the cache, so total and fiat row wait for the fresh answer instead of showing the value from
  // before. An answer for a key that is no longer shown is only cached, and only while its source is
  // the current one and its session is still open.
  useEffect(() => {
    if (!chartSource) return;
    if (cachedSource.current !== chartSource) {
      cachedSource.current = chartSource;
      clearChartCache();
    }
    const key = chartCacheKey(chartSource.blockchain, chartSource.addresses, currentSymbol, period);
    setChart({ key, data: readChartCache(key) });
    let current = true;
    loadWalletChart(walletApiRef.current, chartSource.blockchain, chartSource.addresses, currentSymbol, period)
      .then((data) => {
        if (cachedSource.current === chartSource && isLive(chartSource.session)) writeChartCache(key, data);
        if (current) setChart({ key, data });
      })
      .catch(() => {
        if (current) setChart({ key, failed: true });
      });
    return () => {
      current = false;
    };
  }, [chartSource, currentSymbol, period]);

  if (!open) return <StyledVerticalStack gap={2} center />;

  const t = (key: string) => translate('screens/home', key);
  const network = open.bitcoinNetwork;
  const receiveIndex = open.receiveIndex;
  const shownFamilies = families ?? [];
  const button =
    'min-h-[44px] rounded-lg px-4 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
  const openSheet = (next: typeof sheet) => {
    if (sheetRef.current === undefined) sheetOrigin.current = document.activeElement as HTMLElement | null;
    sheetGeneration.current += 1;
    sheetRef.current = next;
    sheetSession.current = getOpenPasskey();
    setNote(undefined);
    setSheet(next);
  };
  const requestCloseSheet = () => {
    if (!busyRef.current) closeSheet();
  };
  const copyAddress = async (address: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is not available.');
      await navigator.clipboard.writeText(address);
      displayToast(t('Address copied'));
    } catch (caught) {
      displayToast(translate('screens/home', passkeyMessage(caught)));
    }
  };
  const endSession = () => {
    getOpenPasskey()?.keys?.wipe();
    clearChartCache();
    setOpenPasskey(undefined);
    dfxAccount.disconnect().catch(() => undefined);
  };
  const startAnother = () => {
    wordsGeneration.current += 1;
    wordsKeys.current = undefined;
    setWords(undefined);
    setSheet(undefined);
    endSession();
  };
  const readReceive = (family: ReceiveFamily): string => {
    const session = getOpenPasskey();
    if (!session?.keys) throw new Error('locked');
    return receiveAddress(session.keys, family, session.receiveIndex ?? 0);
  };
  const paymentSession = open;
  const sendPayment: SendPayment = async (input, confirm) => {
    if (sendOperation.current) return sendOperation.current;
    setSendProgress(undefined);
    let confirmedReview: SendReview | undefined;
    const operation = passkeySend(input, async (prepared) => {
      const review = sendReview(prepared, input);
      const accepted = await confirm(review);
      if (accepted) {
        confirmedReview = review;
        sendOperation.current = operation;
        if (isLive(paymentSession)) setSendProgress({ status: 'submitting', input, review });
      }
      return accepted;
    });
    try {
      const sent = await operation;
      if (confirmedReview !== undefined && isLive(paymentSession)) {
        setSendProgress({ status: 'done', input, review: confirmedReview, result: sent });
        displayPaymentToast(`${t('Sent')}: ${sent.txid}`);
      }
      const session = getOpenPasskey();
      if (session) reloadWallet(session).catch(() => undefined);
      return sent;
    } catch (caught) {
      if (confirmedReview !== undefined && isLive(paymentSession)) {
        const error = passkeyMessage(caught);
        setSendProgress({ status: 'failed', input, review: confirmedReview, error });
        displayPaymentToast(t(error));
      }
      throw caught;
    } finally {
      if (sendOperation.current === operation) sendOperation.current = undefined;
    }
  };

  // Runs only from the words sheet once every warning there is confirmed: the passkey is asked for
  // the words after the confirmations, never before. The words stay in this tab's memory.
  async function showWords(): Promise<void> {
    await run(async (client, session) => {
      if (!canUseKeys(session)) return;
      const generation = ++wordsGeneration.current;
      wordsKeys.current = session.keys;
      setWords(undefined);
      const exported = await client.exportMnemonic(session);
      const current = getOpenPasskey();
      if (generation === wordsGeneration.current && current?.keys === session.keys) setWords(exported);
    });
  }

  // Each page records where it was opened from. Opened from its parent, Back walks history back instead
  // of adding an entry. Reached otherwise (reload, deep link, or the desk shown on /login), Back replaces
  // the page with its parent, so it never returns to a screen outside the wallet.
  const openPage = (next: WalletSubpage) => {
    const state: WalletNavigationState = { walletParent: location.pathname };
    navigate(WALLET_PATHS[next], { state });
  };
  const leavePage = (current: WalletSubpage) => {
    if (openedFromParent(location.state, current)) navigate(-1);
    else navigate(WALLET_PATHS[WALLET_PARENT[current]], { replace: true });
  };

  function onAction(action: WalletAction): void {
    const openNow = getOpenPasskey();
    if (!openNow || !canUseKeys(openNow)) return;
    openPage(action === 'Send' ? 'send' : 'receive');
  }

  // The choice only picks the entry; each flow behind it is the one the desk had before.
  const receiveChoices: PasskeyChoice[] = [
    {
      label: 'Receive Bitcoin to my address',
      hint: 'Show your address and QR code.',
      icon: 'M17 7L7 17M15 17H7V9',
      onSelect: () => openPage('receive-address'),
    },
    {
      label: 'Buy with a bank transfer',
      hint: 'Transfer francs or euros and receive Bitcoin.',
      icon: 'M3 10l9-6 9 6M5 10v8M19 10v8M9 10v8M15 10v8M3 20h18',
      onSelect: () => openPage('buy'),
    },
  ];
  const sendChoices: PasskeyChoice[] = [
    {
      label: 'Send Bitcoin to an address',
      hint: 'Enter, paste or scan the address.',
      icon: 'M7 17L17 7M9 7h8v8',
      onSelect: () => openPage('send-address'),
    },
    {
      label: 'Sell to my bank account',
      hint: 'Get the amount paid out to your bank account.',
      icon: 'M3 10l9-6 9 6M5 10v8M19 10v8M9 10v8M15 10v8M3 20h18',
      onSelect: () => openPage('sell'),
    },
  ];
  const handoffHints: Record<'/buy' | '/sell', string> = {
    '/buy': receiveChoices[1].hint,
    '/sell': sendChoices[1].hint,
  };

  const receiveLabel: Record<ReceiveFamily, string> = {
    evm: t('Ethereum & EVM'),
    bitcoin: t(bitcoinLabel(network)),
    spark: t('Lightning (Spark)'),
  };
  const sessionKeys = expanded && canUseKeys(open) ? open.keys : undefined;
  const receiveRows: ShownReceive[] =
    sessionKeys === undefined
      ? []
      : shownFamilies.map((family): ShownReceive => {
          const label = receiveLabel[family];
          try {
            if (receiveError === family) throw new Error();
            return { family, label, address: receiveAddress(sessionKeys, family, open.receiveIndex ?? 0) };
          } catch (caught) {
            return { family, label, error: t(passkeyMessage(caught)) };
          }
        });
  // The total is the fiat value of the last wallet-api balance point for the shown currency and
  // period; wallet-api marks a test network's value. The state of an older key is not shown.
  const shownKey = chartSource && chartCacheKey(chartSource.blockchain, chartSource.addresses, currentSymbol, period);
  const shownChart = chart?.key === shownKey ? chart : undefined;
  const accountTotal = shownChart?.data?.total;
  const total = balance ? balance[fiatKey(currentSymbol)] : accountTotal;
  const chartShown = families === undefined || (families.includes('bitcoin') && canUseKeys(open));
  const accountAssets: ShownAsset[] | undefined = account && [
    {
      name: 'Bitcoin',
      amount: formatBtc(account.balance.total),
      network: t(bitcoinLabel(network)),
      ...fiatField(currentSymbol, accountTotal),
    },
  ];
  const shownAssets = assets ?? accountAssets;
  const shownHistory: PasskeyHistory | undefined =
    history ??
    (account && {
      items: historyItems(account.history, t, locale),
      hasMore: false,
      // wallet-api caps the history and says so with historyComplete: false.
      truncated: 'historyComplete' in account && account.historyComplete === false,
    });
  const bitcoinEnabled = shownFamilies.includes('bitcoin');
  // Every address discovery may query is used: the last one is shown again instead of an address
  // the app could neither see in the balance nor spend.
  const reuseHint = (testId: string) =>
    open.addressLimitReached === true && bitcoinEnabled ? (
      <p data-testid={testId} className="px-4 pb-3 text-sm text-dfxGray-800">
        {t(ADDRESS_REUSE_HINT)}
      </p>
    ) : null;
  const toastView = toast && (
    <div
      role="status"
      className="fixed bottom-5 left-1/2 z-[60] -translate-x-1/2 rounded-lg bg-dfxBlue-800 px-4 py-3 text-white"
      onClick={dismissToast}
    >
      {toast}
    </div>
  );

  function subpage(current: WalletSubpage): JSX.Element {
    if (current === 'receive') return <PasskeyChoiceList choices={receiveChoices} busy={busy} />;
    if (current === 'send') return <PasskeyChoiceList choices={sendChoices} busy={busy} />;
    if (current === 'receive-address') {
      return (
        <>
          {note && <p role="alert">{t(note)}</p>}
          <PasskeyReceivePanel
            families={shownFamilies}
            bitcoinLabel={bitcoinLabel(network)}
            receiveIndex={receiveIndex}
            readReceive={readReceive}
            onReceiveError={(message) => {
              if (message !== undefined) setNote(message, 'receive');
              else if (noteKindRef.current === 'receive') setNote(undefined);
            }}
          />
          {reuseHint('passkey-receive-reuse')}
        </>
      );
    }
    if (current === 'buy' || current === 'sell') {
      const target = current === 'buy' ? '/buy' : '/sell';
      return (
        <div className="pointer-events-none fixed inset-0 grid place-content-center justify-items-center px-4 text-center">
          <div className="pointer-events-auto grid justify-items-center gap-2">
            <div
              className="mb-4 grid h-24 w-24 place-items-center [&>*]:scale-[3.2]"
              data-testid="passkey-handoff-spinner"
            >
              <StyledLoadingSpinner size={SpinnerSize.LG} variant={SpinnerVariant.LIGHT_MODE} />
            </div>
            <h1 id="passkey-wallet-page-title" tabIndex={-1} className="text-[20px] font-bold focus:outline-none">
              {t(WALLET_TITLES[current])}
            </h1>
            <p className="text-dfxGray-800">{t(handoffHints[target])}</p>
            {busy && (
              <p role="status" className="pt-4 text-dfxGray-800">
                {t(DFX_HANDOFF_PENDING)}
              </p>
            )}
            {note && (
              <div className="grid justify-items-center gap-2">
                <p role="alert" className="my-3 break-all text-dfxRed-150">
                  {t(note)}
                </p>
                <button className={`${button} bg-dfxBlue-800 text-white`} onClick={() => void openDfx(target)}>
                  {t('Try again')}
                </button>
              </div>
            )}
          </div>
        </div>
      );
    }
    // Sending starts with the camera and keeps preparation, review and signing on the existing wallet-api path.
    return bitcoinEnabled ? (
      <PasskeySendPanel
        loadFees={() => walletApiRef.current.getBitcoinFees(bitcoinBlockchain(network))}
        send={handbookSend ?? sendPayment}
        progress={handbookSend ? undefined : sendProgress}
        addressBook={addressBook}
        onDone={() => {
          setSendProgress(undefined);
          navigate(WALLET_PATHS.home);
        }}
      />
    ) : (
      <p className="pt-4 text-dfxGray-700">{t('Sending is not available for this wallet yet.')}</p>
    );
  }

  if (page !== 'home') {
    const current = page;
    return (
      <main
        className={`relative mx-auto w-full max-w-[560px] text-left text-dfxBlue-800 ${
          current === 'receive-address'
            ? 'flex h-[calc(100dvh-7rem)] min-h-0 flex-col overflow-hidden'
            : 'pb-10'
        }`}
      >
        <PasskeyWalletPage
          key={current}
          title={t(WALLET_TITLES[current])}
          busy={busy || (current === 'send-address' && sendProgress?.status === 'submitting')}
          titleInContent={current === 'buy' || current === 'sell'}
          fit={current === 'receive-address'}
          onBack={() => leavePage(current)}
        >
          {subpage(current)}
        </PasskeyWalletPage>
        {toastView}
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[560px] pb-10 text-left text-dfxBlue-800">
      <PasskeyWalletCard
        onHome={onHome}
        total={total}
        busy={busy}
        currency={currentSymbol}
        testValue={shownChart?.data?.testValue}
        chart={
          chartShown ? (
            <PasskeyBalanceChart
              chart={shownChart?.data}
              failed={shownChart?.failed}
              currency={currentSymbol}
              period={period}
              onPeriodChange={setPeriod}
            />
          ) : undefined
        }
        expanded={expanded}
        onExpandedChange={setExpanded}
        onSettings={() => openSheet('settings')}
      />
      <PasskeyWalletActions
        busy={busy}
        focused={leftPage && PAGE_ACTION[leftPage]}
        onAction={onAction}
      />
      {expanded && (
        <section id="passkey-wallet-details" className="mt-6">
          <h2 className="mb-2 text-xl font-bold">{t('Your wallet')}</h2>
          <div className="overflow-hidden rounded-[16px] bg-dfxGray-300">
            {shownAssets?.map((asset, index) => {
              const fiat = asset[fiatKey(currentSymbol)];
              return (
                <div
                  key={`${asset.name}:${index}`}
                  className="flex min-h-[60px] items-center justify-between gap-2 border-b border-white px-4 py-3"
                >
                  <div>
                    <b>{asset.name}</b>
                    {asset.network && <p className="text-sm">{asset.network}</p>}
                  </div>
                  <div className="text-right">
                    <div>{asset.amount}</div>
                    {fiat !== undefined && (
                      <div className="text-sm">
                        {currentSymbol} {formatWalletAmount(fiat, locale)}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <h3 className="px-4 pt-4 font-semibold">{t('Addresses')}</h3>
            <ul>
              {receiveRows.map((row) => (
                <li
                  key={`${row.family}:${'address' in row ? row.address : row.error}`}
                  className="flex min-h-[58px] items-center justify-between gap-2 px-4 py-2"
                >
                  <div className="min-w-0">
                    <b>{row.label}</b>
                    {'address' in row ? (
                      <p className="truncate font-mono text-sm [font-feature-settings:'calt'_0]" title={row.address}>
                        {row.address.slice(0, 10)}…{row.address.slice(-8)}
                      </p>
                    ) : (
                      <p className="text-sm">{row.error}</p>
                    )}
                  </div>
                  {'address' in row && (
                    <button
                      className={button}
                      aria-label={`${t('Copy address')} ${row.label}`}
                      onClick={() => void copyAddress(row.address)}
                    >
                      ⧉
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {reuseHint('passkey-address-reuse')}
          </div>
        </section>
      )}
      <PasskeyWalletHistory history={shownHistory} onOpen={(txid) => navigate(walletTxPath(txid))} />
      {toastView}
      {sheet === 'settings' && (
        <PasskeySettingsSheet
          busy={busy}
          currency={currentSymbol}
          onCurrencyChange={(symbol) => {
            setCurrentSymbol(symbol);
            storeWalletCurrency(symbol);
          }}
          note={note}
          noteKind={
            noteKind === 'refresh' || noteKind === 'status' || noteKind === 'diagnostics' ? noteKind : 'message'
          }
          onWords={() => {
            if (canUseKeys(open)) openSheet('words');
          }}
          onRefresh={() =>
            void run(async (_client, session, isCurrent) => {
              await reloadWallet(session);
              if (isCurrent()) setNote(t('Data reloaded.'), 'refresh');
            })
          }
          onStatus={() =>
            void run(async (client, session, isCurrent) => {
              const rows = await client.credentials(session);
              if (isCurrent()) {
                setNote(
                  translate('screens/home', 'Passkeys on this account: {{count}}.', { count: rows.length }),
                  'status',
                );
              }
            })
          }
          onDiagnostics={() =>
            void run(async (client, session, isCurrent) => {
              const report = await checkPasskeyPlatform(walletEnvForHost(window.location.hostname));
              const capabilities = await readClientCapabilities();
              await client.diagnostics(session, diagnosticRecord(report, capabilities));
              if (isCurrent()) setNote('Diagnostic recorded.', 'diagnostics');
            })
          }
          onAnotherPasskey={startAnother}
          onRevoke={() => {
            if (!busyRef.current) openSheet('revoke');
          }}
          onCancel={onCancel}
          onClose={requestCloseSheet}
        />
      )}
      {sheet === 'words' && (
        <PasskeyWordsSheet
          words={words}
          note={note}
          busy={busy}
          returnFocus={sheetOrigin.current}
          onReveal={() => void showWords()}
          onClose={requestCloseSheet}
          onDone={closeSheet}
        />
      )}
      {sheet === 'revoke' && (
        <PasskeyRevokeSheet
          note={note}
          acknowledged={revokeAcknowledged}
          busy={busy}
          returnFocus={sheetOrigin.current}
          onAcknowledged={setRevokeAcknowledged}
          onClose={requestCloseSheet}
          onRevoke={() =>
            void run(async (client, session) => {
              await client.revoke(session);
              setWords(undefined);
              setSheet(undefined);
              if (sameSession(getOpenPasskey(), session)) {
                endSession();
                onRevoked();
              }
            })
          }
        />
      )}
    </main>
  );
}
