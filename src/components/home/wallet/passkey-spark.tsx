import { isWalletNetworkEnabled, sparkStateSignError, type WalletConfig } from '@dfx.swiss/core';
import type { SparkWalletSession, SparkWalletStopReason, WalletDestination } from '@dfx.swiss/core';
import { useSparkWallet, useWalletApi } from '@dfx.swiss/react';
import type { SparkWalletInterface } from '@dfx.swiss/react';
import type { KeyRing } from '@dfx.swiss/wallet';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type JSX,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { bitcoinBlockchain } from './passkey-bitcoin';
import { PASSKEY_ERROR_CLAIM_PENDING, PASSKEY_ERROR_CLAIM_TOO_LARGE } from './passkey-error-text';
import { useLiveVersion } from './passkey-live';
import { currencySymbol, fiatKey, type WalletCurrency } from './passkey-price';
import type { OpenPasskey } from './passkey-session';
import type { SparkLnurlDevice } from './passkey-spark-device-lnurl';
import type { SparkLookups } from './passkey-spark-lookup';
import { createWalletClient, type SparkSessionConfig } from './wallet-client';

// Spark (Lightning) in the passkey wallet, only while GET /v1/wallet/config has the
// spark family on. The device only signs: the session, the balance and every receive go through wallet-api
// (/v1/wallet/spark/*), in the protocol of SparkDeviceSession (@dfx.swiss/wallet) and useSparkWallet
// (@dfx.swiss/react). This file opens the session of the unlocked wallet, closes it again and shows what the package
// reports; it decides nothing about a payment and computes no amount.

declare global {
  interface Window {
    // Handbook and visual gate only (never in a production build): a Spark session of the shape the package's hook
    // takes, shown instead of the device's own. It cannot switch Spark on: the spark family of wallet-api's config
    // still decides whether anything of Spark renders.
    __dfxHandbookSpark?: SparkWalletSession;
    // The same for the device's own requests of scan to pay (owner decision D2): scripted answers, never a request.
    __dfxHandbookSparkLnurl?: SparkLnurlDevice;
  }
}

function handbookSession(): SparkWalletSession | undefined {
  return process.env.NODE_ENV !== 'production' ? window.__dfxHandbookSpark : undefined;
}

// The Spark session (its balance and every receive and send of it) is on exactly when wallet-api's config has the spark
// family on and offers the network Spark or the network Lightning (`networks`), which the one session serves: the app
// has no switch of its own for it (owner rule of 2026-12-15, CONTRIBUTING.md "The DFX feature configuration model").
// Within it a Lightning invoice, LNURL or Lightning address needs Lightning and a Spark address needs Spark
// (sparkNetworkFor, sparkReceiveMethods).
export function sparkOn(config: SparkSessionConfig | undefined): boolean {
  return (
    config?.families.spark === true &&
    (isWalletNetworkEnabled(config as WalletConfig, 'Spark') ||
      isWalletNetworkEnabled(config as WalletConfig, 'Lightning'))
  );
}

// The network a destination of the Spark family is paid on: a Spark address on Spark, a Lightning invoice, LNURL-pay or
// Lightning address on Lightning. The same holds for an unfinished send wallet-api lists, by the kind it stored.
export function sparkNetworkFor(destination: { kind: WalletDestination['kind'] | string }): 'Spark' | 'Lightning' {
  return destination.kind === 'sparkAddress' ? 'Spark' : 'Lightning';
}

// `unavailable`: the session could not be built or started on this device (for example a network wallet-api names
// that this environment does not allow, or the signer module that did not load). `lookups`: wallet-api's LNURL lookup
// of scan to pay with the session of the open wallet (passkey-spark-lookup.tsx). `deviceLnurl`: the device's own requests
// of a third-party Lightning address or LNURL-pay (passkey-spark-device-lnurl.tsx, owner decision D2). `confirmation`:
// what confirms a send of this session (sparkConfirmationOf), so the send page names the passkey only where one is asked.
export type PasskeySpark =
  | { status: 'unavailable' }
  | {
      status: 'open';
      wallet: SparkWalletInterface;
      lookups?: SparkLookups;
      deviceLnurl?: SparkLnurlDevice;
      confirmation: SparkConfirmation;
    };

