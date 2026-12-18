import { useEffect, useRef, useState, type JSX } from 'react';
import { useClipboard } from '../../../hooks/clipboard.hook';
import {
  openWaystoneLiveWallet,
  waystoneKeyTypes,
  waystoneLiveApiAvailable,
  type WaystoneKeyType,
  type WaystoneLiveAccount,
  type WaystoneLiveAddress,
  type WaystoneLiveErrorCode,
  type WaystoneLiveSession,
} from '../../../util/waystone-experiment';
import type { OpenPasskey } from './passkey-session';
import { loadedWalletConfig } from './passkey-wallet-features';

// The live Waystone wallet of /wallet/waystone (contract v2 of DFXswiss/packages#376 and DFXswiss/wallet-api#210): a P2MR
// test wallet whose keys the package makes for one session and key type and keeps in this tab's memory only. It sends
// through wallet-api, which hands the payment to its node; in the isolated mode it gets test coins from wallet-api's
// faucet. Its keys are wiped (`dispose`) when the page is left, the session changes or another key type is chosen. The
// account is read again every few seconds while the page is visible. Nothing of it touches the wallet's own keys, so a
// session opened with a passkey with PRF, a password or an e-mail address uses it alike.
//
// Naming (owner decision of 2026-12-18): the section is the neutral "Waystone wallet" until wallet-api's account answer
// names the shared mode; only then does it name the official public test network of waystone.info. The isolated mode is
// a local test network. No visible text names the technical network (regtest); the address format (bcrt1z…) stays.

export type Translate = (key: string, params?: Record<string, string>) => string;

export const WAYSTONE_KEY_TYPE_TEXT: Record<WaystoneKeyType, string> = {
  secp521r1: 'secp521r1 only',
  'secp256k1+secp521r1': 'Hybrid: secp256k1 and secp521r1',
};

// The label of a key type: translated for the two the contract names, the package's name for any other.
export function keyTypeLabel(keyType: string, t: Translate): string {
  return Object.hasOwn(WAYSTONE_KEY_TYPE_TEXT, keyType)
    ? t(WAYSTONE_KEY_TYPE_TEXT[keyType as WaystoneKeyType])
    : keyType;
}

export const WAYSTONE_LIVE_TITLE = 'Waystone wallet';

/** The label of the section: an experiment, and its coins have no value. */
export const WAYSTONE_LIVE_LABEL = 'EXPERIMENTAL – no value';

/** The name of the network by mode; without a known mode (loading, missing, unknown) none. */
export const WAYSTONE_NETWORK_NAME: Record<WaystoneLiveMode, string> = {
  shared: 'Official public test network of waystone.info',
  isolated: 'Local test network',
};

// wallet-api names an explorer on this machine (http://127.0.0.1:<port>/) in the isolated mode, or, in the shared mode
// of DEV, the explorer of the official public test network of waystone.info (exactly https://waystone.info/); the page
// links nothing else (waystoneExplorer).
const EXPLORER_URL = /^http:\/\/127\.0\.0\.1:\d{1,5}\/$/;
const WAYSTONE_EXPLORER_URL = 'https://waystone.info/';

/** In the shared mode (DEV on the public test network of waystone.info) there is no faucet. */
export const WAYSTONE_LIVE_OPERATOR_COINS =
  'Test coins on this network come only from its operator. There is no public faucet.';

/**
 * The introduction by mode: the shared mode is the official public test network of waystone.info, the isolated mode a
 * local test network of this environment, and without a known mode the text names no network.
 */
export const WAYSTONE_LIVE_INTRO =
  "A P2MR test wallet. Its keys stay in this tab's memory and are wiped when you leave the page. Its test coins have no value.";
export const WAYSTONE_LIVE_INTRO_ISOLATED =
  "A P2MR test wallet on a local test network of this environment. Its keys stay in this tab's memory and are wiped when you leave the page. Its test coins have no value.";
export const WAYSTONE_LIVE_INTRO_SHARED =
  "A P2MR test wallet on the official public test network of waystone.info. Its keys stay in this tab's memory and are wiped when you leave the page. Its test coins have no value.";

