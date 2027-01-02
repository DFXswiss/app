/**
 * Full-stack tests of the unlocked passkey wallet against the real wallet-api:
 * the real frontend, wallet-api with its own Postgres, its sync service, and a Bitcoin regtest chain
 * (bitcoind + electrs). Chromium's virtual authenticator performs real registration and login ceremonies that
 * wallet-api verifies. With PRF the page derives the seed from the authenticator's output. Without PRF the password
 * unlocks the seed after the passkey.
 *
 * Owns no route: the /wallet routes are claimed by auth.spec.ts (registry/auth-account.ts), which checks
 * that each of them opens the sign-in. This file covers what happens after the unlock.
 *
 * Covered: registration and login with the passkey (the choice of /wallet creates the
 * wallet the same way for a PRF and a password account; after Sign out of the tab the login card offers only Log in),
 * Scan and the display choice across tabs and logins, the desk actions and history preview
 * with three payments for PRF and password wallets, no way into the main app before and after the unlock, a payment
 * shown live through wallet-api's event stream without a page reload while the app switch walletLiveUpdates and
 * wallet-api's feature liveUpdates are on (no stream while one is off), in the history and, in the glass design, on the
 * open Receive page, Receive (unconfirmed and confirmed in the
 * history and on the transaction page; while wallet-api's feature `portfolioHistory` is on the total and the chart of
 * wallet-api's portfolio, and with its feature `assetList` the asset row, valued at the price source's price in CHF and
 * EUR, kept while the price source fails; while `portfolioHistory` is off the earlier balance chart and no portfolio),
 * Send (the amount typed in BTC while the app switch walletBtcAmount is on, converted to sats and back with the unit
 * button, or in sats while it is off, and paid as exactly those sats in wallet-api's outbox and the node's mempool;
 * prepare, review and result in the typed unit, signature, broadcast, the copies of the receive
 * address and of the sent transaction ID with their visible and announced feedback,
 * confirmation, the payment's history row with wallet-api's status and the transaction page unconfirmed and confirmed; a
 * custom fee rate and the values in CHF, which need the DEV build, are passkey-custom-fee.spec.ts and
 * passkey-fiat-values.spec.ts), more
 * than the balance and an amount of 0 refused in wallet-api's words, a submission without an answer submitted again
 * with Try again, Receive without an address while wallet-api names no receive index, the passkey status and a
 * diagnostic from Settings, the recovery phrase checked against the shown address, the self-custody text of the
 * welcome step and the voluntary self-check of the recovery words (M-22), the public data of "Open your wallet
 * outside DFX" opened as a watch-only wallet in Bitcoin Core (M-04), the DFX Ultra explanation and setup choice
 * opened from Settings while the app switch `ultra` is on, and no DFX Ultra while it is off, a reload that keeps the
 * wallet while the app switch `walletReload` and wallet-api's feature `sessionReloadSecret` are on and otherwise asks
 * for the passkey again and keeps nothing of the words (what a kept reload holds is passkey-reload.spec.ts on the DEV
 * build), blocking the
 * passkey, wallet-api unreachable at login, a
 * passkey wallet-api never registered, a new wallet opened through an invitation link signing in to DFX at once, and
 * an invitation the server already has signing in no more on its own while a new invitation link does again, also
 * over an open DFX session of another account, and the wallet's own pages /wallet/buy and /wallet/sell (the tiles
 * open them while the app switch walletTradePages is on and hand off to the app's earlier /buy while it is off, in the
 * tiles case and the case of a chain the DFX API trades nothing on; the wallet signs in with its own address, no
 * address is shown, a reload keeps the page, a failed sign-in of the page is tried again, the IBAN is chosen in the
 * sell page's dialog, the sell page shows its form with the wallet account's IBAN when a DFX session of another
 * account was open before, a sell is paid by the wallet itself to the quoted deposit address, and a sell whose
 * submission got no answer is kept across leaving the page and submitted again once with Try again; for a password
 * account, a passkey without PRF, PW-TR-006: the tiles, the sign-in with the wallet address, the buy's quote and order
 * and the sell's form and quote without an address, after following the password wallet on both sides of the loc
 * build and the switch walletTradePages), and an address of another network.
 * The texts are those of
 * M-14: the entry wording of the choice, and for wallet-api's answers without a sentence of its own the
 * sentence of their code (unreachable, blocked passkey, unknown passkey, another network, a failure without a
 * sentence of its own), never the raw message, and the code of such a failure in the next diagnostic.
 *
 * The switch set of the run: a build of the test switch set pays and receives on the regtest chain. A build of another
 * set treats regtest as a hosted build does (CONTRIBUTING.md, "The switch set of a run"), so Receive, Send and the bank
 * purchase refuse it. The cases that need that chain are therefore declared only for the test switch set (`it`);
 * any other run declares one case per kind of wallet that proves the refusal, next to every case that needs no chain.
 *
 * What the tests plant: in wallet-api a gap in the EUR price series (the failing price source) and, for the
 * receive-index case, a used-up budget of account requests (the wallet's own account request sent again until
 * wallet-api answers 429 AccountRateLimited), and one test lets wallet-api's diagnostic table refuse new rows for a
 * moment (a constraint it drops again) to get a real 500; on the chain, the double-spend case spends the wallet's coins from the
 * node with the wallet's own key before the visitor confirms; the invitation cases add referrers and their invitation wallets to the
 * DFX database (fixtures/invitation.ts); the buy and sell cases set KYC level 50, a deposit limit and complete
 * personal data on the account the wallet's own sign-in opened. The starting state of a payment test is a payment from the
 * funding wallet of the regtest chain to the address the wallet shows (fixtures/regtest.ts), and blocks the
 * test mines. Outcomes are checked on the screen first, then where they land: wallet-api's tables and the
 * chain.
 *
 * Not covered here (see docs/test-architecture.md, reality declaration "wallet-api in the harness"):
 * - Spark, Lightning, EVM, LNURL and ENS lookups: they follow wallet-api's features for them (their values in
 *   wallet-api's configuration; while off it answers 403 WalletFamilyDisabled / LookupDisabled); nothing to mock yet.
 * - Bitcoin mainnet and testnet4: the app uses regtest on the loc relying party.
 * - Fee estimates: regtest has none, wallet-api answers its fallback rates.
 */

import {
  completeMailLogin,
  expect,
  gotoWithSession,
  isolateFromExternalHosts,
  requestMailLogin,
  test,
  testEmail,
  trackRow,
  waitForRow,
} from './fixtures';
import type { BrowserContext, Locator, Page, Request, Route } from '@playwright/test';
import { apiGet, apiPut } from './fixtures/api-client';
import { loginAs } from './fixtures/auth';
import { runSwitchSet } from './fixtures/feature-switches';
import { followAccountChoice, followSwitch, followWebWalletType } from './fixtures/follow-switch';
import { historyForm, historyRowUrl, paymentPageUrl } from './fixtures/history-form';
import { allowHostedNames, pageApiFetch } from './fixtures/hosted-wallet';
import { queryRows } from './fixtures/db';
import { cleanupCreatedData, createBankAccount, createUser, ensurePersonalDataComplete } from './fixtures/factories';
import { TEST_COUNTERPARTY_IBAN, TEST_IBAN } from './fixtures/test-data';
import {
  askForAmount,
  blockButton,
  blockStep,
  chooseDeskAction,
  closeReopenedSettings,
  backToAmount,
  backToDesk,
  cameraTitle,
  confirmWordsPoints,
  countPasskeySignIns,
  deskChoice,
  exitEntry,
  expectDesk,
  expectEmptyWalletLoaded,
  expectIncomingAfterFocus,
  expectIncomingPayment,
  expectNoSettingsEntry,
  expectSellOrigin,
  glassOn,
  installPrfAuthenticator,
  leaveBankPurchase,
  leaveSellOrigin,
  loginWallet,
  mnemonicOf,
  openBankPurchase,
  openHistory,
  openManualRecipient,
  openReceiveAddress,
  openSellFromDesk,
  openSendAmount,
  openSettingsGroup,
  openWallet,
  recoveryWords,
  regtestAccountPartial,
  registerPasswordWallet,
  registerWallet,
  reloadUntilShown,
  sendPage,
  reopenSell,
  sendContinue,
  settingsStep,
  showChoice,
  shownWords,
  showWordsButton,
  SIGN_IN,
  signOutWallet,
  walletPage,
  wordsEntry,
  wordsStep,
} from './fixtures/passkey-wallet';
import { fiatOf, switchAmountUnit } from './fixtures/passkey-send-flow';
import {
  bankPurchaseFromReceive,
  deskAfterReload,
  makeBuyReady,
  quoteInWallet,
  toTheWallet,
  transferAndConfirm,
  WALLET_BUY_FLOW_OFF,
  walletBuyCases,
  walletBuyFlowOn,
  walletConfirmedBeforeAndDeadCase,
  walletOfflineHeldTransferCase,
  walletPersonalIbanCurrenciesCase,
  walletProviderSwitchCase,
  walletProvisionalCase,
  walletRefusedPersonalIbanCase,
  walletUnrecognizedProviderCase,
} from './fixtures/wallet-buy';
import {
  expectSaleOnItsWay,
  payForSale,
  pickSaleFlow,
  reviewSale,
  SALE_FLOW_TITLES,
  SALE_FLOWS,
  sellFlowOff,
  WALLET_SELL_FLOW_OFF,
  walletSellFlowOn,
  type SaleFlow,
} from './fixtures/wallet-sell';
import { expectBuyOpen } from './fixtures/business-history';
import { expectUnknownPage, expectWalletApiSideOff } from './fixtures/switch-off';
import { expandHistory } from './fixtures/expert-mode';
import {
  expectWalletApiRefuses,
  LOC_WALLET_API_URL,
  loginWithPassword,
  PASSWORD,
  passwordWalletOn,
  recordWalletRequests,
  switchOn,
  walletApiFeatureOn,
} from './fixtures/password-wallet';
import { SET_HEADING, WALLET_NAME } from './fixtures/wallet-texts';
import { extendedKeyBody, regtestAccountTprv, regtestReceiveAddress } from './fixtures/bip84';
import {
  bitcoinRpc,
  blockCount,
  mempoolTxids,
  mineBlocks,
  payTo,
  receivedSats,
  receiverAddress,
  spendAccountElsewhere,
} from './fixtures/regtest';
import {
  countPaymentConfirmations,
  isSubmit,
  whileSubmitUnreachable,
  outgoingTransactions,
  registeredAddresses,
  REGTEST,
  waitFor,
  waitForAccountSynced,
  waitForChainTip,
  walletAccountOfCredential,
  walletApiConfig,
  walletApiFeature,
  walletApiGet,
  resetPriceSeries,
  setPriceMockMode,
  setWalletApiReachable,
  walletDb,
  whilePriceSeries,
  whilePriceSource,
  whileWalletApiUnreachable,
  waitForSyncJobError,
  waitForSyncJobSuccess,
} from './fixtures/wallet-api';
import { createInvitationWallet, expectWalletInvitation, storedInviteKey } from './fixtures/invitation';
import { ensurePasskeyPage, PASSKEY_PAGE_ORIGIN } from './passkey-virtual-authenticator';
import { clickAt, NO_RECORDING, reportable, wordsIn } from './fixtures/no-recording';

// Recovery words or keys are on the page: a failure keeps no recording of it.
test.use(NO_RECORDING);

/**
 * wallet-api as the page reaches it: front-api at REACT_APP_API_URL of the stack's frontend build
 * (images/frontend/Dockerfile), which forwards /v1/wallet and below to wallet-api (compose.yml). No request during the
 * self-check may go to another origin.
 */
const PAGE_WALLET_API_ORIGIN = 'http://localhost:3000';

/** HISTORY_PAGE_SIZE of src/components/home/wallet/passkey-business.ts: the limit of every page of the merged history. */
const HISTORY_PAGE_SIZE = 20;

/**
 * RECEIVE_ADDRESS_COUNT of @dfx.swiss/wallet 1.1.0-beta.2 (dist/session/bitcoin-send.js): the receive addresses that
 * BitcoinSend.receiveAccount() sends, which the desk calls without a history limit.
 */
const RECEIVE_ADDRESS_COUNT = 50;

/** A regtest address (bech32 with the prefix bcrt) as a whole token. */
const REGTEST_ADDRESS = /\bbcrt1[02-9ac-hj-np-z]{8,87}\b/g;

/**
 * The headers Chromium puts on a cross-origin fetch of the page by itself, as Playwright's allHeaders() reads them in
 * this case. They do not come from the network stack: the page fixture routes every request (isolateFromExternalHosts,
 * page.route('**\/*') in fixtures/index.ts), and for a routed request Playwright 1.56 takes the raw headers from the
 * interception event (crNetworkManager.ts, _onRequest: setRawRequestHeaders with the headers of Fetch.requestPaused;
 * network.ts keeps the first value set). The names the network stack adds after the interception (host, connection,
 * accept-encoding, cookie) therefore never appear here and are not listed; a cookie is judged with context.cookies()
 * instead (cookieChanges). Listed: the defaults of fetch (accept, accept-language), the CORS origin and the referrer,
 * the client hints, the fetch metadata and the priority, and three names of which it is not verified whether the
 * interception event carries them, so that a correct app does not fail if it does: content-length of a body, and
 * cache-control and pragma of a fetch with cache 'no-store' (the event stream).
 */
const BROWSER_HEADERS: readonly string[] = [
  'accept',
  'accept-language',
  'cache-control',
  'content-length',
  'origin',
  'pragma',
  'priority',
  'referer',
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'user-agent',
];

/** The one header whose value follows the body, so it may differ between two requests of the same kind. */
const VOLATILE_HEADERS: readonly string[] = ['content-length'];

/**
 * Starts no interval of 30 seconds or more on `page`: the safety poll (LIVE_FALLBACK_POLL_MS, passkey-live.ts) is the one
 * repeated load beside wallet-api's event stream, so without it only the stream can bring a payment.
 */
async function withoutSafetyPoll(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const start = window.setInterval.bind(window) as (...args: unknown[]) => number;
    window.setInterval = ((handler: unknown, delay = 0, ...args: unknown[]) =>
      delay >= 30_000 ? 0 : start(handler, delay, ...args)) as typeof window.setInterval;
  });
}

type HeaderRule = (value: string | undefined) => boolean;
const json: HeaderRule = (value) => value === 'application/json';
const bearer: HeaderRule = (value) => value !== undefined && /^Bearer \S+$/.test(value);
// useWalletApi of @dfx.swiss/react 1.13.0-beta.2 (dist/hooks/api.hook.js) sends `Authorization: ''` on a public call.
const noToken: HeaderRule = (value) => value === undefined || value === '';
const absent: HeaderRule = (value) => value === undefined;

/**
 * One request the open wallet sends during the self-check without any part of the check in it, in its exact shape:
 * method, full path, the query keys (each exactly once) and body keys (all of them), the value each may have, and the
 * headers the app's client sets on top of BROWSER_HEADERS with the value each must have.
 */
interface QuietRequest {
  method: 'GET' | 'POST';
  path: string;
  /** The origin; wallet-api's without one. */
  origin?: string;
  headers: Record<string, HeaderRule>;
  query?: Record<string, (value: string) => boolean>;
  body?: Record<string, (value: unknown) => boolean>;
}

/**
 * The requests the open wallet keeps sending behind the sheet of the self-check, in every position of the app switch
 * walletLiveUpdates (while it is off, the stream and the loads it raises are not sent, and the list allows more than the
 * page sends). The desk keeps loading while that switch is on: every `ready` or `changed` event of wallet-api's stream, a new stream after one
 * ended, the window focus, a visible tab and the 60 s poll while the stream is down raise the live version
 * (src/components/home/wallet/passkey-live.ts), on which the desk loads config, account, portfolio, its history and the
 * registry again (liveRefresh and its effects in passkey-desk.tsx), the balance chart where it is read, and the merged
 * history its first page (passkey-business-history.tsx, never with a cursor: only the expanded list sends one); while
 * wallet-api answers the account as incomplete, the desk asks again every 5 s (ACCOUNT_RETRY_MS). Besides the desk, a
 * click of the user sends wallet-api the activity signal of the session at most every 30 s (noteActivity in
 * passkey-reload.ts, RELOAD_ACTIVE_STEP_MS), without query or body. The routes are those of WalletApiUrl of
 * @dfx.swiss/core 1.1.0-beta.2 (the stream: src/util/wallet-event-stream.ts; the activity signal: reloadDevice in
 * wallet-client.ts), below the versioned API URL; the chain segment is the blockchain the app uses on the loc relying
 * party (REGTEST). Every address must be one the page sent before the reveal (`known`). Currencies go out in lower
 * case (fiatKey in passkey-price.ts), periods as WALLET_PERIODS of passkey-chart.ts.
 */
function quietRequests(known: ReadonlySet<string>): QuietRequest[] {
  const currency = (value: unknown) => typeof value === 'string' && ['chf', 'eur', 'usd'].includes(value);
  const period = (value: unknown) => typeof value === 'string' && ['1d', '1w', '1m', '1y', 'all'].includes(value);
  const knownAddresses = (count?: number) => (value: unknown) =>
    Array.isArray(value) &&
    value.length > 0 &&
    (count === undefined || value.length === count) &&
    value.every((address) => typeof address === 'string' && known.has(address));
  const hookPublic = { 'content-type': json, authorization: noToken };
  const session = { 'content-type': json, authorization: bearer };
  const wallet = '/v1/wallet';
  return [
    { method: 'GET', path: `${wallet}/config`, headers: hookPublic },
    { method: 'GET', path: `${wallet}/assets`, headers: hookPublic },
    {
      method: 'GET',
      path: `${wallet}/events`,
      headers: { authorization: bearer, accept: (value) => value === 'text/event-stream', 'content-type': absent },
    },
    { method: 'GET', path: `${wallet}/portfolio`, headers: session, query: { currency } },
    { method: 'GET', path: `${wallet}/portfolio/history`, headers: session, query: { currency, period } },
    { method: 'GET', path: `${wallet}/prices/btc/history`, headers: hookPublic, query: { currency, period } },
    {
      method: 'GET',
      path: `${wallet}/history`,
      headers: session,
      query: { limit: (value) => value === String(HISTORY_PAGE_SIZE) },
    },
    {
      method: 'POST',
      path: `${wallet}/bitcoin/${REGTEST}/account`,
      headers: session,
      body: { receiveAddresses: knownAddresses(RECEIVE_ADDRESS_COUNT) },
    },
    {
      method: 'POST',
      path: `${wallet}/bitcoin/${REGTEST}/balance-history`,
      headers: session,
      body: { addresses: knownAddresses(), currency, period },
    },
    { method: 'POST', path: `${wallet}/session/activity`, headers: session },
    // The picture of the app behind the card of the glass design, which the wallet shows again after Done.
    ...(glassOn()
      ? [{ method: 'GET' as const, path: '/images/berge.jpg', origin: PASSKEY_PAGE_ORIGIN, headers: {} }]
      : []),
  ];
}

/** Every string inside a JSON value, recursively; the value of a key in `skip` is left out. */
function jsonStrings(value: unknown, skip: readonly string[] = []): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap((item) => jsonStrings(item, skip));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, item]) => (skip.includes(key) ? [] : jsonStrings(item, skip)));
  }
  return [];
}

/** The body of a request as JSON; `parsed` is false when it has none or one that does not parse. */
function jsonBody(request: Request): { parsed: true; value: unknown } | { parsed: false } {
  const postData = request.postData();
  if (postData === null || postData === '') return { parsed: false };
  try {
    return { parsed: true, value: JSON.parse(postData) };
  } catch {
    return { parsed: false };
  }
}

/** The values of a URL's query, decoded, in order (lib ES2021 of this harness: no iteration of URLSearchParams). */
function queryEntries(url: URL): [string, string][] {
  const entries: [string, string][] = [];
  url.searchParams.forEach((value, key) => entries.push([key, value]));
  return entries;
}

/** The kind of a request, by which requests are compared: its source (page or service worker), method, origin, path. */
function kindOf(request: Request): string {
  const url = new URL(request.url());
  return `${request.serviceWorker() ? 'service worker' : 'page'} ${request.method()} ${url.origin}${url.pathname}`;
}

/**
 * The addresses the page sent to wallet-api before the reveal: every regtest address in a query value or in a
 * string of a JSON body (the desk's account request sends the wallet's receive addresses).
 */
function sentAddresses(requests: readonly Request[]): Set<string> {
  const known = new Set<string>();
  for (const request of requests) {
    const url = new URL(request.url());
    if (url.origin !== PAGE_WALLET_API_ORIGIN) continue;
    const body = jsonBody(request);
    const texts = [...queryEntries(url).map(([, value]) => value), ...(body.parsed ? jsonStrings(body.value) : [])];
    for (const text of texts) {
      for (const match of text.match(REGTEST_ADDRESS) ?? []) known.add(match);
    }
  }
  return known;
}

/** The requests of `requests` grouped by kindOf. */
function byKind(requests: readonly Request[]): Map<string, Request[]> {
  const groups = new Map<string, Request[]>();
  for (const request of requests) {
    const kind = kindOf(request);
    groups.set(kind, [...(groups.get(kind) ?? []), request]);
  }
  return groups;
}

/** A request's full URL (with its query) and its raw postData (null when it has none), exactly as they went out. */
function exactParts(request: Request): { url: string; postData: string | null } {
  return { url: request.url(), postData: request.postData() };
}

/** The headers of a request without VOLATILE_HEADERS, as one comparable text. */
function headerSet(headers: Record<string, string>): string {
  return JSON.stringify(
    Object.keys(headers)
      .filter((name) => !VOLATILE_HEADERS.includes(name))
      .sort()
      .map((name) => [name, headers[name]]),
  );
}

/** `"period":"<allowed value>"` in a raw JSON body: the period `all` is a word of the recovery list. */
const PERIOD_IN_BODY = /"period"\s*:\s*"(?:1d|1w|1m|1y|all)"/g;

/**
 * Every request of `judged` (from the click on "Show recovery phrase" until Done has closed the sheet) that is not one
 * of the quiet requests of the open wallet, with what is wrong with it. Only `beforeReveal` (the requests before that
 * click, once the desk's first loads have finished) gives the baseline: the earlier requests of each kind, their
 * header sets and the header values the word scan leaves out, and the known addresses. Nothing sent after the click
 * vouches for anything, so a leak repeated in that window cannot hide behind itself.
 *
 * The strict rule: a judged request must repeat a request of the same kind (kindOf: source, method, origin, path) sent
 * before the reveal, exactly: its full URL with the query and its raw postData (the same string, or both absent) equal
 * those of one such request, and its header set (all names and values but VOLATILE_HEADERS) equals that of one such
 * request. A kind with no request before the reveal fails, naming the kind. Any earlier request of the kind counts, not
 * only the last one: GET /v1/wallet/config goes out from useWalletApi of @dfx.swiss/react with an empty Authorization
 * and from the wallet client without one, in an order that is not fixed. On a correct app every quiet request repeats
 * itself exactly: receiveAccount() of @dfx.swiss/wallet 1.1.0-beta.2 sends the receive addresses of the indices 0 to 49
 * in that order; the history asks limit=20 and no cursor; the currency and the chart period do not change, so
 * portfolio, portfolio/history, prices/btc/history and balance-history ask the same values; the event stream has no
 * query, no body and no Last-Event-ID (wallet-event-stream.ts); config, assets and the activity signal have neither
 * query nor body. Every allowed kind a correct app sends at all goes out in the desk's first load, before the quiet
 * poll ahead of the reveal ends: the activity signal at the sign-in, config, account, assets, portfolio,
 * portfolio/history, the history's first page and the stream on the load of the desk, and balance-history with
 * prices/btc/history only where the balance chart is read, which is decided on that load too. Later loads (a live
 * event, the 60 s poll, the account retry, a focus) repeat the same kinds. The reveal itself sends nothing (the words
 * come from a local passkey ceremony, exportMnemonic of WalletApiAuth); its click and those of the check may send the
 * activity signal again, a kind that exists from the sign-in.
 *
 * As a second net the structural rules of quietRequests (origin, path, query and body keys with their allowed values,
 * known addresses, the app's own header values) and a word scan: no shown word may occur as a whole token (any case)
 * in the decoded URL without its fixed path, without the query keys the shape fixes and without the value of `period`
 * (the path has `account`, `balance` and `history`, the query key `limit` and the period `all`, all of them words of
 * the recovery list), in a JSON string of the body (again without the value of `period`), in the raw postData (without
 * an allowed `"period"` pair), or in a header value that no earlier request of the same kind carried under that name
 * (the user agent says `like`, the client hints `Brand`).
 */
async function requestsOutsideTheWallet(
  beforeReveal: readonly Request[],
  judged: readonly Request[],
  words: readonly string[],
): Promise<string[]> {
  const known = sentAddresses(beforeReveal);
  const shapes = quietRequests(known);
  const earlyKinds = byKind(beforeReveal);
  const headersOf = new Map<Request, Record<string, string>>();
  const readHeaders = async (request: Request): Promise<Record<string, string>> => {
    const cached = headersOf.get(request);
    if (cached) return cached;
    const headers = await request.allHeaders();
    headersOf.set(request, headers);
    return headers;
  };
  const found: string[] = [];
  const told = (text: string): string => reportable(text, words);
  for (const request of judged) {
    const problems: string[] = [];
    const url = new URL(request.url());
    const method = request.method();
    const shape = shapes.find((candidate) => candidate.method === method && candidate.path === url.pathname);
    const body = jsonBody(request);
    const postData = request.postData();

    const origin = shape?.origin ?? PAGE_WALLET_API_ORIGIN;
    if (url.origin !== origin) problems.push(`origin ${told(url.origin)} is not ${origin}`);
    if (url.username !== '' || url.password !== '' || url.hash !== '') {
      problems.push('credentials or a fragment in the URL');
    }
    if (!shape) problems.push(`no quiet request is ${method} ${told(url.pathname)}`);
    if (shape) {
      const query = shape.query ?? {};
      const seen: string[] = [];
      for (const [key, value] of queryEntries(url)) {
        if (!Object.keys(query).includes(key)) problems.push(`query key ${told(key)} is not allowed`);
        else if (seen.includes(key)) problems.push(`query key ${key} twice`);
        else if (!query[key](value)) problems.push(`query ${key}=${told(value)} is not allowed`);
        seen.push(key);
      }
      for (const key of Object.keys(query)) {
        if (!seen.includes(key)) problems.push(`query key ${key} is missing`);
      }
      if (!shape.query && url.search !== '') problems.push('a query on a route without one');
      const value: unknown = body.parsed ? body.value : undefined;
      if (!shape.body) {
        if (postData !== null && postData !== '') problems.push('a body on a route without one');
      } else if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        problems.push('the body is no JSON object');
      } else {
        const entries = Object.entries(value);
        const keys = shape.body;
        for (const [key, item] of entries) {
          if (!Object.keys(keys).includes(key)) problems.push(`body key ${told(key)} is not allowed`);
          else if (!keys[key](item)) problems.push(`body ${key} is not allowed`);
        }
        for (const key of Object.keys(keys)) {
          if (!entries.some(([name]) => name === key)) problems.push(`body key ${key} is missing`);
        }
      }
    }

    // Every address in a query value or a string of the body is one the wallet sent before the reveal.
    const texts = [...queryEntries(url).map(([, value]) => value), ...(body.parsed ? jsonStrings(body.value) : [])];
    for (const text of texts) {
      for (const address of text.match(REGTEST_ADDRESS) ?? []) {
        if (!known.has(address)) problems.push(`address ${address} was not sent before the reveal`);
      }
    }

    const headers = await readHeaders(request);
    const allowed = [...BROWSER_HEADERS, ...Object.keys(shape?.headers ?? {})];
    for (const name of Object.keys(headers)) {
      if (!allowed.includes(name)) problems.push(`header ${told(name)} is not allowed`);
    }
    for (const [name, rule] of Object.entries(shape?.headers ?? {})) {
      if (!rule(headers[name])) problems.push(`header ${name} has a value that is not allowed`);
    }

    // The strict rule: the same URL, body and header set as a request of this kind before the reveal.
    const kind = kindOf(request);
    const earlier = earlyKinds.get(kind) ?? [];
    const earlierHeaders: Record<string, string>[] = [];
    for (const previous of earlier) earlierHeaders.push(await readHeaders(previous));
    if (earlier.length === 0) problems.push('no request of this kind before the reveal to compare it with');
    if (earlier.length > 0) {
      const parts = exactParts(request);
      const earlierParts = earlier.map(exactParts);
      if (!earlierParts.some((item) => item.url === parts.url)) {
        problems.push('its URL with the query equals no earlier request of this kind');
      } else if (!earlierParts.some((item) => item.postData === parts.postData)) {
        problems.push(
          parts.postData === null
            ? 'it has no body, but every earlier request of this kind had one'
            : `its body (${parts.postData.length} characters) equals no earlier request of this kind`,
        );
      } else if (!earlierParts.some((item) => item.url === parts.url && item.postData === parts.postData)) {
        problems.push('its URL and its body together equal no earlier request of this kind');
      }
      const set = headerSet(headers);
      if (!earlierHeaders.some((item) => headerSet(item) === set)) {
        const names = [...Object.keys(headers), ...earlierHeaders.flatMap((item) => Object.keys(item))];
        const differing = names
          .filter((name, index) => names.indexOf(name) === index && !VOLATILE_HEADERS.includes(name))
          .filter((name) => !earlierHeaders.some((item) => item[name] === headers[name]));
        problems.push(
          differing.length > 0
            ? `header ${differing.map(told).join(', ')} differs from every earlier request of this kind`
            : 'its header set equals no earlier request of this kind',
        );
      }
    }

    // The safety net.
    let pathOfUrl = url.pathname;
    try {
      pathOfUrl = decodeURIComponent(url.pathname);
    } catch {
      // A path that does not decode is scanned as it is.
    }
    const scanned = [
      url.origin,
      url.username,
      url.password,
      url.hash,
      ...(shape ? [] : [pathOfUrl]),
      ...queryEntries(url)
        .filter(([key]) => !(shape && key === 'period'))
        .map(([key, value]) => (shape?.query && Object.keys(shape.query).includes(key) ? value : `${key} ${value}`)),
      ...(body.parsed ? jsonStrings(body.value, shape ? ['period'] : []) : []),
      // The raw body as well: a duplicate key ({"period":"<words>","period":"1d"}) parses to its last value only.
      ...(postData === null ? [] : [shape ? postData.replace(PERIOD_IN_BODY, '') : postData]),
      ...Object.entries(headers)
        .filter(([name, value]) => !earlierHeaders.some((item) => item[name] === value))
        .map(([, value]) => value),
    ];
    // Their number only: the report keeps what a check says. A part of the request that holds one is left out (told).
    const goingOut = wordsIn(scanned.join('\n'), words).length;
    if (goingOut > 0) problems.push(`${goingOut} of the shown words go out`);

    const query = goingOut > 0 ? '' : told(url.search);
    if (problems.length > 0) found.push(`${told(kind)}${query}: ${problems.join('; ')}`);
  }
  return found;
}

