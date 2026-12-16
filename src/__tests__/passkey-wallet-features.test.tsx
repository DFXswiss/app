// The wallet features wallet-api offers, read from `features` of GET /v1/wallet/config (owner rule of 2026-12-15: the
// switch of a wallet feature lives only in wallet-api). Off before the answer, after a failure and for a missing key.
const mockWalletConfig = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ walletConfig: () => mockWalletConfig() }),
}));

import { act, render, screen } from '@testing-library/react';
import {
  EMAIL_LOGIN_FEATURE,
  isLoadedWalletFeatureEnabled,
  isWalletConfigLoaded,
  loadWalletFeatures,
  resetWalletFeatures,
  subscribeWalletFeatures,
  TRANSACTION_CONFIRMATION_FEATURE,
  useWalletFeature,
} from '../components/home/wallet/passkey-wallet-features';

function Probe({ name }: { name: string }): JSX.Element {
  return <p>{useWalletFeature(name) ? 'on' : 'off'}</p>;
}

describe('passkey-wallet-features', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetWalletFeatures();
  });

  it('names the features of the e-mail account and of the payment confirmation', () => {
    expect(EMAIL_LOGIN_FEATURE).toBe('emailPasswordLogin');
    expect(TRANSACTION_CONFIRMATION_FEATURE).toBe('transactionPasskeyConfirmation');
  });

  it('is off before the config is in, then follows `features`', async () => {
    mockWalletConfig.mockResolvedValue({ features: { emailPasswordLogin: true, liveUpdates: 'yes' } });
    expect(isLoadedWalletFeatureEnabled('emailPasswordLogin')).toBe(false);
    await loadWalletFeatures();
    expect(isLoadedWalletFeatureEnabled('emailPasswordLogin')).toBe(true);
    // Only `true` counts as on.
    expect(isLoadedWalletFeatureEnabled('liveUpdates')).toBe(false);
    expect(isLoadedWalletFeatureEnabled('unknown')).toBe(false);
  });

  it('asks wallet-api once per page', async () => {
    mockWalletConfig.mockResolvedValue({ features: {} });
    await Promise.all([loadWalletFeatures(), loadWalletFeatures()]);
    await loadWalletFeatures();
    expect(mockWalletConfig).toHaveBeenCalledTimes(1);
  });

  it.each([[{ families: {} }], [{ features: null }], [{ features: ['emailPasswordLogin'] }], [null], [undefined]])(
    'counts every feature off for the answer %j',
    async (config) => {
      mockWalletConfig.mockResolvedValue(config);
      await loadWalletFeatures();
      expect(isLoadedWalletFeatureEnabled('emailPasswordLogin')).toBe(false);
    },
  );

  it('stays off after a failure and asks again on the next load', async () => {
    mockWalletConfig.mockRejectedValueOnce(new Error('network'));
    await loadWalletFeatures();
    expect(isLoadedWalletFeatureEnabled('emailPasswordLogin')).toBe(false);
    expect(isWalletConfigLoaded()).toBe(false);
    mockWalletConfig.mockResolvedValue({ features: { emailPasswordLogin: true } });
    await loadWalletFeatures();
    expect(isLoadedWalletFeatureEnabled('emailPasswordLogin')).toBe(true);
    expect(isWalletConfigLoaded()).toBe(true);
    resetWalletFeatures();
    expect(isWalletConfigLoaded()).toBe(false);
    expect(mockWalletConfig).toHaveBeenCalledTimes(2);
  });

  it('tells its listeners when the answer is in, until they leave', async () => {
    const listener = jest.fn();
    const stop = subscribeWalletFeatures(listener);
    mockWalletConfig.mockResolvedValue({ features: {} });
    await loadWalletFeatures();
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    resetWalletFeatures();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('renders a screen again once the config is in', async () => {
    let answer!: (config: unknown) => void;
    mockWalletConfig.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<Probe name="emailPasswordLogin" />);
    expect(screen.getByText('off')).toBeInTheDocument();
    await act(async () => answer({ features: { emailPasswordLogin: true } }));
    expect(screen.getByText('on')).toBeInTheDocument();
  });
});
