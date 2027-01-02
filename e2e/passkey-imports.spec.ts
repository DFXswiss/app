import * as bitcoin from 'bitcoinjs-lib';
import { expect, test, type Page, type Route } from './visual/fixtures';
import { waitForGlassRest } from './helpers/passkey-spec';
import {
  DESK_RECEIVED,
  DESK_SESSION,
  SEND_DESTINATION,
  deskConfirmationChallenge,
  deskOutgoing,
  fulfillJson,
  openDesk,
  openSettingsGroup,
  registerThroughGuidance,
} from './helpers/passkey-wallet';

// Baselines of the imported wallets (M-03 part B) in passkey-imports-sheet.tsx and of the import warning in
// passkey-revoke-sheet.tsx: the list (empty, one import, an import this passkey cannot open with its remove
// confirmation, a passkey without slot key, a refused import), the add form (first address, a word that is no recovery
// word, suggestions, the Electrum note, the BIP39 passphrase, an invalid name), the opened import (opening, balance per
// address type with the read-only note, history, receive address, recovery words, remove confirmation), a payment
// (review, sending, sent, sent with an open outcome, kept with an unknown one or refused) and the block sheet while it checks the imports,
// when the check failed and when it names the imports only this passkey opens. Every state is listed in
// e2e/visual/passkey-catalog.json. The SDK encrypts the words on the page with the in-page authenticator's second PRF
// output; the wallet-api answers below store and return that ciphertext as wallet-api does, and answer the account,
// prepare and submit of the import from fixtures. They prove no wallet-api answer, no encryption a server could check
// and no payment.

const MOBILE = { width: 390, height: 844 };
const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
// Valid BIP39 words that are an Electrum seed as well (found by search with the SDK's own check).
const ELECTRUM_LIKE = 'loop average shiver sniff book force away vital asthma thrive actual auction';
// An Electrum segwit seed that is no valid BIP39 phrase (found by search with the SDK's own check).
const ELECTRUM_ONLY = 'another once filter bind square excuse throw novel crunch pact club mammal';
const NOW = '2026-12-07T08:00:00.000Z';
const ACCOUNT_ID = '00000000-0000-4000-8000-00000000d001';
const SAVINGS_BALANCE = 150000;

// The BIP-84 regtest addresses of WORDS (m/84h/1h/0h/<chain>/<index>), as the SDK derives them.
const RECEIVE = [
  'bcrt1q6rz28mcfaxtmd6v789l9rrlrusdprr9pz3cppk',
  'bcrt1qd7spv5q28348xl4myc8zmh983w5jx32cs707jh',
  'bcrt1qxdyjf6h5d6qxap4n2dap97q4j5ps6ua8jkxz0z',
  'bcrt1qynpgs6wap6h9uvy7j0xlesew2w82qn039tzepj',
  'bcrt1q677973lw0w796gttpy52f296jqaaksz0kadvlr',
];
const CHANGE = [
  'bcrt1q9u62588spffmq4dzjxsr5l297znf3z6jkgnhsw',
  'bcrt1qkwgskuzmmwwvqajnyr7yp9hgvh5y45kg984qvy',
  'bcrt1q2vma00td2g9llw8hwa8ny3r774rtt7ae3q2e44',
  'bcrt1qdz50mh3c5n2nyhazlxcum3ckwd7vppfh3r8tkx',
  'bcrt1qw3xfnyuspj8qnr2envc448mxwam7f7p249rqs0',
];
// The same paths of WORDS with PASSPHRASE: another wallet.
const PASSPHRASE = 'extra words';
const PASSPHRASE_RECEIVE = [
  'bcrt1q998546tsc6rc02jd84rhcxhh4eqtm7njze7vv9',
  'bcrt1qpjswrarqd2ealm88982nhj3c4vnnnn02znwk55',
  'bcrt1qswdz0357d0rp09x8alta85tphp9ch2t3dsxhgj',
  'bcrt1quxw0dr6jak28ututlv55dw48z8zaqcn02eajse',
  'bcrt1q8spdx9gmyd9qx3a9euq9tx0e3vrwk5t3tqmt0p',
];
const PASSPHRASE_CHANGE = [
  'bcrt1q0twe6zg2kz48nu0f2hnjzndfcfds3rhwryn7da',
  'bcrt1q4ewa82re2f0cnrv6t0yc00v8hknh09j0ywj2hg',
  'bcrt1qjwljx6w5huvp7e5k75enwlnmr5pns3qku2h0cv',
  'bcrt1qgfp43we8pl82llegsj5ruc22rp0g4j2vvs57x4',
  'bcrt1q0yvz6jwz7wwjy87fmayeqk75l4tgrm0sq7tvfa',
];
// Sats per address type of the import: BIP-84 holds coins on its first receive address; Taproot holds coins this app
// shows but does not send (the read-only note).
const BALANCES: Record<string, number> = { wpkh: SAVINGS_BALANCE, tr: 12000, 'sh-wpkh': 0, pkh: 0 };

