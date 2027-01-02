import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';
import { DFX_REASON_TEXTS, DFX_STATE_TEXTS } from '../components/home/wallet/passkey-business';
import {
  PASSKEY_ERROR_CLAIM_PENDING,
  PASSKEY_ERROR_RECEIVE_MISMATCH,
  PASSKEY_ERROR_SEND_UNCONFIRMED,
  PASSKEY_ERROR_SIGN_CHECK,
  PASSKEY_ERROR_SIGN_REFUSED,
  PASSKEY_ERROR_SWAP_CAP,
  PASSKEY_ERROR_SWAP_CHANGED,
  PASSKEY_ERROR_SWAP_INCOMPLETE,
  PASSKEY_ERROR_SWAP_INTERRUPTED,
  PASSKEY_ERROR_SWAP_NOT_MINIMAL,
} from '../components/home/wallet/passkey-error-text';
import {
  SPARK_FEE_BINDING,
  SPARK_SWAP_EXPLAINED,
  SPARK_SWAP_LABEL,
  SPARK_SWAP_LIMIT,
  SPARK_SWAPPING,
  SPARK_SEND_EARLIER_HINT,
  SPARK_SEND_EARLIER_ON_WAY_HINT,
} from '../components/home/wallet/passkey-spark-send';
import {
  SPARK_NOT_KNOWN,
  SPARK_WAIT_LONG,
  SPARK_WAIT_NOTHING_SENT,
} from '../components/home/wallet/passkey-spark-payment';
import {
  SPARK_COMPARE_FAILED,
  SPARK_COMPARE_LIMIT,
  SPARK_COMPARE_TIMEOUT,
  SPARK_COMPARING,
} from '../components/home/wallet/passkey-spark-refresh';

it('keeps the home translation keys aligned across German, French and Italian', () => {
  const keys = (translation: { 'screens/home': Record<string, string> }) =>
    Object.keys(translation['screens/home']).sort();
  expect(keys(fr)).toEqual(keys(de));
  expect(keys(italian)).toEqual(keys(de));
});

it('keeps the glass labels separate from Expert mode', () => {
  expect(de['screens/home'].On).toBe('Ein');
  for (const [catalog, on, off] of [
    [de, 'An', 'Aus'],
    [fr, 'Activé', 'Désactivé'],
    [italian, 'Attivo', 'Disattivato'],
  ] as const) {
    expect(catalog['screens/settings'].On).toBe(on);
    expect(catalog['screens/home'].Off).toBe(off);
  }
});

