import { FEATURE_ENVIRONMENT, type FeatureEnvironment } from '../../config/feature-flags';

// The AI agent login is DEV only (owner order of 2026-12-21, declared deviation of pull request #2312 from the one-line
// switch rule): only these builds may show the agent tile and sign a DFX login text with an agent key file, each only the
// login text of its own API. Staging and Production builds are not listed, so there the tile stays hidden and the signer
// refuses before it opens a key file, whatever the switch agentWalletLogin says. Lifting this needs a reviewed change of
// this list together with the switch, and only after the DFX API issues its single-use sign-in challenge there.
const AGENT_LOGIN_PREFIXES: Partial<Record<FeatureEnvironment, readonly string[]>> = {
  dev: ['[dev]_'],
  loc: ['[loc]_', '[dev]_'],
  test: ['[loc]_', '[dev]_'],
};

// The prefixes of the DFX login texts the agent signer of this build may sign; none outside DEV and local builds.
export function agentLoginPrefixes(environment: FeatureEnvironment = FEATURE_ENVIRONMENT): readonly string[] {
  return AGENT_LOGIN_PREFIXES[environment] ?? [];
}

export function agentLoginAllowed(environment: FeatureEnvironment = FEATURE_ENVIRONMENT): boolean {
  return agentLoginPrefixes(environment).length > 0;
}
