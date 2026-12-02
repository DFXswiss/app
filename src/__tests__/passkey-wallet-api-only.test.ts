import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, posix } from 'path';
import * as ts from 'typescript';

// The real clients are checked in DFXswiss/packages: every WalletApi call stays below `wallet/` of the API URL it is
// given (packages/core/src/__tests__/wallet-api-base-url.test.ts). Here the test checks which API URL this app gives it.
const mockHttpClients: { apiUrl: string }[] = [];
const mockWalletApis: unknown[] = [];
jest.mock('@dfx.swiss/core', () => ({
  DfxHttpClient: function DfxHttpClient(options: { apiUrl: string }) {
    mockHttpClients.push(options);
    return { options };
  },
  WalletApi: function WalletApi(http: unknown) {
    mockWalletApis.push(http);
    return { http };
  },
}));
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

import { createWalletApi } from '../components/home/wallet/wallet-client';
import { Api } from '../config/api';

// Wallet client rule (CONTRIBUTING.md, "Wallet client rule"): the passkey wallet talks to wallet-api only. The wallet
// code of this app (src/components/home/wallet/passkey-*, wallet-client.ts, connect-passkey.tsx) calls no other
// service itself: no network global (fetch, WebSocket, ...), no network module, no third-party SDK that opens its
// own connections, no DFX API client or hook other than WalletApi and useWalletApi. Its WalletApi addresses only
// `<api>/v1/wallet/`.
//
// The one named exception (owner decision of 2026-12-01, drawn narrowly): passkey-dfx-account.ts signs the DFX login
// for the app's existing buy and sell flows and reads the DFX session contexts for it. Wallet data (balances, history,
// prices, fees, the blocklist) never comes through the DFX API. There is no exception for Spark: the Breez SDK is
// reported like any SDK with its own connections.

const WALLET_DIR = join(__dirname, '../components/home/wallet');

const NETWORK_GLOBALS = new Set([
  'fetch',
  'WebSocket',
  'XMLHttpRequest',
  'EventSource',
  'sendBeacon',
  'RTCPeerConnection',
  'WebTransport',
]);

const WORKER_GLOBALS = new Set(['Worker', 'SharedWorker', 'importScripts', 'serviceWorker']);

const WEBPACK_LOADERS = new Set(['__webpack_require__', '__non_webpack_require__']);

const NETWORK_MODULES: RegExp[] = [
  /^(node:)?(http|https|http2|net|tls|dgram|dns)(\/|$)/,
  /^(axios|undici|node-fetch|cross-fetch|isomorphic-fetch|ky|got|ws|isomorphic-ws|socket\.io-client)(\/|$)/,
  /^(ethers|viem|web3|wagmi)(\/|$)/,
  /^@wagmi\//,
  /^@breeztech\//,
  /^@(reown|walletconnect)\//,
];

/**
 * Value imports the wallet code may use, by module. Type-only imports are free. Modules of this app are named by their
 * path below `src/` without extension; a module of the wallet folder itself is free when it is a wallet file. Every
 * other import of `@dfx.swiss/core`, `@dfx.swiss/react` or of this app outside the wallet folder fails: the app's
 * contexts and hooks wrap the DFX API (for example `hooks/blockchain-balance.hook` loads balances through `useApi`).
 */
const ALLOWED_IMPORTS: Record<string, Set<string>> = {
  '@dfx.swiss/core': new Set(['WalletApi', 'ApiException']),
  '@dfx.swiss/react': new Set(['useWalletApi', 'Blockchain']),
  // Not the whole package: it also exports its own data paths (EsploraClient, DfxData, PricePolicy, Blocklists,
  // PasskeyAuth, Spark), which are known violations in DFXswiss/packages.
  '@dfx.swiss/wallet': new Set([
    'checkPasskeyPlatform',
    'openInSystemBrowser',
    'passkeyDiagnostic',
    'LoginAutoSigner',
    'LoginMessageMismatchError',
    'RP_IDS',
  ]),
  'contexts/settings.context': new Set(['useSettingsContext']), // translation and locale
  'hooks/navigation.hook': new Set(['useNavigation']),
  'hooks/clipboard.hook': new Set(['useClipboard']),
  'components/payment/qr-code': new Set(['QrBasic']),
  'components/home/connect-shared': new Set(['ConnectProps']),
  'config/api': new Set(['Api']),
};