const addedHomeKeys = [
  // The choice of how to add a wallet in the glass design.
  'Add a wallet you already have.',
  'With the camera',
  'From the clipboard',
  'Words, key or address',
  'By kind',
  'Full access',
  // The hardware wallets in the glass design.
  'Connect {{device}} with {{transport}}',
  'Set an amount',
  'Note for the payer',
  'For example dinner',
  'Payment request copied',
  'Payment on its way',
  'Via',
  'Note',
  'Your account',
  'KYC level',
  'Not verified yet',
  'Your referral link',
  'Welcome to DFX',
  'Give your wallet a name',
  'Set your password',
  'Write it down. Nobody can reset it.',
  'Keep unlocked for {{days}} days',
  // The recipient of a transfer in the glass design.
  'Postal code',
  // The Copy tile of Receive after a refused copy (DFXswiss/app#2111).
  'Not copied',
  'EVM',
  // A change of a balance without a transaction that explains it (passkey-business.ts).
  'Balance adjustment',
  // The EVM address of Receive with the choice of its network (passkey-evm-receive.tsx).
  'EVM network',
  'Change network',
  'This address receives on: {{networks}}. Assets on other networks and assets DFX does not list do not show in this wallet.',
  'Test environment with simulated networks: {{networks}}. Only test coins without value arrive at this address. Do not send real funds to it.',
  'Your EVM address could not be confirmed. It shows here once DFX has registered it.',
  'Bitcoin',
  'Spark',
  'Paste',
  'Enter',
  'Point the camera at a Bitcoin QR code',
  'Camera access is off',
  'Allow the camera to scan a QR code, or paste or enter the address below.',
  'Allow camera',
  'No Bitcoin address to paste',
  'Copy a Bitcoin address first, or enter it by hand.',
  'Enter address',
  'Bitcoin address',
  'Starts with bc1, 1 or 3.',
  'Starts with tb1, m, n or 2.',
  'Starts with bcrt1.',
  'Contacts',
  'To bank',
  'Opening…',
  'Copy',
  'Share',
  'Amount',
  'Paste is not available in this browser.',
  'Clipboard is not available.',
  'QR scanning is not available in this browser.',
  'QR scanning needs a secure connection (HTTPS). Paste or enter the address below.',
  'No camera was found. Paste or enter the address below.',
  'This browser has no passkey support',
  'Log in with your passkey',
  'Preparing your login…',
  'Creating your wallet',
  'Your browser now asks you to save the passkey. Confirm it with your fingerprint, face or device PIN.',
  'Do you already have a DFX Web Wallet?',
  'Log in with existing wallet',
  'Create a new wallet',
  'Continue',
  'This passkey does not belong to a DFX Web Wallet',
  'This device offered a passkey that DFX does not recognize. Create a new wallet. If the device offers that same passkey again, delete the saved DFX passkey in your password settings, then try again.',
  'Open this page in your browser',
  'Passkeys do not work inside Telegram or other in-app browsers. Open this page in Safari or Chrome to log in.',
  "On iPhone, you'll find the compass or Safari icon at the top right.",
  'Open in browser',
  'Copy link',
  'Copied',
  'The wallet does not open inside another page. Open it in its own tab to log in with your passkey.',
  'Open in its own tab',
  'Open your DFX Web Wallet first.',
  'This passkey does not match the addresses of this wallet. The wallet was not opened.',
  'The wallet service runs on a network this app does not accept. The wallet was not opened.',
  'The wallet is not available on this host.',
  // The way back of the views the wallet cannot go on from.
  'Back to DFX',
  'The network fee rate of this payment is above the current fast rate.',
  'The network fee of this payment is too high for its amount.',
  'The prepared payment pays to an address type this wallet cannot size.',
  'This passkey cannot hold a wallet on this device.',
  'This operating system cannot sign in with a passkey.',
  'This operating system ({{version}}) cannot sign in with a passkey.',
  'Log in',
  'The DFX Web Wallet was revoked.',
  'A passkey is a digital key that replaces passwords.',
  'You log in to your wallet only with this passkey. DFX never sees your keys.',
  '1 to {{max}} characters.',
  'Try again',
  'Wallet',
  'Settings',
  'Total balance',
  'Show wallet',
  'Hide wallet',
  'Your wallet',
  'Addresses',
  'Lightning (Spark)',
  'Ethereum & EVM',
  'Buy',
  'Sell',
  'Send',
  'Receive',
  'Bank purchase',
  'Receive Bitcoin to my address',
  'Send Bitcoin to an address',
  'History',
  'Scan',
  'Glass effect',
  'Receive or buy',
  'Send or sell',
  'Show address and QR code',
  'By bank transfer',
  'To your bank account',
  'Send to a contact',
  'Available soon',
  'Show less',
  'Welcome',
  'Your wallet is ready',
  'Only you have access to your Bitcoin',
  'How would you like to start?',
  'Buy Bitcoin',
  'With CHF or EUR by bank',
  'Transfer to your wallet',
  'From another wallet or an exchange',
  'Enter amount and address',
  'Scan QR code',
  'On-Chain',
  'You send',
  'Enter the amount in',
  'Address recognised',
  'Continue to review',
  'Clipboard is empty',
  'Press and hold the field and choose Paste',
  'Enter an amount',
  "You don't have that much available",
  'You have no balance yet',
  'Add addresses and keys',
  'Additional features',
  'For experienced users',
  'Real bitcoin',
  'Test coins have no value',
  'Testnet · coins without value',
  'Wallet and support',
  'Security and help',
  'Recovery words and exit',
  'With your 12 words, also without DFX',
  'Reload, check the passkey, diagnostic',
  'This passkey then no longer opens your wallet',
  'Show more',
  'That is all your transactions.',
  'Loading more transactions',
  'No transactions yet.',
  'This passkey did not unlock the wallet. Please try again with the passkey of this wallet.',
  'Use another passkey',
  'Passkey on this device',
  'Unlocked',
  'Security',
  'Export recovery phrase',
  'Help',
  'Reload data',
  'Check passkey status',
  'Record a diagnostic',
  'You will sign in again',
  'Advanced',
  // The FAQ row of the settings (switch walletSettingsGroups, without walletSupport).
  'Support',
  'Support for your questions',
  'FAQ on docs.dfx.swiss, opens in a new tab',
  'Danger zone',
  'Block passkey',
  'This passkey will no longer open the wallet. This cannot be undone.',
  'You confirm one last time with this passkey.',
  'I understand that this cannot be undone.',
  'This is your only passkey. After this, nothing opens this wallet in the DFX app. You can then reach your Bitcoin only with your 12 recovery words in another app.',
  'Show recovery words now',
  'This is now your only passkey. Read the warning and confirm again.',
  'Cancel',
  'Block',
  'Your 12 recovery words are the master key to this wallet. Read each point and confirm it. Only then can you show the words.',
  'Before you continue',
  'I understand: whoever has these words controls my funds.',
  'With the 12 words, anyone can take everything in this wallet, even without your passkey.',
  'I will never give the words to anyone, not even to DFX.',
  'DFX never asks for your words – not by phone, e-mail, chat or support – and cannot restore them for you. Anyone who asks for them wants to steal from you.',
  'I will never enter the words on a website or in a message.',
  'Do not type them into a website, app, chat or e-mail, and do not keep them as a screenshot, photo or in a cloud. Fake pages and stolen backups are the most common way funds are lost.',
  'I will write the words down on paper and keep them in a safe place.',
  'Write them down offline and in the right order. Keep the paper where only you can reach it and where it is protected from loss and damage.',
  'Nobody is watching and my screen is not being shared or recorded.',
  'Check that no person and no camera can see your screen, and that screen sharing, remote access and screen recording are switched off.',
  'I understand: if I lose both my passkey and these words, my funds are lost.',
  'The passkey and the 12 words are the only two ways into this wallet. DFX cannot restore either of them.',
  'Next, you confirm with your passkey. The words then appear on this screen.',
  'Show recovery phrase',
  'Your 12 recovery words',
  'Before you close this window',
  'Write the words down on paper in this order and check each one. Do not copy them, take a screenshot or store them on a device. Keep the paper safe and never show it to anyone. DFX will never ask for these words.',
  'Done',
  'Address copied',
  'Wallet home',
  'Currency',
  'Close',
  'Actions',
  'Diagnostic recorded.',
  'Active',
  'Unknown',
  'Copy address',
  'Not available yet',
  'Payout pending',
  'Could not load transactions.',
  'Matches',
  'Bitcoin Regtest',
  'Bitcoin Testnet4',
  'Received Bitcoin',
  'Sent Bitcoin',
  'Sent to yourself',
  'Unconfirmed',
  'Amount (sats)',
  'sats',
  'To',
  'Change',
  'Available {{amount}} sats',
  'Amount (BTC)',
  'Available {{amount}} BTC',
  'BTC, switch to sats',
  'sats, switch to BTC',
  '{{from}}, switch to {{to}}',
  'Amount ({{currency}})',
  'Available {{amount}}',
  'Send everything',
  'The network fee is taken from the amount.',
  'Network fee',
  'Fast',
  'Normal',
  'Slow',
  'Ultra',
  'Please check the network fee',
  'The network fee is more than a tenth of the amount.',
  'This fee rate is far above what the network asks for right now.',
  'I have checked the network fee and want to pay it.',
  '{{rate}} sat/vB',
  'Fee estimates are not available.',
  'Check the payment',
  'Confirm and send',
  'The payment could not be prepared',
  'Nothing was sent. Try again.',
  'Sending…',
  'Being sent',
  'Sent, waiting for confirmation',
  'Refused by the Bitcoin network',
  'Could not be sent',
  'The receive address is not known yet. Please try again in a few seconds.',
  'This wallet could not be loaded. Please try again.',
  'Sent',
  'Back',
  'This payment was already submitted.',
  'Transaction ID',
  'Payment sent',
  'Waiting for confirmation',
  'DFX could not be reached',
  'Your wallet is fine. Try again in a moment.',
  'Sending is not available for this wallet yet.',
  'Data reloaded.',
  // The comparison with the Spark network and what is incoming (passkey-spark-refresh.ts, passkey-spark.tsx).
  SPARK_COMPARING,
  SPARK_COMPARE_FAILED,
  SPARK_COMPARE_TIMEOUT,
  SPARK_COMPARE_LIMIT,
  'Incoming: {{amount}} sats, not part of the balance yet.',
  'Passkeys on this account: {{count}}.',
  'Only your most recent transactions are shown.',
  'All Bitcoin addresses of this wallet are used. This address is shown again; payments to a reused address are easier to link to you.',
  'The DFX login request does not match this wallet. Nothing was signed.',
  'The DFX session does not belong to this wallet. Nothing was signed.',
  'The prepared payment does not match your request. Nothing was signed.',
  'Transaction',
  'Loading transaction…',
  'Could not load the transaction.',
  'Transaction not found',
  'This transaction is not in the history of this wallet.',
  'This transaction is not in the loaded history. Only your most recent transactions are loaded.',
  'Back to wallet',
  'Status',
  'Network',
  'Block height',
  'Confirmed',
  'Confirmed (1 confirmation)',
  'Confirmed ({{count}} confirmations)',
  'Not yet in a block',
  'Copy transaction ID',
  'Transaction ID copied',
  'View in block explorer',
  // The transaction page: payment amount, fee and total, the recipient, and both transactions of a cancelled payment.
  'Recipient',
  'Total',
  'Original transaction',
  'Cancellation transaction',
  'Refund to your wallet',
  'Display',
  'Language',
  'Test value at the Bitcoin price',
  'Balance',
  'Bitcoin price',
  'Period',
  'All',
  'Chart not available',
  'Loading chart',
  '{{label}} over {{period}}: from {{start}} to {{end}}.',
  'You alone hold your bitcoin. DFX can neither access it nor restore it.',
  'You can find your 12 recovery words at any time under Settings → Export.',
  'How to open your wallet with your 12 words, without DFX',
  'Would you like to check that you wrote them down correctly?',
  'Check my words',
  'Check your words',
  'Look at your paper, not at a screen, and choose the word at each position. You can stop at any time.',
  'Word no. {{position}}?',
  'Correct.',
  'That is not right. Look at your paper again.',
  'All words you checked are correct.',
  'You found every word, but not all at the first try. Correct those words on your paper.',
  'Show the words again',
  // Password wallet of a passkey without PRF.
  'Set your wallet password',
  'Your passkey cannot hold the wallet key on this device. A personal password protects your wallet instead. DFX never sees this password.',
  'Nobody can reset a lost password, not even DFX. Write it down and keep it in a safe place.',
  'Unlock your wallet',
  'Enter the password of this wallet.',
  'Password',
  'Confirm password',
  'Current password',
  'New password',
  'At least {{min}} characters.',
  'The password needs at least {{min}} characters.',
  'The passwords do not match.',
  'Please enter the password.',
  'This password is not correct.',
  'Too many attempts. Please wait a while and try again.',
  'Set password',
  'Unlock',
  'Securing your wallet. This can take a few seconds…',
  'Change password',
  'Your browser then asks for your passkey to confirm the change.',
  'The password was changed.',
  // Stay unlocked on this device, the switch to unlock, and the words of a password wallet.
  'Keep the wallet unlocked on this device for {{days}} days. Signing in with your passkey is still required.',
  'Unlocked on this device until {{date}}.',
  'Ask for the password on this device',
  'This device now asks for the password at the next sign-in.',
  'The password of this wallet is already set. Enter it to open the wallet.',
  'Next, enter the password of this wallet. The words then appear on this screen.',
  // Further wallets (switch walletManagement): the settings entry, the wallets sheet and the QR scan.
  'Wallets',
  'Manage wallets',
  'Add addresses, extended public keys and private keys',
  'Recovery words',
  'Private key',
  'Extended public key',
  'Watch up to 50 Bitcoin addresses. Watch-only: nothing can be sent.',
  'Watch a whole account with its xpub, ypub or zpub. Watch-only: nothing can be sent.',
  'Add a private key (WIF). It is encrypted on this device.',
  'Addresses, one per line',
  'Private key (WIF)',
  'Enter 1 to 50 valid Bitcoin addresses.',
  'This is a secret, not a public key or address. It was not sent. Add it as a private key.',
  'This is a secret, not a public key or address. It was not saved. Add it as a private key.',
  'This is a private extended key. It was not sent. Enter the extended public key instead.',
  'This is not an account extended public key.',
  'This key belongs to another network.',
  'The key and its derivation path do not agree.',
  'This is not a valid private key (WIF).',
  'Enter a name of 1 to 64 characters.',
  'This passkey cannot encrypt keys on this device.',
  'A payment of this wallet is not final yet. Please try again later.',
  'This account already has the most wallets of this kind.',
  'An address of this wallet is already in another wallet of this account.',
  'This key already belongs to a wallet of this account.',
  'This account watches too many addresses already.',
  'Too many changes. Please try again later.',
  'This wallet no longer exists.',
  'Further wallets are not available yet.',
  'Further Bitcoin wallets are not available yet.',
  'The wallet of your passkey cannot be removed.',
  'The wallet could not be added. Please try again.',
  'Too many attempts. Please wait a moment and try again.',
  'The balance could not be loaded. Please try again.',
  'Your wallet session has ended. Lock the wallet and open it again.',
  'This browser cannot encrypt keys. Please use a current browser.',
  'The name looks like a key or recovery words. It was not saved. Choose another name.',
  'Not readable with this passkey',
  'Shown on the wallet home',
  'Sync error',
  'Loading…',
  'Syncing',
  'Keys and recovery words never leave this device unencrypted.',
  'The key is encrypted on this device with your passkey. DFX never sees it.',
  'Name',
  'Adding…',
  'Add wallet',
  'Remove {{name}} from this account?',
  'Its coins stay on the blockchain. Without your own backup of the key or the recovery words you can no longer reach them.',
  'Its coins stay on the blockchain. Only this view is removed.',
  'Removing…',
  'Remove',
  'Remove wallet',
  'Watch-only',
  'This wallet only shows its coins. Nothing can be sent from it.',
  'Some coins of this wallet are shown but cannot be sent from here yet.',
  // Add wallet with content recognition: the shared recipient field, the kinds by hand, the candidates of an extended
  // key, the confirmation and the package's reasons and codes.
  'Watch a wallet by its output descriptor. Watch-only: nothing can be sent.',
  'Add a wallet by its 12, 15, 18, 21 or 24 recovery words. They are encrypted on this device.',
  'Native SegWit (bc1q…)',
  'Taproot (bc1p…)',
  'Nested SegWit (3…)',
  'Legacy (1…)',
  'In use',
  'Not used yet',
  'Still checking',
  'Point the camera at the QR code of a wallet',
  'Nothing to paste',
  'Copy an address, a key or recovery words first, or enter it by hand.',
  'Enter wallet',
  'Address, key, descriptor or recovery words',
  'Allow the camera to scan a QR code, or paste or enter the wallet instead.',
  'QR scanning needs a secure connection (HTTPS). Paste or enter the wallet instead.',
  'No camera was found. Paste or enter the wallet instead.',
  'The checksum of this descriptor is wrong. Check that it was copied completely.',
  'This kind of descriptor cannot be added. Multisig wallets are not supported yet.',
  'These recovery words are not valid. Check every word and its order.',
  'Enter 12, 15, 18, 21 or 24 recovery words.',
  'These are Electrum recovery words. Only recovery words of a BIP-39 wallet can be added.',
  'Enter the recovery words.',
  'This belongs to another network.',
  'This descriptor holds a private key. It was not sent. Enter the descriptor with public keys only.',
  'This is not an address, key, descriptor or recovery words that can be added. Choose the type instead.',
  'This is not a valid descriptor.',
  'This wallet is already in this account.',
  'This wallet cannot be added to this account.',
  'Not readable with this password',
  'The key is encrypted on this device with your password. DFX never sees it.',
  'Passphrase (optional)',
  'Choose type',
  'Checking which addresses of this key are in use…',
  'This key does not tell which address type it uses. Choose the one of your wallet.',
  'Address types',
  '{{count}} transactions',
  'Recognised',
  'Can send',
  'Preview',
  'Descriptor',
  'Cannot send from here yet',
  '{{count}} recovery words',
  '1 address',
  '{{count}} addresses',
  'Key',
  'First address',
  'Enter the password of this wallet. The key or recovery words are encrypted with it.',
  // A password session whose further wallets hold no password key, and the check of an extended key that wallet-api
  // still reads.
  'Enter the password of this wallet to show the names of its keys and recovery words.',
  'Enter the password to show its name',
  'Enter password',
  'Some address types are still being checked. This list updates by itself.',
  'Checking this key takes longer than usual. Choose an address type that was checked, or go back and try again later.',
  // The recipient of a send, checked when it is scanned, pasted or entered (passkey-send-recipient).
  'This is not a valid Bitcoin address.',
  'This address belongs to another Bitcoin network.',
  'This is a Lightning payment request. This wallet sends Bitcoin on-chain only.',
  'This payment request is not valid.',
  'This payment request needs something this wallet does not support.',
  'This amount is too small to send. The minimum is {{amount}}.',
];

