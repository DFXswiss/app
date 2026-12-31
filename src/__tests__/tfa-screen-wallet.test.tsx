// The two-factor step inside the passkey wallet's KYC page (TfaScreen in its wallet mode, framed by kyc.screen.tsx):
// the code of the flow, no app layout or sign-in guard, the flow continues after a verified mail code.

const mockKycSetup2fa = jest.fn();
const mockKycVerify2fa = jest.fn();
const mockAuthSetup2fa = jest.fn();
const mockAuthVerify2fa = jest.fn();
const mockGoBack = jest.fn();
const mockHandleMergedError = jest.fn(() => false);
const mockGuard = jest.fn();
const mockLayout = jest.fn();

let mockSearch = '?code=SLAVE_CODE';
let mockFormData: { token: string } = { token: '123456' };

jest.mock('@dfx.swiss/react', () => ({
  useKyc: () => ({ setup2fa: mockKycSetup2fa, verify2fa: mockKycVerify2fa }),
  useAuth: () => ({ setup2fa: mockAuthSetup2fa, verify2fa: mockAuthVerify2fa }),
  useUserContext: () => ({ user: undefined }),
  TfaLevel: { BASIC: 'Basic', STRICT: 'Strict' },
  TfaType: { APP: 'App', MAIL: 'Mail' },
  Utils: { createRules: () => ({}) },
  Validations: { Required: undefined, Custom: () => undefined },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  CopyButton: () => null,
  Form: ({ children }: any) => <div>{children}</div>,
  SpinnerSize: { LG: 'lg' },
  StyledButton: ({ label, onClick, type, disabled }: any) => (
    <button type={type || 'button'} onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
  StyledButtonWidth: { MIN: 'min', FULL: 'full' },
  StyledInput: ({ forceError, forceErrorMessage, placeholder }: any) => (
    <>
      <input placeholder={placeholder} />
      {forceError && <div data-testid="token-error">{forceErrorMessage}</div>}
    </>
  ),
  StyledLoadingSpinner: () => <div role="progressbar" />,
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ search: mockSearch, state: undefined }),
}));

jest.mock('react-qr-code', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('src/util/app-store-badges', () => ({
  BadgeType: { PLAY_STORE: 'play', APP_STORE: 'app' },
}));

jest.mock('src/components/app-store-badge', () => ({
  AppStoreBadge: () => null,
}));

jest.mock('src/components/error-hint', () => ({
  ErrorHint: ({ message }: { message: string }) => <div data-testid="error-hint">{message}</div>,
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_ns: string, key: string) => key,
    translateError: (key: string) => key,
  }),
}));

jest.mock('src/hooks/clipboard.hook', () => ({
  useClipboard: () => ({ copy: jest.fn() }),
}));

jest.mock('src/hooks/guard.hook', () => ({
  useUserGuard: (...args: unknown[]) => mockGuard(...args),
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: (...args: unknown[]) => mockLayout(...args),
}));

jest.mock('src/hooks/merged-account.hook', () => ({
  useMergedAccount: () => ({ handleMergedError: mockHandleMergedError }),
}));

jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ goBack: mockGoBack }),
}));

jest.mock('react-hook-form', () => ({
  useForm: () => ({
    control: {},
    handleSubmit: (fn: any) => () => fn(mockFormData),
    formState: { isValid: true, errors: {} },
  }),
}));

import { act, render, screen } from '@testing-library/react';
import { GlassDesignContext } from 'src/components/home/wallet/passkey-glass/context';
import TfaScreen from 'src/screens/tfa.screen';
import { WALLET_TFA_APP_HINT } from 'src/screens/tfa.screen';
import { AccountErrorCode } from 'src/util/account-error-code';

const mockOnDone = jest.fn();
const wallet = { kycCode: 'WALLET_CODE', onDone: mockOnDone };