const INTRO_BY_MODE: Record<WaystoneLiveMode, string> = {
  shared: WAYSTONE_LIVE_INTRO_SHARED,
  isolated: WAYSTONE_LIVE_INTRO_ISOLATED,
};

/** Where the account answer names no mode this page knows: no faucet either. */
export const WAYSTONE_LIVE_NO_FAUCET = 'The faucet is not available here.';

/**
 * The mode of the live path as wallet-api's account answer names it (`mode`, DFXswiss/wallet-api#211): `isolated`, the
 * regtest node of this environment with its faucet; `shared`, the official public test network of waystone.info (DEV)
 * without a faucet. Any other or a missing value is no mode. The installed types of @dfx.swiss/core do not name the
 * field yet, so it is read from the answer as it is.
 */
export type WaystoneLiveMode = 'isolated' | 'shared';

export function waystoneLiveMode(account: WaystoneLiveAccount | undefined): WaystoneLiveMode | undefined {
  const mode: unknown = (account as { mode?: unknown } | undefined)?.mode;
  return mode === 'isolated' || mode === 'shared' ? mode : undefined;
}

/**
 * The faucet is offered only in the isolated mode and only where the answer says so (`faucet.available` exactly true,
 * DFXswiss/wallet-api#211, in both modes); anything else means no faucet (fail closed).
 */
export function waystoneFaucetAvailable(account: WaystoneLiveAccount | undefined): boolean {
  const faucet: unknown = account?.faucet;
  return (
    waystoneLiveMode(account) === 'isolated' &&
    typeof faucet === 'object' &&
    faucet !== null &&
    (faucet as { available?: unknown }).available === true
  );
}

/**
 * The explorer the page links, by mode: in the shared mode only exactly https://waystone.info/, in the isolated mode only
 * http://127.0.0.1:<port>/; without a known mode none.
 */
export function waystoneExplorer(account: WaystoneLiveAccount | undefined): string | undefined {
  const url = account?.explorerUrl;
  if (!url) return undefined;
  const mode = waystoneLiveMode(account);
  if (mode === 'shared') return url === WAYSTONE_EXPLORER_URL ? url : undefined;
  if (mode === 'isolated') return EXPLORER_URL.test(url) ? url : undefined;
  return undefined;
}

/** How often the account is read while the page is visible. */
export const WAYSTONE_LIVE_POLL_MS = 5_000;

/** The smallest amount the package sends (contract v2). */
export const WAYSTONE_LIVE_MIN_SATS = 1_000;

// A regtest P2MR address as the form checks it before the package decodes it: the prefix bcrt1z and bech32 characters.
const DESTINATION = /^bcrt1z[02-9ac-hj-np-z]{8,}$/;

export const WAYSTONE_LIVE_ERROR_TEXT: Record<WaystoneLiveErrorCode | 'unavailable-in-app', string> = {
  'waystone-feature-disabled': 'The experiment is switched off. Nothing was run.',
  'waystone-regtest-unavailable': 'This environment has no test network, so the Waystone wallet cannot run here.',
  'waystone-node-unavailable': 'The test network cannot be reached right now. Nothing was sent.',
  'waystone-faucet-limited': 'The faucet limit is reached for now.',
  'waystone-live-address-mismatch':
    'The DFX server registered another address than this device made, so the test wallet stopped.',
  'waystone-live-no-address': 'The test address is not registered yet. Please wait a moment and try again.',
  'waystone-live-destination-invalid': 'This is no P2MR test address (bcrt1z…).',
  'waystone-live-amount-invalid': 'The amount must be a whole number of at least 1000 sats.',
  'waystone-live-insufficient-funds': 'The balance is too low for this amount and the fee.',
  'waystone-live-utxo-locked': 'Coins of this test wallet are held by another payment. Please try again shortly.',
  'waystone-live-prepare-expired': 'The prepared payment expired. Please send it again.',
  'waystone-live-prepare-used': 'This payment was already sent once. Nothing was sent again.',
  'waystone-live-submit-refused': 'The DFX server refused the signed payment. Nothing was sent.',
  'waystone-live-prepare-mismatch':
    'The payment the DFX server prepared did not match your input, so nothing was signed.',
  'waystone-live-disposed': 'The test wallet was closed. Please open the page again.',
  'waystone-request-failed': 'The DFX server did not answer the test wallet. Please try again in a moment.',
  'unavailable-in-app': 'The Waystone wallet is not available in this version of the app.',
  failed: 'The Waystone wallet failed. Nothing was sent.',
};