type Cookie = Awaited<ReturnType<BrowserContext['cookies']>>[number];

/**
 * What changed in the cookies of the context between `before` (read before "Show recovery phrase" was clicked) and
 * `after` (read once Done has closed the sheet), compared by name, value, domain and path, and every shown word in a
 * cookie's name or value. allHeaders() of a routed request never shows the cookie header (BROWSER_HEADERS), so a word
 * put into a cookie is found here. Values are not listed, only where a cookie differs.
 */
function cookieChanges(before: readonly Cookie[], after: readonly Cookie[], words: readonly string[]): string[] {
  const key = (cookie: Cookie): string => JSON.stringify([cookie.name, cookie.value, cookie.domain, cookie.path]);
  const where = (cookie: Cookie): string =>
    `cookie ${reportable(cookie.name, words)} on ${reportable(`${cookie.domain}${cookie.path}`, words)}`;
  const keysBefore = before.map(key);
  const keysAfter = after.map(key);
  const changes: string[] = [];
  for (const cookie of after) {
    if (!keysBefore.includes(key(cookie))) changes.push(`${where(cookie)} is new or changed since before the reveal`);
  }
  for (const cookie of before) {
    if (!keysAfter.includes(key(cookie))) changes.push(`${where(cookie)} is gone or changed since before the reveal`);
  }
  for (const cookie of [...before, ...after]) {
    const shown = wordsIn(`${cookie.name}\n${cookie.value}`, words).length;
    if (shown > 0) changes.push(`${shown} of the shown words are in ${where(cookie)}`);
  }
  return changes.filter((item, index) => changes.indexOf(item) === index);
}

async function emulateInstalledApp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      const list = original(query);
      return query === '(display-mode: standalone)' ? Object.defineProperty(list, 'matches', { value: true }) : list;
    };
    Object.defineProperty(window.navigator, 'standalone', { configurable: true, get: () => true });
  });
}

// Keep the finger on the element it first touched until the case lifts it, even over the sheet's backdrop.
async function pullDown(page: Page) {
  return page.evaluateHandle(() => {
    const target = document.elementFromPoint(195, 160) ?? document.body;
    function touch(kind: 'touchstart' | 'touchmove' | 'touchend', y: number): void {
      const finger = new Touch({ identifier: 1, target, clientX: 195, clientY: y, screenX: 195, screenY: y });
      const touches = kind === 'touchend' ? [] : [finger];
      target.dispatchEvent(
        new TouchEvent(kind, {
          bubbles: true,
          cancelable: true,
          composed: true,
          touches,
          targetTouches: touches,
          changedTouches: [finger],
        }),
      );
    }
    touch('touchstart', 160);
    for (let y = 190; y <= 400; y += 30) touch('touchmove', y);
    return () => touch('touchend', 400);
  });
}

/** Whether the loc app of the run pays and receives on the harness's regtest chain (the header). */
const CHAIN_SERVED = runSwitchSet() === 'test';

/** Declares a case that needs an address of the regtest chain, a payment on it or a trade for it; else declares none. */
const it: (title: string, body: Parameters<typeof test>[2]) => void = CHAIN_SERVED ? test : () => undefined;