// What confirms a Lightning send of the open wallet, as sparkSession of wallet-client.ts builds its gate: an e-mail
// session has no passkey and confirms with its wallet password (`password`), every other session with its passkey. An
// e-mail account never reads passkey wording (owner decision of 2026-12-15, CONTRIBUTING.md).
export type SparkConfirmation = 'passkey' | 'password';

export function sparkConfirmationOf(open: Pick<OpenPasskey, 'email'>): SparkConfirmation {
  return open.email ? 'password' : 'passkey';
}

const SparkContext = createContext<PasskeySpark | undefined>(undefined);

// The Spark wallet of the open passkey; undefined while Spark is off, so nothing of it renders.
export function usePasskeySpark(): PasskeySpark | undefined {
  return useContext(SparkContext);
}

export const SPARK_CONNECTING = 'Connecting to Lightning…';
export const SPARK_PAUSED = 'Lightning is paused while this page is in the background or offline.';
export const SPARK_RETRYING = 'Lightning is not reachable right now. Trying again…';
export const SPARK_UNAVAILABLE = 'Lightning could not be started for this wallet.';
export const SPARK_BALANCE_FAILED = 'The Lightning balance could not be updated.';
export const SPARK_UPDATED = 'Updated {{time}}';

// The reasons the session names when it stopped for good (`stopReason` of the package), in the words of the wallet.
// Every reason without a sentence of its own shows SPARK_UNAVAILABLE.
export const SPARK_STOP_TEXTS: Partial<Record<SparkWalletStopReason, string>> = {
  disabled: 'Lightning is switched off.',
  'family-disabled': 'Lightning is switched off.',
  locked: 'The wallet is locked. Open it again to use Lightning.',
  unauthorized: 'Your wallet session has ended. Open the wallet again to use Lightning.',
  'identity-in-use': 'Lightning of this wallet is open in another account. Close it there first.',
};

// What the wallet says about the session instead of the balance; undefined while it runs.
export function sparkStatusText(spark: PasskeySpark): string | undefined {
  if (spark.status === 'unavailable') return SPARK_UNAVAILABLE;
  const { status, stopReason } = spark.wallet.session;
  if (status === 'running') return undefined;
  if (status === 'stopped') return (stopReason && SPARK_STOP_TEXTS[stopReason]) ?? SPARK_UNAVAILABLE;
  if (status === 'paused') return SPARK_PAUSED;
  if (status === 'retrying') return SPARK_RETRYING;
  return SPARK_CONNECTING;
}

type UnlockedPasskey = OpenPasskey & { keys: KeyRing };

// The destination check of the send page while Lightning is on: it runs through the Spark wallet of the scope
// (`checkDestination` of useSparkWallet, POST /v1/wallet/destination), so the answer is the one the wallet pays with
// `sendDestination()`. The promise answers what the wallet reports for the text; a newer check takes its place.
export type SparkDestinationCheck = (input: string) => Promise<WalletDestination>;
export type SparkDestinationCheckRef = MutableRefObject<SparkDestinationCheck | undefined>;

interface WaitingCheck {
  input: string;
  resolve: (destination: WalletDestination) => void;
  reject: (failure: unknown) => void;
}

// What one refresh() of the package reads together; each part names the failure of its last load in `errorCode`.
const LOADED_PARTS = ['balance', 'payments', 'sends'] as const;
type LoadedPart = (typeof LOADED_PARTS)[number];