const PAYMENT_STATUS_TEXT: Record<string, string> = {
  queued: 'Queued',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
  paid: 'Paid',
  failed: 'Failed',
};

const IN_BLOCK_TEXT: Record<string, string> = {
  confirmed: 'Confirmed in block {{height}}',
  paid: 'Paid in block {{height}}',
};

// Refusals no retry can change: the switch is off, there is no test network, the wallet was wiped, or wallet-api holds
// another address than the keys of this tab. The test wallet stops: its keys are wiped once, nothing is read or sent.
export const WAYSTONE_LIVE_STOPPING_CODES: ReadonlySet<WaystoneLiveErrorCode> = new Set<WaystoneLiveErrorCode>([
  'waystone-feature-disabled',
  'waystone-regtest-unavailable',
  'waystone-live-disposed',
  'waystone-live-address-mismatch',
]);
const STOPPING_CODES = WAYSTONE_LIVE_STOPPING_CODES;

// A txid or block hash as an explorer path takes it: 64 hexadecimal characters, nothing else.
const HASH = /^[0-9a-f]{64}$/i;

type Notice =
  | { kind: 'status'; text: string }
  | { kind: 'error'; code: WaystoneLiveErrorCode; retryAfter?: number; source: 'read' | 'action' }
  | undefined;

interface LiveRow {
  id: string;
  status: string;
  txid: string | null;
  blockHash: string | null;
  height: number | null;
  reason: string | null;
}

const button =
  'min-h-[52px] rounded-[12px] px-4 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
const secondary =
  'min-h-11 rounded-[12px] border border-dfxGray-500 bg-white px-4 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:text-dfxGray-800';
const note = 'mt-4 rounded-[16px] bg-dfxGray-300 p-4 text-sm leading-[1.43]';
const label = 'mt-3 block text-sm font-semibold leading-[1.43] text-dfxGray-800';
const mono = 'break-all font-mono text-sm leading-[1.43]';
const field =
  'mt-1 min-h-11 w-full rounded-[12px] border border-dfxGray-500 px-3 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';

function statusText(row: LiveRow, t: Translate): string {
  const inBlock = IN_BLOCK_TEXT[row.status];
  if (inBlock && row.height !== null) return t(inBlock, { height: String(row.height) });
  return PAYMENT_STATUS_TEXT[row.status] ? t(PAYMENT_STATUS_TEXT[row.status]) : row.status;
}

function Row({
  row,
  testId,
  explorer,
  t,
}: {
  row: LiveRow;
  testId: string;
  explorer: string | undefined;
  t: Translate;
}): JSX.Element {
  const bad = row.status === 'rejected' || row.status === 'failed';
  // Only a well-formed hash becomes part of a link; any other text is shown, never linked.
  const txLink = explorer && row.txid && HASH.test(row.txid) ? `${explorer}tx/${row.txid}` : undefined;
  const blockLink =
    explorer && row.blockHash && HASH.test(row.blockHash) ? `${explorer}block/${row.blockHash}` : undefined;
  return (
    <li data-testid={testId} data-id={row.id} data-status={row.status} className="mt-2 rounded-[12px] bg-white p-3">
      <p
        data-testid={`${testId}-status`}
        className={`text-sm font-semibold leading-[1.43] ${bad ? 'text-dfxRedBlue-400' : ''}`}
      >
        {statusText(row, t)}
        {/* A rejection reason is wallet-api's own text, shown as it is. */}
        {row.reason && (
          <span data-testid={`${testId}-reason`} className="block font-normal">
            {row.reason}
          </span>
        )}
      </p>
      {row.txid && (
        <p className="mt-1">
          <span className="sr-only">{t('Transaction ID')}: </span>
          <span data-testid={`${testId}-txid`} className={mono}>
            {row.txid}
          </span>
        </p>
      )}
      {row.blockHash && (
        <p className="mt-1">
          <span className="sr-only">{t('Block hash')}: </span>
          <span data-testid={`${testId}-block-hash`} className={mono}>
            {row.blockHash}
          </span>
        </p>
      )}
      {(txLink || blockLink) && (
        <p className="mt-1 flex flex-wrap gap-x-4 text-sm">
          {txLink && (
            <a
              data-testid={`${testId}-tx-link`}
              className="text-dfxBlue-800 underline"
              href={txLink}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('Transaction in the explorer')}
            </a>
          )}
          {blockLink && (
            <a
              data-testid={`${testId}-block-link`}
              className="text-dfxBlue-800 underline"
              href={blockLink}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('Block in the explorer')}
            </a>
          )}
        </p>
      )}
    </li>
  );
}

