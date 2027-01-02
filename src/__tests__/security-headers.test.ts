import fs from 'fs';
import path from 'path';
import { onRequest } from '../../functions/csp-report.js';
import routes from '../../public/_routes.json';
import { WALLET_ROUTES as WALLET_ROUTE_TEMPLATES } from '../components/home/wallet/passkey-wallet-routes';

// public/_headers is read by Cloudflare Pages at deploy time and by nothing in the app bundle, so no
// other test sees it. These cases parse the file the way Pages does and pin the security headers its
// `/*` rule adds to every statically served response (Function responses do not get them, see the
// comment in that file), the rule structure that keeps embedding working, and the build inputs the
// report-only Content Security Policy relies on. They pin just as much what it must NOT send: the app
// is embedded by third-party sites (README.md, Iframe integration) and loads scripts, frames and
// connections from many origins, so a framing restriction or a fetch directive in the enforced
// policy would break those integrations without any test noticing. The passkey wallet under /wallet
// is the exception: it signs payments and is not part of the iframe integration, so its pages refuse
// framing. /settings offers irreversible account actions but stays embeddable on purpose: a framed app that
// navigated there reloads /settings as a document, so a framing rule would break the frame; the app refuses
// those actions in a frame instead (SEC-090). mergeHeaders() combines the matching rules for a path as Pages
// does, which pins that a wallet page gets exactly one enforced policy.

const ROOT = path.join(__dirname, '..', '..');

function read(file: string): string {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

interface Rule {
  pattern: string;
  headers: [string, string][];
  detached: string[];
}

// Pages syntax: an unindented line starts a rule for a URL pattern, indented lines below it are
// `Name: value` headers or `! Name` detachments, and lines starting with # are comments.
function parseHeadersFile(text: string): Rule[] {
  const rules: Rule[] = [];

  for (const line of text.split(/\r?\n/)) {
    const entry = line.trim();
    if (entry === '' || entry.startsWith('#')) continue;

    if (!/^\s/.test(line)) {
      rules.push({ pattern: entry, headers: [], detached: [] });
      continue;
    }

    const rule = rules[rules.length - 1];
    if (entry.startsWith('! ')) {
      rule.detached.push(entry.slice(2).trim().toLowerCase());
      continue;
    }

    const colon = entry.indexOf(':');
    if (!rule || colon < 0) throw new Error(`Unexpected line in public/_headers: ${line}`);
    rule.headers.push([entry.slice(0, colon).trim().toLowerCase(), entry.slice(colon + 1).trim()]);
  }

  return rules;
}

const HEADERS_FILE = read('public/_headers');
const RULES = parseHeadersFile(HEADERS_FILE);

function header(pattern: string, name: string): string | undefined {
  return RULES.find((rule) => rule.pattern === pattern)?.headers.find(([key]) => key === name)?.[1];
}

// A Pages URL pattern as a regular expression: `*` is a splat that matches anything, including `/`.
function patternRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

// The headers Pages sends for a path: every matching rule in file order; per rule the detached headers
// are removed first, then the listed ones set. A header an earlier rule already set gets the new value
// appended with a comma (also after a detachment, which leaves nothing to append to).
function mergeHeaders(rules: Rule[], path: string): Map<string, string> {
  const headers = new Map<string, string>();
  const seen = new Set<string>();
  for (const rule of rules.filter((candidate) => patternRegex(candidate.pattern).test(path))) {
    for (const name of rule.detached) headers.delete(name);
    for (const [name, value] of rule.headers) {
      const previous = seen.has(name) ? headers.get(name) : undefined;
      headers.set(name, previous === undefined ? value : `${previous}, ${value}`);
      seen.add(name);
    }
  }
  return headers;
}

const effectiveHeaders = (path: string) => mergeHeaders(RULES, path);

const WALLET_PATTERNS = ['/wallet', '/wallet/*'];
const WALLET_ROUTES = WALLET_ROUTE_TEMPLATES.map((route) => route.replace(':txid', 'f00d').replace(':asset', 'BTC'));

function cspDirectives(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy
      .split(';')
      .map((directive) => directive.trim().split(/\s+/))
      .filter(([name]) => name !== '')
      .map(([name, ...sources]) => [name.toLowerCase(), sources]),
  );
}