/**
 * `@dfx.swiss/core`, `@dfx.swiss/react` and `@dfx.swiss/wallet`, also through a subpath (`@dfx.swiss/react/dist/index`):
 * a subpath counts as its package, with the same allowed names.
 */
const GOVERNED_PACKAGE = /^(@dfx\.swiss\/(?:core|react|wallet))(\/|$)/;

/**
 * The only other npm packages the wallet code may import, by exact name. Every other package fails, also one that is
 * not a known network module: the app depends on SDKs with their own connections (alchemy-sdk, @tatumio/tatum,
 * @solana/web3.js, tronweb, ...). A package added here needs the same review as a change of the rule.
 */
const ALLOWED_PACKAGES = new Set(['react', 'react-router-dom', 'bignumber.js', '@dfx.swiss/react-components']);

/**
 * Per file: imports beyond ALLOWED_IMPORTS. `wallet-client.ts` builds the one WalletApi (with its DfxHttpClient on the
 * versioned API URL, checked below). `passkey-dfx-account.ts` is the named exception above: only the DFX login for buy
 * and sell, with the DFX session contexts and the app's wallet context for it.
 */
const FILE_EXCEPTIONS: Record<string, Record<string, Set<string>>> = {
  'wallet-client.ts': {
    '@dfx.swiss/core': new Set(['DfxHttpClient']),
    // The wallet's own objects on that WalletApi: sign-in, passkey ceremonies, their cache, Bitcoin sending.
    '@dfx.swiss/wallet': new Set([
      'BitcoinSend',
      'CredentialCache',
      'PasskeyCeremonies',
      'WalletApiAuth',
      'walletApiBitcoinNetwork',
    ]),
  },
  'passkey-dfx-account.ts': {
    '@dfx.swiss/react': new Set(['useAuthContext', 'useSessionContext']),
    'contexts/wallet.context': new Set(['WalletType', 'useWalletContext']),
  },
};

const WALLET_FOLDER = 'components/home/wallet';

/**
 * A module of the wallet folder (its path below the folder, without extension) is a wallet file when its first path
 * segment is `passkey-*`, `wallet-client` or `connect-passkey`: a file of that name, or anything in a folder of that
 * name. walletFiles() checks every one of them, whatever its extension, so an import of a wallet file is always an
 * import of checked code.
 */
function isWalletFile(module: string): boolean {
  const first = module.split('/')[0];
  return /^passkey-/.test(first) || first === 'wallet-client' || first === 'connect-passkey';
}

/**
 * The module an import names, as checked here: a governed package (a subpath maps to its package), `wallet:<path>`, an
 * app path, or `package:<name>` for any other npm package. `fromFile` is the importing file below the wallet folder; a
 * relative import is resolved from its folder.
 */
export function governedModule(specifier: string, fromFile = 'a.ts'): string {
  const governed = GOVERNED_PACKAGE.exec(specifier);
  if (governed) return governed[1];
  if (!specifier.startsWith('.') && !specifier.startsWith('src/')) return `package:${specifier}`;
  const path = specifier.startsWith('src/')
    ? posix.normalize(specifier.slice('src/'.length))
    : posix.normalize(posix.join(WALLET_FOLDER, posix.dirname(fromFile), specifier));
  const module = path.replace(/\.(tsx?|jsx?|mjs|cjs)$/, '').replace(/\/index$/, '');
  if (module.startsWith(`${WALLET_FOLDER}/`)) return `wallet:${module.slice(WALLET_FOLDER.length + 1)}`;
  return module;
}

const SOURCE_FILE = /\.(tsx?|jsx?|mjs|cjs)$/;

/**
 * Every source file of the wallet code, also in subfolders of a wallet name (symbolic links followed) and whatever its
 * script extension.
 */
