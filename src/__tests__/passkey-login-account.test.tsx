import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import PasskeyLoginAccount from '../components/home/wallet/passkey-login-account';
import { DfxReplaceNotConfirmed } from '../components/home/wallet/passkey-dfx-account';
import { takeFiatAfterLink } from '../components/home/wallet/passkey-login-link';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';

const mockNavigate = jest.fn();
const mockConnect = jest.fn();
const mockReplaces = jest.fn();
const mockHook = jest.fn();
const mockGrant = jest.fn();
const mockGetLink = jest.fn();
const mockSaveLink = jest.fn();
let mockDfxSession = true;

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_key: string, text: string) => text }),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
const mockSetRedirectPath = jest.fn();
jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ setRedirectPath: mockSetRedirectPath }),
}));
jest.mock('../components/home/wallet/passkey-dfx-account', () => ({
  DfxReplaceNotConfirmed: class extends Error {},
  usePasskeyDfxAccount: (invitation?: boolean) => {
    mockHook(invitation);
    return {
      connect: mockConnect,
      replacesSession: mockReplaces,
      sessionHistoryGrant: () => (mockDfxSession ? mockGrant : undefined),
    };
  },
}));
jest.mock('../components/home/wallet/passkey-business-history', () => ({
  useBusinessClient: () => ({ client: { getDfxLink: mockGetLink, saveDfxLink: mockSaveLink } }),
}));
jest.mock('../components/home/wallet/passkey-replace-session-sheet', () => ({
  __esModule: true,
  default: ({ onContinue, onCancel }: { onContinue: () => void; onCancel: () => void }) => (
    <div role="dialog">
      <button onClick={onContinue}>Continue</button>
      <button onClick={onCancel}>Cancel</button>
    </div>
  ),
}));

const keys = { wipe: jest.fn() };

function session(token = 'token', withKeys = true): OpenPasskey {
  return { token, keys: withKeys ? keys : undefined } as unknown as OpenPasskey;
}

function step(open: OpenPasskey, loginReturn = () => '/buy') {
  return (
    <PasskeyLoginAccount
      key={open.token}
      session={open}
      invitation
      loginReturn={loginReturn}
      waiting={<p>waiting</p>}
    />
  );
}

async function renderStep(open = session()) {
  setOpenPasskey(open);
  const view = render(step(open));
  await act(async () => undefined);
  return view;
}

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

