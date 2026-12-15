import {
  WALLET_FEATURE_NAMES,
  walletFeatureOn,
  walletFeatures,
} from '../components/home/wallet/wallet-features';

describe('walletFeatures', () => {
  it('reads every feature the app knows, on only where wallet-api answers true', () => {
    expect(
      walletFeatures({
        families: { bitcoin: true },
        features: { liveUpdates: true, opaqueHistoryIds: false, portfolioHistory: true, assetList: true },
      }),
    ).toStrictEqual({ liveUpdates: true, opaqueHistoryIds: false, portfolioHistory: true });
  });

  it.each([
    ['no features (an older wallet-api)', { families: { bitcoin: true } }],
    ['features null', { features: null }],
    ['features that are no object', { features: 'portfolioHistory' }],
    ['values other than true', { features: { liveUpdates: 'true', opaqueHistoryIds: 1, portfolioHistory: null } }],
  ])('counts every feature as off for %s', (_case, config) => {
    expect(walletFeatures(config)).toStrictEqual(
      Object.fromEntries(WALLET_FEATURE_NAMES.map((name) => [name, false])),
    );
  });
});

describe('walletFeatureOn', () => {
  it.each(WALLET_FEATURE_NAMES)('answers the feature %s of the config', (name) => {
    expect(walletFeatureOn({ features: { [name]: true } }, name)).toBe(true);
    expect(walletFeatureOn({ features: { [name]: false } }, name)).toBe(false);
    expect(walletFeatureOn({}, name)).toBe(false);
  });
});
