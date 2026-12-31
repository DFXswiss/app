/**
 * WalletConnect: the login and the sell payment of a visitor whose wallet app is connected through WalletConnect.
 *
 * Browser drives the real frontend with its real WalletConnect SDK and wagmi connector; the API and Postgres are
 * real. Only the external providers behind the connection are stand-ins (fixtures/wallet-connect.ts): the WalletConnect
 * relay, which the page reaches through `page.routeWebSocket`, the wallet app on the other end of the session, and the
 * chain node the SDK and wagmi ask for gas and contract reads. The wallet pairs with the URI the login shows, copied
 * with the copy button on its QR code, and answers each request as the test decides.
 *
 * Covered: a WalletConnect login that signs the API's text in the wallet and signs up the account; a login signature
 * rejected in the wallet (WalletConnect's code 5000), which returns to the wallet selection without a report; a coin
 * send on /sell, whose gas the app estimates itself before it asks the wallet, to the deposit address of the API's
 * sell route; a token send on /sell (an ERC-20 transfer of the token contract the API names); the successful chain
 * changes around a send: the wallet changes itself to a chain outside the session (Gnosis) and the account stays, so an
 * ETH sell afterwards completes; a Polygon sell while the session is active on Ethereum, whose switch stays within the
 * session; an ETH sell with a session on Polygon only, where the wallet answers the switch with 4902, adds Ethereum,
 * and only after its answer extends the session (`wc_sessionUpdate`) and reports the chain; and an ETH sell after a
 * reload of /sell, which restores the session without pairing again; a transaction rejected
 * in the wallet, which keeps the form without an error; a chain switch the wallet cannot make (the session lists only
 * Polygon, the wallet knows no Ethereum and cannot add it), which shows the retry message; a token send after the
 * wallet ended the session, which shows the retry message without asking the wallet; and a coin send after the wallet
 * ended the session, which ends as a cancel and keeps the form, also without asking the wallet.
 *
 * Routes: /login, /buy and /sell, which auth.spec.ts and sell-swap.spec.ts claim; this suite claims none.
 */

import type { Page } from '@playwright/test';
import { ethers } from 'ethers';
import { apiGet, apiPut, expect, normPath, queryOne, test, testWallet, waitForRow, type TestWallet } from './fixtures';
import { cleanupCreatedData, createBankAccount, createUser, TEST_IBAN } from './fixtures/factories';
import { recordAuthAndErrorReports, recordLoginReports, type WalletAnswer } from './fixtures/injected-wallet';
import {
  answerChainRequests,
  decodeTokenTransfer,
  installWalletConnect,
  pairFromConnectScreen,
  type PeerWallet,
  type PeerWalletChoice,
  recordCopiedTexts,
  WALLET_CONNECT_REJECTION,
} from './fixtures/wallet-connect';

// File-local wallet indices (see sell-swap.spec.ts, 8000000+; sell-wallet-aml.spec.ts, 8100000+; sepa-misc.spec.ts,
// 8500000+; wallet-login.spec.ts, 8600001–8600003, 8600006–8600014 and 8600016–8600021, with 8600015 kept for the swap
// case of #2261; wallet-login-metrics.spec.ts, 8600004–8600005).
let walletSeq = 0;
function nextWalletIndex(): number {
  walletSeq += 1;
  return 8300000 + walletSeq;
}

const ETHEREUM = 1;
const POLYGON = 137;
// Gnosis: a chain outside the session and outside the app's wagmi chains
const GNOSIS = 100;
// the decimals the chain stand-in reports for every token, so the transfer amount below is known
const TOKEN_DECIMALS = 6;
const SENT_TX_HASH = `0x${'5c'.repeat(32)}`;
const COMPLETE = 'Complete transaction in your wallet';
const RETRY_MESSAGE = /Transaction failed\. Click Retry/;
const SELL_ETH_AMOUNT = '0.1';
const SELL_TOKEN_AMOUNT = '100';
// the Polygon coin's price is far below ETH's: the smaller amount first, the larger one when the quote is too low
const POLYGON_COIN_AMOUNTS = ['100', '1000'];
const SUCCESS = 'Nice! You are all set! Give us a minute to handle your transaction.';
// how long after its answer to the add request the wallet reports the new chain
const LATE_CHAIN_CHANGE_MS = 1500;
// stablecoins first: their sell quote needs no further price hop in the seeded price rules
const PREFERRED_TOKENS = ['USDT', 'USDC', 'ZCHF', 'dEURO', 'DAI'];

