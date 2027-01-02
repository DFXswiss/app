import {
  IMPORT_SCRIPT_TYPES,
  MAX_IMPORTED_WALLETS,
  normalizeImportMnemonic,
  normalizeImportName,
  suggestBip39Words,
  type ImportScriptType,
  type ImportedWalletEntry,
  type ImportedWallets,
  type OpenedImportedWallet,
} from '@dfx.swiss/wallet';
import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  PASSKEY_PASSWORD_EMPTY,
  PASSKEY_PASSWORD_LABEL,
  PASSKEY_PASSWORD_UNLOCK,
  passkeyPasswordError,
  PasskeyPasswordUsername,
} from './passkey-password';
import {
  PASSKEY_APP_ERROR_TEXTS,
  PASSKEY_ERROR_PREPARE_ENDED,
  PASSKEY_ERROR_SIGN_CHECK_REFUSED,
  PASSKEY_ERROR_SWAP_CHANGED,
} from './passkey-error-text';
import { holdWalletLock } from './passkey-guard';
import { useSubmittedPayment, type LoadPayment } from './passkey-payment-status';
import { PAYMENT_MISMATCH } from './passkey-send-review';
import PasskeySheet from './passkey-sheet';
import {
  getOpenPasskey,
  keepReplacedImports,
  sameSession,
  updateOpenPasskey,
  wipeImports,
  type OpenPasskey,
} from './passkey-session';
import { outgoingPaymentOf } from './passkey-spendable';
import {
  checkedSubmit,
  endedNote,
  FEE_CHANGED_NOTE,
  IMPORT_NOT_FINAL_HINT,
  keptPaymentTxid,
  PAYMENT_MAY_HAVE_BEEN_SENT,
  PAYMENT_NOT_FINAL,
  PAYMENT_REFUSED,
  PAYMENT_RESUBMIT_HINT,
  paymentAlreadyOut,
  paymentFailure,
  paymentSettled,
  PREPARED_AGAIN,
  prepareEnded,
  retryKeptPayment,
  sentNotFinal,
  submitFailureCode,
} from './passkey-submit';
import {
  createWalletClient,
  type BitcoinSubmitFailure,
  type PreparedBitcoinSend,
  type WalletClient,
} from './wallet-client';

// Imported wallets (M-03 part B): existing BIP-39 recovery words as further wallets of this passkey wallet. Words,
// passphrase and name are encrypted in @dfx.swiss/wallet before wallet-api stores them; this screen keeps them only in
// component state, never in storage, the URL or a log, and an opened key ring is wiped when its screen closes.
// Balances, history, the unsigned payment and the send checks come from wallet-api and the SDK; the screen only shows
// them.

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
  'import-registered-elsewhere': 'This wallet belongs to another DFX Web Wallet. It cannot be added here.',
  'import-limit-reached': 'You can add up to {{count}} wallets.',
  'import-unavailable-no-prf': 'This passkey cannot open imported wallets.',
  'import-not-found': 'This wallet is no longer there.',
  'import-syncing': 'This wallet is still being read. Please try again in a moment.',
  'import-payment-pending':
    'A payment from this wallet is not final yet. You can remove the wallet once it is confirmed.',
  'send-cancelled': 'The payment was not sent.',
  // A payment from an import: wallet-api's and the SDK's refusals before anything was signed.
  InsufficientFunds: 'The amount and the network fee are more than the balance of this wallet.',
  DestinationInvalid: 'This is not a Bitcoin address of this network.',
  DestinationWrongNetwork: 'This is not a Bitcoin address of this network.',
  AmountInvalid: 'Enter an amount in BTC.',
  'invalid-amount': 'Enter an amount in BTC.',
  AccountSyncPending: 'The balance is being updated. Please try again in a moment.',
  'prepare-mismatch': PAYMENT_MISMATCH,
  'txid-mismatch': PAYMENT_MISMATCH,
  // A refusal between the confirmation and the signature: the prepared payment can no longer be sent (also after it was
  // prepared again once, `send`), it changed (@dfx.swiss/wallet 2.0.0-beta.10, DFXswiss/packages#405), or the app's check
  // before the signature refused (wallet-client.ts openSessionCheck). Nothing was signed, and the package released it.
  PrepareExpired: PASSKEY_ERROR_PREPARE_ENDED,
  PrepareNotFound: PASSKEY_ERROR_PREPARE_ENDED,
  'prepare-expired': PASSKEY_ERROR_PREPARE_ENDED,
  'prepare-changed': PASSKEY_ERROR_SWAP_CHANGED,
  'sign-check-refused': PASSKEY_ERROR_SIGN_CHECK_REFUSED,
};

function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown })?.code;
  return typeof code === 'string' ? code : undefined;
}

// wallet-api's sentence for the user of a refusal (`userMessage`): on the ApiException of a refused prepare, or on the
// `refusal` of a BitcoinSubmitError.
function userMessageOf(error: unknown): string | undefined {
  const own = (error as { userMessage?: unknown })?.userMessage;
  const refusal = (error as { refusal?: { userMessage?: unknown } })?.refusal?.userMessage;
  const message = typeof own === 'string' ? own : refusal;
  return typeof message === 'string' && message.trim() !== '' ? message : undefined;
}

