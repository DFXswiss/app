const mockNavigate = jest.fn();

jest.mock('@dfx.swiss/react', () => ({
  Blockchain: { BITCOIN: 'Bitcoin' },
  FiatPaymentMethod: { BANK: 'Bank', CARD: 'Card', INSTANT: 'Instant' },
  TransactionError: { AMOUNT_TOO_LOW: 'AmountTooLow', AMOUNT_TOO_HIGH: 'AmountTooHigh', KYC_REQUIRED: 'KycRequired' },
  Utils: { formatAmount: (amount: unknown) => String(amount) },
  useAuthContext: () => ({ session: undefined }),
  useBuy: () => ({ currencies: [] }),
  useUserContext: () => ({ user: undefined }),
}));
jest.mock('src/config/labels', () => ({ addressLabel: () => 'address' }));
jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ isEmbedded: false, isDfxHosted: true }),
}));
jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_: string, text: string) => text }),
}));
jest.mock('src/hooks/app-params.hook', () => ({
  useAppParams: () => ({ wallet: undefined, availableBlockchains: [] }),
}));
jest.mock('src/hooks/blockchain.hook', () => ({ useBlockchain: () => ({ toString: String }) }));
jest.mock('src/hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('src/hooks/tx-helper.hook', () => ({ useTxHelper: () => ({ getBalances: jest.fn() }) }));

import { act, renderHook, waitFor } from '@testing-library/react';
import { OrderFormData, OrderType, useOrder } from 'src/hooks/order.hook';

describe('useOrder: rejection of the payment info', () => {
  const form = { sourceAmount: '100' } as unknown as OrderFormData;

  async function fetchRejectedWith(error: unknown) {
    const view = renderHook(() => useOrder({ orderType: OrderType.BUY }));
    const setValue = jest.fn();

    await act(async () => {
      view.result.current.handlePaymentInfoFetch(form, () => Promise.reject(error), setValue);
    });
    await waitFor(() => expect(view.result.current.isFetchingPaymentInfo).toBe(false));

    return view.result.current;
  }

  beforeEach(() => mockNavigate.mockClear());

  it('opens the profile for the code IDENT_DATA_INCOMPLETE', async () => {
    const result = await fetchRejectedWith({
      statusCode: 400,
      message: 'Ident data incomplete',
      code: 'IDENT_DATA_INCOMPLETE',
    });

    expect(mockNavigate).toHaveBeenCalledWith('/profile');
    expect(result.paymentInfoError).toBeUndefined();
  });

  it('shows the message of a rejection without the code, also when its text is the old one', async () => {
    const result = await fetchRejectedWith({ statusCode: 400, message: 'Ident data incomplete' });

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(result.paymentInfoError).toBe('Ident data incomplete');
  });

  it('shows the message of a rejection with another code', async () => {
    const result = await fetchRejectedWith({ statusCode: 400, message: 'KycRequired', code: 'KycRequired' });

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(result.paymentInfoError).toBe('KycRequired');
  });

  it('falls back to Unknown error for a rejection without message and code', async () => {
    const result = await fetchRejectedWith({ statusCode: 500 });

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(result.paymentInfoError).toBe('Unknown error');
  });
});
