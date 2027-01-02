import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as ts from 'typescript';
import { isWalletArea, WALLET_PATHS, WALLET_ROOT } from '../components/home/wallet/passkey-wallet-routes';

// The passkey wallet under /wallet is a product of its own (owner decision of 2026-12-10): no wallet screen links
// or navigates into the main app. This check reads every wallet UI file and fails on any link target (`href`) or
// navigation (`navigate`, `router.navigate`, `location`, `window.open`, a router `to`) that may lead outside /wallet. The app frame
// around the wallet (header, home grid, error page) is covered by layout.test.tsx, wallet-entry.test.tsx and
// error-screen-message.test.tsx.

const WALLET_DIR = join(__dirname, '..', 'components', 'home', 'wallet');
const WALLET_UI_FILE = /^(passkey-[\w-]+|connect-passkey|wallet-client)\.(ts|tsx)$/;
// The support pages of the wallet (/wallet/support and below) run on the DFX API and therefore live outside the wallet
// folder (src/components/wallet-support/, framed by the desk through components/home/wallet-support.tsx). They are pages
// of the wallet all the same, so the same check reads them.
const SUPPORT_DIR = join(__dirname, '..', 'components', 'wallet-support');
const SUPPORT_UI_FILE = /^[\w-]+\.(ts|tsx)$/;

// Expressions that name a wallet route: the route table of passkey-wallet-routes.ts and its helpers.
const WALLET_TARGET =
  /^(WALLET_ROOT|WALLET_FIAT_BALANCE|WALLET_PATHS(\.\w+|\[.+\])|walletTxPath\([^)]*\)|walletAssetPath\([^)]*\))$/;

// The only targets outside /wallet that stay, each with its reason. A new exit into the main app needs the owner's
// decision; another site the check cannot read from a variable is declared here with the site it goes to.
export const ALLOWED_EXITS: Record<string, string> = {
  // Buy and Sell open the wallet's own pages /wallet/buy and /wallet/sell. Only while the feature switch
  // walletTradePages is off (its value per environment is in src/config/features/) do the tiles keep the earlier hand-off
  // to the app's /buy and /sell (LEGACY_TRADE_PATHS); passkey-desk.test.tsx tests both positions.
  'passkey-desk.tsx navigate(LEGACY_TRADE_PATHS[target])': 'Buy/Sell hand-off while walletTradePages is off',
  'passkey-desk.tsx navigate(LEGACY_TRADE_PATHS[target], { replace: true })':
    'Buy/Sell hand-off while walletTradePages is off',
  // A transaction opens on a public block explorer in a new tab: another site, not the main app.
  'passkey-tx-detail.tsx href={explorer}': 'external block explorer',
  // A chain transaction of a history entry opens on the same public block explorer (businessExplorerTxUrl).
  'passkey-business-detail.tsx href={explorer}': 'external block explorer',
  // The common history of Testnet (Expert mode) links each row on its network's explorer in a new tab: Waystone's rows
  // with waystoneExplorerLink (util/waystone-wallet.ts: only in the shared mode, only where wallet-api names exactly
  // https://waystone.info/, only for a txid of 64 hexadecimal characters), Mutinynet's with mutinynetExplorerLink (passkey-testnet-assets.tsx), which builds
  // only https://mutinynet.com/tx/<64 hexadecimal characters>. Every other row has no href and keeps its wallet page.
  'passkey-wallet-history.tsx href={tx.href}': 'https://waystone.info/ and https://mutinynet.com/ explorers of Testnet',
  // The exit guide of "Open your wallet outside DFX" opens on docs.dfx.swiss in a new tab: another site, not the main
  // app (passkeyExitGuideUrl in passkey-help-links.ts builds only https://docs.dfx.swiss/<language>/wallet-exit.html).
  'passkey-exit-sheet.tsx href={guideUrl}': 'external guide on docs.dfx.swiss',
  // The page of the glass design links the same guide.
  'passkey-exit-page.tsx href={guideUrl}': 'external guide on docs.dfx.swiss',
  // The welcome page links the same exit guide on docs.dfx.swiss in a new tab.
  'passkey-welcome.tsx href={passkeyExitGuideUrl(language?.symbol)}': 'external guide on docs.dfx.swiss',
  // The FAQ row of the settings (switch walletSettingsGroups, without walletSupport) opens the DFX FAQ on docs.dfx.swiss in a new tab:
  // another site, not the main app (passkeySupportUrl in passkey-help-links.ts builds only
  // https://docs.dfx.swiss/<language>/faq.html).
  'passkey-settings-sheet.tsx href={supportUrl}': 'external FAQ on docs.dfx.swiss',
  // The wallet's sign-in has no header of the main app. The views of it that would otherwise have no way out of /wallet
  // at all (the platform check, no passkey support, an in-app browser, an operating system too old, a host that is not
  // the passkey host, and the login card with its notices: signed out, revoked, locked) have their way back at the top
  // left, "Back to DFX", which opens the start of the main app (no page the customer cannot get out of: a decision of
  // 2026-12-15 under the owner's mandate, reversible by the owner). The screens after the login card (another tab that
  // holds the wallet, the choice, the unknown passkey, the error card) return to the login card instead (decision of
  // 2026-12-15 under the owner's mandate, reversible by the owner: the navigation rule of the sign-in wins there), so
  // they add no exit. The open wallet has none.
  "connect-passkey.tsx navigate('/')": 'way back of the login card and the platform views of the wallet',
  // /login/passkey, the passkey sign-in to the DFX account, is a page of the main app and no wallet page: after the DFX
  // sign-in the tab goes on where every login leads (order of 2026-12-26). The screen hands the target down: a page that
  // asked for the sign-in, else /buy; never a value read from the URL.
  'passkey-login-account.tsx navigate(target, { replace: true })': 'where the login of /login/passkey leads',
  // The support list (switch walletSupport) links the same DFX FAQ on docs.dfx.swiss in a new tab (passkeySupportUrl),
  // the row the settings had before the wallet's own support pages.
  'support-overview.tsx href={passkeySupportUrl(language?.symbol)}': 'external FAQ on docs.dfx.swiss',
  // An attachment of a support message is saved from the page's memory: the SDK's loadFileData (or the file the customer
  // just picked) gives it a blob: URL of this page (URL.createObjectURL), never an address of the app or another site.
  'support-chat.tsx href={message.file.url}': 'an attachment as a blob: URL in the page memory',
};