// An import another passkey of the account stored: this passkey has no slot of it, so the list shows it as unreadable.
const FOREIGN_IMPORT = {
  id: '00000000-0000-4000-8000-00000000f001',
  createdAt: NOW,
  updatedAt: NOW,
  payload: { v: 1, alg: 'A256GCM', nonce: 'AAAAAAAAAAAAAAAA', ciphertext: 'A'.repeat(64) },
  slots: [
    {
      v: 1,
      id: '00000000-0000-4000-8000-00000000f002',
      kind: 'passkey-prf',
      credentialId: 'b3RoZXItcGFzc2tleQ',
      kdf: null,
      nonce: 'AAAAAAAAAAAAAAAA',
      wrappedKey: 'A'.repeat(64),
      createdAt: NOW,
    },
  ],
};

interface ImportRouteOptions {
  // The session answer names no wallet account: no slot key, so imports are not available.
  withoutAccount?: boolean;
  // Imports the account holds before the test adds any.
  seeds?: Record<string, unknown>[];
}

// What a test changes while it runs: how the next answers of a route look.
interface ImportRouteState {
  list: 'ok' | 'hold' | 'fail';
  // The answer of storing an import: stored, or the limit of 20 reached.
  store: 'ok' | 'limit';
  descriptor: 'ok' | 'hold' | 'elsewhere' | 'in-account';
  // The import's account: with coins, without any coins or history, or its addresses still being read.
  account: 'ok' | 'empty' | 'syncing';
  // The import's BIP-84 addresses, receive before change; its coins lie on the first one.
  addresses: string[];
  prepare: 'ok' | 'insufficient';
  // `refused`: wallet-api never took the payment (400 TransactionConfirmationInvalid). `ended`: wallet-api answers that
  // the prepared payment can no longer be sent (410 PrepareExpired). `network-refused`: it took the payment and the
  // Bitcoin network refused the last attempt (with a rejected `sentRow` in the account answer).
  submit: 'ok' | 'hold' | 'unknown' | 'unresolved' | 'refused' | 'ended' | 'network-refused';
  // The row of the prepared payment in the import's account answer, once wallet-api has taken it.
  sentRow?: Record<string, unknown>;
  // The begin of the passkey confirmation of the payment (wallet-api transactionPasskeyConfirmation, on in the desk's
  // config): the challenge bound to the import's prepared payment, or wallet-api's refusal of the begin.
  confirm: 'ok' | 'fail';
  remove: 'ok' | 'payment-pending';
}

function refusal(statusCode: number, code: string): Record<string, unknown> {
  return { statusCode, code, message: code };
}