// A text the wallet modules throw as `new Error(text)` themselves (PASSKEY_APP_ERROR_TEXTS), for example the passkey
// gate's sentences when the confirmation of a payment was cancelled or failed: nothing was sent, and the text says so.
function appTextOf(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : undefined;
  return message !== undefined && PASSKEY_APP_ERROR_TEXTS.includes(message) ? message : undefined;
}

// The SDK's rule for a kept payment, as every payment page reads it (paymentFailure): submit it again only when its
// outcome is unknown or wallet-api says it may retry.
function canResubmit(failure: BitcoinSubmitFailure): boolean {
  return paymentFailure(failure).retry;
}

// The line below the headline of a kept payment ("The payment may have been sent." or "The payment was refused."): the
// text paymentFailure chooses when it is not that headline, else none.
function keptReason(failure: BitcoinSubmitFailure): string | undefined {
  const { text } = paymentFailure(failure);
  return text === PAYMENT_MAY_HAVE_BEEN_SENT || text === PAYMENT_REFUSED ? undefined : text;
}

// The imported wallets only the passkey of this session can open: revoking that passkey makes them unreadable.
// Undefined when they could not be checked, so the revoke sheet warns in general terms instead of saying nothing: a PRF
// session a reload restored holds no imports to check. A password session never has a slot of this passkey (its imports
// open with the password), and a passkey without a second PRF output has none either.
// Without the switch walletSeedImport the block sheet stays as before: no lookup and no warning about imports.
export async function importsOnlyThisPasskeyOpens(session: OpenPasskey | undefined): Promise<string[] | undefined> {
  if (!FeatureFlags.walletSeedImport || !session || session.password) return [];
  const imports = session.imports;
  if (!imports) return undefined;
  if (!imports.available || !session.slotCredentialId) return [];
  try {
    const only = new Set(await imports.onlySlotOf(session.slotCredentialId));
    return (await imports.list())
      .filter((entry) => only.has(entry.id) && entry.readable)
      .map((entry) => (entry as Extract<ImportedWalletEntry, { readable: true }>).name);
  } catch {
    return undefined;
  }
}

// Puts imported seeds opened with a renewed password key into the open session, so the lock and the sign-out wipe them
// with it. An answer for a session that is no longer open is wiped instead. The payments of the imports they replace
// move with them, so a payment being sent or kept still blocks a second one; the replaced ones are wiped once no payment
// of theirs is being sent any more (its signing ring belongs to them).
export function attachImports(session: OpenPasskey, next: ImportedWallets | undefined): void {
  if (!next) return;
  const current = getOpenPasskey();
  if (!current || !sameSession(current, session)) {
    next.wipe();
    return;
  }
  const previous = current.imports;
  updateOpenPasskey(session, { imports: next });
  if (!previous || previous === next) return;
  const payments = storedPayments.get(previous);
  if (payments) storedPayments.set(next, payments);
  const inFlight = [...(payments?.values() ?? [])].flatMap((payment) =>
    payment.kind === 'sending' ? [payment.settled] : [],
  );
  if (inFlight.length === 0) {
    wipeImports(previous);
    return;
  }
  // Until then they go with the new imports: a lock or sign-out meanwhile wipes them at once (wipeImports).
  void Promise.all(inFlight).then(keepReplacedImports(next, previous));
}

