import type { Blockchain } from '@dfx.swiss/react';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join, relative, sep } from 'path';
import * as ts from 'typescript';

function moduleSpecifiers(file: string, text: string): string[] {
  const scriptKind = file.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : file.endsWith('.ts')
      ? ts.ScriptKind.TS
      : file.endsWith('.jsx')
        ? ts.ScriptKind.JSX
        : ts.ScriptKind.JS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind);
  const specifiers: string[] = [];

  const visit = (node: ts.Node): void => {
    let specifier: ts.Expression | undefined;
    if (ts.isImportDeclaration(node)) {
      specifier = node.moduleSpecifier;
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      specifier = node.moduleReference.expression;
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      specifier = node.moduleSpecifier;
    } else if (
      ts.isCallExpression(node) &&
      ((ts.isIdentifier(node.expression) && node.expression.text === 'require') ||
        node.expression.kind === ts.SyntaxKind.ImportKeyword)
    ) {
      specifier = node.arguments[0];
    }

    if (specifier && ts.isStringLiteralLike(specifier)) specifiers.push(specifier.text);
    ts.forEachChild(node, visit);
  };

  visit(source);
  return specifiers;
}

const mockOnLogin = jest.fn();
const mockOnCancel = jest.fn();
const mockOnSwitch = jest.fn();
const mockBlockchain = 'Ethereum' as Blockchain;

function mockMarker(name: string) {
  return {
    __esModule: true,
    default: (props: { wallet: string; blockchain?: string; isConnect: boolean; onCancel: () => void }) => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const React = require('react');
      return React.createElement(
        'div',
        { 'data-testid': `connect-${name}` },
        React.createElement('span', null, `${name}:${props.wallet}:${props.blockchain}:${props.isConnect}`),
        React.createElement('button', { type: 'button', onClick: props.onCancel }, `cancel-${name}`),
      );
    },
  };
}

// The real WalletType enum is used, so the dependencies of wallet.context are stubbed.
jest.mock('@dfx.swiss/react/dist/definitions/auth', () => ({
  AuthWalletType: { METAMASK: 'MetaMask', WALLET_BROWSER: 'WalletBrowser', RABBY: 'Rabby' },
}));

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { ETHEREUM: 'Ethereum', BITCOIN: 'Bitcoin' },
  Utils: { isJwt: () => false },
  useApiSession: () => ({ updateSession: () => undefined }),
  useAuth: () => ({ getSignMessage: () => undefined }),
  useSessionContext: () => ({
    isInitialized: false,
    isLoggedIn: false,
    logout: () => undefined,
    authenticate: () => undefined,
  }),
  useUserContext: () => ({ addSpecialCode: () => undefined, reloadUser: () => undefined }),
}));

// The user the app has loaded for its DFX session (customer-user.hook.ts has its own test); here only what the wallet gets.
let mockCustomerUser: { kyc: { level: number } } | undefined;
jest.mock('../hooks/customer-user.hook', () => ({
  useCustomerUser: () => ({ user: mockCustomerUser, isSettled: true }),
}));

jest.mock('../hooks/wallets/metamask.hook', () => ({
  WalletType: { META_MASK: 'MetaMask', RABBY: 'Rabby', IN_APP_BROWSER: 'InAppBrowser' },
  useMetaMask: () => ({ getWalletType: () => undefined }),
}));

jest.mock('../hooks/store.hook', () => ({
  useStore: () => ({
    activeWallet: { get: () => undefined, set: () => undefined, remove: () => undefined },
  }),
}));

jest.mock('../contexts/balance.context', () => ({
  useBalanceContext: () => ({ readBalances: () => undefined }),
}));

jest.mock('browser-lang', () => ({
  __esModule: true,
  default: () => 'en',
}));

jest.mock('jwt-decode', () => ({
  jwtDecode: () => ({}),
}));

// wallet.context renders the link-login gate, which loads the ESM-only component library (url-login-gate.test.tsx).
jest.mock('../components/url-login-gate', () => ({
  UrlLoginGate: ({ children }: { children?: unknown }) => children,
}));

