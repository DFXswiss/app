import { walletNetworkAvailability, type WalletNetworkAvailability } from '@dfx.swiss/core';
import { useWalletApi } from '@dfx.swiss/react';
import { useContext, useEffect, useRef, useState, type JSX, type ReactNode, type RefObject } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import { RECEIVE_PENDING } from './passkey-bitcoin';
import { GlassDesignContext } from './passkey-glass/context';
import { passkeyMessage } from './passkey-host';
import {
  LIGHTNING_ADDRESS_FAILED,
  LIGHTNING_ADDRESS_PENDING,
  type LightningAddressState,
} from './passkey-lightning-address';
import {
  ensureModeRead,
  expertModeOn,
  hostedTestChain,
  MODE_LABELS,
  MODE_LOADING,
  modeEpoch,
  NETWORK_LABELS,
  NO_NETWORK,
  offeredMode,
  offersMode,
  shownMode,
  soleNetwork,
  useModeState,
  type NetworkMode,
  type WalletNetwork,
} from './passkey-network-mode';
import type { SendFiat } from './passkey-fiat-value';
import type { QrSign } from './passkey-qr-mark';
import { OnchainAsk, type IncomingRow } from './passkey-receive-ask';
import type { ReceiveRequest } from './passkey-receive-request';
import type { OpenPasskey } from './passkey-session';
import { CHOICE_OFF, CHOICE_ON, ReceiveDeposit, ReceiveDfxNotice, useReceiveMain } from './passkey-transfer';
import { useSendPageStep } from './passkey-wallet-page';
import { WaystoneDepositSource, WaystoneSendPanel, type WaystoneDeposit } from './passkey-waystone';
import type { MutinynetAccount } from './wallet-client';

// The one Receive flow and the one Send of every network of the wallet (switch walletExpertMode, owner
// order of 2026-12-20): /wallet, Receive, the choice of the networks of the account's mode (Mainnet: Bitcoin Onchain,
// Spark, Lightning; Testnet: Bitcoin Testnet (Mutinynet), Waystone; passkey-network-mode.ts), then the same deposit view
// for each: the network's name, the QR code of exactly what Copy and Share hand over (for a Lightning address the https
// payment link `https://<app host>/pl?lightning=LNURL1…` instead, while Copy and Share still hand over the plain
// address), that text, Copy, Share and the way back at the top left of the page. The same steps, components and states (loading, unavailable, failed with Try again)
// for every network, on the phone and on the desktop. On Receive, a network the wallet cannot offer here
// shows the same unavailable state, never another network in its place. Testnet has no Bank purchase. The networks are
// those wallet-api offers (`networks` of GET /v1/wallet/config, networksOf): with one, Receive shows no choice and opens
// its usual view at once (soleNetwork); with none Receive and Send say that no network is available. Send shows no
// choice at all: the network that sends in the mode, as the comment of PasskeyNetworkSend says.

export const NETWORK_UNAVAILABLE = '{{network}} is not available for this wallet right now.';
export const ADDRESS_LOADING = 'Loading address …';
export const CHOOSE_RECEIVE = 'Choose the network to receive on.';
export const LIGHTNING_READ_FAILED = 'Your Lightning address could not be loaded.';
export const MUTINYNET_READ_FAILED = 'Your Bitcoin Testnet address could not be loaded.';
// The bank purchase and sale of /wallet/buy and /wallet/sell belong to Mainnet: a link to them on Testnet shows this.
export const TRADE_MAINNET_ONLY = 'Buying and selling with your bank is only available on Mainnet.';

// What the deposit view of a network shows. `whole`: the text is a name (a Lightning address), shown in one piece.
export type DepositState =
  | { status: 'loading' }
  | { status: 'ready'; address: string; whole?: boolean }
  | { status: 'unavailable'; detail?: string }
  | { status: 'error'; text: string; retry?: () => void };

// A choice of the Receive page: a network of the mode, or the EVM address, which serves several networks and names them
// itself (NetworkSources.evm). No link names it and Send does not know it.
type ReceiveNetwork = WalletNetwork | 'evm';

type Translate = (key: string, params?: Record<string, string>) => string;

