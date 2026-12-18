import { sparkStateSignError } from '@dfx.swiss/core';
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
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import { bitcoinBlockchain } from './passkey-bitcoin';
import { PASSKEY_ERROR_CLAIM_PENDING, PASSKEY_ERROR_CLAIM_TOO_LARGE } from './passkey-error-text';
import { currencySymbol, fiatKey, type WalletCurrency } from './passkey-price';
import type { OpenPasskey } from './passkey-session';
import type { SparkLnurlDevice } from './passkey-spark-device-lnurl';
import type { SparkLookups } from './passkey-spark-lookup';
import { createWalletClient, type SparkSessionConfig } from './wallet-client';

// Spark (Lightning) in the passkey wallet, behind the switch walletSpark and only while GET /v1/wallet/config has the
// spark family on. The device only signs: the session, the balance and every receive go through wallet-api
// (/v1/wallet/spark/*), in the protocol of SparkDeviceSession (@dfx.swiss/wallet) and useSparkWallet
// (@dfx.swiss/react). This file opens the session of the unlocked wallet, closes it again and shows what the package
// reports; it decides nothing about a payment and computes no amount.

declare global {
  interface Window {
    // Handbook and visual gate only (never in a production build): a Spark session of the shape the package's hook
    // takes, shown instead of the device's own. It cannot switch Spark on: the switch walletSpark and the spark family
    // of wallet-api's config still decide whether anything of Spark renders.
    __dfxHandbookSpark?: SparkWalletSession;
    // The same for the device's own requests of scan to pay (owner decision D2): scripted answers, never a request.
    __dfxHandbookSparkLnurl?: SparkLnurlDevice;
  }
}

function handbookSession(): SparkWalletSession | undefined {
  return process.env.NODE_ENV !== 'production' ? window.__dfxHandbookSpark : undefined;
}

// Spark is on only when both say so: the app's switch and wallet-api's config.
export function sparkOn(config: SparkSessionConfig | undefined): boolean {
  return FeatureFlags.walletSpark && config?.families.spark === true;
}

// `unavailable`: the session could not be built or started on this device (for example a network wallet-api names
// that this environment does not allow, or the signer module that did not load). `lookups`: wallet-api's LNURL lookup
// of scan to pay with the session of the open wallet (passkey-spark-lookup.tsx). `deviceLnurl`: the device's own requests
// of a third-party Lightning address or LNURL-pay (passkey-spark-device-lnurl.tsx, owner decision D2).
export type PasskeySpark =
  | { status: 'unavailable' }
  | { status: 'open'; wallet: SparkWalletInterface; lookups?: SparkLookups; deviceLnurl?: SparkLnurlDevice };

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

// The SSP of a local Spark network as wallet-api's config names it (`sparkLocalSsp: { identityPublicKey }`, only from
// a wallet-api that runs locally on Spark regtest), as a value the session effect can compare: the desk reads the
// config again and again, and an equal answer must not open a new session. Undefined without the field: the session
// is then built exactly as before. A field without a text as its key is handed on as null, which the package refuses
// like every key it does not accept; nothing is checked or decided here.
export function sparkLocalSspKey(named: unknown): string | null | undefined {
  if (named === undefined) return undefined;
  const key =
    typeof named === 'object' && named !== null ? (named as { identityPublicKey?: unknown }).identityPublicKey : null;
  return typeof key === 'string' ? key : null;
}

// The Spark operators of a local Spark network as wallet-api's config names them (`sparkLocalOperators: { threshold,
// operators: [{ id, identifier, identityPublicKey }] }`, only from a wallet-api that runs locally on Spark regtest), as
// a value the session effect can compare: the field as JSON text, so an equal answer of the config opens no new
// session. Undefined without the field: the session is then built exactly as before. Nothing is read, checked or
// decided here; the package takes or refuses the set (`sparkLocalOperatorsOf`).
export function sparkLocalOperatorsKey(named: unknown): string | undefined {
  return named === undefined ? undefined : JSON.stringify(named);
}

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

// Opens the Spark session of the unlocked wallet and closes it when the wallet locks, signs out or the desk unmounts
// (each of them unmounts this component). It renders nothing; the state goes to the scope below.
function SparkLink({
  open,
  sparkNetwork,
  sparkLocalSspKey,
  sparkLocalOperatorsKey,
  onChange,
  checkRef,
}: {
  open: UnlockedPasskey;
  sparkNetwork: unknown;
  // See sparkLocalSspKey(): a value React compares, so an equal answer of the config opens no new session.
  sparkLocalSspKey: string | null | undefined;
  // See sparkLocalOperatorsKey(): the field of the config as JSON text, for the same reason.
  sparkLocalOperatorsKey: string | undefined;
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
      const config = {
        families: { spark: true },
        sparkNetwork,
        ...(sparkLocalSspKey === undefined ? {} : { sparkLocalSsp: { identityPublicKey: sparkLocalSspKey } }),
        ...(sparkLocalOperatorsKey === undefined ? {} : { sparkLocalOperators: JSON.parse(sparkLocalOperatorsKey) }),
      };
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
  }, [token, accountId, keys, sparkNetwork, sparkLocalSspKey, sparkLocalOperatorsKey]);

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

  useEffect(() => {
    onChange(
      unavailable
        ? { status: 'unavailable' }
        : {
            status: 'open',
            wallet,
            lookups: { createLnurlLookup, getLnurlLookup, renewLnurlLookup },
            ...(deviceLnurl ? { deviceLnurl } : {}),
          },
    );
  }, [wallet, unavailable, createLnurlLookup, getLnurlLookup, renewLnurlLookup, deviceLnurl]);
  useEffect(() => () => onChange(undefined), []);

  return null;
}

// Wraps the desk. With the switch off, the family off or a wallet without keys it only renders its children: no
// session is built, no Spark request is sent and the signer module is not loaded.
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
          sparkLocalSspKey={sparkLocalSspKey(config?.sparkLocalSsp)}
          sparkLocalOperatorsKey={sparkLocalOperatorsKey(config?.sparkLocalOperators)}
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

// The Lightning balance as wallet-api holds it, with how fresh it is there (`syncedAt`), or what the session says
// instead. Its value in the wallet's display currency is the one wallet-api computed (`balance.fiat` of the package,
// passed through): the row shows it while wallet-api names one for that currency and nothing otherwise; the app
// prices nothing itself. `stale` is wallet-api's word that at least one of its three prices is missing.
export function PasskeySparkBalance({ currency }: { currency: WalletCurrency }): JSX.Element | null {
  const { translate, locale } = useSettingsContext();
  const spark = usePasskeySpark();
  if (!spark) return null;
  const t = (key: string, values?: Record<string, string>) => translate('screens/home', key, values);
  const status = sparkStatusText(spark);
  // The last balance the screen read stays beside a session that paused or stopped.
  const balance = spark.status === 'open' ? spark.wallet.balance : NO_BALANCE;
  const fiat = sparkFiat(balance.fiat, currency);
  // wallet-api's word that an incoming payment waits, and why (`wallet.errorCode`).
  const claimText = spark.status === 'open' ? sparkClaimText(spark.wallet.balance.walletErrorCode) : undefined;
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
      {claimText !== undefined ? (
        <p role="alert" className="mt-2 text-sm leading-[1.43] text-dfxRedBlue-400" data-testid="passkey-spark-claim">
          {t(claimText)}
        </p>
      ) : null}
    </section>
  );
}