// The load a live event starts is a background load: when it fails, the screens keep what they show and name no failure
// (CONTRIBUTING.md, `walletLiveUpdates`). The package keeps the values and names the code whoever asked, so `shown()`
// leaves out the code of a load marked with `start()`. A failure that already shows stays, and the failure of any other
// load (the 15 s timer, Try again, Show more) shows as before. A load that overtakes a marked one takes the mark away, as
// the package drops the answer of the overtaken one.
// The package names a failed decline in `sends` as well, and the next read of the list clears it. After a decline
// (`declined()`) a live load leaves that failure standing, so the visitor reads it until another load succeeds, as
// without live events.
function quietLiveLoads(): {
  start: () => void;
  declined: () => void;
  shown: (wallet: SparkWalletInterface) => SparkWalletInterface;
} {
  const seen = new Map<LoadedPart, { errorCode?: string }>();
  const quiet = new Set<LoadedPart>();
  let live = false;
  let declined = false;
  let kept: string | undefined;
  // The marked load is under way: the next one that starts overtakes it.
  let reading = false;
  return {
    declined: () => {
      declined = true;
    },
    start: () => {
      live = true;
      reading = false;
    },
    shown: (wallet) => {
      let ended = false;
      for (const name of LOADED_PARTS) {
        const part = wallet[name];
        const before = seen.get(name);
        // The same object: nothing of this part changed since the last look.
        if (part === before) continue;
        seen.set(name, part);
        if (part.loading) {
          // Every load reads the unfinished payments, so they count the loads.
          if (name === 'sends') {
            if (reading) live = false;
            reading = live;
            // A load that starts without a failure on show has none of a decline to keep: that decline went through.
            if (part.errorCode === undefined) declined = false;
          }
          continue;
        }
        ended = true;
        const shownCode = quiet.has(name) ? undefined : before?.errorCode;
        if (name === 'sends') {
          if (live) kept = kept ?? (declined ? shownCode : undefined);
          else {
            kept = undefined;
            if (part.errorCode === undefined) declined = false;
          }
        }
        if (live && part.errorCode !== undefined && shownCode === undefined) quiet.add(name);
        else quiet.delete(name);
      }
      if (ended) live = false;
      if (quiet.size === 0 && kept === undefined) return wallet;
      const calm = { ...wallet };
      quiet.forEach((name) => Object.assign(calm, { [name]: { ...wallet[name], errorCode: undefined } }));
      if (kept !== undefined) calm.sends = { ...wallet.sends, errorCode: kept };
      return calm;
    },
  };
}