function body(raw: string | null): Record<string, unknown> {
  try {
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function importAccount(
  scriptType: unknown,
  { account: kind, addresses: own }: Pick<ImportRouteState, 'account' | 'addresses'>,
): Record<string, unknown> {
  const balance = (type: string) => (kind === 'empty' ? 0 : (BALANCES[type] ?? 0));
  const total =
    typeof scriptType === 'string'
      ? balance(scriptType)
      : Object.keys(BALANCES).reduce((sum, type) => sum + balance(type), 0);
  const addresses =
    scriptType === 'wpkh'
      ? own.map((address) => {
          const value = address === own[0] ? total : 0;
          return {
            address,
            confirmed: value,
            unconfirmed: 0,
            total: value,
            txCount: value ? 1 : 0,
            used: value > 0,
            ...(kind === 'syncing' ? { syncing: true } : {}),
          };
        })
      : [];
  return {
    blockchain: 'BitcoinRegtest',
    tipHeight: 210,
    balance: { confirmed: total, unconfirmed: 0, total },
    addresses,
    utxos: [],
    history: total > 0 ? [{ ...DESK_RECEIVED, netAmount: total }] : [],
    historyLimit: 50,
    historyComplete: true,
    outgoing: [],
  };
}

const REGTEST = bitcoin.networks.regtest;
const SEND_FEE = 282; // 2 sat/vB (the `normal` rate) × 141 vB: one P2WPKH input, two P2WPKH outputs.

// A wallet-api prepare answer the SDK verifies: one input of the first offered address holding the import's BIP-84
// coins, with its previous transaction (`nonWitnessUtxo`, so the device checks the amount), the destination and the
// change to the requested change address.
function importPrepared(raw: string | null): Record<string, unknown> {
  const request = body(raw);
  const from = (request.addresses as string[])[0];
  const changeAddress = String(request.changeAddress);
  const destination = String(request.destination);
  const amount = Number(request.amount);
  const change = SAVINGS_BALANCE - amount - SEND_FEE;
  const previous = new bitcoin.Transaction();
  previous.version = 2;
  previous.addInput(new Uint8Array(32).fill(7), 0);
  previous.addOutput(bitcoin.address.toOutputScript(from, REGTEST), BigInt(SAVINGS_BALANCE));
  const psbt = new bitcoin.Psbt({ network: REGTEST });
  psbt.addInput({
    hash: previous.getId(),
    index: 0,
    nonWitnessUtxo: previous.toBuffer(),
    witnessUtxo: { script: bitcoin.address.toOutputScript(from, REGTEST), value: BigInt(SAVINGS_BALANCE) },
  });
  psbt.addOutput({ address: destination, value: BigInt(amount) });
  psbt.addOutput({ address: changeAddress, value: BigInt(change) });
  const txid = bitcoin.Transaction.fromBuffer(psbt.data.globalMap.unsignedTx.toBuffer()).getId();
  return {
    blockchain: 'BitcoinRegtest',
    prepareId: '33333333-3333-4333-8333-333333333333',
    psbt: psbt.toBase64(),
    txid,
    destination,
    amount: String(amount),
    inputs: [{ txid: previous.getId(), vout: 0, value: String(SAVINGS_BALANCE), address: from }],
    outputs: [
      { address: destination, value: String(amount), kind: 'destination' },
      { address: changeAddress, value: String(change), kind: 'change' },
    ],
    totalInput: String(SAVINGS_BALANCE),
    fee: String(SEND_FEE),
    change: String(change),
    feeRate: 2,
    vsize: 141,
    changeAddedToFee: 0,
    expiresAt: '2099-01-01T00:00:00.000Z',
  };
}

// wallet-api's imported-seed routes and the import's descriptors, account, prepare and submit, in front of the desk's
// routes: the ciphertext the SDK posts is stored and listed again, as wallet-api does.
async function installImportRoutes(page: Page, options: ImportRouteOptions = {}): Promise<ImportRouteState> {
  const state: ImportRouteState = {
    list: 'ok',
    store: 'ok',
    descriptor: 'ok',
    account: 'ok',
    addresses: [...RECEIVE, ...CHANGE],
    prepare: 'ok',
    submit: 'ok',
    confirm: 'ok',
    remove: 'ok',
  };
  const seeds: Record<string, unknown>[] = [...(options.seeds ?? [])];
  let preparedTxid = '';
  await page.route('**/v1/wallet/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const posted = body(request.postData());
    // wallet-api names the wallet account in the session answer; the slot key of the imports is bound to it.
    if (method === 'POST' && (path.endsWith('/register/finish') || path.endsWith('/authenticate/finish'))) {
      return fulfillJson(route, options.withoutAccount ? DESK_SESSION : { ...DESK_SESSION, accountId: ACCOUNT_ID });
    }
    if (method === 'GET' && path.endsWith('/imported-seeds')) {
      if (state.list === 'hold') return;
      if (state.list === 'fail') {
        return fulfillJson(route, { statusCode: 500, code: 'InternalError', message: 'Failed' }, 500);
      }
      return fulfillJson(route, { items: seeds });
    }
    if (method === 'POST' && path.endsWith('/imported-seeds')) {
      if (state.store === 'limit') return fulfillJson(route, refusal(409, 'TooManyImportedSeeds'), 409);
      const slots = Array.isArray(posted.slots) ? posted.slots : [];
      const seed = {
        id: posted.id,
        createdAt: NOW,
        updatedAt: NOW,
        payload: posted.payload,
        slots: slots.map((slot) => ({ ...(slot as Record<string, unknown>), kdf: null, createdAt: NOW })),
      };
      seeds.push(seed);
      return fulfillJson(route, seed, 201);
    }
    if (method === 'POST' && /\/imported-seeds\/[^/]+\/delete$/.test(path)) {
      if (state.remove === 'payment-pending') {
        return fulfillJson(route, refusal(409, 'ImportedSeedPaymentPending'), 409);
      }
      seeds.splice(0, seeds.length, ...seeds.filter((seed) => !path.includes(`/${String(seed.id)}/`)));
      return route.fulfill({ status: 204 });
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/descriptor') && posted.importId) {
      if (state.descriptor === 'hold') return;
      if (state.descriptor === 'elsewhere') {
        return fulfillJson(route, refusal(409, 'DescriptorRegisteredElsewhere'), 409);
      }
      if (state.descriptor === 'in-account') {
        return fulfillJson(route, refusal(409, 'DescriptorRegisteredInAccount'), 409);
      }
      return fulfillJson(route, {
        descriptorId: `d-${String(posted.descriptor).slice(0, 4)}`,
        descriptor: posted.descriptor,
        scannedAt: NOW,
      });
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/account') && posted.importId) {
      // A payment the network refused stays in the account answer as rejected.
      const outgoing = state.sentRow ? [{ ...deskOutgoing(preparedTxid, 'rejected'), ...state.sentRow }] : [];
      return fulfillJson(route, { ...importAccount(posted.scriptType, state), outgoing });
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/prepare')) {
      if (state.prepare === 'insufficient') return fulfillJson(route, refusal(400, 'InsufficientFunds'), 400);
      const prepared: Record<string, unknown> = importPrepared(request.postData());
      preparedTxid = String(prepared.txid);
      return fulfillJson(route, prepared);
    }
    if (
      method === 'POST' &&
      state.prepare === 'expired' &&
      /\/bitcoin\/BitcoinRegtest\/prepare\/[^/]+\/check$/.test(path)
    ) {
      const ended = {
        ...refusal(410, 'PrepareExpired'),
        userMessage: 'This payment has expired.',
        retryable: false,
      };
      return fulfillJson(route, ended, 410);
    }
    // The passkey confirmation of the import's payment: the desk routes bind their challenge to the desk's own prepared
    // payment, so the import answers it here, bound to the payment it prepared.
    const confirmBegin = /\/bitcoin\/BitcoinRegtest\/prepare\/([^/]+)\/confirm\/begin$/.exec(path);
    if (method === 'POST' && confirmBegin) {
      if (state.confirm === 'fail') return fulfillJson(route, refusal(503, 'ChallengeLockBusy'), 503);
      return fulfillJson(
        route,
        deskConfirmationChallenge(decodeURIComponent(confirmBegin[1]), preparedTxid, DESK_SESSION),
      );
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/submit')) {
      if (state.submit === 'hold') return;
      // An answer with another txid leaves the outcome unknown at once (a network error is retried first).
      if (state.submit === 'unknown') return fulfillJson(route, { txid: 'f'.repeat(64) });
      // A retryable refusal after an attempt with an unknown outcome: the SDK keeps the outcome unknown, with the reason.
      if (state.submit === 'unresolved') {
        const unresolved = {
          ...refusal(409, 'PaymentUnresolved'),
          userMessage: 'Another payment of this wallet is still being sent.',
          retryable: true,
        };
        return fulfillJson(route, unresolved, 409);
      }
      if (state.submit === 'refused') {
        const invalid = {
          ...refusal(400, 'TransactionConfirmationInvalid'),
          userMessage: 'The confirmation of this payment is not valid. Nothing was sent.',
          retryable: false,
        };
        return fulfillJson(route, invalid, 400);
      }
      if (state.submit === 'network-refused') {
        const final = {
          ...refusal(422, 'BroadcastRejected'),
          userMessage:
            'The Bitcoin network refused this payment. Nothing left your wallet. Please start a new payment.',
          retryable: false,
        };
        return fulfillJson(route, final, 422);
      }
      if (state.submit === 'ended') return fulfillJson(route, refusal(410, 'PrepareExpired'), 410);
      return fulfillJson(route, { txid: preparedTxid });
    }
    return route.fallback();
  });
  return state;
}

async function shot(page: Page, name: string): Promise<void> {
  await waitForGlassRest(page);
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

// The refusal of a payment stands at the top of the sheet: the picture shows the sheet from there.
async function shotOfRefusal(page: Page, name: string): Promise<void> {
  await page.getByRole('dialog', { name: 'Imported wallets' }).evaluate((sheet) => sheet.scrollTo(0, 0));
  await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await shot(page, name);
}

async function openWallet(page: Page, options: ImportRouteOptions = {}): Promise<ImportRouteState> {
  await page.setViewportSize(MOBILE);
  // The second PRF output gives the slot key the imported wallets need.
  await openDesk(page, 'unlocked', true, { slotKey: true });
  const state = await installImportRoutes(page, options);
  await registerThroughGuidance(page);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  return state;
}

async function openImports(page: Page, options: ImportRouteOptions = {}): Promise<ImportRouteState> {
  const state = await openWallet(page, options);
  await page.getByRole('button', { name: 'Settings' }).click();
  await openSettingsGroup(page, 'Security');
  await page.getByRole('button', { name: 'Imported wallets' }).click();
  await expect(page.getByRole('heading', { name: 'Imported wallets' })).toBeVisible();
  return state;
}

async function fillWords(page: Page, words: string): Promise<void> {
  await page.getByRole('button', { name: 'Add existing wallet' }).click();
  await page.getByLabel('Recovery words').fill(words);
}

async function addSavings(page: Page): Promise<void> {
  await fillWords(page, WORDS);
  await page.getByLabel('Name').fill('Savings');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Savings' })).toBeVisible();
}

async function openSavings(page: Page): Promise<void> {
  await addSavings(page);
  await page.getByRole('button', { name: 'Savings' }).click();
  await expect(page.getByText(RECEIVE[1], { exact: true })).toBeVisible();
  await expectAccountLoaded(page);
}

// The receive address shows as soon as the wallet is open; its balances, note and history come together after every
// account answer. Until then they are '…' and an empty history, and their arrival moves everything below them.
async function expectAccountLoaded(page: Page): Promise<void> {
  await expect(page.getByRole('list', { name: 'Balance' })).not.toContainText('…');
  await expect(page.getByRole('list', { name: 'History' })).toBeVisible();
}

async function reviewPayment(page: Page): Promise<void> {
  await page.getByLabel('Recipient address').fill(SEND_DESTINATION);
  await page.getByLabel('Amount in BTC').fill('0.0005');
  await page.getByRole('button', { name: 'Review payment' }).click();
  await expect(page.getByRole('button', { name: 'Confirm and send' })).toBeVisible();
}

async function openBlockSheet(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Close' }).last().click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Danger zone' }).click();
  await page.getByRole('button', { name: 'Block passkey' }).click();
}