// The texts of Spark (Lightning) in the passkey wallet: the session states, the balance row and receiving.
const sparkHomeKeys = [
  'Lightning',
  'Connecting to Lightning…',
  'Lightning is paused while this page is in the background or offline.',
  'Lightning is not reachable right now. Trying again…',
  'Lightning could not be started for this wallet.',
  'The Lightning balance could not be updated.',
  'Updated {{time}}',
  'Lightning is switched off.',
  'The wallet is locked. Open it again to use Lightning.',
  'Your wallet session has ended. Open the wallet again to use Lightning.',
  'Lightning of this wallet is open in another account. Close it there first.',
  'Lightning invoice',
  'Creating the invoice…',
  'The invoice could not be created',
  'Copy invoice',
  'Spark address',
  'Loading the Spark address…',
  'The Spark address could not be loaded',
  'Optional',
  'Description',
  'Create invoice',
  'New invoice',
  'Not every price is current.',
  'Expires {{time}}',
  'Payment received',
  'Received {{time}}',
  'This invoice has expired.',
];

it('translates the Spark texts of the passkey wallet in German, French and Italian', () => {
  for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
    const home = messages as Record<string, string>;
    for (const key of sparkHomeKeys) {
      expect(typeof home[key]).toBe('string');
      expect(home[key].trim()).not.toBe('');
      expect(home[key]).toBe(home[key].trim());
      // The network's name is the same in every language; every other text is translated.
      if (key !== 'Lightning') expect(home[key]).not.toBe(key);
    }
    expect(home['Updated {{time}}']).toContain('{{time}}');
    expect(home['Expires {{time}}']).toContain('{{time}}');
    expect(home['Received {{time}}']).toContain('{{time}}');
  }
});

