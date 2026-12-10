import { readdirSync, readFileSync } from 'fs';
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

// Expressions that name a wallet route: the route table of passkey-wallet-routes.ts and its helpers.
const WALLET_TARGET = /^(WALLET_ROOT|WALLET_PATHS(\.\w+|\[.+\])|walletTxPath\([^)]*\))$/;

// The only targets outside /wallet that stay, each with its reason. A new entry needs the owner's decision.
export const ALLOWED_EXITS: Record<string, string> = {
  // Buy and Sell hand off to /buy and /sell of the DFX API screens (type DfxPath). Their own wallet pages
  // /wallet/buy and /wallet/sell are the separate task "own pages /wallet/buy and /wallet/sell".
  'passkey-desk.tsx navigate(target)': 'Buy/Sell hand-off, handled by the buy/sell task',
  'passkey-desk.tsx navigate(target, { replace: true })': 'Buy/Sell hand-off, handled by the buy/sell task',
  // A transaction opens on a public block explorer in a new tab: another site, not the main app.
  'passkey-tx-detail.tsx href={explorer}': 'external block explorer',
};

function walletUiFiles(): string[] {
  return readdirSync(WALLET_DIR)
    .filter((name) => WALLET_UI_FILE.test(name))
    .sort();
}

function isLiteral(node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

// A literal target stays in the wallet, or leaves the app altogether (another site, a fragment of the page).
function literalAllowed(value: string): boolean {
  return isWalletArea(value.split(/[?#]/)[0]) || /^https?:\/\//.test(value) || value.startsWith('#');
}

function targetAllowed(node: ts.Expression, source: ts.SourceFile): boolean {
  if (isLiteral(node)) return literalAllowed(node.text);
  if (ts.isNumericLiteral(node) || ts.isPrefixUnaryExpression(node)) return true; // history steps: navigate(-1)
  return WALLET_TARGET.test(node.getText(source));
}

const NAVIGATE = /^(navigate|router\.navigate|window\.open|(window\.)?location\.(assign|replace))$/;
const LOCATION = /^(window\.)?location(\.href)?$/;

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

  it('keeps each declared exit in use, and the Buy/Sell hand-off limited to /buy and /sell', () => {
    for (const key of Object.keys(ALLOWED_EXITS)) {
      const [name, ...expression] = key.split(' ');
      const text = readFileSync(join(WALLET_DIR, name), 'utf8').replace(/\s+/g, ' ');
      expect(text).toContain(expression.join(' '));
    }
    expect(readFileSync(join(WALLET_DIR, 'passkey-desk.tsx'), 'utf8')).toContain("type DfxPath = '/buy' | '/sell';");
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
    ['a router link', '<Link to="/">DFX</Link>'],
    ['a router redirect', '<Navigate to="/account" />'],
    ['navigate handed on as a value', 'const go = navigate'],
    ['navigate renamed when destructured', 'const { navigate: go } = useNavigation()'],
    ["react-router's own navigate", 'const go = useNavigate()'],
    ['a router navigate handed on', 'const go = router.navigate'],
  ])('reports %s', (_name, code) => {
    expect(findExits('mutant.tsx', `export const x = () => { ${code}; };`)).toHaveLength(1);
  });

  it.each([
    ['the wallet root', '<a href={WALLET_ROOT}>Wallet</a>'],
    ['a wallet page', 'navigate(WALLET_PATHS.receive)'],
    ['a wallet page by key', 'navigate(WALLET_PATHS[next], { state })'],
    ['a transaction page', 'navigate(walletTxPath(txid))'],
    ['a literal wallet page with a query', "navigate('/wallet/send?x=1')"],
    ['a history step', 'navigate(-1)'],
    ['the navigation hook', 'const { navigate } = useNavigation()'],
    ['a router link inside the wallet', '<Link to={WALLET_PATHS.send}>Send</Link>'],
    ['another site', "<a href='https://mempool.space/tx/1'>tx</a>"],
  ])('accepts %s', (_name, code) => {
    expect(findExits('mutant.tsx', `export const x = () => { ${code}; };`)).toEqual([]);
  });
});

describe('isWalletArea', () => {
  it('accepts /wallet and every path below it, matched like the router', () => {
    for (const path of [
      WALLET_ROOT,
      `${WALLET_ROOT}/`,
      ...Object.values(WALLET_PATHS),
      '/wallet/tx/abc',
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
