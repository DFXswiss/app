import { renderHook } from '@testing-library/react';
import { FeatureFlags } from '../config/feature-flags';
import {
  loginWalletChoiceWithoutPasskeyOn,
  parseFeatures,
  PASSKEY_FLAG,
  useFeatureFlags,
  walletEntryPointsOn,
} from '../hooks/feature-flag.hook';

// undefined: no provider around the hook; otherwise the provider's value
let mockAppHandling: { isWidget: boolean } | undefined;
jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => mockAppHandling,
}));

function setSearch(search: string) {
  Object.defineProperty(window, 'location', {
    writable: true,
    configurable: true,
    value: { ...window.location, search },
  });
}

// Every case sets the switch it needs itself, whatever src/config/features/ holds.
const configuredEntryPoints = FeatureFlags.walletEntryPoints;

afterEach(() => {
  FeatureFlags.walletEntryPoints = configuredEntryPoints;
  delete window.__dfxWalletEntryPointsOff;
});

describe('parseFeatures (?feature= URL flag)', () => {
  it('reads a single case-insensitive feature', () => {
    expect(parseFeatures('?feature=Passkey')).toEqual(['passkey']);
    expect(parseFeatures('?feature=passkey')).toEqual(['passkey']);
  });

  it('reads a comma-separated list and trims blanks', () => {
    expect(parseFeatures('?feature=Passkey, Other ,third')).toEqual(['passkey', 'other', 'third']);
  });

  it('is empty without the parameter, on garbage and on empty values', () => {
    expect(parseFeatures(undefined)).toEqual([]);
    expect(parseFeatures('')).toEqual([]);
    expect(parseFeatures('?other=1')).toEqual([]);
    expect(parseFeatures('?feature=,,')).toEqual([]);
  });
});

describe('PASSKEY_FLAG', () => {
  it('is the passkey flag string', () => {
    expect(PASSKEY_FLAG).toBe('passkey');
  });
});

describe('useFeatureFlags with the switch walletEntryPoints off', () => {
  beforeEach(() => {
    mockAppHandling = undefined;
    FeatureFlags.walletEntryPoints = false;
  });

  it('enables flags in the standalone app', () => {
    setSearch('?feature=Passkey');
    mockAppHandling = { isWidget: false };
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(true);
  });

  it('ignores ?feature= of the host page URL in widget and library mode (SEC-076)', () => {
    setSearch('?feature=Passkey');
    mockAppHandling = { isWidget: true };
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(false);
  });

  it('enables flags from ?feature=Passkey, case-insensitive', () => {
    setSearch('?feature=Passkey');
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(true);
    expect(result.current.isEnabled('Passkey')).toBe(true);
    expect(result.current.isEnabled('other')).toBe(false);
  });

  it('does not enable passkey when the search has no feature parameter', () => {
    setSearch('?other=1');
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(false);
  });

  it('does not enable passkey on an empty search', () => {
    setSearch('');
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(false);
  });
});

describe('useFeatureFlags with the switch walletEntryPoints on', () => {
  beforeEach(() => {
    mockAppHandling = undefined;
    FeatureFlags.walletEntryPoints = true;
  });

  it('enables the passkey entry points in the standalone app without ?feature=Passkey', () => {
    setSearch('');
    mockAppHandling = { isWidget: false };
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(true);
    expect(result.current.isEnabled('Passkey')).toBe(true);
    expect(result.current.isEnabled('other')).toBe(false);
  });

  it('enables them outside the provider too, and keeps the other URL flags', () => {
    setSearch('?feature=Other');
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(true);
    expect(result.current.isEnabled('other')).toBe(true);
  });

  it('enables them with ?feature=Passkey as well', () => {
    setSearch('?feature=Passkey');
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(true);
  });

  it('never enables them in widget and library mode', () => {
    setSearch('');
    mockAppHandling = { isWidget: true };
    const { result } = renderHook(() => useFeatureFlags());

    expect(result.current.isEnabled('passkey')).toBe(false);
  });

  it('falls back to the URL flag when the runtime override switches the entry points off', () => {
    window.__dfxWalletEntryPointsOff = true;

    setSearch('');
    expect(renderHook(() => useFeatureFlags()).result.current.isEnabled('passkey')).toBe(false);

    setSearch('?feature=Passkey');
    expect(renderHook(() => useFeatureFlags()).result.current.isEnabled('passkey')).toBe(true);
  });
});