// Opens the Spark session of the unlocked wallet and closes it when the wallet locks, signs out or the desk unmounts
// (each of them unmounts this component). It renders nothing; the state goes to the scope below.
function SparkLink({
  open,
  sparkNetwork,
  onChange,
  checkRef,
}: {
  open: UnlockedPasskey;
  sparkNetwork: unknown;
  onChange: (spark: PasskeySpark | undefined) => void;
  checkRef?: SparkDestinationCheckRef;
}): null {
  const [session, setSession] = useState<SparkWalletSession>();
  // The device's own requests of scan to pay for a third-party server (owner decision D2), for the same config.
  const [deviceLnurl, setDeviceLnurl] = useState<SparkLnurlDevice>();
  const [unavailable, setUnavailable] = useState(false);
  // The session of the wallet: a new token, account or key ring builds a new device session (with the passkey
  // confirmation of its sends, see sparkSession of wallet-client.ts).
  const { token, accountId, keys } = open;

  useEffect(() => {
    const shown = handbookSession();
    if (shown) {
      setSession(shown);
      // Only where the handbook session is shown (never in a production build): its scripted requests of the device.
      setDeviceLnurl(window.__dfxHandbookSparkLnurl);
      return undefined;
    }
    let current = true;
    const fail = (): void => {
      if (current) setUnavailable(true);
    };
    let device: ReturnType<ReturnType<typeof createWalletClient>['sparkSession']>;
    try {
      const client = createWalletClient();
      const config = { families: { spark: true }, sparkNetwork };
      device = client.sparkSession(open, config);
      setDeviceLnurl(client.sparkLnurl(config));
    } catch {
      fail();
      return undefined;
    }
    setSession(device);
    device.connect(keys).catch(fail);
    return () => {
      current = false;
      setSession(undefined);
      setDeviceLnurl(undefined);
      setUnavailable(false);
      device.disconnect().catch(() => undefined);
    };
  }, [token, accountId, keys, sparkNetwork]);

  const wallet = useSparkWallet(session, {
    sessionToken: token,
    // The blockchain id of the wallet's Bitcoin routes, for the destination check.
    blockchain: bitcoinBlockchain(open.bitcoinNetwork),
  });

  // The send page's destination check through this wallet: the answer arrives as the wallet's `destination` state.
  const waiting = useRef<WaitingCheck | undefined>(undefined);
  const { checkDestination, destination } = wallet;
  useEffect(() => {
    if (!checkRef) return undefined;
    checkRef.current = (input) =>
      new Promise<WalletDestination>((resolve, reject) => {
        waiting.current = { input, resolve, reject };
        void checkDestination(input);
      });
    return () => {
      checkRef.current = undefined;
    };
  }, [checkRef, checkDestination]);
  useEffect(() => {
    const asked = waiting.current;
    if (!asked || destination.status === 'idle' || destination.status === 'checking') return;
    if (destination.input !== asked.input) return;
    waiting.current = undefined;
    // A failure carries wallet-api's sentence for the user where it sent one, never an error of this device.
    if (destination.status === 'ready') asked.resolve(destination.destination);
    else asked.reject(destination);
  }, [destination]);

  // The lookup routes of scan to pay, with the session of this wallet (GET and POST /v1/wallet/lnurl/lookups).
  const { createLnurlLookup, getLnurlLookup, renewLnurlLookup } = useWalletApi(token);
  const confirmation = sparkConfirmationOf(open);

  const [liveLoads] = useState(quietLiveLoads);
  // The package ignores loadMorePayments() while it reads the list. "Show more" is kept until that read ended (the
  // effect of the live events below) and shows as loading meanwhile, so a live event costs the visitor no click.
  const [moreAsked, setMoreAsked] = useState(false);
  // A decline reads the list again and then names its own failure: live events wait until none is under way.
  const [declines, setDeclines] = useState(0);
  const withActions = (shown: SparkWalletInterface): SparkWalletInterface => ({
    ...shown,
    ...(moreAsked ? { payments: { ...shown.payments, loadingMore: true } } : {}),
    loadMorePayments: async () => setMoreAsked(true),
    declineOpenSend: (sendId) => {
      setDeclines((count) => count + 1);
      return wallet.declineOpenSend(sendId).finally(() => {
        liveLoads.declined();
        setDeclines((count) => count - 1);
      });
    },
  });
  useEffect(() => {
    onChange(
      unavailable
        ? { status: 'unavailable' }
        : {
            status: 'open',
            wallet: withActions(liveLoads.shown(wallet)),
            lookups: { createLnurlLookup, getLnurlLookup, renewLnurlLookup },
            ...(deviceLnurl ? { deviceLnurl } : {}),
            confirmation,
          },
    );
  }, [wallet, moreAsked, unavailable, createLnurlLookup, getLnurlLookup, renewLnurlLookup, deviceLnurl, confirmation]);
  useEffect(() => () => onChange(undefined), []);

  // A live event of wallet-api (passkey-live.ts) reads balance, payments and sends again together with the desk; the
  // wallet's own timer (15 s) stays the fallback, and what is shown stays until the answer is in. Only while the session
  // runs, as that timer: a session that runs again reads by itself, so an event it missed is not kept for later, also
  // when a read is still under way. After the effect that shows the wallet, so an answer that came with the event is not
  // taken for the answer of this load. refresh() drops the answer of every load under way, so events that arrive during a
  // load are read together, once it ended; a page "Show more" asked for meanwhile goes first.
  const live = useLiveVersion();
  const liveSeen = useRef(live);
  const running = wallet.session.status === 'running';
  useEffect(() => {
    if (!running) liveSeen.current = live;
    if (!moreAsked && liveSeen.current === live) return;
    if (wallet.payments.loading || wallet.payments.loadingMore) return;
    if (moreAsked) {
      setMoreAsked(false);
      void wallet.loadMorePayments();
      return;
    }
    if (declines > 0) return;
    liveSeen.current = live;
    liveLoads.start();
    void wallet.refresh();
  }, [live, wallet.payments, moreAsked, running, declines]);

  return null;
}