function useT(): Translate {
  const { translate } = useSettingsContext();
  return (key, params) => translate('screens/home', key, params);
}

// The choice of the networks wallet-api offers in one mode (networksOf), in their order, as equal chips; the chosen one
// is pressed. A network wallet-api offers that a host cannot serve is still a choice: its deposit view says so. With one
// network or none there is nothing to choose: no choice shows (soleNetwork opens the one network directly).
export function PasskeyNetworkChoice({
  mode,
  networks,
  chosen,
  label,
  onChoose,
}: {
  mode: NetworkMode;
  networks: readonly ReceiveNetwork[];
  chosen: ReceiveNetwork | undefined;
  label: (network: ReceiveNetwork) => string;
  onChoose: (network: ReceiveNetwork) => void;
}): JSX.Element | null {
  const t = useT();
  if (networks.length < 2) return null;
  return (
    <div
      role="group"
      aria-label={t('Network')}
      data-testid="passkey-network-choice"
      data-mode={mode}
      className="flex shrink-0 flex-wrap items-center justify-center gap-2 px-5 pb-3"
    >
      {networks.map((network) => (
        <button
          key={network}
          type="button"
          data-network={network}
          aria-pressed={chosen === network}
          className={chosen === network ? CHOICE_ON : CHOICE_OFF}
          onClick={() => {
            if (network !== chosen) onChoose(network);
          }}
        >
          {label(network)}
        </button>
      ))}
    </div>
  );
}

// The one generic warning of Testnet: shown once on each screen of the wallet while Testnet is the mode (the home page,
// the Receive and Send pages), never per network and never as a banner of a network of its own. Where wallet-api offers
// Waystone, the same warning also says that its rules are drafts, which no Bitcoin network follows.
export const TESTNET_NOTICE = 'Testnet: test coins have no value and cannot be exchanged for money.';
export const WAYSTONE_DRAFTS_NOTICE = 'The rules of Waystone are drafts and not active Bitcoin consensus.';

export function PasskeyTestnetNotice({
  networks,
  className,
}: {
  // The test networks wallet-api offers (networksOf).
  networks: readonly WalletNetwork[];
  className: string;
}): JSX.Element {
  const t = useT();
  return (
    <p
      role="note"
      data-testid="passkey-testnet-notice"
      className={`shrink-0 text-center text-sm leading-[1.43] text-dfxGray-800 ${className}`}
    >
      {t(TESTNET_NOTICE)}
      {networks.includes('waystone') && ` ${t(WAYSTONE_DRAFTS_NOTICE)}`}
    </p>
  );
}

// The line under the choice that names the network the deposit view is for.
// `top`: the label is the first line of the screen (the result of a Send, whose page shows no bar), so it keeps the
// distance to the top the page bar would give.
export function NetworkIdentity({ network, label, top = false }: { network: string; label: string; top?: boolean }) {
  return (
    <p
      data-testid="passkey-deposit-network"
      data-network={network}
      className={`shrink-0 px-5 pb-2 text-center text-base font-semibold leading-[1.5] ${top ? 'pt-6' : ''}`}
    >
      {label}
    </p>
  );
}

const noteBox = 'w-full rounded-[16px] bg-dfxGray-300 p-3 text-left text-dfxBlue-800';
// The same note on the Send page, inset from the page's edges: its width is what the margins leave (no w-full, which
// would add the margins to the page's width and push the note past its right edge).
const insetNoteBox = 'rounded-[16px] bg-dfxGray-300 p-3 text-left text-dfxBlue-800';
const sendNoteBox = `mx-4 ${insetNoteBox}`;
// The note of the Receive page without a chosen network (no network, or a linked one not available): the same box as on
// the Send page, inset from the page's edges like the Receive page's own deposit notes (the 20px of passkey-receive-fit).
const receiveNoChoiceBox = `mx-5 shrink-0 ${insetNoteBox}`;