// The texts of the destination check on the send page and of paying over Lightning.
const sendDestinationKeys = [
  'Checking the destination…',
  'This destination cannot be used',
  'This destination cannot be paid from this wallet.',
  'The amount comes from the scanned or pasted code.',
  'Point the camera at a QR code',
  'Address or invoice',
  'Nothing to paste',
  'Copy an address or an invoice first, or enter it by hand.',
  'The payment could not be completed',
  'The result of this payment is not known yet. Do not pay it again.',
  'The amount or the fee has changed. Please check the payment again.',
  'The payment failed. Nothing was sent.',
  'The payment was refused. Nothing was sent.',
  'The payment expired. Nothing was sent.',
  'Payment',
  'Amount',
  'Expires',
  'Amount ({{currency}})',
  'This payment cannot be confirmed: its amount, fee or total is missing.',
  'The amount in sats and the fee are shown before you confirm.',
  'Total',
  'Amount you entered',
  'Price of 1 BTC',
  'Offer valid until',
  'Refresh the offer',
  'New payment',
  'This payment was started but not confirmed yet.',
  'Continue this payment',
  'A Lightning payment is unfinished',
  'Show',
  'Unfinished Lightning payments',
  'No Lightning payment is unfinished.',
  'Loading the unfinished payments…',
  'The unfinished payments could not be updated.',
  'This payment is on its way. It is only checked, never paid again.',
  'This payment cannot be continued here: this device does not hold the code it was started with. Decline it, or scan the code again to pay.',
  'Check this payment',
  'Decline this payment',
  'The code names another amount ({{amount}} sats). The amount of the invoice is paid.',
  'Check again',
  'Show the payment that is on its way',
  'Preparing the payment…',
  // A send of an earlier code: one that is closed, and one the user confirmed that is followed to its end.
  'The earlier payment is being closed.',
  'The earlier payment is on its way.',
  'The earlier payment was sent.',
  // The steady screen of a payment: what follows the earlier payment, a fact not known yet, and a long wait.
  SPARK_SEND_EARLIER_HINT,
  SPARK_SEND_EARLIER_ON_WAY_HINT,
  SPARK_NOT_KNOWN,
  SPARK_WAIT_LONG,
  SPARK_WAIT_NOTHING_SENT,
];

