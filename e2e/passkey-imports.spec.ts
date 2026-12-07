import { expect, test, type Page, type Route } from './visual/fixtures';
import { DESK_RECEIVED, DESK_SESSION, fulfillJson, openDesk, registerThroughGuidance } from './helpers/passkey-wallet';

// Baselines of the imported wallets (M-03 part B): the empty list, the add form with its first address and with a
// word that is no recovery word, the list with one import, the opened import (balance per address type with the
// read-only note, history, receive address), its recovery words and the remove confirmation. Every state is listed
// in e2e/visual/passkey-catalog.json. The SDK encrypts the words on the page with the in-page authenticator's second
// PRF output; the wallet-api answers below store and return that ciphertext as wallet-api does, and answer the
// account of the import from fixtures. They prove no wallet-api answer, no encryption a server could check and no
// payment.

const MOBILE = { width: 390, height: 844 };
const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const NOW = '2026-12-07T08:00:00.000Z';
const ACCOUNT_ID = '00000000-0000-4000-8000-00000000d001';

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
// Sats per address type of the import: BIP-84 holds coins on its first receive address; Taproot holds coins this app
// shows but does not send (the read-only note).
const BALANCES: Record<string, number> = { wpkh: 30000, tr: 12000, 'sh-wpkh': 0, pkh: 0 };

function body(raw: string | null): Record<string, unknown> {
  try {
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function importAccount(scriptType: unknown): Record<string, unknown> {
  const total =
    typeof scriptType === 'string' ? (BALANCES[scriptType] ?? 0) : Object.values(BALANCES).reduce((a, b) => a + b, 0);
  const addresses =
    scriptType === 'wpkh'
      ? [...RECEIVE, ...CHANGE].map((address) => {
          const value = address === RECEIVE[0] ? total : 0;
          return { address, confirmed: value, unconfirmed: 0, total: value, txCount: value ? 1 : 0, used: value > 0 };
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

// wallet-api's imported-seed routes and the import's descriptors and account, in front of the desk's routes: the
// ciphertext the SDK posts is stored and listed again, as wallet-api does.
async function installImportRoutes(page: Page): Promise<void> {
  const seeds: Record<string, unknown>[] = [];
  await page.route('**/v1/wallet/**', async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const posted = body(request.postData());
    // wallet-api names the wallet account in the session answer; the slot key of the imports is bound to it.
    if (method === 'POST' && (path.endsWith('/register/finish') || path.endsWith('/authenticate/finish'))) {
      return fulfillJson(route, { ...DESK_SESSION, accountId: ACCOUNT_ID });
    }
    if (method === 'GET' && path.endsWith('/imported-seeds')) return fulfillJson(route, { items: seeds });
    if (method === 'POST' && path.endsWith('/imported-seeds')) {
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
      seeds.splice(0, seeds.length, ...seeds.filter((seed) => !path.includes(`/${String(seed.id)}/`)));
      return route.fulfill({ status: 204 });
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/descriptor') && posted.importId) {
      return fulfillJson(route, {
        descriptorId: `d-${String(posted.descriptor).slice(0, 4)}`,
        descriptor: posted.descriptor,
        scannedAt: NOW,
      });
    }
    if (method === 'POST' && path.endsWith('/bitcoin/BitcoinRegtest/account') && posted.importId) {
      return fulfillJson(route, importAccount(posted.scriptType));
    }
    return route.fallback();
  });
}

async function shot(page: Page, name: string): Promise<void> {
  await expect(page).toHaveScreenshot(name, { fullPage: true });
}

async function openImports(page: Page): Promise<void> {
  await page.setViewportSize(MOBILE);
  await openDesk(page, 'unlocked', true);
  await installImportRoutes(page);
  await registerThroughGuidance(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Imported wallets' }).click();
  await expect(page.getByRole('button', { name: 'Add existing wallet' })).toBeVisible();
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
}

test.describe('imported wallets (M-03 part B)', () => {
  test('lists no import yet', async ({ page }) => {
    await openImports(page);
    await expect(page.getByText(/Add an existing Bitcoin wallet with its recovery words/)).toBeVisible();
    await shot(page, 'passkey-imports-empty.png');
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

  test('lists an added import', async ({ page }) => {
    await openImports(page);
    await addSavings(page);
    await shot(page, 'passkey-imports-list.png');
  });

  test('opens an import: balance per address type, read-only note, history, receive address', async ({ page }) => {
    await openImports(page);
    await openSavings(page);
    await expect(page.getByRole('note')).toBeVisible();
    await shot(page, 'passkey-imports-wallet.png');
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
    await shot(page, 'passkey-imports-remove.png');
  });
});
