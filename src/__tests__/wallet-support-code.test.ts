// The request of the support pages' code (src/components/home/wallet-support.tsx): one request for every caller, and a
// failed request is forgotten, so the next caller (the slot, or the next support page) requests the code again.

let mockLoads = 0;
jest.mock('../components/wallet-support/wallet-support', () => {
  mockLoads += 1;
  if (mockLoads === 1) throw new Error('offline');
  return { __esModule: true, default: 'support screen' };
});
// The component library's ESM build does not load under this repo's test command; the slot's spinner is not used here.
jest.mock('@dfx.swiss/react-components', () => ({ SpinnerSize: { LG: 'LG' }, StyledLoadingSpinner: () => null }));

import { preloadWalletSupport } from '../components/home/wallet-support';

describe('preloadWalletSupport', () => {
  it('requests the code again after a failed request, and once after a request that succeeded', async () => {
    const failed = preloadWalletSupport();
    expect(preloadWalletSupport()).toBe(failed);
    await expect(failed).rejects.toThrow('offline');

    const loaded = preloadWalletSupport();
    expect(loaded).not.toBe(failed);
    await expect(loaded).resolves.toMatchObject({ default: 'support screen' });
    expect(preloadWalletSupport()).toBe(loaded);
    expect(mockLoads).toBe(2);
  });
});