it('translates the texts of the destination check and of Lightning payments in German, French and Italian', () => {
  for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
    const home = messages as Record<string, string>;
    for (const key of sendDestinationKeys) {
      expect(typeof home[key]).toBe('string');
      expect(home[key].trim()).not.toBe('');
      expect(home[key]).toBe(home[key].trim());
      // "Total" is the same word in French (the catalog's existing entry); every other text is translated.
      if (key !== 'Total') expect(home[key]).not.toBe(key);
    }
    expect(home['Amount ({{currency}})']).toContain('{{currency}}');
  }
});

// The texts of the leaf swap on the confirm step of a Lightning payment, of the binding fee, and the sentences of the
// codes of wallet-api and the wallet package that came with the swap and the sign context.
const sparkSwapKeys = [
  SPARK_FEE_BINDING,
  SPARK_SWAP_LABEL,
  SPARK_SWAP_EXPLAINED,
  SPARK_SWAP_LIMIT,
  SPARK_SWAPPING,
  PASSKEY_ERROR_SWAP_CAP,
  PASSKEY_ERROR_SWAP_CHANGED,
  PASSKEY_ERROR_SWAP_NOT_MINIMAL,
  PASSKEY_ERROR_SWAP_INCOMPLETE,
  PASSKEY_ERROR_SWAP_INTERRUPTED,
  PASSKEY_ERROR_SIGN_CHECK,
  PASSKEY_ERROR_SIGN_REFUSED,
  PASSKEY_ERROR_SEND_UNCONFIRMED,
  PASSKEY_ERROR_RECEIVE_MISMATCH,
  PASSKEY_ERROR_CLAIM_PENDING,
];