function stackUrls(): string[] {
  return [
    process.env.E2E_FRONTEND_URL ?? 'http://frontend.e2e.test',
    process.env.E2E_API_URL ?? 'http://api:3000',
    process.env.E2E_WIDGET_URL ?? 'http://frontend-widget',
  ];
}

/** Exact TEST_IBAN text while accepting the UI's optional grouping spaces and letter case. */
function ibanTextPattern(iban: string): RegExp {
  return new RegExp(`^${iban.replace(/\s+/g, '').split('').join('\\s*')}$`, 'i');
}

interface Connection {
  peer: PeerWallet;
  copied: string[];
  chainRequests: string[];
  sent: Record<string, unknown>[];
}

/**
 * Puts the stand-ins in place for `page`: the relay and the wallet app (with `choice`), the chain node, and the record
 * of what the page copies. `sendTransaction` records each transaction the wallet gets before it answers.
 */
async function connectWalletConnect(
  page: Page,
  wallet: TestWallet,
  choice: Omit<PeerWalletChoice, 'sendTransaction'> & { sendTransaction?: () => WalletAnswer },
): Promise<Connection> {
  const sent: Record<string, unknown>[] = [];
  const copied = await recordCopiedTexts(page);
  const chainRequests = await answerChainRequests(page, stackUrls(), { tokenDecimals: TOKEN_DECIMALS });
  const peer = await installWalletConnect(page, wallet, {
    ...choice,
    sendTransaction: (transaction) => {
      sent.push(transaction);
      return choice.sendTransaction?.() ?? { result: SENT_TX_HASH };
    },
  });
  return { peer, copied, chainRequests, sent };
}

/** Opens the login, chooses WalletConnect and lets the wallet pair with the URI the screen shows. */
async function startWalletConnectLogin(page: Page, { peer, copied }: Connection): Promise<void> {
  await page.goto('/login?blockchain=Ethereum');
  await page.waitForLoadState('networkidle');
  await page.locator('[data-dfx-tile="login-with-crypto-wallet"]').click({ timeout: 15000 });
  await page.locator('[data-dfx-tile="walletconnect"]').click();
  await pairFromConnectScreen(page, peer, copied);
}

/** A WalletConnect login that ends on /buy, the screen a login lands on. */
async function loginWithWalletConnect(page: Page, connection: Connection): Promise<void> {
  await startWalletConnectLogin(page, connection);
  await expect.poll(() => normPath(new URL(page.url()).pathname), { timeout: 30000 }).toBe('/buy');
  // the login finishes loading the session on /buy; opening /sell before that can leave the form loading
  await page.waitForLoadState('networkidle');
}

/** A sell customer (KYC level 50, complete personal data, a bank account) whose wallet is `wallet`. */
async function sellCustomer(tag: string): Promise<{ wallet: TestWallet; userId: number; jwt: string }> {
  const walletIndex = nextWalletIndex();
  // Level 50: the default wallet's RULE_3 refuses sell quotes below it (sell-wallet-aml.spec.ts).
  const user = await createUser({ walletIndex, tag, kycLevel: 50, completePersonalData: true, language: 'EN' });
  await createBankAccount(user.jwt, { iban: TEST_IBAN, label: 'WalletConnect sell BA' });
  return { wallet: testWallet(walletIndex), userId: user.userId, jwt: user.jwt };
}

/** Opens the sell form with `query` and waits until it offers to complete the transaction in the wallet. */
async function openSell(page: Page, query: string): Promise<void> {
  await page.goto(`/sell?${query}`);
  await sellFormReady(page);
}

