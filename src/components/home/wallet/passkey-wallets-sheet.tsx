import { importPreview, looksLikePlaintextSecret, recognizeWalletImport } from '@dfx.swiss/wallet';
import { useContext, useEffect, useRef, useState, type JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { useSettingsContext } from '../../../contexts/settings.context';
import PasskeyActionChoice from './passkey-action-choice';
import { GlassIcon, GlassRow } from './passkey-glass/page-parts';
import { formatBtc, shortMiddle } from './passkey-bitcoin';
import {
  PASSKEY_ERROR_DESCRIPTOR_CHECKSUM,
  PASSKEY_ERROR_DESCRIPTOR_KIND,
  PASSKEY_ERROR_SEED_ELECTRUM,
  PASSKEY_ERROR_SEED_EMPTY,
  PASSKEY_ERROR_SEED_INVALID,
  PASSKEY_ERROR_SEED_WORD_COUNT,
} from './passkey-error-text';
import { passkeyMessage } from './passkey-host';
import { PasskeyPasswordForm, passkeyPasswordError } from './passkey-password';
import { updateOpenPasskey, type OpenPasskey } from './passkey-session';
import PasskeySheet, { SheetPageContext } from './passkey-sheet';
import { DangerNotice, PasskeyRecipientCapture, type RecipientCaptureTexts } from './passkey-transfer';
import {
  GLASS_CODE_ICON,
  GLASS_EDIT_ICON,
  GLASS_EYE_ICON,
  GLASS_KEY_ICON,
  GLASS_PASTE_ICON,
  GLASS_SCAN_ICON,
  GLASS_WALLET_ICON,
  GLASS_WORDS_ICON,
} from './passkey-wallet-icons';
import { dropWalletLabel, storeWalletLabel, walletLabels } from './passkey-wallet-labels';
import { WALLET_PAGE_TITLE } from './passkey-wallet-page';
import {
  listedWalletName,
  type ManagedWallet,
  type ManagedWalletAddress,
  type ManagedWalletKind as WalletKind,
  type WalletBalanceAnswer,
  type WalletImportPreview,
  type WalletImportTarget,
  type WalletImportUnsupportedReason,
  type WalletManagement,
  type XpubCandidate,
  type XpubCandidates,
} from './passkey-wallet-management';
import { createWalletClient } from './wallet-client';

// The kinds a wallet can be added as by hand ("Choose type").
type AddKind = 'address' | 'xpub' | 'descriptor' | 'private-key' | 'seed';

// Where the check of an extended public key stands: wallet-api still reads some script types and the list is asked
// again (`running`), it took longer than the sheet waits (`stopped`), or every script type is read (`done`).
type CandidatesCheck = 'running' | 'stopped' | 'done';

type View =
  | { name: 'list' }
  | { name: 'detail'; item: ManagedWallet }
  | { name: 'remove'; item: ManagedWallet }
  | { name: 'rename'; item: ManagedWallet }
  | { name: 'add' }
  // On a page (glass design) the camera and the field for any wallet are steps of their own behind the choice.
  | { name: 'scan' }
  | { name: 'enter' }
  | { name: 'kinds' }
  | { name: 'input'; kind: AddKind }
  // `manual`: the key as it was typed into the extended public key field of "Choose type", where Back (and a failed
  // check) returns with that key and the name; absent for a key the recipient field read.
  | { name: 'checking'; manual?: string }
  | {
      name: 'candidates';
      extendedKey: string;
      candidates: XpubCandidate[];
      check: CandidatesCheck;
      manual?: string;
    }
  | { name: 'confirm'; target: WalletImportTarget; preview: WalletImportPreview; manual?: string };

// One add: what it calls on the wallet management it is given (the session's, or the one with the password key).
type AddRun = (wallets: WalletManagement) => Promise<{ id: string }>;

// What waits for the password of a password session: an add, with the name it keeps on the device, or (without `run`)
// only the names of the keys and recovery words of the list.
interface PendingPassword {
  run?: AddRun;
  watchOnly: boolean;
  label: string;
}

// wallet-api reads the script types of an extended public key in the background and answers `complete: false` until it
// has read them all; it asks to be asked again at most every 5 seconds. The sheet asks again that often, up to
// CANDIDATES_MAX_POLLS times (about a minute), then stops and says so.
export const CANDIDATES_POLL_MS = 5_000;
export const CANDIDATES_MAX_POLLS = 12;
export const CANDIDATES_RUNNING = 'Some address types are still being checked. This list updates by itself.';
export const CANDIDATES_STOPPED =
  'Checking this key takes longer than usual. Choose an address type that was checked, or go back and try again later.';

type Balance =
  { state: 'loading' } | { state: 'ok'; total: number; complete: boolean } | { state: 'error'; message: string };

export const KIND_LABELS: Record<WalletKind, string> = {
  passkey: 'DFX Web Wallet',
  seed: 'Recovery words',
  'private-key': 'Private key',
  xpub: 'Extended public key',
  address: 'Addresses',
};

// What a recognised text is, as the confirmation names it.
export const TARGET_LABELS: Record<WalletImportTarget['kind'], string> = {
  addresses: 'Addresses',
  xpub: 'Extended public key',
  descriptor: 'Descriptor',
  'private-key': 'Private key',
  seed: 'Recovery words',
};

const ADD_KINDS: { kind: AddKind; title: string; text: string }[] = [
  { kind: 'address', title: 'Addresses', text: 'Watch up to 50 Bitcoin addresses. Watch-only: nothing can be sent.' },
  {
    kind: 'xpub',
    title: 'Extended public key',
    text: 'Watch a whole account with its xpub, ypub or zpub. Watch-only: nothing can be sent.',
  },
  {
    kind: 'descriptor',
    title: 'Descriptor',
    text: 'Watch a wallet by its output descriptor. Watch-only: nothing can be sent.',
  },
  { kind: 'private-key', title: 'Private key', text: 'Add a private key (WIF). It is encrypted on this device.' },
  {
    kind: 'seed',
    title: 'Recovery words',
    text: 'Add a wallet by its 12, 15, 18, 21 or 24 recovery words. They are encrypted on this device.',
  },
];

// The kinds in the choice of the glass design, the ones that can send first.
const KIND_ROWS: { kind: AddKind; icon: string; label: string; subtitle: string }[] = [
  { kind: 'seed', icon: GLASS_WORDS_ICON, label: 'Recovery words', subtitle: 'Full access' },
  { kind: 'private-key', icon: GLASS_KEY_ICON, label: 'Private key', subtitle: 'Full access' },
  { kind: 'xpub', icon: GLASS_EYE_ICON, label: 'Extended public key', subtitle: 'Watch-only' },
  { kind: 'descriptor', icon: GLASS_CODE_ICON, label: 'Descriptor', subtitle: 'Watch-only' },
  { kind: 'address', icon: GLASS_WALLET_ICON, label: 'Addresses', subtitle: 'Watch-only' },
];

// The icon of a wallet in the list and of what was recognised (glass design).
const KIND_ICONS: Record<WalletKind | WalletImportTarget['kind'], string> = {
  passkey: GLASS_KEY_ICON,
  seed: GLASS_WORDS_ICON,
  'private-key': GLASS_KEY_ICON,
  xpub: GLASS_EYE_ICON,
  descriptor: GLASS_CODE_ICON,
  address: GLASS_WALLET_ICON,
  addresses: GLASS_WALLET_ICON,
};

const VALUE_LABELS: Record<AddKind, string> = {
  address: 'Addresses, one per line',
  xpub: 'Extended public key',
  descriptor: 'Descriptor',
  'private-key': 'Private key (WIF)',
  seed: 'Recovery words',
};

// The kinds whose value is a secret: masked, named (the name is encrypted with it), encrypted on this device.
const SECRET_KINDS: AddKind[] = ['private-key', 'seed'];
const SECRET_TARGETS: WalletImportTarget['kind'][] = ['private-key', 'seed'];
// Why the package refuses a text that holds a secret all the same.
const SECRET_REASONS: WalletImportUnsupportedReason[] = [
  'descriptor-private-key',
  'extended-private-key',
  'seed-checksum',
];
// What reads like a secret, also while it is not complete yet: more than one word, also numbered or with commas; the
// beginning of a private key (WIF), alone, behind a prefix (`p2wpkh:`), one of several or in a descriptor, but no number or
// public key in hex; an extended private key. A key with a mistyped character (0, O, I or l) stays covered.
const LOOKS_SECRET = [
  /^\W*(?:\d+\W*)?[a-z]+[\s.,;-]\W*(?:\d+\W*)?[a-z]/i,
  /(?:^|[\s:(,{\]])(?![\da-f]+(?:$|[\s:),}]))[59KLc][\dA-Za-z]{4,}(?:$|[\s:),}])/,
  /[tuvxyz]prv/i,
];