it('translates the texts of the leaf swap and of its codes in German, French and Italian', () => {
  expect(new Set(sparkSwapKeys).size).toBe(15);
  for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
    const home = messages as Record<string, string>;
    for (const key of sparkSwapKeys) {
      expect([key, typeof home[key]]).toEqual([key, 'string']);
      expect(home[key].trim()).not.toBe('');
      expect(home[key]).toBe(home[key].trim());
      expect(home[key]).not.toBe(key);
    }
    expect(home[SPARK_SWAP_EXPLAINED]).toContain('{{sats}}');
    // The cap is the same number in every language.
    for (const key of [SPARK_SWAP_LIMIT, PASSKEY_ERROR_SWAP_CAP]) expect(home[key]).toMatch(/1[’ ]000[’ ]000/);
  }
});

// The texts of the passkey confirmation of a Lightning payment (wallet-api's transactionPasskeyConfirmation).
const lightningPasskeyKeys = [
  'Confirm with your passkey…',
  'The passkey was not confirmed. Nothing was sent.',
  'Your account asks for your passkey to confirm this payment. Nothing was sent. Please start the payment again.',
];

it('translates the texts of the passkey confirmation of a Lightning payment in German, French and Italian', () => {
  for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
    const home = messages as Record<string, string>;
    for (const key of lightningPasskeyKeys) {
      expect(typeof home[key]).toBe('string');
      expect(home[key].trim()).not.toBe('');
      expect(home[key]).toBe(home[key].trim());
      expect(home[key]).not.toBe(key);
    }
  }
});

// The texts of the contact book (passkey-contacts.tsx, passkey-contacts-api.ts, passkey-contact-save.tsx) and its entries.
const contactKeys = [
  'Addresses you pay often',
  'Choose from your contacts',
  'Address',
  'Address {{number}}',
  'Remove address {{number}}',
  'Add another address',
  'Bitcoin, Spark or Lightning address',
  'Open {{name}}',
  'Saving…',
  'Save',
  'Delete contact',
  'Edit contact',
  'Add contact',
  'Delete {{name}}?',
  'Only the contact is deleted. Your payments stay as they are.',
  'Deleting…',
  'Delete',
  'Choose an address',
  'Contacts found: {{count}}',
  'No contacts yet',
  'Save the addresses you pay often and choose them when you send.',
  'Search contacts',
  'No contact found',
  'Edit {{name}}',
  'Contact saved.',
  'Contact deleted.',
  'Save as contact',
  'Lightning address',
  'Belongs to a network that is not in use now.',
  'Cannot be paid from this wallet at the moment.',
  'This contact no longer exists.',
  'This address is no longer saved in this contact. Choose an address.',
  'This contact was changed in the meantime. If you save, your entry replaces what is saved now:',
  'This contact was changed on another device. Nothing was saved. Check it and save again.',
  'This contact was changed on another device. It was not deleted. Check it and delete again.',
  'Your contacts cannot be changed at the moment. Please try again later.',
  'This name is too long or not valid. Enter another name.',
  'Enter at least one address.',
  'This contact has too many addresses.',
  'This is not a Bitcoin, Spark or Lightning address.',
  'This can be paid only once, so it cannot be saved. Enter an address instead.',
  'This kind of address cannot be saved.',
  'This address is entered twice or already saved.',
  'This address is already saved in another contact.',
  'Your contact book is full. Delete a contact to add another.',
  'Too many changes in a short time. Please wait a moment and try again.',
  'This looks like a private key or recovery words. It was not saved.',
];