// The texts that name the factor of the account: a password account never reads that its passkey cannot do something
// (CONTRIBUTING.md, "Password wallets are equal to PRF wallets").
const LOSS_NOTE = {
  passkey:
    'If you lose all your passkeys, DFX cannot open this wallet any more. Keep your recovery words: with them you can add the wallet again.',
  password:
    'If you forget your password, DFX cannot open this wallet any more. Keep your recovery words: with them you can add the wallet again.',
};
const UNREADABLE = {
  passkey: 'This passkey cannot open this wallet.',
  password: 'Your password cannot open this wallet.',
};
export const IMPORTS_PASSWORD_INTRO = 'Enter your password to open your imported wallets.';
export const IMPORTS_SIGN_IN_AGAIN = 'Sign in with your passkey again to open your imported wallets.';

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
  // A payment or another action of the opened wallet is running: the sheet stays open until it ends.
  const [detailBusy, setDetailBusy] = useState(false);
  const [removing, setRemoving] = useState<string>();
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
    const mapped = MESSAGES[code ?? ''];
    // A refusal without its own text here shows wallet-api's sentence for the user, a text of the wallet modules itself;
    // anything else the general error.
    const text = mapped ?? userMessageOf(caught) ?? appTextOf(caught) ?? 'Something went wrong. Please try again.';
    setError(t(text, { count: MAX_IMPORTED_WALLETS }));
  };

  // Every change of view starts without the message of the previous one.
  const go = (next: View) => {
    setError(undefined);
    setRemoving(undefined);
    setView(next);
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

  const blocked = busy || detailBusy;
  const close = () => {
    if (!blocked) onClose();
  };

  const card = 'overflow-hidden rounded-[16px] bg-dfxGray-300';
  const row =
    'flex min-h-[60px] w-full items-center gap-3 border-0 border-dfxGray-400 px-4 py-3 text-left [&+*]:border-t focus-visible:outline focus-visible:outline-2';
  const primary =
    'min-h-[52px] w-full rounded-[12px] bg-dfxBlue-800 px-4 text-base font-semibold text-white disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
  const small = 'min-h-[44px] rounded-[12px] border border-dfxGray-500 bg-white px-3 text-sm';

  let content: JSX.Element;
  if (!imports?.available && session.password) {
    // A password account whose password key is not in memory (opened from the device): it asks for the password.
    content = <ImportsPassword session={session} t={t} onBusy={setDetailBusy} />;
  } else if (!imports) {
    // A session a reload restored keeps no slot key: a new passkey sign-in brings it back.
    content = (
      <p role="status" className="text-sm leading-[1.43] text-dfxGray-800">
        {t(IMPORTS_SIGN_IN_AGAIN)}
      </p>
    );
  } else if (!imports.available) {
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
        onCancel={() => go({ kind: 'list' })}
        onAdd={(input) =>
          run(async () => {
            await imports.add(input);
            if (!mounted.current) return;
            go({ kind: 'list' });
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
        onClearError={() => setError(undefined)}
        onBusy={setDetailBusy}
        onBack={() => go({ kind: 'list' })}
        onRemoved={() => {
          go({ kind: 'list' });
          void reload();
        }}
      />
    );
  } else {
    content = (
      <>
        <p className="mb-4 text-sm leading-[1.43] text-dfxGray-800">
          {t('Add an existing Bitcoin wallet with its recovery words. It appears here next to your DFX Web Wallet.')}
        </p>
        {entries && entries.length > 0 && (
          <div className={`${card} mb-4`}>
            {entries.map((entry) =>
              entry.readable ? (
                <button
                  key={entry.id}
                  className={row}
                  disabled={busy}
                  onClick={() => go({ kind: 'open', id: entry.id })}
                >
                  <span className="min-w-0 flex-1 text-base font-medium">{entry.name}</span>
                </button>
              ) : (
                // An import this passkey cannot open can still be removed; removing it needs no key.
                <div key={entry.id} className={`${row} flex-wrap`}>
                  <span className="min-w-0 flex-1 text-sm text-dfxBlue-400">
                    {t(UNREADABLE[session.password ? 'password' : 'passkey'])}
                  </span>
                  {removing === entry.id ? (
                    <div className="w-full text-sm">
                      <p>{t('To add this wallet again later, you need its recovery words. Remove it now?')}</p>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <button className={small} disabled={busy} onClick={() => setRemoving(undefined)}>
                          {t('Cancel')}
                        </button>
                        <button
                          className={`${small} bg-dfxRedBlue-400 text-white`}
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await imports.remove(entry.id);
                              if (!mounted.current) return;
                              setRemoving(undefined);
                              setEntries(await imports.list());
                            })
                          }
                        >
                          {t('Remove wallet')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      className={`${small} text-dfxRedBlue-400`}
                      disabled={busy}
                      onClick={() => setRemoving(entry.id)}
                    >
                      {t('Remove wallet')}
                    </button>
                  )}
                </div>
              ),
            )}
          </div>
        )}
        <button className={primary} disabled={busy} onClick={() => go({ kind: 'add' })}>
          {t('Add existing wallet')}
        </button>
      </>
    );
  }

  return (
    <PasskeySheet title={t('Imported wallets')} onClose={close} busy={blocked} mark="passkey-imports-sheet">
      {error && (
        <p role="alert" className="mb-3 text-sm leading-[1.43] text-dfxRedBlue-400">
          {error}
        </p>
      )}
      {content}
    </PasskeySheet>
  );
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

// The password step of a password account whose password key is not in memory: the password goes straight to the
// wallet package, which brings the key back into the session's password wallet; it is never stored or sent. The screen
// then shows the imported wallets of the session.
function ImportsPassword(props: { session: OpenPasskey; t: Translate; onBusy: (busy: boolean) => void }): JSX.Element {
  const { session, t, onBusy } = props;
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const submit = async () => {
    if (!password) {
      setError(t(PASSKEY_PASSWORD_EMPTY));
      return;
    }
    setBusy(true);
    onBusy(true);
    setError(undefined);
    try {
      attachImports(session, await createWalletClient().openImportsWithPassword(session, password));
    } catch (caught) {
      if (mounted.current) setError(t(passkeyPasswordError(caught) ?? 'Something went wrong. Please try again.'));
    } finally {
      onBusy(false);
      if (mounted.current) setBusy(false);
    }
  };

  return (
    // No form element: a form loads from its URL (wallet client rule); the button submits.
    <div>
      <p className="mb-4 text-sm leading-[1.43] text-dfxGray-800">{t(IMPORTS_PASSWORD_INTRO)}</p>
      <PasskeyPasswordUsername accountId={session.accountId} />
      <label className="block text-sm font-semibold">
        {t(PASSKEY_PASSWORD_LABEL)}
        <input
          className="mt-1 w-full rounded-[12px] border border-dfxGray-500 bg-white px-3 py-2 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
          type="password"
          value={password}
          autoComplete="current-password"
          disabled={busy}
          aria-invalid={error ? true : undefined}
          onChange={(event) => setPassword(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !busy) void submit();
          }}
        />
      </label>
      {error && (
        <p role="alert" className="mt-2 text-sm leading-[1.43] text-dfxRedBlue-400">
          {error}
        </p>
      )}
      <button
        className="mt-4 min-h-[52px] w-full rounded-[12px] bg-dfxBlue-800 px-4 text-base font-semibold text-white disabled:bg-dfxGray-400 disabled:text-dfxGray-800"
        disabled={busy}
        onClick={() => void submit()}
      >
        {t(PASSKEY_PASSWORD_UNLOCK)}
      </button>
    </div>
  );
}