function permissions(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy.split(',').map((entry) => {
      const [feature, allowlist] = entry.trim().split('=');
      const inner = allowlist.replace(/^\(/, '').replace(/\)$/, '').trim();
      return [feature, inner === '' ? [] : inner.split(/\s+/).map((item) => item.replace(/^"|"$/g, ''))];
    }),
  );
}

const SECURITY_HEADERS = [
  'strict-transport-security',
  'content-security-policy',
  'content-security-policy-report-only',
  'reporting-endpoints',
  'permissions-policy',
  'x-content-type-options',
  'referrer-policy',
];

const SUMSUB = 'https://api.sumsub.com';
const TREZOR_SUITE_WEB_POPUP = 'https://suite.trezor.io/web/connect-popup';
const TREZOR_SUITE_DESKTOP = 'ws://127.0.0.1:21335';

// A file of the installed Trezor Connect 10 (ESM, so it is read as text instead of imported).
function trezorConnectFile(file: string): string {
  return fs.readFileSync(path.join(ROOT, 'node_modules/@trezor/connect-web/lib', file), 'utf8');
}

describe('public/_headers security headers', () => {
  const csp = header('/*', 'content-security-policy') ?? '';
  const reportOnlyCsp = header('/*', 'content-security-policy-report-only') ?? '';
  const permissionsPolicy = header('/*', 'permissions-policy') ?? '';

  it('applies them to every path, in exactly one /* rule', () => {
    expect(RULES.filter((rule) => rule.pattern === '/*')).toHaveLength(1);
  });

  it('enforces HTTPS for a year, limited to the sending host', () => {
    expect(header('/*', 'strict-transport-security')).toBe('max-age=31536000');
  });

  it('enforces a content security policy that hardens without restricting what the app loads', () => {
    // blob: is kept for the PDF previews rendered in an <embed> of a blob: URL.
    expect(cspDirectives(csp)).toEqual({
      'object-src': ["'self'", 'blob:'],
      'base-uri': ["'self'"],
      'upgrade-insecure-requests': [],
    });
  });

  it('ships the stricter Content Security Policy report-only, with exactly these directives', () => {
    expect(cspDirectives(reportOnlyCsp)).toEqual({
      'default-src': ["'self'"],
      'script-src': ["'self'", "'wasm-unsafe-eval'"],
      'style-src': ["'self'", "'unsafe-inline'"],
      'img-src': [
        "'self'",
        'data:',
        'blob:',
        'https://dfx.swiss',
        'https://assets.website-files.com',
        'https://uploads-ssl.webflow.com',
        'https://explorer-api.walletconnect.com',
        'https://miro.medium.com',
        'https://logowik.com',
      ],
      'font-src': ["'self'"],
      'connect-src': ["'self'", 'https:', 'wss:', TREZOR_SUITE_DESKTOP],
      'frame-src': ["'self'", 'https:'],
      'worker-src': ["'self'", 'blob:'],
      'manifest-src': ["'self'"],
      'media-src': ["'self'", 'blob:'],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
      'frame-ancestors': ["'self'", 'https:'],
      'report-uri': ['/csp-report'],
      'report-to': ['csp-endpoint'],
    });
  });

  it('sends reports from both report mechanisms to the Pages Function that logs them', () => {
    expect(header('/*', 'reporting-endpoints')).toBe('csp-endpoint="/csp-report"');
    expect(routes.include).toContain('/csp-report');
    expect(typeof onRequest).toBe('function');
  });

  it('switches off unused device and tracking features, keeps WebAuthn in the app document and leaves the used ones alone', () => {
    expect(permissions(permissionsPolicy)).toEqual({
      serial: [],
      bluetooth: [],
      midi: [],
      'display-capture': [],
      'browsing-topics': [],
      'publickey-credentials-get': ['self'],
      'publickey-credentials-create': ['self'],
    });

    // KYC identification, hardware wallets, copy buttons and the KYC frame depend on these.
    const policy = permissions(permissionsPolicy);
    for (const used of ['camera', 'microphone', 'geolocation', 'hid', 'usb', 'clipboard-write', 'fullscreen']) {
      expect(policy[used]).toBeUndefined();
    }
  });

  it('leaves every feature the Sumsub ident frame delegates to itself at the browser default', () => {
    // A feature this policy names is withheld from a frame unless its origin is listed, so a feature
    // the SDK asks for must stay unnamed here or identification breaks.
    const sdk = fs.readFileSync(require.resolve('@sumsub/websdk-react/dist/index.esm.js'), 'utf8');
    const origin = sdk.match(/getCurrentBaseUrl\("([^"]+)"/)?.[1];
    const requested = (sdk.match(/\.allow="([^"]+)"/)?.[1] ?? '').split(';').map((feature) => feature.trim());

    expect(origin).toBe(SUMSUB);
    expect(requested).toEqual(['camera', 'microphone', 'geolocation', 'clipboard-write']);

    const policy = permissions(permissionsPolicy);
    for (const feature of requested) expect(policy[feature]).toBeUndefined();
  });

  it('lets Trezor Connect reach Trezor Suite desktop on the local WebSocket and Suite Web in a frame and a popup', () => {
    // Trezor Connect 10 calls Suite desktop first and falls back to the Suite Web popup with its hidden bootstrap frame.
    expect(trezorConnectFile('impl/core-in-suite-desktop.js')).toContain(`'${TREZOR_SUITE_DESKTOP}/connect-ws'`);
    expect(trezorConnectFile('impl/getSuiteWebUrl.js')).toContain(`return '${TREZOR_SUITE_WEB_POPUP}';`);
    expect(trezorConnectFile('popup/web.js')).toContain("window.open('about:blank', '_blank')");
    expect(trezorConnectFile('popup/iframe.js')).toContain("document.createElement('iframe')");

    // The enforced policy restricts no connection and no frame, and the report-only one names the local WebSocket and
    // allows the Suite Web origin.
    expect(cspDirectives(csp)).not.toHaveProperty('connect-src');
    expect(cspDirectives(csp)).not.toHaveProperty('frame-src');
    const reportOnly = cspDirectives(reportOnlyCsp);
    expect(reportOnly['connect-src']).toContain(TREZOR_SUITE_DESKTOP);
    expect(new URL(TREZOR_SUITE_WEB_POPUP).protocol).toBe('https:');
    expect(reportOnly['frame-src']).toContain('https:');

    // Local network access (Chrome names it local-network-access, later local-network and loopback-network) stays at
    // the browser default, or Suite desktop cannot be reached.
    const policy = permissions(permissionsPolicy);
    for (const feature of ['local-network-access', 'local-network', 'loopback-network', 'usb']) {
      expect(policy[feature]).toBeUndefined();
    }

    // No rule isolates the window: Connect opens the popup with window.open and then navigates it to Suite Web.
    expect(RULES.flatMap((rule) => rule.headers.map(([name]) => name))).not.toContain('cross-origin-opener-policy');
  });

  it('sets nosniff and the referrer policy', () => {
    expect(header('/*', 'x-content-type-options')).toBe('nosniff');
    expect(header('/*', 'referrer-policy')).toBe('strict-origin-when-cross-origin');
  });

  it('keeps the app outside the wallet embeddable on third-party sites, the settings included', () => {
    // A framed app on /settings (reached by in-app navigation) reloads it as a document; a framing rule there
    // would end the frame on a browser error page. The app refuses the destructive settings actions instead.
    for (const path of [
      '/',
      '/buy',
      '/sell',
      '/login',
      '/login/wallet',
      '/widget/v1.0',
      '/walletconnect',
      '/account',
      '/settings',
      '/settings/',
    ]) {
      const headers = effectiveHeaders(path);
      expect({ path, frameOptions: headers.get('x-frame-options') }).toEqual({ path, frameOptions: undefined });
      expect(cspDirectives(headers.get('content-security-policy') ?? '')).not.toHaveProperty('frame-ancestors');
    }
    // Only the two wallet rules restrict framing.
    const framing = RULES.filter(
      (rule) =>
        rule.headers.some(([name]) => name === 'x-frame-options') ||
        rule.headers.some(
          ([name, value]) => name === 'content-security-policy' && 'frame-ancestors' in cspDirectives(value),
        ),
    );
    expect(framing.map((rule) => rule.pattern)).toEqual(WALLET_PATTERNS);
  });

  it('refuses framing of every passkey wallet page with exactly one enforced policy', () => {
    for (const path of [...WALLET_ROUTES, '/wallet/', '/wallet/tx/abc123']) {
      const headers = effectiveHeaders(path);
      const policy = headers.get('content-security-policy') ?? '';
      // One policy: a comma would make the browser enforce two policies, a second copy of /* among them.
      expect({ path, policy }).toEqual({ path, policy: expect.not.stringContaining(',') });
      expect(cspDirectives(policy)).toEqual({ ...cspDirectives(csp), 'frame-ancestors': ["'self'"] });
      expect(headers.get('x-frame-options')).toBe('DENY');
      // Everything else the /* rule sends reaches the wallet unchanged.
      for (const name of SECURITY_HEADERS.filter((key) => key !== 'content-security-policy')) {
        expect(headers.get(name)).toBe(header('/*', name));
      }
    }
  });

  it('builds the wallet policy from the /* policy, so the two cannot drift apart', () => {
    for (const pattern of WALLET_PATTERNS) {
      expect(header(pattern, 'content-security-policy')).toBe(`${csp}; frame-ancestors 'self'`);
    }
  });

  it('sets every security header in the /* rule once and nowhere else, so the edge never joins two values', () => {
    // Pages joins the values of a header set by several matching rules with commas. The wallet rules set
    // Content-Security-Policy again only after detaching the one of /*.
    for (const name of SECURITY_HEADERS) {
      const sources = RULES.flatMap((rule) => rule.headers.filter(([key]) => key === name).map(() => rule.pattern));
      const expected = name === 'content-security-policy' ? ['/*', ...WALLET_PATTERNS] : ['/*'];
      expect({ name, sources }).toEqual({ name, sources: expected });
    }
  });

  it('detaches nosniff from the widget script and the /* policy from the wallet pages only', () => {
    // The widget script is served without a JavaScript content type, so nosniff would block it.
    expect(RULES.filter((rule) => rule.detached.length > 0)).toEqual([
      expect.objectContaining({ pattern: '/wallet', detached: ['content-security-policy'] }),
      expect.objectContaining({ pattern: '/wallet/*', detached: ['content-security-policy'] }),
      expect.objectContaining({ pattern: '/widget/*', detached: ['x-content-type-options'] }),
    ]);
    // These rules come after /*, so their detachment removes its policy (Pages applies rules in order).
    const position = (pattern: string) => RULES.findIndex((rule) => rule.pattern === pattern);
    for (const pattern of WALLET_PATTERNS) expect(position(pattern)).toBeGreaterThan(position('/*'));
  });

  it('merges matching rules the way Pages does', () => {
    const rules = parseHeadersFile(
      ['/*', '  A: 1', '  B: 1', '/x/*', '  A: 2', '/x/y', '  ! B', '  B: 3', '  C: 4'].join('\n'),
    );
    const merged = mergeHeaders(rules, '/x/y');
    expect([...merged.entries()]).toEqual([
      ['a', '1, 2'],
      ['b', '3'],
      ['c', '4'],
    ]);
    expect([...mergeHeaders(rules, '/z').entries()]).toEqual([
      ['a', '1'],
      ['b', '1'],
    ]);
  });

  it('stays within the Pages limits of 100 rules and 2,000 characters per line', () => {
    expect(RULES.length).toBeLessThanOrEqual(100);
    for (const line of HEADERS_FILE.split('\n')) expect(line.length).toBeLessThanOrEqual(2000);
  });
});

