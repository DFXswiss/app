// The request of the KYC flow's code for the wallet's page /wallet/kyc (src/components/home/wallet-kyc.tsx): one request
// for every caller, and a failed request is forgotten, so the next caller (the slot, or the next visit of the page)
// requests the code again.

let mockLoads = 0;
jest.mock('../screens/kyc.screen', () => {
  mockLoads += 1;
  if (mockLoads === 1) throw new Error('offline');
  return { __esModule: true, default: 'kyc screen' };
});
// The component library's ESM build does not load under this repo's test command; the slot's spinner is not used here.
jest.mock('@dfx.swiss/react-components', () => ({ SpinnerSize: { LG: 'LG' }, StyledLoadingSpinner: () => null }));

import { preloadWalletKyc } from '../components/home/wallet-kyc';

describe('preloadWalletKyc', () => {
  it('requests the code again after a failed request, and once after a request that succeeded', async () => {
    const failed = preloadWalletKyc();
    expect(preloadWalletKyc()).toBe(failed);
    await expect(failed).rejects.toThrow('offline');

    const loaded = preloadWalletKyc();
    expect(loaded).not.toBe(failed);
    await expect(loaded).resolves.toMatchObject({ default: 'kyc screen' });
    expect(preloadWalletKyc()).toBe(loaded);
    expect(mockLoads).toBe(2);
  });
});
