// M-03 part A: the emergency export of the login screen goes to WalletApiAuth.exportRecovery without a session and
// without a credential, so the SDK lets the user pick any passkey of this page's relying party.
const mockExportRecovery = jest.fn();
const mockDiagnostics = jest.fn();

jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { stg: 'stg-app.dfx.swiss', prd: 'app.dfx.swiss' },
  CredentialCache: function CredentialCache() {
    return { cache: true };
  },
  PasskeyCeremonies: function PasskeyCeremonies() {
    return { ceremonies: true };
  },
  WalletApiAuth: function WalletApiAuth() {
    return { exportRecovery: mockExportRecovery };
  },
  BitcoinSend: function BitcoinSend() {
    return {};
  },
  walletApiBitcoinNetwork: () => 'regtest',
  rpIdFor: () => 'stg-app.dfx.swiss',
  createDefaultKeyValueStore: () => ({}),
  PasswordWallet: function PasswordWallet() {
    return {};
  },
}));

jest.mock('@dfx.swiss/core', () => ({
  DfxHttpClient: function DfxHttpClient() {
    return {};
  },
  WalletApi: function WalletApi() {
    return { diagnostics: mockDiagnostics };
  },
}));

jest.mock('../components/home/wallet/passkey-host', () => ({
  PASSKEY_SEED_MISMATCH: 'seed mismatch',
  walletEnvForHost: () => 'stg',
}));

import { createWalletClient } from '../components/home/wallet/wallet-client';

it('hands the emergency export to the SDK without a session or a credential', async () => {
  const result = { words: ['abandon'], firstAddress: 'bcrt1qexample', seedChecked: false };
  mockExportRecovery.mockResolvedValue(result);

  await expect(createWalletClient().exportRecovery()).resolves.toBe(result);
  expect(mockExportRecovery).toHaveBeenCalledWith();
  expect(mockDiagnostics).not.toHaveBeenCalled();
});