interface PasskeyWaystoneLiveProps {
  // The open wallet session; its wallet-api calls carry its token.
  open: OpenPasskey | undefined;
  // The `useWalletApi` client of that session.
  walletApi: unknown;
  t: Translate;
}

export default function PasskeyWaystoneLive({ open, walletApi, t }: PasskeyWaystoneLiveProps): JSX.Element {
  const { copy } = useClipboard();
  const keyTypes = waystoneKeyTypes();
  const [keyType, setKeyType] = useState<string>(keyTypes[0]);
  const [address, setAddress] = useState<WaystoneLiveAddress>();
  const [account, setAccount] = useState<WaystoneLiveAccount>();
  const [nodeDown, setNodeDown] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [destination, setDestination] = useState('');
  const [amount, setAmount] = useState('');
  const [visible, setVisible] = useState(document.visibilityState !== 'hidden');
  // The wallet of the current session and key type; an answer for another one is dropped.
  const live = useRef<WaystoneLiveSession | undefined>(undefined);
  const [session, setSession] = useState<WaystoneLiveSession>();
  // Set when the package or the client lacks the live wallet although the page offered it.
  const [unavailable, setUnavailable] = useState(false);
  // The client changes with every render; the wallet is made from the one of its session.
  const api = useRef(walletApi);
  api.current = walletApi;
  // The wallet whose account read is under way, so no second read of the same wallet starts; another wallet (after a
  // key type or session change) reads on its own.
  const reading = useRef<WaystoneLiveSession | undefined>(undefined);
  // The wallets whose keys were wiped already: dispose runs once per wallet.
  const disposed = useRef(new WeakSet<WaystoneLiveSession>());
  // Set by a refusal no retry can change: the wallet is wiped, nothing is read or sent any more.
  const [stopped, setStopped] = useState(false);
  // The field a refused input belongs to, for aria-invalid.
  const [invalidField, setInvalidField] = useState<'destination' | 'amount'>();
  const token = open?.token;
  const apiAvailable = waystoneLiveApiAvailable(walletApi);

  function disposeOnce(wallet: WaystoneLiveSession): void {
    if (disposed.current.has(wallet)) return;
    disposed.current.add(wallet);
    wallet.dispose();
  }

  // `source` read: the notice of a read, which the next successful read clears; action: of a faucet request or a send,
  // which stays until the next action.
  function showError(
    wallet: WaystoneLiveSession,
    result: { code: WaystoneLiveErrorCode; retryAfter?: number },
    source: 'read' | 'action',
  ): void {
    if (result.code === 'waystone-node-unavailable') setNodeDown(true);
    if (STOPPING_CODES.has(result.code)) {
      setStopped(true);
      disposeOnce(wallet);
    }
    setNotice({ kind: 'error', code: result.code, retryAfter: result.retryAfter, source });
  }

  async function refresh(wallet: WaystoneLiveSession): Promise<void> {
    if (reading.current === wallet) return;
    reading.current = wallet;
    let result: Awaited<ReturnType<WaystoneLiveSession['account']>>;
    try {
      result = await wallet.account();
    } finally {
      if (reading.current === wallet) reading.current = undefined;
    }
    if (live.current !== wallet) return;
    if (result.kind === 'error') return showError(wallet, result, 'read');
    setAccount(result.value);
    setNodeDown(result.value.node.status === 'unavailable');
    setNotice((current) => (current?.kind === 'error' && current.source === 'read' ? undefined : current));
  }

  async function loadAddress(wallet: WaystoneLiveSession): Promise<void> {
    const result = await wallet.address();
    if (live.current !== wallet) return;
    if (result.kind === 'error') return showError(wallet, result, 'read');
    setAddress(result.value);
  }

  // One wallet per session and key type; leaving the page, another session or another key type wipes its keys.
  useEffect(() => {
    if (!token || !apiAvailable) return;
    const wallet = openWaystoneLiveWallet(api.current, keyType, loadedWalletConfig());
    setUnavailable(!wallet);
    if (!wallet) return;
    live.current = wallet;
    setSession(wallet);
    setAddress(undefined);
    setAccount(undefined);
    setNodeDown(false);
    setNotice(undefined);
    setStopped(false);
    setInvalidField(undefined);
    void loadAddress(wallet);
    return () => {
      live.current = undefined;
      setSession(undefined);
      disposeOnce(wallet);
    };
  }, [token, keyType, apiAvailable]);

  // The account is read at once and every few seconds while the page is visible and the address is registered.
  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Not after a refusal that stopped the wallet: its keys are wiped, and nothing is read any more.
  useEffect(() => {
    if (!session || !address || !visible || stopped) return;
    void refresh(session);
    const timer = setInterval(() => void refresh(session), WAYSTONE_LIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [session, address, visible, stopped]);

  async function retry(wallet: WaystoneLiveSession): Promise<void> {
    setNotice(undefined);
    if (!address) return loadAddress(wallet);
    await refresh(wallet);
  }

  async function requestFaucet(wallet: WaystoneLiveSession): Promise<void> {
    setBusy(true);
    setNotice(undefined);
    const result = await wallet.faucet();
    setBusy(false);
    if (live.current !== wallet) return;
    if (result.kind === 'error') return showError(wallet, result, 'action');
    setNotice({ kind: 'status', text: 'The faucet payment is queued.' });
    await refresh(wallet);
  }

  function refuseInput(field: 'destination' | 'amount'): void {
    setInvalidField(field);
    setNotice({
      kind: 'error',
      code: field === 'destination' ? 'waystone-live-destination-invalid' : 'waystone-live-amount-invalid',
      source: 'action',
    });
  }

  async function send(wallet: WaystoneLiveSession): Promise<void> {
    const target = destination.trim();
    if (!DESTINATION.test(target)) return refuseInput('destination');
    const sats = Number(amount.trim());
    if (!/^\d+$/.test(amount.trim()) || sats < WAYSTONE_LIVE_MIN_SATS) return refuseInput('amount');
    setBusy(true);
    setNotice(undefined);
    setInvalidField(undefined);
    const result = await wallet.send({ destination: target, amountSats: sats });
    setBusy(false);
    if (live.current !== wallet) return;
    if (result.kind === 'error') {
      // The package refuses the same inputs the form checks; the field is marked alike.
      if (result.code === 'waystone-live-destination-invalid') setInvalidField('destination');
      if (result.code === 'waystone-live-amount-invalid') setInvalidField('amount');
      return showError(wallet, result, 'action');
    }
    setNotice({ kind: 'status', text: 'The payment is queued.' });
    setDestination('');
    setAmount('');
    await refresh(wallet);
  }

  const explorer = waystoneExplorer(account);
  const disabled = busy || !address || stopped;
  const faucetAvailable = waystoneFaucetAvailable(account);
  // The network is named only from the account answer of the current wallet: before it (loading), after a refusal of
  // its first read and for a mode this page does not know, the section names none.
  const mode = waystoneLiveMode(account);
  const shared = mode === 'shared';

  return (
    <section aria-labelledby="waystone-live-title" data-testid="waystone-live" className="mt-4">
      <h2 id="waystone-live-title" className="text-base font-bold">
        {t(WAYSTONE_LIVE_TITLE)}
      </h2>
      {mode && (
        <p data-testid="waystone-live-network" data-mode={mode} className="mt-1 text-base font-semibold leading-[1.5]">
          {t(WAYSTONE_NETWORK_NAME[mode])}
        </p>
      )}
      <p data-testid="waystone-live-label" className="mt-1 text-sm font-bold leading-[1.43] text-dfxRedBlue-400">
        {t(WAYSTONE_LIVE_LABEL)}
      </p>
      <p data-testid="waystone-live-intro" className="mt-2 text-sm leading-[1.43] text-dfxGray-800">
        {t(mode ? INTRO_BY_MODE[mode] : WAYSTONE_LIVE_INTRO)}
      </p>
      {!open ? (
        <p role="status" className={note}>
          {t('Open your wallet first to use the Waystone wallet.')}
        </p>
      ) : !apiAvailable || unavailable ? (
        <p role="status" className={note}>
          {t(WAYSTONE_LIVE_ERROR_TEXT['unavailable-in-app'])}
        </p>
      ) : !session ? null : (
        <>
          <fieldset data-testid="waystone-live-key-type" className="mt-4" disabled={busy || stopped}>
            <legend className="text-sm font-semibold leading-[1.43]">{t('Key type of the test wallet')}</legend>
            {keyTypes.map((type) => (
              <label key={type} className="mt-2 flex min-h-11 items-center gap-3 text-base">
                <input
                  type="radio"
                  name="waystone-live-key-type"
                  value={type}
                  checked={keyType === type}
                  onChange={() => setKeyType(type)}
                />
                {keyTypeLabel(type, t)}
              </label>
            ))}
          </fieldset>
          {nodeDown && (
            <div data-testid="waystone-live-node-unavailable" className={`${note} text-dfxRedBlue-400`}>
              <p>{t(WAYSTONE_LIVE_ERROR_TEXT['waystone-node-unavailable'])}</p>
              {!stopped && (
                <button
                  data-testid="waystone-live-retry"
                  className={`${secondary} mt-3`}
                  onClick={() => void retry(session)}
                >
                  {t('Try again')}
                </button>
              )}
            </div>
          )}
          <dl>
            <dt className={label}>{t('Your test address')}</dt>
            <dd className="mt-1 flex items-center gap-3">
              <span data-testid="waystone-live-address" className={`${mono} min-w-0 flex-1`}>
                {address ? address.address : t('Registering the test address …')}
              </span>
              <button
                data-testid="waystone-live-copy"
                className={secondary}
                aria-label={t('Copy the test address')}
                disabled={!address}
                onClick={() => copy(address?.address)}
              >
                {t('Copy')}
              </button>
            </dd>
            <dt className={label}>{t('Balance')}</dt>
            <dd data-testid="waystone-live-balance" className="mt-1 text-base font-semibold">
              {account ? t('{{sats}} sats', { sats: String(account.balanceSats) }) : '–'}
            </dd>
          </dl>
          <div aria-live="polite" role="status" className="mt-3 text-sm leading-[1.43]">
            {notice?.kind === 'status' && t(notice.text)}
          </div>
          {notice?.kind === 'error' && notice.code !== 'waystone-node-unavailable' && (
            <p
              id="waystone-live-error"
              role="alert"
              data-testid="waystone-live-error"
              className="mt-3 text-sm leading-[1.43] text-dfxRedBlue-400"
            >
              {t(WAYSTONE_LIVE_ERROR_TEXT[notice.code])}
              {notice.retryAfter !== undefined && (
                <span className="block">
                  {t('Please try again in {{seconds}} seconds.', { seconds: String(notice.retryAfter) })}
                </span>
              )}
              {!address && !stopped && (
                <button
                  data-testid="waystone-live-retry"
                  className={`${secondary} mt-3 block`}
                  onClick={() => void retry(session)}
                >
                  {t('Try again')}
                </button>
              )}
            </p>
          )}
          <h3 className={label}>{t('Faucet')}</h3>
          {/* No faucet button at all unless the answer names the isolated mode and offers the faucet (fail closed). */}
          {faucetAvailable && account ? (
            <>
              <button
                data-testid="waystone-live-faucet"
                className={`${button} mt-2 w-full bg-dfxBlue-800 text-white`}
                disabled={disabled || account.faucet.remaining === 0}
                onClick={() => void requestFaucet(session)}
              >
                {t('Get test coins from the faucet')}
              </button>
              <p data-testid="waystone-live-faucet-remaining" className="mt-2 text-sm leading-[1.43]">
                {t('Faucet payments left: {{remaining}}', { remaining: String(account.faucet.remaining) })}
                {account.faucet.nextAt && (
                  <span className="block">
                    {t('Next faucet payment possible from {{time}}', {
                      time: new Date(account.faucet.nextAt).toLocaleString(),
                    })}
                  </span>
                )}
              </p>
            </>
          ) : (
            account && (
              <p
                data-testid={shared ? 'waystone-live-faucet-operator' : 'waystone-live-faucet-none'}
                className="mt-2 text-sm leading-[1.43]"
              >
                {t(shared ? WAYSTONE_LIVE_OPERATOR_COINS : WAYSTONE_LIVE_NO_FAUCET)}
              </p>
            )
          )}
          {account && account.faucet.requests.length > 0 && (
            <ul aria-label={t('Faucet payments')} className="mt-2">
              {account.faucet.requests.map((request) => (
                <Row key={request.id} row={request} testId="waystone-live-faucet-request" explorer={explorer} t={t} />
              ))}
            </ul>
          )}
          <h3 className={label}>{t('Coins')}</h3>
          {account && account.utxos.length > 0 ? (
            <ul aria-label={t('Coins')} data-testid="waystone-live-utxos" className="mt-1">
              {account.utxos.map((utxo) => (
                <li key={`${utxo.txid}:${utxo.vout}`} className="mt-1 text-sm leading-[1.43]">
                  <span className={mono}>{`${utxo.txid}:${utxo.vout}`}</span>
                  <span className="block">
                    {t('{{sats}} sats, {{confirmations}} confirmations', {
                      sats: String(utxo.amountSats),
                      confirmations: String(utxo.confirmations),
                    })}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm leading-[1.43]">{t('No coins yet.')}</p>
          )}
          <div role="group" aria-labelledby="waystone-live-send-title" className="mt-6">
            <h3 id="waystone-live-send-title" className="text-base font-bold">
              {t('Send test coins')}
            </h3>
            <label htmlFor="waystone-live-destination" className={label}>
              {t('Destination (P2MR test address, bcrt1z…)')}
            </label>
            <input
              id="waystone-live-destination"
              data-testid="waystone-live-destination"
              className={`${field} font-mono`}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={invalidField === 'destination'}
              aria-describedby={invalidField === 'destination' ? 'waystone-live-error' : undefined}
              value={destination}
              onChange={(event) => {
                setDestination(event.target.value);
                setInvalidField((current) => (current === 'destination' ? undefined : current));
              }}
            />
            <label htmlFor="waystone-live-amount" className={label}>
              {t('Amount in sats (at least 1000)')}
            </label>
            <input
              id="waystone-live-amount"
              data-testid="waystone-live-amount"
              className={field}
              inputMode="numeric"
              autoComplete="off"
              aria-invalid={invalidField === 'amount'}
              aria-describedby={invalidField === 'amount' ? 'waystone-live-error' : undefined}
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                setInvalidField((current) => (current === 'amount' ? undefined : current));
              }}
            />
            <button
              data-testid="waystone-live-send"
              className={`${button} mt-4 w-full bg-dfxBlue-800 text-white`}
              disabled={disabled}
              onClick={() => void send(session)}
            >
              {t('Send')}
            </button>
          </div>
          <h3 className={label}>{t('Payments')}</h3>
          {account && account.payments.length > 0 ? (
            <ul aria-label={t('Payments')} className="mt-1">
              {account.payments.map((payment) => (
                <Row key={payment.id} row={payment} testId="waystone-live-payment" explorer={explorer} t={t} />
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm leading-[1.43]">{t('No payments yet.')}</p>
          )}
        </>
      )}
    </section>
  );
}