// Wraps the desk. With wallet-api's spark family off (or its config not there yet) or a wallet without keys it only
// renders its children: no session is built, no Spark request is sent and the signer module is not loaded.
export function PasskeySparkScope({
  open,
  config,
  checkRef,
  children,
}: {
  open: OpenPasskey;
  config?: SparkSessionConfig;
  // Receives the destination check of the Spark wallet while Lightning is on; undefined otherwise.
  checkRef?: SparkDestinationCheckRef;
  children: ReactNode;
}): JSX.Element {
  const [spark, setSpark] = useState<PasskeySpark>();
  const on = sparkOn(config) && open.keys !== undefined;
  return (
    <SparkContext.Provider value={on ? spark : undefined}>
      {on ? (
        <SparkLink
          open={open as UnlockedPasskey}
          sparkNetwork={config?.sparkNetwork}
          onChange={setSpark}
          checkRef={checkRef}
        />
      ) : null}
      {children}
    </SparkContext.Provider>
  );
}

const NO_BALANCE: Pick<SparkWalletInterface['balance'], 'sats' | 'fiat' | 'syncedAt' | 'errorCode'> = {
  sats: null,
  fiat: null,
  syncedAt: null,
};

export const SPARK_FIAT_STALE = 'Not every price is current.';

// The value of the Lightning balance in the display currency, as wallet-api names it (a decimal string, shown as it
// is), with its `stale` mark; undefined while wallet-api names no value at all or none for that currency.
export function sparkFiat(
  fiat: SparkWalletInterface['balance']['fiat'],
  currency: WalletCurrency,
): { value: string; stale: boolean } | undefined {
  if (!fiat) return undefined;
  const value = fiat[fiatKey(currency)];
  return value === null ? undefined : { value, stale: fiat.stale };
}

// wallet-api's codes of a wallet whose incoming transfer is too large to claim.
export function sparkClaimBlocked(code: unknown): boolean {
  return code === 'claim-leaf-limit' || code === 'claim-answer-too-large';
}

// The sentence for wallet-api's code of a wallet whose incoming transfer waits: too large to claim, or not claimed yet
// because the sync service had no leaf data to hand the device (`claim-sign-context`, the package's answer
// `sparkStateSignError`; the next sync that claims clears it). Undefined for every other code.
export function sparkClaimText(code: unknown): string | undefined {
  if (sparkClaimBlocked(code)) return PASSKEY_ERROR_CLAIM_TOO_LARGE;
  const errorCode = typeof code === 'string' ? code : null;
  return sparkStateSignError({ wallet: { errorCode } }) === undefined ? undefined : PASSKEY_ERROR_CLAIM_PENDING;
}

// wallet-api's word that an incoming payment waits, and why (`wallet.errorCode`).
function claimTextOf(spark: PasskeySpark): string | undefined {
  return spark.status === 'open' ? sparkClaimText(spark.wallet.balance.walletErrorCode) : undefined;
}

function SparkClaimAlert({ text }: { text: string }): JSX.Element {
  return (
    <p role="alert" className="mt-2 text-sm leading-[1.43] text-dfxRedBlue-400" data-testid="passkey-spark-claim">
      {text}
    </p>
  );
}

