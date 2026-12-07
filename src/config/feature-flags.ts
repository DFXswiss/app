import dev from './features/dev.json';
import loc from './features/loc.json';
import prd from './features/prd.json';
import stg from './features/stg.json';

// Feature switches, one versioned file per environment in src/config/features/. The values live only in
// those files: no env var or remote setting sets a switch, so changing one needs a reviewed PR and a
// redeploy. The build only chooses the file (REACT_APP_FEATURE_ENV, set by scripts/build.sh,
// scripts/build-widget.sh and the full-stack harness images). Without it only a development run or Jest
// (NODE_ENV development or test: npm start, Jest) uses loc; every other build, for example an app that
// bundles this package, uses prd, so no build ships a feature that is only on locally. Every file defines
// every switch as true or false and nothing else: a missing or non-boolean switch fails the type check of
// the build, a missing, unknown or non-boolean one fails the Jest suite, and the app refuses to load such a
// file.
export type FeatureFlagSet = {
  serviceNotice: boolean; // service notice banner (on /sell and /swap only) — remove when the old deposit addresses need no warning
};

export type FeatureEnvironment = 'dev' | 'stg' | 'prd' | 'loc';

export const FEATURE_FLAG_NAMES: readonly (keyof FeatureFlagSet)[] = ['serviceNotice'];

export const FEATURE_CONFIG: Readonly<Record<FeatureEnvironment, FeatureFlagSet>> = { dev, stg, prd, loc };

export function featureEnvironment(
  value: string | undefined,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): FeatureEnvironment {
  if (value === undefined || value === '') return nodeEnv === 'development' || nodeEnv === 'test' ? 'loc' : 'prd';
  if (Object.prototype.hasOwnProperty.call(FEATURE_CONFIG, value)) return value as FeatureEnvironment;
  throw new Error(`Unknown feature environment "${value}"`);
}

export function checkedFeatureFlags(environment: string, config: unknown): FeatureFlagSet {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Error(`Feature configuration of ${environment} is not an object`);
  }
  const entries = config as Record<string, unknown>;
  for (const name of Object.keys(entries)) {
    if (!(FEATURE_FLAG_NAMES as readonly string[]).includes(name)) {
      throw new Error(`Feature configuration of ${environment} has the unknown switch ${name}`);
    }
  }
  for (const name of FEATURE_FLAG_NAMES) {
    if (typeof entries[name] !== 'boolean') {
      throw new Error(`Feature configuration of ${environment} does not set ${name} to true or false`);
    }
  }
  return { ...(entries as FeatureFlagSet) };
}

export const FEATURE_ENVIRONMENT: FeatureEnvironment = featureEnvironment(process.env.REACT_APP_FEATURE_ENV);

// A copy, so a test that switches a flag never changes the configuration of an environment.
export const FeatureFlags: FeatureFlagSet = checkedFeatureFlags(
  FEATURE_ENVIRONMENT,
  FEATURE_CONFIG[FEATURE_ENVIRONMENT],
);