type WordCheck = { ok: true; electrumLike: boolean } | { ok: false; code?: string; index?: number };

function checkWords(words: string): WordCheck {
  if (!words.trim()) return { ok: false };
  try {
    return { ok: true, electrumLike: normalizeImportMnemonic(words).electrumLike };
  } catch (caught) {
    return { ok: false, code: codeOf(caught), index: (caught as { wordIndex?: number }).wordIndex };
  }
}

function nameValid(name: string): boolean {
  try {
    normalizeImportName(name);
    return true;
  } catch {
    return false;
  }
}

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
  const usedPassphrase = withPassphrase ? passphrase : '';

  // The words are checked and the first address derived (PBKDF2 and BIP-32) only when words or passphrase change,
  // not on every keystroke in another field.
  const check = useMemo(() => checkWords(words), [words]);
  const preview = useMemo(() => {
    if (!check.ok) return undefined;
    try {
      return props.session.imports?.preview({ mnemonic: words, passphrase: usedPassphrase }).firstAddress;
    } catch {
      return undefined;
    }
  }, [check.ok, words, usedPassphrase]);

  let message: string | undefined;
  if (!check.ok && check.code === 'mnemonic-unknown-word' && check.index !== undefined) {
    message = t('Word {{number}} is not a recovery word.', { number: check.index + 1 });
  } else if (!check.ok && words.trim()) {
    message = t(MESSAGES[check.code ?? ''] ?? 'Check the recovery words.');
  }
  // The word being typed: the last run of letters, unless the text ends in any space, tab or line break.
  const lastWord = /(\S+)$/.exec(words)?.[1] ?? '';
  const suggestions = !check.ok && lastWord.length >= 2 ? suggestBip39Words(lastWord, undefined, 4) : [];
  const nameOk = nameValid(name);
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
          aria-invalid={message ? true : undefined}
          aria-describedby="passkey-import-words-check"
          onChange={(event) => setWords(event.target.value)}
        />
      </label>
      {suggestions.length > 0 && (
        <div role="group" className="mt-2 flex flex-wrap gap-2" aria-label={t('Suggestions')}>
          {suggestions.map((word) => (
            <button
              key={word}
              type="button"
              className="rounded-[8px] bg-dfxGray-300 px-2 py-1 text-sm"
              onClick={() => setWords(`${words.replace(/\S+$/, '')}${word} `)}
            >
              {word}
            </button>
          ))}
        </div>
      )}
      <div id="passkey-import-words-check" aria-live="polite">
        {message && <p className="mt-2 text-sm text-dfxRedBlue-400">{message}</p>}
        {check.ok && check.electrumLike && (
          <p role="note" className="mt-2 text-sm text-dfxGray-800">
            {t(
              'These words could also come from Electrum. If they do, this wallet will show other addresses than Electrum.',
            )}
          </p>
        )}
      </div>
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
          {/* Masked by style, not a password field: browsers ignore autocomplete="off" on password fields and offer to
              save the passphrase as a login in their (synced) password manager. */}
          <input
            className={`${field} [-webkit-text-security:disc]`}
            type="text"
            value={passphrase}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore="true"
            data-lpignore="true"
            data-form-type="other"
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
        <input className={field} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {name && !nameOk && <p className="mt-2 text-sm text-dfxRedBlue-400">{t(MESSAGES['invalid-import-name'])}</p>}
      <div className="mt-4 rounded-[16px] bg-[#eef2f8] p-4 text-sm leading-[1.43] text-dfxGray-800">
        <p>{t('Your words are encrypted on this device. DFX only stores encrypted data and cannot read it.')}</p>
        <p className="mt-2">{t(LOSS_NOTE[props.session.password ? 'password' : 'passkey'])}</p>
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
          onClick={() => void props.onAdd({ mnemonic: words, passphrase: usedPassphrase, name })}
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

interface Review {
  destination: string;
  amount: number;
  fee: number;
}

// A confirmed payment that could no longer be sent, and what ended it (endedNote).
type EndedReview = Review & { note?: string };

// What the confirmation shows: the payment as the SDK decoded and checked it from the PSBT on this device (the
// outputs that are not own change, and the fee), never wallet-api's own figures.
function reviewOf(prepared: PreparedBitcoinSend): Review {
  const paid = prepared.summary.outputs.filter((output) => !output.change);
  return {
    destination: paid.map((output) => String(output.address)).join(', '),
    amount: paid.reduce((sum, output) => sum + Number(output.amount), 0),
    fee: Number(prepared.summary.fee),
  };
}

type ImportSender = ReturnType<WalletClient['importSend']>;

