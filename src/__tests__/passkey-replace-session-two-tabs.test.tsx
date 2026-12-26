// Point of review on #2132: the SDK reads the stored DFX token only once, when the page loads, and tabs do not tell
// each other about a sign-in. With the real SDK session (DfxContextProvider) this tab stays signed out after another
// tab signed in by mail; the wallet still asks before its sign-in replaces that stored session, because the check reads
// the store at the call (util/stored-session.ts through the wallet context). Only the wallet context's login and the
// wallet SDK's signer stand in.
const mockLogin = jest.fn();

jest.mock('@dfx.swiss/wallet', () => {
  class LoginMessageMismatchError extends Error {}
  class LoginAutoSigner {
    sign(): Promise<string> {
      return Promise.resolve('signature');
    }
  }
  return { LoginAutoSigner, LoginMessageMismatchError };
});
jest.mock('../components/home/wallet/passkey-host', () => ({ walletEnvForHost: () => 'loc' }));
// The wallet context as the app provides it to the wallet: its login stands in, its stored-session check is the real one.
jest.mock('../contexts/wallet.context', () => ({
  WalletType: { PASSKEY: 'Passkey', MAIL: 'Mail' },
  useWalletContext: () => ({
    login: mockLogin,
    activeWallet: undefined,
    replacesStoredSession: jest.requireActual('../util/stored-session').storedSessionReplacedBy,
  }),
}));

import { DfxContextProvider, useSessionContext } from '@dfx.swiss/react';
import { act, renderHook } from '@testing-library/react';
import { PropsWithChildren, type JSX } from 'react';
import { DfxReplaceNotConfirmed, usePasskeyDfxAccount } from '../components/home/wallet/passkey-dfx-account';

const LOGIN_ADDRESS = 'bcrt1qlogin0-0';
const keys = { bitcoinAddress: () => ({ address: LOGIN_ADDRESS }) } as never;

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.x`;
}

function wrapper({ children }: PropsWithChildren): JSX.Element {
  return (
    <DfxContextProvider api={{}} data={{}}>
      {children}
    </DfxContextProvider>
  );
}

describe('the wallet asks before replacing a DFX session another tab signed in', () => {
  beforeEach(() => {
    localStorage.clear();
    mockLogin.mockReset();
    mockLogin.mockResolvedValue(undefined);
  });

  it('asks and refuses without the yes, although the SDK of this tab still sees no session', async () => {
    // the wallet tab loads without a DFX session
    const { result } = renderHook(() => ({ account: usePasskeyDfxAccount(), session: useSessionContext() }), {
      wrapper,
    });
    await act(async () => undefined);
    expect(result.current.session.isLoggedIn).toBe(false);
    expect(result.current.account.replacesSession(keys)).toBe(false);

    // the customer signs in by mail in another tab: it stores the mail account's token and wallet type
    localStorage.setItem('dfx.authenticationToken', jwt({ account: 7, exp: Math.floor(Date.now() / 1000) + 3600 }));
    localStorage.setItem('dfx.srv.activeWallet', 'Mail');

    // this tab's SDK does not see it; the wallet's check does
    expect(result.current.session.isLoggedIn).toBe(false);
    expect(result.current.account.replacesSession(keys)).toBe(true);
    await expect(result.current.account.connect(keys, false)).rejects.toBeInstanceOf(DfxReplaceNotConfirmed);
    expect(mockLogin).not.toHaveBeenCalled();

    // after the yes the sign-in replaces it, marked as such (SEC-275)
    await result.current.account.connect(keys, true);
    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockLogin.mock.calls[0][1]).toBe(LOGIN_ADDRESS);
    expect(mockLogin.mock.calls[0][6]).toBe(true);
  });
});
