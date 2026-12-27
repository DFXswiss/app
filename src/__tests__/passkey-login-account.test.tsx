import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import PasskeyLoginAccount from '../components/home/wallet/passkey-login-account';
import { DfxReplaceNotConfirmed } from '../components/home/wallet/passkey-dfx-account';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';

const mockNavigate = jest.fn();
const mockConnect = jest.fn();
const mockReplaces = jest.fn();
const mockHook = jest.fn();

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
    return { connect: mockConnect, replacesSession: mockReplaces };
  },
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

function step(open: OpenPasskey, loginReturn = '/buy') {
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
    render(step(open, '/settings?a=call'));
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
    view.rerender(step(open, '/settings'));
    await act(async () => finish());
    expect(mockNavigate.mock.calls).toEqual([['/settings', { replace: true }]]);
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
