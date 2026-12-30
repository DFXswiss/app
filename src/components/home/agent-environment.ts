import { FEATURE_ENVIRONMENT, type FeatureEnvironment } from '../../config/feature-flags';

// The key pair login is DEV only (owner order of 2026-12-21, declared deviation of pull request #2312 from the one-line
// switch rule): only these builds may show its tile and its page. Staging and Production builds are not listed, so there
// both stay hidden, whatever the switch agentWalletLogin says. Lifting this needs an order of the owner and a reviewed
// change of this list together with the switch.
const AGENT_LOGIN_ENVIRONMENTS: readonly FeatureEnvironment[] = ['dev', 'loc', 'test'];

export function agentLoginAllowed(environment: FeatureEnvironment = FEATURE_ENVIRONMENT): boolean {
  return AGENT_LOGIN_ENVIRONMENTS.includes(environment);
}
