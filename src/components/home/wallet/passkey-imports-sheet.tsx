import {
  IMPORT_SCRIPT_TYPES,
  normalizeImportMnemonic,
  suggestBip39Words,
  type ImportScriptType,
  type ImportedWalletEntry,
  type OpenedImportedWallet,
} from '@dfx.swiss/wallet';
import { useEffect, useRef, useState } from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeySheet from './passkey-sheet';
import type { OpenPasskey } from './passkey-session';
import { createWalletClient } from './wallet-client';

// Imported wallets (M-03 part B): existing BIP-39 recovery words as further wallets of this passkey wallet. Words,
// passphrase and name are encrypted in @dfx.swiss/wallet before wallet-api stores them; this screen keeps them only in
// component state, never in storage, the URL or a log, and clears them when it closes. Balances, history, the
// unsigned payment and the send checks come from wallet-api and the SDK; the screen only shows them.

const TYPE_LABELS: Record<ImportScriptType, string> = {
  wpkh: 'Native SegWit (BIP84)',
  tr: 'Taproot (BIP86)',
  'sh-wpkh': 'Nested SegWit (BIP49)',
  pkh: 'Legacy (BIP44)',
};

// The plain words of every refusal the SDK and wallet-api answer here. Anything else is shown as a general error.
const MESSAGES: Record<string, string> = {
  'mnemonic-empty': 'Enter the recovery words.',
  'mnemonic-word-count': 'Recovery words are 12, 15, 18, 21 or 24 words.',
  'mnemonic-checksum': 'These words do not fit together. Check each word and its order.',
  'mnemonic-electrum': 'These are Electrum recovery words. Only BIP39 recovery words can be added.',
  'invalid-import-name': 'Give the wallet a name of 1 to 64 characters.',
  'import-duplicate': 'This wallet is already in your account.',
  'import-registered-elsewhere': 'This wallet belongs to another DFX wallet. It cannot be added here.',
  'import-limit-reached': 'You can add up to 20 wallets.',
  'import-unavailable-no-prf': 'This passkey cannot open imported wallets.',
  'import-not-found': 'This wallet is no longer there.',
  'send-cancelled': 'The payment was not sent.',
};

function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown })?.code;
  return typeof code === 'string' ? code : undefined;
}

// The imported wallets only the passkey of this session can open: revoking that passkey makes them unreadable.
export async function importsOnlyThisPasskeyOpens(session: OpenPasskey | undefined): Promise<string[]> {
  const imports = session?.imports;
  if (!imports?.available || !session?.slotCredentialId) return [];
  try {
    const only = new Set(await imports.onlySlotOf(session.slotCredentialId));
    return (await imports.list())
      .filter((entry) => only.has(entry.id) && entry.readable)
      .map((entry) => (entry as Extract<ImportedWalletEntry, { readable: true }>).name);
  } catch {
    return [];
  }
}

type View = { kind: 'list' } | { kind: 'add' } | { kind: 'open'; id: string };

interface PasskeyImportsSheetProps {
  session: OpenPasskey;
  onClose: () => void;
}

