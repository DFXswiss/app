import { act, renderHook } from '@testing-library/react';

// The payment of a sale (useSellPayment: the app's sell form and the wallet's own two-step sale) with the real texts of
// passkey-submit.ts and passkey-error-text.ts: what the device refuses before the signature (@dfx.swiss/wallet
// 2.0.0-beta.10, DFXswiss/packages#405) signed nothing, so the sale names it in its own words, keeps no payment and
// lets the person pay again.

const mockSend = jest.fn();
const mockResubmit = jest.fn();
const mockKeep = jest.fn();
const mockDrop = jest.fn();
const mockUpdateAccount = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  AssetCategory: { PUBLIC: 'Public', PRIVATE: 'Private' },
  TransactionError: {},
  useAuthContext: () => ({ session: { account: 7 }, isLoggedIn: true }),
  useBankAccount: () => ({ getAccounts: jest.fn() }),
  useBankAccountContext: () => ({ bankAccounts: [], error: undefined, updateAccount: mockUpdateAccount }),
  useFiat: () => ({ getCurrencies: jest.fn() }),
  useSell: () => ({ currencies: [] }),
}));
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (scope: string, text: string) => `${scope}:${text}` }),
}));
jest.mock('../contexts/app-handling.context', () => ({
  CloseType: { SELL: 'sell' },
  useAppHandlingContext: () => ({ handOff: jest.fn() }),
}));
jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey' },
  useWalletContext: () => ({ activeWallet: 'Passkey' }),
}));
jest.mock('../components/home/wallet/passkey-payment-status', () => ({ useSubmittedPaymentStatus: () => undefined }));
jest.mock('../hooks/tx-helper.hook', () => ({
  useTxHelper: () => ({
    sendTransaction: mockSend,
    resubmitTransaction: mockResubmit,
    canSendTransaction: () => true,
  }),
}));
jest.mock('../components/home/wallet/passkey-session', () => ({
  getOpenPasskey: () => ({ token: 't' }),
  keptSellPayment: () => undefined,
  keepSellPayment: (...args: unknown[]) => mockKeep(...args),
  dropKeptSellPayment: (...args: unknown[]) => mockDrop(...args),
}));
jest.mock('../hooks/wallets/injected-provider', () => ({
  WALLET_CHOICE_REQUIRED: 'Choose your wallet.',
  isWalletChoiceRequiredError: () => false,
}));

import { useSellPayment } from '../hooks/sell-shared.hook';
import { SELL_FAILED_MANUAL, WALLET_SELL_FAILED } from '../util/sell-failure';

const ACCOUNT = { id: 5, iban: 'CH01', active: true } as never;
const CHF = { name: 'CHF', sellable: true } as never;
const ORDER = { id: 815, amount: 0.001 } as never;

beforeEach(() => {
  jest.clearAllMocks();
  mockUpdateAccount.mockResolvedValue(ACCOUNT);
});

describe('a sale the device refused before the signature', () => {
  it.each([
    ['prepare-expired', 'This payment has expired. Nothing was sent. Please start it again.'],
    [
      'prepare-changed',
      'The payment no longer matches what you confirmed. Nothing was sent. Please start the payment again.',
    ],
    ['sign-check-refused', 'This payment can no longer be signed. Nothing was sent. Please start it again.'],
  ])(
    'names %s in its own words on the wallet page, keeps no payment and pays anew on the next click',
    async (code, text) => {
      mockSend
        .mockRejectedValueOnce(Object.assign(new Error('internal detail'), { code }))
        .mockResolvedValueOnce('txid');
      const setErrorMessage = jest.fn();
      const { result } = renderHook(() => useSellPayment({ wallet: true, setErrorMessage }));

      await act(async () => expect(await result.current.pay(ORDER, ACCOUNT, CHF)).toBe('failed'));
      expect(result.current.walletError).toBe(`screens/home:${text}`);
      expect(setErrorMessage).not.toHaveBeenCalledWith(`screens/sell:${WALLET_SELL_FAILED}`);
      // nothing was signed: no payment is kept, and none is submitted again
      expect(result.current.keptPayment).toBeUndefined();
      expect(mockKeep).not.toHaveBeenCalled();
      expect(mockResubmit).not.toHaveBeenCalled();
      expect(result.current.isTxDone).toBe(false);

      await act(async () => expect(await result.current.pay(ORDER, ACCOUNT, CHF)).toBe('done'));
      expect(mockSend).toHaveBeenCalledTimes(2);
      expect(result.current.walletError).toBeUndefined();
      expect(result.current.sellTxId).toBe('txid');
    },
  );

  it("offers the manual transfer on the app's /sell, without the wallet's sentence", async () => {
    mockSend.mockRejectedValueOnce(Object.assign(new Error('internal detail'), { code: 'prepare-expired' }));
    const setErrorMessage = jest.fn();
    const { result } = renderHook(() => useSellPayment({ wallet: false, setErrorMessage }));
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT, CHF)).toBe('failed'));
    expect(setErrorMessage).toHaveBeenLastCalledWith(`screens/sell:${SELL_FAILED_MANUAL}`);
    expect(result.current.walletError).toBeUndefined();
    expect(result.current.keptPayment).toBeUndefined();
  });

  it('shows the general failure of the wallet page for an error without a known cause', async () => {
    mockSend.mockRejectedValueOnce(new Error('internal detail'));
    const setErrorMessage = jest.fn();
    const { result } = renderHook(() => useSellPayment({ wallet: true, setErrorMessage }));
    await act(async () => expect(await result.current.pay(ORDER, ACCOUNT, CHF)).toBe('failed'));
    expect(setErrorMessage).toHaveBeenLastCalledWith(`screens/sell:${WALLET_SELL_FAILED}`);
    expect(result.current.walletError).toBeUndefined();
  });
});