/** Waits until the sell form shows the bank account and offers to complete the transaction in the wallet. */
async function sellFormReady(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'You spend', exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(ibanTextPattern(TEST_IBAN)).first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: COMPLETE })).toBeEnabled({ timeout: 30000 });
}

/** The deposit address of the user's newest sell route, which the API created for the payment information. */
async function sellDepositAddress(userId: number): Promise<string> {
  const row = await waitForRow<{ address: string }>(
    `SELECT d.address FROM deposit_route r JOIN deposit d ON d.id = r."depositId"
     WHERE r."userId" = $1 AND r.type = 'Sell' ORDER BY r.id DESC LIMIT 1`,
    [userId],
  );
  return row.address;
}

interface AssetDto {
  id: number;
  name: string;
  blockchain?: string;
  type?: string;
  chainId?: string;
  sellable?: boolean;
}

/**
 * A sellable Ethereum token whose sell quote the API accepts for this customer, stablecoins first: the token send
 * needs one. Fails with the candidates and the API's answers when there is none, never skips.
 */
async function sellableEthereumToken(jwt: string): Promise<AssetDto & { chainId: string }> {
  const assets = await apiGet<AssetDto[]>('asset');
  const tokens = assets
    .filter((a) => a.blockchain === 'Ethereum' && a.type === 'Token' && a.sellable && a.chainId)
    .sort((a, b) => rank(a.name) - rank(b.name));
  const { asset } = await firstValidSellQuote(
    jwt,
    tokens.map((token) => ({ asset: token, amount: SELL_TOKEN_AMOUNT })),
    `No sellable Ethereum token with a valid sell quote of ${SELL_TOKEN_AMOUNT}`,
  );
  return asset as AssetDto & { chainId: string };
}

/**
 * A sellable Polygon asset and an amount whose sell quote the API accepts for this customer: the coin first (its send
 * estimates the gas on the connector's client for Polygon), then the tokens, stablecoins first. Fails with the
 * candidates and the API's answers when there is none, never skips.
 */
async function sellablePolygonAsset(jwt: string): Promise<{ asset: AssetDto; amount: string }> {
  const assets = await apiGet<AssetDto[]>('asset');
  const polygon = assets.filter((a) => a.blockchain === 'Polygon' && a.sellable);
  const coins = polygon.filter((a) => a.type === 'Coin');
  const tokens = polygon.filter((a) => a.type === 'Token' && a.chainId).sort((a, b) => rank(a.name) - rank(b.name));
  return firstValidSellQuote(
    jwt,
    [
      ...coins.flatMap((coin) => POLYGON_COIN_AMOUNTS.map((amount) => ({ asset: coin, amount }))),
      ...tokens.map((token) => ({ asset: token, amount: SELL_TOKEN_AMOUNT })),
    ],
    'No sellable Polygon asset with a valid sell quote',
  );
}

/** The first candidate whose sell quote (to CHF, on TEST_IBAN) the API accepts; fails with every answer otherwise. */
async function firstValidSellQuote(
  jwt: string,
  candidates: { asset: AssetDto; amount: string }[],
  failure: string,
): Promise<{ asset: AssetDto; amount: string }> {
  const fiats = await apiGet<{ id: number; name: string }[]>('fiat');
  const chf = fiats.find((fiat) => fiat.name === 'CHF');
  if (!chf) throw new Error('GET /v1/fiat lists no CHF');
  const answers: string[] = [];
  for (const candidate of candidates) {
    const label = `${candidate.asset.name} ${candidate.amount}`;
    try {
      const quote = await apiPut<{ isValid?: boolean; error?: string }>(
        'sell/paymentInfos',
        {
          iban: TEST_IBAN,
          asset: { id: candidate.asset.id },
          currency: { id: chf.id },
          amount: Number(candidate.amount),
        },
        { jwt },
      );
      if (quote.isValid !== false) return candidate;
      answers.push(`${label}: ${quote.error ?? 'invalid'}`);
    } catch (error) {
      answers.push(`${label}: ${(error as Error).message}`);
    }
  }
  throw new Error(`${failure}: ${answers.join('; ') || 'none listed'}`);
}