export function walletFiles(directory = WALLET_DIR, prefix = ''): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const name = `${prefix}${entry}`;
    const module = name.replace(SOURCE_FILE, '');
    if (!isWalletFile(module)) return [];
    if (statSync(join(directory, entry)).isDirectory()) return walletFiles(join(directory, entry), `${name}/`);
    return SOURCE_FILE.test(entry) && !entry.endsWith('.d.ts') ? [name] : [];
  });
}

/** The parser of a file by its extension: JSX also in `.js`, as Create React App builds it. */
function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.ts')) return ts.ScriptKind.TS;
  return ts.ScriptKind.JSX;
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

const GLOBAL_OWNERS = ['globalThis', 'window', 'self', 'navigator'];

/** The global object `expression` is, also reached through another one (`window.navigator`), or undefined. */
function globalOwner(expression: ts.Expression): string | undefined {
  const owner = unwrap(expression);
  if (ts.isIdentifier(owner)) return GLOBAL_OWNERS.includes(owner.text) ? owner.text : undefined;
  if (ts.isPropertyAccessExpression(owner) && GLOBAL_OWNERS.includes(owner.name.text)) {
    const outer = globalOwner(owner.expression);
    return outer ? `${outer}.${owner.name.text}` : undefined;
  }
  return undefined;
}

function isGlobalReference(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isBindingElement(parent) ||
      ts.isJsxAttribute(parent)) &&
    parent.name === node
  ) {
    return false;
  }
  return !(ts.isTypeReferenceNode(parent) || ts.isTypeQueryNode(parent) || ts.isQualifiedName(parent));
}

