import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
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

const NETWORK_GLOBALS = new Set(['fetch', 'WebSocket', 'XMLHttpRequest', 'EventSource', 'sendBeacon']);

const NETWORK_MODULES: RegExp[] = [
  /^(node:)?(http|https|http2|net|tls|dgram|dns)(\/|$)/,
  /^(axios|undici|node-fetch|cross-fetch|isomorphic-fetch|ky|got|ws|isomorphic-ws|socket\.io-client)(\/|$)/,
  /^(ethers|viem|web3|wagmi)(\/|$)/,
  /^@wagmi\//,
  /^@breeztech\//,
  /^@(reown|walletconnect)\//,
];

/** Value imports of the DFX packages the wallet code may use. Type-only imports are free. */
const ALLOWED_PACKAGE_IMPORTS: Record<string, Set<string>> = {
  '@dfx.swiss/core': new Set(['WalletApi', 'DfxHttpClient', 'ApiException']),
  '@dfx.swiss/react': new Set(['useWalletApi', 'Blockchain']),
};

/** The named exception above: only the DFX login for buy and sell, in this one file, with these two hooks. */
const DFX_CUSTOMER_PART: Record<string, Set<string>> = {
  'passkey-dfx-account.ts': new Set(['useAuthContext', 'useSessionContext']),
};

export function walletFiles(): string[] {
  return readdirSync(WALLET_DIR).filter(
    (name) => /^passkey-.*\.tsx?$/.test(name) || name === 'wallet-client.ts' || name === 'connect-passkey.tsx',
  );
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isTypeAssertionExpression(current)) {
    current = current.expression;
  }
  return current;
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
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const violations: string[] = [];
  const report = (node: ts.Node, finding: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.push(`${file}:${line + 1}: ${finding}`);
  };
  const checkModule = (node: ts.Node, specifier: ts.Expression | undefined) => {
    if (
      specifier &&
      ts.isStringLiteralLike(specifier) &&
      NETWORK_MODULES.some((pattern) => pattern.test(specifier.text))
    ) {
      report(node, `imports '${specifier.text}', which opens its own connections`);
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (!clause?.isTypeOnly) {
        checkModule(node, node.moduleSpecifier);
        const allowed = ALLOWED_PACKAGE_IMPORTS[node.moduleSpecifier.text];
        const bindings = clause?.namedBindings;
        if (allowed && bindings && ts.isNamedImports(bindings)) {
          const exception = DFX_CUSTOMER_PART[file] ?? new Set<string>();
          bindings.elements
            .filter((element) => !element.isTypeOnly)
            .map((element) => (element.propertyName ?? element.name).text)
            .filter((name) => !allowed.has(name) && !exception.has(name))
            .forEach((name) => report(node, `uses ${name} of ${node.moduleSpecifier.getText(source)}, not wallet-api`));
        } else if (allowed && (clause?.name || (bindings && ts.isNamespaceImport(bindings)))) {
          report(node, `imports all of ${node.moduleSpecifier.getText(source)}, not only its wallet-api client`);
        }
      }
    } else if (ts.isExportDeclaration(node)) {
      if (!node.isTypeOnly) checkModule(node, node.moduleSpecifier);
    } else if (ts.isCallExpression(node)) {
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if (isRequire || node.expression.kind === ts.SyntaxKind.ImportKeyword) checkModule(node, node.arguments[0]);
    }
    if (ts.isIdentifier(node) && NETWORK_GLOBALS.has(node.text) && isGlobalReference(node)) {
      report(node, `uses the network global ${node.text}`);
    }
    if (ts.isPropertyAccessExpression(node) && NETWORK_GLOBALS.has(node.name.text)) {
      const owner = unwrap(node.expression);
      if (ts.isIdentifier(owner) && ['globalThis', 'window', 'self', 'navigator'].includes(owner.text)) {
        report(node, `uses the network global ${owner.text}.${node.name.text}`);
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
  ])('reports %s %s', (file, text, violation) => {
    expect(findViolations(file, text)).toContain(violation);
  });

  it.each([
    ['a.ts', "import { useWalletApi } from '@dfx.swiss/react';"],
    ['a.ts', "import { DfxHttpClient, WalletApi } from '@dfx.swiss/core';"],
    ['a.ts', "import type { DfxApiClient } from '@dfx.swiss/core';"],
    ['a.ts', "const link = 'https://mempool.space/tx/';"],
    ['passkey-dfx-account.ts', "import { Blockchain, useAuthContext, useSessionContext } from '@dfx.swiss/react';"],
  ])('accepts %s %s', (file, text) => {
    expect(findViolations(file, text)).toEqual([]);
  });
});