function rank(name: string): number {
  const index = PREFERRED_TOKENS.indexOf(name);
  return index === -1 ? PREFERRED_TOKENS.length : index;
}

/** The session requests of `method` the wallet got. */
function requestsOf(peer: PeerWallet, method: string): unknown[][] {
  return peer.requests.filter((request) => request.method === method).map((request) => request.params);
}

/** The one send the wallet got, on `chain`: its request and the transaction. */
function onlySend(connection: Connection, chain: number): Record<string, unknown> {
  expect(connection.sent).toHaveLength(1);
  const sends = connection.peer.requests.filter((request) => request.method === 'eth_sendTransaction');
  expect(sends).toHaveLength(1);
  expect(sends[0].chainId).toBe(`eip155:${chain}`);
  const [transaction] = connection.sent;
  return transaction;
}

/**
 * The wallet got exactly one coin send on `chain`: `amount` from the customer's account to the deposit address of the
 * API's sell route, with the gas the app estimated before it asked the wallet (the chain stand-in's 21000).
 */
async function expectCoinSend(
  connection: Connection,
  customer: { wallet: TestWallet; userId: number },
  chain: number,
  amount: string,
): Promise<void> {
  const transaction = onlySend(connection, chain);
  const deposit = await sellDepositAddress(customer.userId);
  expect(String(transaction.to).toLowerCase()).toBe(deposit.toLowerCase());
  expect(String(transaction.from).toLowerCase()).toBe(customer.wallet.address.toLowerCase());
  expect(ethers.BigNumber.from(transaction.value).eq(ethers.utils.parseEther(amount))).toBe(true);
  expect(connection.chainRequests).toContain('eth_estimateGas');
  expect(ethers.BigNumber.from(transaction.gas).toNumber()).toBe(21000);
}

/** The wallet got exactly one token send on `chain`: a transfer of `amount` of `token` to the deposit address. */
async function expectTokenSend(
  connection: Connection,
  customer: { wallet: TestWallet; userId: number },
  chain: number,
  token: string,
  amount: string,
): Promise<void> {
  const transaction = onlySend(connection, chain);
  expect(String(transaction.to).toLowerCase()).toBe(token.toLowerCase());
  expect(String(transaction.from).toLowerCase()).toBe(customer.wallet.address.toLowerCase());
  const transfer = decodeTokenTransfer(String(transaction.data));
  const deposit = await sellDepositAddress(customer.userId);
  expect(transfer.to.toLowerCase()).toBe(deposit.toLowerCase());
  expect(transfer.amount.eq(ethers.utils.parseUnits(amount, TOKEN_DECIMALS))).toBe(true);
}

test.describe.configure({ mode: 'serial' });