export default function PasskeyImportsSheet({ session, onClose }: PasskeyImportsSheetProps): JSX.Element {
  const { translate } = useSettingsContext();
  const t = (key: string, params?: Record<string, string | number>) => translate('screens/home', key, params);
  const imports = session.imports;
  const [view, setView] = useState<View>({ kind: 'list' });
  const [entries, setEntries] = useState<ImportedWalletEntry[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const fail = (caught: unknown) => {
    if (!mounted.current) return;
    const code = codeOf(caught);
    setError(t(MESSAGES[code ?? ''] ?? 'Something went wrong. Please try again.'));
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (caught) {
      fail(caught);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const reload = () =>
    run(async () => {
      if (!imports?.available) return;
      const list = await imports.list();
      if (mounted.current) setEntries(list);
    });

  useEffect(() => {
    void reload();
  }, [imports]);

  const card = 'overflow-hidden rounded-[16px] bg-dfxGray-300';
  const row =
    'flex min-h-[60px] w-full items-center gap-3 border-0 border-dfxGray-400 px-4 py-3 text-left [&+button]:border-t focus-visible:outline focus-visible:outline-2';
  const primary =
    'min-h-[52px] w-full rounded-[12px] bg-dfxBlue-800 px-4 text-base font-semibold text-white disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
  const secondary =
    'min-h-[52px] w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base font-normal focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';

  let content: JSX.Element;
  if (!imports?.available) {
    content = (
      <p role="alert" className="text-sm leading-[1.43] text-dfxRedBlue-400">
        {t('This passkey cannot open imported wallets.')}
      </p>
    );
  } else if (view.kind === 'add') {
    content = (
      <AddImport
        session={session}
        busy={busy}
        t={t}
        onCancel={() => setView({ kind: 'list' })}
        onAdd={(input) =>
          run(async () => {
            await imports.add(input);
            if (!mounted.current) return;
            setView({ kind: 'list' });
            setEntries(await imports.list());
          })
        }
      />
    );
  } else if (view.kind === 'open') {
    content = (
      <ImportDetail
        session={session}
        id={view.id}
        t={t}
        onFail={fail}
        onBack={() => setView({ kind: 'list' })}
        onRemoved={() => {
          setView({ kind: 'list' });
          void reload();
        }}
      />
    );
  } else {
    content = (
      <>
        <p className="mb-4 text-sm leading-[1.43] text-dfxGray-800">
          {t('Add an existing Bitcoin wallet with its recovery words. It appears here next to your passkey wallet.')}
        </p>
        {entries && entries.length > 0 && (
          <div className={`${card} mb-4`}>
            {entries.map((entry) =>
              entry.readable ? (
                <button
                  key={entry.id}
                  className={row}
                  disabled={busy}
                  onClick={() => setView({ kind: 'open', id: entry.id })}
                >
                  <span className="min-w-0 flex-1 text-base font-medium">{entry.name}</span>
                </button>
              ) : (
                <div key={entry.id} className={row}>
                  <span className="min-w-0 flex-1 text-sm text-dfxBlue-400">
                    {t('This passkey cannot open this wallet.')}
                  </span>
                </div>
              ),
            )}
          </div>
        )}
        <button className={primary} disabled={busy} onClick={() => setView({ kind: 'add' })}>
          {t('Add existing wallet')}
        </button>
      </>
    );
  }

  return (
    <PasskeySheet title={t('Imported wallets')} onClose={onClose} busy={busy}>
      {error && (
        <p role="alert" className="mb-3 text-sm leading-[1.43] text-dfxRedBlue-400">
          {error}
        </p>
      )}
      {content}
      <button className={`${secondary} mt-5`} disabled={busy} onClick={onClose}>
        {t('Close')}
      </button>
    </PasskeySheet>
  );
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

function AddImport(props: {
  session: OpenPasskey;
  busy: boolean;
  t: Translate;
  onCancel: () => void;
  onAdd: (input: { mnemonic: string; passphrase?: string; name: string }) => Promise<void>;
}): JSX.Element {
  const { t } = props;
  const [words, setWords] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [withPassphrase, setWithPassphrase] = useState(false);
  const [name, setName] = useState('');

  // Nothing typed here outlives the screen.
  useEffect(
    () => () => {
      setWords('');
      setPassphrase('');
    },
    [],
  );

  let check: { ok: true; electrumLike: boolean } | { ok: false; message?: string } = { ok: false };
  try {
    if (words.trim()) check = { ok: true, electrumLike: normalizeImportMnemonic(words).electrumLike };
  } catch (caught) {
    const code = codeOf(caught);
    const index = (caught as { wordIndex?: number }).wordIndex;
    check = {
      ok: false,
      message:
        code === 'mnemonic-unknown-word' && index !== undefined
          ? t('Word {{number}} is not a recovery word.', { number: index + 1 })
          : t(MESSAGES[code ?? ''] ?? 'Check the recovery words.'),
    };
  }
  const typed = words.trim().split(/\s+/);
  const lastWord = words.endsWith(' ') ? '' : typed[typed.length - 1];
  const suggestions = !check.ok && lastWord.length >= 2 ? suggestBip39Words(lastWord, undefined, 4) : [];
  let preview: string | undefined;
  if (check.ok) {
    try {
      preview = props.session.imports?.preview({ mnemonic: words, passphrase: withPassphrase ? passphrase : '' })
        .firstAddress;
    } catch {
      preview = undefined;
    }
  }
  const nameOk = name.trim().length > 0 && [...name.trim()].length <= 64;
  const field =
    'mt-1 w-full rounded-[12px] border border-dfxGray-500 bg-white px-3 py-2 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';

  return (
    // No form element: a form loads from its URL (wallet client rule); the Add button submits.
    <div>
      <label className="block text-sm font-semibold">
        {t('Recovery words')}
        <textarea
          className={`${field} min-h-[96px]`}
          value={words}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => setWords(event.target.value)}
        />
      </label>
      {suggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2" aria-label={t('Suggestions')}>
          {suggestions.map((word) => (
            <button
              key={word}
              type="button"
              className="rounded-[8px] bg-dfxGray-300 px-2 py-1 text-sm"
              onClick={() => setWords(`${words.slice(0, words.length - lastWord.length)}${word} `)}
            >
              {word}
            </button>
          ))}
        </div>
      )}
      {!check.ok && check.message && <p className="mt-2 text-sm text-dfxRedBlue-400">{check.message}</p>}
      {check.ok && check.electrumLike && (
        <p role="note" className="mt-2 text-sm text-dfxGray-800">
          {t(
            'These words could also come from Electrum. If they do, this wallet will show other addresses than Electrum.',
          )}
        </p>
      )}
      <label className="mt-4 flex items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="h-[22px] w-[22px] accent-dfxBlue-800"
          checked={withPassphrase}
          onChange={(event) => setWithPassphrase(event.target.checked)}
        />
        {t('This wallet uses a BIP39 passphrase (advanced)')}
      </label>
      {withPassphrase && (
        <label className="mt-2 block text-sm font-semibold">
          {t('BIP39 passphrase')}
          <input
            className={field}
            type="password"
            value={passphrase}
            autoComplete="off"
            onChange={(event) => setPassphrase(event.target.value)}
          />
          <small className="mt-1 block font-normal text-dfxBlue-400">
            {t('Only if you set one in the other wallet. A different passphrase opens a different, empty wallet.')}
          </small>
        </label>
      )}
      {preview && (
        <p className="mt-4 break-all text-sm">
          {t('First address')}: <b>{preview}</b>
          <small className="mt-1 block text-dfxBlue-400">{t('Compare it with the other wallet.')}</small>
        </p>
      )}
      <label className="mt-4 block text-sm font-semibold">
        {t('Name')}
        <input className={field} value={name} maxLength={64} onChange={(event) => setName(event.target.value)} />
      </label>
      <div className="mt-4 rounded-[16px] bg-[#eef2f8] p-4 text-sm leading-[1.43] text-dfxGray-800">
        <p>{t('Your words are encrypted on this device. DFX only stores encrypted data and cannot read it.')}</p>
        <p className="mt-2">
          {t(
            'If you lose all your passkeys, DFX cannot open this wallet any more. Keep your recovery words: with them you can add the wallet again.',
          )}
        </p>
        <p className="mt-2">{t("To show the balance, the app asks DFX for this wallet's addresses.")}</p>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <button
          type="button"
          className="min-h-[52px] rounded-[12px] border border-dfxGray-500 bg-white px-4"
          disabled={props.busy}
          onClick={props.onCancel}
        >
          {t('Cancel')}
        </button>
        <button
          type="button"
          className="min-h-[52px] rounded-[12px] bg-dfxBlue-800 px-4 font-semibold text-white disabled:bg-dfxGray-400 disabled:text-dfxGray-800"
          disabled={props.busy || !check.ok || !nameOk}
          onClick={() => void props.onAdd({ mnemonic: words, passphrase: withPassphrase ? passphrase : '', name })}
        >
          {t('Add')}
        </button>
      </div>
    </div>
  );
}

interface Balances {
  [type: string]: number;
}

function sats(value: number): string {
  return `${(value / 1e8).toFixed(8)} BTC`;
}

// A BTC amount as typed (up to 8 decimals, dot or comma) in integer satoshis, without floating point; undefined
// for anything else.
export function btcToSats(text: string): number | undefined {
  const match = /^(\d{1,8})(?:[.,](\d{1,8}))?$/.exec(text.trim());
  if (!match) return undefined;
  const value = Number(match[1]) * 1e8 + Number((match[2] ?? '').padEnd(8, '0'));
  return value > 0 ? value : undefined;
}

interface HistoryRow {
  txid: string;
  netAmount: number;
  confirmed: boolean;
}

function ImportDetail(props: {
  session: OpenPasskey;
  id: string;
  t: Translate;
  onFail: (error: unknown) => void;
  onBack: () => void;
  onRemoved: () => void;
}): JSX.Element {
  const { t, session } = props;
  const imports = session.imports;
  const [opened, setOpened] = useState<OpenedImportedWallet>();
  const [balances, setBalances] = useState<Balances>();
  const [history, setHistory] = useState<HistoryRow[]>();
  const [receiveType, setReceiveType] = useState<ImportScriptType>('wpkh');
  const [receive, setReceive] = useState<string>();
  const [words, setWords] = useState<{ words: string[]; passphrase: string }>();
  const [wordsAcknowledged, setWordsAcknowledged] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [destination, setDestination] = useState('');
  const [amount, setAmount] = useState('');
  const [review, setReview] = useState<{ amount: number; fee: number; destination: string; resolve: (ok: boolean) => void }>();
  const [sent, setSent] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const wallet = await (imports as NonNullable<typeof imports>).open(props.id);
        if (!current) return;
        setOpened(wallet);
        const next: Balances = {};
        for (const type of IMPORT_SCRIPT_TYPES) {
          next[type] = (await (imports as NonNullable<typeof imports>).account(props.id, type)).balance.total;
        }
        const all = await (imports as NonNullable<typeof imports>).account(props.id, undefined, 20);
        if (!current) return;
        setBalances(next);
        setHistory(all.history.map(({ txid, netAmount, confirmed }) => ({ txid, netAmount, confirmed })));
      } catch (caught) {
        if (current) props.onFail(caught);
      }
    })();
    return () => {
      current = false;
      // The words shown stay only while this screen is open.
      setWords(undefined);
    };
  }, [props.id]);

  useEffect(() => {
    if (!opened || !imports) return;
    let current = true;
    imports
      .nextAddress(opened, 0, receiveType)
      .then((address) => current && setReceive(address))
      .catch((caught) => current && props.onFail(caught));
    return () => {
      current = false;
    };
  }, [opened, receiveType]);

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (caught) {
      props.onFail(caught);
    } finally {
      setBusy(false);
    }
  };

  const send = () =>
    act(async () => {
      // The send button exists only once the wallet is open, and this screen only with imports.
      const wallet = opened as OpenedImportedWallet;
      const source = imports as NonNullable<typeof imports>;
      const sender = createWalletClient().importSend(session, wallet);
      const result = await sender.send(
        {
          addresses: await source.spendableAddresses(wallet),
          changeAddress: await source.nextAddress(wallet, 1),
          destination: destination.trim(),
          amount: btcToSats(amount) as number,
          feeRate: 'normal',
        },
        (prepared) =>
          new Promise<boolean>((resolve) =>
            setReview({
              amount: prepared.prepare.amount,
              fee: prepared.prepare.fee,
              destination: prepared.prepare.destination,
              resolve,
            }),
          ),
      );
      setReview(undefined);
      setSent(result.txid);
    });

  const button = 'min-h-[44px] rounded-[12px] border border-dfxGray-500 bg-white px-3 text-sm';
  const field =
    'mt-1 w-full rounded-[12px] border border-dfxGray-500 bg-white px-3 py-2 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';

  if (!opened) return <p className="text-sm text-dfxBlue-400">{t('Opening the wallet…')}</p>;

  return (
    <div>
      <button className={`${button} mb-3`} onClick={props.onBack}>
        {t('Back')}
      </button>
      <h3 className="text-lg font-semibold">{opened.name}</h3>
      <ul className="mt-3 space-y-1 text-sm" aria-label={t('Balance')}>
        {IMPORT_SCRIPT_TYPES.map((type) => (
          <li key={type} className="flex justify-between gap-2">
            <span>{t(TYPE_LABELS[type])}</span>
            <b>{balances ? sats(balances[type]) : '…'}</b>
          </li>
        ))}
      </ul>
      {balances && IMPORT_SCRIPT_TYPES.some((type) => !imports?.canSpend(type) && balances[type] > 0) && (
        <p role="note" className="mt-2 text-sm text-dfxGray-800">
          {t(
            'Coins on Taproot, Nested SegWit and Legacy addresses are shown but cannot be sent from this app yet. To move them, use the recovery words in another wallet.',
          )}
        </p>
      )}

      <h4 className="mt-5 text-sm font-semibold">{t('History')}</h4>
      {history && history.length === 0 && <p className="mt-1 text-sm text-dfxBlue-400">{t('No transactions yet.')}</p>}
      {history && history.length > 0 && (
        <ul className="mt-1 space-y-1 text-sm" aria-label={t('History')}>
          {history.map((entry) => (
            <li key={entry.txid} className="flex justify-between gap-2">
              <span className="truncate">{entry.confirmed ? entry.txid.slice(0, 12) : t('Pending')}</span>
              <b className={entry.netAmount < 0 ? 'text-dfxRedBlue-400' : 'text-dfxGreen-300'}>
                {entry.netAmount > 0 ? '+' : ''}
                {sats(entry.netAmount)}
              </b>
            </li>
          ))}
        </ul>
      )}

      <h4 className="mt-5 text-sm font-semibold">{t('Receive')}</h4>
      <select
        className={field}
        value={receiveType}
        aria-label={t('Address type')}
        onChange={(event) => setReceiveType(event.target.value as ImportScriptType)}
      >
        {IMPORT_SCRIPT_TYPES.map((type) => (
          <option key={type} value={type}>
            {t(TYPE_LABELS[type])}
          </option>
        ))}
      </select>
      {receive && <p className="mt-2 break-all text-sm font-semibold">{receive}</p>}
      {receiveType !== 'wpkh' && (
        <p className="mt-1 text-sm text-dfxGray-800">
          {t('Coins sent to this address type cannot be sent from this app yet.')}
        </p>
      )}

      <h4 className="mt-5 text-sm font-semibold">{t('Send')}</h4>
      {sent ? (
        <p role="status" className="mt-2 break-all text-sm text-dfxGreen-300">
          {t('Sent. Transaction: {{txid}}', { txid: sent })}
        </p>
      ) : review ? (
        <div className="mt-2 rounded-[16px] bg-dfxGray-300 p-4 text-sm">
          <p className="break-all">
            {t('To')}: <b>{review.destination}</b>
          </p>
          <p>
            {t('Amount')}: <b>{sats(review.amount)}</b>
          </p>
          <p>
            {t('Network fee')}: <b>{sats(review.fee)}</b>
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              className={button}
              onClick={() => {
                review.resolve(false);
                setReview(undefined);
              }}
            >
              {t('Cancel')}
            </button>
            <button className={`${button} bg-dfxBlue-800 text-white`} onClick={() => review.resolve(true)}>
              {t('Confirm and send')}
            </button>
          </div>
        </div>
      ) : (
        <div>
          <label className="mt-2 block text-sm">
            {t('Recipient address')}
            <input className={field} value={destination} onChange={(event) => setDestination(event.target.value)} />
          </label>
          <label className="mt-2 block text-sm">
            {t('Amount in BTC')}
            <input
              className={field}
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          <button
            type="button"
            className={`${button} mt-3 w-full`}
            disabled={busy || !destination.trim() || btcToSats(amount) === undefined}
            onClick={() => void send()}
          >
            {t('Review payment')}
          </button>
        </div>
      )}

      <h4 className="mt-5 text-sm font-semibold">{t('Recovery words')}</h4>
      {words ? (
        <div className="mt-2 rounded-[16px] bg-dfxGray-300 p-4 text-sm">
          <ol className="grid grid-cols-2 gap-1">
            {words.words.map((word, index) => (
              <li key={`${index}-${word}`}>
                {index + 1}. {word}
              </li>
            ))}
          </ol>
          {words.passphrase && (
            <p className="mt-2">
              {t('BIP39 passphrase')}: <b>{words.passphrase}</b>
            </p>
          )}
          <button className={`${button} mt-3`} onClick={() => setWords(undefined)}>
            {t('Hide')}
          </button>
        </div>
      ) : (
        <div className="mt-2">
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="h-[22px] w-[22px] accent-dfxBlue-800"
              checked={wordsAcknowledged}
              onChange={(event) => setWordsAcknowledged(event.target.checked)}
            />
            {t('Anyone who sees these words can take the coins. Show them only where nobody watches.')}
          </label>
          <button
            className={`${button} mt-2`}
            disabled={!wordsAcknowledged || busy}
            onClick={() =>
              void act(async () => setWords(await (imports as NonNullable<typeof imports>).revealWords(props.id)))
            }
          >
            {t('Show recovery words')}
          </button>
        </div>
      )}

      <h4 className="mt-5 text-sm font-semibold">{t('Remove')}</h4>
      {confirmRemove ? (
        <div className="mt-2 text-sm">
          <p>{t('To add this wallet again later, you need its recovery words. Remove it now?')}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button className={button} onClick={() => setConfirmRemove(false)}>
              {t('Cancel')}
            </button>
            <button
              className={`${button} bg-dfxRedBlue-400 text-white`}
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await (imports as NonNullable<typeof imports>).remove(props.id);
                  props.onRemoved();
                })
              }
            >
              {t('Remove wallet')}
            </button>
          </div>
        </div>
      ) : (
        <button className={`${button} mt-2 text-dfxRedBlue-400`} onClick={() => setConfirmRemove(true)}>
          {t('Remove wallet')}
        </button>
      )}
    </div>
  );
}