describe('TfaScreen in the wallet', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleMergedError.mockReturnValue(false);
    mockSearch = '?code=OTHER_CODE';
    mockFormData = { token: '123456' };
    mockKycSetup2fa.mockResolvedValue({ type: 'Mail' });
    mockKycVerify2fa.mockResolvedValue(undefined);
  });

  it('asks for the mail code of the flow account, without an app layout or a sign-in guard of the app', async () => {
    render(<TfaScreen wallet={wallet} />);

    expect(await screen.findByText('We have emailed you a 6-digit code. Please enter it here.')).toBeInTheDocument();
    expect(mockKycSetup2fa).toHaveBeenCalledWith('WALLET_CODE', undefined);
    expect(mockKycSetup2fa).not.toHaveBeenCalledWith('OTHER_CODE', expect.anything());
    expect(mockAuthSetup2fa).not.toHaveBeenCalled();
    expect(mockGuard).toHaveBeenCalledWith('/login', false);
    expect(mockLayout).toHaveBeenCalled();
    for (const call of mockLayout.mock.calls) expect(call[1]).toBe(false);
  });

  it('hands a verified code back to the flow instead of going back in the browser', async () => {
    render(<TfaScreen wallet={wallet} />);
    await screen.findByText('Next');

    await act(async () => screen.getByText('Next').click());

    expect(mockKycVerify2fa).toHaveBeenCalledWith('WALLET_CODE', '123456');
    expect(mockOnDone).toHaveBeenCalledTimes(1);
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('hands nothing back when the verification ends after Back closed the screen', async () => {
    let verified: () => void = () => undefined;
    mockKycVerify2fa.mockReturnValue(new Promise<void>((resolve) => (verified = resolve)));
    const view = render(<TfaScreen wallet={wallet} />);
    await screen.findByText('Next');

    await act(async () => screen.getByText('Next').click());
    view.unmount();
    await act(async () => verified());

    expect(mockKycVerify2fa).toHaveBeenCalledWith('WALLET_CODE', '123456');
    expect(mockOnDone).not.toHaveBeenCalled();
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('marks a wrong code and stays', async () => {
    mockKycVerify2fa.mockRejectedValue({ statusCode: 403, message: 'Invalid' });
    render(<TfaScreen wallet={wallet} />);
    await screen.findByText('Next');

    await act(async () => screen.getByText('Next').click());

    expect(await screen.findByTestId('token-error')).toHaveTextContent('Invalid or expired code');
    expect(mockOnDone).not.toHaveBeenCalled();
  });

  it('never hands a merged account over to the app page of its master code', async () => {
    const error = { statusCode: 401, switchToCode: 'MASTER', message: 'unauthorized' };
    mockKycSetup2fa.mockRejectedValue(error);
    render(<TfaScreen wallet={wallet} />);

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('unauthorized');
    expect(mockHandleMergedError).not.toHaveBeenCalled();
  });

  it.each([
    [
      'an authenticator app to set up',
      () => mockKycSetup2fa.mockResolvedValue({ type: 'App', secret: 'S', uri: 'otpauth://x' }),
    ],
    [
      'an authenticator app already set up',
      () =>
        mockKycSetup2fa.mockRejectedValue({
          statusCode: 409,
          code: AccountErrorCode.TFA_ALREADY_SET_UP,
          message: '2FA already set up',
        }),
    ],
  ])('shows a hint without a way out for %s', async (_label, answer) => {
    answer();
    render(<TfaScreen wallet={wallet} />);

    expect(await screen.findByTestId('wallet-tfa-app')).toHaveTextContent(WALLET_TFA_APP_HINT);
    expect(screen.queryByText('Next')).not.toBeInTheDocument();
  });

  it('names the code above the field in the glass design, and in the field without it', async () => {
    const view = render(<TfaScreen wallet={wallet} />);
    expect(await screen.findByPlaceholderText('Email code')).toBeInTheDocument();
    expect(screen.queryByLabelText('Email code')).not.toBeInTheDocument();
    view.unmount();

    const glass = { current: new Set<string>() };
    render(
      <GlassDesignContext.Provider value={glass}>
        <TfaScreen wallet={wallet} />
      </GlassDesignContext.Provider>,
    );
    expect(await screen.findByLabelText('Email code')).toHaveAttribute('placeholder', '000-000');
  });

  it('keeps the field of the app page also where the glass design is on', async () => {
    render(
      <GlassDesignContext.Provider value={{ current: new Set<string>() }}>
        <TfaScreen />
      </GlassDesignContext.Provider>,
    );
    expect(await screen.findByPlaceholderText('Email code')).toBeInTheDocument();
  });

  it('keeps the app page as before', async () => {
    render(<TfaScreen />);
    await screen.findByText('Next');

    expect(mockKycSetup2fa).toHaveBeenCalledWith('OTHER_CODE', undefined);
    expect(mockGuard).toHaveBeenCalledWith('/login', false);
    for (const call of mockLayout.mock.calls) expect(call[1]).toBe(true);
    await act(async () => screen.getByText('Next').click());
    expect(mockGoBack).toHaveBeenCalled();
  });
});