describe('walletEntryPointsOn', () => {
  it('is off while the switch is off, also without the override', () => {
    FeatureFlags.walletEntryPoints = false;

    expect(walletEntryPointsOn('production', 'prd')).toBe(false);
    expect(walletEntryPointsOn('development', 'loc')).toBe(false);
  });

  it('is on while the switch is on and no override is set', () => {
    FeatureFlags.walletEntryPoints = true;

    expect(walletEntryPointsOn('production', 'prd')).toBe(true);
    expect(walletEntryPointsOn('production', 'test')).toBe(true);
    expect(walletEntryPointsOn('development', 'loc')).toBe(true);
    expect(walletEntryPointsOn()).toBe(true);
  });

  it('reads the override only in a development build or a build of the test switch set', () => {
    FeatureFlags.walletEntryPoints = true;
    window.__dfxWalletEntryPointsOff = true;

    expect(walletEntryPointsOn('development', 'loc')).toBe(false);
    expect(walletEntryPointsOn('test', 'loc')).toBe(false);
    expect(walletEntryPointsOn('production', 'test')).toBe(false);
    // A shipped build ignores it.
    expect(walletEntryPointsOn('production', 'prd')).toBe(true);
    expect(walletEntryPointsOn('production', 'stg')).toBe(true);
    expect(walletEntryPointsOn('production', 'dev')).toBe(true);
  });

  it('takes only true as the override', () => {
    FeatureFlags.walletEntryPoints = true;
    (window as unknown as { __dfxWalletEntryPointsOff: unknown }).__dfxWalletEntryPointsOff = 'true';

    expect(walletEntryPointsOn('development', 'loc')).toBe(true);
  });

  it('never switches the entry points on: the override cannot turn a switch that is off on', () => {
    FeatureFlags.walletEntryPoints = false;
    window.__dfxWalletEntryPointsOff = false;

    expect(walletEntryPointsOn('development', 'test')).toBe(false);
  });
});

describe('loginWalletChoiceWithoutPasskeyOn', () => {
  const configured = FeatureFlags.loginWalletChoiceWithoutPasskey;

  afterEach(() => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = configured;
    delete window.__dfxLoginWalletChoiceWithoutPasskeyOff;
  });

  it('is off while the switch is off, also without the override', () => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = false;

    expect(loginWalletChoiceWithoutPasskeyOn('production', 'prd')).toBe(false);
    expect(loginWalletChoiceWithoutPasskeyOn('development', 'loc')).toBe(false);
  });

  it('is on while the switch is on and no override is set', () => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = true;

    expect(loginWalletChoiceWithoutPasskeyOn('production', 'prd')).toBe(true);
    expect(loginWalletChoiceWithoutPasskeyOn('production', 'test')).toBe(true);
    expect(loginWalletChoiceWithoutPasskeyOn('development', 'loc')).toBe(true);
    expect(loginWalletChoiceWithoutPasskeyOn()).toBe(true);
  });

  it('reads the override only in a development build or a build of the test switch set', () => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = true;
    window.__dfxLoginWalletChoiceWithoutPasskeyOff = true;

    expect(loginWalletChoiceWithoutPasskeyOn('development', 'loc')).toBe(false);
    expect(loginWalletChoiceWithoutPasskeyOn('test', 'loc')).toBe(false);
    expect(loginWalletChoiceWithoutPasskeyOn('production', 'test')).toBe(false);
    // A shipped build ignores it.
    expect(loginWalletChoiceWithoutPasskeyOn('production', 'prd')).toBe(true);
    expect(loginWalletChoiceWithoutPasskeyOn('production', 'stg')).toBe(true);
    expect(loginWalletChoiceWithoutPasskeyOn('production', 'dev')).toBe(true);
  });

  it('takes only true as the override', () => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = true;
    (
      window as unknown as { __dfxLoginWalletChoiceWithoutPasskeyOff: unknown }
    ).__dfxLoginWalletChoiceWithoutPasskeyOff = 'true';

    expect(loginWalletChoiceWithoutPasskeyOn('development', 'loc')).toBe(true);
  });

  it('never switches the hiding on: the override cannot turn a switch that is off on', () => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = false;
    window.__dfxLoginWalletChoiceWithoutPasskeyOff = false;

    expect(loginWalletChoiceWithoutPasskeyOn('development', 'test')).toBe(false);
    window.__dfxLoginWalletChoiceWithoutPasskeyOff = true;
    expect(loginWalletChoiceWithoutPasskeyOn('development', 'test')).toBe(false);
  });

  it('is independent of the override of walletEntryPoints', () => {
    FeatureFlags.loginWalletChoiceWithoutPasskey = true;
    window.__dfxWalletEntryPointsOff = true;

    expect(loginWalletChoiceWithoutPasskeyOn('development', 'loc')).toBe(true);
  });
});