describe('inputs the report-only Content Security Policy relies on', () => {
  it('builds the app without an inline runtime script', () => {
    expect(read('scripts/build.sh')).toMatch(/^INLINE_RUNTIME_CHUNK=false CI=false react-app-rewired build$/m);
  });

  // The one script of the shell is a file of the app's own origin (public/boot-recovery.js), never an inline one.
  it('keeps inline scripts, scripts of other origins and third-party stylesheets out of the app shell', () => {
    const shell = read('public/index.html');

    expect(shell.match(/<script\b[^>]*>[^<]*<\/script>/gi)).toEqual(['<script src="/boot-recovery.js"></script>']);
    expect(shell.match(/<script/gi)).toHaveLength(1);
    expect(shell).not.toMatch(/\son[a-z]+\s*=/i);
    expect(shell).not.toContain('fonts.googleapis.com');
  });

  it('renders text in the self-hosted Inter first', () => {
    const css = read('src/index.css');
    const stack = css
      .match(/font-family:\s*([^;]+);/)?.[1]
      .split(',')
      .map((family) => family.trim());

    expect(stack?.slice(0, 2)).toEqual(["'Inter Variable'", "'Inter'"]);
    expect(read('src/index.tsx')).toContain("import '@fontsource-variable/inter';");
  });
});