test.describe('Passkey wallet with wallet-api', () => {
  // A test that timed out inside whileWalletApiUnreachable, whilePriceSource or whilePriceSeries may not have reached
  // its finally; every test starts with wallet-api reachable and the price source answering.
  test.beforeEach(async () => {
    await setWalletApiReachable(true);
    await setPriceMockMode('ok');
    await resetPriceSeries();
  });

  test('wallet-api runs in the stack and offers Bitcoin only', async () => {
    const config = await walletApiGet('/v1/wallet/config');
    expect(config.status).toBe(200);
    expect((config.body as { families: unknown }).families).toEqual({ bitcoin: true, spark: false, evm: false });
  });

  for (const session of CHAIN_SERVED ? [] : (['PRF', 'password'] as const)) {
    test(`where the build refuses the regtest chain, Receive, Send and the bank purchase say so (${session})`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      if (session === 'password' && !(await passwordWalletOn(page, 'Refused chain wallet', 'loc'))) return;
      await installPrfAuthenticator(page, { prf: session === 'PRF' });
      await openWallet(page);
      if (session === 'password') await registerPasswordWallet(page, 'Refused chain wallet', PASSWORD);
      else await registerWallet(page, 'Refused chain wallet');

      const unavailable = (network: string) => `${network} is not available for this wallet right now.`;
      await chooseDeskAction(page, 'Receive');
      await expect(page.getByTestId('passkey-deposit-unavailable')).toHaveText(unavailable('Bitcoin Onchain'), {
        timeout: 60_000,
      });
      await expect(page.getByTestId('passkey-receive-address')).toHaveCount(0);
      // The glass design has no bank purchase on this page.
      const purchase = walletPage(page, 'Receive').getByRole('button', { name: 'Bank purchase' });
      if (glassOn()) await expect(purchase).toHaveCount(0);
      else await expect(purchase).toBeDisabled();
      await backToDesk(page, 'Receive');
      await chooseDeskAction(page, 'Send');
      // The glass design names the kinds of an address only on Receive.
      await expect(page.getByTestId('passkey-send-unavailable')).toHaveText(
        unavailable(glassOn() ? 'Bitcoin' : 'Bitcoin Onchain'),
        { timeout: 60_000 },
      );
      await expect(page.getByTestId('passkey-send-camera')).toHaveCount(0);
      await backToDesk(page, 'Send');
    });
  }

  for (const session of ['PRF', 'password'] as const) {
    const createDeskWallet = async (page: Page, name: string, path = '/wallet'): Promise<boolean> => {
      test.setTimeout(180_000);
      if (session === 'password' && !(await passwordWalletOn(page, name, 'loc'))) return false;
      await installPrfAuthenticator(page, { prf: session === 'PRF' });
      await openWallet(page, path);
      if (session === 'password') await registerPasswordWallet(page, name, PASSWORD);
      else await registerWallet(page, name);
      return true;
    };

    /** An empty wallet of the glass design welcomes the visitor in place of the actions: a payment brings them. */
    const showActions = async (page: Page, address: string): Promise<void> => {
      test.setTimeout(360_000);
      await payTo(address, 100_000);
      await mineBlocks(1);
      await waitForChainTip(await blockCount());
      await reloadUntilShown(page, page.getByRole('navigation', { name: 'Actions' }));
    };
    /** The same from the desk, whose address the Receive page shows; where the build refuses the chain, the desk shows them. */
    const showActionsFromDesk = async (page: Page): Promise<void> => {
      if (!CHAIN_SERVED) return;
      const address = await openReceiveAddress(page);
      await backToDesk(page, 'Receive');
      await showActions(page, address);
    };

    for (const path of ['/wallet/', '/Wallet']) {
      test(`Scan opened at ${path} returns focus (${session})`, async ({ page }) => {
        if (!(await createDeskWallet(page, 'Scan wallet', path))) return;
        const scan = page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Scan' });
        if (!switchOn('walletGlassDesign')) {
          await expect(scan).toHaveCount(0);
          return;
        }
        expect(new URL(page.url()).pathname).toBe(path);
        await showActionsFromDesk(page);
        // Receive's Back led to /wallet: a link inside the app opens the path again.
        await page.evaluate((target) => {
          window.history.pushState({}, '', target);
          window.dispatchEvent(new PopStateEvent('popstate'));
        }, path);
        await expect(scan).toBeVisible();
        expect(new URL(page.url()).pathname).toBe(path);
        await scan.click();
        await expect(walletPage(page, cameraTitle()).getByTestId('passkey-send-camera')).toBeVisible();
        await backToDesk(page, 'Send');
        await expect(scan).toBeFocused();
        expect(new URL(page.url()).pathname).toBe(path);
      });
    }

    test(`Scan returns focus and the display choice applies across tabs and logins (${session})`, async ({ page }) => {
      if (!(await createDeskWallet(page, 'Display wallet'))) return;
      const glass = switchOn('walletGlassDesign');
      const scan = page.getByRole('navigation', { name: 'Actions' }).getByRole('button', { name: 'Scan' });
      const effect = page.getByRole('group', { name: 'Glass effect' });
      const off = effect.getByRole('button', { name: 'Off' });
      const on = effect.getByRole('button', { name: 'On' });
      const settings = page.getByRole('button', { name: 'Settings' });
      if (!glass) {
        await expect(scan).toHaveCount(0);
        await settings.click();
        await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
        await expect(effect).toHaveCount(0);
        return;
      }

      await showActionsFromDesk(page);
      await scan.click();
      await expect(walletPage(page, cameraTitle()).getByTestId('passkey-send-camera')).toBeVisible();
      await backToDesk(page, 'Send');
      await expect(scan).toBeFocused();
      await settings.click();
      await openSettingsGroup(page, 'Display');
      await expect(on).toHaveAttribute('aria-pressed', 'true');
      const root = page.locator('#app-root');
      await page.emulateMedia({ contrast: 'more' });
      await expect(off).toHaveAttribute('aria-pressed', 'true');
      await expect(off).toBeEnabled();
      await expect(root).toHaveClass(/dfx-wallet-opaque/);
      await page.emulateMedia({ contrast: 'no-preference' });
      await expect(on).toHaveAttribute('aria-pressed', 'true');
      await expect(root).not.toHaveClass(/dfx-wallet-opaque/);

      const tab = await page.context().newPage();
      await isolateFromExternalHosts(tab);
      await allowHostedNames(tab);
      await tab.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`);
      // Without walletReload the other tab rests on the sign-in: the choice of /wallet, whose own prompt the device refuses.
      const message = switchOn('walletReload')
        ? tab.getByText('Your wallet is open in another tab.', { exact: true })
        : tab.getByText(SIGN_IN);
      await expect(message).toBeVisible({ timeout: 30_000 });
      const otherRoot = tab.locator('#app-root');
      await expect(otherRoot).not.toHaveClass(/dfx-wallet-opaque/);
      const openedAt = await tab.evaluate(() => performance.timeOrigin);

      await off.click();
      await expect(off).toHaveAttribute('aria-pressed', 'true');
      await expect(root).toHaveClass(/dfx-wallet-opaque/);
      await expect(otherRoot).toHaveClass(/dfx-wallet-opaque/);
      await on.click();
      await expect(on).toHaveAttribute('aria-pressed', 'true');
      await expect(root).not.toHaveClass(/dfx-wallet-opaque/);
      await expect(otherRoot).not.toHaveClass(/dfx-wallet-opaque/);
      await off.click();
      await expect(off).toHaveAttribute('aria-pressed', 'true');
      await expect(root).toHaveClass(/dfx-wallet-opaque/);
      await expect(otherRoot).toHaveClass(/dfx-wallet-opaque/);
      expect(await tab.evaluate(() => performance.timeOrigin)).toBe(openedAt);
      await tab.close();
      await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close', exact: true }).click();
      await signOutWallet(page);
      await page.reload();
      await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
      await expect(root).toHaveClass(/dfx-wallet-opaque/);
      await expect(page.locator('[data-glass-filters]')).toHaveCount(0);
      if (session === 'password') await loginWithPassword(page);
      else await loginWallet(page);
      await settings.click();
      await openSettingsGroup(page, 'Display');
      await expect(off).toHaveAttribute('aria-pressed', 'true');
      await on.click();
      await expect(on).toHaveAttribute('aria-pressed', 'true');
      await expect(root).not.toHaveClass(/dfx-wallet-opaque/);
      await expect(page.locator('[data-glass-filters]')).toHaveCount(1);

      await page.emulateMedia({ contrast: 'more' });
      await expect(on).toHaveAttribute('aria-pressed', 'true');
      await expect(root).not.toHaveClass(/dfx-wallet-opaque/);
      await page.emulateMedia({ contrast: 'more', forcedColors: 'active' });
      await expect(off).toHaveAttribute('aria-pressed', 'true');
      await expect(off).toBeDisabled();
      await expect(root).toHaveClass(/dfx-wallet-opaque/);
      await expect(page.locator('[data-glass-filters]')).toHaveCount(0);
      await page.emulateMedia({ contrast: 'more', forcedColors: 'none' });
      await expect(on).toHaveAttribute('aria-pressed', 'true');
      await expect(on).toBeEnabled();
      await expect(root).not.toHaveClass(/dfx-wallet-opaque/);
      await expect(page.locator('[data-glass-filters]')).toHaveCount(1);
      await page.emulateMedia({ contrast: 'no-preference' });
    });

    it(`the desk opens the Bitcoin pages and the bank pages it offers (${session})`, async ({ page }) => {
      const glass = switchOn('walletGlassDesign');
      const network = glass ? 'lightning' : 'bitcoin';
      const path = `/wallet?network=${network}&source=desk`;
      if (!(await createDeskWallet(page, 'Actions wallet', path))) return;
      const expectBitcoinPage = async (action: 'receive' | 'send'): Promise<void> => {
        expect(new URL(page.url()).pathname).toBe(`/wallet/${action}`);
        const query = new URL(page.url()).searchParams;
        expect(query.get('network')).toBe(glass && action === 'send' ? null : 'bitcoin');
        expect(query.get('source')).toBe('desk');
      };
      const address = await openReceiveAddress(page);
      expect(address).toMatch(/^bcrt1q/);
      await expectBitcoinPage('receive');
      await backToDesk(page, 'Receive');
      expect(new URL(page.url()).searchParams.get('network')).toBe(network);
      const actions = page.getByRole('navigation', { name: 'Actions' });
      const send = actions.getByRole('button', { name: 'Send or sell' });
      if (glass) {
        await showActions(page, address);
      }
      await chooseDeskAction(page, 'Send');
      await expectBitcoinPage('send');
      await expect(walletPage(page, cameraTitle()).getByTestId('passkey-send-camera')).toBeVisible();
      await backToDesk(page, 'Send');
      if (!glass) return;

      const choice = deskChoice(page, 'Send');
      const sell = choice.getByRole('button', { name: /^Sell / });
      // Drop the sign-in connection without answering for the API.
      await page.route('**/v1/auth/signMessage*', (route) => route.abort('connectionfailed'));
      await send.click();
      await sell.click();
      const error = page.getByText('DFX could not be reached', { exact: true });
      await expect(error).toBeVisible({ timeout: 60_000 });
      await expectSellOrigin(page);
      await page.unroute('**/v1/auth/signMessage*');

      await expect(choice.getByRole('button', { name: /^Send to a contact/ })).toBeDisabled();
      await sell.click();
      await expect(error).not.toBeVisible();
      const ownPages = switchOn('walletTradePages');
      if (ownPages) {
        await expect(page).toHaveURL(/\/wallet\/sell(?:\?|$)/, { timeout: 60_000 });
        await walletPage(page, 'Sell').getByRole('button', { name: 'Back' }).click();
      } else {
        await expect(page).toHaveURL(/\/sell(?:\?|$)/, { timeout: 60_000 });
        await page.goBack();
      }
      // Back leads to the selection the sale was opened from, and from there to the desk.
      await leaveSellOrigin(page);
      await actions.getByRole('button', { name: 'Receive or buy' }).click();
      await deskChoice(page, 'Receive').getByRole('button', { name: /^Buy / }).click();
      await expectBuyOpen(page, ownPages);
    });

    it(`three Bitcoin payments show in the history, which the glass design folds behind one line (${session})`, async ({
      page,
    }) => {
      if (!(await createDeskWallet(page, 'History wallet'))) return;
      test.setTimeout(360_000);
      const address = await openReceiveAddress(page);
      await backToDesk(page, 'Receive');
      const history = page.getByRole('region', { name: 'History' });
      const amounts = history.locator('[data-testid="passkey-history-amount"]:visible');
      const payments = ['+0.001 BTC', '+0.002 BTC', '+0.003 BTC'];
      for (const [index, amount] of payments.entries()) {
        await payTo(address, (index + 1) * 100_000);
        await mineBlocks(1);
        await waitForChainTip(await blockCount());
        const confirmed = history.getByRole('button').filter({ hasText: amount, hasNotText: 'Unconfirmed' });
        await reloadUntilShown(page, confirmed);
      }

      const line = history.getByRole('button', { name: 'History', exact: true });
      const newestFirst = [...payments].reverse();
      await expect(amounts).toHaveText(newestFirst);
      await expect(history.getByRole('button', { name: /^Show (all|less|more)$/ })).toHaveCount(0);
      if (!switchOn('walletGlassDesign')) {
        await expect(line).toHaveCount(0);
        return;
      }
      // The one line folds the whole list away and shows all of it again.
      await expect(line).toHaveAttribute('aria-expanded', 'true');
      await line.click();
      await expect(line).toHaveAttribute('aria-expanded', 'false');
      await expect(amounts).toHaveCount(0);
      await line.click();
      await expect(amounts).toHaveText(newestFirst);

      // The way back from a transaction finds the history open, the way back from another page finds it closed.
      await history.getByRole('button').filter({ hasText: payments[0] }).click();
      await expect(page).toHaveURL(/\/wallet\/tx\//);
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expectDesk(page);
      await expect(line).toHaveAttribute('aria-expanded', 'true');
      await openReceiveAddress(page);
      await backToDesk(page, 'Receive');
      await expect(line).toHaveAttribute('aria-expanded', 'false');
      await expect(amounts).toHaveCount(0);
    });
  }

  test.describe('The installed wallet on a phone', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    test('a pull reloads the wallet only after the Send choice was left', async ({ page }) => {
      test.setTimeout(180_000);
      const glass = switchOn('walletGlassDesign');
      const refresh = switchOn('walletPullToRefresh');
      await emulateInstalledApp(page);
      await installPrfAuthenticator(page);
      await openWallet(page);
      await registerWallet(page, 'Pull wallet');

      const actions = page.getByRole('navigation', { name: 'Actions' });
      const choice = deskChoice(page, 'Send');
      const indicator = page.getByTestId('passkey-pull-indicator');
      const reload = page.getByTestId('passkey-reload');
      const scroll = page.locator('.dfx-wallet-scroll');
      if (!glass) {
        await actions.getByRole('button', { name: 'Send', exact: true }).click();
        await expect(walletPage(page, 'Send')).toBeVisible();
        await expect(choice).toHaveCount(0);
        return;
      }

      if (!refresh) {
        await expect(reload).toHaveCount(0);
        const pull = await pullDown(page);
        await expect(indicator).toHaveCount(0);
        await pull.evaluate((release) => release());
        await expect(indicator).toHaveCount(0);
        return;
      }

      await expect(reload).toBeEnabled();
      await expect(scroll).toHaveCSS('overscroll-behavior-y', 'contain');
      // The selection is a page, which a pull reloads nothing on. The empty wallet has no actions, so a link opens it.
      const accountRead = `POST /v1/wallet/bitcoin/${REGTEST}/account`;
      await page.evaluate(() => {
        window.history.pushState({}, '', '/wallet/send/choice');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await expect(choice).toBeVisible();
      const held = await pullDown(page);
      await expect(indicator).toHaveCount(0);
      await held.evaluate((release) => release());
      await expect(indicator).toHaveCount(0);
      await expect(choice).toBeVisible();
      await walletPage(page, 'Send').getByRole('button', { name: 'Back' }).click();
      await expect(choice).toHaveCount(0);
      await expect(reload).toBeEnabled();
      // Live updates can ask for the account too. Only a visitor's reload turns the button busy, even briefly.
      const busy = await reload.evaluateHandle((button) => {
        let seen = false;
        new MutationObserver(() => {
          if (button.getAttribute('aria-busy') === 'true') seen = true;
        }).observe(button, { attributes: true, attributeFilter: ['aria-busy'] });
        return () => seen;
      });

      await expect(scroll).toHaveCSS('overscroll-behavior-y', 'contain');
      const pull = await pullDown(page);
      await expect(indicator).toHaveAttribute('data-state', 'armed');
      const requests = recordWalletRequests(page);
      await pull.evaluate((release) => release());
      await expect.poll(() => busy.evaluate((seen) => seen())).toBe(true);
      await expect.poll(() => requests).toContain(accountRead);
      await expect(reload).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
      await expect(indicator).toHaveCount(0);
    });
  });

  it('a new wallet is registered with a PRF passkey and keeps its address after a new login', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E register wallet');

    // wallet-api stored the passkey the device holds and the address of the families it offers.
    const credentialId = await device.onlyCredentialId();
    const account = await waitFor(
      'wallet-api to store the passkey',
      () => walletAccountOfCredential(credentialId),
      (row) => row !== undefined,
    );
    expect(account?.revoked_at).toBeNull();
    const registered = await waitFor(
      'the wallet to register its Bitcoin address',
      () => registeredAddresses(account!.wallet_account_id),
      (rows) => typeof rows.bitcoin === 'string',
    );
    expect(registered.bitcoin).toMatch(/^bcrt1q/);

    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    // After "Use another passkey" a reload asks for the passkey. The same passkey opens the same wallet: the seed
    // comes from the passkey's PRF output, so the address is the same.
    await signOutWallet(page);
    await page.reload();
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await loginWallet(page);
    expect(await openReceiveAddress(page)).toBe(address);
    expect(await device.passkeys()).toHaveLength(1);
  });

  // The words of a wallet whose seed comes from the passkey are kept for a reload only under the session's reload secret
  // (CONTRIBUTING.md, "Reload of the DFX Web Wallet"). The case follows the app switch walletReload (the switch set the
  // harness builds with) and the feature sessionReloadSecret of the loc build's wallet-api (its GET /v1/wallet/config,
  // walletApiFeatureOn with LOC_WALLET_API_URL), both recorded on the case. While either is off, nothing of the words is
  // kept and a reload asks for the passkey again; while sessionReloadSecret is off and walletReload on, wallet-api
  // refuses the secret the app asks for (403). While both are on, the reload keeps the wallet without a passkey sign-in;
  // passkey-reload.spec.ts checks what is kept, on the DEV build.
  it('a reload keeps the wallet only with a reload secret from wallet-api; without one it asks for the passkey and keeps nothing of the words', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const reload = switchOn('walletReload');
    const secret = await walletApiFeatureOn('sessionReloadSecret', LOC_WALLET_API_URL);
    const refusals: number[] = [];
    page.on('response', (response) => {
      if (new URL(response.url()).pathname.endsWith('/v1/wallet/session/reload-secret'))
        refusals.push(response.status());
    });
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E reload without secret wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    if (reload && secret) {
      // Both on: wallet-api hands out the secret, and the reload of this tab keeps the wallet.
      await expect.poll(() => refusals, { timeout: 30_000 }).toEqual([200]);
      const signIns = countPasskeySignIns(page);
      await page.reload();
      await expectDesk(page);
      expect(signIns()).toBe(0);
      expect(await openReceiveAddress(page)).toBe(address);
      return;
    }
    // walletReload off: the app asks for no secret at all; on (with the feature off): wallet-api refuses it.
    if (reload) await expect.poll(() => refusals, { timeout: 30_000 }).toEqual([403]);
    else expect(refusals).toEqual([]);

    const kept = await page.evaluate(
      () =>
        new Promise<number>((resolve, reject) => {
          const open = indexedDB.open('dfx-wallet');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            if (db.objectStoreNames.length === 0) return resolve(0);
            const all = db.transaction(db.objectStoreNames[0], 'readonly').objectStore(db.objectStoreNames[0]).getAll();
            all.onerror = () => reject(all.error);
            all.onsuccess = () =>
              resolve(
                (all.result as unknown[])
                  .map((row) => (row as { value?: unknown }).value ?? row)
                  .filter((value) => typeof (value as { token?: unknown })?.token === 'string').length,
              );
          };
        }),
    );
    expect(kept).toBe(0);
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.wallet.reload.v1'))).toBeNull();

    await page.reload();
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
    await loginWallet(page);
    expect(await openReceiveAddress(page)).toBe(address);
  });

  // chooseDeskAction clicks again where the page did not open, so a lost first click would not show there.
  it('one click on Send and one on Receive open their page once the desk has settled', async ({ page }) => {
    test.setTimeout(240_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'Single click wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 50_000);
    const received = page.getByRole('region', { name: 'History' }).getByRole('button', { name: /Received Bitcoin/ });
    await reloadUntilShown(page, received);
    const actions = page.getByRole('navigation', { name: 'Actions' });
    await actions.getByRole('button', { name: /^Send( or sell)?$/ }).click();
    const send = walletPage(page, 'Send').or(sendPage(page)).first();
    await expect(send).toBeVisible();
    await send.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);
    await openHistory(page);
    await expect(received).toBeVisible();
    await actions.getByRole('button', { name: /^Receive( or buy)?$/ }).click();
    await expect(walletPage(page, 'Receive')).toBeVisible();
  });

  // The wallet is a product of its own (owner decision of 2026-12-10): neither the unlock form nor the open wallet
  // offers a link or a menu into the main app, and the logo of the wallet card stays in the wallet. The one way out of
  // the unlock form is its "Back to DFX" at the top left (no page the customer cannot get out of: a decision of
  // 2026-12-15 under the owner's mandate, reversible by the owner); the open wallet has none.
  test('the wallet shows no way into the main app, before and after the unlock', async ({ page }) => {
    test.setTimeout(180_000);
    // Every link of the page into the app (this origin or an app host, which the header builds links on) that
    // leaves /wallet.
    const mainAppLinks = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('a[href]'))
          .map((link) => new URL((link as HTMLAnchorElement).href, location.href))
          .filter(
            (url) =>
              (url.origin === location.origin ||
                /(^|[.-])app\.dfx\.swiss$|^localhost$|^127\.0\.0\.1$/.test(url.hostname)) &&
              !/^\/wallet(\/|$)/i.test(url.pathname),
          )
          .map((url) => url.href),
      );

    await installPrfAuthenticator(page);
    await openWallet(page);
    expect(await mainAppLinks()).toEqual([]);
    await expect(page.getByRole('button', { name: 'Open menu' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toBeVisible();
    // "Back to DFX" leaves the wallet for the root of the main app, which follows rootLoginRedirect: the login card at
    // /login, or with the switch off the start page (address / and its Buy tile).
    await page.getByRole('button', { name: 'Back to DFX', exact: true }).click();
    if (followSwitch('rootLoginRedirect')) {
      await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe('/login');
      await expect(page.getByText('Log in to DFX', { exact: true })).toBeVisible({ timeout: 30_000 });
    } else {
      await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe('/');
      await expect(page.locator('img[src*="/images/app/kaufen_"]')).toHaveCount(1, { timeout: 30_000 });
    }
    await expect(page.getByText(SIGN_IN)).toHaveCount(0);

    await openWallet(page);
    await registerWallet(page, 'E2E own product');
    expect(await mainAppLinks()).toEqual([]);
    await expect(page.getByRole('button', { name: 'Open menu' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back to DFX', exact: true })).toHaveCount(0);
    const logo = page.getByRole('link', { name: 'Wallet home' });
    await expect(logo).toHaveAttribute('href', '/wallet');
    await logo.click();
    await expect(page).toHaveURL(/\/wallet(\?|$)/);
    await expectDesk(page);
  });

  // Live updates follow the app switch walletLiveUpdates (fixtures/feature-switches.ts) and the feature liveUpdates of the
  // loc build's wallet-api (its GET /v1/wallet/config), both recorded on the case. While both are on, the open wallet
  // follows wallet-api's event stream, so a payment shows up without a page reload, unconfirmed while it is in the
  // mempool and confirmed once it is in a block. Without the stream the wallet would load every 60 seconds (its safety
  // poll); the case starts no such poll, so only the stream can bring the payment. While one of the two is off, the
  // wallet never asks for the stream (passkey-live.ts), and while wallet-api's feature is off, wallet-api refuses the
  // stream route itself (403 WalletFeatureDisabled); the payment still shows, unconfirmed and confirmed, once the
  // visitor reloads the data.
  it('a payment shows up live, without a page reload, first unconfirmed, then confirmed', async ({ page }) => {
    test.setTimeout(480_000);
    const appLive = switchOn('walletLiveUpdates');
    const apiLive = await walletApiFeatureOn('liveUpdates', LOC_WALLET_API_URL);
    if (appLive && apiLive) await withoutSafetyPoll(page);
    const streamRequests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.endsWith('/v1/wallet/events')) streamRequests.push(request.url());
    });
    await installPrfAuthenticator(page);
    await openWallet(page);
    if (!(appLive && apiLive)) {
      await registerWallet(page, 'E2E live wallet switched off');
      const offAddress = await openReceiveAddress(page);
      await backToDesk(page, 'Receive');
      if (!apiLive) await expectWalletApiRefuses('GET', '/v1/wallet/events', LOC_WALLET_API_URL);
      const offReceived = page
        .getByRole('region', { name: 'History' })
        .getByRole('button')
        .filter({ hasText: 'Received Bitcoin' })
        .filter({ hasText: '+0.0005 BTC' });
      await payTo(offAddress, 50_000);
      await reloadUntilShown(page, offReceived.filter({ hasText: 'Unconfirmed' }));
      await mineBlocks(1);
      await waitForChainTip(await blockCount());
      await reloadUntilShown(page, offReceived.filter({ hasNotText: 'Unconfirmed' }));
      expect(streamRequests).toEqual([]);
      return;
    }
    // The open wallet asks for the stream with the session token in the header, never in the URL.
    const stream = page.waitForRequest((request) => request.url().includes('/v1/wallet/events'), { timeout: 120_000 });
    await registerWallet(page, 'E2E live wallet');
    const request = await stream;
    expect(new URL(request.url()).pathname).toMatch(/\/v1\/wallet\/events$/);
    expect(new URL(request.url()).search).toBe('');
    expect(request.headers().authorization).toMatch(/^Bearer \S+$/);
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    let loads = 0;
    page.on('load', () => (loads += 1));
    const received = page
      .getByRole('region', { name: 'History' })
      .getByRole('button')
      .filter({ hasText: 'Received Bitcoin' })
      .filter({ hasText: '+0.0005 BTC' });

    const streams = streamRequests.length;
    await payTo(address, 50_000);
    // The first payment brings the history of a wallet that was empty; the visitor unfolds it, which asks for nothing.
    await expect(async () => {
      await openHistory(page);
      await expect(received.filter({ hasText: 'Unconfirmed' })).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 120_000 });
    await mineBlocks(1);
    await expect(received.filter({ hasNotText: 'Unconfirmed' })).toBeVisible({ timeout: 120_000 });

    expect(loads).toBe(0);
    // A stream opened again loads the data once by itself, so the open one must have brought both steps.
    expect(streamRequests, 'no stream opened again since the payment').toHaveLength(streams);
  });

  // The same event stream on Receive of the glass design (switch walletGlassDesign), whose open page shows the payment in
  // place of its code: neither a focus of the window nor a reload loads the account here.
  it('Receive shows a payment live on the open page, first on its way, then received', async ({ page }) => {
    test.setTimeout(480_000);
    const glass = switchOn('walletGlassDesign');
    const appLive = switchOn('walletLiveUpdates');
    const apiLive = await walletApiFeatureOn('liveUpdates', LOC_WALLET_API_URL);
    test.skip(!glass || !appLive || !apiLive, 'Receive shows a payment live in the glass design with live updates');
    await withoutSafetyPoll(page);
    let streams = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.endsWith('/v1/wallet/events')) streams += 1;
    });
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E live receive');
    await expectEmptyWalletLoaded(page);
    const address = await openReceiveAddress(page);
    let loads = 0;
    page.on('load', () => (loads += 1));
    const opened = streams;
    expect(opened, 'the wallet follows the event stream').toBeGreaterThan(0);

    await payTo(address, 30_000);
    await expectIncomingPayment(page, 'Payment on its way', 120_000);
    await expect(page.getByTestId('passkey-send-done-amount')).toHaveText('+0.0003 BTC');
    await mineBlocks(1);
    await expectIncomingPayment(page, 'Payment received', 120_000);
    expect(loads).toBe(0);
    // A stream opened again loads the data once by itself, so the open one must have brought both steps.
    expect(streams, 'no stream opened again since the payment').toBe(opened);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expectDesk(page);
  });

  // The history names no address, so Receive tells by the receive index of wallet-api which payment answers the request.
  it('Receive shows the note of a request with a payment to its address, and not with one to an earlier address', async ({
    page,
  }) => {
    test.setTimeout(480_000);
    const glass = followSwitch('walletGlassDesign');
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E receive note');
    if (!glass) {
      // Without the glass design Receive asks for no amount and keeps its address while a payment comes in.
      const only = await openReceiveAddress(page);
      await expect(walletPage(page, 'Receive').getByRole('button', { name: 'Set an amount' })).toHaveCount(0);
      await payTo(only, 100_000);
      await backToDesk(page, 'Receive');
      await reloadUntilShown(page, page.getByRole('region', { name: 'History' }).getByText('+0.001 BTC'));
      expect(await openReceiveAddress(page), 'wallet-api names the next address').not.toBe(only);
      await expect(page.getByTestId('passkey-send-done')).toHaveCount(0);
      return;
    }
    await expectEmptyWalletLoaded(page);
    const done = page.getByTestId('passkey-send-done');
    const amount = page.getByTestId('passkey-send-done-amount');
    const leave = async () => {
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await expectDesk(page);
    };
    const earlier = await openReceiveAddress(page);
    await payTo(earlier, 100_000);
    await expectIncomingAfterFocus(page, 'Payment on its way');
    await leave();

    const address = await openReceiveAddress(page);
    expect(address, 'wallet-api names the next address once the first one was paid').not.toBe(earlier);
    await askForAmount(page, '0.002', 'Earlier address');
    await payTo(earlier, 200_000);
    await expectIncomingAfterFocus(page, 'Payment on its way');
    await expect(amount).toHaveText('+0.002 BTC');
    await expect(done).not.toContainText('Earlier address');
    await leave();

    expect(await openReceiveAddress(page), 'a payment to an earlier address uses up no other one').toBe(address);
    await askForAmount(page, '0.003', 'This address');
    await payTo(address, 300_000);
    await expectIncomingAfterFocus(page, 'Payment on its way');
    await expect(amount).toHaveText('+0.003 BTC');
    await expect(done).toContainText('This address');
    await leave();
  });

  it('a payment to the receive address shows up, first unconfirmed, then confirmed', async ({ page }) => {
    // The failing price series waits for a run of the sync service's series jobs (every 10 minutes), and in another
    // run of this case on the same stack for one more before it; the three failures of the current price each wait
    // for a run of its price job (every 30 seconds).
    test.setTimeout(2_200_000);
    // The portfolio follows the features portfolioHistory and assetList of the loc build's wallet-api (its GET
    // /v1/wallet/config), recorded on the case; it has no app switch. assetList is read only while portfolioHistory is
    // on, since the app asks for the asset registry only then.
    const portfolio = await walletApiFeatureOn('portfolioHistory', LOC_WALLET_API_URL);
    const assetList = portfolio && (await walletApiFeatureOn('assetList', LOC_WALLET_API_URL));
    const requests = recordWalletRequests(page);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E receive wallet');
    const account = await waitFor(
      'wallet-api to store the passkey',
      async () => walletAccountOfCredential(await device.onlyCredentialId()),
      (row) => row !== undefined,
    );
    const accountId = account!.wallet_account_id;
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    // While portfolioHistory is on, the card's total and its chart come from the portfolio the sync service pre-computes
    // (job `portfolio`, at most every 30 seconds), and while assetList is on as well, so does the asset list; the history
    // list and the transaction page come from the account in every position. The desk reads the portfolio when the
    // wallet opens, on Reload data and through its live updates (on every wallet-api event, on each `ready` of the
    // stream, every 60 s while the stream is down, when the window gets the focus and when the tab becomes visible
    // again); the case reloads the data until the new state shows, so it does not depend on which of these brings it
    // first. While portfolioHistory is off, the desk shows no chart of the portfolio and no asset list, and asks wallet-api
    // for neither the portfolio nor the asset registry. It says that the assets are not available and names no amount of
    // the Bitcoin account. It shows that account's total with the earlier balance chart only where the account is the
    // whole asset, not while wallet-api offers Lightning or another test network (regtestAccountPartial). The case then
    // checks the history
    // and the transaction page and ends before the valuation in another currency and the failing price source, which only
    // the portfolio shows.
    const history = page.getByRole('region', { name: 'History' });
    const received = history
      .getByRole('button')
      .filter({ hasText: 'Received Bitcoin' })
      .filter({ hasText: '+0.001 BTC' });
    const assets = page.getByRole('region', { name: 'Your assets' });
    const assetRows = assets.getByTestId('passkey-asset-row');
    const btcRow = assetRows.filter({ hasText: '0.001 BTC' });
    const chart = (period: string, end: RegExp) =>
      page.getByRole('img', { name: new RegExp(`^Total balance over ${period}: from .+ to ${end.source}\\.$`) });
    // The total is valued at the price mock's BTC price: 100 000 sats at 72 514.31 CHF/BTC = 72.51 CHF, marked as
    // the test value of a regtest coin.
    const totalChf = page.getByRole('button', { name: /^Total balance 72 \.51 CHF Test value at the Bitcoin price$/ });
    const holdings = () =>
      walletDb(
        `SELECT asset_id, state, balance::text AS balance, value_chf FROM portfolio_holding WHERE wallet_account_id = $1`,
        [accountId],
      );
    // portfolioHistory off: no chart of the portfolio, no asset list, and no request for the portfolio or the asset
    // registry. The opened card says so and names no amount of the Bitcoin account. That account's total and the earlier
    // balance chart, which the opened card holds, show only where the account is the whole asset. The caller has waited
    // for the payment in the history, so the account has loaded.
    const expectNoPortfolio = async () => {
      const balanceChart = page.getByRole('img', { name: /^Balance over / });
      const partial = regtestAccountPartial(await walletApiConfig('loc'));
      if (partial) {
        await expect(page.getByRole('button', { name: /^Total balance Not available yet$/ })).toBeVisible();
      } else {
        await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance \d/ }));
      }
      await page.getByRole('button', { name: 'Show wallet' }).click();
      await expect(page.getByTestId('passkey-assets-error')).toHaveText('Assets not available');
      await expect(page.locator('#passkey-wallet-details')).not.toContainText('BTC');
      if (partial) await expect(balanceChart).toHaveCount(0);
      else await expect(balanceChart).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Hide wallet' }).click();
      await expect(page.getByRole('img', { name: /^Total balance over / })).toHaveCount(0);
      await expect(assets).toHaveCount(0);
      expect(
        requests.filter((request) => /\/v1\/wallet\/(portfolio|assets)(\/|$)/.test(request.replace(/^\w+ /, ''))),
      ).toEqual([]);
    };

    // Unconfirmed: the history row says so, and the portfolio counts the unconfirmed coins in the total, the chart
    // and, with the asset list, the asset row.
    const txid = await payTo(address, 100_000);
    await reloadUntilShown(page, received.filter({ hasText: 'Unconfirmed' }));
    if (portfolio) {
      // Until the next run of the job the portfolio of the new account says "Syncing…"; the visitor reloads the data.
      await reloadUntilShown(page, totalChf);
      await expect(received.filter({ hasText: 'Unconfirmed' })).toBeVisible();
      await expect(chart('1W', /CHF 72\.51/)).toBeVisible({ timeout: 30_000 });
      await expect(chart('1W', /CHF 72\.51/)).toHaveAttribute('data-state', 'synced');
      if (assetList) {
        await expect(assetRows).toHaveCount(1);
        await expect(btcRow.filter({ hasText: /CHF\s?72\.51/ })).toBeVisible();
        await expect(btcRow).toHaveAttribute('data-state', 'synced');
      } else {
        await expect(assets).toHaveCount(0);
      }
      await expect(page.getByTestId('passkey-portfolio-note')).toHaveCount(0);
      expect(await holdings()).toEqual([
        { asset_id: 'BitcoinRegtest:BTC', state: 'synced', balance: '100000', value_chf: 72.51 },
      ]);
    } else {
      await expectNoPortfolio();
    }

    // Its transaction page while it is unconfirmed: not yet in a block.
    await received.click();
    await expect(page).toHaveURL(historyRowUrl(await historyForm(), txid));
    await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible({ timeout: 30_000 });
    const facts = page.locator('dl');
    await expect(facts.getByText('Unconfirmed', { exact: true })).toBeVisible();
    // Its date; the glass design says so at its block height as well.
    await expect(facts.getByText('Not yet in a block', { exact: true })).toHaveCount(glassOn() ? 2 : 1);
    await expect(facts.getByText(txid, { exact: true })).toBeVisible();
    const txPage = page.url();
    await page.getByRole('button', { name: 'Back' }).click();
    await expectDesk(page);

    // Confirmed: one block later the history row, the portfolio and the transaction page say so.
    // Tests run one at a time (playwright.config.ts) and nothing else mines meanwhile: the payment's block is the tip.
    await mineBlocks(1);
    const height = await blockCount();
    await waitForChainTip(height);
    await reloadUntilShown(page, received.filter({ hasNotText: 'Unconfirmed' }));
    // The transaction page of the payment, opened from the history again: the same page, now confirmed in its block.
    const glass = glassOn();
    const expectConfirmedTxPage = async () => {
      await received.click();
      await expect(page).toHaveURL(txPage);
      await expect(page.getByRole('heading', { level: 1, name: 'Received Bitcoin' })).toBeVisible({ timeout: 30_000 });
      if (glass) {
        // The glass design has a row for the status and one for the confirmations.
        const value = (label: string) =>
          facts.getByText(label, { exact: true }).locator('xpath=following-sibling::dd[1]');
        await expect(value('Status')).toHaveText('Confirmed');
        await expect(value('Confirmations')).toHaveText('1');
      } else {
        await expect(facts.getByText(/^Confirmed \(1 confirmation\)$/)).toBeVisible();
      }
      await expect(facts.getByText('Not yet in a block', { exact: true })).toHaveCount(0);
      await expect(facts.getByText('+0.001 BTC', { exact: true })).toBeVisible();
      await expect(
        facts.getByText(glass ? height.toLocaleString('en') : String(height), { exact: true }),
      ).toBeVisible();
      await expect(facts.getByText(txid, { exact: true })).toBeVisible();
    };
    if (!portfolio) {
      await expectNoPortfolio();
      await expectConfirmedTxPage();
      return;
    }
    await expect(totalChf).toBeVisible();
    await expect(chart('1W', /CHF 72\.51/)).toBeVisible({ timeout: 30_000 });
    if (assetList) {
      await expect(assetRows).toHaveCount(1);
      await expect(btcRow.filter({ hasText: /CHF\s?72\.51/ })).toBeVisible();
    } else {
      await expect(assets).toHaveCount(0);
    }
    expect(await holdings()).toEqual([
      { asset_id: 'BitcoinRegtest:BTC', state: 'synced', balance: '100000', value_chf: 72.51 },
    ]);

    // The visitor switches the currency; wallet-api values the same balance in EUR: 77 810.20 EUR/BTC, in the card,
    // the chart and the asset row.
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Display');
    await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'EUR', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /^Total balance 77 \.81 €/ })).toBeVisible({ timeout: 30_000 });
    if (assetList) await expect(btcRow.filter({ hasText: /€\s?77\.81/ })).toBeVisible({ timeout: 30_000 });
    await expect(chart('1W', /€\s?77\.81/)).toBeVisible({ timeout: 30_000 });

    // The chart is the account's value history of the chosen period, valued with the price series the sync service
    // keeps per period, and ends at the total. The visitor picks 1D.
    const periods = page.getByRole('group', { name: 'Period' });
    await periods.getByRole('button', { name: '1D', exact: true }).click();
    await expect(periods.getByRole('button', { name: '1D', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(chart('1D', /€\s?77\.81/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: /^Total balance 77 \.81 €/ })).toBeVisible();

    // The price source fails in each known way (HTTP 500, a malformed answer, CoinGecko's rate limit) for the price
    // series: the sync service stores nothing and keeps the points it has, so a reload still values the wallet. It
    // asks for a series only while that lacks points, so each EUR series gets a gap first. All series jobs run
    // together, every 10 minutes; each gets another failure.
    const failingSeries = [
      { period: '1d', days: '1', mode: 'error', gap: ['14 hours', '10 hours'], kept: ['9 hours', '1 hour'] },
      { period: '1w', days: '7', mode: 'malformed', gap: ['4 days', '3 days'], kept: ['2 days', '6 hours'] },
      { period: '1m', days: '30', mode: 'rate-limited', gap: ['18 days', '12 days'], kept: ['10 days', '2 days'] },
    ] as const;
    // An error stays with a job until its next success: without one left over, the errors below are of this run.
    await Promise.all(failingSeries.map(({ period }) => waitForSyncJobSuccess(`price-history-${period}`, 660_000)));
    const now = new Date();
    const eurPoints = (period: string, [from, to]: readonly [string, string]): Promise<unknown[]> =>
      walletDb(
        `SELECT "time", price FROM price_point WHERE currency = 'eur' AND resolution = $1
           AND "time" BETWEEN $2::timestamptz - $3::interval AND $2::timestamptz - $4::interval ORDER BY "time"`,
        [period, now, from, to],
      );
    const keptBefore = await Promise.all(failingSeries.map(({ period, kept }) => eurPoints(period, kept)));
    for (const points of keptBefore) expect(points.length).toBeGreaterThan(0);
    const removed: Record<string, unknown>[] = [];
    try {
      await whilePriceSeries(Object.fromEntries(failingSeries.map(({ days, mode }) => [days, mode])), async () => {
        for (const { period, gap } of failingSeries) {
          const points = await walletDb(
            `DELETE FROM price_point WHERE currency = 'eur' AND resolution = $1
               AND "time" BETWEEN $2::timestamptz - $3::interval AND $2::timestamptz - $4::interval RETURNING *`,
            [period, now, ...gap],
          );
          removed.push(...points);
          expect(points.length).toBeGreaterThan(0);
        }
        const [error, malformed, rateLimited] = await Promise.all(
          failingSeries.map(({ period }) => waitForSyncJobError(`price-history-${period}`, null, 660_000)),
        );
        expect(error).toContain('eur: price-mock answered 500');
        expect(malformed).toContain('eur: ');
        expect(malformed).not.toContain('answered');
        expect(rateLimited).toContain('eur: price-mock answered 429');
        for (const [index, { period, gap, kept }] of failingSeries.entries()) {
          expect(await eurPoints(period, gap)).toEqual([]);
          expect(await eurPoints(period, kept)).toEqual(keptBefore[index]);
        }
        // The portfolio's chart of the period is valued with the kept points; a reload still draws it and the total.
        await reloadUntilShown(page, chart('1D', /€\s?77\.81/));
        await expect(page.getByRole('button', { name: /^Total balance 77 \.81 €/ })).toBeVisible();
      });
    } finally {
      // The next run of the jobs, up to 10 minutes away, would fill the gaps; another run of this case needs the
      // points at once.
      await walletDb(
        `INSERT INTO price_point SELECT * FROM json_populate_recordset(NULL::price_point, $1::json)
           ON CONFLICT DO NOTHING`,
        [JSON.stringify(removed)],
      );
    }

    // The same failures for the current price: wallet-api keeps what it stored, so a reload still values the wallet,
    // and its price route still answers the stored price.
    await whilePriceSource('error', async () => {
      let quoteError: string | null = null;
      for (const mode of ['error', 'malformed', 'rate-limited'] as const) {
        await setPriceMockMode(mode);
        quoteError = await waitForSyncJobError('price-quotes', quoteError);
        await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 77 \.81 €/ }));
        if (assetList) await expect(btcRow.filter({ hasText: /€\s?77\.81/ })).toBeVisible();
        const prices = await walletApiGet('/v1/wallet/prices');
        expect(prices.status).toBe(200);
        expect((prices.body as { bitcoin: { eur: number } }).bitcoin.eur).toBe(77810.2);
      }
    });

    await expectConfirmedTxPage();
  });

  it('a payment is prepared by wallet-api, signed on the device, sent by the sync service and confirmed', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E send wallet');
    const glass = followSwitch('walletGlassDesign');
    if (glass) await expectEmptyWalletLoaded(page);
    // The copies of the wallet say what was copied, visibly and to screen readers (DFXswiss/app#2111). The clipboard of
    // the page records what it was given, as the in-app browser test of Copy link does; also after the reloads below.
    const recordClipboard = () => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (window as unknown as { __copied?: string }).__copied = text;
          },
        },
      });
    };
    await page.addInitScript(recordClipboard);
    await page.evaluate(recordClipboard);
    const copiedText = () => page.evaluate(() => (window as unknown as { __copied?: string }).__copied);
    const address = await openReceiveAddress(page);
    const receive = walletPage(page, 'Receive');
    await receive.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(receive.getByTestId('passkey-receive-copy-status')).toHaveText('Address copied');
    await expect(receive.getByTestId('passkey-receive-copy-status')).toHaveAttribute('aria-live', 'polite');
    expect(await copiedText()).toBe(address);
    // A browser that refuses the copy: Receive says so and never claims Copied; the recording clipboard comes back.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      document.execCommand = () => false;
    });
    await receive.getByRole('button', { name: /^(Copy|Copied)$/ }).click();
    await expect(receive.getByTestId('passkey-receive-copy-status')).toHaveText('Clipboard is not available.');
    // The tile says it visibly; the sentence above is for screen readers (the receive page has no room for a line).
    await expect(receive.getByRole('button', { name: 'Not copied', exact: true })).toBeVisible();
    await page.evaluate(recordClipboard);
    if (glass) {
      // With an amount Receive hands over the standard payment link, and the payment shows while the page stays open:
      // on its way from the mempool, received once wallet-api saw its block.
      await askForAmount(page, '0.002', 'Stack run');
      await receive.getByRole('button', { name: /^(Copy|Copied|Not copied)$/ }).click();
      await expect.poll(copiedText).toBe(`bitcoin:${address}?amount=0.002&label=Stack%20run`);
      await payTo(address, 200_000);
      await expectIncomingAfterFocus(page, 'Payment on its way');
      await expect(page.getByTestId('passkey-send-done-amount')).toHaveText('+0.002 BTC');
      // wallet-api named the next receive address with this payment, so it answers the request and its note stands here.
      await expect(page.getByTestId('passkey-send-done')).toContainText('Stack run');
      await mineBlocks(1);
      await waitForChainTip(await blockCount());
      await expectIncomingAfterFocus(page, 'Payment received');
      await page.getByRole('button', { name: 'Done', exact: true }).click();
    } else {
      await backToDesk(page, 'Receive');
      await payTo(address, 200_000);
      await mineBlocks(1);
      await waitForChainTip(await blockCount());
    }
    // 200 000 sats at 72 514.31 CHF/BTC.
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 145 \.03 CHF/ }));
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    // The desk asked about the next receive addresses after the payment; prepare refuses them until synced.
    await waitForAccountSynced(account!.wallet_account_id);

    // The unit of the amount follows the app switch walletBtcAmount (fixtures/feature-switches.ts), recorded on the
    // case. While it is on, the visitor types the amount in BTC, its default unit, and the unit button converts it to
    // sats and back; while it is off, the amount is typed in sats, with no BTC field and no unit button. In both
    // positions the app sends wallet-api the exact whole sats (15 000), and the review and the result show the amount in
    // the unit the visitor typed.
    const btc = switchOn('walletBtcAmount');
    const shownAmount = btc ? '0.00015 BTC' : '15000 sats';
    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination, 'loc');
    if (btc) {
      await expect(amount.getByText('Available 0.002 BTC', { exact: true })).toBeVisible();
      await amount.getByLabel('Amount (BTC)').fill('0.00015');
      if (!glassOn()) {
        // The unit button converts the typed text exactly, to sats and back.
        await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
        await expect(amount.getByLabel('Amount (sats)')).toHaveValue('15000');
        await expect(amount.getByText('Available 200000 sats', { exact: true })).toBeVisible();
        // walletFiatAmount (an app switch of the same switch set): where wallet-api answers a price of one bitcoin, the
        // chip offers the currencies before BTC again; the way back gives the same sats.
        const chip = amount.locator('.passkey-amount-unit');
        for (let step = 0; step < 4 && !(await chip.getAttribute('aria-label'))?.startsWith('BTC,'); step += 1) {
          await chip.click();
        }
      } else if (switchOn('walletFiatAmount') && (await walletApiFeature('fiatValues'))) {
        // The glass design offers no sats but the display currency; the way back gives the same sats.
        await expect(await switchAmountUnit(amount, 'Amount (CHF)')).toHaveValue(fiatOf(15_000));
        await switchAmountUnit(amount, 'Amount (BTC)');
      }
      await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('0.00015');
    } else {
      await expect(amount.getByText('Available 200000 sats', { exact: true })).toBeVisible();
      await expect(amount.getByLabel('Amount (BTC)')).toHaveCount(0);
      await expect(amount.getByRole('button', { name: /, switch to / })).toHaveCount(0);
      await amount.getByLabel('Amount (sats)').fill('15000');
    }
    await sendContinue(amount).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
    await expect(review.getByText(shownAmount, { exact: true })).toBeVisible();
    await review.getByRole('button', { name: 'Confirm and send' }).click();

    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByRole('status')).toHaveText('Payment sent', { timeout: 60_000 });
    // The browser title names the same outcome as the page.
    await expect(page).toHaveTitle('Payment sent · DFX Web Wallet');
    await expect(done.getByText(shownAmount, { exact: true })).toBeVisible();
    await done.getByRole('button', { name: 'Copy transaction ID' }).click();
    await expect(done.getByTestId('passkey-send-copy-status')).toHaveText('Transaction ID copied');
    const copiedTxid = await copiedText();
    // A browser that refuses the copy: Payment sent says so.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      document.execCommand = () => false;
    });
    await done.getByRole('button', { name: 'Copy transaction ID' }).click();
    await expect(done.getByTestId('passkey-send-copy-status')).toHaveText('Clipboard is not available.');

    // wallet-api's outbox holds the transaction with exactly the sats of the typed BTC, the sync service broadcast it,
    // and the node has it, paying exactly those sats to the destination.
    const [sent] = await waitFor(
      'the payment to be broadcast',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toMatchObject({ amount: '15000', destination });
    // The copied transaction ID is the one wallet-api broadcast.
    expect(copiedTxid).toBe(sent.txid);
    expect(await mempoolTxids()).toContain(sent.txid);
    const mempoolTx = await bitcoinRpc<{ vout: { value: number; scriptPubKey: { address?: string } }[] }>(
      'getrawtransaction',
      [sent.txid, true],
    );
    const paid = mempoolTx.vout.filter((output) => output.scriptPubKey.address === destination);
    expect(paid.map((output) => Math.round(output.value * 100_000_000))).toEqual([15_000]);

    // The history shows the payment as one row with wallet-api's status of it (no list of outgoing payments), and its
    // page shows it unconfirmed.
    await done.getByRole('button', { name: 'Done' }).click();
    await expectDesk(page);
    await expect(page.getByTestId('passkey-outgoing')).toHaveCount(0);
    const history = page.getByRole('region', { name: 'History' });
    const pending = history.getByRole('button').filter({ hasText: 'Sent, waiting for confirmation' });
    await reloadUntilShown(page, pending);
    await expect(pending).toHaveCount(1);
    // The amount alone, or with the network fee once the sync service has seen the payment in the mempool.
    const { fees } = await bitcoinRpc<{ fees: { base: number } }>('getmempoolentry', [sent.txid]);
    const withFee = String((15_000 + Math.round(fees.base * 100_000_000)) / 100_000_000);
    await expect(pending).toContainText(new RegExp(`-(0\\.00015|${withFee.replace('.', '\\.')}) BTC`));
    // Once the sync service has seen the broadcast payment in the mempool, it is also in the chain history, unconfirmed:
    // the row stays one row, and the transaction page, which reads the history first, opens that entry.
    await expect(async () => {
      await pending.click();
      try {
        await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin' })).toBeVisible({ timeout: 10_000 });
      } catch (error) {
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        await expectDesk(page);
        throw error;
      }
    }).toPass({ timeout: 120_000 });
    // With opaque links the address names no txid; the page does in either form.
    const form = await historyForm();
    await expect(page).toHaveURL(paymentPageUrl(form, sent.txid));
    await expect(page.getByText(sent.txid, { exact: true })).toBeVisible();
    await expect(page.getByText('Unconfirmed', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);

    await mineBlocks(1);
    await waitFor(
      'the payment to be confirmed',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'confirmed',
    );
    expect(await receivedSats(destination, 1)).toBe(15_000);

    // Confirmed, the payment's row names no sending state any more, and its page says it is confirmed.
    const confirmed = history
      .getByRole('button')
      .filter({ hasText: 'Sent Bitcoin' })
      .filter({ hasNotText: 'Unconfirmed' })
      .filter({ hasNotText: 'Sent, waiting for confirmation' });
    await reloadUntilShown(page, confirmed);
    await expect(pending).toHaveCount(0);
    await confirmed.click();
    await expect(page).toHaveURL(historyRowUrl(form, sent.txid));
    await expect(page.getByRole('heading', { level: 1, name: 'Sent Bitcoin' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(sent.txid, { exact: true })).toBeVisible();
    await expect(page.getByText(/^Confirmed/).first()).toBeVisible();
  });

  it('which amount can be paid: more than the balance, an amount without room for the fee and 0 are refused', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E insufficient wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 50_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount());
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 36 \.26 CHF/ }));
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    // With the switch walletFiatAmount (test switch set) the amount step refuses more than the balance on the device
    // (#2003): its sentence shows, Continue stays disabled and nothing goes to wallet-api. Without the switch the send
    // panel does not compare the amount with the balance. Either way wallet-api decides what the balance cannot pay with
    // the fee: it refuses the payment (InsufficientFunds), and «Check the payment» shows its sentence for the visitor;
    // the code never shows and nothing can be confirmed.
    // (The wallet's sell page checks the amount against the balance without the fee, a declared deviation of app#2017;
    // see "a sell above the wallet balance" below.)
    // In sats, after the unit button of walletBtcAmount; the BTC text the button converts is exact. The glass design
    // offers no sats: the same amounts in BTC there.
    const glass = glassOn();
    const [tooMuch, noRoomForFee, payable] = glass ? ['0.009', '0.0004999', '0.0003'] : ['900000', '49990', '30000'];
    const amount = await openSendAmount(page, await receiverAddress(), 'loc');
    const entry = amount.getByLabel(glass ? 'Amount (BTC)' : 'Amount (sats)');
    const note = amount.getByTestId('passkey-send-amount-note');
    await amount.getByLabel('Amount (BTC)').fill('0.009');
    if (!glass) await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
    await expect(entry).toHaveValue(tooMuch);
    // The amount the visitor asks wallet-api for, which Change amount keeps below.
    let requested = tooMuch;
    if (followSwitch('walletFiatAmount')) {
      const overBalance = glass ? note : amount.getByTestId('passkey-amount-over-balance');
      await expect(overBalance).toHaveText(
        glass
          ? "You don't have that much available"
          : 'Your balance is not enough for this (including the network fee).',
      );
      await expect(sendContinue(amount)).toBeDisabled();
      // 49 990 of the 50 000 sats: within the balance, so the device lets it through, but no fee fits beside it.
      await entry.fill(noRoomForFee);
      // The note of the glass design keeps its place without a text.
      if (glass) await expect(overBalance).toHaveText('');
      else await expect(overBalance).toHaveCount(0);
      requested = noRoomForFee;
    }
    await sendContinue(amount).click();
    const refused = page.getByTestId('passkey-send-review-error');
    await expect(refused).toContainText('The payment could not be prepared', { timeout: 30_000 });
    await expect(refused).toContainText('Your balance is not enough for this amount and the network fee.');
    await expect(refused).not.toContainText('InsufficientFunds');
    await expect(page.getByRole('button', { name: 'Confirm and send' })).toHaveCount(0);
    // wallet-api calls the refusal final, so the page offers no Try again.
    const refusedReview = page.getByTestId('passkey-send-review');
    await expect(refusedReview.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    // The screen is no dead end (DFXswiss/app#2110): the fee choice with wallet-api's rates and Change amount stay, and
    // the hint says so. Another fee is prepared by wallet-api again on the same screen; it refuses this amount as well.
    await expect(refused).toContainText('Nothing was sent. Choose another network fee below or change the amount.');
    const fees = refusedReview.getByRole('group', { name: 'Network fee' });
    await expect(fees).toBeEnabled();
    await expect(fees.getByRole('button', { name: /^Fast/ })).toContainText('sat/vB');
    const otherFee = fees.getByRole('button', { name: /^(Fast|Normal)/ }).and(fees.locator('[aria-pressed="false"]'));
    await otherFee.first().click();
    await expect(fees).toBeEnabled({ timeout: 30_000 });
    await expect(refused).toContainText('Your balance is not enough for this amount and the network fee.');
    // Change amount leads to the amount step with the amount kept; an amount the balance pays is prepared by
    // wallet-api and can be confirmed.
    await refusedReview.getByRole('button', { name: 'Change amount' }).click();
    await expect(entry).toHaveValue(requested);
    await entry.fill(payable);
    await sendContinue(amount).click();
    await expect(page.getByRole('button', { name: 'Confirm and send' })).toBeEnabled({ timeout: 30_000 });
    await expect(refusedReview.getByText(`${payable} ${glass ? 'BTC' : 'sats'}`, { exact: true })).toBeVisible();

    // An amount of 0 is below the dust limit of the P2WPKH receiver (294 sats): the app refuses it at the amount field
    // and nothing goes to wallet-api.
    await backToAmount(page, refusedReview);
    await expect(amount).toBeVisible();
    await entry.fill('0');
    if (glass) {
      // 0 is no amount yet in the glass design; an amount above it and below the limit gets the sentence.
      await expect(note).toHaveText('Enter an amount');
      await expect(sendContinue(amount)).toBeDisabled();
      await entry.fill('0.00000293');
      await expect(note).toHaveText('This amount is too small to send. The minimum is 0.00000294 BTC.');
    } else {
      await expect(amount.getByTestId('passkey-send-dust')).toHaveText(
        'This amount is too small to send. The minimum is 294 sats.',
      );
    }
    await expect(sendContinue(amount)).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Confirm and send' })).toHaveCount(0);

    expect(await outgoingTransactions(account!.wallet_account_id)).toEqual([]);
  });

  it('a payment whose submission got no answer is submitted again, the same one, with Try again', async ({ page }) => {
    test.setTimeout(300_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E resubmit wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 200_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount());
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 145 \.03 CHF/ }));
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    const destination = await receiverAddress();
    const amount = await openSendAmount(page, destination, 'loc');
    await amount.getByLabel('Amount (BTC)').fill('0.00015');
    await sendContinue(amount).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });

    // The payment is prepared and, while the harness's wallet-api has transactionPasskeyConfirmation on, confirmed with
    // the passkey; wallet-api goes away the moment the signed payment is submitted. front-api answers
    // 503, so nobody can tell whether it was sent: the page says so and offers to submit this same payment again.
    const confirmations = countPaymentConfirmations(page);
    await whileSubmitUnreachable(page, async () => {
      await review.getByRole('button', { name: 'Confirm and send' }).click();
      const failed = page.getByTestId('passkey-send-confirmed-error');
      await expect(failed).toContainText('The payment may have been sent.', { timeout: 90_000 });
      await expect(failed).toContainText('Try again submits this same payment again.');
    });
    expect(await outgoingTransactions(account!.wallet_account_id)).toEqual([]);

    // wallet-api is back: Try again submits the signed payment again, never a new one, and asks the passkey no second
    // time (the confirmation of the payment goes with it again).
    await review.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByTestId('passkey-send-done').getByRole('status')).toHaveText('Payment sent', {
      timeout: 60_000,
    });
    const sent = await waitFor(
      'the payment to be broadcast',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ amount: '15000', destination });
    expect(await mempoolTxids()).toContain(sent[0].txid);
    expect(confirmations()).toBe((await walletApiFeature('transactionPasskeyConfirmation')) ? 1 : 0);
  });

  it('a payment whose coins were spent elsewhere is refused by the Bitcoin network, after signing and later', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E double spend wallet');
    const mnemonic = await recoveryWords(page);
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 200_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount());
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 145 \.03 CHF/ }));
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    const amount = await openSendAmount(page, await receiverAddress(), 'loc');
    await amount.getByLabel('Amount (BTC)').fill('0.00015');
    await sendContinue(amount).click();
    const review = page.getByTestId('passkey-send-review');
    await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });

    // wallet-api prepared the payment from the wallet's coin. Before the visitor confirms, the same coin is spent
    // elsewhere with the wallet's own key (from its recovery words) and the spend is mined.
    await spendAccountElsewhere(regtestAccountTprv(mnemonic), await receiverAddress());
    await mineBlocks(1);
    await waitForChainTip(await blockCount());

    // wallet-api takes the signed payment; the node refuses it (its coin is spent). wallet-api says so in its answer to
    // the submit (BroadcastRejected, final) or, when it answered before the node did, in the payment's row, which the
    // page follows. Neither proves that no attempt before it reached the network, so either way the page names the
    // outcome as open and offers no new payment and no Try again.
    await review.getByRole('button', { name: 'Confirm and send' }).click();
    const done = page.getByTestId('passkey-send-done');
    await expect(done.getByText('Payment sent, outcome open', { exact: true })).toBeVisible({ timeout: 90_000 });
    // The browser title follows the page: it does not call an open outcome a sent payment.
    await expect(page).toHaveTitle('Payment sent, outcome open · DFX Web Wallet');
    await expect(done.getByRole('alert')).toContainText('please do not pay again');
    await expect(page.getByText(/Nothing left your wallet|BroadcastRejected/)).toHaveCount(0);
    await expect(page.getByTestId('passkey-send-confirmed-error')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    const [rejected] = await waitFor(
      'the payment to be rejected',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'rejected',
    );

    // The history and the payment's page name the same open outcome. The chain view does not hold the payment, so its
    // page comes from wallet-api's outbox, with the time it was made.
    await done.getByRole('button', { name: 'Done' }).click();
    await expectDesk(page);
    const openRow = page
      .getByRole('region', { name: 'History' })
      .getByRole('button')
      .filter({ hasText: 'Payment sent, outcome open' });
    await reloadUntilShown(page, openRow);
    await openRow.click();
    await expect(page).toHaveURL(paymentPageUrl(await historyForm(), rejected.txid));
    await expect(page.getByRole('heading', { level: 1, name: 'Payment sent, outcome open' })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(rejected.txid, { exact: true })).toBeVisible();
    await expect(page.getByTestId('passkey-tx-open')).toContainText('please do not pay again');
  });

  it('Receive shows no address while wallet-api has not named the receive index', async ({ page }) => {
    test.setTimeout(300_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E receive index wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    // The wallet's own account request, as the desk sends it on a reload of the data.
    const accountRequest = page.waitForRequest(
      (request) =>
        request.method() === 'POST' && /\/v1\/wallet\/bitcoin\/[^/]+\/account$/.test(new URL(request.url()).pathname),
      { timeout: 30_000 },
    );
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Reload data' }).click();
    const sample = await accountRequest;
    await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');

    // A reload of the tab follows the app switch walletReload and the feature sessionReloadSecret of the loc build's
    // wallet-api (both recorded on the case, as reloadPrfWallet below does): while both are on, the reload keeps the
    // wallet without a passkey sign-in; while one is off, it shows the login form. In both positions the token of the
    // sample stays valid on wallet-api for the requests below. Then the account uses up wallet-api's budget of account
    // requests (60 a minute per account): wallet-api answers 429 AccountRateLimited, and the next opening of the wallet
    // (a reload that keeps it, or the login) gets no account answer and so no receive index. The device guesses no
    // address.
    const kept = switchOn('walletReload') && (await walletApiFeatureOn('sessionReloadSecret', LOC_WALLET_API_URL));
    const signIns = countPasskeySignIns(page);
    await page.reload();
    if (kept) {
      await expectDesk(page);
      await expect(page.getByText(SIGN_IN)).toHaveCount(0);
    } else {
      await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    }
    const headers = await sample.allHeaders();
    let status = 0;
    for (let attempt = 0; attempt < 80 && status !== 429; attempt++) {
      const answer = await page.request.post(sample.url(), {
        headers: { authorization: headers.authorization, 'content-type': 'application/json' },
        data: sample.postData() ?? '',
      });
      status = answer.status();
    }
    expect(status).toBe(429);
    // The home shows wallet-api's sentence for the refusal, never its code. The toast lasts four seconds, so the
    // expectation runs from before the opening on: a second reload where the reload keeps the wallet (still without a
    // passkey sign-in), the login otherwise.
    const refusalShown = expect(
      page.getByText('Your wallet was refreshed too often. Please try again in a minute.').first(),
    ).toBeVisible({ timeout: 30_000 });
    if (kept) {
      await page.reload();
      await expectDesk(page);
      expect(signIns()).toBe(0);
    } else {
      await loginWallet(page);
    }
    await refusalShown;
    await expect(page.getByText('AccountRateLimited')).toHaveCount(0);
    // Reload data while wallet-api still refuses: the settings show the same sentence, never the code.
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Reload data' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const alert = settings.getByRole('alert');
    await expect(alert).toHaveText('Your wallet was refreshed too often. Please try again in a minute.', {
      timeout: 30_000,
    });
    // The sentence sits at the top of the sheet, far above Reload data: the sheet scrolls it into view, so the visitor
    // sees it (#1899); a sentence that is only in the page would pass toHaveText out of view.
    await expect(alert).toBeInViewport();
    await expect(settings).not.toContainText('AccountRateLimited');
    await page.keyboard.press('Escape');
    await chooseDeskAction(page, 'Receive');
    const receive = walletPage(page, 'Receive');
    await expect(
      page.getByText('The receive address is not known yet. Please try again in a few seconds.'),
    ).toBeVisible({ timeout: 30_000 });
    await expect(receive.getByTestId('passkey-receive-address')).toHaveCount(0);

    // A minute later wallet-api answers again, and a reload of the data shows the address it names: the same one.
    await backToDesk(page, 'Receive');
    await page.waitForTimeout(61_000);
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    expect(await openReceiveAddress(page)).toBe(address);
  });

  // M-14: an address of another Bitcoin network is refused where it is entered, with the sentence wallet-api uses for
  // DestinationWrongNetwork; the amount step does not open, and nothing is prepared or sent. wallet-api's own refusal
  // stays behind it as the last safety net.
  it('an address of another Bitcoin network is refused with its own sentence', async ({ page }) => {
    test.setTimeout(240_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E network wallet');
    const account = await walletAccountOfCredential(await device.onlyCredentialId());

    // A mainnet address (BIP-173 test vector) on the regtest wallet, bare and as a BIP21 URI.
    await chooseDeskAction(page, 'Send');
    const { dialog, field } = await openManualRecipient(page, 'loc');
    for (const entered of [
      'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
      'bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.0001',
    ]) {
      await field.fill(entered);
      // The form of the glass design checks a text that is no whole address of this network with Enter.
      if (glassOn()) await field.press('Enter');
      await expect(
        dialog.getByTestId(glassOn() ? 'passkey-send-address-note' : 'passkey-send-address-error'),
      ).toHaveText('This address belongs to another Bitcoin network.');
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(sendContinue(dialog)).toBeDisabled();
    }
    // The glass design has the amount on the same form: there no recipient was taken over.
    await expect(page.getByTestId(glassOn() ? 'passkey-send-recipient' : 'passkey-send-amount')).toHaveCount(0);
    await expect(page.getByText(/DestinationWrongNetwork|statusCode/)).toHaveCount(0);

    expect(await outgoingTransactions(account!.wallet_account_id)).toEqual([]);
  });

  // A BIP21 URI entered as the recipient (app#2013): the amount step shows only its bare address and takes its amount;
  // the owner's example amount of 0.000001 BTC (100 sats) is below the 294-sat dust limit of a P2WPKH receiver and is
  // refused at the amount field; with a larger amount, wallet-api prepares the payment to the bare address.
  it('a BIP21 URI pays its bare address, takes its amount and refuses dust at the amount field', async ({ page }) => {
    test.setTimeout(240_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E BIP21 wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payTo(address, 50_000);
    await mineBlocks(1);
    await waitForChainTip(await blockCount());
    await reloadUntilShown(page, page.getByRole('button', { name: /^Total balance 36 \.26 CHF/ }));
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    const destination = await receiverAddress();
    const glass = glassOn();
    const amount = await openSendAmount(page, `bitcoin:${destination}?amount=0.000001&label=E2E%20shop`, 'loc');
    const expectRecipient = async () => {
      if (glass) {
        await expect(amount.getByTestId('passkey-send-recipient')).toHaveAttribute('aria-label', destination);
        return;
      }
      const shown = `${destination.slice(0, 10)}…${destination.slice(-8)}`;
      await expect(amount.getByText(shown, { exact: true })).toBeVisible();
    };
    const dust = amount.getByTestId(glass ? 'passkey-send-amount-note' : 'passkey-send-dust');
    await expectRecipient();
    await expect(amount.getByText(/bitcoin:/)).toHaveCount(0);
    await expect(amount.getByLabel('Amount (BTC)')).toHaveValue('0.000001');
    await expect(dust).toHaveText('This amount is too small to send. The minimum is 0.00000294 BTC.');
    await expect(sendContinue(amount)).toBeDisabled();
    // The glass design offers no sats.
    if (!glass) {
      await amount.getByRole('button', { name: 'BTC, switch to sats' }).click();
      await expect(amount.getByLabel('Amount (sats)')).toHaveValue('100');
      await expect(dust).toHaveText('This amount is too small to send. The minimum is 294 sats.');
      await expect(sendContinue(amount)).toBeDisabled();
    }

    // The same receiver as a URI without an amount, in the capitals of a QR code: the amount the user types is sent.
    await amount.getByRole('button', { name: 'Change', exact: true }).click();
    const uri = `BITCOIN:${destination.toUpperCase()}`;
    if (glass) {
      // The field comes back on the same form, which takes a payment link over with Enter.
      const field = amount.getByTestId('passkey-send-to').getByRole('textbox');
      await field.fill(uri);
      await field.press('Enter');
    } else {
      const { dialog, field } = await openManualRecipient(page, 'loc');
      await field.fill(uri);
      await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
    }
    await expectRecipient();
    await amount.getByLabel(glass ? 'Amount (BTC)' : 'Amount (sats)').fill(glass ? '0.00015' : '15000');
    if (glass) await expect(dust).toHaveText('');
    else await expect(dust).toHaveCount(0);
    await sendContinue(amount).click();

    const review = page.getByTestId('passkey-send-review');
    await expect(page.getByRole('heading', { level: 1, name: 'Check the payment' })).toBeVisible({ timeout: 30_000 });
    await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeEnabled({ timeout: 30_000 });
    await expect(review.getByLabel(destination)).toBeVisible();
    await expect(page.getByText('The payment could not be prepared', { exact: true })).toHaveCount(0);
    await expect(page.getByText('This is not a valid Bitcoin address.', { exact: true })).toHaveCount(0);
  });

  test('login while wallet-api is unreachable shows an error and works once it is back', async ({ page }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E outage wallet');
    await signOutWallet(page);
    await page.reload();
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });

    // The login's first request to wallet-api (authenticate/begin) meets front-api's 503 for an unreachable
    // wallet-api: M-14 names the unreachable wallet service, never the raw answer.
    await whileWalletApiUnreachable(async () => {
      await page.getByRole('button', { name: 'Log in' }).click();
      await expect(page.getByRole('alert')).toHaveText(
        'The wallet service cannot be reached right now. Your bitcoin is safe. Check your connection and try again in a moment.',
        { timeout: 30_000 },
      );
      await expect(page.getByText(/50[23]|Bad Gateway|Service Unavailable/)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
      // No way to the recovery words on /wallet (owner decision 2026-12-11), also without an answer from wallet-api.
      await expect(page.getByText(/Emergency|recovery words|not reachable/i)).toHaveCount(0);
      // The app switch walletCreateOnError (fixtures/feature-switches.ts), followed and recorded: while it is on, the
      // error card offers a new wallet, the welcome step of the entry screen, and Back returns to the error card with
      // its sentence; while it is off, the card offers only Try again and nothing on it opens the welcome step.
      const create = page.getByRole('button', { name: 'Create a new wallet' });
      if (switchOn('walletCreateOnError')) {
        await create.click();
        await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
        await page.getByRole('button', { name: 'Back' }).click();
        await expect(page.getByRole('alert')).toHaveText(
          'The wallet service cannot be reached right now. Your bitcoin is safe. Check your connection and try again in a moment.',
        );
      } else {
        await expect(create).toHaveCount(0);
        await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toHaveCount(0);
      }
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    });

    // wallet-api is back: Try again runs the login again, and the same passkey opens the wallet.
    await page.getByRole('button', { name: 'Try again' }).click();
    await expectDesk(page);
  });

  test('the error card of a failed login creates a new wallet once wallet-api is back', async ({ page }) => {
    test.setTimeout(180_000);
    // The visitor the button is for: a device without a passkey of this wallet. A device that already holds one cannot
    // create a second here, because @dfx.swiss/wallet's register() puts every passkey this browser knows into
    // excludeCredentials (the authenticator then answers "already registered").
    // The button follows the app switch walletCreateOnError (fixtures/feature-switches.ts), recorded on the case: while
    // it is off, the error card offers only Try again, nothing on it opens the welcome step, and no passkey is created.
    const createOnError = switchOn('walletCreateOnError');
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    expect(await device.passkeys()).toHaveLength(0);

    await whileWalletApiUnreachable(async () => {
      await page.getByRole('button', { name: 'Log in' }).click();
      await expect(page.getByRole('alert')).toHaveText(
        'The wallet service cannot be reached right now. Your bitcoin is safe. Check your connection and try again in a moment.',
        { timeout: 30_000 },
      );
    });
    if (!createOnError) {
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Create a new wallet' })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toHaveCount(0);
      expect(await device.passkeys()).toHaveLength(0);
      return;
    }

    // The welcome step of the entry screen: the name the visitor gives becomes a new passkey and a new account of the
    // harness's wallet-api, and the desk opens.
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
    await page.getByLabel(WALLET_NAME).fill('E2E wallet from the error card');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expectDesk(page);
    expect(await device.passkeys()).toHaveLength(1);
  });

  test('settings: the passkey status and a diagnostic come from wallet-api', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E settings wallet');
    const account = await walletAccountOfCredential(await device.onlyCredentialId());

    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Check passkey status' }).click();
    await expect(page.getByText('Passkeys on this account: 1.')).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: 'Record a diagnostic' }).click();
    await expect(page.getByText('Diagnostic recorded.')).toBeVisible({ timeout: 30_000 });
    const diagnostics = await walletDb<{ n: number }>(
      `SELECT count(*)::int AS n FROM passkey_diagnostic WHERE wallet_account_id = $1`,
      [account!.wallet_account_id],
    );
    expect(diagnostics[0].n).toBe(1);
  });

  // Export and the danger zone start closed on every opening of the sheet; Help does so while the switch
  // walletSettingsGroups is on and is an open group while it is off (passkey-settings-sheet.tsx). The Support row is
  // Contact support while walletSupport is on; without it walletSettingsGroups alone decides whether the DFX FAQ is linked.
  test('settings: the groups start closed and the support row follows its switches', async ({ page }) => {
    test.setTimeout(180_000);
    const grouped = followSwitch('walletSettingsGroups');
    const ownSupport = followSwitch('walletSupport');
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E settings groups wallet');

    await page.getByRole('button', { name: 'Settings' }).click();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await expect(sheet).toBeVisible({ timeout: 30_000 });
    const help = sheet.getByRole('button', { name: 'Help', exact: true });
    const reload = sheet.getByRole('button', { name: 'Reload data' });
    const closedGroups = grouped ? ['Help', 'Export', 'Danger zone'] : ['Export', 'Danger zone'];
    for (const group of closedGroups) {
      await expect(sheet.getByRole('button', { name: group, exact: true })).toHaveAttribute('aria-expanded', 'false');
    }
    await expect(sheet.getByRole('button', { name: wordsEntry() })).toHaveCount(0);
    if (grouped) {
      await expect(reload).toHaveCount(0);
      await help.click();
      await expect(help).toHaveAttribute('aria-expanded', 'true');
    } else {
      await expect(sheet.getByRole('heading', { name: 'Help', exact: true })).toBeVisible();
      await expect(help).toHaveCount(0);
    }
    await expect(reload).toBeVisible();

    const contact = sheet.getByRole('button', { name: /^Contact support/ });
    const faq = sheet.getByRole('link', { name: /^Support for your questions/ });
    await expect(contact).toHaveCount(ownSupport ? 1 : 0);
    await expect(faq).toHaveCount(!ownSupport && grouped ? 1 : 0);
    if (!ownSupport && grouped) {
      await expect(faq).toHaveAttribute('target', '_blank');
      await expect(faq).toHaveAttribute('href', /docs\.dfx\.swiss/);
    }

    // The sheet mounts anew on every opening: a group opened before is closed again.
    const reopened = grouped ? help : sheet.getByRole('button', { name: 'Export', exact: true });
    if (!grouped) await reopened.click();
    await expect(reopened).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(reopened).toHaveAttribute('aria-expanded', 'false');
  });

  // M-14: a failure whose code has no sentence of its own shows the general sentence, never the code; the next
  // diagnostic sends that code once as a failure record of its own.
  test('a failure without a sentence of its own shows the general sentence and its code goes to the next diagnostic', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E failure record wallet');
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');

    // For a moment wallet-api cannot store a diagnostic: a constraint that every new row breaks makes its insert fail,
    // and wallet-api answers 500 InternalServerError, a code without a sentence of its own.
    await walletDb(`ALTER TABLE passkey_diagnostic ADD CONSTRAINT e2e_refuse_diagnostic CHECK (false) NOT VALID`);
    try {
      await page.getByRole('button', { name: 'Record a diagnostic' }).click();
      await expect(
        page.getByText('Something went wrong. Your bitcoin is safe. Please try again.', { exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(/InternalServerError|statusCode/)).toHaveCount(0);
    } finally {
      await walletDb(`ALTER TABLE passkey_diagnostic DROP CONSTRAINT IF EXISTS e2e_refuse_diagnostic`);
    }

    // wallet-api stores again: the diagnostic and, once, the failure record with the code.
    await page.getByRole('button', { name: 'Record a diagnostic' }).click();
    await expect(page.getByText('Diagnostic recorded.')).toBeVisible({ timeout: 30_000 });
    const failures = await walletDb<{ stage: string; outcome: string; error_name: string }>(
      `SELECT payload->>'stage' AS stage, payload->>'outcome' AS outcome, payload->>'errorName' AS error_name
         FROM passkey_diagnostic WHERE wallet_account_id = $1 AND payload->>'stage' = 'Error'`,
      [account!.wallet_account_id],
    );
    expect(failures).toEqual([{ stage: 'Error', outcome: 'Failure', error_name: 'InternalServerError' }]);
    const all = await walletDb<{ n: number }>(
      `SELECT count(*)::int AS n FROM passkey_diagnostic WHERE wallet_account_id = $1`,
      [account!.wallet_account_id],
    );
    expect(all[0].n).toBe(2);

    // Sent once: the next diagnostic carries no failure record.
    await page.getByRole('button', { name: 'Record a diagnostic' }).click();
    await expect
      .poll(
        async () =>
          (
            await walletDb<{ n: number }>(
              `SELECT count(*)::int AS n FROM passkey_diagnostic WHERE wallet_account_id = $1`,
              [account!.wallet_account_id],
            )
          )[0].n,
        { timeout: 30_000 },
      )
      .toBe(3);
    const after = await walletDb<{ n: number }>(
      `SELECT count(*)::int AS n FROM passkey_diagnostic WHERE wallet_account_id = $1 AND payload->>'stage' = 'Error'`,
      [account!.wallet_account_id],
    );
    expect(after[0].n).toBe(1);
  });

  it('the recovery phrase is the seed of the wallet the passkey opens', async ({ page }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E words wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Export');
    await page.getByRole('button', { name: wordsEntry() }).click();
    const step = wordsStep(page);
    await confirmWordsPoints(step);
    await showWordsButton(step).click();
    const mnemonic = await mnemonicOf(await shownWords(step));
    // Computed here from the words alone: the first receive address of BIP-84 account 0 on regtest.
    expect(regtestReceiveAddress(mnemonic, 0)).toBe(address);
  });

  // Without the glass design it explains self-custody as plain text with the link to the exit guide; the glass design has
  // the shorter step without these sentences.
  test('the welcome step creates the wallet without an extra step, with self-custody as plain text at most', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await showChoice(page);
    await page.getByRole('button', { name: 'Create a new wallet' }).click();
    await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();

    const custody = page.getByText('You alone hold your bitcoin. DFX can neither access it nor restore it.');
    const words = page.getByText('You can find your 12 recovery words at any time under Settings → Export.');
    const guide = page.getByRole('link', { name: 'How to open your wallet with your 12 words, without DFX' });
    if (glassOn()) {
      await expect(custody).toHaveCount(0);
      await expect(words).toHaveCount(0);
      await expect(guide).toHaveCount(0);
    } else {
      await expect(custody).toBeVisible();
      await expect(words).toBeVisible();
      await expect(guide).toHaveAttribute('href', 'https://docs.dfx.swiss/en/wallet-exit.html');
      await expect(guide).toHaveAttribute('target', '_blank');
    }
    // Informational only: nothing to tick before the wallet is created.
    await expect(page.getByRole('checkbox')).toHaveCount(0);

    await page.getByLabel(WALLET_NAME).fill('E2E welcome wallet');
    await page.getByRole('button', { name: 'Create wallet' }).click();
    await expectDesk(page);
  });

  test('the voluntary self-check asks words of the shown phrase, sends nothing and can be left at any time', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // Every request of the browser context from the start: those of the page and of its workers, and those of the
    // app-shell service worker (src/pwa/installable-app.ts registers it on this production build), which page.on does
    // not see. The requests until "Show recovery phrase" is clicked are the baseline: a judged request must repeat one of
    // them exactly (requestsOutsideTheWallet). Every request from that click until Done has closed the sheet is judged,
    // the time between the reveal and the opening of the check included. Every WebSocket the page opens in that window
    // and every frame a WebSocket of the page sends in it are kept as well.
    const context = page.context();
    let phase: 'setup' | 'judged' | 'after' = 'setup';
    const beforeReveal: Request[] = [];
    const judged: Request[] = [];
    const socketsJudged: string[] = [];
    const framesJudged: string[] = [];
    context.on('request', (request) => {
      if (phase === 'setup') beforeReveal.push(request);
      else if (phase === 'judged') judged.push(request);
    });
    page.on('websocket', (socket) => {
      // Playwright reports no `request` for a WebSocket: a socket that sends no frame is seen only here.
      if (phase === 'judged') socketsJudged.push(socket.url());
      socket.on('framesent', ({ payload }) => {
        if (phase !== 'judged') return;
        framesJudged.push(`${socket.url()} ${typeof payload === 'string' ? payload : payload.toString('utf8')}`);
      });
    });

    // Requests in flight, followed from the start in the whole context, so that the baseline closes only once the
    // desk's first loads (config, account, portfolio, registry, history, chart where it is read), the sign-in's activity
    // signal and the service worker's first copy of the app shell have gone out and finished. Keyed by the request
    // object, so two parallel requests to the same URL are two entries. The event stream of wallet-api is left out: it
    // stays open while the wallet is open and is requested only after the answer of the live hook's GET
    // /v1/wallet/config, and again after every end of a stream (usePasskeyLiveUpdates and scheduleRetry in
    // passkey-live.ts), so it never finishes. It is part of the baseline and of the judged requests all the same.
    const isEventStream = (request: Request): boolean =>
      request.method() === 'GET' && request.url() === `${PAGE_WALLET_API_ORIGIN}/v1/wallet/events`;
    const inFlight = new Set<object>();
    let lastActivity = Date.now();
    const started = (request: Request): void => {
      if (isEventStream(request)) return;
      inFlight.add(request);
      lastActivity = Date.now();
    };
    const ended = (request: Request): void => {
      if (isEventStream(request)) return;
      inFlight.delete(request);
      lastActivity = Date.now();
    };
    context.on('request', started);
    context.on('requestfinished', ended);
    context.on('requestfailed', ended);

    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E self-check wallet');

    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Export');
    await page.getByRole('button', { name: wordsEntry() }).click();
    const step = wordsStep(page);
    await confirmWordsPoints(step);

    // The baseline closes once nothing has been in flight for a second (the event stream aside, isEventStream above).
    // From the reveal on, the words exist on the page and every request until Done has closed the sheet must be one the
    // open wallet sends anyway, in its exact shape (requestsOutsideTheWallet), never one of the reveal or the check.
    await expect.poll(() => inFlight.size === 0 && Date.now() - lastActivity >= 1_000, { timeout: 30_000 }).toBe(true);
    const cookiesBefore = await context.cookies();
    phase = 'judged';
    await showWordsButton(step).click();
    const items = await shownWords(step);
    const words = (await mnemonicOf(items)).split(' ');

    await page.getByRole('button', { name: 'Check my words' }).click();
    await expect(page.getByRole('heading', { name: 'Check your words' })).toBeVisible();
    const check = page.getByTestId('passkey-recovery-check');
    const feedback = page.getByTestId('passkey-recovery-check-feedback');
    // The next position (or the end) has replaced the answered one before the loop reads the screen again.
    const answered = async (legend: string): Promise<void> => {
      await expect(async () => {
        if (await check.isVisible()) expect((await check.locator('legend').innerText()).trim()).not.toBe(legend);
      }).toPass();
    };
    await expect(check).toBeVisible();
    const asked: number[] = [];
    let wrongTried = false;
    while (await check.isVisible()) {
      const legend = (await check.locator('legend').innerText()).trim();
      const position = Number(/(\d+)/.exec(legend)?.[1]);
      expect(position).toBeGreaterThanOrEqual(1);
      expect(position).toBeLessThanOrEqual(12);
      expect(asked).not.toContain(position);
      const expected = words[position - 1];
      const options = (await check.getByRole('button').allInnerTexts()).map((text) => text.trim());
      // No assertion and no locator names a word: the report would show it (fixtures/no-recording.ts).
      expect(options.includes(expected), 'the asked word is one of the options').toBe(true);
      // Every option is a word of the same list: nothing on the screen gives the answer away.
      expect(
        options.every((option) => words.includes(option)),
        'every option is one of the 12 words',
      ).toBe(true);
      if (!wrongTried) {
        wrongTried = true;
        await clickAt(
          check.getByRole('button'),
          options.findIndex((option) => option !== expected),
        );
        await expect(feedback).toHaveText('That is not right. Look at your paper again.');
        await expect(check.locator('legend')).toHaveText(legend);
      }
      asked.push(position);
      await clickAt(check.getByRole('button'), options.indexOf(expected));
      await answered(legend);
    }
    // Twelve words: the check asks RECOVERY_CHALLENGE_SIZE (3) different positions.
    expect(asked).toHaveLength(3);
    await expect(page.getByTestId('passkey-recovery-check-passed')).toHaveText(
      'You found every word, but not all at the first try. Correct those words on your paper.',
    );

    // Back to the words and a second, clean round ends with the plain confirmation.
    await page.getByRole('button', { name: 'Show the words again' }).click();
    await expect(items).toHaveCount(12);
    await page.getByRole('button', { name: 'Check my words' }).click();
    await expect(check).toBeVisible();
    const askedAgain: number[] = [];
    while (await check.isVisible()) {
      const legend = (await check.locator('legend').innerText()).trim();
      const position = Number(/(\d+)/.exec(legend)?.[1]);
      expect(askedAgain).not.toContain(position);
      askedAgain.push(position);
      const options = (await check.getByRole('button').allInnerTexts()).map((text) => text.trim());
      await clickAt(check.getByRole('button'), options.indexOf(words[position - 1]));
      await answered(legend);
    }
    expect(askedAgain).toHaveLength(3);
    await expect(page.getByTestId('passkey-recovery-check-passed')).toHaveText('All words you checked are correct.');

    // Done closes the sheet without any further step.
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('heading', { name: 'Check your words' })).toHaveCount(0);
    await expect(page.getByTestId('passkey-recovery-words')).toHaveCount(0);

    // The recording ends once Done has closed the sheet. The app opens no WebSocket at all
    // (passkey-wallet-api-only.test.ts forbids one in the wallet), so every socket opened and every frame sent is listed,
    // a frame with its length and the number of shown words it carries, never its text. The cookies are the same as before the reveal and carry no shown word.
    phase = 'after';
    const cookiesAfter = await context.cookies();
    expect(
      await requestsOutsideTheWallet(beforeReveal, judged, words),
      'requests from the reveal until Done closed the sheet that the open wallet does not send anyway',
    ).toEqual([]);
    expect(
      socketsJudged.map((address) => reportable(address, words)),
      'WebSockets opened from the reveal until Done closed the sheet',
    ).toEqual([]);
    expect(
      cookieChanges(cookiesBefore, cookiesAfter, words),
      'cookies changed since before the reveal, or with a shown word in them',
    ).toEqual([]);
    expect(
      framesJudged.map((frame) => `${frame.length} characters, ${wordsIn(frame, words).length} shown words in them`),
      'WebSocket frames sent from the reveal until Done closed the sheet',
    ).toEqual([]);
  });

  it('the data for another wallet app opens the same wallet as a watch-only wallet in Bitcoin Core', async ({
    page,
  }) => {
    // M-04: a standard wallet restores the account from the recovery words (checked above), and a watch-only
    // wallet follows it from the public data of this sheet. bitcoind of the harness is that other wallet here.
    test.setTimeout(240_000);
    const device = await installPrfAuthenticator(page);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: PASSKEY_PAGE_ORIGIN });
    await openWallet(page);
    await registerWallet(page, 'E2E exit wallet');
    const receiveAddress = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');

    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Export');
    await page.getByRole('button', { name: exitEntry() }).click();
    const sheet = settingsStep(page, 'Open in another app', 'Open your wallet outside DFX');
    const glass = glassOn();
    await expect(
      sheet.getByRole('link', { name: glass ? 'Open the guide' : 'Read the step-by-step guide' }),
    ).toHaveAttribute('href', 'https://docs.dfx.swiss/en/wallet-exit.html');
    if (glass) {
      // The page holds the data in two folds.
      await sheet.getByRole('button', { name: /^Technical details/ }).click();
      await sheet.getByRole('button', { name: /^Only view the balance/ }).click();
    }
    const restore = sheet.getByTestId('passkey-exit-restore');
    await expect(restore).toContainText('Native SegWit (BIP84)');
    await expect(restore).toContainText("m/84'/1'/0'");
    const shown = async (testId: string) => ((await sheet.getByTestId(testId).innerText()) ?? '').replace(/\s+/g, '');
    const firstAddress = await shown('passkey-exit-address');
    const multipath = await shown('passkey-exit-multipath');
    const accountKey = await shown('passkey-exit-xpub');
    const segwitKey = await shown('passkey-exit-zpub');

    // The first address of the sheet is the receive address of the desk and the address wallet-api registered.
    expect(firstAddress).toBe(receiveAddress);
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    expect((await registeredAddresses(account!.wallet_account_id)).bitcoin).toBe(firstAddress);
    expect(accountKey).toMatch(/^tpub/);
    expect(segwitKey).toMatch(/^vpub/);
    // The vpub for Electrum and BlueWallet is the same account key as the tpub, only with the SLIP-132 version.
    expect(extendedKeyBody(segwitKey)).toBe(extendedKeyBody(accountKey));
    expect(multipath).toMatch(new RegExp(`^wpkh\\(\\[[0-9a-f]{8}/84h/1h/0h\\]${accountKey}/<0;1>/\\*\\)#[a-z0-9]{8}$`));

    // The QR code of the sheet shows the descriptor first, the page opens none by itself; "Show QR code" switches it to
    // the chosen value and back.
    const qr = sheet.getByTestId('passkey-exit-qr');
    const shownState = glass ? 'aria-expanded' : 'aria-pressed';
    if (glass) await expect(qr).toHaveCount(0);
    else await expect(qr).toHaveAttribute('data-value', multipath);
    const segwitQr = sheet.getByRole('button', {
      name: 'Show QR code: SegWit account public key (Electrum, BlueWallet)',
      exact: true,
    });
    await segwitQr.click();
    await expect(segwitQr).toHaveAttribute(shownState, 'true');
    await expect(qr).toHaveAttribute('data-value', segwitKey);
    await expect(qr.locator('svg')).toBeVisible();
    await sheet.getByRole('button', { name: 'Show QR code: Descriptor', exact: true }).click();
    await expect(qr).toHaveAttribute('data-value', multipath);
    await expect(segwitQr).toHaveAttribute(shownState, 'false');

    // Copy puts exactly the shown descriptor on the clipboard.
    await sheet.getByRole('button', { name: 'Copy: Descriptor', exact: true }).click();
    // The desk behind the sheet has status lines of its own (the history that still loads), so the toast is named by its text.
    await expect(page.getByRole('status').filter({ hasText: /^Copied$/ })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(multipath);

    // Bitcoin Core accepts the descriptor with its checksum and derives the same first address from it.
    const info = await bitcoinRpc<{ isrange: boolean; hasprivatekeys: boolean }>('getdescriptorinfo', [multipath]);
    expect(info).toMatchObject({ isrange: true, hasprivatekeys: false });
    const [receiveChain, changeChain] = await bitcoinRpc<string[][]>('deriveaddresses', [multipath, [0, 0]]);
    expect(receiveChain[0]).toBe(firstAddress);
    // The two single descriptors are the two halves of the multipath one.
    const receiveOnly = await shown('passkey-exit-receive');
    const changeOnly = await shown('passkey-exit-change');
    expect(await bitcoinRpc<string[]>('deriveaddresses', [receiveOnly, [0, 0]])).toEqual(receiveChain);
    expect(await bitcoinRpc<string[]>('deriveaddresses', [changeOnly, [0, 0]])).toEqual(changeChain);

    // A watch-only wallet with this descriptor sees a payment to the DFX wallet and holds no key to spend it.
    const watchName = `e2e-watch-${Date.now()}`;
    await bitcoinRpc('createwallet', [watchName, true, true, '', false, true]);
    try {
      const imported = await bitcoinRpc<{ success: boolean }[]>(
        'importdescriptors',
        [[{ desc: multipath, timestamp: 'now', active: false, range: [0, 20] }]],
        watchName,
      );
      expect(imported.every((result) => result.success)).toBe(true);
      await payTo(firstAddress, 25_000);
      await mineBlocks(1);
      await expect
        .poll(
          async () => (await bitcoinRpc<{ mine: { trusted: number } }>('getbalances', [], watchName)).mine.trusted,
          { timeout: 60_000 },
        )
        .toBe(0.00025);
      const watchInfo = await bitcoinRpc<{ private_keys_enabled: boolean }>('getwalletinfo', [], watchName);
      expect(watchInfo.private_keys_enabled).toBe(false);
    } finally {
      await bitcoinRpc('unloadwallet', [watchName]);
    }
  });

  // DFX Ultra follows the app switch ultra (fixtures/feature-switches.ts), recorded on the case: while it is on, the
  // case walks through the explanation, both setups and the summary; while it is off, the settings of the open wallet
  // have no DFX Ultra entry, and /wallet/ultra opened directly answers like an unknown path (the wallet's error page
  // with its way back to the wallet, no DFX Ultra page).
  test('DFX Ultra follows its switch in Settings of the unlocked wallet: explanation, both setups and the summary, or no entry and no page', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const ultraOn = switchOn('ultra');
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E ultra wallet');

    if (!ultraOn) {
      await expectNoSettingsEntry(page, ['DFX Ultra']);
      await expectDesk(page);
      await expect(page).toHaveURL(/\/wallet(\?|$)/);
      await expectUnknownPage(page, PASSKEY_PAGE_ORIGIN, '/wallet/ultra');
      await expect(page.getByRole('button', { name: 'Back to wallet', exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('heading', { name: 'DFX Ultra' })).toHaveCount(0);
      await expectWalletApiSideOff('ultra', 'loc');
      return;
    }
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Security');
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'DFX Ultra' }).click();
    await expect(page).toHaveURL(/\/wallet\/ultra(\?|$)/);
    const ultra = walletPage(page, 'DFX Ultra');
    await expect(page.getByRole('heading', { level: 1, name: 'DFX Ultra' })).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // The explanation: the 2-of-3 model and who signs what.
    const intro = ultra.getByTestId('passkey-ultra-intro');
    await expect(intro.getByRole('heading', { name: 'A separate high-security wallet' })).toBeVisible();
    await expect(intro.getByRole('list', { name: 'The three keys' }).getByRole('listitem')).toHaveText([
      'Your key 1',
      'Your key 2',
      'DFX key',
    ]);
    await expect(intro.getByText('Both of your own keys sign. DFX does not sign transfers.')).toBeVisible();
    await expect(
      intro.getByText(
        'One of your keys signs together with DFX. DFX co-signs only a sale paid out to your own bank account.',
      ),
    ).toBeVisible();

    // The setup choice: nothing chosen, Continue disabled; the recommended setup first.
    await ultra.getByRole('button', { name: 'Choose your setup' }).click();
    await expect(ultra.getByRole('heading', { name: 'Choose your setup' })).toBeFocused();
    const setups = ultra.getByRole('group', { name: 'Choose your setup' }).getByRole('button');
    await expect(setups).toHaveCount(2);
    await expect(setups.nth(0)).toContainText('DFX key + two hardware wallets');
    await expect(setups.nth(0)).toContainText('Recommended');
    await expect(setups.nth(1)).toContainText('DFX key + one hardware wallet + your DFX Web Wallet');
    await expect(setups.nth(1)).toContainText('This setup does not meet the recommended maximum security standard.');
    await expect(ultra.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();

    // The recommended setup: its three keys, no warning, activation not available yet.
    await setups.nth(0).click();
    await expect(setups.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await ultra.getByRole('button', { name: 'Continue', exact: true }).click();
    let summary = ultra.getByTestId('passkey-ultra-summary');
    await expect(summary.getByRole('heading', { name: 'Your setup' })).toBeFocused();
    await expect(summary.getByRole('listitem')).toHaveText([
      'Hardware wallet 1 (Ledger, Trezor or BitBox)',
      'Hardware wallet 2 (Ledger, Trezor or BitBox)',
      'DFX key',
    ]);
    await expect(summary.getByRole('note')).toHaveCount(0);
    await expect(summary.getByText('Activating DFX Ultra is not available yet.')).toBeVisible();
    await expect(summary.getByRole('button', { name: 'Activate DFX Ultra' })).toBeDisabled();

    // Change setup keeps the choice; the passkey setup carries its warning into the summary.
    await summary.getByRole('button', { name: 'Change setup' }).click();
    await expect(setups.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await setups.nth(1).click();
    await ultra.getByRole('button', { name: 'Continue', exact: true }).click();
    summary = ultra.getByTestId('passkey-ultra-summary');
    await expect(summary.getByRole('listitem')).toHaveText([
      'Hardware wallet (Ledger, Trezor or BitBox)',
      'Your DFX Web Wallet',
      'DFX key',
    ]);
    await expect(summary.getByRole('note')).toHaveText(
      'This setup does not meet the recommended maximum security standard.',
    );
    await expect(summary.getByRole('button', { name: 'Activate DFX Ultra' })).toBeDisabled();

    // Back walks through the steps and leaves DFX Ultra only from the explanation; Settings takes the focus again.
    await ultra.getByRole('button', { name: 'Back' }).click();
    await expect(ultra.getByRole('heading', { name: 'Choose your setup' })).toBeFocused();
    await expect(setups.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await ultra.getByRole('button', { name: 'Back' }).click();
    await expect(ultra.getByTestId('passkey-ultra-intro')).toBeVisible();
    await ultra.getByRole('button', { name: 'Back' }).click();
    // The glass design opens the settings again; closed, they give the focus back to their button.
    await closeReopenedSettings(page);
    await expectDesk(page);
    await expect(page).toHaveURL(/\/wallet(\?|$)/);
    await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused();
  });

  test('a blocked passkey ends the wallet session and opens the wallet no more', async ({ page }) => {
    test.setTimeout(180_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E block wallet');
    const credentialId = await device.onlyCredentialId();

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Danger zone' }).click();
    await page.getByRole('button', { name: 'Block passkey' }).click();
    await page.getByLabel('I understand that this cannot be undone.').check();
    await blockButton(blockStep(page)).click();
    await expect(page.getByText('The DFX Web Wallet was revoked.', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(SIGN_IN)).toBeVisible();
    expect((await walletAccountOfCredential(credentialId))?.revoked_at).not.toBeNull();

    // wallet-api refuses the revoked passkey (401 PasskeyCredentialRevoked, wrapped by the wallet package as
    // passkey-refused): M-14 names the blocked passkey.
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'This passkey was blocked. Log in with another passkey of this wallet.',
      { timeout: 30_000 },
    );
    await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0);
  });

  test('a passkey wallet-api never registered does not belong to a DFX wallet', async ({ page }) => {
    test.setTimeout(120_000);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E unknown wallet');
    const [registered] = await device.passkeys();
    await device.clear();
    // The same key material under a credential id wallet-api has never seen.
    await device.addPasskey({
      ...registered,
      credentialId: Buffer.from(`unknown-${Date.now()}`).toString('base64'),
    });
    await signOutWallet(page);
    await page.reload();
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByText('This passkey does not belong to a DFX Web Wallet')).toBeVisible({ timeout: 30_000 });
    // The card offers the new wallet in the M-14 wording.
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible();
  });

  // Once the prompt /wallet opened by itself was refused, the choice offers a new wallet; Back of the welcome step returns
  // to the choice, and the passkey is created only by Create wallet. The choice is the same for a PRF and a password
  // account: after Sign out this tab shows the login card with the single Log in, after a reload the choice again, whose
  // Log in with existing wallet asks for the passkey in one step.
  const PASSWORD_CHOICE = 'correct horse battery choice';
  for (const kind of ['PRF', 'password'] as const) {
    test(`the choice of /wallet offers a new wallet the same way for a ${kind} account`, async ({ page }) => {
      test.setTimeout(240_000);
      if (kind === 'password' && !(await passwordWalletOn(page, 'E2E choice password switched off', 'loc'))) return;
      const device = await installPrfAuthenticator(page, { prf: kind === 'PRF' });
      const requests = recordWalletRequests(page);
      const ceremonies = () => requests.filter((request) => /\/v1\/wallet\/register\//.test(request));
      const create = page.getByRole('button', { name: 'Create a new wallet' });
      await openWallet(page);
      const question = page.getByText('Do you already have a DFX Web Wallet?');
      await expect(question).toBeVisible();
      await expect(page.getByRole('button', { name: 'Log in with existing wallet' })).toBeVisible();

      await create.click();
      await expect(page.getByRole('heading', { name: /^Welcome to (DFX|your DFX Web Wallet)$/ })).toBeVisible();
      // the Back of the welcome step: the icon button of the flow frame, named by its label only
      await page.getByTestId('passkey-flow-back').getByRole('button', { name: 'Back', exact: true }).click();
      await expect(question).toBeVisible();
      await create.click();
      await page.getByLabel(WALLET_NAME).fill(`E2E choice ${kind}`);
      expect(ceremonies()).toEqual([]);
      expect(await device.passkeys()).toHaveLength(0);
      await page.getByRole('button', { name: 'Create wallet' }).click();
      if (kind === 'password') {
        await expect(page.getByRole('heading', { name: SET_HEADING })).toBeVisible({ timeout: 30_000 });
        await page.getByLabel('Password', { exact: true }).fill(PASSWORD_CHOICE);
        await page.getByLabel('Confirm password').fill(PASSWORD_CHOICE);
        await page.getByRole('checkbox').uncheck();
        await page.getByRole('button', { name: 'Set password' }).click();
      }
      await expectDesk(page);
      expect(await device.passkeys()).toHaveLength(1);
      expect(ceremonies()).not.toEqual([]);

      // Sign out of this tab: the card waits for this wallet's own factor and offers only Log in.
      await page.getByRole('button', { name: 'Settings' }).click();
      await openSettingsGroup(page, 'Help');
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page.getByText('You signed out of your wallet.', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Log in', exact: true })).toBeVisible();
      await expect(create).toHaveCount(0);

      // A reload keeps no sign-out: the choice is the same as before for either account type.
      await page.reload();
      await expect(question).toBeVisible({ timeout: 30_000 });
      await expect(create).toBeVisible();
      const signIns = countPasskeySignIns(page);
      await page.getByRole('button', { name: 'Log in with existing wallet' }).click();
      if (kind === 'PRF') await expectDesk(page);
      else await expect(page.getByLabel('Password', { exact: true })).toBeVisible({ timeout: 30_000 });
      expect(signIns()).toBe(1);
      expect(await device.passkeys()).toHaveLength(1);
    });
  }
});

// An invitation link (?invite=<wallet name>) on the passkey wallet: the app hands the invite to the DFX API, which
// keeps it as a pending invite (the DFX API's switch pendingInvite, its Config.pendingInviteEnabled, which its public
// GET /v1/auth/invite/config reports), and keeps only its key. As soon as the new
// wallet is open, it signs in to DFX with that key while the API reports the invite pending, and the API records the
// new account as the referrer's confirmed wallet invitation.
const INVITE_KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/**
 * Opens a page of the wallet once more in the same tab. With the switch walletPasskeyOnOpen on, the visitor logs in with
 * the passkey again; while it is off, a wallet that is kept (the switch walletReload and wallet-api's sessionReloadSecret,
 * both on) opens its desk by itself. All positions are recorded.
 */
async function openAgain(page: Page, path: string): Promise<void> {
  const reload = followSwitch('walletReload');
  const kept = (await walletApiFeatureOn('sessionReloadSecret', LOC_WALLET_API_URL)) && reload;
  if (followSwitch('walletPasskeyOnOpen') || !kept) {
    await openWallet(page, path);
    await loginWallet(page);
    return;
  }
  await ensurePasskeyPage();
  await page.goto(`${PASSKEY_PAGE_ORIGIN}${path}${path.includes('?') ? '&' : '?'}lang=en`);
  await expectDesk(page);
}

test.describe('Passkey wallet through an invitation link', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  test('a new passkey wallet signs in to DFX at once as an invitation of the referrer', async ({ page }) => {
    test.setTimeout(180_000);
    await setWalletApiReachable(true);
    const { referrer, walletName } = await createInvitationWallet('passkey-invite-referrer');
    await installPrfAuthenticator(page);

    const signIn = page.waitForResponse(
      (response) => {
        const request = response.request();
        return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth';
      },
      { timeout: 60_000 },
    );
    await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
    await registerWallet(page, 'E2E invitation wallet');

    // no buy or sell: the open wallet signs in on its own
    const response = await signIn;
    expect(response.ok(), `POST /v1/auth returned ${response.status()}`).toBe(true);
    const body = response.request().postDataJSON() as {
      address: string;
      wallet?: unknown;
      walletType?: unknown;
      inviteKey?: unknown;
    };
    expect(body.wallet).toBe(walletName);
    // the invitation names the wallet; the wallet type says that the user came with the web wallet where the API takes it
    expect(body.walletType).toBe(await followWebWalletType(body.address));
    expect(body.inviteKey).toMatch(INVITE_KEY_FORMAT);
    // the sign-in has redeemed the invite: the device deletes the key and never kept the invite
    await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
    expect((await page.evaluate(() => window.localStorage.getItem('dfx.srv.queryParams'))) ?? '').not.toContain(
      walletName,
    );

    const user = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [body.address],
      20000,
    );
    trackRow('user_data', user.userDataId);
    await expectWalletInvitation(user.userDataId, referrer.userDataId);
  });

  test('a redeemed invitation signs in no more on its own, a new invitation link does again', async ({ page }) => {
    test.setTimeout(240_000);
    await setWalletApiReachable(true);
    const { walletName } = await createInvitationWallet('passkey-invite-delivered-referrer');
    const { walletName: nextWalletName } = await createInvitationWallet('passkey-invite-next-referrer');
    await installPrfAuthenticator(page);
    const signIns: { address: string; wallet?: unknown; inviteKey?: unknown }[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth')
        signIns.push(request.postDataJSON() as { address: string; wallet?: unknown; inviteKey?: unknown });
    });

    await openWallet(page, `/wallet?invite=${encodeURIComponent(walletName)}`);
    await registerWallet(page, 'E2E delivered invitation wallet');
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    expect(signIns[0].wallet).toBe(walletName);
    expect(signIns[0].inviteKey).toMatch(INVITE_KEY_FORMAT);
    const user = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [signIns[0].address],
      20000,
    );
    trackRow('user_data', user.userDataId);

    // Whether the invite was redeemed is the answer of the DFX API: after the sign-in the device deletes the key and
    // keeps no record of delivered invitations.
    await expect.poll(() => storedInviteKey(page), { timeout: 30_000 }).toBeNull();
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.srv.deliveredInvite'))).toBeNull();

    // Without a DFX session, the wallet opens again with the passkey, without the link: no pending invite is left, so
    // the open wallet no longer signs in on its own (a sign-in for Buy or Sell still would).
    await page.evaluate(() => window.localStorage.removeItem('dfx.authenticationToken'));
    await openAgain(page, '/wallet');
    // The desk signs in for a pending invitation at its first idle moment, before a visitor can use Settings: once a
    // reload of the data has finished, the desk has been idle, and a sign-in it would start has been sent.
    await page.getByRole('button', { name: 'Settings' }).click();
    await openSettingsGroup(page, 'Help');
    await page.getByRole('button', { name: 'Reload data' }).click();
    await expect(page.getByText('Data reloaded.')).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    expect(signIns).toHaveLength(1);

    // a link with another invitation is pending on the DFX API: the open wallet signs in for it
    await page.evaluate(() => window.localStorage.removeItem('dfx.authenticationToken'));
    await openAgain(page, `/wallet?invite=${encodeURIComponent(nextWalletName)}`);
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(2);
    expect(signIns[1].wallet).toBe(nextWalletName);
    expect(signIns[1].inviteKey).toMatch(INVITE_KEY_FORMAT);
    expect(signIns[1].inviteKey).not.toBe(signIns[0].inviteKey);
  });

  test("an open DFX session of another account does not hold back the passkey wallet's invitation", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await setWalletApiReachable(true);
    const { referrer, walletName } = await createInvitationWallet('passkey-invite-over-session-referrer');
    await installPrfAuthenticator(page);

    // a mail sign-in has opened a DFX session of the mail account in this browser
    const email = testEmail('passkey-invite-over-session');
    await requestMailLogin(email);
    const mailSession = await completeMailLogin(email);
    const mailAccount = await waitForRow<{ id: number }>(`SELECT id FROM user_data WHERE mail = $1`, [email], 20000);
    trackRow('user_data', mailAccount.id);
    await ensurePasskeyPage();

    const signIn = page.waitForResponse(
      (response) => {
        const request = response.request();
        return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth';
      },
      { timeout: 60_000 },
    );
    await gotoWithSession(
      page,
      `${PASSKEY_PAGE_ORIGIN}/wallet?invite=${encodeURIComponent(walletName)}&lang=en`,
      mailSession,
    );
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await registerWallet(page, 'E2E invitation over a session');

    // the passkey wallet asks before its sign-in for the invitation replaces the mail account's session; Continue
    // signs it in over that session
    const replace = page.getByRole('dialog', { name: 'Switch your DFX login?' });
    await expect(replace).toBeVisible({ timeout: 60_000 });
    await replace.getByRole('button', { name: 'Continue', exact: true }).click();
    const response = await signIn;
    expect(response.ok(), `POST /v1/auth returned ${response.status()}`).toBe(true);
    const body = response.request().postDataJSON() as { address: string; wallet?: unknown; inviteKey?: unknown };
    expect(body.wallet).toBe(walletName);
    expect(body.inviteKey).toMatch(INVITE_KEY_FORMAT);
    const user = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [body.address],
      20000,
    );
    trackRow('user_data', user.userDataId);
    await expectWalletInvitation(user.userDataId, referrer.userDataId);
  });

  test('the link an in-app browser hands to the system browser keeps the invitation', async ({ browser, page }) => {
    test.setTimeout(180_000);
    await setWalletApiReachable(true);
    const { referrer, walletName } = await createInvitationWallet('passkey-invite-in-app-referrer');
    await ensurePasskeyPage();

    // the invitation link opens in a messenger's in-app browser, which has no passkeys and its own storage
    const inApp = await browser.newContext();
    try {
      const inAppPage = await inApp.newPage();
      await isolateFromExternalHosts(inAppPage);
      await inAppPage.addInitScript(() => {
        Object.defineProperty(navigator, 'userAgent', { configurable: true, value: `${navigator.userAgent} Telegram` });
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async (text: string) => {
              (window as unknown as { __copiedLink?: string }).__copiedLink = text;
            },
          },
        });
      });
      await inAppPage.goto(`${PASSKEY_PAGE_ORIGIN}/wallet?invite=${encodeURIComponent(walletName)}&lang=en`);
      await expect(inAppPage.getByText('Open this page in your browser')).toBeVisible({ timeout: 30_000 });
      // the address bar no longer shows the invitation: the DFX API keeps it, the in-app browser only its key
      expect(new URL(inAppPage.url()).searchParams.get('invite')).toBeNull();
      await expect
        .poll(async () => (await storedInviteKey(inAppPage)) ?? '', { timeout: 20_000 })
        .toMatch(INVITE_KEY_FORMAT);
      await inAppPage.getByRole('button', { name: 'Copy link' }).click();
      await expect(inAppPage.getByRole('button', { name: 'Copied' })).toBeVisible();
      // Announced as well: the live line above the buttons (DFXswiss/app#2111).
      const copyLinkStatus = inAppPage.getByTestId('passkey-copy-link-status');
      await expect(copyLinkStatus).toHaveText('Copied');
      await expect(copyLinkStatus).toHaveAttribute('aria-live', 'polite');
      const copied = await inAppPage.evaluate(() => (window as unknown as { __copiedLink?: string }).__copiedLink);
      // A browser that refuses the copy: the card says so instead of Copied.
      await inAppPage.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
        document.execCommand = () => false;
      });
      await inAppPage.getByRole('button', { name: /^(Copy link|Copied)$/ }).click();
      await expect(copyLinkStatus).toHaveText('Clipboard is not available.');
      await expect(inAppPage.getByRole('button', { name: 'Copy link' })).toBeVisible();
      expect(new URL(copied ?? '').searchParams.get('invite')).toBe(walletName);

      // the visitor pastes the link into the system browser: another storage, with the passkey
      await installPrfAuthenticator(page);
      const signIn = page.waitForResponse(
        (response) => {
          const request = response.request();
          return request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth';
        },
        { timeout: 60_000 },
      );
      const target = new URL(copied ?? '');
      target.searchParams.set('lang', 'en');
      await page.goto(target.toString());
      await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
      await registerWallet(page, 'E2E invitation from an in-app browser');

      const response = await signIn;
      expect(response.ok(), `POST /v1/auth returned ${response.status()}`).toBe(true);
      const body = response.request().postDataJSON() as { address: string; wallet?: unknown; inviteKey?: unknown };
      expect(body.wallet).toBe(walletName);
      // the system browser handed the invite of the copied link to the DFX API itself
      expect(body.inviteKey).toMatch(INVITE_KEY_FORMAT);
      const user = await waitForRow<{ userDataId: number }>(
        `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
        [body.address],
        20000,
      );
      trackRow('user_data', user.userDataId);
      await expectWalletInvitation(user.userDataId, referrer.userDataId);
    } finally {
      await inApp.close();
    }
  });
});

// The wallet's own pages /wallet/buy and /wallet/sell: the tiles open them, the wallet signs in to DFX with its own
// login address, the forms quote against the real DFX API on the wallet's chain (BitcoinRegtest in the stack), and no
// blockchain address is shown on them. Planted starting state: the KYC level, personal data and deposit limit of the
// account the wallet's sign-in opened (no public endpoint sets them), an unused BitcoinRegtest deposit address for
// the sell (the stack seeds EVM deposits only and has no regtest node in the DFX API), and the IBAN added through the
// API before a reload, so the session loads it. The sell cases need an API whose loc environment sells BitcoinRegtest
// (DFXswiss/backend#6889). The case of the notices closes regtest BTC for buy and sell through the API's own admin
// endpoint (which empties its asset cache, DFXswiss/backend#6890) and opens it again afterwards; the harness runs
// serially.
test.describe('Passkey wallet: own buy and sell pages', () => {
  test.afterAll(async () => {
    await cleanupCreatedData();
  });

  /** The personal password of the password wallet of the PW-TR-006 twin (at least 10 characters). */
  const PASSWORD_TRADE = 'correct horse battery trade';

  /** Every bech32 regtest, testnet or mainnet address the page shows as text. */
  async function shownAddresses(page: Page): Promise<string[]> {
    const text = await page.locator('main').innerText();
    return text.match(/\b(bcrt1|bc1|tb1)[02-9ac-hj-np-z]{20,}\b/g) ?? [];
  }

  /** An unused BitcoinRegtest deposit of the DFX API: an address of the regtest receiver wallet. */
  // A leftover unused one (an earlier run that failed before its quote) is removed first, so the API hands out this
  // one; no accountIndex, so no unique index can collide; tracked, so cleanup removes it.
  async function seedRegtestDeposit(): Promise<string> {
    await queryRows(
      `DELETE FROM deposit d WHERE d.blockchains = 'BitcoinRegtest'
       AND NOT EXISTS (SELECT 1 FROM deposit_route r WHERE r."depositId" = d.id)`,
    );
    const address = await receiverAddress();
    const [row] = await queryRows<{ id: number }>(
      `INSERT INTO deposit (address, blockchains, created, updated)
       VALUES ($1, 'BitcoinRegtest', NOW(), NOW()) RETURNING id`,
      [address],
    );
    trackRow('deposit', row.id);
    return address;
  }

  /**
   * Opens the wallet's DFX account for trading: KYC, personal data, a limit and an IBAN, then reloads and unlocks (with
   * the passkey, or `reopen` for another kind of wallet). With `sell` the account also gets the mail a sell quote needs
   * (addSellMail).
   */
  async function makeTradeReady(
    page: Page,
    address: string,
    extraIbans: { iban: string; label: string }[] = [],
    { sell = false, reopen }: { sell?: boolean; reopen?: (page: Page) => Promise<void> } = {},
  ): Promise<{ userId: number; userDataId: number }> {
    const user = await waitForRow<{ id: number; userDataId: number }>(
      `SELECT id, "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [address],
      30000,
    );
    trackRow('user_data', user.userDataId);
    await queryRows(`UPDATE user_data SET "kycLevel" = 50, "depositLimit" = 1000000 WHERE id = $1`, [user.userDataId]);
    await ensurePersonalDataComplete(user.userDataId, {});
    if (sell) await addSellMail(user.userDataId);
    const jwt = await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
    expect(jwt).toBeTruthy();
    await createBankAccount(jwt as string, { iban: TEST_IBAN, label: 'Wallet trade BA' });
    for (const extra of extraIbans) await createBankAccount(jwt as string, extra);
    const asked = sell
      ? page.waitForResponse(
          (response) =>
            /\/v1\/wallet\/bitcoin\/[^/]+\/account$/.test(new URL(response.url()).pathname) && response.ok(),
          { timeout: 120_000 },
        )
      : undefined;
    // The SDK loads the IBANs when a DFX session starts: a reload starts it again with the new IBAN.
    if (reopen) {
      await page.reload();
      await reopen(page);
    } else {
      await reloadPrfWallet(page);
    }
    if (asked) {
      // wallet-api refuses a payment with 409 AccountSyncPending until it has read every address the wallet asked
      // about, and the wallet opened anew asks again: the sale starts once it asked and wallet-api read them all.
      await asked;
      const [asker] = await walletDb<{ id: string }>(
        `SELECT wallet_account_id AS id FROM btc_address_request WHERE address = $1`,
        [address],
      );
      await waitForAccountSynced(asker.id);
    }
    return { userId: user.id, userDataId: user.userDataId };
  }

  /**
   * Reloads the page of the open PRF wallet on the loc build, which shows a wallet page (Receive or Sell), and gets back
   * to that page. A PRF wallet keeps its entry for a reload only while the app switch walletReload (the switch set the
   * harness builds with, fixtures/feature-switches.ts) and the feature sessionReloadSecret of the loc build's wallet-api
   * (its GET /v1/wallet/config, walletApiFeatureOn with LOC_WALLET_API_URL) are on, both recorded on the case: then the
   * reload opens the page again without a passkey sign-in; otherwise it asks for the passkey, which opens it. The reload
   * is one of the same tab (no clock, the real navigation timing), so the switch walletPasskeyOnOpen leaves the outcome
   * alone (a reload of the tab that held the wallet is no opening, passkey-opening.ts); its position is recorded too.
   */
  async function reloadPrfWallet(page: Page): Promise<void> {
    const kept = switchOn('walletReload') && (await walletApiFeatureOn('sessionReloadSecret', LOC_WALLET_API_URL));
    switchOn('walletPasskeyOnOpen');
    const signIns = countPasskeySignIns(page);
    await page.reload();
    if (kept) {
      await expect(page.getByRole('region', { name: /^(Receive|Sell)$/ })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(SIGN_IN)).toHaveCount(0);
      expect(signIns()).toBe(0);
      return;
    }
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Log in' }).click();
  }

  /**
   * Gives the wallet's DFX account a mail address. A sell quote needs every KYC data field of the account, the mail
   * among them (the API's `UserData.isDataComplete`; without it the quote answers KycDataRequired and the sell page
   * offers "Enter user data"); a passkey wallet signs in by its address and has none. The buy needs none.
   */
  async function addSellMail(userDataId: number): Promise<void> {
    await queryRows(`UPDATE user_data SET mail = $1 WHERE id = $2`, [testEmail('passkey-wallet-sell'), userDataId]);
  }

  function recordQuotes<T = { depositAddress?: string }>(page: Page, path: string): T[] {
    const quotes: T[] = [];
    page.on('response', async (response) => {
      if (new URL(response.url()).pathname !== path || !response.ok()) return;
      quotes.push((await response.json().catch(() => ({}))) as T);
    });
    return quotes;
  }

  type RegtestBtcFlags = { id: number; buyable: boolean; sellable: boolean };

  /** The stored flags of regtest BTC, the only asset of the wallet's chain (the API's answer also folds in its
   *  environment's sell switch, so a restore takes the row, not the answer). */
  async function storedRegtestBtc(): Promise<RegtestBtcFlags> {
    const [row] = await queryRows<RegtestBtcFlags>(
      `SELECT id, buyable, sellable FROM asset WHERE "uniqueName" = 'BitcoinRegtest/BTC'`,
    );
    if (!row) throw new Error('The stack has no BitcoinRegtest/BTC asset');
    return row;
  }

  /** Regtest BTC as the DFX API reports it. */
  async function reportedRegtestBtc(): Promise<{ buyable: boolean; sellable: boolean } | undefined> {
    const assets = await apiGet<{ blockchain: string; name: string; buyable: boolean; sellable: boolean }[]>(
      'asset?blockchains=BitcoinRegtest',
    );
    return assets.find((asset) => asset.blockchain === 'BitcoinRegtest' && asset.name === 'BTC');
  }

  /**
   * Sets buy and sell of regtest BTC through the API's admin endpoint, which also empties the API's asset cache
   * (DFXswiss/backend#6890), so the next asset list shows the new flags at once.
   */
  async function setRegtestBtc(jwt: string, id: number, flags: { buyable: boolean; sellable: boolean }): Promise<void> {
    await apiPut(`asset/${id}`, flags, { jwt });
  }

  // The wallet's bank purchase with a PRF session: verification explained without a way into the app, EUR with its
  // fees and GiroCode, CHF with the API's Swiss QR bill, and the confirmation of exactly the quote shown
  // (walletBuyCases of fixtures/wallet-buy.ts; the password session runs the same in passkey-password-wallet.spec.ts).
  it('the wallet buy with a PRF session: verification, currencies, fees, QR codes and the confirmation', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    test.skip(!walletBuyFlowOn(), WALLET_BUY_FLOW_OFF);
    await setWalletApiReachable(true);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E buy PRF wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await walletBuyCases(page, {
      address,
      openReceive: () => chooseDeskAction(page, 'Receive'),
      // The reload opens the wallet again on the page it stood on (Receive after the buy page's Back), then the desk.
      reopen: async () => {
        await page.reload();
        await expect(page.getByText('Log in with your passkey')).toBeVisible({ timeout: 30_000 });
        await page.getByRole('button', { name: 'Log in' }).click();
        await deskAfterReload(page);
      },
    });
  });

  /**
   * A new PRF wallet open on the desk, with its address and the actions the wallet buy cases take. The DFX account of
   * the wallet exists only after its DFX sign-in, which the first visit of a trade page makes: the wallet opens
   * /wallet/sell once (the account's row is there) and goes back to the desk before a case prepares the account.
   * Not /wallet/buy: its first visit reads the account's personal IBANs (GET /v1/buy/personalIban), and the API keeps
   * that list for 5 minutes (`findCachedBy` of virtual-iban.service.ts:1775, CacheItemResetPeriod.EVERY_5_MINUTES of
   * cached.repository.ts:11). An empty list read before PW-TR-016 plants its rows would hide them from every later
   * quote of the case, and the wallet would never ask for Bank Frick. The sell page reads no personal IBANs.
   */
  async function newBuyWallet(page: Page, name: string) {
    await setWalletApiReachable(true);
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, name);
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    const openTile = async () => {
      await chooseDeskAction(page, 'Receive');
      await bankPurchaseFromReceive(page);
    };
    // The reload opens the wallet again on the page it stood on, then the desk (deskAfterReload).
    const reopen = async () => {
      await page.reload();
      await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Log in' }).click();
      await deskAfterReload(page);
    };

    const personalIbanReads: string[] = [];
    const recordRead = (request: Request) => {
      if (request.method() === 'GET' && new URL(request.url()).pathname === '/v1/buy/personalIban')
        personalIbanReads.push(request.url());
    };
    page.on('request', recordRead);
    await openSellFromDesk(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    await waitForRow(`SELECT id FROM "user" WHERE address = $1`, [address], 60_000);
    await walletPage(page, 'Sell').getByRole('button', { name: 'Back' }).click();
    await leaveSellOrigin(page);
    page.off('request', recordRead);
    expect(personalIbanReads, 'the sign-in read no personal IBANs the API would keep').toEqual([]);
    return { address, openTile, reopen };
  }

  // PW-TR-014: a provisionally approved account, set through the API's own support endpoint (walletProvisionalCase).
  it('the wallet buy of a provisionally approved account shows its deposit details without a confirmation', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    test.skip(!walletBuyFlowOn(), WALLET_BUY_FLOW_OFF);
    const wallet = await newBuyWallet(page, 'E2E buy provisional wallet');
    await walletProvisionalCase(page, wallet);
  });

  // PW-TR-015: a quote confirmed before and a quote the API no longer takes (walletConfirmedBeforeAndDeadCase).
  it('the wallet buy of a quote confirmed before, and of a quote the API no longer takes', async ({ page }) => {
    test.setTimeout(420_000);
    test.skip(!walletBuyFlowOn(), WALLET_BUY_FLOW_OFF);
    const wallet = await newBuyWallet(page, 'E2E buy confirmed-before wallet');
    await makeBuyReady(page, wallet.address, wallet.reopen);
    await walletConfirmedBeforeAndDeadCase(page, wallet);
  });

  // PW-TR-016: the Bank Frick default against the real API, with planted personal IBANs that feed the wallet's choice and
  // the quote without a provider selector. The stack answers the Frick request with its collection account, which the
  // wallet asks to acknowledge; the quote asked without a provider selector then names the planted Bank Frick IBAN with
  // isPersonalIban true, its transfer shows it and offers the collection account the API names next to it, and exactly
  // that quote is confirmed (walletProviderSwitchCase).
  it("the wallet buy with the Bank Frick default: the stack's collection-account answer is acknowledged, the quote without a provider selector names the planted personal IBAN, its transfer offers the API's collection account, and that quote id is confirmed", async ({
    page,
  }) => {
    test.setTimeout(420_000);
    test.skip(!walletBuyFlowOn(), WALLET_BUY_FLOW_OFF);
    const wallet = await newBuyWallet(page, 'E2E buy provider switch wallet');
    await makeBuyReady(page, wallet.address, async () => undefined);
    await walletProviderSwitchCase(page, wallet);
  });

  // PW-TR-017: a link whose personal IBAN selector names no known provider (walletUnrecognizedProviderCase), entered by a
  // real navigation and unlocked through the page: the notice without a quote, then "Continue without personal IBAN"
  // gets the real API's quote and its transfer.
  it('the wallet buy with an unrecognized personal IBAN provider in the link: the notice, then the quote without a selector and its transfer', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    test.skip(!walletBuyFlowOn(), WALLET_BUY_FLOW_OFF);
    const wallet = await newBuyWallet(page, 'E2E buy unrecognized provider wallet');
    await makeBuyReady(page, wallet.address, wallet.reopen);
    await walletUnrecognizedProviderCase(page, {
      // A real navigation to the link on the wallet's own origin (openWallet: the page asks for the passkey), then the
      // login of the PRF session.
      enter: async (path) => {
        await openWallet(page, path);
        await page.getByRole('button', { name: 'Log in' }).click();
      },
    });
  });

  // PW-TR-018: the network goes away while the transfer is open (walletOfflineHeldTransferCase): the transfer stays in
  // place of the offline view, and back online exactly that quote is confirmed.
  it('the wallet buy keeps its open transfer offline and confirms the same quote back online', async ({ page }) => {
    test.setTimeout(420_000);
    test.skip(!walletBuyFlowOn(), WALLET_BUY_FLOW_OFF);
    const wallet = await newBuyWallet(page, 'E2E buy offline transfer wallet');
    await makeBuyReady(page, wallet.address, wallet.reopen);
    await walletOfflineHeldTransferCase(page, wallet);
  });

  // PW-TR-020: the real API refuses the quote for Bank Frick (400 KycRequired) and the wallet asks once again without a
  // personal IBAN, with the hint on step 2 (walletRefusedPersonalIbanCase).
  it('the wallet buy asks again without a personal IBAN after the API refused it, with the hint', async ({ page }) => {
    test.setTimeout(420_000);
    test.skip(!walletBuyFlowOn(), WALLET_BUY_FLOW_OFF);
    const wallet = await newBuyWallet(page, 'E2E buy refused personal IBAN wallet');
    await walletRefusedPersonalIbanCase(page, wallet);
  });

  // PW-TR-021: the link's selector follows the currencies GET /v1/fiat flags (walletPersonalIbanCurrenciesCase): CHF asks
  // for Bank Frick, AED asks without a provider and acknowledges the selector before the offer, then the API's answer.
  it("the wallet buy follows the API's personal IBAN currencies for the link's selector: CHF asks for Bank Frick, AED asks without a provider, acknowledges the selector before the offer and then shows the API's answer", async ({
    page,
  }) => {
    test.setTimeout(420_000);
    test.skip(!walletBuyFlowOn(), WALLET_BUY_FLOW_OFF);
    const wallet = await newBuyWallet(page, 'E2E buy personal IBAN currencies wallet');
    await walletPersonalIbanCurrenciesCase(page, wallet);
  });

  // Both positions of the switch walletSellFlow run: with the switch off, /wallet/sell frames the app's sell form
  // (SALE_FLOWS: 'own' is skipped while the test switch set has it off, 'form' switches it off at
  // runtime with sellFlowOff).
  for (const flow of SALE_FLOWS) tradeTilesCase(flow);

  function tradeTilesCase(flow: SaleFlow): void {
    it(`the tiles open /wallet/buy and /wallet/sell, signed in with the wallet address, without an address${SALE_FLOW_TITLES[flow]}`, async ({
      page,
    }) => {
      await tradeTiles(page, flow);
    });
  }

  async function tradeTiles(page: Page, flow: SaleFlow): Promise<void> {
    test.setTimeout(420_000);
    await pickSaleFlow(page, flow);
    await setWalletApiReachable(true);
    // The app switch walletTradePages (fixtures/feature-switches.ts), followed and recorded as in the password twin
    // below: while it is off, the tile signs in with the same wallet address and hands off to the app's earlier /buy
    // (expectBuyOpen), and the case ends there.
    const ownPages = switchOn('walletTradePages');
    const device = await installPrfAuthenticator(page);
    const signIns: { address: string; wallet?: unknown; walletType?: unknown }[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth')
        signIns.push(request.postDataJSON() as { address: string; wallet?: unknown; walletType?: unknown });
    });
    await openWallet(page);
    await registerWallet(page, 'E2E trade wallet');
    // A new wallet receives on index 0, the same address the wallet signs in to DFX with.
    const address = await openReceiveAddress(page);

    // Buy: the tile signs in and pushes the wallet's own page (while walletTradePages is on; the main app's /buy then
    // never opens).
    await openBankPurchase(page);
    await expectBuyOpen(page, ownPages);
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    // Without a link the sign-in names the web wallet and its wallet type where the DFX API takes the type, else neither.
    // The API stores the named wallet with the new address if it has it, else its default one.
    const walletType = await followWebWalletType(address);
    expect(signIns[0].address).toBe(address);
    expect(signIns[0].wallet).toBe(walletType && 'WebWallet');
    expect(signIns[0].walletType).toBe(walletType);
    const [webWallet] = await queryRows<{ name: string }>(`SELECT name FROM wallet WHERE name = 'WebWallet'`);
    const signedIn = await waitForRow<{ userDataId: number; walletType: string | null; wallet: string | null }>(
      `SELECT u."userDataId" AS "userDataId", u."walletType" AS "walletType", w.name AS wallet
         FROM "user" u LEFT JOIN wallet w ON w.id = u."walletId" WHERE u.address = $1`,
      [address],
      20_000,
    );
    trackRow('user_data', signedIn.userDataId);
    expect(signedIn.walletType).toBe(walletType ?? null);
    if (walletType && webWallet) expect(signedIn.wallet).toBe('WebWallet');
    else expect(signedIn.wallet).not.toBe('WebWallet');
    if (!ownPages) return;
    const buy = walletPage(page, 'Buy');
    await expect(buy.getByRole('heading', { name: 'You spend' })).toBeVisible({ timeout: 30_000 });
    expect(await shownAddresses(page)).toEqual([]);

    // Back returns to the QR page it was opened from.
    await leaveBankPurchase(page, () => buy.getByRole('button', { name: 'Back' }).click());

    // With a tradable account the buy gets a real quote and an order on the wallet's own account.
    const { userDataId } = await makeTradeReady(page, address);
    await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
    // The wallet's own bank purchase (walletBuyFlowOn of fixtures/wallet-buy.ts: the switches walletTradePages and
    // walletBuyFlow, read from the test switch set and recorded): step 1 quotes the amount against the real API, and the
    // button opens only for the exact price of that amount. While it is off, /wallet/buy shows the earlier one-step
    // page, whose order the password twin below confirms; this case then skips the buy and goes on with the sell, which
    // does not depend on it.
    if (walletBuyFlowOn()) {
      const offer = await quoteInWallet(page, {
        open: () => openBankPurchase(page),
      });
      expect(await shownAddresses(page)).toEqual([]);
      await expect(walletPage(page, 'Buy').getByTestId('receiving-address')).toHaveCount(0);
      // Step 2 shows the bank details of exactly that quote, and the confirmation sets exactly that order to wait for
      // the payment on its own route (the money itself never moves in the harness).
      await transferAndConfirm(page, offer, address, async () => {
        expect(await shownAddresses(page)).toEqual([]);
      });
      expect(await shownAddresses(page)).toEqual([]);
      const done = walletPage(page, 'Buy');
      // "To the wallet" of the confirmation returns into the wallet.
      await done.getByRole('button', { name: toTheWallet() }).click();
      await expect(page).toHaveURL(/\/wallet(\?|$)/, { timeout: 30_000 });
    } else {
      await backToDesk(page, 'Receive');
    }
    await expectDesk(page);

    // The sell of 0.001 BTC must lie within the balance: above it the sell page shows no payment text (#2051, "a sell
    // above the wallet balance" below). The wallet is paid only now, after the buy's sign-in checks.
    await payForSale(address, 300_000);
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    // Sell: the tile opens the wallet's own page; the quote names a deposit address the page never shows.
    await addSellMail(userDataId);
    const deposit = await seedRegtestDeposit();
    const sellQuotes = recordQuotes(page, '/v1/sell/paymentInfos');
    await openSellFromDesk(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    const sell = walletPage(page, 'Sell');
    // The wallet's own bank sale (walletSellFlowOn of fixtures/wallet-sell.ts: the switches walletTradePages and
    // walletSellFlow, read from the test switch set and recorded): step 1 quotes the amount against the real API, names
    // what the wallet can spend, and its review opens only for the exact price. While it is off, /wallet/sell frames the
    // app's sell form.
    const ownSale = flow === 'own';
    if (ownSale) {
      await expect(sell.getByTestId('wallet-sell-primary')).toBeEnabled({ timeout: 60_000 });
    } else {
      await expect(sell.getByTestId('wallet-sell-info')).toContainText('Your wallet sends', { timeout: 60_000 });
    }
    await expect
      .poll(() => sellQuotes.some((quote) => quote.depositAddress === deposit), { timeout: 30_000 })
      .toBe(true);
    expect(await shownAddresses(page)).toEqual([]);
    if (ownSale) {
      await expect(sell.getByTestId('wallet-sell-limit')).toHaveText('Available 0.003 BTC');
      const review = await reviewSale(page);
      expect(await shownAddresses(page)).toEqual([]);
      await expect(review.getByRole('button', { name: 'Sell now' })).toBeEnabled();
    } else {
      await expect(sell.getByRole('button', { name: 'Click here once you have issued the transaction' })).toHaveCount(
        0,
      );
      await expect(sell.getByRole('button', { name: 'Complete transaction in your wallet' })).toBeVisible();
    }

    // A reload keeps the page: once the wallet is open again (reloadPrfWallet) it signs in on its own and shows the
    // amount (the form, while the wallet's own sale is off) again.
    await reloadPrfWallet(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/);
    if (ownSale) {
      await expect(walletPage(page, 'Sell').getByTestId('wallet-sell-primary')).toBeEnabled({ timeout: 60_000 });
    } else {
      await expect(walletPage(page, 'Sell').getByTestId('wallet-sell-info')).toBeVisible({ timeout: 60_000 });
    }
    expect(await shownAddresses(page)).toEqual([]);
  }

  // PW-TR-022: the switch walletBuyFlow (src/config/features/) off. The case runs in a build of the test switch set,
  // where it is on, so it switches it off itself with the runtime override `window.__dfxWalletBuyFlowOff`,
  // which only a development build and a build of the test switch set read (walletBuyFlowOn of
  // src/config/feature-flags.ts), as wallet-entry-points.spec.ts does for walletEntryPoints. /wallet/buy then holds the
  // app's buy form in the wallet's page: its amount field, a quote of the real API for the wallet's own account with its
  // payment details, and the order that quote's confirmation places; never the wallet's two steps or their fitted page.
  // It needs the wallet's own page (walletTradePages), followed and recorded like the tiles case.
  it("with walletBuyFlow off /wallet/buy holds the app's buy form in the wallet's page: a quote of the real API and its order", async ({
    page,
  }) => {
    test.setTimeout(420_000);
    await setWalletApiReachable(true);
    test.skip(
      !switchOn('walletTradePages'),
      'walletTradePages is off in the test switch set: the tile hands off to /buy',
    );
    // For every document of this page, so the reload of makeTradeReady keeps the position.
    await page.addInitScript(() => {
      (window as unknown as { __dfxWalletBuyFlowOff?: boolean }).__dfxWalletBuyFlowOff = true;
    });
    test.info().annotations.push({ type: 'switch', description: 'walletBuyFlow=off (runtime override)' });
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E buy app form wallet');
    const address = await openReceiveAddress(page);

    // The tile opens the wallet's own page with the app's form, and the visit signs the wallet's address in to DFX.
    await openBankPurchase(page);
    await expectBuyOpen(page, true);
    const buy = walletPage(page, 'Buy');
    await expect(buy.getByRole('heading', { name: 'You spend' })).toBeVisible({ timeout: 60_000 });
    const noOwnSteps = async () => {
      await expect(page.getByTestId('wallet-buy-form')).toHaveCount(0);
      await expect(page.getByTestId('wallet-buy-primary')).toHaveCount(0);
      await expect(page.locator('.wtk-fit')).toHaveCount(0);
      await expect(page.locator('main.passkey-fit-main')).toHaveCount(0);
    };
    await noOwnSteps();
    await leaveBankPurchase(page, () => buy.getByRole('button', { name: 'Back' }).click());

    // With a tradable account the form gets a real quote for the amount it starts with, on the wallet's own account.
    await makeTradeReady(page, address);
    await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
    const buyQuotes = recordQuotes<{ amount?: number; estimatedAmount?: number; iban?: string; isValid?: boolean }>(
      page,
      '/v1/buy/paymentInfos',
    );
    await openBankPurchase(page);
    await expectBuyOpen(page, true);
    await expect(buy.getByRole('heading', { name: 'Payment Information' })).toBeVisible({ timeout: 60_000 });
    await noOwnSteps();
    // The amount field of the app's form, with the amount the form starts with.
    const amount = buy.getByRole('spinbutton').first();
    await expect(amount).toBeVisible();
    const spent = Number(await amount.inputValue());
    expect(spent, 'the form starts with an amount').toBeGreaterThan(0);
    await expect
      .poll(
        () =>
          buyQuotes.some(
            (quote) =>
              quote.isValid === true &&
              Number(quote.amount) === spent &&
              Number(quote.estimatedAmount) > 0 &&
              Boolean(quote.iban),
          ),
        { message: `a valid quote of the real API for ${spent} with bank details`, timeout: 30_000 },
      )
      .toBe(true);
    expect(await shownAddresses(page)).toEqual([]);
    await expect(buy.getByTestId('receiving-address')).toHaveCount(0);

    // The confirmation of the app's form places the order on the wallet's own account and chain, and Finish returns
    // into the wallet.
    const confirmed = page.waitForResponse(
      (response) =>
        /\/v1\/buy\/paymentInfos\/\d+\/confirm$/.test(new URL(response.url()).pathname) &&
        response.request().method() === 'PUT',
      { timeout: 30_000 },
    );
    await buy.getByRole('button', { name: 'Click here once you have issued the transfer' }).click();
    expect((await confirmed).ok()).toBe(true);
    const order = await waitForRow<{ asset: string }>(
      `SELECT a."uniqueName" AS asset FROM buy b JOIN asset a ON a.id = b."assetId"
       JOIN "user" u ON u.id = b."userId" WHERE u.address = $1 ORDER BY b.id DESC LIMIT 1`,
      [address],
      20000,
    );
    expect(order.asset).toBe('BitcoinRegtest/BTC');
    await buy.getByRole('button', { name: 'Finish' }).click();
    await expect(page).toHaveURL(/\/wallet(\?|$)/, { timeout: 30_000 });
    await expectDesk(page);
  });

  // PW-TR-006, the password twin of the tiles case (PW-TR-001) above: a password account (a passkey without PRF) on the loc build against
  // the wallet-api of the loc build, whose DFX login the harness's `api` accepts (the `loc` login text). It follows the
  // password wallet on both sides of that build (passwordWalletOn with the loc wallet-api) and the app switch
  // walletTradePages: while that one is off, the tile hands off to the app's earlier /buy (expectBuyOpen) and the case
  // ends there.
  for (const flow of SALE_FLOWS) passwordTradeTilesCase(flow);

  function passwordTradeTilesCase(flow: SaleFlow): void {
    it(`for a password wallet the tiles open /wallet/buy and /wallet/sell, signed in with the wallet address, without an address${SALE_FLOW_TITLES[flow]}`, async ({
      page,
    }) => {
      await passwordTradeTiles(page, flow);
    });
  }

  async function passwordTradeTiles(page: Page, flow: SaleFlow): Promise<void> {
    test.setTimeout(420_000);
    await pickSaleFlow(page, flow);
    await setWalletApiReachable(true);
    if (!(await passwordWalletOn(page, 'E2E password trade switched off', 'loc'))) return;
    const ownPages = switchOn('walletTradePages');
    const device = await installPrfAuthenticator(page, { prf: false });
    const signIns: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth')
        signIns.push((request.postDataJSON() as { address: string }).address);
    });
    await openWallet(page);
    await registerPasswordWallet(page, 'E2E password trade wallet', PASSWORD_TRADE);
    // A new wallet receives on index 0, the same address the wallet signs in to DFX with.
    const address = await openReceiveAddress(page);

    await openBankPurchase(page);
    await expectBuyOpen(page, ownPages);
    await expect.poll(() => signIns.length, { timeout: 60_000 }).toBe(1);
    expect(signIns[0]).toBe(address);
    if (!ownPages) return;
    const buy = walletPage(page, 'Buy');
    await expect(buy.getByRole('heading', { name: 'You spend' })).toBeVisible({ timeout: 30_000 });
    expect(await shownAddresses(page)).toEqual([]);
    await leaveBankPurchase(page, () => buy.getByRole('button', { name: 'Back' }).click());

    // With a tradable account the buy gets a real quote and an order on the wallet's own account. After the reload of
    // makeTradeReady the password account asks for its password (after the passkey where the reload restores nothing).
    const { userDataId } = await makeTradeReady(page, address, [], {
      reopen: async (reloaded) => {
        const login = reloaded.getByText(SIGN_IN);
        const unlock = reloaded.getByRole('heading', { name: 'Unlock your wallet' });
        await expect(login.or(unlock)).toBeVisible({ timeout: 30_000 });
        if (await login.isVisible()) await reloaded.getByRole('button', { name: 'Log in' }).click();
        await expect(unlock).toBeVisible({ timeout: 30_000 });
        await reloaded.getByLabel('Password', { exact: true }).fill(PASSWORD_TRADE);
        await reloaded.getByRole('button', { name: 'Unlock' }).click();
      },
    });
    await expect(page).toHaveURL(/\/wallet\/receive(\?|$)/, { timeout: 30_000 });
    const openTile = () => openBankPurchase(page);
    const quoted = walletPage(page, 'Buy');
    if (switchOn('walletBuyFlow')) {
      // The wallet's own bank purchase (fixtures/wallet-buy.ts): the exact quote of its own request, its transfer and
      // the confirmation of exactly that quote on its own route.
      const offer = await quoteInWallet(page, { open: openTile });
      expect(await shownAddresses(page)).toEqual([]);
      await transferAndConfirm(page, offer, address, async () => {
        expect(await shownAddresses(page)).toEqual([]);
      });
      await quoted.getByRole('button', { name: toTheWallet() }).click();
    } else {
      const buyQuotes = recordQuotes(page, '/v1/buy/paymentInfos');
      await openTile();
      await expect(quoted.getByRole('heading', { name: 'Payment Information' })).toBeVisible({ timeout: 60_000 });
      expect(buyQuotes.length).toBeGreaterThan(0);
      expect(await shownAddresses(page)).toEqual([]);
      await expect(quoted.getByTestId('receiving-address')).toHaveCount(0);
      const confirmed = page.waitForResponse(
        (response) =>
          /\/v1\/buy\/paymentInfos\/\d+\/confirm$/.test(new URL(response.url()).pathname) &&
          response.request().method() === 'PUT',
        { timeout: 30_000 },
      );
      await quoted.getByRole('button', { name: 'Click here once you have issued the transfer' }).click();
      expect((await confirmed).ok()).toBe(true);
      const order = await waitForRow<{ asset: string }>(
        `SELECT a."uniqueName" AS asset FROM buy b JOIN asset a ON a.id = b."assetId"
         JOIN "user" u ON u.id = b."userId" WHERE u.address = $1 ORDER BY b.id DESC LIMIT 1`,
        [address],
        20000,
      );
      expect(order.asset).toBe('BitcoinRegtest/BTC');
      await quoted.getByRole('button', { name: 'Finish' }).click();
    }
    await expect(page).toHaveURL(/\/wallet(\?|$)/, { timeout: 30_000 });
    await expectDesk(page);

    // Fund the wallet, then sell: the tile opens the wallet's own page; the quote names a deposit address the page
    // never shows.
    await payForSale(address, 300_000);
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);
    await addSellMail(userDataId);
    const deposit = await seedRegtestDeposit();
    const sellQuotes = recordQuotes(page, '/v1/sell/paymentInfos');
    await openSellFromDesk(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    const sell = walletPage(page, 'Sell');
    // The wallet's own bank sale or, with the switch off, the app's sell form in the page (as in the case above).
    if (flow === 'own') {
      await expect(sell.getByTestId('wallet-sell-primary')).toBeEnabled({ timeout: 60_000 });
      await expect
        .poll(() => sellQuotes.some((quote) => quote.depositAddress === deposit), { timeout: 30_000 })
        .toBe(true);
      expect(await shownAddresses(page)).toEqual([]);
      const review = await reviewSale(page);
      await expect(review.getByRole('button', { name: 'Sell now' })).toBeEnabled();
      expect(await shownAddresses(page)).toEqual([]);
    } else {
      await expect(sell.getByTestId('wallet-sell-info')).toContainText('Your wallet sends', { timeout: 60_000 });
      await expect
        .poll(() => sellQuotes.some((quote) => quote.depositAddress === deposit), { timeout: 30_000 })
        .toBe(true);
      expect(await shownAddresses(page)).toEqual([]);
      await expect(sell.getByRole('button', { name: 'Click here once you have issued the transaction' })).toHaveCount(
        0,
      );
      await expect(sell.getByRole('button', { name: 'Complete transaction in your wallet' })).toBeVisible();
    }
    // The DFX sign-ins of this visit were all the wallet's own login address.
    expect(new Set(signIns)).toEqual(new Set([address]));
  }

  it('the buy and sell pages say they are not available while the DFX API trades nothing on the wallet chain', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await setWalletApiReachable(true);
    // The notices are those of the wallet's own pages, so the case follows the app switch walletTradePages
    // (fixtures/feature-switches.ts), recorded, as the password twin above does: while it is off, the tile hands off to
    // the app's earlier /buy (expectBuyOpen) instead of the wallet's buy page with its notice, and the case ends there.
    const ownPages = switchOn('walletTradePages');
    await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E closed trade wallet');
    await openReceiveAddress(page);

    // Starting state: the API buys and sells no regtest BTC, the only asset of the wallet's chain.
    const { jwt } = await loginAs('Admin');
    const btc = await storedRegtestBtc();
    await setRegtestBtc(jwt, btc.id, { buyable: false, sellable: false });
    try {
      expect(await reportedRegtestBtc()).toMatchObject({ buyable: false, sellable: false });
      const buyQuotes = recordQuotes(page, '/v1/buy/paymentInfos');
      const sellQuotes = recordQuotes(page, '/v1/sell/paymentInfos');

      // Buy: the tile signs in and opens the page, which says so instead of an empty form.
      await openBankPurchase(page);
      await expectBuyOpen(page, ownPages);
      if (!ownPages) return;
      const buy = walletPage(page, 'Buy');
      await expect(buy.getByTestId('wallet-trade-unavailable')).toHaveText(
        'Buying into this wallet is not available yet.',
        { timeout: 60_000 },
      );
      await expect(buy.getByRole('heading', { name: 'You spend' })).toHaveCount(0);
      await leaveBankPurchase(page, () => buy.getByRole('button', { name: 'Back' }).click());
      await backToDesk(page, 'Receive');

      // Sell: the same, and also after a reload.
      await openSellFromDesk(page);
      await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
      const notice = () => walletPage(page, 'Sell').getByTestId('wallet-trade-unavailable');
      await expect(notice()).toHaveText('Selling from this wallet is not available yet.', { timeout: 60_000 });
      await expect(walletPage(page, 'Sell').getByTestId('wallet-sell-info')).toHaveCount(0);
      await reloadPrfWallet(page);
      await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/);
      await expect(notice()).toHaveText('Selling from this wallet is not available yet.', { timeout: 60_000 });

      expect(buyQuotes).toEqual([]);
      expect(sellQuotes).toEqual([]);
      expect(await shownAddresses(page)).toEqual([]);
    } finally {
      await setRegtestBtc(jwt, btc.id, { buyable: btc.buyable, sellable: btc.sellable });
    }
  });

  // With the wallet's own sale (walletSellFlowOn) the account row and its menu offer the IBANs; while it is off, the app's
  // sell form and its dialog do.
  for (const flow of SALE_FLOWS) ibanOverSessionCase(flow);

  function ibanOverSessionCase(flow: SaleFlow): void {
    it(`/wallet/sell offers the wallet account's IBAN when a DFX session of another account was open before${SALE_FLOW_TITLES[flow]}`, async ({
      page,
    }) => {
      await ibanOverSession(page, flow);
    });
  }

  async function ibanOverSession(page: Page, flow: SaleFlow): Promise<void> {
    test.setTimeout(360_000);
    await pickSaleFlow(page, flow);
    const ownSale = flow === 'own';
    await setWalletApiReachable(true);
    await installPrfAuthenticator(page);
    const isSignIn = (request: Request) =>
      request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth';
    const signIns: string[] = [];
    const signInBearers: boolean[] = [];
    const signInAnswers: { address: string; status: number }[] = [];
    page.on('request', (request) => {
      if (!isSignIn(request)) return;
      signIns.push((request.postDataJSON() as { address: string }).address);
      // The SDK sends Authorization on every call, empty without a token.
      signInBearers.push((request.headers()['authorization'] ?? '').startsWith('Bearer '));
    });
    page.on('response', (response) => {
      if (!isSignIn(response.request())) return;
      signInAnswers.push({
        address: (response.request().postDataJSON() as { address: string }).address,
        status: response.status(),
      });
    });

    // The wallet's first visit to the sell page signs it in to DFX; its account then gets an IBAN of its own.
    await openWallet(page);
    await registerWallet(page, 'E2E sell over another session');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await openSellFromDesk(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    // No DFX session is open yet, so the sign-in goes without a bearer and is answered at once.
    await expect.poll(() => signInAnswers, { timeout: 60_000 }).toEqual([{ address, status: 201 }]);
    expect(signIns).toEqual([address]);
    const walletUser = await waitForRow<{ userDataId: number }>(
      `SELECT "userDataId" AS "userDataId" FROM "user" WHERE address = $1`,
      [address],
      30000,
    );
    trackRow('user_data', walletUser.userDataId);
    await queryRows(`UPDATE user_data SET "kycLevel" = 50, "depositLimit" = 1000000 WHERE id = $1`, [
      walletUser.userDataId,
    ]);
    await ensurePersonalDataComplete(walletUser.userDataId, {});
    const walletJwt = await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'));
    expect(walletJwt).toBeTruthy();
    await createBankAccount(walletJwt as string, { iban: TEST_IBAN, label: 'Wallet own BA' });

    // Another DFX account, with an IBAN of its own, has its session open in this browser before the wallet opens again.
    // It signs in with a wallet address: an account of a mail sign-in alone is KYC only, and the API gives such an
    // account no IBAN (POST /v1/bankAccount answers 400).
    const otherAccount = await createUser({ tag: 'passkey-sell-other-session', kycLevel: 50 });
    await createBankAccount(otherAccount.jwt, { iban: TEST_COUNTERPARTY_IBAN, label: 'Other account BA' });

    // The page starts with the other account's session, which loads that account's IBANs; then the wallet opens.
    const accountLists: string[] = [];
    page.on('response', async (response) => {
      if (new URL(response.url()).pathname !== '/v1/bankAccount' || response.request().method() !== 'GET') return;
      accountLists.push(await response.text().catch(() => ''));
    });
    await gotoWithSession(page, `${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`, otherAccount.jwt);
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(() => accountLists.some((list) => list.includes('Other account BA')), { timeout: 30_000 })
      .toBe(true);
    await loginWallet(page);

    // The sell tile asks before it signs the wallet in over that session; after Continue the page shows the form with
    // the wallet account's IBAN.
    await openSellFromDesk(page);
    const replace = page.getByRole('dialog', { name: 'Switch your DFX login?' });
    await expect(replace).toBeVisible({ timeout: 30_000 });
    expect(signIns).toEqual([address]);
    await replace.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    // A sign-in that replaces the open session goes without its bearer from the start (passkey-dfx-account.ts, the
    // request of the 409 repeat of sign-in-challenge.hook.ts), so the API never adds the address to the other account
    // and opens the wallet's own session at once.
    await expect
      .poll(() => signInAnswers, { timeout: 60_000 })
      .toEqual([
        { address, status: 201 },
        { address, status: 201 },
      ]);
    expect(signIns).toEqual([address, address]);
    expect(signInBearers, 'neither sign-in carried a bearer').toEqual([false, false]);
    const sell = walletPage(page, 'Sell');
    if (ownSale) {
      // The account row offers the wallet account's IBAN; its menu at the row lists only that account's.
      const row = sell.getByTestId('wallet-sell-account').getByRole('button', { name: /Payout to/ });
      await expect(row).toContainText(ibanTextPattern(TEST_IBAN), { timeout: 60_000 });
      await expect(sell.getByTestId('wallet-sell-load-failed')).toHaveCount(0);
      await row.click();
      const menu = sell.getByRole('listbox', { name: 'Payout account' });
      await expect(menu.getByText('Wallet own BA')).toBeVisible();
      await expect(menu.getByText('Other account BA')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      expect(await shownAddresses(page)).toEqual([]);
      return;
    }
    await expect(sell.getByRole('heading', { name: 'You spend' })).toBeVisible({ timeout: 60_000 });
    await expect(sell.getByTestId('sell-form-load-failed')).toHaveCount(0);
    const ibanButton = sell.getByRole('button').filter({ hasText: 'Wallet own BA' });
    await expect(ibanButton).toBeVisible({ timeout: 30_000 });
    await expect(sell.getByText('Other account BA')).toHaveCount(0);
    await ibanButton.click();
    const ibanDialog = page.getByRole('dialog', { name: 'Select payment account' });
    await expect(ibanDialog.getByText('Wallet own BA')).toBeVisible();
    await expect(ibanDialog.getByText('Other account BA')).toHaveCount(0);
    expect(await shownAddresses(page)).toEqual([]);
  }

  it('Cancel keeps the DFX session of another account and signs the wallet in nowhere', async ({ page }) => {
    test.setTimeout(240_000);
    await setWalletApiReachable(true);
    await installPrfAuthenticator(page);
    const signIns: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth')
        signIns.push((request.postDataJSON() as { address: string }).address);
    });

    // a mail sign-in has opened a DFX session of the mail account in this browser
    const email = testEmail('passkey-cancel-over-session');
    await requestMailLogin(email);
    const mailSession = await completeMailLogin(email);
    const mailAccount = await waitForRow<{ id: number }>(`SELECT id FROM user_data WHERE mail = $1`, [email], 20000);
    trackRow('user_data', mailAccount.id);
    await ensurePasskeyPage();
    await gotoWithSession(page, `${PASSKEY_PAGE_ORIGIN}/wallet?lang=en`, mailSession);
    await expect(page.getByText(SIGN_IN)).toBeVisible({ timeout: 30_000 });
    await registerWallet(page, 'E2E cancel over a session');

    // Bank purchase asks; Cancel leaves the customer on Receive, still signed in with the mail account. DFX does not know
    // this wallet yet, so the question follows what the DFX API allows that account.
    const { question } = await followAccountChoice(mailSession);
    await chooseDeskAction(page, 'Receive');
    await openBankPurchase(page);
    const replace = page.getByRole('dialog', { name: question });
    await expect(replace).toBeVisible({ timeout: 30_000 });
    await replace.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(replace).toHaveCount(0);
    // The glass design buys from the welcome view of the empty wallet or from the selection, not from Receive.
    await expect(page).toHaveURL(glassOn() ? /\/wallet(\/receive\/choice)?(\?|$)/ : /\/wallet\/receive(\?|$)/);

    // /wallet/buy reached without its tile (browser history, a link inside the app) asks as well; Cancel leads back to
    // Receive
    await page.evaluate(() => {
      window.history.pushState({}, '', '/wallet/buy?lang=en');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(replace).toBeVisible({ timeout: 60_000 });
    await replace.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page).toHaveURL(glassOn() ? /\/wallet\/receive\/choice(\?|$)/ : /\/wallet\/receive(\?|$)/, {
      timeout: 30_000,
    });

    expect(signIns).toEqual([]);
    expect(await page.evaluate(() => window.localStorage.getItem('dfx.authenticationToken'))).toBe(mailSession);
  });

  // Both positions of the switch walletSellFlow: the wallet's own sale as the test switch set has it (skipped while the
  // set has it off), and the app's sell form in the page with the runtime switch-off (sellFlowOff), as a build with the
  // switch off has it.
  for (const flow of SALE_FLOWS) {
    it(`a sell on /wallet/sell is paid by the wallet itself to the quoted deposit address${SALE_FLOW_TITLES[flow]}`, async ({
      page,
    }) => {
      test.setTimeout(420_000);
      await pickSaleFlow(page, flow);
      await paidSaleCase(page, flow);
    });
  }

  async function paidSaleCase(page: Page, flow: SaleFlow): Promise<void> {
    await setWalletApiReachable(true);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E sell wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payForSale(address, 300_000);
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    // The first visit signs the wallet in; the account then gets what a sell needs.
    await openSellFromDesk(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    const deposit = await seedRegtestDeposit();
    const quotes = recordQuotes(page, '/v1/sell/paymentInfos');
    await makeTradeReady(page, address, [], { sell: true });

    const sell = walletPage(page, 'Sell');
    if (flow === 'own') {
      await expect(sell.getByTestId('wallet-sell-primary')).toBeEnabled({ timeout: 60_000 });
    } else {
      await expect(sell.getByTestId('wallet-sell-info')).toBeVisible({ timeout: 60_000 });
    }
    await expect.poll(() => quotes.some((quote) => quote.depositAddress === deposit), { timeout: 30_000 }).toBe(true);

    if (flow === 'own') {
      // The review shows what the quote says, then Sell now pays it; the confirmation's title is the payment's state at
      // wallet-api, and the payout waits for DFX.
      const review = await reviewSale(page);
      // The page's default amount of 0.001 BTC, as the quote was asked for.
      await expect(review.getByTestId('wallet-sell-send')).toContainText('0.001 BTC');
      await expect(review.getByTestId('wallet-sell-payout')).toContainText(ibanTextPattern(TEST_IBAN));
      await expect(review.getByTestId('wallet-sell-network')).toContainText('Set when sending');
      expect(await shownAddresses(page)).toEqual([]);
      await review.getByRole('button', { name: 'Sell now' }).click();
      const done = page.getByTestId('wallet-sell-done');
      await expect(done).toBeVisible({ timeout: 90_000 });
      await expect(done.getByTestId('wallet-sell-done-title')).toHaveText(
        glassOn()
          ? /^(Sale is being sent to DFX|Bitcoin sent to DFX|Sale confirmed, DFX is processing it)$/
          : /^(Sale is being sent to DFX|Sale waits for confirmation|Sale confirmed, DFX is processing it)$/,
        { timeout: 30_000 },
      );
      await expectSaleOnItsWay(done);
    } else {
      await sell.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      await expect(page.getByText(/Nice! You are all set!/)).toBeVisible({ timeout: 90_000 });
    }
    expect(await shownAddresses(page)).toEqual([]);

    // wallet-api prepared, the device signed and the sync service broadcast the payment to the deposit address.
    const [sent] = await waitFor(
      'the sell payment to be broadcast',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent.destination).toBe(deposit);
    // The wallet's own sale pays exactly the amount its review showed: 0.001 BTC.
    if (flow === 'own') expect(sent.amount).toBe('100000');
    expect(await mempoolTxids()).toContain(sent.txid);

    // "To the wallet" of the confirmation, or Close of the app's completion, returns to the wallet, not to the app's
    // account page.
    await page.getByRole('button', { name: flow === 'own' ? toTheWallet() : 'Close' }).click();
    await expect(page).toHaveURL(/\/wallet(\?|$)/);
    await expectDesk(page);

    // The production case of 15 December 2026: the payment of the sale is a sale from the first second, in the list and
    // on its page, never "Sent" with DFX's deposit address as its recipient.
    const history = page.getByRole('region', { name: 'History' });
    const sold = history.getByRole('button').filter({ hasText: 'Sold' });
    await reloadUntilShown(page, sold.filter({ hasText: 'Sale waits for confirmation' }));
    await expandHistory(page);
    await expect(sold).toHaveCount(1);
    await expect(sold).toContainText(/≈ \+\d+(\.\d{1,2})? [A-Z]{3}/);
    await expect(history.getByRole('button').filter({ hasText: /Sent|Bitcoin gesendet/ })).toHaveCount(0);
    await sold.click();
    await expect(page.getByRole('heading', { level: 1, name: /Sale of Bitcoin|Sold/ })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('Proceeds', { exact: true })).toBeVisible();
    await expect(page.getByText(/about \d+(\.\d{1,2})? [A-Z]{3}/)).toBeVisible();
    await expect(page.getByText('Payout account', { exact: true })).toBeVisible();
    await expect(page.getByText('Recipient', { exact: true })).toHaveCount(0);
    await expect(page.getByText(deposit)).toHaveCount(0);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expectDesk(page);

    // In a block, DFX not done yet: still a sale.
    await mineBlocks(1);
    await expect.poll(() => receivedSats(deposit, 1), { timeout: 60_000 }).toBeGreaterThan(0);
    await reloadUntilShown(page, sold.filter({ hasNotText: 'Sale waits for confirmation' }));
    await expandHistory(page);
    await expect(sold).toHaveCount(1);
    await expect(history.getByRole('button').filter({ hasText: /Sent|Bitcoin gesendet/ })).toHaveCount(0);
  }

  it('a sell above the wallet balance is blocked on the page, one without room for the fee is refused by wallet-api (switch walletSellFlow off)', async ({
    page,
  }) => {
    test.setTimeout(420_000);
    await sellFlowOff(page);
    await setWalletApiReachable(true);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E sell balance wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    // Exactly the page's default amount of 0.001 BTC: it fits the balance, but not together with the network fee.
    await payForSale(address, 100_000);
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    await openSellFromDesk(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    const deposit = await seedRegtestDeposit();
    const quotes = recordQuotes(page, '/v1/sell/paymentInfos');
    await makeTradeReady(page, address, [], { sell: true });

    const sell = walletPage(page, 'Sell');
    const confirm = sell.getByRole('button', { name: 'Complete transaction in your wallet' });
    const amountField = sell.getByRole('spinbutton').first();
    await expect(sell.getByTestId('wallet-sell-info')).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => quotes.some((quote) => quote.depositAddress === deposit), { timeout: 30_000 }).toBe(true);
    // No MAX on the wallet's page: the whole balance can never be paid with the fee on top.
    await expect(sell.getByRole('button', { name: 'MAX' })).toHaveCount(0);

    // More than the balance: the page names the balance and confirm stays blocked.
    await amountField.fill('0.002');
    await expect(sell.getByText('Entered amount is higher than available balance of 0.001 BTC')).toBeVisible({
      timeout: 60_000,
    });
    await expect(confirm).toBeDisabled();
    // One state: the quote's rate as information, but no payment text and no general error next to the message.
    await expect(sell.locator('.dfx-wallet-rate-metric strong')).toHaveText(/\d.*\/BTC$/);
    await expect(sell.getByTestId('wallet-sell-info')).toHaveCount(0);
    await expect(sell.getByText('Something went wrong', { exact: false })).toHaveCount(0);

    // The whole balance: the page lets it through, and wallet-api refuses to prepare it because the fee does not fit.
    // Its sentence shows, the quote keeps its rate (no "Exchange rate —"), and nothing leaves the wallet.
    await amountField.fill('0.001');
    await expect(sell.getByText(/Entered amount is higher than available balance/)).toHaveCount(0, { timeout: 60_000 });
    await expect(confirm).toBeEnabled({ timeout: 60_000 });
    await confirm.click();
    const refused = sell.getByTestId('wallet-sell-error');
    await expect(refused).toHaveText(
      /^Your balance is not enough for this (amount and the network fee|\(including the network fee\))\.$/,
      { timeout: 90_000 },
    );
    await expect(refused).not.toContainText('InsufficientFunds');
    await expect(sell.getByText('Something went wrong', { exact: false })).toHaveCount(0);
    const rate = sell.locator('.dfx-wallet-rate-metric strong');
    await expect(rate).toHaveText(/\d.*\/BTC$/);
    await expect(sell.locator('.dfx-wallet-rate-summary-unavailable')).toHaveCount(0);
    await expect(confirm).toBeVisible();
    expect(await outgoingTransactions(account!.wallet_account_id)).toEqual([]);
    expect(await shownAddresses(page)).toEqual([]);
  });

  it("the wallet's own sale blocks an amount above the balance, and wallet-api refuses one without room for the fee", async ({
    page,
  }) => {
    test.setTimeout(420_000);
    test.skip(!walletSellFlowOn(), WALLET_SELL_FLOW_OFF);
    await setWalletApiReachable(true);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E own sale balance wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    // Exactly the page's default amount of 0.001 BTC: it fits the balance, but not together with the network fee.
    await payForSale(address, 100_000);
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    await openSellFromDesk(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    const deposit = await seedRegtestDeposit();
    const quotes = recordQuotes(page, '/v1/sell/paymentInfos');
    await makeTradeReady(page, address, [], { sell: true });

    const sell = walletPage(page, 'Sell');
    const primary = sell.getByTestId('wallet-sell-primary');
    const amountField = sell.getByRole('textbox', { name: 'You sell' });
    await expect(primary).toBeEnabled({ timeout: 60_000 });
    await expect.poll(() => quotes.some((quote) => quote.depositAddress === deposit), { timeout: 30_000 }).toBe(true);
    await expect(sell.getByTestId('wallet-sell-limit')).toHaveText('Available 0.001 BTC');

    // More than the balance: the page names the balance, asks DFX for no quote of that amount and sells nothing.
    // Every request of a quote is recorded, none is intercepted; the wait covers the typing pause before a request
    // (SELL_QUOTE_DEBOUNCE_MS of wallet-sell-quote.hook.ts, 500 ms) several times over.
    const asked: string[] = [];
    const recordAsked = (request: Request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname === '/v1/sell/paymentInfos')
        asked.push(request.postData() ?? '');
    };
    page.on('request', recordAsked);
    await amountField.fill('0.002');
    if (glassOn()) {
      // The reason stands beside the label, the balance below; the main button leads back to the amount.
      await expect(sell.locator('#wallet-sell-amount-note')).toHaveText("You don't have that much available");
      await expect(sell.getByTestId('wallet-sell-limit')).toHaveText('Available 0.001 BTC');
      await page.waitForTimeout(3_000);
      await primary.click();
      await expect(amountField).toBeFocused();
    } else {
      await expect(sell.getByTestId('wallet-sell-limit')).toHaveText('More than your balance of 0.001 BTC');
      await expect(primary).toBeDisabled();
      await page.waitForTimeout(3_000);
      await expect(primary).toBeDisabled();
    }
    page.off('request', recordAsked);
    expect(asked, 'no quote request for an amount above the balance').toEqual([]);

    // A typed sign and a ninth decimal are refused: the field keeps its amount.
    for (const typed of ['-0.001', '0.000000001']) {
      await amountField.fill(typed);
      await expect(amountField).toHaveValue('0.002');
    }

    // The whole balance: the page lets it through, and wallet-api refuses to prepare it because the fee does not fit.
    // Its sentence shows on the review, and nothing leaves the wallet.
    await amountField.fill('0.001');
    const review = await reviewSale(page);
    await review.getByRole('button', { name: 'Sell now' }).click();
    const refused = review.getByTestId('wallet-sell-send-error');
    await expect(refused).toHaveText(
      /^Your balance is not enough for this (amount and the network fee|\(including the network fee\))\.$/,
      { timeout: 90_000 },
    );
    await expect(refused).not.toContainText('InsufficientFunds');
    expect(await outgoingTransactions(account!.wallet_account_id)).toEqual([]);
    expect(await shownAddresses(page)).toEqual([]);
    // The one way back at the top left returns to step 1 with its amount.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(sell.getByRole('textbox', { name: 'You sell' })).toHaveValue('0.001');
  });

  it('a sell whose submission got no answer is kept, survives leaving the page and is submitted again once (switch walletSellFlow off)', async ({
    page,
  }) => {
    test.setTimeout(480_000);
    await sellFlowOff(page);
    await setWalletApiReachable(true);
    const device = await installPrfAuthenticator(page);
    const signIns: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/auth')
        signIns.push((request.postDataJSON() as { address: string }).address);
    });
    await openWallet(page);
    await registerWallet(page, 'E2E kept sell wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payForSale(address, 300_000);
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    // The DFX sign-in fails (the API does not hand out the message to sign). The tile signs in before it opens the
    // page, so it stays on Send and says so there.
    await page.route('**/v1/auth/signMessage*', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 503, message: 'Service Unavailable' }),
      }),
    );
    await openSellFromDesk(page);
    const unreachable = glassOn()
      ? page.getByText('DFX could not be reached', { exact: true })
      : page.getByTestId('passkey-send-dfx');
    await expect(unreachable).toBeVisible({ timeout: 60_000 });
    await expectSellOrigin(page);

    // Opened directly (a link inside the app, no reload), the sell page signs in on its own; that sign-in fails too:
    // the page says so, the wallet is untouched, and Try again signs in with the wallet's address.
    await page.evaluate(() => {
      window.history.pushState({}, '', '/wallet/sell');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 30_000 });
    const signInFailed = walletPage(page, 'Sell').getByTestId('passkey-trade-dfx');
    await expect(signInFailed).toBeVisible({ timeout: 60_000 });
    expect(signIns).toEqual([]);
    await page.unroute('**/v1/auth/signMessage*');
    await signInFailed.getByRole('button', { name: 'Try again' }).click();
    await expect(signInFailed).toHaveCount(0, { timeout: 60_000 });
    await expect.poll(() => signIns, { timeout: 60_000 }).toEqual([address]);

    // Two IBANs on the account; the second one is chosen in the dialog the wallet's sell page opens.
    const deposit = await seedRegtestDeposit();
    const quotes = recordQuotes(page, '/v1/sell/paymentInfos');
    await makeTradeReady(page, address, [{ iban: TEST_COUNTERPARTY_IBAN, label: 'Wallet trade second BA' }], {
      sell: true,
    });
    const sell = walletPage(page, 'Sell');
    // With two IBANs and neither of them the default, the form chooses none (BankAccountSelector): it asks for one, and
    // without an IBAN there is no quote and no payment information yet.
    const ibanButton = sell.getByRole('button').filter({ hasText: 'Add or select your IBAN' });
    await expect(ibanButton).toBeVisible({ timeout: 60_000 });
    await expect(sell.getByRole('heading', { name: 'You spend' })).toBeVisible();
    await expect(sell.getByTestId('wallet-sell-info')).toHaveCount(0);
    const ibanDialog = page.getByRole('dialog', { name: 'Select payment account' });
    const amountField = sell.getByRole('spinbutton').first();
    const amountBefore = await amountField.inputValue();

    // The dialog lies opaque over the form (#1905), and each way back returns to the form as it was: the close
    // control, Escape and a click on the backdrop beside the card.
    await ibanButton.click();
    await expect(ibanDialog).toBeVisible();
    const dialogBackground = switchOn('walletGlassDesign') ? 'rgb(242, 242, 247)' : 'rgb(255, 255, 255)';
    await expect(ibanDialog).toHaveCSS('background-color', dialogBackground);
    await ibanDialog.getByRole('button', { name: 'Close' }).click();
    await expect(ibanDialog).toHaveCount(0);
    await ibanButton.click();
    await expect(ibanDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(ibanDialog).toHaveCount(0);
    await ibanButton.click();
    await expect(ibanDialog).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(ibanDialog).toHaveCount(0);
    await expect(amountField).toHaveValue(amountBefore);
    await expect(ibanButton).toBeVisible();

    // Two IBANs on the account; the second one is chosen in the dialog.
    await ibanButton.click();
    await expect(ibanDialog).toBeVisible();
    await ibanDialog.getByText('Wallet trade second BA').click();
    await expect(ibanDialog).toHaveCount(0);
    await expect(sell.getByRole('button').filter({ hasText: 'Wallet trade second BA' })).toBeVisible();
    await expect(sell.getByTestId('wallet-sell-info')).toContainText('Your wallet sends', { timeout: 60_000 });
    await expect(sell.getByTestId('wallet-sell-info')).toContainText(ibanTextPattern(TEST_COUNTERPARTY_IBAN));
    await expect.poll(() => quotes.some((quote) => quote.depositAddress === deposit), { timeout: 30_000 }).toBe(true);

    // wallet-api goes away the moment the signed payment is submitted: front-api answers 503 and nobody can tell
    // whether it was sent. The page keeps that payment and offers only Try again.
    let cut = false;
    const submit = (url: URL) => url.pathname.endsWith('/bitcoin/BitcoinRegtest/submit');
    await page.route(submit, async (route) => {
      if (!cut && route.request().method() === 'POST') {
        cut = true;
        await setWalletApiReachable(false);
      }
      await route.continue();
    });
    try {
      await sell.getByRole('button', { name: 'Complete transaction in your wallet' }).click();
      const kept = sell.getByTestId('sell-kept-payment');
      await expect(kept).toContainText('The payment may have been sent.', { timeout: 90_000 });
      await expect(kept).toContainText('Try again submits this same payment again.');
      await expect(sell.getByTestId('sell-kept-order')).toContainText(ibanTextPattern(TEST_COUNTERPARTY_IBAN));
    } finally {
      await setWalletApiReachable(true);
      await page.unroute(submit);
    }
    expect(cut).toBe(true);
    expect(await outgoingTransactions(account!.wallet_account_id)).toEqual([]);
    const order = await sell.getByTestId('sell-kept-order').innerText();
    expect(await shownAddresses(page)).toEqual([]);

    // Leaving the page and coming back shows the same kept order, not a new form.
    await page.goBack();
    await reopenSell(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 30_000 });
    const reopened = walletPage(page, 'Sell');
    await expect(reopened.getByTestId('sell-kept-order')).toHaveText(order, { timeout: 60_000 });
    await expect(reopened.getByTestId('wallet-sell-info')).toHaveCount(0);

    // Try again submits the kept payment: exactly one transaction leaves the wallet, to the quoted deposit.
    await reopened.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText(/Nice! You are all set!/)).toBeVisible({ timeout: 90_000 });
    const sent = await waitFor(
      'the kept sell payment to be broadcast',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toHaveLength(1);
    expect(sent[0].destination).toBe(deposit);
    expect(await mempoolTxids()).toContain(sent[0].txid);
  });

  it("the wallet's own sale keeps a payment whose submission got no answer, and submits it again once", async ({
    page,
  }) => {
    test.setTimeout(480_000);
    test.skip(!walletSellFlowOn(), WALLET_SELL_FLOW_OFF);
    await setWalletApiReachable(true);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E own sale kept wallet');
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payForSale(address, 300_000);
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    await openSellFromDesk(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    const deposit = await seedRegtestDeposit();
    const quotes = recordQuotes(page, '/v1/sell/paymentInfos');
    await makeTradeReady(page, address, [{ iban: TEST_COUNTERPARTY_IBAN, label: 'Wallet trade second BA' }], {
      sell: true,
    });
    const sell = walletPage(page, 'Sell');
    // Two IBANs and neither the default: the page chooses none, asks for one and quotes nothing yet.
    const row = sell.getByTestId('wallet-sell-account').getByRole('button', { name: /Payout to/ });
    await expect(row).toContainText('Choose an account', { timeout: 60_000 });
    await expect(sell.getByTestId('wallet-sell-primary')).toBeDisabled();
    const amountField = sell.getByRole('textbox', { name: 'You sell' });
    const amountBefore = await amountField.inputValue();

    // The menu opens at the row, never as a sheet; Escape and a press beside it close it, the form as it was.
    const menu = sell.getByRole('listbox', { name: 'Payout account' });
    await row.click();
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await row.click();
    await expect(menu).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(menu).toHaveCount(0);
    await expect(amountField).toHaveValue(amountBefore);

    // The second IBAN, chosen in the menu, is the one the quote pays out to.
    await row.click();
    await menu.getByRole('option', { name: /Wallet trade second BA/ }).click();
    await expect(menu).toHaveCount(0);
    await expect(row).toContainText(ibanTextPattern(TEST_COUNTERPARTY_IBAN));
    const review = await reviewSale(page);
    await expect(review.getByTestId('wallet-sell-payout')).toContainText(ibanTextPattern(TEST_COUNTERPARTY_IBAN));
    await expect.poll(() => quotes.some((quote) => quote.depositAddress === deposit), { timeout: 30_000 }).toBe(true);

    // wallet-api goes away the moment the signed payment is submitted: front-api answers 503 and nobody can tell
    // whether it was sent. The page keeps that payment and offers only Try again.
    let cut = false;
    const submit = (url: URL) => url.pathname.endsWith('/bitcoin/BitcoinRegtest/submit');
    await page.route(submit, async (route) => {
      if (!cut && route.request().method() === 'POST') {
        cut = true;
        await setWalletApiReachable(false);
      }
      await route.continue();
    });
    const kept = page.getByTestId('sell-kept-payment');
    const keptOrder = page.getByTestId('sell-kept-order');
    try {
      await review.getByRole('button', { name: 'Sell now' }).click();
      await expect(kept).toContainText('The payment may have been sent.', { timeout: 90_000 });
      await expect(kept).toContainText('Try again submits this same payment again.');
      await expect(keptOrder).toContainText(ibanTextPattern(TEST_COUNTERPARTY_IBAN));
    } finally {
      await setWalletApiReachable(true);
      await page.unroute(submit);
    }
    expect(cut).toBe(true);
    expect(await outgoingTransactions(account!.wallet_account_id)).toEqual([]);
    const order = await keptOrder.innerText();
    expect(await shownAddresses(page)).toEqual([]);

    // Leaving the page and coming back shows the same kept order, not a new amount.
    await page.goBack();
    await reopenSell(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 30_000 });
    // Read as `order` was: the row's label and value are blocks of their own, which innerText separates by a line break
    // and textContent, the default of toHaveText, does not.
    await expect(keptOrder).toHaveText(order, { timeout: 60_000, useInnerText: true });
    await expect(page.getByTestId('wallet-sell-form')).toHaveCount(0);

    // Try again submits the kept payment: exactly one transaction leaves the wallet, to the quoted deposit.
    await page.getByTestId('wallet-sell-resubmit').click();
    await expect(page.getByTestId('wallet-sell-done')).toBeVisible({ timeout: 90_000 });
    const sent = await waitFor(
      'the kept sale to be broadcast',
      () => outgoingTransactions(account!.wallet_account_id),
      (rows) => rows[0]?.status === 'broadcast',
    );
    expect(sent).toHaveLength(1);
    expect(sent[0].destination).toBe(deposit);
    expect(await mempoolTxids()).toContain(sent[0].txid);
  });

  it("the wallet's own sale leaves a kept payment the Bitcoin network refuses with an open outcome and offers no new sale", async ({
    page,
  }) => {
    test.setTimeout(480_000);
    test.skip(!walletSellFlowOn(), WALLET_SELL_FLOW_OFF);
    await setWalletApiReachable(true);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E own sale refused wallet');
    const mnemonic = await recoveryWords(page);
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payForSale(address, 300_000);
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    await openSellFromDesk(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    const deposit = await seedRegtestDeposit();
    const quotes = recordQuotes(page, '/v1/sell/paymentInfos');
    await makeTradeReady(page, address, [], { sell: true });
    const review = await reviewSale(page);
    await expect.poll(() => quotes.some((quote) => quote.depositAddress === deposit), { timeout: 30_000 }).toBe(true);

    // wallet-api goes away the moment the signed payment is submitted, so nobody can tell whether it was sent: the page
    // keeps that payment.
    const kept = page.getByTestId('sell-kept-payment');
    await whileSubmitUnreachable(page, async () => {
      await review.getByRole('button', { name: 'Sell now' }).click();
      await expect(kept).toContainText('The payment may have been sent.', { timeout: 90_000 });
    });
    expect(await outgoingTransactions(account!.wallet_account_id)).toEqual([]);

    // While the payment is kept, its coin is spent elsewhere with the wallet's own key (from its recovery words) and
    // the spend is mined: the kept payment can never be broadcast.
    await spendAccountElsewhere(regtestAccountTprv(mnemonic), await receiverAddress());
    await mineBlocks(1);
    await waitForChainTip(await blockCount());

    // The page is left and opened anew: it still shows the kept payment, not a new amount.
    await page.goBack();
    await reopenSell(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 30_000 });
    await expect(kept).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('wallet-sell-form')).toHaveCount(0);

    // Try again submits the kept payment; the node refuses it. wallet-api says so in its answer (BroadcastRejected) or,
    // when it answered before the node did, in the payment's row, which the confirmation follows. Neither proves that no
    // attempt before it reached the network: the sale stays with its open outcome, and neither the amount step nor Try
    // again comes back.
    await page.getByTestId('wallet-sell-resubmit').click();
    await expect(page.getByTestId('wallet-sell-done-title')).toHaveText('Sale sent, outcome open', { timeout: 90_000 });
    await expect(page.getByTestId('wallet-sell-done')).toContainText('please do not pay again');
    await expect(page.getByText(/Nothing left your wallet|BroadcastRejected|Payout in preparation/)).toHaveCount(0);
    await expect(kept).toHaveCount(0);
    await expect(page.getByTestId('wallet-sell-resubmit')).toHaveCount(0);
    await expect(page.getByTestId('wallet-sell-form')).toHaveCount(0);

    // wallet-api holds the one payment as refused, and it never reached the node.
    const rows = await waitFor(
      'the kept sale to be rejected',
      () => outgoingTransactions(account!.wallet_account_id),
      (found) => found[0]?.status === 'rejected',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].destination).toBe(deposit);
    expect(await mempoolTxids()).not.toContain(rows[0].txid);
  });

  // Review 2 at b82aa665. /sell/info prepares, signs and submits in one click and has no Try again: a submit whose
  // answer is lost leaves only wallet-api's row of the prepared transaction to tell the outcome. Here wallet-api takes
  // the payment, its answer never reaches the page, and the node refuses the payment because its coin was spent
  // elsewhere after the prepare. The page follows the row, by wallet-api's event or its first read, and shows the open
  // outcome: no success, no new payment.
  it('/sell/info shows the open outcome of a payment whose submit answer was lost and that the Bitcoin network refuses', async ({
    page,
  }) => {
    test.setTimeout(480_000);
    await setWalletApiReachable(true);
    const device = await installPrfAuthenticator(page);
    await openWallet(page);
    await registerWallet(page, 'E2E sell info refused wallet');
    const mnemonic = await recoveryWords(page);
    const address = await openReceiveAddress(page);
    await backToDesk(page, 'Receive');
    await payForSale(address, 300_000);
    const account = await walletAccountOfCredential(await device.onlyCredentialId());
    await waitForAccountSynced(account!.wallet_account_id);

    await openSellFromDesk(page);
    await expect(page).toHaveURL(/\/wallet\/sell(\?|$)/, { timeout: 60_000 });
    const deposit = await seedRegtestDeposit();
    const quotes = recordQuotes(page, '/v1/sell/paymentInfos');
    // /sell/info takes its order from the parameters of the address a page load opened (app-handling.context.tsx). They
    // are put on the address of the wallet's sell page, whose reload in makeTradeReady is that page load; the open
    // wallet then reaches /sell/info inside the app, without a further load that would close it.
    await page.evaluate((search) => {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}?${search}`);
    }, `asset-in=BTC&asset-out=CHF&amount-in=0.001&bank-account=${TEST_IBAN}&lang=en`);
    // What decides whether /sell/info offers the payment: the quote, the bank accounts and the assets of the wallet's
    // chain, as the DFX API answered them from the reload on. A failure of the button below names them with the named
    // parts of the page (no sign-in answer is read; the IBAN is the synthetic one of the test container).
    const answers: string[] = [];
    page.on('response', async (response) => {
      const { pathname } = new URL(response.url());
      if (!['/v1/sell/paymentInfos', '/v1/bankAccount', '/v1/asset'].includes(pathname)) return;
      const method = response.request().method();
      if (method !== (pathname === '/v1/sell/paymentInfos' ? 'PUT' : 'GET')) return;
      const text = await response.text().catch(() => '<no body>');
      let body = text;
      if (pathname === '/v1/asset') {
        try {
          const assets = JSON.parse(text) as { blockchain?: string }[];
          const own = assets.filter((asset) => asset.blockchain === 'BitcoinRegtest');
          body = `${assets.length} assets, of BitcoinRegtest: ${JSON.stringify(own)}`;
        } catch {
          // not a list: the answer as it came
        }
      }
      const at = new Date().toISOString();
      answers.push(`${at} ${method} ${pathname} -> ${response.status()} ${body.slice(0, 4000)}`);
    });
    await makeTradeReady(page, address, [], { sell: true });
    await page.evaluate(() => {
      window.history.pushState({}, '', '/sell/info');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(page).toHaveURL(/\/sell\/info(\?|$)/, { timeout: 30_000 });
    const pay = page.getByRole('button', { name: 'Complete transaction in your wallet' });
    try {
      await expect(pay).toBeVisible({ timeout: 60_000 });
    } catch (error) {
      // Named parts of /sell/info only, never the text of the page (fixtures/no-recording.ts): this file reads recovery
      // words. A part that cannot be read is said so, and the failure of the button stays the failure.
      const texts = (found: Locator): Promise<string> =>
        found.allInnerTexts().then(
          (all) => JSON.stringify(all.map((text) => text.slice(0, 300))),
          () => '<not readable>',
        );
      const count = (found: Locator): Promise<number | string> => found.count().catch(() => '<not readable>');
      const report = [
        `address: ${new URL(page.url()).pathname}`,
        `error texts: ${await texts(page.locator('p.text-dfxRed-100, p.text-dfxRed-100 + p'))}`,
        `alerts and status texts: ${await texts(page.locator('[role="alert"], [role="status"]'))}`,
        `IBAN confirmation steps: ${await count(page.getByTestId('bank-account-param-iban'))}`,
        `loading spinners: ${await count(page.locator('[class*="animate-spin"]'))}`,
        `payment details: ${await count(page.getByText('Transaction Details'))}`,
        `actions: ${await texts(page.getByRole('button'))}`,
        'answers of the DFX API since the reload:',
        ...answers,
      ].join('\n');
      // A new failure, so that its text is certain to stand in the output of the run (a reporter prints the stack of a
      // failure, which keeps the message it was made with).
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`${reason}\n\n/sell/info without its payment button\n${report}`);
    }
    await expect.poll(() => quotes.some((quote) => quote.depositAddress === deposit), { timeout: 30_000 }).toBe(true);

    // The submit of the signed payment is held: its coin is spent elsewhere with the wallet's own key (from its recovery
    // words) and the spend is mined. Then wallet-api gets the submit, and its answer is lost on the way to the page.
    const lostAnswers: number[] = [];
    let spent: Promise<void> | undefined;
    const loseAnswer = async (route: Route, request: Request): Promise<void> => {
      if (request.method() !== 'POST') return route.continue();
      spent ??= (async () => {
        await spendAccountElsewhere(regtestAccountTprv(mnemonic), await receiverAddress());
        await mineBlocks(1);
        await waitForChainTip(await blockCount());
      })();
      await spent;
      const answer = await route.fetch(pageApiFetch(request));
      lostAnswers.push(answer.status());
      await route.abort('failed');
    };
    await page.route(isSubmit, loseAnswer);
    const open = page.getByTestId('sell-not-final');
    try {
      await pay.click();
      await expect(open).toContainText('Sale sent, outcome open', { timeout: 180_000 });
    } finally {
      await page.unroute(isSubmit, loseAnswer);
    }
    expect(lostAnswers.length, 'wallet-api answered the submit whose answer was lost').toBeGreaterThan(0);
    await expect(open).toContainText('please do not pay again');
    await expect(page.getByText(/Nice! You are all set!|Nothing left your wallet|BroadcastRejected/)).toHaveCount(0);
    await expect(page.getByTestId('sell-info-payment-error')).toHaveCount(0);
    await expect(pay).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);

    // wallet-api holds the one payment as refused, and it never reached the node.
    const rows = await waitFor(
      'the payment of /sell/info to be rejected',
      () => outgoingTransactions(account!.wallet_account_id),
      (found) => found[0]?.status === 'rejected',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].destination).toBe(deposit);
    expect(await mempoolTxids()).not.toContain(rows[0].txid);
  });
});

/** The IBAN as text, with or without the grouping spaces the page puts in. */
function ibanTextPattern(iban: string): RegExp {
  return new RegExp(iban.split('').join('\\s?'), 'i');
}