// The deposit view of one network: the same card, tiles and notes for every network and state.
export function PasskeyDepositView({
  label,
  state,
  buy,
  dfxUnreachable,
  warning,
  sign,
  request,
  amount,
}: {
  label: string;
  state: DepositState;
  // Stands under the address, only while one shows: what to mind before it is used (the EVM address).
  warning?: ReactNode;
  // Glass design only: the sign of the network in the code, the asked amount and the row that asks for one.
  sign?: QrSign;
  request?: ReceiveRequest;
  amount?: ReactNode;
  // Mainnet only: Bank purchase, usable once the address shows.
  buy?: { onClick: () => void; disabled: boolean };
  dfxUnreachable: boolean;
}): JSX.Element {
  const t = useT();
  const ready = state.status === 'ready' ? state : undefined;
  let note: ReactNode = null;
  if (state.status === 'loading') {
    note = (
      <p role="status" data-testid="passkey-deposit-loading" className={noteBox}>
        {t(ADDRESS_LOADING)}
      </p>
    );
  } else if (state.status === 'unavailable') {
    note = (
      <div role="status" data-testid="passkey-deposit-unavailable" className={noteBox}>
        <strong className="mb-1 block text-base font-semibold leading-[24px]">
          {t(NETWORK_UNAVAILABLE, { network: label })}
        </strong>
        {state.detail && <p className="text-sm font-normal leading-[20px]">{t(state.detail)}</p>}
      </div>
    );
  } else if (state.status === 'error') {
    note = (
      <div data-testid="passkey-deposit-error" className={noteBox}>
        <p role="alert" className="text-sm leading-[20px] text-dfxRedBlue-400">
          {t(state.text)}
        </p>
        {state.retry && (
          <button
            type="button"
            onClick={state.retry}
            className="mt-2 min-h-11 rounded-[12px] border border-dfxGray-500 bg-white px-4 text-sm font-semibold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
          >
            {t('Try again')}
          </button>
        )}
      </div>
    );
  }
  return (
    <ReceiveDeposit
      sign={sign}
      request={request}
      amount={amount}
      shown={ready?.address}
      whole={ready?.whole === true}
      notice={
        <>
          {note}
          {ready ? warning : null}
          {dfxUnreachable ? <ReceiveDfxNotice /> : null}
        </>
      }
      buy={buy && { onClick: buy.onClick, disabled: buy.disabled || ready === undefined }}
    />
  );
}

// The address of the network the device derives itself (Bitcoin Onchain): read when the view opens, again when
// wallet-api names another Bitcoin receive index and again when the account read starts or ends. Before wallet-api named
// an index the Bitcoin address loads while its account read is in flight (`reading`); once that read ended without an
// index (refused, failed), the view says that the receive address is not known yet, shows no address, and reads again
// when new data names one.
function useDerivedAddress(read: () => string, version: unknown, reading: boolean): DepositState {
  const [state, setState] = useState<DepositState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    try {
      setState({ status: 'ready', address: readRef.current() });
    } catch (caught) {
      const text = passkeyMessage(caught);
      if (text === RECEIVE_PENDING) setState(reading ? { status: 'loading' } : { status: 'error', text });
      else setState({ status: 'error', text, retry: () => setAttempt((count) => count + 1) });
    }
  }, [version, attempt, reading]);
  return state;
}

