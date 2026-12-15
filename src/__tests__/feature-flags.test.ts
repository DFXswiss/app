import { execFileSync } from 'child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  checkedFeatureFlags,
  exactFeatureFlags,
  FEATURE_CONFIG,
  FEATURE_ENVIRONMENT,
  FEATURE_FLAG_NAMES,
  FeatureEnvironment,
  featureEnvironment,
  FeatureFlags,
} from 'src/config/feature-flags';

const ROOT = join(__dirname, '..', '..');
const FEATURES_DIR = join(ROOT, 'src', 'config', 'features');
// `test` is the switch set of the end-to-end, visual and full-stack builds, not an environment that ships.
const ENVIRONMENTS: FeatureEnvironment[] = ['dev', 'stg', 'prd', 'loc', 'test'];

function readConfigFile(environment: string): unknown {
  return JSON.parse(readFileSync(join(FEATURES_DIR, `${environment}.json`), 'utf8'));
}

function switchValue(config: Record<string, unknown>, name: string): string {
  return Object.prototype.hasOwnProperty.call(config, name) ? JSON.stringify(config[name]) : 'missing';
}

// Every switch whose value differs between Staging and Production, over the keys of both files (a switch that only one
// file has differs too), as `<switch>: stg.json <value>, prd.json <value>`. Generic on purpose: it names no switch, so
// a switch added later is compared without a change here.
function stagingProductionDifferences(stg: Record<string, unknown>, prd: Record<string, unknown>): string[] {
  const names = [...new Set([...Object.keys(stg), ...Object.keys(prd)])].sort();
  return names
    .filter((name) => switchValue(stg, name) !== switchValue(prd, name))
    .map((name) => `${name}: stg.json ${switchValue(stg, name)}, prd.json ${switchValue(prd, name)}`);
}

