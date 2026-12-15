import { isWalletFeatureEnabled } from '../components/home/wallet/passkey-wallet-features';

describe('isWalletFeatureEnabled', () => {
  it('reads a switch that wallet-api reports on', () => {
    expect(isWalletFeatureEnabled({ families: {}, features: { fiatBalances: true } }, 'fiatBalances')).toBe(true);
  });

  it('reads a switch that wallet-api reports off', () => {
    expect(isWalletFeatureEnabled({ families: {}, features: { fiatBalances: false } }, 'fiatBalances')).toBe(false);
  });

  it('counts a switch that wallet-api does not report as off', () => {
    expect(isWalletFeatureEnabled({ families: {}, features: { liveUpdates: true } }, 'fiatBalances')).toBe(false);
  });

  it('counts every switch as off for a config without features', () => {
    expect(isWalletFeatureEnabled({ families: {} }, 'fiatBalances')).toBe(false);
    expect(isWalletFeatureEnabled({ families: {}, features: null }, 'fiatBalances')).toBe(false);
    expect(isWalletFeatureEnabled({ families: {}, features: 'fiatBalances' }, 'fiatBalances')).toBe(false);
    expect(isWalletFeatureEnabled(undefined, 'fiatBalances')).toBe(false);
    expect(isWalletFeatureEnabled(null, 'fiatBalances')).toBe(false);
  });

  it('takes only true as on', () => {
    expect(isWalletFeatureEnabled({ features: { fiatBalances: 'true' } }, 'fiatBalances')).toBe(false);
    expect(isWalletFeatureEnabled({ features: { fiatBalances: 1 } }, 'fiatBalances')).toBe(false);
  });

  it('never reads a name of the object prototype as a switch', () => {
    expect(isWalletFeatureEnabled({ features: {} }, 'toString')).toBe(false);
    expect(isWalletFeatureEnabled({ features: {} }, '__proto__')).toBe(false);
  });
});
