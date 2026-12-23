import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEBT_FILE,
  FEATURE_FLAGS_FILE,
  RULES,
  checkDebtShape,
  collectFindings,
  compare,
  isPolicyName,
  isScanned,
  listFiles,
  main,
  nameWords,
  readDebt,
  growth,
  parseArgs,
  readBaseDebt,
  runEntry,
  scanFeatureNames,
  scanSource,
  stripComments,
  tally,
} from './frontend-authority.mjs';

const REPO = new URL('../../', import.meta.url);

const FLAGS = (names) =>
  `export const FEATURE_FLAG_NAMES = [\n${names.map((name) => `  '${name}', // ['x']`).join('\n')}\n] as const;\n`;

function withRepo(files, debt, run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'authority-'));
  try {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    if (debt !== undefined) {
      fs.mkdirSync(path.join(root, path.dirname(DEBT_FILE)), { recursive: true });
      fs.writeFileSync(path.join(root, DEBT_FILE), typeof debt === 'string' ? debt : JSON.stringify(debt));
    }
    return run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function collect() {
  const lines = { log: [], error: [] };
  return { lines, log: (line) => lines.log.push(line), error: (line) => lines.error.push(line) };
}

const rulesOf = (findings) => findings.map((finding) => `${finding.rule} ${finding.key}`);

test('the PR workflow runs this check and its tests at full coverage in the lint job', () => {
  const workflow = fs.readFileSync(new URL('.github/workflows/pr.yml', REPO), 'utf8');
  const start = workflow.indexOf('      - name: Check the frontend authority boundary\n');
  assert.ok(start >= 0, 'pr.yml has the step "Check the frontend authority boundary"');
  const lint = workflow.indexOf('\n  lint:\n');
  assert.ok(lint >= 0, 'pr.yml has the job lint');
  // The job after lint, whatever its name: the next key at the indentation of a job.
  const nextJobMatch = /\n {2}[A-Za-z0-9_-]+:\n/.exec(workflow.slice(lint + 1));
  const nextJob = nextJobMatch ? lint + 1 + nextJobMatch.index : workflow.length;
  assert.ok(lint < start && start < nextJob, 'the step belongs to the lint job, which every pull request runs');
  const next = workflow.indexOf('\n      - name:', start + 1);
  const stepText = workflow.slice(start, next);
  assert.doesNotMatch(stepText, /\n {8}if:/, 'the step has no condition');
  assert.doesNotMatch(stepText, /continue-on-error/, 'a finding fails the step');
  for (const flag of ['lines', 'branches', 'functions'])
    assert.match(stepText, new RegExp(`--test-coverage-${flag}=100`));
  assert.match(stepText, /--test-coverage-include='scripts\/checks\/frontend-authority\.mjs'/);
  assert.match(stepText, /scripts\/checks\/frontend-authority\.test\.mjs/);
  assert.match(stepText, /\n {10}BASE: \$\{\{ github\.base_ref \|\| inputs\.base \}\}\n/);
  assert.match(
    stepText,
    /\n {12}git fetch --no-tags --unshallow origin "\+refs\/heads\/\$BASE:refs\/remotes\/origin\/\$BASE"\n/,
  );
  assert.match(stepText, /\n {12}fork_point=\$\(git merge-base HEAD "refs\/remotes\/origin\/\$BASE"\)\n/);
  assert.match(stepText, /\n {12}node scripts\/checks\/frontend-authority\.mjs --base-ref "\$fork_point"\n/);
  assert.match(stepText, /\n {12}node scripts\/checks\/frontend-authority\.mjs\n/);
});

test('the repository holds its boundary: no finding beyond the debt list, and the list is exact', () => {
  const out = collect();
  assert.equal(main({ log: out.log, error: out.error }), 0, out.lines.error.join('\n'));
  const { debt, problems } = readDebt(fileURLToPath(REPO));
  assert.deepEqual(problems, []);
  // #2184: the RealUnit staff access comes from API capabilities; no switch of the app grants a role any more.
  assert.equal(debt[FEATURE_FLAGS_FILE], undefined);
  assert.equal(debt['src/config/realunit-dashboard-roles.ts'], undefined);
});

test('stripComments blanks comments and keeps strings, line breaks and positions', () => {
  const text = [
    "const a = 'http://x'; // UserRole.ADMIN",
    'const b = "/* no */"; /* UserRole.ADMIN',
    '  still * a comment */ const c = `x // y',
    "z`; const d = 'it\\'s';",
    "const e = 'open",
    'const f = 1;',
    'const g = "\\',
  ].join('\n');
  const out = stripComments(text);
  assert.equal(out.length, text.length);
  assert.equal(out.split('\n').length, text.split('\n').length);
  assert.doesNotMatch(out, /UserRole/);
  assert.match(out, /'http:\/\/x'/);
  assert.match(out, /"\/\* no \*\/"/);
  assert.match(out, /`x \/\/ y\nz`/);
  assert.match(out, /'it\\'s'/);
  assert.match(out, /const f = 1;/, 'an unclosed quote ends at the line break');
  assert.doesNotMatch(out, /still/);
  assert.match(out, / const c = `/);
});

test('a role check is a finding: UserRole, a role compared with a text, a role in a list', () => {
  const findings = scanSource(
    'src/x.tsx',
    [
      'if (session?.role === UserRole.ADMIN) show();',
      "const staff = user.role !== 'Support';",
      "if ('Compliance' == role) x();",
      'const ok = ALLOWED.includes(session.role);',
      'const proof = proofFor.includes(session.role as string);',
      "const listed = ROLES.includes(session?.role ?? '');",
    ].join('\n'),
  );
  assert.deepEqual(rulesOf(findings), [
    'client-role-check UserRole.ADMIN',
    "client-role-check role !== 'Support'",
    "client-role-check 'Compliance' == role",
    'client-role-check .includes(session.role)',
    'client-role-check .includes(session.role as string)',
    "client-role-check .includes(session?.role ?? '')",
  ]);
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [1, 2, 3, 4, 5, 6],
  );
});

test('#2184: a role set that a feature switch of the app widens is a switch-gated finding', () => {
  const mirrored = [
    "import { FeatureFlags } from './feature-flags';",
    'export function dashboardRoles() {',
    '  return FeatureFlags.partnerStaffAccess ? [UserRole.ADMIN, UserRole.PARTNER] : [UserRole.ADMIN];',
    '}',
  ].join('\n');
  assert.deepEqual(rulesOf(scanSource('src/config/partner-roles.ts', mirrored)), [
    'client-role-check UserRole.ADMIN',
    'client-role-check UserRole.PARTNER',
    'client-role-check UserRole.ADMIN',
    'switch-gated-authority FeatureFlags.partnerStaffAccess',
  ]);
  // The same switch that only shows a screen, with no role in the file, is a rollout switch and no finding.
  assert.deepEqual(scanSource('src/x.tsx', 'if (FeatureFlags.walletCustomFee) showCustomFee();'), []);
});

test('a switch whose name grants a role, access or eligibility is a finding; a rollout switch is not', () => {
  const text = FLAGS([
    'walletCustomFee',
    'realUnitStaffRoleAccess',
    'partnerAdminView',
    'buyEligibility',
    'debugQuery',
  ]);
  assert.deepEqual(rulesOf(scanFeatureNames(FEATURE_FLAGS_FILE, text)), [
    'authority-switch-name realUnitStaffRoleAccess',
    'authority-switch-name partnerAdminView',
    'authority-switch-name buyEligibility',
  ]);
  assert.equal(scanFeatureNames(FEATURE_FLAGS_FILE, text)[0].line, 3);
  assert.deepEqual(nameWords('realUnitStaffRoleAccess'), ['real', 'unit', 'staff', 'role', 'access']);
  assert.deepEqual(nameWords('grant_ACCESS'), ['grant', 'access']);
});

test('a feature switch file without FEATURE_FLAG_NAMES fails closed', () => {
  assert.deepEqual(rulesOf(scanFeatureNames(FEATURE_FLAGS_FILE, 'export const X = [];')), [
    'authority-switch-name FEATURE_FLAG_NAMES not found',
  ]);
});

test('a KYC level threshold is a finding on either side of the comparison', () => {
  const findings = scanSource(
    'src/x.tsx',
    [
      'if (info.kycLevel >= KycLevel.Completed) a();',
      'if (30 < user.kycLevel) b();',
      'const c = (u) => u.kycLevel ?? 0;',
      'if (activeUser.kyc.level >= 50) d();',
      'if (user.kyc?.level < KycLevel.Completed) e();',
      'const ONBOARDING_COMPLETE_KYC_LEVEL = 50;',
      'const shown = `${user.kyc.level}`;',
      'const levelText = t(`kyc/level/${user.kyc?.level}`);',
      'if (activeUser.kyc.level === 0) f();',
      'if (KycLevel.Link !== info.kycLevel) g();',
      'if (user.kyc?.level != null && user.kycLevel !== undefined) h();',
      'if (null == user.kycLevel) i();',
    ].join('\n'),
  );
  assert.deepEqual(rulesOf(findings), [
    'kyc-level-threshold kycLevel >= KycLevel.Completed',
    'kyc-level-threshold kyc.level >= 50',
    'kyc-level-threshold kyc?.level < KycLevel.Completed',
    'kyc-level-threshold kyc.level === 0',
    'kyc-level-threshold 30 < user.kycLevel',
    'kyc-level-threshold KycLevel.Link !== info.kycLevel',
    'kyc-level-threshold ONBOARDING_COMPLETE_KYC_LEVEL',
  ]);
});

test('a KYC level compared through a default, an assertion or a wrapper is a finding; a null check of it is not', () => {
  const findings = scanSource(
    'src/x.tsx',
    [
      'const a = (user?.kyc.level ?? 0) >= 50;',
      'const b = (kycLevel ?? 0) < 30;',
      'const c = 50 <= (user?.kyc.level ?? 0);',
      'const d = user.kyc.level! >= 50;',
      'const e = Number(user.kycLevel) >= 50;',
      'const f = 30 > Number(user.kycLevel);',
      'const g = (kycLevel ?? null) != null;',
      "const h = (u.kycLevel ?? '-');",
      'const i = (kycLevel || 0) >= 50;',
      'const j = (kycLevel as number) >= 50;',
      'const [k, setK] = useState<number>(user.kycLevel);',
      'const l = useRef<number>(kycLevel ?? 0);',
      'const m = new Map<string, number>(kycLevel);',
      'const n = 30 > (kycLevel ?? 0);',
      'const o = useState<number | undefined>(user.kycLevel);',
      'if (a < b || 30 > kycLevel) p();',
      'q(a < b, 20 >= user.kycLevel);',
      'if (items.length < 3',
      '  || 40 > user.kycLevel) r();',
    ].join('\n'),
  );
  assert.deepEqual(rulesOf(findings), [
    'kyc-level-threshold kyc.level ?? 0) >= 50',
    'kyc-level-threshold kycLevel ?? 0) < 30',
    'kyc-level-threshold kyc.level! >= 50',
    'kyc-level-threshold kycLevel) >= 50',
    'kyc-level-threshold kycLevel || 0) >= 50',
    'kyc-level-threshold kycLevel as number) >= 50',
    'kyc-level-threshold 50 <= (user?.kyc.level',
    'kyc-level-threshold 30 > Number(user.kycLevel',
    'kyc-level-threshold 30 > (kycLevel',
    'kyc-level-threshold 30 > kycLevel',
    'kyc-level-threshold 20 >= user.kycLevel',
    'kyc-level-threshold 40 > user.kycLevel',
  ]);
});

test('control flow on an error text is a finding; a typed code, a type test and showing the text are not', () => {
  const findings = scanSource(
    'src/x.tsx',
    [
      "if (e.statusCode === 400 && e.message?.includes('KYC only account')) a();",
      "if (error.message === 'Ident data incomplete') b();",
      'if (error.message !== EXPIRED_MESSAGE) c();',
      "const m = typeof apiError?.message === 'string' ? apiError.message : undefined;",
      "if (typeof (e as { message?: unknown }).message === 'string') g();",
      'if (e.code === 4001 || e.code === ApiErrorCode.AmountTooLow) d();',
      'setErrorMessage(e.message);',
      'if (item.message !== undefined) f();',
    ].join('\n'),
  );
  assert.deepEqual(rulesOf(findings), [
    "error-text-control-flow .message?.includes('KYC only account'",
    "error-text-control-flow .message === 'Ident data incomplete'",
    'error-text-control-flow .message !== EXPIRED_MESSAGE',
  ]);
});

test('a fee or amount limit constant is a finding; a technical limit or a duration is not', () => {
  const findings = scanSource(
    'src/x.ts',
    [
      'export const MAX_FEE_SHARE = 0.1;',
      'const ONBOARDING_FEE_MIN_AMOUNT: number = 1;',
      'const MIN_BUY_AMOUNT = 25;',
      'const RECEIPT_POLL_LIMIT = 7;',
      'const COPY_FEEDBACK_MS = 4000;',
      "const FEE_LABEL = 'Fee';",
    ].join('\n'),
  );
  assert.deepEqual(rulesOf(findings), [
    'fee-or-limit-constant MAX_FEE_SHARE',
    'fee-or-limit-constant ONBOARDING_FEE_MIN_AMOUNT',
    'fee-or-limit-constant MIN_BUY_AMOUNT',
  ]);
  assert.equal(isPolicyName('DAILY_VOLUME_LIMIT'), true);
  assert.equal(isPolicyName('AMOUNT_DECIMALS'), false);
  assert.equal(isPolicyName('FEES'), true);
});

test('a secret in browser code is a finding; a connection setting is not', () => {
  // The header of a PEM key is put together here, so the repository holds no such header itself.
  const pemHeader = `${'-'.repeat(5)}BEGIN RSA PRIVATE KEY${'-'.repeat(5)}`;
  const findings = scanSource(
    'src/x.ts',
    [
      'const key = process.env.REACT_APP_SUMSUB_API_KEY;',
      `const pem = "${pemHeader}";`,
      'const api = process.env.REACT_APP_API_URL;',
    ].join('\n'),
  );
  assert.deepEqual(rulesOf(findings), ['secret-in-bundle REACT_APP_SUMSUB_API_KEY', `secret-in-bundle ${pemHeader}`]);
});

test('essential browser UI is no finding: display, translation, input, capabilities, passkey signing', () => {
  const allowed = [
    "import { useTranslation } from 'react-i18next';",
    '// The API decides; UserRole.ADMIN is only named in this comment.',
    'const label = translate(`roles/${session.role}`);',
    "const amount = new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value);",
    'const valid = /^[A-Z]{2}\\d{2}[A-Z0-9]{11,30}$/.test(iban.replace(/\\s/g, ""));',
    'if (user.capabilities?.canEditName) showEdit();',
    "if (capability.available === false && capability.missingPrerequisite === 'Email') showMailForm();",
    'const credential = await navigator.credentials.get({ publicKey });',
    'const signed = await wallet.signPsbt(unsigned);',
    'const RETRY_LIMIT = 3;',
    "if (FeatureFlags.walletTradePages) navigate('/wallet/buy');",
  ].join('\n');
  assert.deepEqual(scanSource('src/screens/x.screen.tsx', allowed), []);
});

test('isScanned takes browser source only', () => {
  assert.equal(isScanned('src/screens/buy.screen.tsx'), true);
  assert.equal(isScanned('src/util/a.js'), true);
  assert.equal(isScanned(['src', 'util', 'b.mts'].join(path.sep)), true);
  for (const file of [
    'functions/api/x.ts',
    'scripts/checks/x.mjs',
    'src/config/features/prd.json',
    'src/types/x.d.ts',
    'src/util/a.test.ts',
    'src/util/a.spec.tsx',
    'src/__tests__/a.ts',
    'src/__mocks__/a.ts',
    'src/__fixtures__/staff-capabilities.ts',
    'src/setupTests.ts',
  ])
    assert.equal(isScanned(file), false, file);
});

test('tally counts per file, rule and text', () => {
  const findings = [
    { file: 'a', rule: 'client-role-check', key: 'UserRole.ADMIN', line: 1 },
    { file: 'a', rule: 'client-role-check', key: 'UserRole.ADMIN', line: 2 },
    { file: 'b', rule: 'kyc-level-threshold', key: 'kycLevel > 0', line: 3 },
  ];
  assert.deepEqual(tally(findings), {
    a: { 'client-role-check': { 'UserRole.ADMIN': 2 } },
    b: { 'kyc-level-threshold': { 'kycLevel > 0': 1 } },
  });
});

test('compare names every new finding with its lines and every paid debt', () => {
  const findings = [
    { file: 'a.ts', rule: 'client-role-check', key: 'UserRole.ADMIN', line: 4 },
    { file: 'a.ts', rule: 'client-role-check', key: 'UserRole.ADMIN', line: 9 },
    { file: 'b.ts', rule: 'kyc-level-threshold', key: 'kycLevel > 0', line: 2 },
  ];
  const debt = {
    'a.ts': { 'client-role-check': { 'UserRole.ADMIN': 1 } },
    'b.ts': { 'kyc-level-threshold': { 'kycLevel > 0': 1 } },
    'c.ts': { 'fee-or-limit-constant': { MAX_FEE: 2 } },
  };
  assert.deepEqual(compare(findings, debt), [
    `new: a.ts:4, 9 client-role-check "UserRole.ADMIN" (2, debt 1) - ${RULES['client-role-check']}`,
    'paid: c.ts fee-or-limit-constant "MAX_FEE" is found 0 times; lower its debt from 2 to 0',
  ]);
  assert.deepEqual(compare(findings.slice(2), { 'b.ts': debt['b.ts'] }), []);
});

test('checkDebtShape accepts only positive counts of known rules', () => {
  assert.deepEqual(checkDebtShape(null), ['the debt list has no object "debt"']);
  assert.deepEqual(checkDebtShape({ debt: [] }), ['the debt list has no object "debt"']);
  assert.deepEqual(
    checkDebtShape({ about: ['x'], debt: { 'a.ts': { 'client-role-check': { 'UserRole.ADMIN': 1 } } } }),
    [],
  );
  assert.deepEqual(
    checkDebtShape({
      debt: {
        'a.ts': 3,
        'b.ts': { 'no-such-rule': {}, 'client-role-check': [], 'kyc-level-threshold': { x: 0, y: 1.5, z: '2' } },
      },
    }),
    [
      'a.ts: the entry is not an object of rules',
      'b.ts: unknown rule "no-such-rule"',
      'b.ts: client-role-check is not an object of counts',
      'b.ts: kyc-level-threshold "x" has no positive count',
      'b.ts: kyc-level-threshold "y" has no positive count',
      'b.ts: kyc-level-threshold "z" has no positive count',
    ],
  );
});

test('listFiles and collectFindings walk src and read the feature switch names', () => {
  const files = {
    [FEATURE_FLAGS_FILE]: FLAGS(['walletCustomFee', 'partnerAccess']),
    'src/screens/a.screen.tsx': 'if (session.role === UserRole.ADMIN) a();',
    'src/__tests__/a.test.tsx': 'expect(UserRole.ADMIN).toBe("Admin");',
    'functions/api/b.ts': 'const s = process.env.REACT_APP_SECRET_KEY;',
  };
  withRepo(files, undefined, (root) => {
    assert.deepEqual(listFiles(root, 'src'), [
      'src/__tests__/a.test.tsx',
      FEATURE_FLAGS_FILE,
      'src/screens/a.screen.tsx',
    ]);
    assert.deepEqual(rulesOf(collectFindings(root)), [
      'authority-switch-name partnerAccess',
      'client-role-check UserRole.ADMIN',
    ]);
  });
});

test('a missing feature switch file fails closed instead of silencing authority-switch-name', () => {
  withRepo({ 'src/screens/a.screen.tsx': 'a();' }, { debt: {} }, (root) => {
    assert.deepEqual(rulesOf(collectFindings(root)), ['authority-switch-name FEATURE_FLAG_NAMES not found']);
    const out = collect();
    assert.equal(main({ root, log: out.log, error: out.error }), 1);
    assert.match(
      out.lines.error[1],
      /new: src\/config\/feature-flags\.ts:1 authority-switch-name "FEATURE_FLAG_NAMES not found"/,
    );
  });
});

test('main fails a new violation, the #2184 pattern included, and passes what the debt list holds', () => {
  const files = {
    [FEATURE_FLAGS_FILE]: FLAGS(['walletCustomFee', 'realUnitStaffRoleAccess']),
    'src/config/realunit-dashboard-roles.ts':
      'export const roles = () => (FeatureFlags.realUnitStaffRoleAccess ? [UserRole.ADMIN, UserRole.REALUNIT] : [UserRole.ADMIN]);',
  };
  const debt = {
    debt: {
      [FEATURE_FLAGS_FILE]: { 'authority-switch-name': { realUnitStaffRoleAccess: 1 } },
      'src/config/realunit-dashboard-roles.ts': {
        'client-role-check': { 'UserRole.ADMIN': 2, 'UserRole.REALUNIT': 1 },
        'switch-gated-authority': { 'FeatureFlags.realUnitStaffRoleAccess': 1 },
      },
    },
  };
  withRepo(files, debt, (root) => {
    const out = collect();
    assert.equal(main({ root, log: out.log, error: out.error }), 0);
    assert.deepEqual(out.lines.log, [
      `Frontend authority boundary holds: no new finding; 5 findings of known debt in ${DEBT_FILE}.`,
    ]);
  });
  const mirrored = {
    ...files,
    [FEATURE_FLAGS_FILE]: FLAGS(['walletCustomFee', 'realUnitStaffRoleAccess', 'partnerStaffAccess']),
    'src/hooks/partner.hook.ts': 'export const show = () => FeatureFlags.partnerStaffAccess && role === "Partner";',
  };
  withRepo(mirrored, debt, (root) => {
    const out = collect();
    assert.equal(main({ root, log: out.log, error: out.error }), 1);
    assert.equal(out.lines.error[0], 'The frontend authority boundary is broken (3):');
    assert.match(
      out.lines.error[1],
      /^ {2}- new: src\/config\/feature-flags\.ts:4 authority-switch-name "partnerStaffAccess"/,
    );
    assert.match(
      out.lines.error[2],
      /^ {2}- new: src\/hooks\/partner\.hook\.ts:1 client-role-check "role === "Partner""/,
    );
    assert.match(out.lines.error[3], /switch-gated-authority "FeatureFlags\.partnerStaffAccess"/);
    assert.match(out.lines.error.at(-1), /never add to it/);
  });
});

test('main fails when the debt list cannot be read or has the wrong shape', () => {
  const files = { [FEATURE_FLAGS_FILE]: FLAGS(['walletCustomFee']) };
  withRepo(files, undefined, (root) => {
    const out = collect();
    assert.equal(main({ root, log: out.log, error: out.error }), 1);
    assert.match(out.lines.error[1], new RegExp(`${DEBT_FILE.replace(/\./g, '\\.')} cannot be read`));
  });
  withRepo(files, '{"debt": {"a.ts": {"no-such-rule": {}}}}', (root) => {
    const out = collect();
    assert.equal(main({ root, log: out.log, error: out.error }), 1);
    assert.deepEqual(out.lines.error.slice(1, 2), ['  - a.ts: unknown rule "no-such-rule"']);
    assert.deepEqual(readDebt(root).debt, {});
  });
});

test('runEntry runs main only as the entry point, with the options of the command line, and sets the exit code', () => {
  const processRef = {};
  const moduleUrl = pathToFileURL(path.resolve('scripts/checks/frontend-authority.mjs')).href;
  const seen = [];
  const run = (options) => {
    seen.push(options);
    return 3;
  };
  assert.equal(runEntry(moduleUrl, undefined, run, processRef), null);
  assert.equal(runEntry(moduleUrl, 'other.mjs', run, processRef), null);
  assert.equal(processRef.exitCode, undefined);
  assert.equal(runEntry(moduleUrl, 'scripts/checks/frontend-authority.mjs', run, processRef), 3);
  assert.equal(processRef.exitCode, 3);
  const withArgv = { argv: ['node', 'x.mjs', '--base-ref', 'FETCH_HEAD'] };
  assert.equal(runEntry(moduleUrl, 'scripts/checks/frontend-authority.mjs', run, withArgv), 3);
  assert.deepEqual(seen, [{}, { baseRef: 'FETCH_HEAD' }]);
});

test('parseArgs takes no option or --base-ref with a commit, and refuses anything else', () => {
  assert.deepEqual(parseArgs([]), {});
  assert.deepEqual(parseArgs(['--base-ref', 'origin/develop']), { baseRef: 'origin/develop' });
  for (const args of [['--base-ref'], ['--base-ref', ''], ['--base', 'x'], ['--base-ref', 'x', 'y']])
    assert.throws(
      () => parseArgs(args),
      /usage: node scripts\/checks\/frontend-authority\.mjs \[--base-ref <commit>\]/,
    );
});

test('growth names every added file, rule, text or higher count against the base', () => {
  const base = { 'a.ts': { 'client-role-check': { 'UserRole.ADMIN': 2 } } };
  assert.deepEqual(growth(base, { 'a.ts': { 'client-role-check': { 'UserRole.ADMIN': 1 } } }), []);
  assert.deepEqual(
    growth(base, {
      'a.ts': { 'client-role-check': { 'UserRole.ADMIN': 3, 'UserRole.SUPPORT': 1 }, 'kyc-level-threshold': { x: 1 } },
      'b.ts': { 'fee-or-limit-constant': { MAX_FEE: 1 } },
    }),
    [
      'grown: a.ts client-role-check "UserRole.ADMIN" has debt 3, the base 2; the list only shrinks',
      'grown: a.ts client-role-check "UserRole.SUPPORT" has debt 1, the base 0; the list only shrinks',
      'grown: a.ts kyc-level-threshold "x" has debt 1, the base 0; the list only shrinks',
      'grown: b.ts fee-or-limit-constant "MAX_FEE" has debt 1, the base 0; the list only shrinks',
    ],
  );
});

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function commitAll(root, message) {
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--no-gpg-sign', '-m', message);
  return git(root, 'rev-parse', 'HEAD').trim();
}

test('main with --base-ref fails a debt list that grew against the base and passes one that shrank', () => {
  const role = 'if (session.role === UserRole.ADMIN) a();\n';
  const files = { [FEATURE_FLAGS_FILE]: FLAGS(['walletCustomFee']), 'src/a.tsx': role };
  const owed = (count) => ({ debt: { 'src/a.tsx': { 'client-role-check': { 'UserRole.ADMIN': count } } } });
  withRepo({ ...files, 'src/a.tsx': role.repeat(2) }, owed(2), (root) => {
    git(root, 'init', '-q');
    const base = commitAll(root, 'base');
    // A pull request that removes one finding and lowers its debt passes.
    fs.writeFileSync(path.join(root, 'src/a.tsx'), role);
    fs.writeFileSync(path.join(root, DEBT_FILE), JSON.stringify(owed(1)));
    let out = collect();
    assert.equal(main({ root, log: out.log, error: out.error, baseRef: base }), 0, out.lines.error.join('\n'));
    // A pull request that adds a finding and raises the debt list with it fails, although list and findings match.
    fs.writeFileSync(path.join(root, 'src/a.tsx'), role.repeat(3));
    fs.writeFileSync(path.join(root, DEBT_FILE), JSON.stringify(owed(3)));
    out = collect();
    assert.equal(main({ root, log: out.log, error: out.error, baseRef: base }), 1);
    assert.deepEqual(out.lines.error.slice(1, -1), [
      '  - grown: src/a.tsx client-role-check "UserRole.ADMIN" has debt 3, the base 2; the list only shrinks',
    ]);
    // The same change without --base-ref only compares the findings with the list (a push run).
    out = collect();
    assert.equal(main({ root, log: out.log, error: out.error }), 0);
  });
});

test('debt paid on the base after the fork point does not fail a branch that kept the older list', () => {
  const role = 'if (session.role === UserRole.ADMIN) a();\n';
  const files = { [FEATURE_FLAGS_FILE]: FLAGS(['walletCustomFee']), 'src/a.tsx': role, 'src/b.tsx': role };
  const owed = (withB) => ({
    debt: {
      'src/a.tsx': { 'client-role-check': { 'UserRole.ADMIN': 1 } },
      ...(withB ? { 'src/b.tsx': { 'client-role-check': { 'UserRole.ADMIN': 1 } } } : {}),
    },
  });
  withRepo(files, owed(true), (root) => {
    git(root, 'init', '-q', '-b', 'develop');
    commitAll(root, 'fork point');
    git(root, 'checkout', '-q', '-b', 'feature');
    fs.writeFileSync(path.join(root, 'README.md'), 'docs only\n');
    const head = commitAll(root, 'feature changes docs only');
    git(root, 'checkout', '-q', 'develop');
    fs.writeFileSync(path.join(root, 'src/b.tsx'), 'b();\n');
    fs.writeFileSync(path.join(root, DEBT_FILE), JSON.stringify(owed(false)));
    const tip = commitAll(root, 'develop pays the debt of b.tsx');
    git(root, 'checkout', '-q', 'feature');
    const forkPoint = git(root, 'merge-base', head, tip).trim();
    let out = collect();
    assert.equal(main({ root, log: out.log, error: out.error, baseRef: forkPoint }), 0, out.lines.error.join('\n'));
    // Against the tip of the base the untouched list would read as grown; the step therefore passes the merge base.
    out = collect();
    assert.equal(main({ root, log: out.log, error: out.error, baseRef: tip }), 1);
    assert.match(out.lines.error[1], /grown: src\/b\.tsx client-role-check "UserRole\.ADMIN" has debt 1, the base 0/);
  });
});

test('readBaseDebt reads the list of a commit and fails closed on what it cannot read', () => {
  withRepo({ 'src/a.tsx': 'a();\n' }, undefined, (root) => {
    git(root, 'init', '-q');
    const without = commitAll(root, 'no list yet');
    assert.deepEqual(readBaseDebt(root, without), { debt: null, problems: [] });
    assert.deepEqual(readBaseDebt(root, 'no-such-ref'), {
      debt: null,
      problems: ['the base no-such-ref is no commit of this repository'],
    });
    fs.mkdirSync(path.join(root, path.dirname(DEBT_FILE)), { recursive: true });
    fs.writeFileSync(path.join(root, DEBT_FILE), '{');
    const broken = commitAll(root, 'broken list');
    assert.match(
      readBaseDebt(root, broken).problems[0],
      /frontend-authority-debt\.json of the base \w+ is no valid JSON/,
    );
    fs.writeFileSync(path.join(root, DEBT_FILE), '{"debt": []}');
    const shapeless = commitAll(root, 'shapeless list');
    assert.deepEqual(readBaseDebt(root, shapeless), {
      debt: null,
      problems: [`the base ${shapeless}: the debt list has no object "debt"`],
    });
    fs.writeFileSync(path.join(root, DEBT_FILE), '{"debt": {"src/a.tsx": {"client-role-check": {"x": 1}}}}');
    const valid = commitAll(root, 'valid list');
    assert.deepEqual(readBaseDebt(root, valid), {
      debt: { 'src/a.tsx': { 'client-role-check': { x: 1 } } },
      problems: [],
    });
  });
});

test('main with --base-ref logs a base without a list, and fails on a base it cannot read', () => {
  const files = { [FEATURE_FLAGS_FILE]: FLAGS(['walletCustomFee']), 'src/a.tsx': 'a();\n' };
  withRepo(files, undefined, (root) => {
    git(root, 'init', '-q');
    const base = commitAll(root, 'base without list');
    fs.mkdirSync(path.join(root, path.dirname(DEBT_FILE)), { recursive: true });
    fs.writeFileSync(path.join(root, DEBT_FILE), '{"debt": {}}');
    let out = collect();
    assert.equal(main({ root, log: out.log, error: out.error, baseRef: base }), 0);
    assert.equal(out.lines.log[0], `The base ${base} has no ${DEBT_FILE} yet; its growth is not compared.`);
    out = collect();
    assert.equal(main({ root, log: out.log, error: out.error, baseRef: 'no-such-ref' }), 1);
    assert.equal(out.lines.error[1], '  - the base no-such-ref is no commit of this repository');
  });
});