function holdsSecret(found: ReturnType<typeof recognizeWalletImport>): boolean {
  return found.kind === 'unsupported' ? SECRET_REASONS.includes(found.reason) : SECRET_TARGETS.includes(found.kind);
}

function looksSecret(text: string): boolean {
  return LOOKS_SECRET.some((pattern) => pattern.test(text));
}

// A descriptor wallet gets no name (CONTRIBUTING.md, the device never stores wallet data): the name of a watch-only
// wallet would stay on this device (`dfx.wallet.labels.v1`), and the descriptor kind is new, so it adds no such datum.
// The list shows its kind until wallet-api stores the names (DFXswiss/wallet-api#145, switch `walletNames`). Addresses
// and extended public keys keep their name on the device as before, the known violation that #1930 removes.
function takesName(kind: AddKind | WalletImportTarget['kind']): boolean {
  return kind !== 'descriptor';
}

// The script types wallet-api answers for an extended public key whose type the key does not tell.
export const SCRIPT_TYPE_LABELS: Record<XpubCandidate['scriptType'], string> = {
  wpkh: 'Native SegWit (bc1q…)',
  tr: 'Taproot (bc1p…)',
  'sh-wpkh': 'Nested SegWit (3…)',
  pkh: 'Legacy (1…)',
};

const CANDIDATE_STATES: Record<XpubCandidate['state'], string> = {
  used: 'In use',
  unused: 'Not used yet',
  syncing: 'Still checking',
};

// The texts of the shared recipient field (Send's camera, Paste and Enter) on the Add wallet screen.
export const ADD_WALLET_TEXTS: RecipientCaptureTexts = {
  hint: 'Point the camera at the QR code of a wallet',
  pasteInvalid: 'Nothing to paste',
  pasteInvalidHint: 'Copy an address, a key or recovery words first, or enter it by hand.',
  manualTitle: 'Enter wallet',
  manualLabel: 'Address, key, descriptor or recovery words',
  cameraOffHint: 'Allow the camera to scan a QR code, or paste or enter the wallet instead.',
  cameraState: {
    insecure: 'QR scanning needs a secure connection (HTTPS). Paste or enter the wallet instead.',
    'no-camera': 'No camera was found. Paste or enter the wallet instead.',
    unavailable: 'QR scanning is not available in this browser.',
  },
};

const RATE_LIMITED = 'Too many attempts. Please wait a moment and try again.';
const DESCRIPTOR_CHECKSUM = PASSKEY_ERROR_DESCRIPTOR_CHECKSUM;
const DESCRIPTOR_KIND = PASSKEY_ERROR_DESCRIPTOR_KIND;
const SEED_INVALID = PASSKEY_ERROR_SEED_INVALID;

// Why the package did not recognise a text as something that can be added (recognizeWalletImport), each with what the
// user can do. Nothing of such a text was sent.
export const UNSUPPORTED: Record<WalletImportUnsupportedReason, string> = {
  'extended-private-key': 'This is a private extended key. It was not sent. Enter the extended public key instead.',
  'wrong-network': 'This belongs to another network.',
  'descriptor-checksum': DESCRIPTOR_CHECKSUM,
  'descriptor-not-supported': DESCRIPTOR_KIND,
  'descriptor-private-key':
    'This descriptor holds a private key. It was not sent. Enter the descriptor with public keys only.',
  'seed-checksum': SEED_INVALID,
  'too-many-addresses': 'Enter 1 to 50 valid Bitcoin addresses.',
  unknown: 'This is not an address, key, descriptor or recovery words that can be added. Choose the type instead.',
};