describe('PasskeyLoginAccount', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConnect.mockReset().mockResolvedValue(undefined);
    mockReplaces.mockReset().mockReturnValue(false);
    mockDfxSession = true;
    mockGrant.mockReset().mockResolvedValue({ credential: 'grant', revoke: jest.fn() });
    mockGetLink.mockReset().mockResolvedValue({ state: 'active' });
    mockSaveLink.mockReset().mockResolvedValue({ state: 'active' });
  });

  afterEach(() => act(() => setOpenPasskey(undefined)));

  it('signs in to DFX with the open passkey and goes on in place of the page', async () => {
    await renderStep();
    expect(mockHook).toHaveBeenCalledWith(true);
    expect(mockConnect.mock.calls).toEqual([[keys, false]]);
    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
    expect(mockSetRedirectPath).not.toHaveBeenCalled();
    expect(screen.getByText('waiting')).toBeInTheDocument();
  });

  // The verification-call section of the mails (LOGIN_RETURN_ANCHORS) is opened once: the sign-in consumes its target,
  // so no later reader of the target (a mail change, goBack) opens the section again.
  it('consumes the verification-call target when it goes on to it', async () => {
    const open = session();
    setOpenPasskey(open);
    render(step(open, () => '/settings?a=call'));
    await act(async () => undefined);
    expect(mockSetRedirectPath.mock.calls).toEqual([[undefined]]);
    expect(mockNavigate.mock.calls).toEqual([['/settings?a=call', { replace: true }]]);
  });

  // React runs the effect twice in StrictMode: the second start while the first sign-in runs signs nothing in again.
  it('starts no second sign-in while one runs', async () => {
    let finish: () => void = () => undefined;
    mockConnect.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    const open = session();
    setOpenPasskey(open);
    render(<StrictMode>{step(open)}</StrictMode>);
    await act(async () => undefined);
    expect(mockConnect).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
  });

  it('goes to the newest target when it changed while the sign-in ran', async () => {
    let finish: () => void = () => undefined;
    mockConnect.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    const open = session();
    const view = await renderStep(open);
    expect(mockNavigate).not.toHaveBeenCalled();
    view.rerender(step(open, () => '/settings'));
    await act(async () => finish());
    expect(mockNavigate.mock.calls).toEqual([['/settings', { replace: true }]]);
  });

  // The question or the sign-in may outlive the target: it is read when the sign-in is done, not at the rendering.
  it('reads the target only after the sign-in', async () => {
    let finish: () => void = () => undefined;
    mockConnect.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    let target = '/partner/onboarding-fee';
    const loginReturn = jest.fn(() => target);
    const open = session();
    setOpenPasskey(open);
    render(step(open, loginReturn));
    expect(loginReturn).not.toHaveBeenCalled();
    target = '/buy';
    await act(async () => finish());
    expect(mockNavigate.mock.calls).toEqual([['/buy', { replace: true }]]);
  });

  // The same step as at the DFX login of the open wallet (passkey-login-link.ts).
  describe('the link of the DFX account to the wallet', () => {
    const notLinked = { state: 'notLinked' } as never;

    it('links the account once and has the cash balances read again', async () => {
      mockGetLink.mockResolvedValue({ state: 'none' });
      const open = session('linked');
      await renderStep(open);
      expect(mockGrant).toHaveBeenCalledTimes(1);
      expect(mockSaveLink.mock.calls).toEqual([[{ credential: 'grant' }]]);
      expect(mockNavigate).toHaveBeenCalledTimes(1);
      expect(takeFiatAfterLink(open, notLinked, false)).toBe(open);
    });

    it('asks for no grant when the account is linked already', async () => {
      await renderStep(session('already'));
      expect(mockGetLink).toHaveBeenCalledTimes(1);
      expect(mockGrant).not.toHaveBeenCalled();
      expect(mockSaveLink).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledTimes(1);
      takeFiatAfterLink(undefined, undefined, false);
    });

    it('goes on without a word when the grant fails, and before a slow answer', async () => {
      mockGetLink.mockResolvedValue({ state: 'none' });
      mockGrant.mockRejectedValue(new Error('down'));
      const failed = session('failed');
      const view = await renderStep(failed);
      expect(mockSaveLink).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(mockNavigate).toHaveBeenCalledTimes(1);
      expect(takeFiatAfterLink(failed, notLinked, false)).toBeUndefined();
      view.unmount();

      mockGetLink.mockReturnValue(new Promise(() => undefined));
      await renderStep(session('slow'));
      expect(mockNavigate).toHaveBeenCalledTimes(2);
    });

    it('asks for nothing without a DFX session, and after a failed sign-in', async () => {
      mockDfxSession = false;
      const view = await renderStep(session('none'));
      expect(mockGetLink).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledTimes(1);
      view.unmount();

      mockDfxSession = true;
      mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
      await renderStep(session('rejected'));
      expect(mockGetLink).not.toHaveBeenCalled();
    });
  });

  it('starts one sign-in for two clicks on Try again', async () => {
    mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
    await renderStep();
    mockConnect.mockReturnValue(new Promise(() => undefined));
    const again = screen.getByRole('button', { name: 'Try again' });
    await act(async () => {
      again.click();
      again.click();
    });
    expect(mockConnect).toHaveBeenCalledTimes(2);
  });

  it('stays with the failure and signs in again with Try again, without another passkey prompt', async () => {
    mockConnect.mockRejectedValueOnce(new Error('Signature rejected'));
    await renderStep();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Something went wrong. Your bitcoin is safe. Please try again.',
    );
    expect(mockNavigate).not.toHaveBeenCalled();
    await click('Try again');
    expect(mockConnect).toHaveBeenCalledTimes(2);
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it('asks before it replaces the DFX session of another account and signs in only after Continue', async () => {
    mockReplaces.mockReturnValue(true);
    await renderStep();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mockConnect).not.toHaveBeenCalled();

    await click('Cancel');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockConnect).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();

    await click('Log in');
    await click('Continue');
    expect(mockConnect.mock.calls).toEqual([[keys, true]]);
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it('asks as well when another account signed in meanwhile', async () => {
    mockConnect.mockRejectedValueOnce(new DfxReplaceNotConfirmed());
    await renderStep();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('signs nothing in without unlocked keys', async () => {
    await renderStep(session('locked', false));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it('goes nowhere after the screen went or the passkey was locked meanwhile', async () => {
    const finish: (() => void)[] = [];
    mockConnect.mockImplementation(() => new Promise<void>((resolve) => finish.push(resolve)));
    const gone = await renderStep();
    gone.unmount();
    await renderStep(session('next'));
    act(() => setOpenPasskey(undefined));
    await act(async () => finish.forEach((end) => end()));
    expect(finish).toHaveLength(2);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows no failure of a sign-in whose screen went', async () => {
    let fail: () => void = () => undefined;
    mockConnect.mockImplementationOnce(
      () => new Promise<void>((_, reject) => (fail = () => reject(new Error('down')))),
    );
    const gone = await renderStep();
    gone.unmount();
    await act(async () => fail());
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