// A payment that failed after signing: BitcoinSend keeps it; only submit() of the same payment may follow.
interface KeptPayment {
  sender: ImportSender;
  failure: BitcoinSubmitFailure;
  review: Review;
}

// The payment of an import from the moment the user confirms it: being sent, kept after a failed submit, or sent (shown
// once by the next screen when the screen that sent it was closed meanwhile).
type StoredPayment =
  | { kind: 'sending'; review: Review; settled: Promise<void> }
  | { kind: 'kept'; payment: KeptPayment }
  | { kind: 'sent'; txid: string };

// The payments of a session's imports, by import id, outside the screen: leaving the screen or the sheet, or a page
// change that closes it, never drops one, so no second payment can start for that wallet while one is being sent or
// kept. They end with the session (its ImportedWallets object), on success, or when a refused one is dropped.
const storedPayments = new WeakMap<object, Map<string, StoredPayment>>();

// The desk follows the payments of the imports (useSyncExternalStore): a payment that starts or ends changes the version.
const paymentListeners = new Set<() => void>();
let paymentsVersion = 0;

export function importPaymentsChanged(): void {
  paymentsVersion += 1;
  paymentListeners.forEach((listener) => listener());
}

export function subscribeImportPayments(listener: () => void): () => void {
  paymentListeners.add(listener);
  return () => {
    paymentListeners.delete(listener);
  };
}

export function importPaymentsVersion(): number {
  return paymentsVersion;
}

// Whether a payment of the session's imports is being sent, also after a page change closed its sheet: the desk then
// blocks "Use another passkey" and "Block passkey", as for its own payment.
export function importPaymentInFlight(session: OpenPasskey | undefined): boolean {
  const payments = session?.imports ? storedPayments.get(session.imports) : undefined;
  return payments !== undefined && [...payments.values()].some((payment) => payment.kind === 'sending');
}

export function paymentsOf(imports: object): Map<string, StoredPayment> {
  let payments = storedPayments.get(imports);
  if (!payments) {
    payments = new Map();
    storedPayments.set(imports, payments);
  }
  return payments;
}