export function findViolations(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const violations: string[] = [];
  const report = (node: ts.Node, finding: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.push(`${file}:${line + 1}: ${finding}`);
  };
  const exceptions = FILE_EXCEPTIONS[file] ?? {};
  // `names` are the imported value names; 'all' is a default, namespace or `export *`; 'runtime' an import() or require.
  const checkImport = (node: ts.Node, specifier: ts.Expression | undefined, names: string[] | 'all' | 'runtime') => {
    if (!specifier || !ts.isStringLiteralLike(specifier)) {
      // Only import() and require take an expression; a computed name (a variable, a template with `${}`) could load
      // any module, and webpack bundles it as a context module. It cannot be checked, so it fails.
      report(node, 'loads a computed module');
      return;
    }
    if (NETWORK_MODULES.some((pattern) => pattern.test(specifier.text))) {
      report(node, `imports '${specifier.text}', which opens its own connections`);
      return;
    }
    const module = governedModule(specifier.text, file);
    if (module.startsWith('package:')) {
      if (!ALLOWED_PACKAGES.has(specifier.text)) {
        report(node, `imports '${specifier.text}', which is not an allowed package for the wallet`);
      }
      return;
    }
    if (module.startsWith('wallet:')) {
      const path = module.slice('wallet:'.length);
      if (!isWalletFile(path)) {
        report(node, `imports '${specifier.text}' from the wallet folder, which is not a wallet file`);
      } else if (/\.[^/]+$/.test(path)) {
        // `./passkey-x.wasm`, `./passkey-x.json`: a wallet name, but not a source file walletFiles() checks.
        report(node, `imports '${specifier.text}' from the wallet folder, which is not a checked source file`);
      }
      return;
    }
    if (names === 'runtime') {
      report(node, `loads '${specifier.text}' at runtime, outside the allowed imports`);
      return;
    }
    const allowed = new Set([...(ALLOWED_IMPORTS[module] ?? []), ...(exceptions[module] ?? [])]);
    if (allowed.size === 0) {
      report(node, `imports '${specifier.text}', which is not an allowed module for the wallet`);
      return;
    }
    if (names === 'all') {
      report(node, `imports all of '${specifier.text}', not only its allowed names`);
      return;
    }
    names
      .filter((name) => !allowed.has(name))
      .forEach((name) => report(node, `uses ${name} of '${specifier.text}', not wallet-api`));
  };

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      if (!clause) {
        checkImport(node, node.moduleSpecifier, 'all'); // side-effect import
      } else if (!clause.isTypeOnly) {
        const bindings = clause.namedBindings;
        if (clause.name || (bindings && ts.isNamespaceImport(bindings))) {
          checkImport(node, node.moduleSpecifier, 'all');
        }
        // `import { type A, type B } from 'x'` loads nothing at runtime, like `import type`; `import {} from 'x'` does.
        const allTypes =
          bindings &&
          ts.isNamedImports(bindings) &&
          bindings.elements.length > 0 &&
          bindings.elements.every((element) => element.isTypeOnly);
        if (bindings && ts.isNamedImports(bindings) && !allTypes) {
          checkImport(
            node,
            node.moduleSpecifier,
            bindings.elements
              .filter((element) => !element.isTypeOnly)
              .map((element) => (element.propertyName ?? element.name).text),
          );
        }
      }
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      // `import x = require('axios')`
      if (!node.isTypeOnly) checkImport(node, node.moduleReference.expression, 'all');
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      !node.isTypeOnly &&
      // `export { type A } from 'x'` loads nothing at runtime.
      !(
        node.exportClause &&
        ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.length > 0 &&
        node.exportClause.elements.every((element) => element.isTypeOnly)
      )
    ) {
      const clause = node.exportClause;
      checkImport(
        node,
        node.moduleSpecifier,
        clause && ts.isNamedExports(clause)
          ? clause.elements
              .filter((element) => !element.isTypeOnly)
              .map((element) => (element.propertyName ?? element.name).text)
          : 'all',
      );
    } else if (ts.isCallExpression(node)) {
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if (isRequire || node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        checkImport(node, node.arguments[0], 'runtime');
      }
    }
    // `require` other than called directly (`require.context(...)`, `const r = require`) loads modules unchecked.
    if (ts.isIdentifier(node) && node.text === 'require' && isGlobalReference(node)) {
      const parent = node.parent;
      if (!(ts.isCallExpression(parent) && parent.expression === node)) {
        report(node, 'uses require other than as a direct call');
      }
    }
    // `import.meta.webpackContext(...)`, `new URL('./x', import.meta.url)` for a worker: module loading the check
    // cannot follow.
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
      report(node, 'uses import.meta');
    }
    // `new Image().src = url` sends a request with whatever the URL carries.
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Image') {
      report(node, 'creates an Image, whose src sends a request');
    }
    // `module.require('axios')` and webpack's own loader reach any module of the bundle.
    if (ts.isIdentifier(node) && WEBPACK_LOADERS.has(node.text) && isGlobalReference(node)) {
      report(node, `uses ${node.text}, which loads modules the check does not see`);
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'require' &&
      ts.isIdentifier(unwrap(node.expression)) &&
      (unwrap(node.expression) as ts.Identifier).text === 'module'
    ) {
      report(node, 'uses module.require, which loads modules the check does not see');
    }
    if (ts.isIdentifier(node) && WORKER_GLOBALS.has(node.text) && isGlobalReference(node)) {
      report(node, `starts a worker with ${node.text}, whose code the check does not see`);
    }
    if (ts.isIdentifier(node) && NETWORK_GLOBALS.has(node.text) && isGlobalReference(node)) {
      report(node, `uses the network global ${node.text}`);
    }
    if (ts.isPropertyAccessExpression(node)) {
      // `globalThis.fetch`, `window.navigator.sendBeacon`, `new window.Worker(u)`, `navigator.serviceWorker`.
      const owner = globalOwner(node.expression);
      if (owner && NETWORK_GLOBALS.has(node.name.text)) {
        report(node, `uses the network global ${owner}.${node.name.text}`);
      }
      if (owner && WORKER_GLOBALS.has(node.name.text)) {
        report(node, `starts a worker with ${owner}.${node.name.text}, whose code the check does not see`);
      }
    }
    if (ts.isElementAccessExpression(node)) {
      // `window['fetch']`; a computed key could name any global.
      const owner = globalOwner(node.expression);
      const key = node.argumentExpression;
      if (owner && ts.isStringLiteralLike(key)) {
        if (NETWORK_GLOBALS.has(key.text)) report(node, `uses the network global ${owner}.${key.text}`);
        if (WORKER_GLOBALS.has(key.text)) {
          report(node, `starts a worker with ${owner}.${key.text}, whose code the check does not see`);
        }
      } else if (owner && !ts.isNumericLiteral(key)) {
        report(node, `reads a computed property of ${owner}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

describe('wallet client rule: the passkey wallet of this app talks to wallet-api only', () => {
  it('finds the wallet files', () => {
    expect(walletFiles()).toEqual(expect.arrayContaining(['wallet-client.ts', 'passkey-desk.tsx']));
  });

  it('has no wallet file that calls another service itself', () => {
    const violations = walletFiles().flatMap((name) =>
      findViolations(name, readFileSync(join(WALLET_DIR, name), 'utf8')),
    );
    expect(violations).toEqual([]);
  });

  it('builds its WalletApi on the versioned DFX API URL, below which WalletApi addresses only wallet/', () => {
    mockHttpClients.length = 0;
    mockWalletApis.length = 0;
    const api = createWalletApi() as unknown as { http: unknown };
    expect(mockHttpClients).toEqual([{ apiUrl: `${Api.url.replace(/\/$/, '')}/${Api.version}` }]);
    expect(mockWalletApis).toHaveLength(1);
    expect(api.http).toBe(mockWalletApis[0]);
  });

  it('creates no other client in the wallet files than the WalletApi of createWalletApi', () => {
    const constructions = walletFiles().flatMap((name) =>
      [...readFileSync(join(WALLET_DIR, name), 'utf8').matchAll(/new (DfxHttpClient|WalletApi)\(/g)].map(
        (match) => `${name}: ${match[1]}`,
      ),
    );
    expect(constructions).toEqual(['wallet-client.ts: DfxHttpClient', 'wallet-client.ts: WalletApi']);
  });

  it.each([
    ['a.ts', "import axios from 'axios';", "a.ts:1: imports 'axios', which opens its own connections"],
    ['a.ts', 'await fetch(url);', 'a.ts:1: uses the network global fetch'],
    ['a.ts', 'window.fetch(url);', 'a.ts:1: uses the network global window.fetch'],
    ['a.ts', 'new WebSocket(url);', 'a.ts:1: uses the network global WebSocket'],
    ['a.ts', "import { useApi } from '@dfx.swiss/react';", "a.ts:1: uses useApi of '@dfx.swiss/react', not wallet-api"],
    [
      'a.ts',
      "import { WalletDataApi } from '@dfx.swiss/core';",
      "a.ts:1: uses WalletDataApi of '@dfx.swiss/core', not wallet-api",
    ],
    [
      'a.ts',
      "import { useAuthContext } from '@dfx.swiss/react';",
      "a.ts:1: uses useAuthContext of '@dfx.swiss/react', not wallet-api",
    ],
    [
      'a.ts',
      "const sdk = await import('@breeztech/breez-sdk-spark');",
      "a.ts:1: imports '@breeztech/breez-sdk-spark', which opens its own connections",
    ],
    // App modules outside the wallet folder wrap the DFX API; only the listed ones are allowed.
    [
      'passkey-desk.tsx',
      "import { useBlockchainBalance } from '../../../hooks/blockchain-balance.hook';",
      "passkey-desk.tsx:1: imports '../../../hooks/blockchain-balance.hook', which is not an allowed module for the wallet",
    ],
    [
      'passkey-desk.tsx',
      "import { useBlockchainBalance } from 'src/hooks/blockchain-balance.hook';",
      "passkey-desk.tsx:1: imports 'src/hooks/blockchain-balance.hook', which is not an allowed module for the wallet",
    ],
    [
      'passkey-desk.tsx',
      "import { useSettingsContext, useFiat } from '../../../contexts/settings.context';",
      "passkey-desk.tsx:1: uses useFiat of '../../../contexts/settings.context', not wallet-api",
    ],
    [
      'passkey-desk.tsx',
      "import { useWalletContext } from '../../../contexts/wallet.context';",
      "passkey-desk.tsx:1: imports '../../../contexts/wallet.context', which is not an allowed module for the wallet",
    ],
    [
      'passkey-desk.tsx',
      "import ConnectMetaMask from './connect-metamask';",
      "passkey-desk.tsx:1: imports './connect-metamask' from the wallet folder, which is not a wallet file",
    ],
    // Every way of loading or passing on a governed module is checked, not only named imports.
    [
      'a.ts',
      "import * as react from '@dfx.swiss/react';",
      "a.ts:1: imports all of '@dfx.swiss/react', not only its allowed names",
    ],
    [
      'a.ts',
      "import core from '@dfx.swiss/core';",
      "a.ts:1: imports all of '@dfx.swiss/core', not only its allowed names",
    ],
    [
      'a.ts',
      "const { useApi } = await import('@dfx.swiss/react');",
      "a.ts:1: loads '@dfx.swiss/react' at runtime, outside the allowed imports",
    ],
    [
      'a.ts',
      "const client = require('@dfx.swiss/core').DfxApiClient;",
      "a.ts:1: loads '@dfx.swiss/core' at runtime, outside the allowed imports",
    ],
    ['a.ts', "export { useApi } from '@dfx.swiss/react';", "a.ts:1: uses useApi of '@dfx.swiss/react', not wallet-api"],
    [
      'a.ts',
      "export * from '@dfx.swiss/core';",
      "a.ts:1: imports all of '@dfx.swiss/core', not only its allowed names",
    ],
    [
      'a.ts',
      "import { DfxHttpClient } from '@dfx.swiss/core';",
      "a.ts:1: uses DfxHttpClient of '@dfx.swiss/core', not wallet-api",
    ],
    // Subpaths of the DFX packages count as the package.
    [
      'a.ts',
      "import { useApi } from '@dfx.swiss/react/dist/index';",
      "a.ts:1: uses useApi of '@dfx.swiss/react/dist/index', not wallet-api",
    ],
    [
      'a.ts',
      "import { DfxApiClient } from '@dfx.swiss/core/dist/client/DfxApiClient';",
      "a.ts:1: uses DfxApiClient of '@dfx.swiss/core/dist/client/DfxApiClient', not wallet-api",
    ],
    [
      'a.ts',
      "export * from '@dfx.swiss/react/dist';",
      "a.ts:1: imports all of '@dfx.swiss/react/dist', not only its allowed names",
    ],
    [
      'a.ts',
      "const r = await import('@dfx.swiss/react/dist/index');",
      "a.ts:1: loads '@dfx.swiss/react/dist/index' at runtime, outside the allowed imports",
    ],
    // npm packages: an allow list, not a deny list.
    [
      'a.ts',
      "import { Alchemy } from 'alchemy-sdk';",
      "a.ts:1: imports 'alchemy-sdk', which is not an allowed package for the wallet",
    ],
    [
      'a.ts',
      "import { TatumSDK } from '@tatumio/tatum';",
      "a.ts:1: imports '@tatumio/tatum', which is not an allowed package for the wallet",
    ],
    [
      'a.ts',
      "import { Connection } from '@solana/web3.js';",
      "a.ts:1: imports '@solana/web3.js', which is not an allowed package for the wallet",
    ],
    [
      'a.ts',
      "const sdk = await import('tronweb');",
      "a.ts:1: imports 'tronweb', which is not an allowed package for the wallet",
    ],
    [
      'a.ts',
      "import 'some-polyfill';",
      "a.ts:1: imports 'some-polyfill', which is not an allowed package for the wallet",
    ],
    [
      'a.ts',
      "import { x } from 'react-dom/server';",
      "a.ts:1: imports 'react-dom/server', which is not an allowed package for the wallet",
    ],
    // A computed module name cannot be checked.
    ['a.ts', 'const m = await import(`../../../hooks/${name}`);', 'a.ts:1: loads a computed module'],
    ['a.ts', 'const m = await import(name);', 'a.ts:1: loads a computed module'],
    ['a.ts', "const m = require('../' + name);", 'a.ts:1: loads a computed module'],
    // Module loading the check cannot follow.
    [
      'a.ts',
      "const hooks = require.context('../../../hooks', true, /\\.hook$/);",
      'a.ts:1: uses require other than as a direct call',
    ],
    ['a.ts', "const r = require; r('axios');", 'a.ts:1: uses require other than as a direct call'],
    ['a.ts', "const hooks = import.meta.webpackContext('../../../hooks');", 'a.ts:1: uses import.meta'],
    [
      'a.ts',
      "const w = new Worker(new URL('./worker.ts', import.meta.url));",
      'a.ts:1: starts a worker with Worker, whose code the check does not see',
    ],
    ['a.ts', "import axios = require('axios');", "a.ts:1: imports 'axios', which opens its own connections"],
    [
      'a.ts',
      "const a = module.require('axios');",
      'a.ts:1: uses module.require, which loads modules the check does not see',
    ],
    [
      'a.ts',
      'const m = __webpack_require__(id);',
      'a.ts:1: uses __webpack_require__, which loads modules the check does not see',
    ],
    [
      'a.ts',
      'const w = new window.Worker(u);',
      'a.ts:1: starts a worker with window.Worker, whose code the check does not see',
    ],
    [
      'a.ts',
      'const w = new globalThis.SharedWorker(u);',
      'a.ts:1: starts a worker with globalThis.SharedWorker, whose code the check does not see',
    ],
    [
      'a.ts',
      "navigator.serviceWorker.register('/sw.js');",
      'a.ts:1: starts a worker with navigator.serviceWorker, whose code the check does not see',
    ],
    ['a.ts', "window['fetch'](u);", 'a.ts:1: uses the network global window.fetch'],
    ['a.ts', 'const pc = new RTCPeerConnection();', 'a.ts:1: uses the network global RTCPeerConnection'],
    ['a.ts', 'const t = new WebTransport(url);', 'a.ts:1: uses the network global WebTransport'],
    [
      'a.ts',
      "new Image().src = 'https://x.example/?a=' + addr;",
      'a.ts:1: creates an Image, whose src sends a request',
    ],
    ['a.ts', 'const f = globalThis[name];', 'a.ts:1: reads a computed property of globalThis'],
    ['a.ts', 'window.navigator.sendBeacon(u, b);', 'a.ts:1: uses the network global window.navigator.sendBeacon'],
    // JSX in a .js or .jsx wallet file is parsed, so the code inside it is checked.
    [
      'passkey-x.js',
      'export const A = () => <div>{fetch(url)}</div>;',
      'passkey-x.js:1: uses the network global fetch',
    ],
    [
      'passkey-x.jsx',
      "export const A = () => <div>{import('axios')}</div>;",
      "passkey-x.jsx:1: imports 'axios', which opens its own connections",
    ],
    [
      'a.ts',
      "import x from './passkey-x.wasm';",
      "a.ts:1: imports './passkey-x.wasm' from the wallet folder, which is not a checked source file",
    ],
    // @dfx.swiss/wallet: only its allowed names, not its own data paths.
    [
      'a.ts',
      "import { EsploraClient } from '@dfx.swiss/wallet';",
      "a.ts:1: uses EsploraClient of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import { DfxData } from '@dfx.swiss/wallet';",
      "a.ts:1: uses DfxData of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import { PricePolicy } from '@dfx.swiss/wallet';",
      "a.ts:1: uses PricePolicy of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import { Blocklists } from '@dfx.swiss/wallet';",
      "a.ts:1: uses Blocklists of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import { PasskeyAuth } from '@dfx.swiss/wallet';",
      "a.ts:1: uses PasskeyAuth of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import { SparkWallet } from '@dfx.swiss/wallet';",
      "a.ts:1: uses SparkWallet of '@dfx.swiss/wallet', not wallet-api",
    ],
    [
      'a.ts',
      "import * as wallet from '@dfx.swiss/wallet';",
      "a.ts:1: imports all of '@dfx.swiss/wallet', not only its allowed names",
    ],
    [
      'a.ts',
      "import { EsploraClient } from '@dfx.swiss/wallet/dist/providers/esplora';",
      "a.ts:1: uses EsploraClient of '@dfx.swiss/wallet/dist/providers/esplora', not wallet-api",
    ],
    [
      'passkey-desk.tsx',
      "import { BitcoinSend } from '@dfx.swiss/wallet';",
      "passkey-desk.tsx:1: uses BitcoinSend of '@dfx.swiss/wallet', not wallet-api",
    ],
    // A nested wallet file resolves its relative imports from its own folder.
    [
      'passkey-net/index.ts',
      "import { useApi } from '../../../../hooks/api.hook';",
      "passkey-net/index.ts:1: imports '../../../../hooks/api.hook', which is not an allowed module for the wallet",
    ],
  ])('reports %s %s', (file, text, violation) => {
    expect(findViolations(file, text)).toContain(violation);
  });

  it.each([
    ['a.ts', "import { useWalletApi } from '@dfx.swiss/react';"],
    ['wallet-client.ts', "import { DfxHttpClient, WalletApi } from '@dfx.swiss/core';"],
    ['a.ts', "import type { DfxApiClient } from '@dfx.swiss/core';"],
    ['a.ts', "const link = 'https://mempool.space/tx/';"],
    ['passkey-dfx-account.ts', "import { Blockchain, useAuthContext, useSessionContext } from '@dfx.swiss/react';"],
    ['passkey-dfx-account.ts', "import { WalletType, useWalletContext } from '../../../contexts/wallet.context';"],
    ['passkey-desk.tsx', "import { useSettingsContext } from '../../../contexts/settings.context';"],
    ['passkey-desk.tsx', "import PasskeyTxDetail from './passkey-tx-detail';"],
    ['passkey-desk.tsx', "import type { Fiat } from '../../../hooks/blockchain-balance.hook';"],
    ['a.ts', "import { useEffect } from 'react';"],
    ['a.ts', "import { useParams } from 'react-router-dom';"],
    ['a.ts', "import BigNumber from 'bignumber.js';"],
    ['a.ts', "import { checkPasskeyPlatform } from '@dfx.swiss/wallet';"],
    ['a.ts', "import { StyledButton } from '@dfx.swiss/react-components';"],
    ['a.ts', "import type { Alchemy } from 'alchemy-sdk';"],
    ['a.ts', "import { useWalletApi } from '@dfx.swiss/react/dist/index';"],
    ['a.ts', 'const m = await import(`./passkey-desk`);'],
    ['a.ts', "import { type Alchemy } from 'alchemy-sdk';"],
    ['a.ts', "import { type EsploraClient } from '@dfx.swiss/wallet';"],
    ['a.ts', "import { RP_IDS, type KeyRing } from '@dfx.swiss/wallet';"],
    ['wallet-client.ts', "import { BitcoinSend, WalletApiAuth } from '@dfx.swiss/wallet';"],
    ['a.ts', "import { x } from './passkey-net';"],
    ['a.ts', "import { x } from './passkey-net/index';"],
    ['passkey-net/index.ts', "import { x } from '../passkey-desk';"],
    ['a.ts', 'const frame = window[0];'],
    ['a.ts', "export { type Alchemy } from 'alchemy-sdk';"],
    ['a.ts', "import { x } from './passkey-desk.tsx';"],
  ])('accepts %s %s', (file, text) => {
    expect(findViolations(file, text)).toEqual([]);
  });

  it('checks every wallet file: other extensions and subfolders of a wallet name included', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wallet-files-'));
    try {
      mkdirSync(join(dir, 'passkey-net'));
      for (const name of [
        'passkey-net/index.ts',
        'passkey-x.js',
        'passkey-z.jsx',
        'passkey-y.d.ts',
        'passkey-w.json',
        'connect-ledger.tsx',
        'wallet-client.ts',
      ]) {
        writeFileSync(join(dir, name), '');
      }
      expect(walletFiles(dir).sort()).toEqual([
        'passkey-net/index.ts',
        'passkey-x.js',
        'passkey-z.jsx',
        'wallet-client.ts',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(governedModule('./passkey-net.js')).toBe('wallet:passkey-net');
    expect(governedModule('./passkey-net/index.ts')).toBe('wallet:passkey-net');
    expect(governedModule('./connect-ledger')).toBe('wallet:connect-ledger');
    expect(findViolations('a.ts', "import { x } from './connect-ledger';")).toEqual([
      "a.ts:1: imports './connect-ledger' from the wallet folder, which is not a wallet file",
    ]);
  });

  it('does not report `import {} from` as type-only: it loads the module', () => {
    expect(findViolations('a.ts', "import {} from 'alchemy-sdk';")).toEqual([
      "a.ts:1: imports 'alchemy-sdk', which is not an allowed package for the wallet",
    ]);
  });
});