it('translates the texts of the contact book in German, French and Italian', () => {
  for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
    const home = messages as Record<string, string>;
    for (const key of contactKeys) {
      expect([key, typeof home[key]]).toEqual([key, 'string']);
      expect(home[key].trim()).not.toBe('');
      expect(home[key]).toBe(home[key].trim());
      expect(home[key]).not.toBe(key);
      for (const value of key.match(/{{\w+}}/g) ?? []) expect(home[key]).toContain(value);
    }
  }
});

// Network names, the fee unit and the name of the Ultra fee read the same in every language.
const sameEverywhere = ['Bitcoin Regtest', 'Bitcoin Testnet4', '{{rate}} sat/vB', 'sats', 'Ultra', 'On-Chain'];

const unchangedTranslations: Record<string, string[]> = {
  de: [
    'EVM',
    'Bitcoin',
    'Spark',
    'Wallet',
    'Lightning (Spark)',
    'Ethereum & EVM',
    'Normal',
    'Status',
    'Wallets',
    'Name',
    'Taproot (bc1p…)',
    'Native SegWit (bc1q…)',
    'Nested SegWit (3…)',
    'Legacy (1…)',
    'Passphrase (optional)',
    'Descriptor',
    'Support',
    ...sameEverywhere,
  ],
  fr: [
    'EVM',
    'Bitcoin',
    'Spark',
    'Wallet',
    'Actions',
    'Transaction',
    'Contacts',
    'Lightning (Spark)',
    'Ethereum & EVM',
    'Normal',
    'Wallets',
    '{{count}} transactions',
    'Taproot (bc1p…)',
    'Total',
    'Support',
    'Via',
    'Note',
    ...sameEverywhere,
  ],
  it: [
    'EVM',
    'Bitcoin',
    'Spark',
    'Wallet',
    'Password',
    'Lightning (Spark)',
    'Ethereum & EVM',
    'Taproot (bc1p…)',
    ...sameEverywhere,
  ],
};

const paymentSimulationKeys = [
  'Test environment only',
  'Simulate payment',
  'Payment simulated. The purchase is now processed like a real bank transfer.',
  'Simulate payout',
  'Payout simulated.',
  'The simulation failed. Please try again.',
];

it('translates the STG/DEV simulation texts in German, French and Italian', () => {
  for (const messages of [de['screens/payment'], fr['screens/payment'], italian['screens/payment']]) {
    for (const key of paymentSimulationKeys) {
      const value = (messages as Record<string, string>)[key];
      expect(typeof value).toBe('string');
      expect(value.trim()).not.toBe('');
      expect(value).not.toBe(key);
    }
  }
});

// Sentences of wallet-api's error catalog (`userMessage`) that its payment life cycle added or reworded: the page
// shows them through these keys, so each must be translated, and the earlier wording must not stay behind.
const walletApiRefusalKeys = [
  'Another payment from your account is still being sent. Please wait until it is sent or has failed.',
  // PaymentUnresolved with the reason alreadySent (DFXswiss/wallet-api#430, src/common/wallet-error-catalog.ts).
  'This payment is already on its way, so it is not sent a second time. If it is not confirmed yet, you can speed it up or cancel it where the wallet offers this.',
  // The other sentences DFXswiss/wallet-api#430 adds or rewords there: BroadcastRejected with the reason refusedAfterSent,
  // a cancellation or speed-up that was not sent itself, PrepareExpired, and the reasons released, superseded,
  // inputsSpent and feeTooLow.
  'The Bitcoin network had accepted this payment and now refuses it. It may still be confirmed. Please check your history and your balance before you pay again.',
  'This transaction was meant to replace a payment that was already sent, and was not sent itself. That payment may still be confirmed. Please check its status before you try again.',
  'This payment can no longer be sent. Nothing left your wallet. Please start a new payment.',
  'This payment was discarded before it was sent. Nothing left your wallet. Please start a new payment.',
  'A newer payment replaced this one. Nothing left your wallet with it. Please start a new payment.',
  'The coins of this payment were spent in the meantime. This payment was not sent. Please check your balance and start a new payment.',
  'The Bitcoin network now asks for a higher fee. Nothing left your wallet. Please start a new payment.',
  'This payment was already submitted and can no longer be cancelled.',
  'This payment was already submitted. Please check its status before you pay again.',
  'Another version of this payment takes its place.',
  'This payment was cancelled. It did not reach its destination; the coins are back in your wallet.',
  'You already paid this request or its payment is still being processed. It is not paid a second time; please wait for the result.',
  'The coins of this payment cannot be taken back now.',
  'This payment request has expired. Nothing left your wallet. Please request it again.',
  'A payment can only spend the coins of one wallet. Please send from one wallet at a time.',
  'This imported wallet is not known. Please reload the wallet.',
  'This wallet cannot be shown this way. Please reload the wallet.',
  // FeeExceedsAmount with a share for an unconfirmed parent (packageFee, DFXswiss/wallet-api#197).
  'The network fee would be higher than the amount, because it also pays for an incoming payment that is not confirmed yet. Choose a lower fee, wait for the confirmation, or send a larger amount.',
  // The fee choice and Change amount after a refused prepare (DFXswiss/app#2110).
  'Nothing was sent. Choose another network fee below or change the amount.',
  'Nothing was sent. Choose another network fee below.',
  '{{from}} is not possible for this amount, so {{to}} is selected.',
  'Change amount',
];