let mockIsEmbedded = false;
const mockScrollRef = { current: document.createElement('div') };
jest.mock('../contexts/layout.context', () => ({
  useLayoutContext: () => ({ scrollRef: mockScrollRef }),
}));
let mockInvite: string | undefined;
let mockInvitePending = false;
jest.mock('../hooks/app-params.hook', () => ({ useAppParams: () => ({ invite: mockInvite }) }));
jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({
    isInitialized: true,
    params: {},
    setRedirectPath: () => undefined,
    isEmbedded: mockIsEmbedded,
    invitePending: mockInvitePending,
  }),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string) => text,
  }),
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: ({ children }: { children?: unknown }) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const React = require('react');
    return React.createElement('div', null, children);
  },
}));

jest.mock('../components/home/wallet/connect-metamask', () => mockMarker('metamask'));
jest.mock('../components/home/wallet/connect-ledger', () => mockMarker('ledger'));
jest.mock('../components/home/wallet/connect-bitbox', () => mockMarker('bitbox'));
jest.mock('../components/home/wallet/connect-trezor', () => mockMarker('trezor'));
jest.mock('../components/home/wallet/connect-cli', () => mockMarker('cli'));
jest.mock('../components/home/wallet/connect-taro', () => mockMarker('taro'));
jest.mock('../components/home/wallet/connect-wallet-connect', () => mockMarker('wallet-connect'));
jest.mock('../components/home/wallet/connect-monero', () => mockMarker('monero'));
jest.mock('../components/home/wallet/connect-phantom', () => mockMarker('phantom'));
jest.mock('../components/home/wallet/connect-trust-sol', () => mockMarker('trust-sol'));
jest.mock('../components/home/wallet/connect-trust-trx', () => mockMarker('trust-trx'));
jest.mock('../components/home/wallet/connect-tronlink-trx', () => mockMarker('tronlink-trx'));
jest.mock('../components/home/wallet/connect-mail', () => mockMarker('mail'));
jest.mock('../components/home/wallet/connect-address', () => mockMarker('address'));
const mockPasskeyProps = jest.fn();
jest.mock('../components/home/wallet/connect-passkey', () => ({
  __esModule: true,
  default: (props: {
    wallet: string;
    blockchain?: string;
    isConnect: boolean;
    onCancel: () => void;
    scrollRef?: unknown;
  }) => {
    mockPasskeyProps(props);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const React = require('react');
    return React.createElement(
      'div',
      { 'data-testid': 'connect-passkey' },
      React.createElement('span', null, `passkey:${props.wallet}:${props.blockchain}:${props.isConnect}`),
      React.createElement('button', { type: 'button', onClick: props.onCancel }, 'cancel-passkey'),
    );
  },
}));

// The referral page of the wallet (wallet-referral.tsx has its own test); here only how it is handed over.
jest.mock('../components/home/wallet-referral', () => ({
  __esModule: true,
  default: () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const React = require('react');
    return React.createElement('div', { 'data-testid': 'wallet-referral-page' });
  },
}));

// The request of the support pages' code (wallet-support.tsx and wallet-support-code.test.ts test it); here only how the
// wallet gets it.
const mockPreloadWalletSupport = jest.fn();
jest.mock('../components/home/wallet-support', () => ({
  ...jest.requireActual('../components/home/wallet-support'),
  preloadWalletSupport: () => mockPreloadWalletSupport(),
}));
// The request of the KYC flow's code (wallet-kyc.tsx and wallet-kyc-code.test.ts test it); here only how the wallet
// gets it.
const mockPreloadWalletKyc = jest.fn();
jest.mock('../components/home/wallet-kyc', () => ({
  ...jest.requireActual('../components/home/wallet-kyc'),
  preloadWalletKyc: () => mockPreloadWalletKyc(),
}));