describe('feature configuration files', () => {
  it('has exactly one file per environment', () => {
    expect(readdirSync(FEATURES_DIR).sort()).toEqual(ENVIRONMENTS.map((environment) => `${environment}.json`).sort());
    expect(Object.keys(FEATURE_CONFIG).sort()).toEqual([...ENVIRONMENTS].sort());
  });

  it.each(ENVIRONMENTS)('defines every switch in %s, and nothing else, as true or false', (environment) => {
    const config = readConfigFile(environment) as Record<string, unknown>;

    expect(Object.keys(config).sort()).toEqual([...FEATURE_FLAG_NAMES].sort());
    for (const name of FEATURE_FLAG_NAMES) expect(typeof config[name]).toBe('boolean');
    expect(checkedFeatureFlags(environment, config)).toEqual(config);
    expect(FEATURE_CONFIG[environment]).toEqual(config);
  });

  // JSON.parse keeps only the last of two equal keys, so a file must read back exactly as it parses: this refuses a
  // switch that is written twice.
  it.each(ENVIRONMENTS)('writes every switch of %s once', (environment) => {
    const text = readFileSync(join(FEATURES_DIR, `${environment}.json`), 'utf8');

    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`);
  });

  // Owner decision of 2026-12-14: the feature switches of Staging and Production are always identical, and a difference
  // is a bug (CONTRIBUTING.md, "Staging and Production have identical feature switches"). No switch is excepted, and
  // this test has no allowlist and no skip. An activation or deactivation changes the line of the switch in stg.json and
  // in prd.json in the same pull request, one line per environment. The check compares the two files, never a value
  // with a copy; loc.json and test.json are not part of it.
  it('keeps the feature switches of Staging and Production identical', () => {
    const differences = stagingProductionDifferences(
      readConfigFile('stg') as Record<string, unknown>,
      readConfigFile('prd') as Record<string, unknown>,
    );

    if (differences.length > 0) {
      throw new Error(
        `stg.json and prd.json must be identical; a difference is a bug. Fix it in a pull request of its own (see ` +
          `CONTRIBUTING.md, "Staging and Production have identical feature switches"). Differing switches:\n` +
          differences.join('\n'),
      );
    }
    expect(readConfigFile('stg')).toEqual(readConfigFile('prd'));
  });

  describe('the comparison of Staging and Production', () => {
    it('finds no difference between equal configurations', () => {
      expect(stagingProductionDifferences({ a: true, b: false }, { b: false, a: true })).toEqual([]);
    });

    it('names every switch whose value differs, with both values', () => {
      expect(stagingProductionDifferences({ a: true, b: false, c: true }, { a: false, b: false, c: false })).toEqual([
        'a: stg.json true, prd.json false',
        'c: stg.json true, prd.json false',
      ]);
    });

    it('names a switch that only one of the two files has', () => {
      expect(stagingProductionDifferences({ a: true, onlyStg: false }, { a: true, onlyPrd: true })).toEqual([
        'onlyPrd: stg.json missing, prd.json true',
        'onlyStg: stg.json false, prd.json missing',
      ]);
    });

    it('tells a value that is not true or false apart from the boolean', () => {
      expect(stagingProductionDifferences({ a: 'true', b: null }, { a: true, b: false })).toEqual([
        'a: stg.json "true", prd.json true',
        'b: stg.json null, prd.json false',
      ]);
    });
  });

  // The tests' own switch set: every feature on, so the end-to-end, visual and full-stack suites test every feature
  // and a case that needs a feature off switches it off itself. It holds no value of an environment that ships.
  it('turns every switch on in the test switch set', () => {
    for (const name of FEATURE_FLAG_NAMES) expect(FEATURE_CONFIG.test[name]).toBe(true);
  });

  // Several files hold the same values, so only identity shows that each environment reads its own file.
  it.each(ENVIRONMENTS)('maps %s to its own file', (environment) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    expect(FEATURE_CONFIG[environment]).toBe(require(`src/config/features/${environment}.json`));
  });
});

describe('featureEnvironment', () => {
  it.each(ENVIRONMENTS)('selects %s by its name', (environment) => {
    expect(featureEnvironment(environment, 'production')).toBe(environment);
    expect(featureEnvironment(environment, 'development')).toBe(environment);
  });

  it.each([
    [undefined, 'production'],
    ['', 'production'],
    [undefined, 'staging'],
  ])('treats a build without an environment (%p) and NODE_ENV %p as production', (value, nodeEnv) => {
    expect(featureEnvironment(value, nodeEnv)).toBe('prd');
  });

  it.each([
    [undefined, 'development'],
    ['', 'test'],
  ])('treats a run without an environment (%p) and NODE_ENV %p as local', (value, nodeEnv) => {
    expect(featureEnvironment(value, nodeEnv)).toBe('loc');
  });

  it('reads NODE_ENV when it is not given', () => {
    expect(process.env.NODE_ENV).toBe('test');
    expect(featureEnvironment(undefined)).toBe('loc');
  });

  it('treats a build without an environment and without NODE_ENV as production', () => {
    const env = process.env as Record<string, string | undefined>;
    const nodeEnv = env.NODE_ENV;
    delete env.NODE_ENV;
    try {
      expect(featureEnvironment(undefined)).toBe('prd');
    } finally {
      env.NODE_ENV = nodeEnv;
    }
  });

  it.each(['prod', 'production', 'DEV', 'toString', '__proto__', 'hasOwnProperty'])(
    'refuses the unknown environment %s',
    (value) => {
      expect(() => featureEnvironment(value)).toThrow(`Unknown feature environment "${value}"`);
    },
  );
});

// The type check of the build refuses a file with an unknown or a missing switch; at runtime the helper only hands
// the file on, and checkedFeatureFlags below refuses such a file.
describe('exactFeatureFlags', () => {
  it('returns the configuration it checks', () => {
    const config = {
      serviceNotice: true,
      passwordWallet: false,
      walletManagement: false,
      walletBusinessHistory: false,
      debugQuery: false,
      walletInvitation: true,
      pwaAppShell: false,
      ultra: false,
      walletPortfolio: true,
      walletExit: false,
      hardwareWallets: false,
      walletCreateOnError: true,
      walletReload: true,
      realunitCustomerExport: false,
      walletTradePages: false,
      walletFiatValues: true,
      walletCustomFee: false,
      walletUltraFee: true,
      walletBtcAmount: true,
      walletFiatAmount: false,
      languageFromAccount: false,
      walletBitcoinCancel: false,
      walletDataCentral: true,
      walletSeedImport: false,
      walletOfflineView: true,
      walletOpaqueTxIds: true,
      lastPasskeyWarning: false,
      walletPendingInvite: true,
      staffHardwareKey: false,
      optionalMails: true,
      complianceOrganizationEdit: false,
      complianceCustomerBankData: true,
      walletEntryPoints: false,
      walletLiveUpdates: false,
      walletAssetIcons: false,
      walletOnchainIcon: false,
      fiatBalances: false,
    };

    expect(exactFeatureFlags(config)).toBe(config);
  });
});

describe('checkedFeatureFlags', () => {
  it('returns a copy of a complete configuration', () => {
    const config = {
      serviceNotice: false,
      passwordWallet: true,
      walletManagement: true,
      walletBusinessHistory: true,
      debugQuery: false,
      walletInvitation: false,
      pwaAppShell: true,
      ultra: true,
      walletPortfolio: false,
      walletExit: true,
      hardwareWallets: true,
      walletCreateOnError: false,
      walletReload: true,
      realunitCustomerExport: true,
      walletTradePages: true,
      walletFiatValues: false,
      walletCustomFee: true,
      walletUltraFee: false,
      walletBtcAmount: false,
      walletFiatAmount: true,
      languageFromAccount: true,
      walletBitcoinCancel: true,
      walletDataCentral: false,
      walletSeedImport: true,
      walletOfflineView: false,
      walletOpaqueTxIds: false,
      lastPasskeyWarning: true,
      walletPendingInvite: false,
      staffHardwareKey: true,
      optionalMails: true,
      complianceOrganizationEdit: true,
      complianceCustomerBankData: false,
      walletEntryPoints: true,
      walletLiveUpdates: true,
      walletAssetIcons: true,
      walletOnchainIcon: true,
      fiatBalances: false,
    };
    const flags = checkedFeatureFlags('test', config);

    expect(flags).toEqual({
      serviceNotice: false,
      passwordWallet: true,
      walletManagement: true,
      walletBusinessHistory: true,
      debugQuery: false,
      walletInvitation: false,
      pwaAppShell: true,
      ultra: true,
      walletPortfolio: false,
      walletExit: true,
      hardwareWallets: true,
      walletCreateOnError: false,
      walletReload: true,
      realunitCustomerExport: true,
      walletTradePages: true,
      walletFiatValues: false,
      walletCustomFee: true,
      walletUltraFee: false,
      walletBtcAmount: false,
      walletFiatAmount: true,
      languageFromAccount: true,
      walletBitcoinCancel: true,
      walletDataCentral: false,
      walletSeedImport: true,
      walletOfflineView: false,
      walletOpaqueTxIds: false,
      lastPasskeyWarning: true,
      walletPendingInvite: false,
      staffHardwareKey: true,
      optionalMails: true,
      complianceOrganizationEdit: true,
      complianceCustomerBankData: false,
      walletEntryPoints: true,
      walletLiveUpdates: true,
      walletAssetIcons: true,
      walletOnchainIcon: true,
      fiatBalances: false,
    });
    expect(flags).not.toBe(config);
  });

  it.each([
    ['a missing switch', {}, 'Feature configuration of test does not set serviceNotice to true or false'],
    [
      'a missing second switch',
      { serviceNotice: true },
      'Feature configuration of test does not set passwordWallet to true or false',
    ],
    [
      'a missing third switch',
      { serviceNotice: true, passwordWallet: true },
      'Feature configuration of test does not set walletManagement to true or false',
    ],
    [
      'a missing fourth switch',
      { serviceNotice: true, passwordWallet: true, walletManagement: true },
      'Feature configuration of test does not set walletBusinessHistory to true or false',
    ],
    [
      'a missing fifth switch',
      { serviceNotice: true, passwordWallet: true, walletManagement: true, walletBusinessHistory: true },
      'Feature configuration of test does not set debugQuery to true or false',
    ],
    [
      'a missing sixth switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: true,
      },
      'Feature configuration of test does not set walletInvitation to true or false',
    ],
    [
      'a missing seventh switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: true,
        walletInvitation: true,
      },
      'Feature configuration of test does not set pwaAppShell to true or false',
    ],
    [
      'a configuration without the Ultra switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: true,
        walletInvitation: true,
        pwaAppShell: true,
      },
      'Feature configuration of test does not set ultra to true or false',
    ],
    [
      'a missing ninth switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: true,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
      },
      'Feature configuration of test does not set walletPortfolio to true or false',
    ],
    [
      'a missing twelfth switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: false,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
        walletPortfolio: true,
        walletExit: true,
      },
      'Feature configuration of test does not set hardwareWallets to true or false',
    ],
    [
      'a configuration without the walletCreateOnError switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: false,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
        walletPortfolio: true,
        walletExit: true,
        hardwareWallets: true,
      },
      'Feature configuration of test does not set walletCreateOnError to true or false',
    ],
    [
      'a configuration without the custom fee switch',
      Object.fromEntries(FEATURE_FLAG_NAMES.filter((name) => name !== 'walletCustomFee').map((name) => [name, true])),
      'Feature configuration of test does not set walletCustomFee to true or false',
    ],
    [
      'a configuration without the wallet trade pages switch',
      Object.fromEntries(FEATURE_FLAG_NAMES.filter((name) => name !== 'walletTradePages').map((name) => [name, true])),
      'Feature configuration of test does not set walletTradePages to true or false',
    ],
    [
      'a configuration without the walletDataCentral switch',
      Object.fromEntries(FEATURE_FLAG_NAMES.filter((name) => name !== 'walletDataCentral').map((name) => [name, true])),
      'Feature configuration of test does not set walletDataCentral to true or false',
    ],
    [
      'a configuration without the opaque transaction links switch',
      Object.fromEntries(FEATURE_FLAG_NAMES.filter((name) => name !== 'walletOpaqueTxIds').map((name) => [name, true])),
      'Feature configuration of test does not set walletOpaqueTxIds to true or false',
    ],
    [
      'a configuration without the walletFiatValues switch',
      Object.fromEntries(FEATURE_FLAG_NAMES.filter((name) => name !== 'walletFiatValues').map((name) => [name, true])),
      'Feature configuration of test does not set walletFiatValues to true or false',
    ],
    [
      'a configuration without the BTC amount switch',
      Object.fromEntries(FEATURE_FLAG_NAMES.filter((name) => name !== 'walletBtcAmount').map((name) => [name, true])),
      'Feature configuration of test does not set walletBtcAmount to true or false',
    ],
    [
      'a configuration without the fiat amount switch',
      Object.fromEntries(FEATURE_FLAG_NAMES.filter((name) => name !== 'walletFiatAmount').map((name) => [name, true])),
      'Feature configuration of test does not set walletFiatAmount to true or false',
    ],
    [
      'a configuration without the walletOfflineView switch',
      Object.fromEntries(FEATURE_FLAG_NAMES.filter((name) => name !== 'walletOfflineView').map((name) => [name, true])),
      'Feature configuration of test does not set walletOfflineView to true or false',
    ],
    [
      'a configuration without the staff hardware key switch',
      Object.fromEntries(FEATURE_FLAG_NAMES.filter((name) => name !== 'staffHardwareKey').map((name) => [name, true])),
      'Feature configuration of test does not set staffHardwareKey to true or false',
    ],
    [
      'a configuration without the walletReload switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: false,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
        walletPortfolio: true,
        walletExit: true,
        hardwareWallets: true,
        walletCreateOnError: true,
      },
      'Feature configuration of test does not set walletReload to true or false',
    ],
    [
      'a configuration without the lastPasskeyWarning switch',
      Object.fromEntries(
        FEATURE_FLAG_NAMES.filter((name) => name !== 'lastPasskeyWarning').map((name) => [name, true]),
      ),
      'Feature configuration of test does not set lastPasskeyWarning to true or false',
    ],
    [
      'a configuration without the optional e-mails switch',
      Object.fromEntries(FEATURE_FLAG_NAMES.filter((name) => name !== 'optionalMails').map((name) => [name, true])),
      'Feature configuration of test does not set optionalMails to true or false',
    ],
    [
      'a configuration without the compliance customer bank data switch',
      Object.fromEntries(
        FEATURE_FLAG_NAMES.filter((name) => name !== 'complianceCustomerBankData').map((name) => [name, true]),
      ),
      'Feature configuration of test does not set complianceCustomerBankData to true or false',
    ],
    [
      'a missing fiat balance switch',
      Object.fromEntries(FEATURE_FLAG_NAMES.filter((name) => name !== 'fiatBalances').map((name) => [name, true])),
      'Feature configuration of test does not set fiatBalances to true or false',
    ],
    [
      'a switch that is not true or false',
      {
        serviceNotice: 'true',
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: true,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
        walletPortfolio: true,
        walletExit: true,
        hardwareWallets: false,
        walletCreateOnError: true,
        walletReload: true,
        walletTradePages: true,
        walletCustomFee: true,
        walletBtcAmount: true,
        languageFromAccount: true,
        walletBitcoinCancel: true,
        staffHardwareKey: true,
        fiatBalances: false,
      },
      'Feature configuration of test does not set serviceNotice to true or false',
    ],
    [
      'a null switch',
      { serviceNotice: true, passwordWallet: true, walletManagement: true, walletBusinessHistory: null },
      'Feature configuration of test does not set walletBusinessHistory to true or false',
    ],
    [
      'a null seventh switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: true,
        walletInvitation: true,
        pwaAppShell: null,
        ultra: true,
        walletPortfolio: true,
        walletExit: true,
        hardwareWallets: false,
        walletCreateOnError: true,
        walletReload: true,
        walletTradePages: true,
        walletCustomFee: true,
        walletBtcAmount: true,
        languageFromAccount: true,
        walletBitcoinCancel: true,
        staffHardwareKey: true,
        fiatBalances: false,
      },
      'Feature configuration of test does not set pwaAppShell to true or false',
    ],
    [
      'a null eleventh switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: false,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
        walletPortfolio: true,
        walletExit: true,
        hardwareWallets: null,
        walletCreateOnError: true,
        walletReload: true,
        walletTradePages: true,
        walletCustomFee: true,
        walletBtcAmount: true,
        languageFromAccount: true,
        walletBitcoinCancel: true,
        staffHardwareKey: true,
        fiatBalances: false,
      },
      'Feature configuration of test does not set hardwareWallets to true or false',
    ],
    [
      'a null ninth switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: true,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
        walletPortfolio: null,
        walletExit: true,
        hardwareWallets: true,
        walletCreateOnError: true,
        walletReload: true,
      },
      'Feature configuration of test does not set walletPortfolio to true or false',
    ],
    [
      'a null tenth switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: true,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
        walletPortfolio: true,
        walletExit: null,
        hardwareWallets: true,
        walletCreateOnError: true,
        walletReload: true,
      },
      'Feature configuration of test does not set walletExit to true or false',
    ],
    [
      'a null twelfth switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: true,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
        walletPortfolio: true,
        walletExit: true,
        hardwareWallets: false,
        walletCreateOnError: null,
        walletReload: true,
      },
      'Feature configuration of test does not set walletCreateOnError to true or false',
    ],
    [
      'a null last switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: false,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
        walletPortfolio: true,
        walletExit: true,
        hardwareWallets: false,
        walletCreateOnError: true,
        walletReload: true,
        realunitCustomerExport: true,
        walletTradePages: true,
        walletFiatValues: true,
        walletCustomFee: true,
        walletUltraFee: true,
        walletBtcAmount: true,
        walletFiatAmount: true,
        languageFromAccount: true,
        walletBitcoinCancel: true,
        walletDataCentral: true,
        walletSeedImport: true,
        walletOfflineView: true,
        walletOpaqueTxIds: true,
        lastPasskeyWarning: true,
        walletPendingInvite: true,
        staffHardwareKey: true,
        optionalMails: true,
        complianceOrganizationEdit: true,
        complianceCustomerBankData: true,
        walletEntryPoints: true,
        walletLiveUpdates: true,
        walletAssetIcons: true,
        walletOnchainIcon: true,
        fiatBalances: null,
      },
      'Feature configuration of test does not set fiatBalances to true or false',
    ],
    [
      'a null first switch',
      {
        serviceNotice: null,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: false,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
        walletPortfolio: true,
        walletExit: true,
        hardwareWallets: false,
        walletCreateOnError: true,
        walletReload: true,
        walletTradePages: true,
        walletCustomFee: true,
        walletBtcAmount: true,
        languageFromAccount: true,
        walletBitcoinCancel: true,
        staffHardwareKey: true,
        fiatBalances: false,
      },
      'Feature configuration of test does not set serviceNotice to true or false',
    ],
    [
      'an unknown switch',
      {
        serviceNotice: true,
        passwordWallet: true,
        walletManagement: true,
        walletBusinessHistory: true,
        debugQuery: true,
        walletInvitation: true,
        pwaAppShell: true,
        ultra: true,
        walletPortfolio: true,
        walletExit: true,
        hardwareWallets: false,
        walletCreateOnError: true,
        walletReload: true,
        realunitCustomerExport: true,
        walletTradePages: true,
        walletFiatValues: true,
        walletCustomFee: true,
        walletBtcAmount: true,
        languageFromAccount: true,
        walletBitcoinCancel: true,
        walletOfflineView: true,
        walletOpaqueTxIds: true,
        lastPasskeyWarning: true,
        walletPendingInvite: true,
        staffHardwareKey: true,
        optionalMails: true,
        complianceOrganizationEdit: true,
        complianceCustomerBankData: true,
        fiatBalances: false,
        passkey: true,
      },
      'Feature configuration of test has the unknown switch passkey',
    ],
    ['null', null, 'Feature configuration of test is not an object'],
    ['an array', [true], 'Feature configuration of test is not an object'],
    ['a boolean', true, 'Feature configuration of test is not an object'],
  ])('refuses %s', (_name, config, message) => {
    expect(() => checkedFeatureFlags('test', config)).toThrow(message);
  });
});

describe('FeatureFlags', () => {
  const original = process.env.REACT_APP_FEATURE_ENV;
  const env = process.env as Record<string, string | undefined>;
  const originalNodeEnv = env.NODE_ENV;

  afterEach(() => {
    if (original === undefined) delete process.env.REACT_APP_FEATURE_ENV;
    else process.env.REACT_APP_FEATURE_ENV = original;
    env.NODE_ENV = originalNodeEnv;
  });

  function loadWith(value: string | undefined, nodeEnv = originalNodeEnv): typeof import('src/config/feature-flags') {
    if (value === undefined) delete process.env.REACT_APP_FEATURE_ENV;
    else process.env.REACT_APP_FEATURE_ENV = value;
    env.NODE_ENV = nodeEnv;
    let loaded: typeof import('src/config/feature-flags') | undefined;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      loaded = require('src/config/feature-flags');
    });
    return loaded as typeof import('src/config/feature-flags');
  }

  it('uses the configuration of the environment Jest runs with (local unless the variable is set)', () => {
    const environment = featureEnvironment(original);

    expect(FEATURE_ENVIRONMENT).toBe(environment);
    expect(FeatureFlags).toEqual(FEATURE_CONFIG[environment]);
    expect(FeatureFlags).not.toBe(FEATURE_CONFIG[environment]);
  });

  it.each(ENVIRONMENTS)('loads the configuration of %s chosen by the build', (environment) => {
    const loaded = loadWith(environment, 'production');

    expect(loaded.FEATURE_ENVIRONMENT).toBe(environment);
    expect(loaded.FeatureFlags).toEqual(readConfigFile(environment));
  });

  it('loads the local configuration without a build environment outside a production build', () => {
    const loaded = loadWith(undefined);

    expect(loaded.FEATURE_ENVIRONMENT).toBe('loc');
    expect(loaded.FeatureFlags).toEqual(readConfigFile('loc'));
  });

  it('loads the production configuration in a production build without a build environment', () => {
    const loaded = loadWith(undefined, 'production');

    expect(loaded.FEATURE_ENVIRONMENT).toBe('prd');
    expect(loaded.FeatureFlags).toEqual(readConfigFile('prd'));
  });

  it('refuses to load with an unknown build environment', () => {
    expect(() => loadWith('production')).toThrow('Unknown feature environment "production"');
  });

  it('never changes the configuration of an environment when a flag is switched', () => {
    const loaded = loadWith('prd');
    loaded.FeatureFlags.serviceNotice = !loaded.FeatureFlags.serviceNotice;

    expect(loaded.FEATURE_CONFIG.prd).toEqual(readConfigFile('prd'));
  });
});

describe.each(['build.sh', 'build-widget.sh'])('scripts/%s', (script) => {
  let project: string;

  beforeEach(() => {
    // A copy of the parts of the project the script reads, with react-app-rewired replaced by a stub that
    // prints the environment the build would see. Nothing is built and the checkout is not touched.
    project = mkdtempSync(join(tmpdir(), 'feature-env-'));
    mkdirSync(join(project, 'scripts'));
    mkdirSync(join(project, 'src', 'config', 'features'), { recursive: true });
    mkdirSync(join(project, 'bin'));
    copyFileSync(join(ROOT, 'scripts', script), join(project, 'scripts', script));
    for (const environment of ENVIRONMENTS) {
      copyFileSync(
        join(FEATURES_DIR, `${environment}.json`),
        join(project, 'src', 'config', 'features', `${environment}.json`),
      );
    }
    writeFileSync(join(project, '.env.sample'), 'REACT_APP_API_URL=x\nREACT_APP_PUBLIC_URL=x\n');
    writeFileSync(join(project, 'src', 'index.tsx'), '');
    writeFileSync(join(project, 'src', 'index-widget.tsx'), '');
    writeFileSync(
      join(project, 'bin', 'react-app-rewired'),
      '#!/bin/bash\necho "FEATURE_ENV_SEEN=$REACT_APP_FEATURE_ENV"\n',
    );
    chmodSync(join(project, 'bin', 'react-app-rewired'), 0o755);
  });

  afterEach(() => {
    rmSync(project, { recursive: true, force: true });
  });

  function run(args: string[]): string {
    return execFileSync('bash', [join(project, 'scripts', script), ...args], {
      cwd: project,
      encoding: 'utf8',
      // Only these two variables, so no REACT_APP_FEATURE_ENV of the shell reaches the script. The cast drops the
      // NODE_ENV and PUBLIC_URL that the app's ProcessEnv type requires; the script needs neither.
      env: { PATH: `${join(project, 'bin')}:${process.env.PATH ?? ''}`, HOME: project } as unknown as NodeJS.ProcessEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  it.each([
    [['dev'], 'dev'],
    [['stg'], 'stg'],
    [['loc'], 'loc'],
    [['prod'], 'prd'],
    [[], 'prd'],
    [['other'], 'prd'],
    // The tests' switch set is never a deploy build: the script builds production for it.
    [['test'], 'prd'],
  ])('builds %p with the feature configuration %s', (args, environment) => {
    const output = run(args);

    expect(output).toContain(`Features: src/config/features/${environment}.json`);
    expect(output).toContain(`FEATURE_ENV_SEEN=${environment}`);
  });

  it('fails the build when the feature configuration of the environment is missing', () => {
    rmSync(join(project, 'src', 'config', 'features', 'stg.json'));

    let failure: { status?: number; stdout?: string; stderr?: string } = {};
    try {
      run(['stg']);
    } catch (error) {
      failure = error as typeof failure;
    }

    expect(failure.status).toBe(1);
    expect(failure.stderr).toContain('Missing feature configuration: src/config/features/stg.json');
    expect(failure.stdout).not.toContain('FEATURE_ENV_SEEN');
  });
});