// Lightning on the home page beside the asset list, whose asset BTC includes its balance (owner's rule: a balance is
// listed by asset, never by blockchain): no balance, only what the visitor has to know about the session or an incoming
// payment. A session that starts, or pauses while the page is in the background or offline, needs no word here.
export function PasskeySparkNotice(): JSX.Element | null {
  const { translate } = useSettingsContext();
  const spark = usePasskeySpark();
  if (!spark) return null;
  const t = (key: string) => translate('screens/home', key);
  const session = sparkStatusText(spark);
  const status = session === SPARK_CONNECTING || session === SPARK_PAUSED ? undefined : session;
  const claimText = claimTextOf(spark);
  if (status === undefined && claimText === undefined) return null;
  return (
    <section className="mt-6" aria-label={t('Lightning (Spark)')} data-testid="passkey-spark-notice">
      {status !== undefined ? (
        <div className="rounded-[16px] bg-dfxGray-300 px-4 py-3">
          <b className="font-semibold">{t('Lightning (Spark)')}</b>
          <p className="text-sm leading-[1.43] text-dfxBlue-400" role="status">
            {t(status)}
          </p>
        </div>
      ) : null}
      {claimText !== undefined ? <SparkClaimAlert text={t(claimText)} /> : null}
    </section>
  );
}

// The Lightning balance as wallet-api has it, on Receive and on a home page without the asset list, with how fresh it
// is there (`syncedAt`), or what the session says instead. Its value in the wallet's display currency is the one
// wallet-api computed (`balance.fiat` of the package, passed through): the row shows it while wallet-api names one for
// that currency and nothing otherwise; the app prices nothing itself. `stale` is wallet-api's word that at least one of
// its three prices is missing.
export function PasskeySparkBalance({ currency }: { currency: WalletCurrency }): JSX.Element | null {
  const { translate, locale } = useSettingsContext();
  const spark = usePasskeySpark();
  if (!spark) return null;
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const status = sparkStatusText(spark);
  // The last balance the screen read stays beside a session that paused or stopped.
  const balance = spark.status === 'open' ? spark.wallet.balance : NO_BALANCE;
  const fiat = sparkFiat(balance.fiat, currency);
  const claimText = claimTextOf(spark);
  let detail: string;
  if (status !== undefined) detail = t(status);
  else if (balance.errorCode !== undefined) detail = t(SPARK_BALANCE_FAILED);
  else if (balance.syncedAt !== null) {
    detail = t(SPARK_UPDATED, { time: new Date(balance.syncedAt).toLocaleString(locale) });
  } else detail = t('Syncing…');
  return (
    <section className="mt-6" aria-label={t('Lightning (Spark)')} data-testid="passkey-spark-balance">
      <div className="flex min-h-[60px] items-center justify-between gap-2 overflow-hidden rounded-[16px] bg-dfxGray-300 px-4 py-3">
        <div className="min-w-0">
          <b className="font-semibold">{t('Lightning (Spark)')}</b>
          <p className="text-sm leading-[1.43] text-dfxBlue-400" role="status">
            {detail}
          </p>
        </div>
        {balance.sats !== null ? (
          <div className="shrink-0 text-right">
            <div data-testid="passkey-spark-sats">
              {balance.sats} {t('sats')}
            </div>
            {fiat ? (
              <div className="text-sm leading-[1.43] text-dfxBlue-400" data-testid="passkey-spark-fiat">
                {currencySymbol(currency)} {fiat.value}
              </div>
            ) : null}
            {fiat?.stale ? (
              <div className="text-sm leading-[1.43] text-dfxBlue-400" data-testid="passkey-spark-fiat-stale">
                {t(SPARK_FIAT_STALE)}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      {claimText !== undefined ? <SparkClaimAlert text={t(claimText)} /> : null}
    </section>
  );
}