export function unsupportedMessage(reason: WalletImportUnsupportedReason): string {
  return Object.prototype.hasOwnProperty.call(UNSUPPORTED, reason) ? UNSUPPORTED[reason] : UNSUPPORTED.unknown;
}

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
  // Descriptors (POST wallet/wallets/descriptor) and the recognition's import codes of the package.
  DescriptorInvalid: 'This is not a valid descriptor.',
  'invalid-descriptor': 'This is not a valid descriptor.',
  'descriptor-checksum': DESCRIPTOR_CHECKSUM,
  'descriptor-not-supported': DESCRIPTOR_KIND,
  DescriptorChecksumInvalid: DESCRIPTOR_CHECKSUM,
  DescriptorKindNotSupported: DESCRIPTOR_KIND,
  'import-duplicate': 'This wallet is already in this account.',
  'import-registered-elsewhere': 'This wallet cannot be added to this account.',
  'import-limit-reached': 'This account already has the most wallets of this kind.',
  'import-unavailable-no-prf': 'This passkey cannot hold a wallet on this device.',
  'invalid-mnemonic': SEED_INVALID,
  // Recovery words typed under Choose type: addSeed checks them on this device (normalizeImportMnemonic).
  'mnemonic-checksum': SEED_INVALID,
  'mnemonic-unknown-word': SEED_INVALID,
  'mnemonic-word-count': PASSKEY_ERROR_SEED_WORD_COUNT,
  'mnemonic-electrum': PASSKEY_ERROR_SEED_ELECTRUM,
  'mnemonic-empty': PASSKEY_ERROR_SEED_EMPTY,
  // The balance of one wallet (`POST account` with `importId`).
  AccountRateLimited: RATE_LIMITED,
  DescriptorNotRegistered: 'This wallet no longer exists.',
  ImportIdInvalid: 'This wallet no longer exists.',
  WalletSelectorInvalid: 'The balance could not be loaded. Please try again.',
  HistoryLimitInvalid: 'The balance could not be loaded. Please try again.',
  // Every session route.
  SessionInvalid: 'Your wallet session has ended. Lock the wallet and open it again.',
  SessionRequired: 'Your wallet session has ended. Lock the wallet and open it again.',
  // The package's encryption on this device (addPrivateKey, addSeed).
  'webcrypto-unavailable': 'This browser cannot encrypt keys. Please use a current browser.',
  'invalid-prf-output': 'This passkey cannot encrypt keys on this device.',
  'invalid-encrypted-secret': 'This passkey cannot encrypt keys on this device.',
};

// A password account adds keys and recovery words with the key of its password. A session that holds none (opened with
// the key this device kept) asks for the password in place and then goes on with the add.
export const PASSWORD_FOR_KEY = 'Enter the password of this wallet. The key or recovery words are encrypted with it.';

// Such a session cannot read the names of the keys and recovery words of the list either: the list says so and asks
// for the password, instead of calling them not readable.
export const PASSWORD_FOR_NAMES = 'Enter the password of this wallet to show the names of its keys and recovery words.';
export const NAME_NEEDS_PASSWORD = 'Enter the password to show its name';
export const ENTER_PASSWORD = 'Enter password';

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

// The mark of a recognised wallet: watch-only, can send, or a key whose coins this app cannot send yet (an
// uncompressed private key).
export function previewBadge(preview: WalletImportPreview): string {
  if (preview.watchOnly) return 'Watch-only';
  return preview.canSend ? 'Can send' : 'Cannot send from here yet';
}

// The lines of the confirmation, from the package's preview fields (never a secret): a text key with its values and,
// where there is one, the value shown as data. The package derives the first address of recovery words without a
// passphrase: with a passphrase (`withPassphrase`) the wallet has other addresses, so that line is left out.
export function previewLines(
  preview: WalletImportPreview,
  withPassphrase = false,
): [label: string, value: string | undefined, values: Record<string, string> | undefined][] {
  const lines: [string, string | undefined, Record<string, string> | undefined][] = [];
  if (preview.wordCount !== undefined) {
    lines.push(['{{count}} recovery words', undefined, { count: String(preview.wordCount) }]);
  }
  if (preview.addressCount !== undefined) {
    lines.push([
      preview.addressCount === 1 ? '1 address' : '{{count}} addresses',
      undefined,
      { count: String(preview.addressCount) },
    ]);
  }
  if (preview.scriptType !== undefined) lines.push([SCRIPT_TYPE_LABELS[preview.scriptType], undefined, undefined]);
  if (preview.keyShort !== undefined) lines.push(['Key', preview.keyShort, undefined]);
  if (preview.firstAddress !== undefined && !withPassphrase)
    lines.push(['First address', shortMiddle(preview.firstAddress), undefined]);
  return lines;
}

// Adds what the user chose: the recognised target of the confirmation, or the value of a kind entered by hand. The
// wallet package checks the value and encrypts a private key and recovery words on this device; only addresses, public
// keys, descriptors and ciphertexts are sent.
export function addTarget(
  wallets: WalletManagement,
  target: WalletImportTarget,
  name: string,
  passphrase: string,
): Promise<{ id: string }> {
  switch (target.kind) {
    case 'addresses':
      return wallets.addAddresses(target.addresses);
    case 'xpub':
      return wallets.addExtendedKey(target.extendedKey, target.scriptType);
    case 'descriptor':
      return wallets.addDescriptor(target.descriptor);
    case 'private-key':
      return wallets.addPrivateKey({ wif: target.wif, name });
    case 'seed':
      return wallets.addSeed(
        passphrase === '' ? { mnemonic: target.mnemonic, name } : { mnemonic: target.mnemonic, passphrase, name },
      );
  }
}

// The value of a kind entered by hand goes to the package as typed (addresses split into the list it takes); the
// package checks it.
export function addManual(
  wallets: WalletManagement,
  kind: AddKind,
  value: string,
  name: string,
  passphrase: string,
): Promise<{ id: string }> {
  switch (kind) {
    case 'address':
      return wallets.addAddresses(addressLines(value));
    case 'xpub':
      return wallets.addExtendedKey(value);
    case 'descriptor':
      return wallets.addDescriptor(value);
    case 'private-key':
      return wallets.addPrivateKey({ wif: value, name });
    case 'seed':
      return wallets.addSeed(passphrase === '' ? { mnemonic: value, name } : { mnemonic: value, passphrase, name });
  }
}