// The wallet's Lightning address, read from wallet-api when the view opens; Try again reads it once more. An answer that
// arrives after the mode changed is dropped (modeEpoch).
function useLightningDeposit(read: () => Promise<LightningAddressState>): DepositState {
  const [state, setState] = useState<DepositState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    let alive = true;
    const epoch = modeEpoch();
    setState({ status: 'loading' });
    readRef.current().then(
      (answer) => {
        if (!alive || epoch !== modeEpoch()) return;
        if (answer.status === 'registered') setState({ status: 'ready', address: answer.address, whole: true });
        else if (answer.status === 'pending') setState({ status: 'unavailable', detail: LIGHTNING_ADDRESS_PENDING });
        else if (answer.status === 'failed') setState({ status: 'unavailable', detail: LIGHTNING_ADDRESS_FAILED });
        else setState({ status: 'unavailable' });
      },
      () => {
        if (alive && epoch === modeEpoch()) {
          setState({ status: 'error', text: LIGHTNING_READ_FAILED, retry: () => setAttempt((count) => count + 1) });
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [attempt]);
  return state;
}

// Bitcoin Testnet (Mutinynet) of the wallet (wallet-client.ts mutinynetAccount): its account, read when a view of it
// opens (the Testnet home, the deposit view); Try again reads it once more. Undefined from the reader: wallet-api does
// not offer Mutinynet to this wallet. An answer that arrives after the mode changed is dropped (modeEpoch).
export type MutinynetRead = () => Promise<MutinynetAccount | undefined>;

export type MutinynetState =
  | { status: 'loading' }
  | { status: 'ready'; account: MutinynetAccount }
  | { status: 'unavailable' }
  | { status: 'error'; retry: () => void };

export function useMutinynetAccount(read: MutinynetRead): MutinynetState {
  const [state, setState] = useState<MutinynetState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    let alive = true;
    const epoch = modeEpoch();
    setState({ status: 'loading' });
    readRef.current().then(
      (account) => {
        if (!alive || epoch !== modeEpoch()) return;
        setState(account ? { status: 'ready', account } : { status: 'unavailable' });
      },
      () => {
        if (alive && epoch === modeEpoch()) {
          setState({ status: 'error', retry: () => setAttempt((count) => count + 1) });
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [attempt]);
  return state;
}

function mutinynetDeposit(state: MutinynetState): DepositState {
  if (state.status === 'ready') return { status: 'ready', address: state.account.address };
  if (state.status === 'error') return { status: 'error', text: MUTINYNET_READ_FAILED, retry: state.retry };
  return state;
}

function MutinynetDeposit({
  read,
  render,
}: {
  read: MutinynetRead;
  render: (state: DepositState) => JSX.Element;
}): JSX.Element {
  return render(mutinynetDeposit(useMutinynetAccount(read)));
}

export function DerivedDeposit({
  read,
  version,
  reading,
  render,
}: {
  read: () => string;
  version?: unknown;
  // Whether the account read that names the receive index is still in flight (Bitcoin Onchain).
  reading: boolean;
  render: (state: DepositState) => JSX.Element;
}): JSX.Element {
  return render(useDerivedAddress(read, version, reading));
}

function LightningDeposit({
  read,
  render,
}: {
  read: () => Promise<LightningAddressState>;
  render: (state: DepositState) => JSX.Element;
}): JSX.Element {
  return render(useLightningDeposit(read));
}

function waystoneState(deposit: WaystoneDeposit): DepositState {
  if (deposit.status === 'ready') return { status: 'ready', address: deposit.address };
  if (deposit.status === 'unavailable') return { status: 'unavailable', detail: deposit.text };
  if (deposit.status === 'error') return { status: 'error', text: deposit.text, retry: deposit.retry };
  return { status: 'loading' };
}

// What the Receive and Send pages know of each network of the open wallet.
export interface NetworkSources {
  // The name of the Bitcoin network of Mainnet, by the chain the session runs on.
  bitcoinLabel: string;
  // Bitcoin Onchain only where the session's chain is Bitcoin itself (or a local chain of development), never a test
  // chain of a hosted environment under a Mainnet name.
  // `reading`: the account read that names the receive index is in flight; once it ended without an index, the deposit
  // view says that the receive address is not known yet instead of loading.
  // `history`: the rows the desk already holds, so the page can say that a payment came in; `complete` false while
  // wallet-api still syncs the account, so rows may be missing; `historyComplete` false where wallet-api cut the list.
  // `historyIndex`: the receive index of the same answer as the rows; `receiveIndex`, kept on the session, can be newer.
  bitcoin?: {
    read: () => string;
    receiveIndex: number | undefined;
    reading: boolean;
    history?: readonly IncomingRow[];
    complete?: boolean;
    historyComplete?: boolean;
    historyIndex?: number;
  };
  // Values in the display currency for an asked amount (glass design), as on the send page.
  fiat?: SendFiat;
  // Spark is wallet-api's: its invoice and its Spark address come from wallet-api's receive answer, on the network
  // wallet-api runs on (passkey-spark-receive.tsx). The device derives no Spark address.
  spark?: { view: ReactNode };
  // The Lightning address of the wallet, and (`invoice`) the Lightning invoice of the Spark session, which the page of the
  // network Lightning shows where wallet-api does not offer the network Spark (whose page shows it otherwise).
  lightning?: () => Promise<LightningAddressState>;
  invoice?: ReactNode;
  // Bitcoin Testnet (Mutinynet) of the session's seed, while the wallet is unlocked and Bitcoin is on.
  mutinynet?: MutinynetRead;
  // The EVM address with the choice of its network (passkey-evm-receive.tsx), a choice of its own on Mainnet; absent while
  // wallet-api does not offer the EVM family.
  evm?: ReactNode;
  // The open session and its wallet-api client, for Waystone.
  waystone: { open: OpenPasskey; walletApi: unknown };
}

export function networkLabel(network: WalletNetwork, sources: Pick<NetworkSources, 'bitcoinLabel'>): string {
  return network === 'bitcoin' ? sources.bitcoinLabel : NETWORK_LABELS[network];
}

// Where a network page starts. A network named by a link (`linked`) opens when wallet-api offers it in the shown mode;
// one it does not offer is `refused`: the page says that it is not available and opens no other network in its place.
// Without a link the page starts on `start`.
export function pageStart(
  networks: readonly WalletNetwork[],
  linked: WalletNetwork | undefined,
  start: WalletNetwork | undefined,
): { chosen: WalletNetwork | undefined; refused: WalletNetwork | undefined } {
  if (linked === undefined) return { chosen: start, refused: undefined };
  return networks.includes(linked) ? { chosen: linked, refused: undefined } : { chosen: undefined, refused: linked };
}

// What a network page shows while no network is chosen: that the linked network is not available, that no network is
// available at all, or the hint to choose one.
function NoChoice({
  refused,
  networks,
  label,
  hint,
  className,
}: {
  refused: WalletNetwork | undefined;
  networks: readonly WalletNetwork[];
  label: (network: WalletNetwork) => string;
  hint: string;
  className: string;
}): JSX.Element {
  const t = useT();
  if (refused !== undefined || networks.length === 0) {
    return (
      <div
        role="status"
        data-testid={refused !== undefined ? 'passkey-link-unavailable' : 'passkey-no-network'}
        className={className}
      >
        <strong className="block text-base font-semibold leading-[24px]">
          {refused !== undefined ? t(NETWORK_UNAVAILABLE, { network: label(refused) }) : t(NO_NETWORK)}
        </strong>
      </div>
    );
  }
  return (
    <p data-testid="passkey-network-hint" className="shrink-0 px-5 pt-2 text-center text-sm text-dfxGray-800">
      {t(hint)}
    </p>
  );
}

// On-Chain on Receive in the glass design: the address with the sign of the network, an asked amount and the payment that
// comes in.
function PasskeyOnchainReceive({
  bitcoin,
  bitcoinLabel,
  fiat,
  dfxUnreachable,
  onDone,
}: Pick<NetworkSources, 'bitcoinLabel' | 'fiat'> & {
  bitcoin: NonNullable<NetworkSources['bitcoin']>;
  dfxUnreachable: boolean;
  onDone: () => void;
}): JSX.Element {
  const t = useT();
  return (
    <DerivedDeposit
      read={bitcoin.read}
      version={bitcoin.receiveIndex}
      reading={bitcoin.reading}
      render={(derived) => (
        <OnchainAsk
          state={derived}
          fiat={fiat}
          history={bitcoin.history}
          complete={bitcoin.complete !== false}
          whole={bitcoin.historyComplete !== false}
          index={bitcoin.historyIndex}
          onDone={onDone}
        >
          {({ state, request, amount }) => (
            <PasskeyDepositView
              label={t(bitcoinLabel)}
              state={state}
              dfxUnreachable={dfxUnreachable}
              sign="onchain"
              request={request}
              amount={amount}
            />
          )}
        </OnchainAsk>
      )}
    />
  );
}

// The Receive page: the choice of the networks wallet-api offers in the mode, then the deposit view of the chosen one.
// One network opens its deposit view at once; a linked network as pageStart says.
export function PasskeyNetworkReceive({
  mode,
  networks,
  linked,
  sources,
  scrollRef,
  onBuy,
  buyDisabled = false,
  dfxUnreachable = false,
  bitcoinNote,
  onDone,
}: {
  mode: NetworkMode;
  // The networks wallet-api offers in the mode (networksOf).
  networks: readonly WalletNetwork[];
  // The network a link names (`?network=`, the Bitcoin address page), whatever the mode or the policy.
  linked?: WalletNetwork;
  sources: NetworkSources;
  scrollRef?: RefObject<HTMLDivElement | null>;
  // The bank purchase, only where it can pay out (Bitcoin Onchain offered on Mainnet); absent: no Bank purchase.
  onBuy?: () => void;
  buyDisabled?: boolean;
  dfxUnreachable?: boolean;
  // A note of Bitcoin Onchain under its deposit view (every receive address used), only while Bitcoin shows.
  bitcoinNote?: ReactNode;
  // Done of a payment that came in while the page was open: back to the wallet.
  onDone: () => void;
}): JSX.Element {
  const t = useT();
  // The glass design opens the first network at once and names its kinds On-Chain, Spark and Lightning in the choice only.
  const glass = useContext(GlassDesignContext);
  const evm = mode === 'mainnet' ? sources.evm : undefined;
  const choices: readonly ReceiveNetwork[] = evm ? [...networks, 'evm'] : networks;
  const [start] = useState(() => pageStart(networks, linked, glass ? networks[0] : soleNetwork(networks)));
  // The EVM address opens at once where it is the only choice; beside it a sole network waits for the choice, but in the
  // glass design, which always opens the first.
  const [picked, setChosen] = useState<ReceiveNetwork | undefined>(() =>
    evm && linked === undefined && !glass ? undefined : start.chosen,
  );
  // EVM can come and go on the open page (wallet-api switches it, or its config request fails): without it, an open EVM
  // view gives way to what the page starts with. The view of any other network stays.
  let chosen = picked;
  if (!evm && (picked === undefined || picked === 'evm')) chosen = start.chosen;
  else if (evm && picked === undefined && linked === undefined && networks.length === 0) chosen = 'evm';
  const stageRef = useRef<HTMLDivElement>(null);
  useReceiveMain(stageRef, scrollRef);
  const label = (network: ReceiveNetwork) => t(network === 'evm' ? 'EVM' : networkLabel(network, sources));
  // The card of the glass design has the sign of the network.
  const view = (network: WalletNetwork, sign?: QrSign) => (state: DepositState) => (
    <PasskeyDepositView
      label={label(network)}
      state={state}
      buy={mode === 'mainnet' && onBuy ? { onClick: onBuy, disabled: buyDisabled } : undefined}
      dfxUnreachable={mode === 'mainnet' && dfxUnreachable}
      sign={sign}
    />
  );
  const unavailable = (network: WalletNetwork) => view(network)({ status: 'unavailable' });

  function deposit(network: WalletNetwork): JSX.Element {
    if (network === 'bitcoin') {
      if (!sources.bitcoin) return unavailable(network);
      return glass ? (
        <PasskeyOnchainReceive
          bitcoin={sources.bitcoin}
          bitcoinLabel={sources.bitcoinLabel}
          fiat={sources.fiat}
          dfxUnreachable={dfxUnreachable}
          onDone={onDone}
        />
      ) : (
        <DerivedDeposit
          read={sources.bitcoin.read}
          version={sources.bitcoin.receiveIndex}
          reading={sources.bitcoin.reading}
          render={view(network)}
        />
      );
    }
    if (network === 'spark') {
      return sources.spark ? (
        <div className="passkey-receive-fit" data-testid="passkey-network-spark">
          {sources.spark.view}
        </div>
      ) : (
        unavailable(network)
      );
    }
    if (network === 'lightning') {
      // Without the network Spark the invoice of the Spark session belongs here (`invoice`), beside the address.
      if (sources.invoice && !glass) {
        return (
          <div className="passkey-receive-fit" data-testid="passkey-network-lightning-invoice">
            {sources.invoice}
            {sources.lightning ? <LightningDeposit read={sources.lightning} render={view(network)} /> : null}
          </div>
        );
      }
      return sources.lightning ? (
        <LightningDeposit read={sources.lightning} render={view(network, 'lightning')} />
      ) : (
        unavailable(network)
      );
    }
    if (network === 'mutinynet') {
      return sources.mutinynet ? (
        <MutinynetDeposit read={sources.mutinynet} render={view(network)} />
      ) : (
        unavailable(network)
      );
    }
    return (
      <WaystoneDepositSource open={sources.waystone.open} walletApi={sources.waystone.walletApi}>
        {(waystone) => view(network)(waystoneState(waystone))}
      </WaystoneDepositSource>
    );
  }

  return (
    <div
      ref={stageRef}
      className="passkey-receive-stage"
      data-testid="passkey-receive-stage"
      data-mode={mode}
      data-network={chosen}
    >
      {mode === 'testnet' && <PasskeyTestnetNotice networks={networks} className="px-5 pb-2" />}
      <PasskeyNetworkChoice
        mode={mode}
        networks={choices}
        chosen={chosen}
        label={glass ? (network) => (network === 'bitcoin' ? t('On-Chain') : label(network)) : label}
        onChoose={setChosen}
      />
      {/* The EVM view names its network itself. */}
      {chosen === 'evm' ? (
        evm
      ) : chosen ? (
        <>
          {glass && mode === 'mainnet' && choices.length > 1 ? null : (
            <NetworkIdentity network={chosen} label={label(chosen)} />
          )}
          {/* A new network is a new view: nothing of the address before stays on the screen or the clipboard line. */}
          <div key={chosen} className="contents">
            {deposit(chosen)}
          </div>
          {chosen === 'bitcoin' && sources.bitcoin && bitcoinNote ? (
            <div className="shrink-0">{bitcoinNote}</div>
          ) : null}
        </>
      ) : (
        <NoChoice
          refused={start.refused}
          networks={networks}
          label={label}
          hint={CHOOSE_RECEIVE}
          className={receiveNoChoiceBox}
        />
      )}
    </div>
  );
}

// The Send page: one destination field, no network choice (owner decision of 2026-12-21). Mainnet shows the send panel
// of Bitcoin Onchain (`bitcoin`), whose destination field also takes a Lightning invoice, a Lightning address or a Spark
// address where wallet-api checks destinations (checkDestination) and pays it through Spark. Testnet shows Waystone, the
// one network of Testnet that sends, with its steps (recipient, amount, review, confirmation, result) on the page
// itself, and the same unavailable state as every network where it cannot send. Where wallet-api does not offer that
// network, the page says so; a link to a network wallet-api does not offer in the mode says that it is not available, as
// pageStart says, and a link to an offered one opens the same field. A form of one mode is gone once the other shows.
export function PasskeyNetworkSend({
  mode,
  networks,
  linked,
  sources,
  bitcoin,
  onDone,
}: {
  mode: NetworkMode;
  // The networks wallet-api offers in the mode (networksOf).
  networks: readonly WalletNetwork[];
  // The network a link names (`?network=`, the Bitcoin address page), whatever the mode or the policy.
  linked?: WalletNetwork;
  sources: NetworkSources;
  // The send panel of Bitcoin Onchain.
  bitcoin: ReactNode;
  // A payment of a network the page sends itself (Waystone) is done: back to the wallet.
  onDone?: () => void;
}): JSX.Element {
  const t = useT();
  // The network the page sends on in the mode.
  const sending: WalletNetwork = mode === 'mainnet' ? 'bitcoin' : 'waystone';
  const refused = linked !== undefined && !networks.includes(linked) ? linked : undefined;
  const chosen = refused === undefined && networks.includes(sending) ? sending : undefined;
  // Without a way back of the page, a finished Waystone payment starts a new one.
  const [round, setRound] = useState(0);
  // Once the payment is past its camera step (amount, review, result), the Testnet notice steps aside, as the page's
  // other controls do, and the fitted stage keeps its height.
  const pageStep = useSendPageStep();
  const formShown = pageStep?.formShown === true;
  const barHidden = pageStep?.barHidden === true;
  const label = (network: WalletNetwork) => t(networkLabel(network, sources));
  let body: ReactNode = null;
  if (chosen === 'bitcoin' && sources.bitcoin) {
    body = bitcoin;
  } else if (chosen === 'waystone') {
    body = (
      <WaystoneSendPanel
        key={round}
        open={sources.waystone.open}
        walletApi={sources.waystone.walletApi}
        onDone={onDone ?? (() => setRound((count) => count + 1))}
        unavailable={(state) =>
          state.status === 'loading' ? (
            <p role="status" data-testid="passkey-send-loading" className={sendNoteBox}>
              {t('Loading …')}
            </p>
          ) : (
            <div
              role="status"
              data-testid={state.status === 'error' ? 'passkey-send-error' : 'passkey-send-unavailable'}
              className={sendNoteBox}
            >
              <strong className="block text-base font-semibold leading-[24px]">
                {t(NETWORK_UNAVAILABLE, { network: label(sending) })}
              </strong>
              {state.text && <p className="text-sm font-normal leading-[20px]">{t(state.text)}</p>}
              {state.status === 'error' && (
                <button
                  type="button"
                  onClick={state.retry}
                  className="mt-2 min-h-11 rounded-[12px] border border-dfxGray-500 bg-white px-4 text-sm font-semibold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
                >
                  {t('Try again')}
                </button>
              )}
            </div>
          )
        }
      />
    );
  } else if (refused === undefined && networks.length > 0) {
    body = (
      <div role="status" data-testid="passkey-send-unavailable" className={sendNoteBox}>
        <strong className="block text-base font-semibold leading-[24px]">
          {t(NETWORK_UNAVAILABLE, { network: label(sending) })}
        </strong>
      </div>
    );
  } else {
    body = <NoChoice refused={refused} networks={networks} label={label} hint="" className={sendNoteBox} />;
  }
  return (
    <div data-testid="passkey-send-networks" data-mode={mode} data-network={chosen} className="contents">
      {mode === 'testnet' && !formShown && <PasskeyTestnetNotice networks={networks} className="px-5 pb-2" />}
      {/* Waystone's field takes only a Waystone address, so Testnet still names its network. */}
      {chosen === 'waystone' && <NetworkIdentity network={chosen} label={label(chosen)} top={barHidden} />}
      {body}
    </div>
  );
}

// A transaction link can be the first page after login. Resolve the preference against the networks of this
// session before showing any transaction. A failed policy read leaves the wallet at home.
export function PasskeyMainnetOnly({
  token,
  network,
  read,
  onLeave,
  children,
}: {
  token: string;
  // The Bitcoin network of the session.
  network: OpenPasskey['bitcoinNetwork'];
  read: () => Promise<unknown>;
  onLeave: () => void;
  children: ReactNode;
}): JSX.Element {
  const t = useT();
  const chosen = shownMode(useModeState(), token);
  const api = useWalletApi(token);
  const apiRef = useRef(api);
  apiRef.current = api;
  const [answer, setAnswer] = useState<{ token: string; policy?: WalletNetworkAvailability; evm: boolean }>();
  useEffect(() => {
    let current = true;
    void apiRef.current
      .getConfig()
      .then((config) => {
        if (!current) return;
        const policy = walletNetworkAvailability(config);
        setAnswer({ token, policy, evm: config.families.evm === true && policy.Ethereum });
      })
      .catch(() => {
        if (current) setAnswer({ token, evm: false });
      });
    return () => {
      current = false;
    };
  }, [token]);
  const available = (mode: NetworkMode) => offersMode(mode, answer?.policy, network, answer?.evm === true);
  const mode = answer?.token === token ? offeredMode(chosen, available) : undefined;
  const shown = mode === 'mainnet' && available('mainnet') && !hostedTestChain(network);
  const readRef = useRef(read);
  readRef.current = read;
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;
  useEffect(() => {
    if (expertModeOn()) ensureModeRead(token, () => readRef.current());
  }, [token]);
  useEffect(() => {
    if (mode !== undefined && !shown) onLeaveRef.current();
  }, [mode, shown]);
  if (shown) return <>{children}</>;
  return (
    <p role="status" data-testid="passkey-mode-loading" className="px-4 pt-8 text-center text-base text-dfxGray-800">
      {t(MODE_LOADING)}
    </p>
  );
}

// The mode the wallet shows, named on its home page while Expert mode is on.
export function modeLabel(mode: NetworkMode): string {
  return MODE_LABELS[mode];
}