it("translates wallet-api's added and reworded refusal sentences in German, French and Italian", () => {
  for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
    const home = messages as Record<string, string>;
    for (const key of walletApiRefusalKeys) {
      expect(typeof home[key]).toBe('string');
      expect(home[key].trim()).not.toBe('');
      expect(home[key]).not.toBe(key);
    }
    expect(
      home['Another payment from this wallet is still being sent. Please wait until it is sent or has failed.'],
    ).toBeUndefined();
    // The earlier wording named a higher network fee, which can be a second payment.
    expect(Object.keys(home).filter((key) => key.startsWith('Exactly this payment was already sent'))).toEqual([]);
  }
});

function checkAddedTranslations(language: string, messages: Record<string, string>): void {
  for (const key of addedHomeKeys) {
    expect(typeof messages[key]).toBe('string');
    expect(messages[key].trim()).not.toBe('');
    expect(messages[key]).toBe(messages[key].trim());
    if (!unchangedTranslations[language].includes(key)) expect(messages[key]).not.toBe(key);
  }
}

it('translates each addedHomeKeys entry in German, French and Italian', () => {
  for (const [language, messages] of [
    ['de', de['screens/home']],
    ['fr', fr['screens/home']],
    ['it', italian['screens/home']],
  ] as const) {
    checkAddedTranslations(language, messages);
  }
});

// Swap is the entry of the wallet's own page /wallet/swap, which shows only while wallet-api names a pair.
it('names the wallet actions as the owner asked', () => {
  const expected = {
    de: { Receive: 'Empfangen', Send: 'Senden', Swap: 'Tauschen' },
    fr: { Receive: 'Recevoir', Send: 'Envoyer', Swap: 'Échanger' },
    it: { Receive: 'Ricevi', Send: 'Invia', Swap: 'Scambia' },
  };
  for (const [language, messages] of [
    ['de', de['screens/home']],
    ['fr', fr['screens/home']],
    ['it', italian['screens/home']],
  ] as const) {
    const home = messages as Record<string, string>;
    expect({ Receive: home.Receive, Send: home.Send, Swap: home.Swap }).toEqual(expected[language]);
  }
});

it('no longer mentions a Safe key the Bitcoin-only passkey wallet does not have', () => {
  for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
    for (const [key, value] of Object.entries(messages)) {
      expect(key).not.toMatch(/Safe key/);
      expect(value).not.toMatch(/Safe-Schlüssel|clé du Safe|chiave del Safe/);
    }
  }
});

// The entry page of the merged history shows the DFX state and reason in the texts of the app's transaction screen
// (screens/payment); each one it can show needs a translation there.
it('translates every DFX state and reason text of the history entry page in German, French and Italian', () => {
  const texts = [...Object.values(DFX_STATE_TEXTS), ...Object.values(DFX_REASON_TEXTS)];
  for (const messages of [de['screens/payment'], fr['screens/payment'], italian['screens/payment']]) {
    const payment = messages as Record<string, string>;
    for (const text of texts) {
      expect([text, typeof payment[text]]).toEqual([text, 'string']);
      expect(payment[text].trim()).not.toBe('');
    }
  }
});

it('keeps the existing generic error translated', () => {
  const key = 'Something went wrong. Please try again.';
  for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
    expect(messages[key].trim()).not.toBe('');
    expect(messages[key]).not.toBe(key);
  }
});

it('rejects missing and empty translations of added home keys', () => {
  const missing: Record<string, string> = { ...de['screens/home'] };
  delete missing['EVM'];
  expect(() => checkAddedTranslations('de', missing)).toThrow();
  const empty = { ...de['screens/home'], EVM: '' };
  expect(() => checkAddedTranslations('de', empty)).toThrow();
  const whitespace = { ...de['screens/home'], EVM: ' ' };
  expect(() => checkAddedTranslations('de', whitespace)).toThrow();
});
