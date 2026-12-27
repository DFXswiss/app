import { walletSellFlowOn } from '../components/home/wallet/passkey-sell-switch';
import { FeatureFlags } from '../config/feature-flags';

// The switch walletSellFlow and its runtime switch-off, which can only switch off and is read only in a development
// build or a build of the test switch set. Each case sets both switches it reads itself (walletTradePages and
// walletSellFlow) and never relies on the value of a file.
describe('walletSellFlowOn', () => {
  const original = { pages: FeatureFlags.walletTradePages, flow: FeatureFlags.walletSellFlow };

  beforeEach(() => {
    FeatureFlags.walletTradePages = true;
  });

  afterEach(() => {
    FeatureFlags.walletTradePages = original.pages;
    FeatureFlags.walletSellFlow = original.flow;
    delete window.__dfxWalletSellFlowOff;
  });

  it('follows the switch', () => {
    FeatureFlags.walletSellFlow = true;
    expect(walletSellFlowOn('production', 'prd')).toBe(true);
    expect(walletSellFlowOn('development', 'loc')).toBe(true);

    FeatureFlags.walletSellFlow = false;
    expect(walletSellFlowOn('production', 'prd')).toBe(false);
    expect(walletSellFlowOn('development', 'loc')).toBe(false);
  });

  it('counts only with walletTradePages, without which /wallet/sell shows no form', () => {
    FeatureFlags.walletSellFlow = true;
    FeatureFlags.walletTradePages = false;
    expect(walletSellFlowOn('production', 'prd')).toBe(false);
    expect(walletSellFlowOn('development', 'loc')).toBe(false);
  });

  it('reads the runtime switch-off only in a development build or a build of the test switch set', () => {
    FeatureFlags.walletSellFlow = true;
    window.__dfxWalletSellFlowOff = true;

    expect(walletSellFlowOn('development', 'loc')).toBe(false);
    expect(walletSellFlowOn('test', 'loc')).toBe(false);
    expect(walletSellFlowOn('production', 'test')).toBe(false);
    expect(walletSellFlowOn('production', 'prd')).toBe(true);
    expect(walletSellFlowOn('production', 'stg')).toBe(true);

    window.__dfxWalletSellFlowOff = false;
    expect(walletSellFlowOn('development', 'loc')).toBe(true);
  });

  it('never switches the sale on at runtime', () => {
    FeatureFlags.walletSellFlow = false;
    window.__dfxWalletSellFlowOff = false;
    expect(walletSellFlowOn('development', 'loc')).toBe(false);
  });

  it('reads the build of this run when it is not given', () => {
    FeatureFlags.walletSellFlow = true;
    expect(walletSellFlowOn()).toBe(true);
    window.__dfxWalletSellFlowOff = true;
    // Jest runs as NODE_ENV test, which is no production build.
    expect(walletSellFlowOn()).toBe(false);
  });
});
