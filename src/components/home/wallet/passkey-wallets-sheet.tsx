import { looksLikePlaintextSecret } from '@dfx.swiss/wallet';
import { useEffect, useRef, useState, type JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import { formatBtc, shortMiddle } from './passkey-bitcoin';
import { passkeyMessage } from './passkey-host';
import PasskeyQrScan from './passkey-qr-scan';
import type { OpenPasskey } from './passkey-session';
import PasskeySheet from './passkey-sheet';
import { dropWalletLabel, storeWalletLabel, walletLabels } from './passkey-wallet-labels';
import {
  listedWalletName,
  type ManagedWallet,
  type ManagedWalletAddress,
  type ManagedWalletKind as WalletKind,
  type WalletBalanceAnswer,
  type WalletManagement,
} from './passkey-wallet-management';
import { createWalletClient } from './wallet-client';

type AddKind = 'address' | 'xpub' | 'private-key';

type View =
  | { name: 'list' }
  | { name: 'detail'; item: ManagedWallet }
  | { name: 'remove'; item: ManagedWallet }
  | { name: 'rename'; item: ManagedWallet }
  | { name: 'add' }
  | { name: 'input'; kind: AddKind }
  | { name: 'scan'; kind: AddKind };

type Balance =
  { state: 'loading' } | { state: 'ok'; total: number; complete: boolean } | { state: 'error'; message: string };

export const KIND_LABELS: Record<WalletKind, string> = {
  passkey: 'Passkey wallet',
  seed: 'Recovery words',
  'private-key': 'Private key',
  xpub: 'Extended public key',
  address: 'Addresses',
};

const ADD_KINDS: { kind: AddKind; title: string; text: string }[] = [
  { kind: 'address', title: 'Addresses', text: 'Watch up to 50 Bitcoin addresses. Watch-only: nothing can be sent.' },
  {
    kind: 'xpub',
    title: 'Extended public key',
    text: 'Watch a whole account with its xpub, ypub or zpub. Watch-only: nothing can be sent.',
  },
  { kind: 'private-key', title: 'Private key', text: 'Add a private key (WIF). It is encrypted on this device.' },
];

const VALUE_LABELS: Record<AddKind, string> = {
  address: 'Addresses, one per line',
  xpub: 'Extended public key',
  'private-key': 'Private key (WIF)',
};

const RATE_LIMITED = 'Too many attempts. Please wait a moment and try again.';

// wallet-api's codes (WalletApi) and the wallet package's codes (WalletManagement), each with what the user can do.
const MESSAGES: Record<string, string> = {
  'invalid-address': 'Enter 1 to 50 valid Bitcoin addresses.',
  AddressInvalid: 'Enter 1 to 50 valid Bitcoin addresses.',
  'plaintext-secret-refused':
    'This is a secret, not a public key or address. It was not sent. Add it as a private key.',
  // wallet-api's refusal: the text has already left the device, so it was not saved, but it was sent.
  PlaintextSecretRefused: 'This is a secret, not a public key or address. It was not saved. Add it as a private key.',
  'extended-private-key': 'This is a private extended key. It was not sent. Enter the extended public key instead.',
  'invalid-extended-key': 'This is not an account extended public key.',
  ExtendedKeyInvalid: 'This is not an account extended public key.',
  'extended-key-wrong-network': 'This key belongs to another network.',
  'private-key-wrong-network': 'This key belongs to another network.',
  'extended-key-script-type-conflict': 'The key and its derivation path do not agree.',
  'invalid-private-key': 'This is not a valid private key (WIF).',
  PublicKeyInvalid: 'This is not a valid private key (WIF).',
  'invalid-import-name': 'Enter a name of 1 to 64 characters.',
  // A name wallet-api refuses (switch walletDataCentral, POST wallet/wallets/:id/name), and the same codes as
  // WalletManagement of DFXswiss/packages#334 passes them on; a wallet that keeps its name in its ciphertext cannot be
  // renamed there.
  WalletNameInvalid: 'Enter a name of 1 to 64 characters.',
  'invalid-wallet-name': 'Enter a name of 1 to 64 characters.',
  WalletNameNotSupported: 'The name could not be saved. Please try again.',
  'wallet-name-not-supported': 'The name could not be saved. Please try again.',
  'wallet-locked': 'This passkey cannot encrypt keys on this device.',
  'wallet-payment-pending': 'A payment of this wallet is not final yet. Please try again later.',
  WalletPaymentPending: 'A payment of this wallet is not final yet. Please try again later.',
  TooManyWallets: 'This account already has the most wallets of this kind.',
  AddressInOtherWallet: 'An address of this wallet is already in another wallet of this account.',
  DescriptorRegisteredInAccount: 'This key already belongs to a wallet of this account.',
  TooManyAddresses: 'This account watches too many addresses already.',
  WalletsRateLimited: 'Too many changes. Please try again later.',
  WalletNotFound: 'This wallet no longer exists.',
  'wallet-not-found': 'This wallet no longer exists.',
  WalletFeatureDisabled: 'Further wallets are not available yet.',
  WalletFamilyDisabled: 'Further Bitcoin wallets are not available yet.',
  EsploraNotConfigured: 'Further Bitcoin wallets are not available yet.',
  PasskeyWalletNotRemovable: 'The wallet of your passkey cannot be removed.',
  'private-key-needs-passkey': 'This passkey cannot encrypt keys on this device.',
  CredentialNotOwned: 'This passkey cannot encrypt keys on this device.',
  SlotKindNotSupported: 'The wallet could not be added. Please try again.',
  EncryptedSecretInvalid: 'The wallet could not be added. Please try again.',
  EncryptedSecretIdTaken: 'The wallet could not be added. Please try again.',
  BadRequest: 'The wallet could not be added. Please try again.',
  // The balance of one wallet (`POST account` with `importId`).
  AccountRateLimited: RATE_LIMITED,
  DescriptorNotRegistered: 'This wallet no longer exists.',
  ImportIdInvalid: 'This wallet no longer exists.',
  WalletSelectorInvalid: 'The balance could not be loaded. Please try again.',
  HistoryLimitInvalid: 'The balance could not be loaded. Please try again.',
  // Every session route.
  SessionInvalid: 'Your wallet session has ended. Lock the wallet and open it again.',
  SessionRequired: 'Your wallet session has ended. Lock the wallet and open it again.',
  // The package's encryption on this device (addPrivateKey).
  'webcrypto-unavailable': 'This browser cannot encrypt keys. Please use a current browser.',
  'invalid-prf-output': 'This passkey cannot encrypt keys on this device.',
  'invalid-encrypted-secret': 'This passkey cannot encrypt keys on this device.',
};

// The name of a watch-only wallet is kept in plaintext (on wallet-api with the switch walletDataCentral, on this device
// without it), so it must not be a key or recovery words.
export const NAME_IS_SECRET = 'The name looks like a key or recovery words. It was not saved. Choose another name.';

// A rename while wallet-api has its switch walletNames off (403 WalletFeatureDisabled).
export const NAMES_DISABLED = 'Wallet names are not available yet.';

// The text of a name wallet-api did not store: its feature walletNames off, else the code's text.
export function nameMessage(error: unknown): string {
  return (error as { code?: unknown } | undefined)?.code === 'WalletFeatureDisabled'
    ? NAMES_DISABLED
    : walletMessage(error);
}

// A code this table does not know (or none) shows the text of that code (M-14, passkeyMessage: the code table, the
// status texts, else the general sentence), never an untranslated text of the service.
export function walletMessage(error: unknown): string {
  const code = (error as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(MESSAGES, code)
    ? MESSAGES[code]
    : passkeyMessage(error);
}

// The addresses of the field: separated by line breaks, spaces, commas or semicolons, as lists are pasted.
export function addressLines(text: string): string[] {
  return text.split(/[\s,;]+/).filter((line) => line !== '');
}

// The further wallets of the account (wallet-api walletManagement): the list with balances, adding addresses and
// extended public keys (watch-only) and private keys, and removing one. Keys are checked and encrypted on this device
// by the wallet package; only addresses, public keys and ciphertexts are sent.
// The name of a watch-only wallet: with the switch walletDataCentral, wallet-api stores it (POST
// wallet/wallets/:id/name right after the create and on a rename, `name` of the list; its feature walletNames) and this
// device keeps none; while wallet-api has walletNames off it refuses the name, and the wallet shows its kind.
// Without the switch, the name is kept on this device (passkey-wallet-labels.ts) as before.
export default function PasskeyWalletsSheet({
  session,
  wallets,
  returnFocus,
  onClose,
}: {
  session: OpenPasskey;
  wallets: WalletManagement;
  returnFocus?: HTMLElement | null;
  onClose: () => void;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string) => translate('screens/home', key);
  const mounted = useRef(true);
  // Only the newest list and the balances of the newest round are shown; an older answer that arrives later is dropped.
  const listAttempt = useRef(0);
  const balanceRound = useRef(0);
  const content = useRef<HTMLDivElement>(null);
  const [client] = useState(() => createWalletClient());
  const [view, setView] = useState<View>({ name: 'list' });
  const [items, setItems] = useState<ManagedWallet[]>();
  const [central] = useState(() => FeatureFlags.walletDataCentral);
  const [labels, setLabels] = useState<Record<string, string>>(() => (central ? {} : walletLabels()));
  const [balances, setBalances] = useState<Record<string, Balance>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');

  // The balance of each wallet in `ids` as wallet-api answers it, asked once per list, one request after the other
  // (wallet-api counts every request of the account against one budget shared with the wallet home). A wallet still
  // syncing (`complete: false`) shows "Syncing"; it is not asked again until the list is loaded again. When wallet-api
  // refuses over the budget (`AccountRateLimited`), the wallets not asked yet show that refusal and are not asked. Loading
  // the list again ends the running round at once, so a removed wallet is not asked.
  async function loadBalances(ids: string[]): Promise<void> {
    const round = ++balanceRound.current;
    setBalances(Object.fromEntries(ids.map((id) => [id, { state: 'loading' } as Balance])));
    for (const [index, id] of ids.entries()) {
      let next: Balance;
      let limited = false;
      try {
        const account: WalletBalanceAnswer = await client.walletAccount(session, id);
        next = { state: 'ok', total: account.balance.total, complete: account.complete !== false };
      } catch (caught) {
        next = { state: 'error', message: walletMessage(caught) };
        limited = (caught as { code?: unknown } | undefined)?.code === 'AccountRateLimited';
      }
      if (round !== balanceRound.current || !mounted.current) return;
      if (limited) {
        const refused = Object.fromEntries(ids.slice(index).map((rest) => [rest, next]));
        setBalances((current) => ({ ...current, ...refused }));
        return;
      }
      setBalances((current) => ({ ...current, [id]: next }));
    }
  }

  // A list that arrives after the sheet closed starts no balance request. The passkey wallet's balance is on the wallet
  // home, and a wallet whose sync failed shows that error: neither is asked.
  async function load(): Promise<void> {
    const attempt = ++listAttempt.current;
    // The running round stops at once, not only when the new list arrives: a wallet just removed is not asked.
    balanceRound.current += 1;
    setItems(undefined);
    setError(undefined);
    try {
      const list: ManagedWallet[] = await wallets.list();
      if (attempt !== listAttempt.current) return;
      setItems(list);
      if (!mounted.current) return;
      void loadBalances(
        list
          .filter((item) => item.wallet.kind !== 'passkey' && item.wallet.syncState !== 'error')
          .map((item) => item.wallet.id),
      );
    } catch (caught) {
      if (attempt === listAttempt.current) setError(walletMessage(caught));
    }
  }

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, []);

  // Each step replaces the content: the cursor goes to its first field, else to the dialog, so it stays in the sheet.
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    const node = content.current as HTMLDivElement;
    (node.querySelector<HTMLElement>('input') ?? (node.closest('[role="dialog"]') as HTMLElement)).focus();
  }, [view]);

  function show(next: View): void {
    setError(undefined);
    setView(next);
  }

  function startInput(kind: AddKind): void {
    setName('');
    setValue('');
    show({ name: 'input', kind });
  }

  function walletName(item: ManagedWallet): string {
    const { kind, id } = item.wallet;
    if (kind === 'passkey') return t(KIND_LABELS.passkey);
    if (item.name) return item.name;
    if (!item.readable) return t('Not readable with this passkey');
    // With the switch walletDataCentral the name of a watch-only wallet is the one wallet-api lists and `labels` stays
    // empty; without it, wallet-api lists none and the name is the one this device kept.
    return (central ? listedWalletName(item.wallet) : labels[id]) ?? t(KIND_LABELS[kind]);
  }

  function balanceText(item: ManagedWallet): string {
    if (item.wallet.kind === 'passkey') return t('Shown on the wallet home');
    if (item.wallet.syncState === 'error') return t('Sync error');
    const balance = balances[item.wallet.id];
    if (balance === undefined || balance.state === 'loading') return t('Loading…');
    if (balance.state === 'error') return t(balance.message);
    return balance.complete ? formatBtc(balance.total) : `${formatBtc(balance.total)} · ${t('Syncing')}`;
  }

  async function paste(): Promise<void> {
    try {
      setValue((await navigator.clipboard.readText()).trim());
    } catch {
      setError('Paste is not available in this browser.');
    }
  }

  async function add(kind: AddKind): Promise<void> {
    const label = name.trim();
    // Checked on this device before anything is sent: a watch-only wallet's name is kept in plaintext, and a secret
    // pasted into the extended public key field gets the secret's message, not "not an extended public key".
    if (kind !== 'private-key' && label !== '' && looksLikePlaintextSecret(label)) {
      setError(NAME_IS_SECRET);
      return;
    }
    if (kind === 'xpub' && looksLikePlaintextSecret(value)) {
      setError(walletMessage({ code: 'plaintext-secret-refused' }));
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const created =
        kind === 'address'
          ? await wallets.addAddresses(addressLines(value))
          : kind === 'xpub'
            ? await wallets.addExtendedKey(value)
            : await wallets.addPrivateKey({ wif: value, name });
      // With the switch walletDataCentral the name of a watch-only wallet goes to wallet-api. The pinned wallet package
      // sends no name with the create request yet (DFXswiss/packages#334 adds it), so it follows right after; a refusal
      // leaves the wallet added without a name and says why.
      let nameError: string | undefined;
      if (central && kind !== 'private-key' && label !== '') {
        nameError = await client.renameWallet(session, created.id, label).then(() => undefined, nameMessage);
      }
      if (!central) {
        if (kind !== 'private-key' && label !== '') storeWalletLabel(created.id, label);
        setLabels(walletLabels());
      }
      setValue('');
      setName('');
      show({ name: 'list' });
      if (mounted.current) void load();
      if (nameError) setError(nameError);
    } catch (caught) {
      setError(walletMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  // A wallet wallet-api no longer knows (removed on another device) is gone as well: the list is loaded again.
  async function remove(id: string): Promise<void> {
    setBusy(true);
    setError(undefined);
    try {
      await wallets.remove(id).catch((caught: unknown) => {
        const code = (caught as { code?: unknown } | undefined)?.code;
        if (code !== 'WalletNotFound' && code !== 'wallet-not-found') throw caught;
      });
      if (!central) {
        dropWalletLabel(id);
        setLabels(walletLabels());
      }
      show({ name: 'list' });
      if (mounted.current) void load();
    } catch (caught) {
      setError(walletMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  function startRename(item: ManagedWallet): void {
    setName(listedWalletName(item.wallet) ?? '');
    show({ name: 'rename', item });
  }

  // Switch walletDataCentral only: sets or clears (an empty field) the name of a watch-only wallet on wallet-api, then
  // shows the list as wallet-api answers it.
  async function rename(item: ManagedWallet): Promise<void> {
    const label = name.trim();
    if (label !== '' && looksLikePlaintextSecret(label)) {
      setError(NAME_IS_SECRET);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await client.renameWallet(session, item.wallet.id, label === '' ? null : label);
      setName('');
      show({ name: 'list' });
      if (mounted.current) void load();
    } catch (caught) {
      setError(nameMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  const card = 'overflow-hidden rounded-[16px] bg-dfxGray-300';
  const row =
    'flex min-h-[60px] w-full items-center gap-3 border-0 border-dfxGray-400 px-4 py-3 text-left [&+button]:border-t focus-visible:outline focus-visible:outline-2';
  const sub = 'block text-sm font-normal leading-[1.43] text-dfxBlue-400';
  const primary =
    'min-h-[52px] w-full rounded-[12px] border-0 bg-dfxBlue-800 px-4 text-base font-semibold text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800';
  const danger =
    'min-h-[52px] w-full rounded-[12px] border-0 bg-dfxRedBlue-400 px-4 text-base font-semibold text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800';
  const secondary =
    'min-h-[52px] w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';
  const field =
    'mt-1 w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 py-3 text-base text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';
  const badge = 'ml-2 inline-flex rounded-[6px] bg-dfxGray-400 px-2 py-[2px] align-middle text-xs font-semibold';
  const alert = error ? (
    <p role="alert" className="my-3 break-words text-dfxRedBlue-400">
      {t(error)}
    </p>
  ) : null;

  function body(): JSX.Element {
    if (view.name === 'scan') {
      const kind = view.kind;
      return (
        <PasskeyQrScan
          onCancel={() => show({ name: 'input', kind })}
          onResult={(text) => {
            // Handed on as read, like the send flow does: wallet-api and the package judge what the code holds.
            const scanned = text.trim();
            setValue((current) =>
              kind === 'address' && current.trim() !== '' ? `${current.trim()}\n${scanned}` : scanned,
            );
            show({ name: 'input', kind });
          }}
        />
      );
    }
    if (view.name === 'add') {
      return (
        <>
          <p className="mb-4 text-sm leading-[1.43] text-dfxBlue-400">
            {t('Keys and recovery words never leave this device unencrypted.')}
          </p>
          <div className={card}>
            {ADD_KINDS.map((entry) => (
              <button key={entry.kind} className={row} onClick={() => startInput(entry.kind)}>
                <span className="min-w-0 flex-1 text-base font-medium">
                  {t(entry.title)}
                  <small className={sub}>{t(entry.text)}</small>
                </span>
              </button>
            ))}
          </div>
          <button className={`${secondary} mt-5`} onClick={() => show({ name: 'list' })}>
            {t('Back')}
          </button>
        </>
      );
    }
    if (view.name === 'input') {
      const kind = view.kind;
      const secret = kind === 'private-key';
      return (
        <div>
          {secret && (
            <p className="mb-4 text-sm leading-[1.43] text-dfxBlue-400">
              {t('The key is encrypted on this device with your passkey. DFX never sees it.')}
            </p>
          )}
          <label className="block text-sm font-semibold">
            {t('Name')}
            <input
              className={field}
              value={name}
              maxLength={64}
              autoComplete="off"
              required={secret}
              aria-required={secret}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="mt-4 block text-sm font-semibold">
            {t(VALUE_LABELS[kind])}
            {secret ? (
              // Masked by style, not a password field: browsers ignore autocomplete="off" on password fields and offer
              // to save the name and the key as a login in their (synced) password manager.
              <input
                className={`${field} [-webkit-text-security:disc]`}
                type="text"
                value={value}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                data-1p-ignore="true"
                data-lpignore="true"
                data-form-type="other"
                disabled={busy}
                onChange={(event) => setValue(event.target.value)}
              />
            ) : (
              <textarea
                className={`${field} min-h-[96px] break-all font-mono text-sm`}
                value={value}
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                onChange={(event) => setValue(event.target.value)}
              />
            )}
          </label>
          <div className="mt-3 flex gap-3">
            <button type="button" className={secondary} disabled={busy} onClick={() => void paste()}>
              {t('Paste')}
            </button>
            <button type="button" className={secondary} disabled={busy} onClick={() => show({ name: 'scan', kind })}>
              {t('Scan QR code')}
            </button>
          </div>
          {alert}
          <button
            type="button"
            className={`${primary} mt-5`}
            disabled={busy || value.trim() === '' || (secret && name.trim() === '')}
            onClick={() => void add(kind)}
          >
            {busy ? t('Adding…') : t('Add wallet')}
          </button>
          <button
            type="button"
            className={`${secondary} mt-3`}
            disabled={busy}
            onClick={() => {
              // A private key typed in does not stay in memory after the form is left.
              setValue('');
              show({ name: 'add' });
            }}
          >
            {t('Back')}
          </button>
        </div>
      );
    }
    if (view.name === 'rename') {
      const { item } = view;
      return (
        <div>
          <label className="block text-sm font-semibold">
            {t('Name')}
            <input
              className={field}
              value={name}
              maxLength={64}
              autoComplete="off"
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {alert}
          <button type="button" className={`${primary} mt-5`} disabled={busy} onClick={() => void rename(item)}>
            {busy ? t('Saving…') : t('Save')}
          </button>
          <button
            type="button"
            className={`${secondary} mt-3`}
            disabled={busy}
            onClick={() => show({ name: 'detail', item })}
          >
            {t('Cancel')}
          </button>
        </div>
      );
    }
    if (view.name === 'detail' || view.name === 'remove') {
      const { item } = view;
      const { wallet } = item;
      if (view.name === 'remove') {
        return (
          <>
            <p className="mb-3 text-base">
              {translate('screens/home', 'Remove {{name}} from this account?', { name: walletName(item) })}
            </p>
            <p className="mb-3 text-sm leading-[1.43] text-dfxBlue-400">
              {t(
                wallet.kind === 'private-key' || wallet.kind === 'seed'
                  ? 'Its coins stay on the blockchain. Without your own backup of the key or the recovery words you can no longer reach them.'
                  : 'Its coins stay on the blockchain. Only this view is removed.',
              )}
            </p>
            {alert}
            <button className={danger} disabled={busy} onClick={() => void remove(wallet.id)}>
              {busy ? t('Removing…') : t('Remove')}
            </button>
            <button className={`${secondary} mt-3`} disabled={busy} onClick={() => show({ name: 'detail', item })}>
              {t('Cancel')}
            </button>
          </>
        );
      }
      const addresses: ManagedWalletAddress[] = wallet.addresses.slice(0, 5);
      return (
        <>
          <p className="text-sm text-dfxBlue-400">
            {t(KIND_LABELS[wallet.kind])}
            {wallet.watchOnly && <span className={badge}>{t('Watch-only')}</span>}
          </p>
          <p className="mt-2 text-[28px] font-bold leading-[1.2]">{balanceText(item)}</p>
          {wallet.readOnlyReason === 'WatchOnly' && (
            <p className="mt-3 text-sm leading-[1.43] text-dfxBlue-400">
              {t('This wallet only shows its coins. Nothing can be sent from it.')}
            </p>
          )}
          {wallet.readOnlyReason === 'ScriptTypeNotSpendable' && (
            <p className="mt-3 text-sm leading-[1.43] text-dfxBlue-400">
              {t('Some coins of this wallet are shown but cannot be sent from here yet.')}
            </p>
          )}
          {wallet.descriptor && (
            <p className="mt-4 break-all font-mono text-sm">{shortMiddle(wallet.descriptor, 24, 12)}</p>
          )}
          {addresses.length > 0 && (
            <ul className="mt-4 space-y-1 font-mono text-sm" aria-label={t('Addresses')}>
              {addresses.map((entry) => (
                <li key={entry.address}>{shortMiddle(entry.address)}</li>
              ))}
            </ul>
          )}
          {central && (wallet.kind === 'address' || wallet.kind === 'xpub') && (
            <button className={`${secondary} mt-6`} onClick={() => startRename(item)}>
              {t('Rename wallet')}
            </button>
          )}
          {wallet.kind !== 'passkey' && (
            <button className={`${secondary} mt-6 text-dfxRedBlue-400`} onClick={() => show({ name: 'remove', item })}>
              {t('Remove wallet')}
            </button>
          )}
          <button className={`${secondary} mt-3`} onClick={() => show({ name: 'list' })}>
            {t('Back')}
          </button>
        </>
      );
    }
    return (
      <>
        {alert}
        {items === undefined ? (
          error ? (
            <button className={secondary} onClick={() => void load()}>
              {t('Try again')}
            </button>
          ) : (
            <p role="status" className="my-3 text-dfxBlue-400">
              {t('Loading…')}
            </p>
          )
        ) : (
          <ul className={card} aria-label={t('Wallets')}>
            {items.map((item) => (
              <li key={item.wallet.id} className="[&+li]:border-t [&+li]:border-dfxGray-400">
                <button className={row} onClick={() => show({ name: 'detail', item })}>
                  <span className="min-w-0 flex-1 text-base font-medium">
                    {walletName(item)}
                    {item.wallet.watchOnly && <span className={badge}>{t('Watch-only')}</span>}
                    <small className={sub}>
                      {t(KIND_LABELS[item.wallet.kind])} · {balanceText(item)}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <button className={`${primary} mt-5`} onClick={() => show({ name: 'add' })}>
          {t('Add wallet')}
        </button>
        <button className={`${secondary} mt-3`} onClick={onClose}>
          {t('Close')}
        </button>
      </>
    );
  }

  const titles: Record<View['name'], string> = {
    list: 'Wallets',
    detail: 'Wallet',
    remove: 'Remove wallet',
    rename: 'Rename wallet',
    add: 'Add wallet',
    input: 'Add wallet',
    scan: 'Scan QR code',
  };
  // Escape and the backdrop do not close the sheet while an add, a rename or a removal runs: its result stays visible.
  return (
    <PasskeySheet
      title={t(titles[view.name])}
      busy={busy}
      returnFocus={returnFocus}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div ref={content}>{body()}</div>
    </PasskeySheet>
  );
}
