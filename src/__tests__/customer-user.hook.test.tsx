// useCustomerUser picks the user whose capabilities decide the customer KYC gates, and useFreshUserForKyc asks for a user
// at least as new as a KYC answer. The provider's own rules (which answer is the newest, when it loads): session-user
// tests.
import { renderHook } from '@testing-library/react';

interface MockUser {
  accountId: number;
  kyc: { hash: string };
  capabilities?: object;
}

const mockSdk: { user?: MockUser; isUserLoading: boolean } = { isUserLoading: false };
const mockAuth: { session?: { account: number } } = {};
let mockSessionUser: Record<string, unknown> = {};

jest.mock('@dfx.swiss/react', () => ({
  useUserContext: () => mockSdk,
  useAuthContext: () => mockAuth,
}));
jest.mock('src/contexts/session-user.context', () => ({ useSessionUser: () => mockSessionUser }));

import { useCustomerUser, useFreshUserForKyc } from '../hooks/customer-user.hook';

const grant = { requestLimitIncrease: { available: true }, canLinkVerifiedAccount: true };
const sdkUser: MockUser = { accountId: 1, kyc: { hash: 'SDK' }, capabilities: grant };
const providerUser: MockUser = { accountId: 1, kyc: { hash: 'PROVIDER' }, capabilities: grant };

beforeEach(() => {
  mockSdk.user = sdkUser;
  mockSdk.isUserLoading = false;
  mockAuth.session = { account: 1 };
  mockSessionUser = {};
});

describe('useCustomerUser', () => {
  it("reads the SDK's user of the session's account while the provider has no newer one", () => {
    mockSdk.isUserLoading = true;
    expect(renderHook(() => useCustomerUser()).result.current).toEqual({ user: sdkUser, isSettled: false });
  });

  it("reads the provider's user when it is the newest or the SDK holds another account's user", () => {
    mockSessionUser = { user: providerUser, isSettled: true, isNewest: true, isRefreshing: true };
    expect(renderHook(() => useCustomerUser()).result.current).toEqual({ user: providerUser, isSettled: false });

    mockSessionUser = { user: providerUser, isSettled: true };
    mockSdk.user = { ...sdkUser, accountId: 2 };
    expect(renderHook(() => useCustomerUser()).result.current).toEqual({ user: providerUser, isSettled: true });

    mockAuth.session = undefined;
    expect(renderHook(() => useCustomerUser()).result.current.user).toBe(providerUser);

    mockSessionUser = {};
    expect(renderHook(() => useCustomerUser()).result.current).toEqual({ user: undefined, isSettled: false });
  });

  // While the SDK loads the user of the session's account again, the provider's newer answer is not settled either; a load
  // of the SDK that holds another account's user leaves it settled.
  it("is not settled while the SDK reloads the user of the session's account, also after a newer answer", () => {
    mockSessionUser = { user: providerUser, isSettled: true, isNewest: true };
    expect(renderHook(() => useCustomerUser()).result.current).toEqual({ user: providerUser, isSettled: true });

    mockSdk.isUserLoading = true;
    expect(renderHook(() => useCustomerUser()).result.current).toEqual({ user: providerUser, isSettled: false });

    mockSdk.user = { ...sdkUser, accountId: 2 };
    expect(renderHook(() => useCustomerUser()).result.current).toEqual({ user: providerUser, isSettled: true });
  });

  // In a dispute neither the provider's answer nor the SDK's user is known to be the newest: the user keeps its other
  // fields but grants no capability, whichever of the two held a grant, and it is not settled, so a reader waits as while
  // loading instead of reading a refusal.
  it("withholds every capability of the provider's answer while it is disputed, unsettled, with a stable object", () => {
    mockSessionUser = { user: providerUser, isSettled: true, isDisputed: true };
    const { result, rerender } = renderHook(() => useCustomerUser());
    expect(result.current).toEqual({ user: { ...providerUser, capabilities: undefined }, isSettled: false });

    const first = result.current.user;
    rerender();
    expect(result.current.user).toBe(first);
  });

  it("withholds every capability of the SDK's user of the account while the provider has no answer yet", () => {
    mockSessionUser = { isDisputed: true };
    expect(renderHook(() => useCustomerUser()).result.current).toEqual({
      user: { ...sdkUser, capabilities: undefined },
      isSettled: false,
    });
  });

  it('hands out no user in a dispute without an answer and without an SDK user of the account', () => {
    mockSessionUser = { isDisputed: true };
    mockSdk.user = { ...sdkUser, accountId: 2 };
    expect(renderHook(() => useCustomerUser()).result.current).toEqual({ user: undefined, isSettled: false });
  });
});

describe('useFreshUserForKyc', () => {
  const refreshUser = jest.fn();
  const info = (kycLevel: number) => ({ kycLevel, kycSteps: [{ name: 'Ident', status: 'InReview' }] }) as never;

  beforeEach(() => refreshUser.mockReset());

  it('asks for nothing and confirms nothing without a KYC answer', () => {
    mockSessionUser = { refreshUser, confirmedReason: 'x' };
    expect(renderHook(() => useFreshUserForKyc(undefined, true)).result.current).toBe(false);
    expect(refreshUser).not.toHaveBeenCalled();
  });

  it('asks for nothing where no fresh user is needed', () => {
    mockSessionUser = { refreshUser };
    expect(renderHook(() => useFreshUserForKyc(info(30), false)).result.current).toBe(false);
    expect(refreshUser).not.toHaveBeenCalled();
  });

  it('asks for a user per KYC answer and names it fresh once that answer is confirmed', () => {
    mockSessionUser = { refreshUser, confirmedReason: '50|Ident:InReview' };
    const { result, rerender } = renderHook(({ level }) => useFreshUserForKyc(info(level), true), {
      initialProps: { level: 30 },
    });
    expect(refreshUser).toHaveBeenLastCalledWith('30|Ident:InReview');
    expect(result.current).toBe(false);

    rerender({ level: 50 });
    expect(refreshUser).toHaveBeenLastCalledWith('50|Ident:InReview');
    expect(result.current).toBe(true);
  });

  // The provider changes askAgain when the handed-out user changed or the load of the reason failed and its wait is over:
  // the same mounted KYC answer asks again, without a new visit.
  it('asks again for the same KYC answer when askAgain changes', () => {
    const answer = info(50);
    mockSessionUser = { refreshUser, askAgain: 0 };
    const { rerender } = renderHook(() => useFreshUserForKyc(answer, true));
    expect(refreshUser).toHaveBeenCalledTimes(1);
    rerender();
    expect(refreshUser).toHaveBeenCalledTimes(1);

    mockSessionUser = { refreshUser, askAgain: 1 };
    rerender();
    expect(refreshUser).toHaveBeenCalledTimes(2);
    expect(refreshUser).toHaveBeenLastCalledWith('50|Ident:InReview');
  });

  it('asks for nothing outside the provider', () => {
    mockSessionUser = {};
    expect(renderHook(() => useFreshUserForKyc(info(30), true)).result.current).toBe(false);
  });
});