function ImportDetail(props: {
  session: OpenPasskey;
  id: string;
  t: Translate;
  onFail: (error: unknown) => void;
  onClearError: () => void;
  onBusy: (busy: boolean) => void;
  onBack: () => void;
  onRemoved: () => void;
}): JSX.Element {
  const { t, session } = props;
  // This screen exists only while the session has imports (the sheet shows it only then).
  const imports = session.imports as NonNullable<OpenPasskey['imports']>;
  const [opened, setOpened] = useState<OpenedImportedWallet>();
  const [balances, setBalances] = useState<Balances>();
  const [history, setHistory] = useState<HistoryRow[]>();
  const [receive, setReceive] = useState<string>();
  const [words, setWords] = useState<{ words: string[]; passphrase: string }>();
  const [wordsAcknowledged, setWordsAcknowledged] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [destination, setDestination] = useState('');
  const [amount, setAmount] = useState('');
  // `ended`: the confirmed payment that could no longer be sent, while the one prepared again for it shows.
  const [review, setReview] = useState<Review & { resolve: (ok: boolean) => void; ended?: EndedReview }>();
  const [payment, setPayment] = useState<StoredPayment | undefined>(() => paymentsOf(imports).get(props.id));
  const [busy, setBusy] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const openedRef = useRef<OpenedImportedWallet | undefined>(undefined);
  const reviewRef = useRef<((ok: boolean) => void) | undefined>(undefined);
  const busyRef = useRef(false);
  const closed = useRef(false);
  const removeConfirmation = useRef<HTMLDivElement>(null);

  useEffect(() => {
    props.onBusy(busy);
  }, [busy]);

  // The remove question and both of its buttons stay in view when they open at the end of the sheet, also when the
  // balances and history above arrive while it is open and push it down.
  useEffect(() => {
    if (confirmRemove) removeConfirmation.current?.scrollIntoView?.({ block: 'nearest' });
  }, [confirmRemove, balances, history]);

  // Records the payment for this wallet outside the screen; this screen shows it while it is open. A sent payment is
  // kept for the next screen only when this one was closed before it was sent.
  const record = (next: StoredPayment | undefined) => {
    const payments = paymentsOf(imports);
    if (next && !(next.kind === 'sent' && !closed.current)) payments.set(props.id, next);
    else payments.delete(props.id);
    importPaymentsChanged();
    if (closed.current) return;
    setPayment(next);
    // A payment closes an open remove confirmation: after it, removing is asked again.
    setConfirmRemove(false);
  };

  // A payment another screen started: a sent one is shown once; one being sent is followed until it ends.
  useEffect(() => {
    const payments = paymentsOf(imports);
    const found = payments.get(props.id);
    if (found?.kind === 'sent') payments.delete(props.id);
    if (found?.kind === 'sending') {
      void found.settled.then(() => {
        // A screen closed meanwhile leaves a sent payment for the next screen to show.
        if (closed.current) return;
        const now = paymentsOf(imports).get(props.id);
        if (now?.kind === 'sent') paymentsOf(imports).delete(props.id);
        setPayment(now);
      });
    }
  }, []);

  // Leaving the screen answers an open payment review with "no" and wipes the opened key ring, unless a payment of it
  // is still being signed or submitted (the next screen may hold the same ring; the lock or sign-out wipes it).
  useEffect(
    () => () => {
      closed.current = true;
      reviewRef.current?.(false);
      if (!busyRef.current && paymentsOf(imports).get(props.id)?.kind !== 'sending') openedRef.current?.wipe();
      props.onBusy(false);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const wallet = await imports.open(props.id);
        // A late answer is left alone: ImportedWallets hands the same ring to a screen opened meanwhile, and the lock
        // or sign-out wipes it.
        if (!current) return;
        openedRef.current = wallet;
        setOpened(wallet);
        const next: Balances = {};
        for (const type of IMPORT_SCRIPT_TYPES) {
          next[type] = (await imports.account(props.id, type)).balance.total;
        }
        const all = await imports.account(props.id, undefined, 20);
        if (!current) return;
        setBalances(next);
        setHistory(all.history.map(({ txid, netAmount, confirmed }) => ({ txid, netAmount, confirmed })));
      } catch (caught) {
        if (!current) return;
        setOpenFailed(true);
        props.onFail(caught);
      }
    })();
    return () => {
      current = false;
    };
  }, [props.id]);

  useEffect(() => {
    if (!opened) return;
    let current = true;
    imports
      .nextAddress(opened, 0, 'wpkh')
      .then((address) => current && setReceive(address))
      .catch((caught) => current && props.onFail(caught));
    return () => {
      current = false;
    };
  }, [opened]);

  // Each action starts without the message of an earlier one.
  const act = async (action: () => Promise<void>) => {
    props.onClearError();
    busyRef.current = true;
    setBusy(true);
    try {
      await action();
    } catch (caught) {
      props.onFail(caught);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // Marks the payment as being sent for every screen of this wallet; the returned function ends that mark.
  const sending = (shown: Review): (() => void) => {
    // The executor runs at once, so settle is set before it is returned.
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => (settle = resolve));
    record({ kind: 'sending', review: shown, settled });
    return settle;
  };

  // The end of a payment after the user confirmed it: sent, kept for submit() after a failed submit, or, for any other
  // failure, nothing recorded (the error is shown).
  const finish = (outcome: { txid: string } | { error: unknown }, sender: ImportSender, shown: Review): void => {
    if ('txid' in outcome) return record({ kind: 'sent', txid: outcome.txid });
    if (submitFailureCode(outcome.error)) {
      return record({
        kind: 'kept',
        payment: { sender, failure: outcome.error as BitcoinSubmitFailure, review: shown },
      });
    }
    record(undefined);
    throw outcome.error;
  };

  // wallet-api names an import's payment in the account answer of that import.
  const loadPayment: LoadPayment = async (txid) => outgoingPaymentOf(await imports.account(props.id), txid);

  // A confirmed payment that can no longer be sent (prepareEnded: nothing was sent) is prepared again once, with the
  // same destination and amount, and its new review is confirmed anew.
  const send = () =>
    act(async () => {
      const typed = { destination: destination.trim(), amount: btcToSats(amount) as number };
      const ended = await attempt(typed);
      if (ended && !closed.current) await attempt(typed, ended);
    });

  // One prepare with its review, signature and submit. Answers the confirmed review when the payment has to be prepared
  // again; `ended` is that review on the second attempt, whose failure is final.
  const attempt = async (
    typed: { destination: string; amount: number },
    ended?: EndedReview,
  ): Promise<EndedReview | undefined> => {
    const wallet = opened as OpenedImportedWallet;
    const sender = createWalletClient().importSend(session, wallet);
    let shown: Review | undefined;
    // Set once the user confirmed: from then on the payment is being sent, and it holds every lock off until it ends,
    // as a payment of the passkey wallet does (passkey-guard.ts).
    const confirmed: { settle?: () => void; release?: () => void } = {};
    try {
      const addresses = await imports.spendableAddresses(wallet);
      // No BIP-84 coins: nothing this app can send from (wallet-api takes 1 to 50 spending addresses).
      if (addresses.length === 0) throw Object.assign(new Error('No spendable coins'), { code: 'InsufficientFunds' });
      const submitted = sender.send(
        {
          addresses,
          changeAddress: await imports.nextAddress(wallet, 1),
          ...typed,
          feeRate: 'normal',
          // As the passkey wallet: the shown balance counts unconfirmed outputs, so they are spendable too.
          includeUnconfirmed: true,
        },
        (prepared) =>
          new Promise<boolean>((resolve) => {
            // A review that arrives after the screen closed is answered with no at once: nothing is signed.
            if (closed.current) return resolve(false);
            shown = reviewOf(prepared);
            const answer = (ok: boolean) => {
              reviewRef.current = undefined;
              setReview(undefined);
              // From the confirmation on, the payment is being sent: no button of the review is left.
              if (ok) {
                confirmed.release = holdWalletLock();
                confirmed.settle = sending(shown as Review);
              }
              resolve(ok);
            };
            reviewRef.current = answer;
            setReview({ ...shown, resolve: answer, ended });
          }),
      );
      // A refusal by the network is checked against the payment's row: it can still be confirmed.
      const result = await checkedSubmit(submitted, loadPayment);
      finish({ txid: result.txid }, sender, shown as Review);
    } catch (caught) {
      if (!confirmed.settle) throw caught;
      if (!ended && !closed.current && prepareEnded(caught)) {
        record(undefined);
        return { ...(shown as Review), note: endedNote(caught) };
      }
      // The payment prepared again ended as well: one sentence, wherever the answer came. No payment is kept, as nothing
      // of it can be submitted again.
      if (ended && prepareEnded(caught)) {
        record(undefined);
        throw Object.assign(new Error('The prepared payment ended'), { code: 'prepare-expired' });
      }
      finish({ error: caught }, sender, shown as Review);
    } finally {
      confirmed.settle?.();
      // A lock asked for meanwhile applies now, after the outcome is recorded.
      confirmed.release?.();
    }
    return undefined;
  };

  // Try again after a failure that kept the signed payment: submit() of that payment, never a new send(). Only when
  // wallet-api then says that the prepared payment ended without being sent (prepareEnded) is it prepared again once, with
  // the destination and amount of its review, and its new review is confirmed anew.
  const resubmit = (kept: KeptPayment) =>
    act(async () => {
      let ended: EndedReview | undefined;
      // Like a send, a resubmit runs to its end before a lock ends the session (passkey-guard.ts).
      const release = holdWalletLock();
      const settle = sending(kept.review);
      try {
        // The passkey confirmation the payment was signed after goes with it: no second ceremony for the same payment.
        // A refused confirmation after a lost answer asks wallet-api for the outcome first (retryKeptPayment).
        const result = await checkedSubmit(retryKeptPayment(kept.sender, kept.failure), loadPayment);
        finish({ txid: result.txid }, kept.sender, kept.review);
      } catch (caught) {
        if (prepareEnded(caught) && !closed.current) {
          record(undefined);
          ended = { ...kept.review, note: endedNote(caught) };
        } else if (submitFailureCode(caught)) {
          // A submit failure, also the final refusal of an outcome that says nothing was sent (retryKeptPayment): its
          // text, and Try again only where it can succeed.
          finish({ error: caught }, kept.sender, kept.review);
        } else {
          // Any other failure leaves the signed payment kept as it was.
          record({ kind: 'kept', payment: kept });
          throw caught;
        }
      } finally {
        settle();
        release();
      }
      if (ended) await attempt({ destination: ended.destination, amount: ended.amount }, ended);
    });

  // The network can refuse a payment after its submit: it is then shown as sent with an open outcome and without a new
  // payment (sentNotFinal).
  // A kept payment whose outcome is not known is followed too, from the moment it is kept, by the transaction it was
  // prepared as (keptPaymentTxid): wallet-api's row of it says that the payment was sent, and the screen shows it as
  // sent without Try again. The hook repeats a failed read of that row and reads it on every live event.
  const sent = payment?.kind === 'sent' ? payment.txid : undefined;
  const keptTxid = payment?.kind === 'kept' ? keptPaymentTxid(payment.payment.failure) : undefined;
  const followedPayment = useSubmittedPayment(sent ?? keptTxid, loadPayment);
  const notFinal = sent !== undefined && sentNotFinal(followedPayment);
  const arrivedTxid = sent === undefined && keptTxid !== undefined ? followedPayment?.txid : undefined;

  useEffect(() => {
    if (arrivedTxid !== undefined) record({ kind: 'sent', txid: arrivedTxid });
  }, [arrivedTxid]);

  const button = 'min-h-[44px] rounded-[12px] border border-dfxGray-500 bg-white px-3 text-sm';
  const field =
    'mt-1 w-full rounded-[12px] border border-dfxGray-500 bg-white px-3 py-2 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800';

  const back = (
    <button className={`${button} mb-3`} disabled={busy} onClick={props.onBack}>
      {t('Back')}
    </button>
  );

  // Back is there while the wallet opens, also when opening fails.
  if (!opened)
    return (
      <div>
        {back}
        {!openFailed && <p className="text-sm text-dfxBlue-400">{t('Opening the wallet…')}</p>}
      </div>
    );

  const kept = payment?.kind === 'kept' ? payment.payment : undefined;
  const inFlight = payment?.kind === 'sending' ? payment.review : undefined;
  const shownReview = review ?? inFlight ?? kept?.review;
  // While a payment is being sent or kept, this wallet offers no new payment (the review takes the form's place) and
  // cannot be removed.
  const locked = inFlight !== undefined || kept !== undefined;

  return (
    <div>
      {back}
      <h3 className="text-lg font-semibold">{opened.name}</h3>
      <ul className="mt-3 space-y-1 text-sm" aria-label={t('Balance')}>
        {IMPORT_SCRIPT_TYPES.map((type) => (
          <li key={type} className="flex justify-between gap-2">
            <span>{t(TYPE_LABELS[type])}</span>
            <b>{balances ? sats(balances[type]) : '…'}</b>
          </li>
        ))}
      </ul>
      {balances && IMPORT_SCRIPT_TYPES.some((type) => !imports.canSpend(type) && balances[type] > 0) && (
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

      {/* Receiving is offered only on the address type this app can also send from (E-28: the others are read-only). */}
      <h4 className="mt-5 text-sm font-semibold">{t('Receive')}</h4>
      {receive && <p className="mt-2 break-all text-sm font-semibold">{receive}</p>}

      <h4 className="mt-5 text-sm font-semibold">{t('Send')}</h4>
      {sent && notFinal ? (
        <div role="alert" className="mt-2 text-sm text-dfxBlue-800" data-testid="passkey-import-not-final">
          <p className="font-semibold">{t(PAYMENT_NOT_FINAL)}</p>
          <p>{t(IMPORT_NOT_FINAL_HINT)}</p>
          <p className="break-all">
            {t('Transaction')}: {sent}
          </p>
        </div>
      ) : sent ? (
        <p role="status" className="mt-2 break-all text-sm text-dfxGreen-300">
          {t('Sent. Transaction: {{txid}}', { txid: sent })}
        </p>
      ) : shownReview ? (
        <div className="mt-2 rounded-[16px] bg-dfxGray-300 p-4 text-sm">
          {kept && (
            <div role="alert" className="mb-3 text-dfxRedBlue-400">
              {/* A payment that is or may be out, or was cancelled in a block, was not just refused: its sentence stands
                  alone. */}
              {!paymentSettled(kept.failure) && (
                <p className="font-semibold">
                  {t(kept.failure.code === 'submit-unknown' ? PAYMENT_MAY_HAVE_BEEN_SENT : PAYMENT_REFUSED)}
                </p>
              )}
              {/* The text of the one rule of every payment page (paymentFailure): wallet-api's reason when it sent one
                  that holds (for example another payment still being sent; never its "Nothing was sent" after a lost
                  answer, when the payment may have been queued), translated; never the raw text of the node. */}
              {keptReason(kept.failure) && <p>{t(keptReason(kept.failure) as string)}</p>}
              {kept.failure.code === 'submit-unknown' && <p>{t(PAYMENT_RESUBMIT_HINT)}</p>}
            </div>
          )}
          {review?.ended && (
            <p role="status" className="mb-3">
              {t(PREPARED_AGAIN)}
              {review.ended.note && ` ${t(review.ended.note)}`}
              {review.fee !== review.ended.fee &&
                ` ${t(FEE_CHANGED_NOTE, { from: sats(review.ended.fee), to: sats(review.fee) })}`}
            </p>
          )}
          <p className="break-all">
            {t('To')}: <b>{shownReview.destination}</b>
          </p>
          <p>
            {t('Amount')}: <b>{sats(shownReview.amount)}</b>
          </p>
          <p>
            {t('Network fee')}: <b>{sats(shownReview.fee)}</b>
          </p>
          {review ? (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button className={button} onClick={() => review.resolve(false)}>
                {t('Cancel')}
              </button>
              <button className={`${button} bg-dfxBlue-800 text-white`} onClick={() => review.resolve(true)}>
                {t('Confirm and send')}
              </button>
            </div>
          ) : inFlight ? (
            <p role="status" className="mt-3 font-semibold">
              {t('Sending…')}
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2">
              {/* A refused payment was not broadcast and may be dropped; one with an unknown outcome may not. One that is
                  or may be out (paymentAlreadyOut) is only closed, and the form does not offer it a second time. */}
              {kept?.failure.code === 'submit-refused' &&
                (paymentAlreadyOut(kept.failure) ? (
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() => {
                      record(undefined);
                      setDestination('');
                      setAmount('');
                    }}
                  >
                    {t('Close')}
                  </button>
                ) : (
                  <button className={button} disabled={busy} onClick={() => record(undefined)}>
                    {t('Cancel')}
                  </button>
                ))}
              {/* Submitting again only where the SDK allows it: an unknown outcome or a refusal wallet-api calls retryable. */}
              {canResubmit((kept as KeptPayment).failure) && (
                <button
                  className={`${button} col-start-2 bg-dfxBlue-800 text-white`}
                  disabled={busy}
                  onClick={() => void resubmit(kept as KeptPayment)}
                >
                  {t('Try again')}
                </button>
              )}
            </div>
          )}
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
            onClick={() => void act(async () => setWords(await imports.revealWords(props.id)))}
          >
            {t('Show recovery words')}
          </button>
        </div>
      )}

      <h4 className="mt-5 text-sm font-semibold">{t('Remove')}</h4>
      {/* A kept payment keeps the wallet: removing it would drop the payment and allow a second one. */}
      {confirmRemove && !locked ? (
        <div ref={removeConfirmation} className="mt-2 text-sm">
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
                  try {
                    await imports.remove(props.id);
                  } catch (caught) {
                    // The SDK wiped the opened ring before the delete: back to the list, which opens the wallet afresh
                    // and shows why it stays (for example a payment that is not final yet).
                    props.onBack();
                    throw caught;
                  }
                  props.onRemoved();
                })
              }
            >
              {t('Remove wallet')}
            </button>
          </div>
        </div>
      ) : (
        <button
          className={`${button} mt-2 text-dfxRedBlue-400`}
          disabled={busy || locked}
          onClick={() => setConfirmRemove(true)}
        >
          {t('Remove wallet')}
        </button>
      )}
    </div>
  );
}
