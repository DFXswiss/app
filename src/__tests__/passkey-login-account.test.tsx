import { act, fireEvent, render, screen } from '@testing-library/react';
import PasskeyLoginAccount from '../components/home/wallet/passkey-login-account';
import {
  ACCOUNT_CHOICE_ADD,
  ACCOUNT_CHOICE_SEPARATE,
  ACCOUNT_CHOICE_TITLE,
} from '../components/home/wallet/passkey-account-choice-sheet';
import { DfxAddRefused, DfxReplaceNotConfirmed } from '../components/home/wallet/passkey-dfx-account';
import { takeFiatAfterLink } from '../components/home/wallet/passkey-login-link';
import { setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';

const mockNavigate = jest.fn();
const mockConnect = jest.fn();
const mockReplaces = jest.fn();
const mockAccountToAddTo = jest.fn();
const mockIsAddressKnown = jest.fn();
const mockAddToAccount = jest.fn();
const mockHook = jest.fn();
const mockGrant = jest.fn();
const mockGetLink = jest.fn();
const mockSaveLink = jest.fn();
let mockDfxSession = true;

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_key: string, text: string) => text }),
}));
jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../components/home/wallet/passkey-dfx-account', () => ({
  DfxReplaceNotConfirmed: class extends Error {},
  DfxAddRefused: class extends Error {
    constructor(readonly notice: string) {
      super(notice);
    }
  },
  usePasskeyDfxAccount: (invitation?: boolean) => {
    mockHook(invitation);
    return {
      connect: mockConnect,
      replacesSession: mockReplaces,
      accountToAddTo: mockAccountToAddTo,
      isAddressKnown: mockIsAddressKnown,
      addToAccount: mockAddToAccount,
      sessionHistoryGrant: () => (mockDfxSession ? mockGrant : undefined),
    };
  },
}));
jest.mock('../components/home/wallet/passkey-business-history', () => ({
  useBusinessClient: () => ({ client: { getDfxLink: mockGetLink, saveDfxLink: mockSaveLink } }),
}));
jest.mock('../components/home/wallet/passkey-replace-session-sheet', () => ({
  __esModule: true,
  REPLACE_SESSION_CANCEL_TEXT: 'If you cancel, you stay signed in as before.',
  default: ({
    notice,
    onContinue,
    onCancel,
  }: {
    notice?: string;
    onContinue: () => void;
    onCancel: () => void;
  }) => (
    <div role="dialog">
      {notice}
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
    mockAccountToAddTo.mockReset();
    mockIsAddressKnown.mockReset().mockResolvedValue(false);
    mockAddToAccount.mockReset().mockResolvedValue(undefined);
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
    expect(screen.getByText('waiting')).toBeInTheDocument();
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

  // Over the session of an account that may take the wallet's address (passkey-dfx-account.test.tsx, the real hook).
  describe('a wallet DFX does not know chooses its account', () => {
    const account = { accountId: 7, token: 'mail-session', hint: 'j***@example.com', isCurrent: () => true };
    const choice = () => screen.queryByRole('dialog', { name: ACCOUNT_CHOICE_TITLE });

    beforeEach(() => {
      mockReplaces.mockReturnValue(true);
      mockAccountToAddTo.mockReturnValue(account);
    });

    it('adds the wallet to the account shown and goes on', async () => {
      await renderStep();
      expect(choice()).toHaveTextContent('j***@example.com');
      expect(mockIsAddressKnown.mock.calls).toEqual([[keys]]);
      expect(mockConnect).not.toHaveBeenCalled();
      expect(mockAddToAccount).not.toHaveBeenCalled();

      await click(ACCOUNT_CHOICE_ADD);
      expect(mockAddToAccount.mock.calls).toEqual([[keys, account]]);
      expect(mockConnect).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledTimes(1);
    });

    it('opens a separate account only when the customer chooses it', async () => {
      await renderStep();
      await click(ACCOUNT_CHOICE_SEPARATE);
      expect(mockConnect.mock.calls).toEqual([[keys, true]]);
      expect(mockAddToAccount).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledTimes(1);
    });

    it('signs nothing in after Cancel', async () => {
      await renderStep();
      await click('Cancel');
      expect(choice()).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();
      expect(mockAddToAccount).not.toHaveBeenCalled();
    });

    it('asks as before for a wallet DFX knows', async () => {
      mockIsAddressKnown.mockResolvedValue(true);
      await renderStep();
      expect(choice()).not.toBeInTheDocument();
      await click('Continue');
      expect(mockConnect.mock.calls).toEqual([[keys, true]]);
    });

    it('stays with the failure when DFX cannot say whether it knows the wallet', async () => {
      mockIsAddressKnown.mockRejectedValueOnce(new Error('down'));
      await renderStep();
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(mockConnect).not.toHaveBeenCalled();

      await click('Try again');
      expect(choice()).toBeInTheDocument();
    });

    it('asks nothing after the screen went', async () => {
      let answer: (known: boolean) => void = () => undefined;
      mockIsAddressKnown.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
      const gone = await renderStep();
      gone.unmount();
      await act(async () => answer(false));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('asks again as things stand now when the account did not take the wallet', async () => {
      mockAddToAccount.mockRejectedValueOnce(new DfxAddRefused('changed'));
      await renderStep();
      await click(ACCOUNT_CHOICE_ADD);
      expect(choice()).toHaveTextContent('changed');

      mockAddToAccount.mockRejectedValueOnce(new DfxAddRefused('not allowed'));
      mockAccountToAddTo.mockReturnValue(undefined);
      await click(ACCOUNT_CHOICE_ADD);
      expect(choice()).not.toBeInTheDocument();
      expect(screen.getByRole('dialog')).toHaveTextContent('not allowed');
      expect(mockConnect).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('says why and signs nothing in when no session is left to choose from', async () => {
      mockAddToAccount.mockImplementationOnce(async () => {
        mockReplaces.mockReturnValue(false);
        throw new DfxAddRefused('changed');
      });
      await renderStep();
      await click(ACCOUNT_CHOICE_ADD);
      expect(screen.getByRole('alert')).toHaveTextContent('changed');
      expect(mockConnect).not.toHaveBeenCalled();
    });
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