test.describe('WalletConnect e2e', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('a WalletConnect login signs the text the API issues in the wallet and signs up the account', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const wallet = testWallet(nextWalletIndex());
    const connection = await connectWalletConnect(page, wallet, { chains: [ETHEREUM, POLYGON] });
    const sent = recordLoginReports(page);
    const issued: string[] = [];
    page.on('response', async (response) => {
      if (new URL(response.url()).pathname.endsWith('/v1/auth/signMessage') && response.ok()) {
        issued.push(((await response.json()) as { message: string }).message);
      }
    });

    await loginWithWalletConnect(page, connection);

    const signed = requestsOf(connection.peer, 'personal_sign');
    expect(signed).toHaveLength(1);
    const [data, account] = signed[0] as [string, string];
    expect(account.toLowerCase()).toBe(wallet.address.toLowerCase());
    const text = ethers.utils.isHexString(data) ? ethers.utils.toUtf8String(data) : data;
    expect(issued).toContain(text);
    expect(connection.peer.requests.every((request) => request.chainId === `eip155:${ETHEREUM}`)).toBe(true);
    expect(sent).toEqual(['/v1/auth']);
    const user = await waitForRow<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [
      wallet.address,
    ]);
    expect(user.id).toBeGreaterThan(0);
  });

  test('a WalletConnect login signature rejected in the wallet returns to the wallet selection without a report', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const wallet = testWallet(nextWalletIndex());
    const connection = await connectWalletConnect(page, wallet, {
      chains: [ETHEREUM, POLYGON],
      sign: () => ({ error: WALLET_CONNECT_REJECTION }),
    });
    const sent = recordAuthAndErrorReports(page);

    await startWalletConnectLogin(page, connection);

    await expect.poll(() => requestsOf(connection.peer, 'personal_sign').length, { timeout: 30000 }).toBe(1);
    await expect(page.locator('[data-dfx-tile="walletconnect"]')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Connection failed!')).toHaveCount(0);
    await expect(page.getByText('User rejected.')).toHaveCount(0);
    await page.waitForTimeout(2000);
    expect(sent).toEqual([]);
    expect(normPath(new URL(page.url()).pathname)).toBe('/login');
    expect(
      await queryOne<{ id: number }>('SELECT id FROM "user" WHERE LOWER(address) = LOWER($1)', [wallet.address]),
    ).toBeUndefined();
  });

  test('/sell: the coin send estimates its gas and asks the wallet to pay the deposit address of the sell route', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const customer = await sellCustomer('wc-sell-coin');
    const connection = await connectWalletConnect(page, customer.wallet, { chains: [ETHEREUM, POLYGON] });
    await loginWithWalletConnect(page, connection);
    await openSell(page, `asset-in=ETH&asset-out=CHF&amount-in=${SELL_ETH_AMOUNT}`);

    await page.getByRole('button', { name: COMPLETE }).click();

    await expect(page.getByText('Nice! You are all set! Give us a minute to handle your transaction.')).toBeVisible({
      timeout: 30000,
    });
    await expect(page.getByText('Transaction hash')).toBeVisible();
    expect(connection.sent).toHaveLength(1);
    const [transaction] = connection.sent;
    const deposit = await sellDepositAddress(customer.userId);
    expect(String(transaction.to).toLowerCase()).toBe(deposit.toLowerCase());
    expect(String(transaction.from).toLowerCase()).toBe(customer.wallet.address.toLowerCase());
    expect(ethers.BigNumber.from(transaction.value).eq(ethers.utils.parseEther(SELL_ETH_AMOUNT))).toBe(true);
    // the gas the app estimated on the connector's chain before it asked the wallet (the stand-in's 21000)
    expect(connection.chainRequests).toContain('eth_estimateGas');
    expect(ethers.BigNumber.from(transaction.gas).toNumber()).toBe(21000);
    const send = connection.peer.requests.find((request) => request.method === 'eth_sendTransaction');
    expect(send?.chainId).toBe(`eip155:${ETHEREUM}`);
    await expect(page.getByText(RETRY_MESSAGE)).toHaveCount(0);
  });

  test('/sell: the token send asks the wallet for an ERC-20 transfer of the sold amount to the deposit address', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const customer = await sellCustomer('wc-sell-token');
    const token = await sellableEthereumToken(customer.jwt);
    const connection = await connectWalletConnect(page, customer.wallet, { chains: [ETHEREUM, POLYGON] });
    await loginWithWalletConnect(page, connection);
    await openSell(
      page,
      `blockchain=Ethereum&asset-in=${encodeURIComponent(token.name)}&asset-out=CHF&amount-in=${SELL_TOKEN_AMOUNT}`,
    );

    await page.getByRole('button', { name: COMPLETE }).click();

    await expect(page.getByText('Nice! You are all set! Give us a minute to handle your transaction.')).toBeVisible({
      timeout: 30000,
    });
    expect(connection.sent).toHaveLength(1);
    const [transaction] = connection.sent;
    expect(String(transaction.to).toLowerCase()).toBe(token.chainId.toLowerCase());
    const transfer = decodeTokenTransfer(String(transaction.data));
    const deposit = await sellDepositAddress(customer.userId);
    expect(transfer.to.toLowerCase()).toBe(deposit.toLowerCase());
    expect(transfer.amount.eq(ethers.utils.parseUnits(SELL_TOKEN_AMOUNT, TOKEN_DECIMALS))).toBe(true);
    // the decimals and the simulated transfer came from the chain, not from the wallet
    expect(connection.chainRequests.filter((method) => method === 'eth_call').length).toBeGreaterThanOrEqual(2);
  });

  test('/sell: after the wallet changed to a chain outside the session the account stays and an ETH sell completes', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const customer = await sellCustomer('wc-sell-wallet-chain');
    const connection = await connectWalletConnect(page, customer.wallet, { chains: [ETHEREUM, POLYGON] });
    await loginWithWalletConnect(page, connection);
    await openSell(page, `asset-in=ETH&asset-out=CHF&amount-in=${SELL_ETH_AMOUNT}`);
    const asked = connection.peer.requests.length;

    // the user changes the network in the wallet app to Gnosis, which the session lists no account for; the event's
    // scope is a chain of the session, as the page accepts no other
    connection.peer.emit('chainChanged', GNOSIS, ETHEREUM);
    await page.waitForTimeout(3000);

    // the connection and the account stayed: the form still offers the wallet, and the send reaches the same session
    expect(normPath(new URL(page.url()).pathname)).toBe('/sell');
    const complete = page.getByRole('button', { name: COMPLETE });
    await expect(complete).toBeEnabled();
    await complete.click();

    await expect(page.getByText(SUCCESS)).toBeVisible({ timeout: 30000 });
    await expectCoinSend(connection, customer, ETHEREUM, SELL_ETH_AMOUNT);
    // The only switch the wallet gets is the SDK's echo of its own change: EthereumProvider answers the chainChanged
    // event with wallet_switchEthereumChain to Gnosis, which the session does not list, so it reaches the wallet. The
    // app's switch back to Ethereum is made in the page, because Ethereum is a chain of the session, and the send is
    // scoped to Ethereum (expectCoinSend above).
    const after = connection.peer.requests.slice(asked);
    expect(after.map(({ method }) => method)).toEqual(['wallet_switchEthereumChain', 'eth_sendTransaction']);
    expect(after[0].params).toEqual([{ chainId: `0x${GNOSIS.toString(16)}` }]);
  });

  test('/sell: a Polygon sell while the session is on Ethereum switches within the session and completes', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const customer = await sellCustomer('wc-sell-polygon');
    const { asset, amount } = await sellablePolygonAsset(customer.jwt);
    const connection = await connectWalletConnect(page, customer.wallet, { chains: [ETHEREUM, POLYGON] });
    await loginWithWalletConnect(page, connection);
    // the login ran on Ethereum, the session's active chain
    expect(connection.peer.requests.every((request) => request.chainId === `eip155:${ETHEREUM}`)).toBe(true);
    const asked = connection.peer.requests.length;
    await openSell(
      page,
      `blockchain=Polygon&asset-in=${encodeURIComponent(asset.name)}&asset-out=CHF&amount-in=${encodeURIComponent(amount)}`,
    );

    await page.getByRole('button', { name: COMPLETE }).click();

    await expect(page.getByText(SUCCESS)).toBeVisible({ timeout: 30000 });
    if (asset.type === 'Coin') {
      await expectCoinSend(connection, customer, POLYGON, amount);
    } else {
      await expectTokenSend(connection, customer, POLYGON, String(asset.chainId), amount);
    }
    // Polygon is a chain of the session: the switch is made in the page, the wallet only gets the send
    expect(connection.peer.requests.slice(asked).map(({ method }) => method)).toEqual(['eth_sendTransaction']);
    await expect(page.getByText(RETRY_MESSAGE)).toHaveCount(0);
  });

  test('/sell: a chain the wallet first adds, and reports only after its answer, completes the ETH sell', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const customer = await sellCustomer('wc-sell-add-chain');
    let added = false;
    // The session lists only Polygon. The wallet does not know Ethereum (4902) until it has added it; after its answer
    // to the add request it extends the session to Ethereum and reports the change of chain, as a wallet app does once
    // the user has confirmed the switch.
    const connection: Connection = await connectWalletConnect(page, customer.wallet, {
      chains: [POLYGON],
      switchChain: () =>
        added ? { result: null } : { error: { code: 4902, message: 'Unrecognized chain ID "0x1".' } },
      addChain: () => {
        added = true;
        setTimeout(() => {
          connection.peer.updateSession([POLYGON, ETHEREUM]);
          connection.peer.emit('chainChanged', ETHEREUM, ETHEREUM);
        }, LATE_CHAIN_CHANGE_MS);
        return { result: null };
      },
    });
    await loginWithWalletConnect(page, connection);
    await openSell(page, `asset-in=ETH&asset-out=CHF&amount-in=${SELL_ETH_AMOUNT}`);

    await page.getByRole('button', { name: COMPLETE }).click();

    await expect(page.getByText(SUCCESS)).toBeVisible({ timeout: 30000 });
    const switches = requestsOf(connection.peer, 'wallet_switchEthereumChain');
    expect(switches.length).toBeGreaterThanOrEqual(1);
    expect(switches[0]).toEqual([{ chainId: '0x1' }]);
    const adds = requestsOf(connection.peer, 'wallet_addEthereumChain');
    expect(adds).toHaveLength(1);
    expect((adds[0][0] as { chainId?: string }).chainId).toBe('0x1');
    await expectCoinSend(connection, customer, ETHEREUM, SELL_ETH_AMOUNT);
    await expect(page.getByText(RETRY_MESSAGE)).toHaveCount(0);
  });

  test('/sell: after a reload the WalletConnect session is restored and the ETH sell completes', async ({ page }) => {
    test.setTimeout(180000);
    const customer = await sellCustomer('wc-sell-reload');
    const connection = await connectWalletConnect(page, customer.wallet, { chains: [ETHEREUM, POLYGON] });
    await loginWithWalletConnect(page, connection);
    await openSell(page, `asset-in=ETH&asset-out=CHF&amount-in=${SELL_ETH_AMOUNT}`);

    // the new page load restores the session from the browser's storage through the relay; the wallet pairs no more
    await page.reload();
    await sellFormReady(page);
    await page.getByRole('button', { name: COMPLETE }).click();

    await expect(page.getByText(SUCCESS)).toBeVisible({ timeout: 30000 });
    await expectCoinSend(connection, customer, ETHEREUM, SELL_ETH_AMOUNT);
    expect(requestsOf(connection.peer, 'personal_sign')).toHaveLength(1);
    await expect(page.getByText(RETRY_MESSAGE)).toHaveCount(0);
  });

  test('/sell: a transaction rejected in the wallet keeps the user on the form without an error', async ({ page }) => {
    test.setTimeout(180000);
    const customer = await sellCustomer('wc-sell-reject');
    const connection = await connectWalletConnect(page, customer.wallet, {
      chains: [ETHEREUM, POLYGON],
      sendTransaction: () => ({ error: WALLET_CONNECT_REJECTION }),
    });
    await loginWithWalletConnect(page, connection);
    await openSell(page, `asset-in=ETH&asset-out=CHF&amount-in=${SELL_ETH_AMOUNT}`);
    const sent = recordAuthAndErrorReports(page);

    const complete = page.getByRole('button', { name: COMPLETE });
    await complete.click();

    await expect.poll(() => connection.sent.length, { timeout: 30000 }).toBe(1);
    await page.waitForTimeout(2000);
    await expect(page.getByText(RETRY_MESSAGE)).toHaveCount(0);
    await expect(page.getByText(/Nice! You are all set!/)).toHaveCount(0);
    await expect(complete).toBeEnabled();
    expect(sent).toEqual([]);
    expect(normPath(new URL(page.url()).pathname)).toBe('/sell');
  });

  test('/sell: a chain switch the wallet cannot make shows that the transaction failed', async ({ page }) => {
    test.setTimeout(180000);
    const customer = await sellCustomer('wc-sell-switch-fail');
    // The session lists only Polygon, so the switch to Ethereum goes to the wallet, which does not know the chain
    // (4902) and cannot add it either; wagmi reports both as UserRejectedRequestError with the wallet's answer as cause.
    const connection = await connectWalletConnect(page, customer.wallet, {
      chains: [POLYGON],
      switchChain: () => ({ error: { code: 4902, message: 'Unrecognized chain ID "0x1".' } }),
      addChain: () => ({ error: { code: -32603, message: 'The wallet cannot add Ethereum.' } }),
    });
    await loginWithWalletConnect(page, connection);
    await openSell(page, `asset-in=ETH&asset-out=CHF&amount-in=${SELL_ETH_AMOUNT}`);

    await page.getByRole('button', { name: COMPLETE }).click();

    await expect(page.getByText(RETRY_MESSAGE)).toBeVisible({ timeout: 30000 });
    expect(requestsOf(connection.peer, 'wallet_switchEthereumChain').length).toBeGreaterThanOrEqual(1);
    expect(requestsOf(connection.peer, 'wallet_addEthereumChain')).toHaveLength(1);
    expect(connection.sent).toEqual([]);
    await expect(page.getByText(/Nice! You are all set!/)).toHaveCount(0);
  });

  test('/sell: a token send after the wallet ended the session shows that the transaction failed without asking the wallet', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const customer = await sellCustomer('wc-sell-ended');
    const token = await sellableEthereumToken(customer.jwt);
    const connection = await connectWalletConnect(page, customer.wallet, { chains: [ETHEREUM, POLYGON] });
    await loginWithWalletConnect(page, connection);
    await openSell(
      page,
      `blockchain=Ethereum&asset-in=${encodeURIComponent(token.name)}&asset-out=CHF&amount-in=${SELL_TOKEN_AMOUNT}`,
    );
    const asked = connection.peer.requests.length;

    // the user ends the session in the wallet app; the page gets wc_sessionDelete through the relay
    connection.peer.disconnect();
    await page.waitForTimeout(3000);
    await page.getByRole('button', { name: COMPLETE }).click();

    await expect(page.getByText(RETRY_MESSAGE)).toBeVisible({ timeout: 30000 });
    expect(connection.peer.requests).toHaveLength(asked);
    expect(connection.sent).toEqual([]);
  });

  test('/sell: a coin send after the wallet ended the session keeps the user on the form without asking the wallet', async ({
    page,
  }) => {
    test.setTimeout(180000);
    const customer = await sellCustomer('wc-sell-ended-coin');
    const connection = await connectWalletConnect(page, customer.wallet, { chains: [ETHEREUM, POLYGON] });
    await loginWithWalletConnect(page, connection);
    await openSell(page, `asset-in=ETH&asset-out=CHF&amount-in=${SELL_ETH_AMOUNT}`);
    const asked = connection.peer.requests.length;
    const sent = recordAuthAndErrorReports(page);

    // the coin send without a session ends as a cancel, as before the upgrade
    connection.peer.disconnect();
    await page.waitForTimeout(3000);
    const complete = page.getByRole('button', { name: COMPLETE });
    await complete.click();

    // the app waits for the wallet to follow its chain switch before it sends
    await page.waitForTimeout(8000);
    await expect(page.getByText(RETRY_MESSAGE)).toHaveCount(0);
    await expect(page.getByText(/Nice! You are all set!/)).toHaveCount(0);
    await expect(complete).toBeEnabled();
    expect(connection.peer.requests).toHaveLength(asked);
    expect(sent).toEqual([]);
    expect(normPath(new URL(page.url()).pathname)).toBe('/sell');
  });
});