import { Suspense, createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  ConnectWrapper,
  walletKyc,
  walletKycCode,
  walletReferral,
  walletSupport,
  walletSupportCode,
  walletSwap,
  walletSwapCode,
  walletTrade,
} from '../components/home/connect-wrapper';
import { WalletKyc } from '../components/home/wallet-kyc';
import { WalletSupport } from '../components/home/wallet-support';
import {
  WalletSwap,
  walletSwapPageCode,
  WalletTrade,
  walletTradeFits,
  walletTradeFrame,
} from '../components/home/wallet-trade';
import { setInviteSwitches } from '../util/invite-switches';
import { WalletType } from '../contexts/wallet.context';
import { appOrigin } from '../util/app-origin';

// Typed as a full Record so a new WalletType without a connector fails to compile.
const CONNECTOR: Record<WalletType, string> = {
  [WalletType.META_MASK]: 'metamask',
  [WalletType.LEDGER_BTC]: 'ledger',
  [WalletType.LEDGER_ETH]: 'ledger',
  [WalletType.BITBOX_BTC]: 'bitbox',
  [WalletType.BITBOX_ETH]: 'bitbox',
  [WalletType.TREZOR_BTC]: 'trezor',
  [WalletType.TREZOR_ETH]: 'trezor',
  [WalletType.CLI_BTC]: 'cli',
  [WalletType.CLI_SPARK]: 'cli',
  [WalletType.CLI_ARK]: 'cli',
  [WalletType.CLI_FIRO]: 'cli',
  [WalletType.CLI_XMR]: 'cli',
  [WalletType.CLI_ZANO]: 'cli',
  [WalletType.CLI_ICP]: 'cli',
  [WalletType.CLI_ETH]: 'cli',
  [WalletType.CLI_ADA]: 'cli',
  [WalletType.CLI_LN]: 'cli',
  [WalletType.CLI_SOL]: 'cli',
  [WalletType.CLI_TRX]: 'cli',
  [WalletType.DFX_TARO]: 'taro',
  [WalletType.WALLET_CONNECT]: 'wallet-connect',
  [WalletType.CAKE]: 'monero',
  [WalletType.MONERO]: 'monero',
  [WalletType.PHANTOM_SOL]: 'phantom',
  [WalletType.TRUST_SOL]: 'trust-sol',
  [WalletType.TRUST_TRX]: 'trust-trx',
  [WalletType.TRONLINK_TRX]: 'tronlink-trx',
  [WalletType.MAIL]: 'mail',
  [WalletType.ADDRESS]: 'address',
  [WalletType.PASSKEY]: 'passkey',
};

function connectProps(wallet: WalletType) {
  return {
    rootRef: createRef<HTMLDivElement>(),
    wallet,
    blockchain: mockBlockchain,
    isConnect: true,
    onLogin: mockOnLogin,
    onCancel: mockOnCancel,
    onSwitch: mockOnSwitch,
  };
}

function renderConnect(wallet: WalletType) {
  return render(
    <Suspense fallback={<div>loading</div>}>
      <ConnectWrapper {...connectProps(wallet)} />
    </Suspense>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockIsEmbedded = false;
  mockInvite = undefined;
  mockInvitePending = false;
  mockCustomerUser = undefined;
  localStorage.removeItem('dfx.srv.deliveredInvite');
  // the device keeps the invite itself unless a test switches the DFX API's pendingInvite on
  setInviteSwitches({ invitation: true, pendingInvite: false });
});

afterAll(() => {
  setInviteSwitches(undefined);
});