// The further wallets of the account (wallet-api walletManagement): the list with balances, adding a wallet and removing
// one. Add wallet is the recipient field of Send (camera, Paste, Enter): the wallet package recognises what was read,
// the sheet shows what it recognised for a confirmation, and "Choose type" keeps the entry by kind. Keys and recovery
// words are checked and encrypted on this device by the wallet package; only addresses, public keys, descriptors and
// ciphertexts are sent.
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
  // Only the newest recognition goes on: leaving the add screen while wallet-api checks an extended key drops its answer.
  const checkAttempt = useRef(0);
  // The wait before the check of an extended public key asks wallet-api again; a step change and the close end it.
  const pollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The wallet management every call of the sheet goes to: the session's, until the password of a password session
  // replaces it with one that holds the password key (unlockAndAdd). The old one is wiped then, so a list, an add or a
  // removal that ran on it would read no names; this ref keeps them on the newest one, also before the open session
  // hands the new one back as the `wallets` prop.
  const current = useRef(wallets);
  useEffect(() => {
    current.current = wallets;
  }, [wallets]);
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
  const [passphrase, setPassphrase] = useState('');
  // A new field (and with it a new camera) after a recognition that cannot be added: the field stopped its camera
  // when it handed the text on.
  const [captureRound, setCaptureRound] = useState(0);
  // A password account encrypts with the key of its password, a PRF account with its passkey (CONTRIBUTING.md, password
  // wallets are equal to PRF wallets): the texts name the factor of the account.
  const byPassword = session.password !== undefined;
  // A password session whose further wallets hold no password key (opened with the key this device kept): the names of
  // keys and recovery words wait for the password, they are not "not readable".
  const [withoutKey, setWithoutKey] = useState(byPassword && session.walletsWithoutKey === true);
  const [askPassword, setAskPassword] = useState<PendingPassword>();
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string>();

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
      const list: ManagedWallet[] = await current.current.list();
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
      stopPolling();
    };
  }, []);

  // Each step replaces the content: the cursor goes to its first field, else to the dialog, so it stays in the sheet.
  // A step that only updates itself (the script types while wallet-api reads them) keeps the cursor where it is.
  const page = useContext(SheetPageContext);
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    const node = content.current as HTMLDivElement;
    const frame = page ? document.getElementById(WALLET_PAGE_TITLE) : node.closest<HTMLElement>('[role="dialog"]');
    (node.querySelector<HTMLElement>('input, textarea') ?? (frame as HTMLElement)).focus();
  }, [view.name]);

  function stopPolling(): void {
    clearTimeout(pollTimer.current);
    pollTimer.current = undefined;
  }

  // Every step change drops what an earlier step held: a key or recovery words typed, pasted or read do not stay in
  // memory after the step that showed them is left, and a running check of an extended key is not waited for.
  function show(next: View): void {
    checkAttempt.current += 1;
    stopPolling();
    setError(undefined);
    setValue('');
    setPassphrase('');
    if (next.name !== 'confirm' && next.name !== 'candidates' && next.name !== 'checking') setName('');
    setView(next);
  }

  function confirmTarget(target: WalletImportTarget, manual?: string): void {
    show({ name: 'confirm', target, preview: importPreview(target, session.bitcoinNetwork), manual });
  }

  // Back from the check, the script types and the confirmation of an extended public key: to the field that gave the
  // key. A key typed under "Choose type" comes back in its field with the name typed beside it (a public key, no
  // secret); a key the recipient field read goes back to the recipient field.
  function backToKey(manual: string | undefined): void {
    if (manual === undefined) {
      show({ name: 'add' });
      return;
    }
    const label = name;
    show({ name: 'input', kind: 'xpub' });
    setValue(manual);
    setName(label);
  }

  // What the recipient field read, pasted or was given by hand. The package recognises it on this device; nothing is
  // sent before the confirmation, except an extended public key whose script type the key does not tell: wallet-api
  // checks which script type of it holds coins (checkCandidates).
  function recognize(text: string): void {
    const found = recognizeWalletImport(text, session.bitcoinNetwork);
    if (found.kind === 'unsupported') {
      setError(unsupportedMessage(found.reason));
      setCaptureRound((round) => round + 1);
      return;
    }
    if (found.kind === 'xpub' && found.scriptType === undefined) {
      void checkCandidates(found.extendedKey);
      return;
    }
    confirmTarget(found);
  }

  // The script types of an extended public key whose script type the key does not tell, as wallet-api reads them
  // (`xpubCandidates`), for the recognition and for a key typed into the extended public key field alike. While
  // wallet-api still reads some (`complete: false`) the list shows them, a script type still being read cannot be chosen,
  // and wallet-api is asked again every CANDIDATES_POLL_MS, up to CANDIDATES_MAX_POLLS times. Once every script type is
  // read, exactly one in use is taken without a question (the owner's choice for this flow; wallet-api names no
  // suggestion of its own yet), and none or several are listed for the user to choose. Back, another step and the close
  // end the check: no answer of it is shown afterwards and no request follows.
  async function checkCandidates(extendedKey: string, manual?: string): Promise<void> {
    show({ name: 'checking', manual });
    const attempt = checkAttempt.current;
    const left = () => attempt !== checkAttempt.current || !mounted.current;
    for (let poll = 0; ; poll += 1) {
      let answer: XpubCandidates;
      try {
        answer = await current.current.xpubCandidates(extendedKey);
      } catch (caught) {
        if (left()) return;
        backToKey(manual);
        setError(walletMessage(caught));
        return;
      }
      if (left()) return;
      if (answer.complete) {
        const used = answer.candidates.filter((candidate) => candidate.state === 'used');
        if (used.length === 1) {
          confirmTarget({ kind: 'xpub', extendedKey, scriptType: used[0].scriptType }, manual);
        } else {
          setView({ name: 'candidates', extendedKey, candidates: answer.candidates, check: 'done', manual });
        }
        return;
      }
      const stopped = poll >= CANDIDATES_MAX_POLLS;
      setView({
        name: 'candidates',
        extendedKey,
        candidates: answer.candidates,
        check: stopped ? 'stopped' : 'running',
        manual,
      });
      if (stopped) return;
      await new Promise<void>((resolve) => {
        pollTimer.current = setTimeout(resolve, CANDIDATES_POLL_MS);
      });
      pollTimer.current = undefined;
    }
  }

  function walletName(item: ManagedWallet): string {
    const { kind, id } = item.wallet;
    if (kind === 'passkey') return t(KIND_LABELS.passkey);
    if (item.name) return item.name;
    if (!item.readable) {
      if (!byPassword) return t('Not readable with this passkey');
      return t(withoutKey ? NAME_NEEDS_PASSWORD : 'Not readable with this password');
    }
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

  // Why a text of the field for any wallet cannot be added; nothing for a text that can be, or an empty field.
  function refusedText(text: string): string | undefined {
    if (text.trim() === '') return undefined;
    const found = recognizeWalletImport(text.trim(), session.bitcoinNetwork);
    return found.kind === 'unsupported' ? unsupportedMessage(found.reason) : undefined;
  }

  // What the visitor types is newer than a clipboard that has not answered yet, so its answer is dropped.
  function typeValue(text: string): void {
    checkAttempt.current += 1;
    setValue(text);
  }

  async function paste(): Promise<void> {
    // The answer belongs to the step that asked for it.
    const attempt = ++checkAttempt.current;
    const left = () => attempt !== checkAttempt.current || !mounted.current;
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (left()) return;
      setValue(text);
      if (view.name === 'enter') setError(refusedText(text));
    } catch {
      if (!left()) setError('Paste is not available in this browser.');
    }
  }

  // "Paste" of the choice: what the clipboard holds goes the way of a scanned code. A browser that does not hand it over
  // leads to the field, where it can be pasted by hand.
  async function pasteWallet(): Promise<void> {
    const attempt = ++checkAttempt.current;
    setError(undefined);
    let text: string | undefined;
    try {
      text = (await navigator.clipboard.readText()).trim();
    } catch {
      text = undefined;
    }
    if (attempt !== checkAttempt.current || !mounted.current) return;
    if (text === undefined) {
      show({ name: 'enter' });
      setError('Paste is not available in this browser.');
    } else if (text === '') setError('Copy an address, a key or recovery words first, or enter it by hand.');
    else recognize(text);
  }

  // Adds a recognised target (the confirmation) or a kind entered by hand. A watch-only wallet's name is kept in
  // plaintext (on wallet-api with the switch walletDataCentral, on this device without it), so a secret is refused as
  // its name before anything is sent; a secret pasted into a watch-only field gets the secret's message, not "not an
  // extended public key".
  // `publicValue` is a value typed into a watch-only field by hand (an extended public key or a descriptor), which must
  // not be a secret; addresses are checked by the package. `named` false adds without a name: a descriptor wallet
  // (takesName).
  async function add(run: AddRun, watchOnly: boolean, publicValue?: string, named = true): Promise<void> {
    const label = named ? name.trim() : '';
    if (watchOnly && label !== '' && looksLikePlaintextSecret(label)) {
      setError(NAME_IS_SECRET);
      return;
    }
    if (publicValue !== undefined && looksLikePlaintextSecret(publicValue)) {
      setError(walletMessage({ code: 'plaintext-secret-refused' }));
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await finishAdd(await run(current.current), watchOnly, label);
    } catch (caught) {
      // A password account whose session holds no password key is asked for its password in place; the add goes on
      // with it (unlockAndAdd). A PRF session gets the code's message.
      if (byPassword && (caught as { code?: unknown } | undefined)?.code === 'wallet-locked') {
        setPasswordError(undefined);
        setAskPassword({ run, watchOnly, label });
      } else {
        setError(walletMessage(caught));
      }
    } finally {
      setBusy(false);
    }
  }

  // An extended public key typed into its field of "Choose type": a key whose script type it does not tell goes through
  // the same check of its script types as a recognised one (checkCandidates), never added without one. A key that tells
  // its script type is added with it; anything else goes to the package as typed, which names what is wrong.
  function addExtendedKeyByHand(): void {
    const label = name.trim();
    if (label !== '' && looksLikePlaintextSecret(label)) {
      setError(NAME_IS_SECRET);
      return;
    }
    if (looksLikePlaintextSecret(value)) {
      setError(walletMessage({ code: 'plaintext-secret-refused' }));
      return;
    }
    const found = recognizeWalletImport(value, session.bitcoinNetwork);
    if (found.kind !== 'xpub') {
      void add((wallets) => addManual(wallets, 'xpub', value, name, passphrase), true, value);
    } else if (found.scriptType === undefined) {
      void checkCandidates(found.extendedKey, value);
    } else {
      void add((wallets) => addTarget(wallets, found, name, passphrase), true, value);
    }
  }

  // With the switch walletDataCentral the name of a watch-only wallet goes to wallet-api. The pinned wallet package
  // sends no name with the create request yet (DFXswiss/packages#334 adds it), so it follows right after; a refusal
  // leaves the wallet added without a name and says why. Without the switch the name stays on this device as before.
  async function finishAdd(created: { id: string }, watchOnly: boolean, label: string): Promise<void> {
    let nameError: string | undefined;
    if (central) {
      if (watchOnly && label !== '') {
        nameError = await client.renameWallet(session, created.id, label).then(() => undefined, nameMessage);
      }
    } else {
      if (watchOnly && label !== '') storeWalletLabel(created.id, label);
      setLabels(walletLabels());
    }
    show({ name: 'list' });
    if (mounted.current) void load();
    if (nameError) setError(nameError);
  }

  // The password a password session entered for an add or for the names of the list: the client derives its key (only
  // GET wallet/seed goes out), the further wallets with that key replace the old ones in the open session, and the add
  // runs again with them, or the list is loaded again with them. A wrong password stays in the prompt with its message;
  // the password itself is not kept. When the open session changed meanwhile (locked, signed out, another login), the
  // new wallets are not put into any session: they are wiped at once, so the password key does not stay in memory.
  async function unlockAndAdd(password: string): Promise<void> {
    const pending = askPassword as PendingPassword;
    setPasswordBusy(true);
    setPasswordError(undefined);
    let next: WalletManagement;
    try {
      next = await client.passwordWallets(session, password);
    } catch (caught) {
      setPasswordError(passkeyPasswordError(caught) ?? walletMessage(caught));
      setPasswordBusy(false);
      return;
    }
    setAskPassword(undefined);
    setPasswordBusy(false);
    if (!updateOpenPasskey(session, { wallets: next, walletsWithoutKey: false })) {
      next.wipe();
      return;
    }
    current.current = next;
    // The sheet cannot be closed while the password is checked; should it be gone all the same (the wallet locked and
    // its page closed), the waiting add is dropped: nothing is added that the person no longer sees.
    if (!mounted.current) return;
    setWithoutKey(false);
    if (!pending.run) {
      show({ name: 'list' });
      void load();
      return;
    }
    setBusy(true);
    try {
      await finishAdd(await pending.run(next), pending.watchOnly, pending.label);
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
      await current.current.remove(id).catch((caught: unknown) => {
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
    // show() empties the name field of every step it leaves, so the listed name is filled in after it.
    show({ name: 'rename', item });
    setName(listedWalletName(item.wallet) ?? '');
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
  // Masked by style, not a password field: browsers ignore autocomplete="off" on password fields and offer to save the
  // name and the secret as a login in their (synced) password manager.
  const secretProps = {
    autoComplete: 'off',
    autoCapitalize: 'off',
    autoCorrect: 'off',
    spellCheck: false,
    'data-1p-ignore': 'true',
    'data-lpignore': 'true',
    'data-form-type': 'other',
  } as const;
  const alert = error ? (
    <p role="alert" className="my-3 break-words text-dfxRedBlue-400">
      {t(error)}
    </p>
  ) : null;
  const encryptedText = t(
    byPassword
      ? 'The key is encrypted on this device with your password. DFX never sees it.'
      : 'The key is encrypted on this device with your passkey. DFX never sees it.',
  );

  // The way back inside a step: on a page it is the one of the page's bar.
  function backButton(onClick: () => void, space: string, disabled = false): JSX.Element | null {
    if (page) return null;
    return (
      <button type="button" className={`${secondary} ${space}`} disabled={disabled} onClick={onClick}>
        {t('Back')}
      </button>
    );
  }

  const step = page ? 'passkey-step' : undefined;
  // The main button of a step: on a page at its lower edge.
  const foot = (main: JSX.Element) => <div className={page ? 'passkey-step-actions' : 'mt-5'}>{main}</div>;

  function nameField(required: boolean): JSX.Element {
    return (
      <label className="block text-sm font-semibold">
        {t(page && !required ? 'Name (optional)' : 'Name')}
        <input
          className={field}
          value={name}
          maxLength={64}
          autoComplete="off"
          required={required}
          aria-required={required}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
    );
  }

  function passphraseField(): JSX.Element {
    return (
      <label className="mt-4 block text-sm font-semibold">
        {t('Passphrase (optional)')}
        <input
          className={`${field} [-webkit-text-security:disc]`}
          type="text"
          value={passphrase}
          {...secretProps}
          disabled={busy}
          onChange={(event) => setPassphrase(event.target.value)}
        />
      </label>
    );
  }

  // What was recognised, as a row like the ones of the list.
  function recognisedRow(kind: WalletImportTarget['kind'], access: string): JSX.Element {
    return (
      <div
        role="status"
        data-testid="passkey-wallet-recognised"
        className="passkey-row-card [&:not(:first-child)]:mt-4"
      >
        <GlassRow icon={KIND_ICONS[kind]} title={t(TARGET_LABELS[kind])} sub={`${t('Recognised')} · ${t(access)}`} />
      </div>
    );
  }

  // Paste and Scan inside the white card of a field.
  function fieldTools(): JSX.Element {
    return (
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" className="passkey-step-button" disabled={busy} onClick={() => void paste()}>
          <GlassIcon path={GLASS_PASTE_ICON} className="h-5 w-5" />
          {t('Paste')}
        </button>
        <button type="button" className="passkey-step-button" disabled={busy} onClick={() => show({ name: 'scan' })}>
          <GlassIcon path={GLASS_SCAN_ICON} className="h-5 w-5" />
          {t('Scan')}
        </button>
      </div>
    );
  }

  // The gray line of a wallet in the list of the page.
  function walletLine(item: ManagedWallet): string {
    if (item.wallet.kind === 'passkey') return balanceText(item);
    return `${t(item.wallet.watchOnly ? 'Watch-only' : KIND_LABELS[item.wallet.kind])} · ${balanceText(item)}`;
  }

  function body(): JSX.Element {
    if (askPassword) {
      return (
        <>
          <p className="mb-4 text-sm leading-[1.43] text-dfxBlue-400">
            {t(askPassword.run ? PASSWORD_FOR_KEY : PASSWORD_FOR_NAMES)}
          </p>
          <PasskeyPasswordForm
            mode="unlock"
            busy={passwordBusy}
            error={passwordError}
            onSubmit={(password) => void unlockAndAdd(password)}
            // On a page the bar at the top holds the one way back (stepBack).
            back={
              page ? undefined : { label: t('Back'), onClick: () => setAskPassword(undefined), disabled: passwordBusy }
            }
            accountId={session.accountId}
          />
        </>
      );
    }
    if (page && view.name === 'add') {
      return (
        <>
          <p className="text-base leading-[1.5]">{t('Add a wallet you already have.')}</p>
          {error ? (
            <div className="mt-3">
              <DangerNotice testId="passkey-add-wallet-error" title={t(error)} />
            </div>
          ) : null}
          <div className="mt-3">
            <PasskeyActionChoice
              choices={[
                {
                  icon: GLASS_SCAN_ICON,
                  label: 'Scan QR code',
                  subtitle: 'With the camera',
                  onChoose: () => show({ name: 'scan' }),
                },
                {
                  icon: GLASS_PASTE_ICON,
                  label: 'Paste',
                  subtitle: 'From the clipboard',
                  onChoose: () => void pasteWallet(),
                },
                {
                  icon: GLASS_EDIT_ICON,
                  label: 'Enter',
                  subtitle: 'Words, key or address',
                  onChoose: () => show({ name: 'enter' }),
                },
              ]}
            />
          </div>
          <h2 className="mb-2 mt-5 text-sm font-semibold leading-[1.43]">{t('By kind')}</h2>
          <PasskeyActionChoice
            choices={KIND_ROWS.map(({ kind, ...choice }) => ({
              ...choice,
              onChoose: () => show({ name: 'input', kind }),
            }))}
          />
          <p className="mt-3 text-sm leading-[1.43] text-dfxGray-800">
            {t('Keys and recovery words never leave this device unencrypted.')}
          </p>
        </>
      );
    }
    if (view.name === 'enter') {
      const found = recognizeWalletImport(value.trim(), session.bitcoinNetwork);
      const recognised = value.trim() !== '' && found.kind !== 'unsupported' ? found.kind : undefined;
      // Words and private keys are masked like in the fields of their own kind; an address or a public key stays readable.
      const secret = value.trim() !== '' && (holdsSecret(found) || looksSecret(value.trim()));
      return (
        <div className={step}>
          <p id="passkey-wallet-enter-hint" className="mb-4 text-base leading-[1.5]">
            {t('Enter what you have of your wallet. Its kind is recognised.')}
          </p>
          <div className="passkey-step-card p-4">
            <label className="block text-sm font-semibold">
              {t('Words, key or address')}
              <textarea
                className={`${field} min-h-[120px] break-all font-mono text-sm${secret ? ' [-webkit-text-security:disc]' : ''}`}
                aria-describedby="passkey-wallet-enter-hint"
                value={value}
                {...secretProps}
                onChange={(event) => {
                  typeValue(event.target.value);
                  setError(undefined);
                }}
                onBlur={() => setError((shown) => refusedText(value) ?? shown)}
              />
            </label>
            {fieldTools()}
          </div>
          {alert}
          {recognised && recognisedRow(recognised, SECRET_TARGETS.includes(recognised) ? 'Full access' : 'Watch-only')}
          {foot(
            <button
              type="button"
              className={primary}
              disabled={recognised === undefined}
              onClick={() => recognize(value.trim())}
            >
              {t('Continue')}
            </button>,
          )}
        </div>
      );
    }
    if (view.name === 'add' || view.name === 'scan') {
      return (
        <>
          {!page && (
            <p className="mb-4 text-sm leading-[1.43] text-dfxBlue-400">
              {t('Keys and recovery words never leave this device unencrypted.')}
            </p>
          )}
          <PasskeyRecipientCapture
            key={captureRound}
            contained
            multiline
            texts={ADD_WALLET_TEXTS}
            onSelect={recognize}
            onManual={page ? () => show({ name: 'enter' }) : undefined}
            tileColumns={3}
            notices={error ? <DangerNotice testId="passkey-add-wallet-error" title={t(error)} /> : null}
            tiles={
              <button
                type="button"
                // The choice of the page lists the kinds itself.
                onClick={() => show({ name: page ? 'add' : 'kinds' })}
                className="grid min-h-[72px] min-w-0 shrink-0 content-start justify-items-center gap-1 rounded-[16px] border border-dfxGray-500 bg-white px-1 pb-2 pt-[14px] text-center text-sm font-semibold leading-[1.25] text-dfxBlue-800 break-words [hyphens:auto] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800 passkey-send-tile"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="block h-6 w-6 shrink-0"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 6h16M4 12h16M4 18h10" />
                </svg>
                {t('Choose type')}
              </button>
            }
          />
          {backButton(() => show({ name: 'list' }), 'mt-5')}
        </>
      );
    }
    if (view.name === 'kinds') {
      return (
        <>
          <div className={card}>
            {ADD_KINDS.map((entry) => (
              <button key={entry.kind} className={row} onClick={() => show({ name: 'input', kind: entry.kind })}>
                <span className="min-w-0 flex-1 text-base font-medium">
                  {t(entry.title)}
                  <small className={sub}>{t(entry.text)}</small>
                </span>
              </button>
            ))}
          </div>
          <button className={`${secondary} mt-5`} onClick={() => show({ name: 'add' })}>
            {t('Back')}
          </button>
        </>
      );
    }
    if (view.name === 'checking' || view.name === 'candidates') {
      const back = () => backToKey(view.manual);
      if (view.name === 'checking') {
        return (
          <>
            <p role="status" className="my-3 text-dfxBlue-400">
              {t('Checking which addresses of this key are in use…')}
            </p>
            {backButton(back, 'mt-5')}
          </>
        );
      }
      const { extendedKey, candidates, check } = view;
      return (
        <>
          <p className="mb-4 text-sm leading-[1.43] text-dfxBlue-400">
            {t('This key does not tell which address type it uses. Choose the one of your wallet.')}
          </p>
          {check !== 'done' && (
            <p role="status" className="mb-4 text-sm leading-[1.43] text-dfxBlue-400">
              {t(check === 'running' ? CANDIDATES_RUNNING : CANDIDATES_STOPPED)}
            </p>
          )}
          <ul className={card} aria-label={t('Address types')}>
            {candidates.map((candidate) => (
              <li key={candidate.scriptType} className="[&+li]:border-t [&+li]:border-dfxGray-400">
                <button
                  className={`${row} disabled:opacity-50`}
                  disabled={candidate.state === 'syncing'}
                  onClick={() =>
                    confirmTarget({ kind: 'xpub', extendedKey, scriptType: candidate.scriptType }, view.manual)
                  }
                >
                  <span className="min-w-0 flex-1 text-base font-medium">
                    {t(SCRIPT_TYPE_LABELS[candidate.scriptType])}
                    <small className={sub}>
                      {t(CANDIDATE_STATES[candidate.state])}
                      {candidate.state === 'used'
                        ? ` · ${formatBtc(candidate.balance.total)} · ${translate('screens/home', '{{count}} transactions', { count: String(candidate.txCount) })}`
                        : ''}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {backButton(back, 'mt-5')}
        </>
      );
    }
    if (view.name === 'confirm') {
      const { target, preview } = view;
      const watchOnly = preview.watchOnly;
      const secret = !watchOnly;
      const named = takesName(target.kind);
      return (
        <div className={step}>
          {page ? (
            recognisedRow(target.kind, previewBadge(preview))
          ) : (
            <>
              <p className="text-sm text-dfxBlue-400">
                {t('Recognised')}
                <span className={badge}>{t(previewBadge(preview))}</span>
              </p>
              <p className="mt-2 text-[20px] font-bold leading-[1.3]">{t(TARGET_LABELS[target.kind])}</p>
            </>
          )}
          <ul className="mt-3 space-y-1 text-sm" aria-label={t('Preview')}>
            {previewLines(preview, target.kind === 'seed' && passphrase !== '').map(([label, value, values]) => (
              <li key={label}>
                <span className="text-dfxBlue-400">{translate('screens/home', label, values)}</span>
                {value !== undefined && <span className="ml-2 break-all font-mono">{value}</span>}
              </li>
            ))}
          </ul>
          <p className="my-4 text-sm leading-[1.43] text-dfxBlue-400">
            {watchOnly ? t('This wallet only shows its coins. Nothing can be sent from it.') : encryptedText}
          </p>
          {!watchOnly && !preview.canSend && (
            <p className="mb-4 text-sm leading-[1.43] text-dfxBlue-400">
              {t('Some coins of this wallet are shown but cannot be sent from here yet.')}
            </p>
          )}
          {named && nameField(secret)}
          {target.kind === 'seed' && passphraseField()}
          {alert}
          {foot(
            <button
              type="button"
              className={primary}
              disabled={busy || (secret && name.trim() === '')}
              onClick={() =>
                void add((wallets) => addTarget(wallets, target, name, passphrase), watchOnly, undefined, named)
              }
            >
              {busy ? t('Adding…') : t('Add wallet')}
            </button>,
          )}
          {backButton(() => backToKey(view.manual), 'mt-3', busy)}
        </div>
      );
    }
    if (view.name === 'input') {
      const kind = view.kind;
      const secret = SECRET_KINDS.includes(kind);
      const named = takesName(kind);
      const valueField = (
        <label className={`${named && !page ? 'mt-4 ' : ''}block text-sm font-semibold`}>
          {t(VALUE_LABELS[kind])}
          {kind === 'private-key' ? (
            <input
              className={`${field} [-webkit-text-security:disc]`}
              type="text"
              value={value}
              {...secretProps}
              disabled={busy}
              onChange={(event) => typeValue(event.target.value)}
            />
          ) : (
            <textarea
              className={`${field} min-h-[96px] break-all font-mono text-sm${kind === 'seed' ? ' [-webkit-text-security:disc]' : ''}`}
              value={value}
              {...secretProps}
              disabled={busy}
              onChange={(event) => typeValue(event.target.value)}
            />
          )}
        </label>
      );
      return (
        <div className={step}>
          {secret && (
            <p className={page ? 'passkey-lead mb-4' : 'mb-4 text-sm leading-[1.43] text-dfxBlue-400'}>
              {encryptedText}
            </p>
          )}
          {page ? (
            <>
              <div className="passkey-step-card p-4">
                {valueField}
                {fieldTools()}
              </div>
              {kind === 'seed' && passphraseField()}
              {named && <div className="mt-4">{nameField(secret)}</div>}
            </>
          ) : (
            <>
              {named && nameField(secret)}
              {valueField}
              {kind === 'seed' && passphraseField()}
              <div className="mt-3 flex gap-3">
                <button type="button" className={secondary} disabled={busy} onClick={() => void paste()}>
                  {t('Paste')}
                </button>
              </div>
            </>
          )}
          {alert}
          {foot(
            <button
              type="button"
              className={primary}
              disabled={busy || value.trim() === '' || (secret && name.trim() === '')}
              onClick={() =>
                kind === 'xpub'
                  ? addExtendedKeyByHand()
                  : void add(
                      (wallets) => addManual(wallets, kind, value, name, passphrase),
                      !secret,
                      kind === 'descriptor' ? value : undefined,
                      named,
                    )
              }
            >
              {busy ? t('Adding…') : t('Add wallet')}
            </button>,
          )}
          {backButton(() => show({ name: 'kinds' }), 'mt-3', busy)}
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
            {wallet.watchOnly && (page ? ` · ${t('Watch-only')}` : <span className={badge}>{t('Watch-only')}</span>)}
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
            <button
              className={`${secondary} ${page && central ? 'mt-3' : 'mt-6'} text-dfxRedBlue-400`}
              onClick={() => show({ name: 'remove', item })}
            >
              {t('Remove wallet')}
            </button>
          )}
          {backButton(() => show({ name: 'list' }), 'mt-3')}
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
          <ul className={page ? 'passkey-row-card' : card} aria-label={t('Wallets')}>
            {items.map((item) =>
              page ? (
                <li key={item.wallet.id}>
                  <GlassRow
                    icon={KIND_ICONS[item.wallet.kind]}
                    title={walletName(item)}
                    sub={walletLine(item)}
                    onOpen={() => show({ name: 'detail', item })}
                  />
                </li>
              ) : (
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
              ),
            )}
          </ul>
        )}
        {withoutKey && items?.some((item) => !item.readable) && (
          <button
            className={`${secondary} mt-5`}
            onClick={() => {
              setPasswordError(undefined);
              setAskPassword({ watchOnly: false, label: '' });
            }}
          >
            {t(ENTER_PASSWORD)}
          </button>
        )}
        {foot(
          <button className={primary} onClick={() => show({ name: 'add' })}>
            {t('Add wallet')}
          </button>,
        )}
      </>
    );
  }

  const titles: Record<View['name'], string> = {
    list: 'Wallets',
    detail: 'Wallet',
    remove: 'Remove wallet',
    rename: 'Rename wallet',
    add: 'Add wallet',
    scan: 'Scan QR code',
    enter: 'Add wallet',
    kinds: 'Add wallet',
    input: 'Add wallet',
    checking: 'Add wallet',
    candidates: 'Add wallet',
    confirm: 'Add wallet',
  };
  // Escape, the backdrop and the header's Close do not close the sheet while an add, a rename, a removal or the check of
  // a password runs: its result stays visible, and an add that waits for the password does not run after the sheet is
  // gone.
  const closing = busy || passwordBusy;
  // On a page: the way back of each step in the bar. The list has none, there Back leaves the page.
  function stepBack(): (() => void) | undefined {
    if (askPassword) return () => setAskPassword(undefined);
    if (view.name === 'list') return undefined;
    if (view.name === 'detail' || view.name === 'add') return () => show({ name: 'list' });
    if (view.name === 'remove' || view.name === 'rename') return () => show({ name: 'detail', item: view.item });
    if (view.name === 'checking' || view.name === 'candidates' || view.name === 'confirm') {
      return () => backToKey(view.manual);
    }
    return () => show({ name: 'add' });
  }
  return (
    <PasskeySheet
      title={t(titles[view.name])}
      busy={closing}
      returnFocus={returnFocus}
      onBack={stepBack()}
      onClose={() => {
        if (!closing) onClose();
      }}
    >
      <div ref={content}>{body()}</div>
    </PasskeySheet>
  );
}