// Every test installs its own routes and state, so the 32 states spread over workers and render shards; in one
// worker they kept render shard 4/18 of visual-update.yml past its 7 minutes three times.
test.describe.configure({ mode: 'parallel' });

test.describe('imported wallets (M-03 part B)', () => {
  test('lists no import yet', async ({ page }) => {
    await openImports(page);
    await expect(page.getByText(/Add an existing Bitcoin wallet with its recovery words/)).toBeVisible();
    // The list has loaded: the button is enabled only then.
    await expect(page.getByRole('button', { name: 'Add existing wallet' })).toBeEnabled();
    await shot(page, 'passkey-imports-empty.png');
  });

  test('says so when the passkey gave no key for imported wallets', async ({ page }) => {
    await openImports(page, { withoutAccount: true });
    await expect(page.getByRole('alert')).toHaveText('This passkey cannot open imported wallets.');
    await expect(page.getByRole('button', { name: 'Close' }).last()).toBeEnabled();
    await shot(page, 'passkey-imports-unavailable.png');
  });

  test('asks a restored session for a new passkey sign-in instead of refusing', async ({ page }) => {
    await openWallet(page);
    // A reload keeps no slot key (CONTRIBUTING.md, "Reload of the DFX Web Wallet"): the restored session is the open one
    // without its imported seeds. The non-production hook sets exactly that, without driving a whole reload.
    await page.evaluate(() => {
      type Session = { imports?: { wipe(): void }; slotCredentialId?: string };
      const hooks = window as unknown as {
        __dfxGetOpenPasskey?: () => Session | undefined;
        __dfxSetOpenPasskey?: (next: Session) => void;
      };
      const open = hooks.__dfxGetOpenPasskey?.();
      if (!open) throw new Error('no open session');
      open.imports?.wipe();
      hooks.__dfxSetOpenPasskey?.({ ...open, imports: undefined, slotCredentialId: undefined });
    });
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: 'Imported wallets' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Sign in with your passkey again' })).toHaveText(
      'Sign in with your passkey again to open your imported wallets.',
    );
    await expect(page.getByRole('alert')).toHaveCount(0);
    await shot(page, 'passkey-imports-sign-in-again.png');
  });

  test('lists an import this passkey cannot open, and asks before it is removed', async ({ page }) => {
    await openImports(page, { seeds: [FOREIGN_IMPORT] });
    await expect(page.getByText('This passkey cannot open this wallet.')).toBeVisible();
    await shot(page, 'passkey-imports-unreadable.png');
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    await expect(
      page.getByText('To add this wallet again later, you need its recovery words. Remove it now?'),
    ).toBeVisible();
    await shot(page, 'passkey-imports-unreadable-remove.png');
  });

  test('shows the first address of valid words before adding them', async ({ page }) => {
    await openImports(page);
    await fillWords(page, WORDS);
    await page.getByLabel('Name').fill('Savings');
    await expect(page.getByText(RECEIVE[0], { exact: true })).toBeVisible();
    await shot(page, 'passkey-imports-add.png');
  });

  test('names a word that is no recovery word', async ({ page }) => {
    await openImports(page);
    await fillWords(page, WORDS.replace('about', 'abuot'));
    await expect(page.getByText('Word 12 is not a recovery word.')).toBeVisible();
    await shot(page, 'passkey-imports-add-invalid-word.png');
  });

  test('suggests recovery words for the word being typed', async ({ page }) => {
    await openImports(page);
    await fillWords(page, 'abandon abandon ab');
    const suggestions = page.getByRole('group', { name: 'Suggestions' });
    await expect(suggestions).toBeVisible();
    await expect(suggestions.getByRole('button').first()).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await shot(page, 'passkey-imports-add-suggestions.png');
  });

  test('notes words that could also come from Electrum', async ({ page }) => {
    await openImports(page);
    await fillWords(page, ELECTRUM_LIKE);
    await expect(page.getByRole('note')).toContainText('These words could also come from Electrum.');
    await shot(page, 'passkey-imports-add-electrum.png');
  });

  test('takes a BIP39 passphrase and shows the first address of the words with it', async ({ page }) => {
    await openImports(page);
    await fillWords(page, WORDS);
    await page.getByLabel('This wallet uses a BIP39 passphrase (advanced)').check();
    await page.getByRole('textbox', { name: /^BIP39 passphrase/ }).fill('extra words');
    await expect(page.getByText('First address')).toBeVisible();
    await expect(page.getByText(RECEIVE[0], { exact: true })).toHaveCount(0);
    await shot(page, 'passkey-imports-add-passphrase.png');
  });

  test('refuses a name the wallet cannot take', async ({ page }) => {
    await openImports(page);
    await fillWords(page, WORDS);
    await page.getByLabel('Name').fill('a'.repeat(65));
    await expect(page.getByText('Give the wallet a name of 1 to 64 characters.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
    await shot(page, 'passkey-imports-add-invalid-name.png');
  });

  test('says why an import was refused', async ({ page }) => {
    const state = await openImports(page);
    state.descriptor = 'elsewhere';
    await fillWords(page, WORDS);
    await page.getByLabel('Name').fill('Savings');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'This wallet belongs to another DFX Web Wallet. It cannot be added here.',
    );
    await shot(page, 'passkey-imports-add-refused.png');
  });

  test('lists an added import', async ({ page }) => {
    await openImports(page);
    await addSavings(page);
    await shot(page, 'passkey-imports-list.png');
  });

  test('shows the import while it opens', async ({ page }) => {
    const state = await openImports(page);
    await addSavings(page);
    state.descriptor = 'hold';
    await page.getByRole('button', { name: 'Savings' }).click();
    await expect(page.getByText('Opening the wallet…')).toBeVisible();
    await shot(page, 'passkey-imports-opening.png');
  });

  test('opens an import: balance per address type, read-only note, history, receive address', async ({ page }) => {
    await openImports(page);
    await openSavings(page);
    await expect(page.getByRole('note')).toBeVisible();
    await shot(page, 'passkey-imports-wallet.png');
  });

  test('shows the payment as the device checked it, and while it is sent', async ({ page }) => {
    const state = await openImports(page);
    await openSavings(page);
    await reviewPayment(page);
    // Both buttons of the review keep their text on one line.
    const confirm = page.getByRole('button', { name: 'Confirm and send' });
    expect((await confirm.boundingBox())?.height).toBeLessThanOrEqual(44);
    const lines = await confirm.evaluate((button) => {
      const text = document.createRange();
      text.selectNodeContents(button);
      return new Set(Array.from(text.getClientRects(), (rect) => Math.round(rect.top))).size;
    });
    expect(lines).toBe(1);
    await shot(page, 'passkey-imports-review.png');
    state.submit = 'hold';
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByRole('status')).toHaveText('Sending…');
    await shot(page, 'passkey-imports-sending.png');
  });

  test('shows a sent payment', async ({ page }) => {
    await openImports(page);
    await openSavings(page);
    await reviewPayment(page);
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText(/^Sent\. Transaction: /)).toBeVisible();
    // The long sentence beside the checkbox does not squeeze it.
    const box = await page.getByLabel(/Anyone who sees these words/).boundingBox();
    expect(box?.width).toBe(box?.height);
    await shot(page, 'passkey-imports-sent.png');
  });

  // The network refused the last attempt to send the payment. An attempt before it may have reached the network without
  // an answer (`broadcastAt` null is no proof), so it can still be confirmed: the sheet offers no new payment and says
  // when the history lists it (an import's history holds no state of a payment).
  test('shows a sent payment whose outcome is open', async ({ page }) => {
    const state = await openImports(page);
    await openSavings(page);
    await reviewPayment(page);
    state.sentRow = { status: 'rejected', broadcastAt: null };
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByTestId('passkey-import-not-final')).toContainText('Payment sent, outcome open');
    await expect(page.getByRole('button', { name: 'Review payment' })).toHaveCount(0);
    await shot(page, 'passkey-imports-not-final.png');
  });

  // The passkey confirmation of the payment could not start: nothing was signed or sent, and the sheet says so.
  test('shows a payment the passkey could not confirm', async ({ page }) => {
    const state = await openImports(page);
    await openSavings(page);
    await reviewPayment(page);
    state.confirm = 'fail';
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(
      page.getByText('Your passkey could not confirm this. Nothing was sent. Please try again.'),
    ).toBeVisible();
    // The message comes in above the payment, and the sheet does not scroll on to hold the payment in place.
    const sheet = page.getByRole('dialog', { name: 'Imported wallets' });
    await expect(sheet).toHaveCSS('overflow-anchor', 'none');
    await shotOfRefusal(page, 'passkey-imports-confirmation-failed.png');
  });

  // wallet-api answers that the confirmed payment can no longer be sent: nothing was sent, and the sheet prepares it
  // again once for a new confirmation. When that one ends the same way, the sheet says so without Try again.
  test('prepares a payment again that can no longer be sent, and says so when that one ends too', async ({ page }) => {
    const state = await openImports(page);
    await openSavings(page);
    state.submit = 'ended';
    await reviewPayment(page);
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(
      page.getByText('This payment had to be prepared again. Nothing was sent. Check it and confirm again.'),
    ).toBeVisible();
    await shot(page, 'passkey-imports-prepared-again.png');
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByRole('alert')).toContainText(
      'This payment can no longer be sent. Nothing was sent. Please start it again.',
    );
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await shotOfRefusal(page, 'passkey-imports-prepare-expired.png');
  });

  test('keeps a payment whose outcome is unknown for submitting it again, and leaves it open when refused', async ({
    page,
  }) => {
    const state = await openImports(page);
    await openSavings(page);
    await reviewPayment(page);
    state.submit = 'unknown';
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText('The payment may have been sent.')).toBeVisible();
    await shot(page, 'passkey-imports-kept-unknown.png');
    state.submit = 'unresolved';
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('Another payment of this wallet is still being sent.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();
    await shot(page, 'passkey-imports-kept-unknown-reason.png');
    // The repeated submit meets the network's refusal. The attempt whose answer was lost may have reached the network.
    state.submit = 'network-refused';
    state.sentRow = { status: 'rejected', broadcastAt: null };
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByTestId('passkey-import-not-final')).toContainText('please do not pay again');
    await expect(page.getByText(/Nothing left your wallet/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Review payment' })).toHaveCount(0);
  });

  test('shows a payment wallet-api refused without taking it', async ({ page }) => {
    const state = await openImports(page);
    await openSavings(page);
    await reviewPayment(page);
    state.submit = 'refused';
    await page.getByRole('button', { name: 'Confirm and send' }).click();
    await expect(page.getByText('The payment was refused.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await shot(page, 'passkey-imports-kept-refused.png');
  });

  test('shows the recovery words of an import after the warning is acknowledged', async ({ page }) => {
    await openImports(page);
    await openSavings(page);
    await page.getByLabel(/Anyone who sees these words/).check();
    await page.getByRole('button', { name: 'Show recovery words' }).click();
    await expect(page.getByText('12. about')).toBeVisible();
    await shot(page, 'passkey-imports-words.png');
  });

  test('asks before an import is removed', async ({ page }) => {
    await openImports(page);
    await openSavings(page);
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    await expect(
      page.getByText('To add this wallet again later, you need its recovery words. Remove it now?'),
    ).toBeVisible();
    // The question and both of its answers are in view, not below the end of the sheet.
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Remove wallet' }).last()).toBeInViewport({ ratio: 1 });
    await shot(page, 'passkey-imports-remove.png');
  });

  test('names the imports only this passkey opens before it is blocked', async ({ page }) => {
    await openImports(page);
    await addSavings(page);
    await openBlockSheet(page);
    await expect(page.getByText(/After this, DFX can no longer open these imported wallets: Savings\./)).toBeVisible();
    await shot(page, 'passkey-imports-revoke-names.png');
  });

  test('checks the imports before a block', async ({ page }) => {
    const state = await openImports(page);
    state.list = 'hold';
    await openBlockSheet(page);
    await expect(page.getByRole('status')).toHaveText('Checking imported wallets…');
    await shot(page, 'passkey-imports-revoke-checking.png');
  });

  test('warns before a block when the imports could not be checked', async ({ page }) => {
    const state = await openImports(page);
    state.list = 'fail';
    await openBlockSheet(page);
    await expect(page.getByText(/DFX could not check your imported wallets\./)).toBeVisible();
    await shot(page, 'passkey-imports-revoke-unknown.png');
  });

  test('says so when the imported wallets could not be loaded', async ({ page }) => {
    const state = await openWallet(page);
    state.list = 'fail';
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('button', { name: 'Imported wallets' }).click();
    await expect(page.getByRole('alert')).toHaveText('Something went wrong. Please try again.');
    await shot(page, 'passkey-imports-list-failed.png');
  });

  test('names words of a wrong count, with a wrong checksum, or of Electrum', async ({ page }) => {
    await openImports(page);
    await fillWords(page, WORDS.split(' ').slice(0, 11).join(' '));
    await expect(page.getByText('Recovery words are 12, 15, 18, 21 or 24 words.')).toBeVisible();
    await shot(page, 'passkey-imports-add-word-count.png');
    await page.getByLabel('Recovery words').fill(WORDS.replace('about', 'abandon'));
    await expect(page.getByText('These words do not fit together. Check each word and its order.')).toBeVisible();
    await shot(page, 'passkey-imports-add-checksum.png');
    await page.getByLabel('Recovery words').fill(ELECTRUM_ONLY);
    await expect(
      page.getByText('These are Electrum recovery words. Only BIP39 recovery words can be added.'),
    ).toBeVisible();
    await shot(page, 'passkey-imports-add-electrum-refused.png');
  });

  test('says why an import was refused as already there or over the limit', async ({ page }) => {
    const state = await openImports(page);
    state.descriptor = 'in-account';
    await fillWords(page, WORDS);
    await page.getByLabel('Name').fill('Savings');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('This wallet is already in your account.');
    await shot(page, 'passkey-imports-add-duplicate.png');
    state.descriptor = 'ok';
    state.store = 'limit';
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('You can add up to 20 wallets.');
    await shot(page, 'passkey-imports-add-limit.png');
  });

  test('says so when an import cannot be opened', async ({ page }) => {
    const state = await openImports(page);
    await addSavings(page);
    state.list = 'fail';
    await page.getByRole('button', { name: 'Savings' }).click();
    await expect(page.getByRole('alert')).toHaveText('Something went wrong. Please try again.');
    await expect(page.getByRole('button', { name: 'Back' })).toBeEnabled();
    await shot(page, 'passkey-imports-open-failed.png');
  });

  test('says so while the addresses of an import are still read', async ({ page }) => {
    const state = await openImports(page);
    await addSavings(page);
    state.account = 'syncing';
    await page.getByRole('button', { name: 'Savings' }).click();
    await expect(page.getByRole('alert')).toHaveText('This wallet is still being read. Please try again in a moment.');
    await expect(page.getByRole('heading', { name: 'Savings' })).toBeVisible();
    await shot(page, 'passkey-imports-syncing.png');
  });

  test('shows an import without coins or history', async ({ page }) => {
    const state = await openImports(page);
    await addSavings(page);
    state.account = 'empty';
    await page.getByRole('button', { name: 'Savings' }).click();
    await expect(page.getByText('No transactions yet.')).toBeVisible();
    await expect(page.getByText(RECEIVE[0], { exact: true })).toBeVisible();
    await shot(page, 'passkey-imports-wallet-empty.png');
  });

  test('names a refused payment and a cancelled review', async ({ page }) => {
    const state = await openImports(page);
    await openSavings(page);
    await reviewPayment(page);
    await page.getByRole('button', { name: 'Cancel' }).first().click();
    await expect(page.getByRole('alert')).toHaveText('The payment was not sent.');
    await shotOfRefusal(page, 'passkey-imports-send-cancelled.png');
    state.prepare = 'insufficient';
    await page.getByRole('button', { name: 'Review payment' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'The amount and the network fee are more than the balance of this wallet.',
    );
    await shotOfRefusal(page, 'passkey-imports-send-insufficient.png');
  });

  test('shows the recovery words of an import with their BIP39 passphrase', async ({ page }) => {
    const state = await openImports(page);
    state.addresses = [...PASSPHRASE_RECEIVE, ...PASSPHRASE_CHANGE];
    await fillWords(page, WORDS);
    await page.getByLabel('This wallet uses a BIP39 passphrase (advanced)').check();
    await page.getByRole('textbox', { name: /^BIP39 passphrase/ }).fill(PASSPHRASE);
    await page.getByLabel('Name').fill('Savings');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: 'Savings' }).click();
    await expect(page.getByText(PASSPHRASE_RECEIVE[1], { exact: true })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expectAccountLoaded(page);
    await page.getByLabel(/Anyone who sees these words/).check();
    await page.getByRole('button', { name: 'Show recovery words' }).click();
    await expect(page.getByText('extra words')).toBeVisible();
    await shot(page, 'passkey-imports-words-passphrase.png');
  });

  test('returns to the list and says why an import cannot be removed yet', async ({ page }) => {
    const state = await openImports(page);
    await openSavings(page);
    state.remove = 'payment-pending';
    await page.getByRole('button', { name: 'Remove wallet' }).click();
    await page.getByRole('button', { name: 'Remove wallet' }).last().click();
    await expect(page.getByRole('alert')).toHaveText(
      'A payment from this wallet is not final yet. You can remove the wallet once it is confirmed.',
    );
    await expect(page.getByRole('button', { name: 'Add existing wallet' })).toBeEnabled();
    await shot(page, 'passkey-imports-remove-pending.png');
  });
});