function walletUiFiles(): string[] {
  return readdirSync(WALLET_DIR)
    .filter((name) => WALLET_UI_FILE.test(name))
    .sort();
}

function supportUiFiles(): string[] {
  return readdirSync(SUPPORT_DIR)
    .filter((name) => SUPPORT_UI_FILE.test(name))
    .sort();
}

// The folder of a file the check names: the support pages' own, else the wallet's.
function fileDir(name: string): string {
  return supportUiFiles().includes(name) ? SUPPORT_DIR : WALLET_DIR;
}

function isLiteral(node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

// The hosts of the app itself (PRD, DEV, STG and local runs): an absolute link to one of them is a link into the app.
const APP_HOST = /(^|\.)app\.dfx\.swiss$|^(dev|stg)-app\.dfx\.swiss$|^localhost$|^127\.0\.0\.1$/;

// A literal target stays in the wallet, or leaves the app altogether (another site, a fragment of the page). An
// absolute URL on an app host counts like the path it names (the owner's report was such a link).
function literalAllowed(value: string): boolean {
  if (value.startsWith('#')) return true;
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value);
    return !APP_HOST.test(url.hostname) || isWalletArea(url.pathname);
  }
  return isWalletArea(value.split(/[?#]/)[0]);
}

function targetAllowed(node: ts.Expression, source: ts.SourceFile): boolean {
  if (isLiteral(node)) return literalAllowed(node.text);
  if (ts.isNumericLiteral(node) || ts.isPrefixUnaryExpression(node)) return true; // history steps: navigate(-1)
  // A router location ({ pathname, search }) goes where its pathname goes; without a literal pathname it is not known.
  if (ts.isObjectLiteralExpression(node)) {
    const pathname = node.properties.find(
      (property) => ts.isPropertyAssignment(property) && property.name.getText(source) === 'pathname',
    );
    return pathname !== undefined && targetAllowed((pathname as ts.PropertyAssignment).initializer, source);
  }
  return WALLET_TARGET.test(node.getText(source));
}

const NAVIGATE = /^(navigate|router\.navigate|window\.open|(window\.)?location\.(assign|replace))$/;
// history.pushState/replaceState(state, title, url): the target is the third argument.
const HISTORY = /^(window\.)?history\.(pushState|replaceState)$/;
const LOCATION = /^(window\.)?location(\.href|\.pathname)?$/;

export function findExits(name: string, text: string): string[] {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const exits: string[] = [];
  const report = (node: ts.Node, ok: boolean) => {
    const key = `${name} ${node.getText(source).replace(/\s+/g, ' ')}`;
    if (!ok && !(key in ALLOWED_EXITS)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      exits.push(`${name}:${line + 1} ${key.slice(name.length + 1)}`);
    }
  };
  // `navigate` may only be called. Handed on as a value or renamed (`const go = navigate`, `{ navigate: go }`,
  // `useNavigate()`), its later calls would escape the check, so such a use counts as a way out of its own.
  const navigateEscapes = (node: ts.Node): boolean => {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'useNavigate') return true;
    if (ts.isBindingElement(node)) {
      const property = node.propertyName?.getText(source);
      return property === 'navigate' && node.name.getText(source) !== 'navigate';
    }
    if (!ts.isIdentifier(node) || node.text !== 'navigate') return false;
    const parent = node.parent;
    if (ts.isBindingElement(parent)) return false;
    if (ts.isCallExpression(parent) && parent.expression === node) return false;
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
      return !(ts.isCallExpression(parent.parent) && parent.parent.expression === parent);
    }
    return true;
  };
  const visit = (node: ts.Node): void => {
    if (navigateEscapes(node)) {
      report(node.parent && ts.isIdentifier(node) ? node.parent : node, false);
    } else if (ts.isJsxAttribute(node) && ['href', 'to'].includes(node.name.getText(source)) && node.initializer) {
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      report(node, value != null && targetAllowed(value as ts.Expression, source));
    } else if (ts.isCallExpression(node) && NAVIGATE.test(node.expression.getText(source))) {
      const [target] = node.arguments;
      report(node, target != null && targetAllowed(target, source));
    } else if (ts.isCallExpression(node) && HISTORY.test(node.expression.getText(source))) {
      const target = node.arguments[2];
      // Without a URL the page stays where it is.
      report(node, target == null || targetAllowed(target, source));
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      LOCATION.test(node.left.getText(source))
    ) {
      report(node, targetAllowed(node.right, source));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return exits;
}

// The links of the common history of Waystone (passkey-waystone.tsx), exactly and in their order. The welcome grant's
// link is left out while the grant failed (commit b14a0c4: a failed grant has no transaction to show), a payment's where
// it belongs to an earlier rules generation (its chain has ended, the explorer does not know it); every other form of
// these links is a way the check does not know.
const WAYSTONE_HREFS = [
  "failed ? undefined : waystoneExplorerLink(account, 'tx', grant.txid)",
  "earlier ? undefined : waystoneExplorerLink(account, 'tx', payment.txid)",
  "waystoneExplorerLink(account, 'tx', row.txid)",
];

// The one link of the Mutinynet rows (passkey-testnet-assets.tsx).
const MUTINYNET_HREFS = ['mutinynetExplorerLink(tx.txid)'];

// Every mention of href in every wallet UI file, exactly and in their order; a file not named here has none. The JSX
// links are judged by findExits and ALLOWED_EXITS as well; this list also holds the `href:` properties and the other
// mentions findExits does not judge, so that no row or object can carry a link nobody declared.
const WALLET_HREFS: Record<string, string[]> = {
  // Reads the page's own address to drop its fragment; it navigates nowhere.
  'connect-passkey.tsx': ['other: window.location.href'],
  'passkey-business-detail.tsx': ['other: href={explorer}'],
  // saveFile: a blob: link of a file wallet-api answered, downloaded on this device.
  'passkey-business.ts': ['other: link.href = url'],
  'passkey-exit-page.tsx': ['other: href={guideUrl}'],
  'passkey-exit-sheet.tsx': ['other: href={guideUrl}'],
  'passkey-settings-sheet.tsx': ['other: href={supportUrl}'],
  'passkey-testnet-assets.tsx': MUTINYNET_HREFS,
  'passkey-tx-detail.tsx': ['other: href={explorer}', 'other: href={explorer}', 'other: href={explorer}'],
  'passkey-wallet-card.tsx': ['other: href={WALLET_ROOT}'],
  // The row's href field, filled only by passkey-waystone.tsx and passkey-testnet-assets.tsx.
  'passkey-wallet-history.tsx': ['other: href?: string;', 'other: tx.href', 'other: href={tx.href}', 'other: tx.href'],
  'passkey-waystone.tsx': WAYSTONE_HREFS,
  'passkey-welcome.tsx': ['other: href={passkeyExitGuideUrl(language?.symbol)}'],
};

// Every href of a file, as the text of its value: each `href:` property gives its value, and every other mention of
// the name (a JSX attribute, a shorthand `{ href }`, an assignment `x.href = …`, a computed key `['href']` or
// `[`href`]`, an attribute name, a type) gives itself, so that no form of a link escapes the exact lists above.
export function declaredHrefs(name: string, text: string): string[] {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hrefs: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'href') {
      hrefs.push(node.initializer.getText(source).replace(/\s+/g, ' '));
      visit(node.initializer);
      return;
    }
    if ((ts.isIdentifier(node) || isLiteral(node)) && node.text === 'href') {
      // An assignment `x.href = …` shows with its value.
      const parent = node.parent;
      const assigned =
        ts.isPropertyAccessExpression(parent) &&
        ts.isBinaryExpression(parent.parent) &&
        parent.parent.left === parent &&
        parent.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
      hrefs.push(`other: ${(assigned ? parent.parent : parent).getText(source).replace(/\s+/g, ' ')}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hrefs;
}

describe('the passkey wallet has no way into the main app', () => {
  it('finds the wallet UI files', () => {
    const files = walletUiFiles();
    expect(files).toEqual(
      expect.arrayContaining(['connect-passkey.tsx', 'passkey-desk.tsx', 'passkey-wallet-card.tsx']),
    );
  });

  it('links and navigates only to wallet routes, other sites and the declared exits', () => {
    const exits = walletUiFiles().flatMap((name) => findExits(name, readFileSync(join(WALLET_DIR, name), 'utf8')));
    expect(exits).toEqual([]);
  });

  it('finds the support pages and holds them to the same rule', () => {
    expect(supportUiFiles()).toEqual(
      expect.arrayContaining(['support-chat.tsx', 'support-new.tsx', 'support-overview.tsx', 'wallet-support.tsx']),
    );
    const exits = supportUiFiles().flatMap((name) => findExits(name, readFileSync(join(SUPPORT_DIR, name), 'utf8')));
    expect(exits).toEqual([]);
    // The slot that frames them in the desk opens nothing itself.
    const slot = join(__dirname, '..', 'components', 'home', 'wallet-support.tsx');
    expect(findExits('wallet-support.tsx', readFileSync(slot, 'utf8'))).toEqual([]);
  });

  it('holds the slot of the KYC page to the same rule', () => {
    // The KYC flow keeps its exits behind its `wallet` mode (kyc-screen-wallet.test.tsx); the slot opens nothing itself.
    const slot = join(__dirname, '..', 'components', 'home', 'wallet-kyc.tsx');
    expect(findExits('wallet-kyc.tsx', readFileSync(slot, 'utf8'))).toEqual([]);
  });

  it('declares every href of every wallet UI file', () => {
    const files = walletUiFiles();
    expect(files).toEqual(expect.arrayContaining(Object.keys(WALLET_HREFS)));
    for (const name of files) {
      expect([name, declaredHrefs(name, readFileSync(join(WALLET_DIR, name), 'utf8'))]).toEqual([
        name,
        WALLET_HREFS[name] ?? [],
      ]);
    }
  });

  it.each(['passkey-business.ts', 'passkey-desk.tsx', 'passkey-wallet-history.tsx'])(
    'reports a link to the main app added to %s',
    (name) => {
      const text = `${readFileSync(join(WALLET_DIR, name), 'utf8')}\nexport const home = { href: '/account' };\n`;
      expect(declaredHrefs(name, text)).not.toEqual(WALLET_HREFS[name] ?? []);
    },
  );

  it('keeps each declared exit in use, and the Buy/Sell hand-off limited to /buy and /sell behind the switch', () => {
    for (const key of Object.keys(ALLOWED_EXITS)) {
      const [name, ...expression] = key.split(' ');
      const text = readFileSync(join(fileDir(name), name), 'utf8').replace(/\s+/g, ' ');
      expect(text).toContain(expression.join(' '));
    }
    const desk = readFileSync(join(WALLET_DIR, 'passkey-desk.tsx'), 'utf8').replace(/\s+/g, ' ');
    expect(desk).toContain(
      "const LEGACY_TRADE_PATHS: Record<TradePage, '/buy' | '/sell'> = { buy: '/buy', sell: '/sell' };",
    );
    // The hand-off runs only inside the branch of the switch being off.
    expect(desk).toContain(
      "if (!FeatureFlags.walletTradePages) { if (origin === 'tile') navigate(LEGACY_TRADE_PATHS[target]); else navigate(LEGACY_TRADE_PATHS[target], { replace: true }); return; }",
    );
    // The explorer links of the Waystone network: only in the shared mode, only exactly https://waystone.info/, and only
    // a txid of 64 hexadecimal characters.
    const adapter = readFileSync(join(WALLET_DIR, '../../../util/waystone-wallet.ts'), 'utf8').replace(/\s+/g, ' ');
    expect(adapter).toContain("export const WAYSTONE_EXPLORER_URL = 'https://waystone.info/';");
    expect(adapter).toContain('const HASH = /^[0-9a-f]{64}$/i;');
    expect(adapter).toContain(
      "if (waystoneMode(account) !== 'shared' || account?.explorerUrl !== WAYSTONE_EXPLORER_URL) return undefined; if (!hash || !HASH.test(hash)) return undefined; return `${WAYSTONE_EXPLORER_URL}${kind}/${hash}`;",
    );
    // Every href of a Waystone row of the common history is built by waystoneExplorerLink, and every Mutinynet row's by
    // mutinynetExplorerLink, which builds only https://mutinynet.com/tx/<64 hexadecimal characters>.
    const waystone = readFileSync(join(WALLET_DIR, 'passkey-waystone.tsx'), 'utf8');
    expect(WAYSTONE_HREFS).toHaveLength(3);
    expect(declaredHrefs('passkey-waystone.tsx', waystone)).toEqual(WAYSTONE_HREFS);
    const testnetSource = readFileSync(join(WALLET_DIR, 'passkey-testnet-assets.tsx'), 'utf8');
    expect(declaredHrefs('passkey-testnet-assets.tsx', testnetSource)).toEqual(MUTINYNET_HREFS);
    const testnet = testnetSource.replace(/\s+/g, ' ');
    expect(testnet).toContain("export const MUTINYNET_EXPLORER_URL = 'https://mutinynet.com/';");
    expect(testnet).toContain('const HASH = /^[0-9a-f]{64}$/i;');
    expect(testnet).toContain('return txid && HASH.test(txid) ? `${MUTINYNET_EXPLORER_URL}tx/${txid}` : undefined;');
  });

  // Mutation proof: each form of a way out that the check must catch, in a file of its own.
  it.each([
    ['a link to the main page', '<a href="/">DFX</a>'],
    ['a link to a main app page', '<a href="/account">Account</a>'],
    ['a link built from an expression', '<a href={home}>DFX</a>'],
    ['a link to a look-alike of the wallet', '<a href="/walletconnect">x</a>'],
    ['a navigation to the main page', "navigate('/')"],
    ['a navigation to a main app page', 'navigate(`/support`)'],
    ['a navigation to a computed target', 'navigate(next)'],
    ['a router navigation', "router.navigate('/kyc')"],
    ['a location change', "window.location.href = '/'"],
    ['a location assign', "location.assign('/login')"],
    ['a new window of the main app', "window.open('/buy')"],
    ['an absolute link to the main page', '<a href="https://app.dfx.swiss/">DFX</a>'],
    ['an absolute navigation into the DEV app', "navigate('https://dev-app.dfx.swiss/account')"],
    ['an absolute new window of the main app', "window.open('https://app.dfx.swiss/buy')"],
    ['an absolute link on a local run', '<a href="http://localhost:3001/kyc">KYC</a>'],
    ['a path change', "window.location.pathname = '/'"],
    ['a history push', "history.pushState(null, '', '/')"],
    ['a history replace', "window.history.replaceState({}, '', '/account')"],
    ['a router link', '<Link to="/">DFX</Link>'],
    ['a router redirect', '<Navigate to="/account" />'],
    ['navigate handed on as a value', 'const go = navigate'],
    ['navigate renamed when destructured', 'const { navigate: go } = useNavigation()'],
    ["react-router's own navigate", 'const go = useNavigate()'],
    ['a router navigate handed on', 'const go = router.navigate'],
    ['a router location in the main app', "navigate({ pathname: '/buy', search: '?a=1' })"],
    ['a router location without a pathname', "navigate({ search: '?a=1' })"],
    ['a router location with a computed pathname', 'navigate({ pathname: next })'],
  ])('reports %s', (_name, code) => {
    expect(findExits('mutant.tsx', `export const x = () => { ${code}; };`)).toHaveLength(1);
  });

  it.each([
    ['the wallet root', '<a href={WALLET_ROOT}>Wallet</a>'],
    ['a wallet page', 'navigate(WALLET_PATHS.receive)'],
    ['a wallet page by key', 'navigate(WALLET_PATHS[next], { state })'],
    ['a transaction page', 'navigate(walletTxPath(txid))'],
    ['the page of an asset', 'navigate(walletAssetPath(asset))'],
    ['a literal wallet page with a query', "navigate('/wallet/send?x=1')"],
    ['a history step', 'navigate(-1)'],
    ['the navigation hook', 'const { navigate } = useNavigation()'],
    ['an absolute link into the wallet', '<a href="https://app.dfx.swiss/wallet/receive">Receive</a>'],
    ['a history entry inside the wallet', "history.replaceState(null, '', WALLET_PATHS.send)"],
    ['a history state without a URL', 'history.replaceState({ open: true }, "")'],
    ['a router link inside the wallet', '<Link to={WALLET_PATHS.send}>Send</Link>'],
    ['another site', "<a href='https://mempool.space/tx/1'>tx</a>"],
    ['the fiat order page', 'navigate({ pathname: WALLET_FIAT_BALANCE, search })'],
    ['a router location inside the wallet', "navigate({ pathname: '/wallet/receive' })"],
  ])('accepts %s', (_name, code) => {
    expect(findExits('mutant.tsx', `export const x = () => { ${code}; };`)).toEqual([]);
  });
});

// Mutation proof of the exact lists of the Testnet links: each copy of passkey-waystone.tsx or passkey-testnet-assets.tsx
// is written to a temporary directory and read back like the real file; only the unchanged copy keeps its list.
function hrefsOfCopy(name: string, text: string): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'testnet-hrefs-'));
  try {
    writeFileSync(join(dir, name), text);
    return declaredHrefs(name, readFileSync(join(dir, name), 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Extra links in every form a file could add; each must show up in the list.
const EXTRA_HREFS: [string, string][] = [
  ['a link to the main app', "export const home = { href: '/account' };"],
  ['a JSX link', 'export const Home = () => <a href="/">DFX</a>;'],
  ['a shorthand href', "const href = '/';\nexport const short = { href };"],
  ['an href set afterwards', "export const set = (link: HTMLAnchorElement) => { link.href = '/'; };"],
  ['an href by a computed key', "export const key = { ['href']: '/' };"],
  ['an href by a template key', "export const key = { [`href`]: '/' };"],
  ['an href set as an attribute', "export const set = (link: Element) => link.setAttribute('href', '/');"],
  [
    'an href set as an attribute by a template',
    "export const set = (link: Element) => link.setAttribute(`href`, '/');",
  ],
];

describe('the links of the Waystone history are exactly the approved ones', () => {
  const original = readFileSync(join(WALLET_DIR, 'passkey-waystone.tsx'), 'utf8');
  const GRANT = "failed ? undefined : waystoneExplorerLink(account, 'tx', grant.txid)";
  const PAYMENT = "earlier ? undefined : waystoneExplorerLink(account, 'tx', payment.txid)";
  const ROW = "href: waystoneExplorerLink(account, 'tx', row.txid),";

  it('keeps the list on the unchanged copy', () => {
    expect(hrefsOfCopy('passkey-waystone.tsx', original)).toEqual(WAYSTONE_HREFS);
  });

  it.each(EXTRA_HREFS)('reports %s', (_name, code) => {
    expect(hrefsOfCopy('passkey-waystone.tsx', `${original}\n${code}\n`)).not.toEqual(WAYSTONE_HREFS);
  });

  it.each([
    [
      'the grant link without its guard',
      (text: string) => text.replace(GRANT, "waystoneExplorerLink(account, 'tx', grant.txid)"),
    ],
    ['a different conditional', (text: string) => text.replace(GRANT, GRANT.replace('undefined', "'/account'"))],
    ['an inverted conditional', (text: string) => text.replace(GRANT, `!${GRANT}`)],
    ['another guard', (text: string) => text.replace(GRANT, GRANT.replace('failed', 'pending'))],
    ['a conditional on the payment link', (text: string) => text.replace(PAYMENT, `failed ? '/' : ${PAYMENT}`)],
    ['an href to another function', (text: string) => text.replace(PAYMENT, 'mutinynetExplorerLink(payment.txid)')],
    ['another argument', (text: string) => text.replace(PAYMENT, PAYMENT.replace('payment.txid', 'payment.address'))],
    ['a removed link', (text: string) => text.replace(ROW, '')],
    [
      'an extra link',
      (text: string) => `${text}\nexport const extra = { href: waystoneExplorerLink(undefined, 'tx', '0') };`,
    ],
  ])('reports %s', (_name, mutate) => {
    const mutant = mutate(original);
    expect(mutant).not.toBe(original);
    expect(hrefsOfCopy('passkey-waystone.tsx', mutant)).not.toEqual(WAYSTONE_HREFS);
  });
});

describe('the link of the Mutinynet rows is exactly the approved one', () => {
  const original = readFileSync(join(WALLET_DIR, 'passkey-testnet-assets.tsx'), 'utf8');
  const LINK = 'mutinynetExplorerLink(tx.txid)';

  it('keeps the list on the unchanged copy', () => {
    expect(hrefsOfCopy('passkey-testnet-assets.tsx', original)).toEqual(MUTINYNET_HREFS);
  });

  it.each(EXTRA_HREFS)('reports %s', (_name, code) => {
    expect(hrefsOfCopy('passkey-testnet-assets.tsx', `${original}\n${code}\n`)).not.toEqual(MUTINYNET_HREFS);
  });

  it.each([
    ['a conditional link', (text: string) => text.replace(`href: ${LINK}`, `href: tx.txid ? '/' : ${LINK}`)],
    ['an href to another function', (text: string) => text.replace(`href: ${LINK}`, 'href: walletTxPath(tx.txid)')],
    ['another argument', (text: string) => text.replace(`href: ${LINK}`, 'href: mutinynetExplorerLink(tx.address)')],
    ['a removed link', (text: string) => text.replace(`href: ${LINK},`, '')],
  ])('reports %s', (_name, mutate) => {
    const mutant = mutate(original);
    expect(mutant).not.toBe(original);
    expect(hrefsOfCopy('passkey-testnet-assets.tsx', mutant)).not.toEqual(MUTINYNET_HREFS);
  });
});

describe('isWalletArea', () => {
  it('accepts /wallet and every path below it, matched like the router', () => {
    for (const path of [
      WALLET_ROOT,
      `${WALLET_ROOT}/`,
      ...Object.values(WALLET_PATHS),
      '/wallet/tx/abc',
      '/wallet/asset/BTC',
      '/Wallet/xyz',
    ]) {
      expect(isWalletArea(path)).toBe(true);
    }
  });

  it('refuses the main app and look-alikes', () => {
    for (const path of ['/', '/buy', '/login/wallet', '/walletconnect', '/wallets', '/account/wallet']) {
      expect(isWalletArea(path)).toBe(false);
    }
  });
});