describe('ConnectWrapper', () => {
  it('reads module specifiers from the syntax tree', () => {
    const specifier = './wallet/connect-passkey';

    expect(moduleSpecifiers('entry.ts', `import(/* webpackChunkName: "passkey" */ '${specifier}')`)).toEqual([
      specifier,
    ]);
    expect(moduleSpecifiers('entry.tsx', `import ConnectPasskey from '${specifier}';\n<ConnectPasskey />;`)).toEqual([
      specifier,
    ]);
    expect(moduleSpecifiers('entry.jsx', `export { default } from '${specifier}';\n<div />;`)).toEqual([specifier]);
    expect(moduleSpecifiers('entry.ts', `import passkey = require('${specifier}');`)).toEqual([specifier]);
    expect(moduleSpecifiers('entry.js', `require('${specifier}');`)).toEqual([specifier]);
    expect(moduleSpecifiers('types.ts', `import type ConnectPasskey from '${specifier}';`)).toEqual([specifier]);
    expect(
      moduleSpecifiers(
        'comments.js',
        `// import x from '${specifier}'
/* import x from '${specifier}' */
const path = '${specifier}';
import(path);
require(path);`,
      ),
    ).toEqual([]);
    expect(moduleSpecifiers('types.ts', 'import alias = Namespace.Value;\nexport { alias };')).toEqual([]);
  });

  // `import type` and `import()` load nothing with the module; every other import does.
  it('loads the wallet without wallet-trade-kit, which comes only with the pages that need it', () => {
    const srcDirectory = join(__dirname, '..');
    const loaded = new Set<string>();
    const load = (file: string): void => {
      if (loaded.has(file)) return;
      loaded.add(file);
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      for (const node of source.statements) {
        const typesOnly =
          (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) ||
          (ts.isExportDeclaration(node) && node.isTypeOnly);
        if (typesOnly || !(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) continue;
        const specifier = node.moduleSpecifier;
        if (!specifier || !ts.isStringLiteral(specifier) || !specifier.text.startsWith('.')) continue;
        const path = join(file, '..', specifier.text);
        const target = ['.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => path + end).find((at) => existsSync(at));
        if (target) load(target);
      }
    };
    load(join(srcDirectory, 'components/home/connect-wrapper.tsx'));
    load(join(srcDirectory, 'components/home/wallet/connect-passkey.tsx'));
    const files = [...loaded].map((file) => relative(srcDirectory, file).split(sep).join('/'));

    expect(files).toContain('components/home/wallet/passkey-transfer.tsx');
    expect(files).toContain('components/home/wallet-trade.tsx');
    expect(files.filter((file) => /wallet-trade-kit\/|passkey-send-glass/.test(file))).toEqual([]);
  });

  // The source files outside the tests that load a module whose specifier matches.
  function importersOf(module: RegExp): string[] {
    const srcDirectory = join(__dirname, '..');
    const sourceExtension = /\.(?:ts|tsx|js|jsx)$/;

    function sourceFiles(directory: string): string[] {
      return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        if (entry.isDirectory()) {
          return entry.name === '__tests__' ? [] : sourceFiles(join(directory, entry.name));
        }
        return sourceExtension.test(entry.name) ? [join(directory, entry.name)] : [];
      });
    }

    return sourceFiles(srcDirectory)
      .filter((file) => moduleSpecifiers(file, readFileSync(file, 'utf8')).some((specifier) => module.test(specifier)))
      .map((file) => `src/${relative(srcDirectory, file).split(sep).join('/')}`);
  }

  it('pins ConnectWrapper as the only source entry point for connect-passkey', () => {
    expect(importersOf(/(?:^|\/)connect-passkey(?:\.(?:ts|tsx|js|jsx))?$/)).toEqual([
      'src/components/home/connect-wrapper.tsx',
    ]);
  });

  // /wallet/buy shows buy.screen.tsx while the switch walletBuyFlow is off (wallet-trade.test.tsx). That screen has the
  // earlier look alone: the look of DESIGN.md is in buy-page.screen.tsx, and nothing but the route /buy loads it.
  it('has no way from the wallet page /wallet/buy to the look of /buy', () => {
    expect(importersOf(/(?:^|\/)buy-page\.screen$/)).toEqual(['src/App.tsx']);
    expect(importersOf(/(?:^|\/)components\/buy\//)).toEqual(['src/screens/buy-page.screen.tsx']);
    expect(importersOf(/(?:^|\/)buy\.screen$/).sort()).toEqual([
      'src/components/home/wallet-trade.tsx',
      'src/screens/buy-page.screen.tsx',
    ]);

    const app = readFileSync(join(__dirname, '../App.tsx'), 'utf8');
    const name = /const (\w+) = lazyScreen\(\(\) => import\('\.\/screens\/buy-page\.screen'\)\)/.exec(app)?.[1];
    const routes = app.match(/path: '[^']*',\s+element: [^\n]*/g) ?? [];
    expect(name && routes.filter((route) => route.includes(`<${name} `)).map((route) => route.split("'")[1])).toEqual([
      'buy',
    ]);
    expect(app.split(`<${name} `)).toHaveLength(2);
  });

  it.each((Object.values(WalletType) as WalletType[]).map((wallet) => [wallet, CONNECTOR[wallet]]))(
    'renders the %s connector',
    async (wallet, name) => {
      renderConnect(wallet);

      expect(await screen.findByText(`${name}:${wallet}:Ethereum:true`)).toBeInTheDocument();
      expect(screen.getByTestId(`connect-${name}`)).toHaveTextContent(wallet);
      if (wallet === WalletType.PASSKEY) {
        expect(mockPasskeyProps).toHaveBeenLastCalledWith(
          expect.objectContaining({ scrollRef: mockScrollRef, invitation: false, invited: false }),
        );
      }
    },
  );

  it.each(
    (Object.values(WalletType) as WalletType[])
      .filter((wallet) => wallet !== WalletType.PASSKEY)
      .map((wallet) => [wallet, CONNECTOR[wallet]]),
  )('renders the %s connector and no Open in its own tab link when the app is embedded', async (wallet, name) => {
    mockIsEmbedded = true;
    renderConnect(wallet);

    expect(await screen.findByText(`${name}:${wallet}:Ethereum:true`)).toBeInTheDocument();
    expect(screen.getByTestId(`connect-${name}`)).toHaveTextContent(wallet);
    expect(screen.queryByRole('link', { name: 'Open in its own tab' })).not.toBeInTheDocument();
  });

  it.each([
    ['the KYC level of the user the app holds', { kyc: { level: 0 } }, 0],
    ['no KYC level without a user', undefined, undefined],
  ])('hands the passkey connector %s', async (_name, user, kycLevel) => {
    mockCustomerUser = user;
    renderConnect(WalletType.PASSKEY);

    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ kycLevel }));
  });

  it('tells the passkey connector that an invitation link is pending', async () => {
    mockInvite = 'Partner';
    renderConnect(WalletType.PASSKEY);

    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ invitation: true }));
  });

  it('tells the passkey connector nothing is pending once a sign-in carried that invitation', async () => {
    mockInvite = 'Partner';
    localStorage.setItem('dfx.srv.deliveredInvite', '["Partner"]');
    renderConnect(WalletType.PASSKEY);

    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    // the invitation stays stored on this device, but this page did not come with one that is still due
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ invitation: false, invited: false }));
  });

  it('tells the passkey connector that a new invitation is pending after an earlier one was carried', async () => {
    mockInvite = 'New';
    localStorage.setItem('dfx.srv.deliveredInvite', '["Old"]');
    renderConnect(WalletType.PASSKEY);

    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ invitation: true }));
  });

  describe('while the DFX API keeps the invite (pendingInvite)', () => {
    beforeEach(() => {
      setInviteSwitches({ invitation: true, pendingInvite: true });
    });

    it('tells the passkey connector that an invitation is pending while the DFX API reports it pending', async () => {
      mockInvitePending = true;
      renderConnect(WalletType.PASSKEY);

      expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
      expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ invitation: true }));
    });

    it('tells the passkey connector nothing is pending for an invite the DFX API does not report', async () => {
      mockInvite = 'Partner';
      renderConnect(WalletType.PASSKEY);

      expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
      expect(mockPasskeyProps).toHaveBeenLastCalledWith(
        // the page came with it all the same, so /wallet starts no passkey prompt by itself
        expect.objectContaining({ invitation: false, invite: 'Partner', invited: true }),
      );
    });

    it('reads no delivery record', async () => {
      mockInvite = 'Partner';
      mockInvitePending = true;
      localStorage.setItem('dfx.srv.deliveredInvite', '["Partner"]');
      const getItem = jest.spyOn(Storage.prototype, 'getItem');
      renderConnect(WalletType.PASSKEY);

      expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
      expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ invitation: true }));
      expect(getItem).not.toHaveBeenCalledWith('dfx.srv.deliveredInvite');
      getItem.mockRestore();
    });

    it('keeps the earlier answer while invitation is off', async () => {
      setInviteSwitches({ invitation: false, pendingInvite: true });
      mockInvite = 'Partner';
      mockInvitePending = true;
      renderConnect(WalletType.PASSKEY);

      expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
      expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ invitation: true }));
    });
  });

  it('hands the DFX buy and sell form to the passkey connector for the wallet pages /wallet/buy and /wallet/sell', async () => {
    renderConnect(WalletType.PASSKEY);

    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ trade: walletTrade, tradeFrame: walletTradeFrame, fitsTrade: walletTradeFits }),
    );
    const onDone = jest.fn();
    const onBusy = jest.fn();
    const onHolding = jest.fn();
    const form = walletTrade('sell', { blockchain: 'BitcoinRegtest', onDone, onBusy, onHolding });
    expect(form.type).toBe(WalletTrade);
    expect(form.props).toEqual({ kind: 'sell', blockchain: 'BitcoinRegtest', onDone, onBusy, onHolding });
    const evm = { address: '0xe0', networks: ['Ethereum'], signLogin: jest.fn() };
    const withEvm = walletTrade('buy', { blockchain: 'Bitcoin', onDone, onBusy, onHolding, evm });
    expect(withEvm.props).toMatchObject({ evm });
  });

  it('hands the swap page and the request of its code to the passkey connector for /wallet/swap', async () => {
    renderConnect(WalletType.PASSKEY);

    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ swap: walletSwap, swapCode: walletSwapCode }),
    );
    const actions = { pairs: [], order: jest.fn(), onDone: jest.fn(), onBusy: jest.fn(), onVerify: jest.fn() };
    const swapPage = walletSwap(actions);
    expect(swapPage.type).toBe(WalletSwap);
    expect(swapPage.props).toEqual(actions);

    // A failed chunk request is handled: no unhandled rejection reloads the app, the page asks for the code again.
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    const load = jest.spyOn(walletSwapPageCode, 'load').mockRejectedValue(new Error('Loading chunk 42 failed.'));
    try {
      expect(walletSwapCode()).toBeUndefined();
      expect(load).toHaveBeenCalledTimes(1);
      await new Promise((resolve) => setTimeout(resolve, 0));
    } finally {
      load.mockRestore();
      process.off('unhandledRejection', unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('hands the support pages to the passkey connector for /wallet/support and below', async () => {
    renderConnect(WalletType.PASSKEY);

    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ support: walletSupport }));
    const actions = { account: 'a', open: jest.fn(), replace: jest.fn(), renewSignIn: jest.fn() };
    const pages = walletSupport('support-new', actions);
    expect(pages.type).toBe(WalletSupport);
    expect(pages.props).toEqual({ page: 'support-new', actions });
  });

  // The wallet requests the code of the support pages on their arrival, beside its DFX sign-in
  // (docs/response-time-rule.md). An unhandled chunk error would reach installChunkErrorHandling
  // (src/util/client-error.ts), which reports it and reloads the page; the slot requests the code again instead.
  it('hands the request of the support code to the passkey connector, which handles a failed chunk request so no unhandled rejection fires', async () => {
    renderConnect(WalletType.PASSKEY);
    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ supportCode: walletSupportCode }));
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      let failed: () => void = () => undefined;
      const request = new Promise<void>((_resolve, reject) => {
        failed = () => reject(Object.assign(new Error('Loading chunk 42 failed.'), { name: 'ChunkLoadError' }));
      });
      mockPreloadWalletSupport.mockReturnValueOnce(request);
      expect(walletSupportCode()).toBeUndefined();
      expect(mockPreloadWalletSupport).toHaveBeenCalledTimes(1);
      failed();
      await new Promise((resolve) => setTimeout(resolve, 0));
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('hands the referral page to the passkey connector for the wallet page /wallet/referral', async () => {
    renderConnect(WalletType.PASSKEY);

    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ referral: walletReferral }));
    // Its code loads on the page only; until then the page shows its skeleton.
    render(walletReferral());
    expect(screen.getByTestId('wallet-referral-loading')).toBeInTheDocument();
    expect(await screen.findByTestId('wallet-referral-page')).toBeInTheDocument();
    expect(screen.queryByTestId('wallet-referral-loading')).not.toBeInTheDocument();
  });

  it('hands the KYC flow to the passkey connector for the wallet page /wallet/kyc', async () => {
    renderConnect(WalletType.PASSKEY);

    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ kyc: walletKyc }));
    const onDone = jest.fn();
    const flow = walletKyc({ returnTo: 'buy', onDone });
    expect(flow.type).toBe(WalletKyc);
    expect(flow.props).toEqual({ returnTo: 'buy', onDone });
  });

  // The wallet requests the code of the KYC flow on the arrival of its page, beside its DFX sign-in
  // (docs/response-time-rule.md); a failed chunk request is handled, so no unhandled rejection reaches
  // installChunkErrorHandling.
  it('hands the request of the KYC code to the passkey connector, which handles a failed chunk request', async () => {
    renderConnect(WalletType.PASSKEY);
    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ kycCode: walletKycCode }));
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      let failed: () => void = () => undefined;
      const request = new Promise<void>((_resolve, reject) => {
        failed = () => reject(Object.assign(new Error('Loading chunk 43 failed.'), { name: 'ChunkLoadError' }));
      });
      mockPreloadWalletKyc.mockReturnValueOnce(request);
      expect(walletKycCode()).toBeUndefined();
      expect(mockPreloadWalletKyc).toHaveBeenCalledTimes(1);
      failed();
      await new Promise((resolve) => setTimeout(resolve, 0));
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('hands the invite to the passkey connector for a link to another browser', async () => {
    mockInvite = 'Partner';
    renderConnect(WalletType.PASSKEY);

    expect(await screen.findByTestId('connect-passkey')).toBeInTheDocument();
    expect(mockPasskeyProps).toHaveBeenLastCalledWith(expect.objectContaining({ invite: 'Partner' }));
  });

  it('opens the wallet tab of an embedded app with the invitation the frame came with', async () => {
    mockIsEmbedded = true;
    mockInvite = 'Partner & Co';
    renderConnect(WalletType.PASSKEY);

    const link = await screen.findByRole('link', { name: 'Open in its own tab' });
    expect(link).toHaveAttribute('href', `${appOrigin()}/wallet?invite=Partner%20%26%20Co`);
  });

  it('renders the frame note instead of the passkey connector when the app is embedded', async () => {
    mockIsEmbedded = true;
    renderConnect(WalletType.PASSKEY);

    const link = await screen.findByRole('link', { name: 'Open in its own tab' });
    expect(link).toHaveAttribute('href', `${appOrigin()}/wallet`);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener');
    expect(
      screen.getByText(
        'The wallet does not open inside another page. Open it in its own tab to log in with your passkey.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('connect-passkey')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('passes the handlers through to the connector', async () => {
    renderConnect(WalletType.META_MASK);

    fireEvent.click(await screen.findByText('cancel-metamask'));

    expect(mockOnCancel).toHaveBeenCalledTimes(1);
  });

  it('renders nothing for a wallet type it does not handle', () => {
    const element = ConnectWrapper({ ...connectProps(WalletType.MAIL), wallet: 'Unknown' as WalletType });

    expect(element).toBeUndefined();
  });

  it('has no connector for the removed Alby wallet', () => {
    expect(Object.values(WalletType)).not.toContain('Alby');

    const { container } = render(
      <Suspense fallback={null}>
        <ConnectWrapper {...connectProps(WalletType.MAIL)} wallet={'Alby' as WalletType} />
      </Suspense>,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
