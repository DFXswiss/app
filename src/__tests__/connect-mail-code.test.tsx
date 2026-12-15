const mockRequestMailLoginCode = jest.fn();
const mockSignInWithMail = jest.fn();
const mockSignInWithMailCode = jest.fn();
const mockSetSession = jest.fn();
const mockLogout = jest.fn();
const mockNavigate = jest.fn();
const mockIsWidget = jest.fn();
const mockUseLocation = jest.fn();
const mockUseAppParams = jest.fn();
const mockCall = jest.fn();
const mockInviteRedeemed = jest.fn();
let mockInviteKey: string | undefined;

jest.mock('@dfx.swiss/react', () => ({
  Utils: {
    createRules: (ruleMap: Record<string, Array<(value: string) => true | string>>) =>
      Object.fromEntries(
        Object.entries(ruleMap).map(([name, validators]) => [
          name,
          {
            validate: (value: string) => {
              let validationError: string | undefined;
              for (const validator of validators) {
                const result = validator(value);
                if (result !== true && validationError === undefined) validationError = result;
              }
              return validationError ?? true;
            },
          },
        ]),
      ),
  },
  Validations: {
    Required: (value: string) => (value?.trim() ? true : 'required'),
    Mail: (value: string) => (value?.includes('@') ? true : 'mail'),
    Custom: (validator: (value: string) => true | string) => validator,
  },
  useSessionContext: () => ({ logout: mockLogout }),
  useAuthContext: () => ({ session: undefined }),
  useApi: () => ({ call: mockCall }),
  useAuth: () => ({
    requestMailLoginCode: mockRequestMailLoginCode,
    signInWithMail: mockSignInWithMail,
    signInWithMailCode: mockSignInWithMailCode,
  }),
}));

jest.mock('@dfx.swiss/react-components', () => {
  const React = jest.requireActual('react');
  const { useController } = jest.requireActual('react-hook-form');
  const FormContext = React.createContext(undefined);

  return {
    Form: ({ children, control, rules, onSubmit }: any) => (
      <FormContext.Provider value={{ control, rules }}>
        <form data-testid="form" onSubmit={onSubmit}>
          {children}
        </form>
      </FormContext.Provider>
    ),
    StyledButton: ({ label, onClick, type, disabled, isLoading }: any) => (
      <button type={type || 'button'} onClick={onClick} disabled={disabled} data-loading={isLoading ? 'true' : 'false'}>
        {label}
      </button>
    ),
    StyledButtonColor: { STURDY_WHITE: 'sturdy-white' },
    StyledButtonWidth: { MIN: 'min' },
    StyledInput: ({ name, placeholder, forceErrorMessage, ...props }: any) => {
      const context = React.useContext(FormContext) as any;
      const { field } = useController({
        name,
        control: context.control,
        rules: context.rules?.[name],
      });
      return (
        <>
          {forceErrorMessage && <span>{forceErrorMessage}</span>}
          <input
            aria-label={placeholder}
            value={field.value ?? ''}
            onChange={field.onChange}
            onBlur={field.onBlur}
            type={props.type}
            autoComplete={props.autocomplete}
            disabled={props.disabled}
          />
        </>
      );
    },
    StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
  };
});

jest.mock('react-i18next', () => ({
  Trans: ({ children }: any) => <>{children}</>,
}));

jest.mock('../hooks/report-displayed-error.hook', () => ({
  useReportDisplayedError: () => undefined,
}));

jest.mock('react-router-dom', () => ({
  useLocation: () => mockUseLocation(),
}));

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({
    redirectPath: '/buy',
    isWidget: mockIsWidget(),
    widgetPersonalIban: undefined,
    inviteKeyForSignIn: () => Promise.resolve(mockInviteKey),
    inviteForSignIn: () => mockUseAppParams()?.invite,
    inviteRedeemed: mockInviteRedeemed,
  }),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, key: string) => key,
    translateError: (key: string) => key,
  }),
}));

jest.mock('../contexts/wallet.context', () => ({
  useWalletContext: () => ({ setSession: mockSetSession }),
}));

jest.mock('../hooks/app-params.hook', () => ({
  useAppParams: () => mockUseAppParams(),
}));

jest.mock('../hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import ConnectMailCode from '../components/home/wallet/connect-mail-code';

// Test-owned limits: the API allows 5 attempts per code and 10 minutes of validity.
const MAX_CODE_ATTEMPTS = 5;
const CODE_VALIDITY_MS = 10 * 60 * 1000;
import ConnectMail from '../components/home/wallet/connect-mail';
import { FeatureFlags } from '../config/feature-flags';
import type { WalletType } from '../contexts/wallet.context';

const INVITE_KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-Q';
const invitationSwitches = {
  walletInvitation: FeatureFlags.walletInvitation,
  walletPendingInvite: FeatureFlags.walletPendingInvite,
};

afterAll(() => {
  Object.assign(FeatureFlags, invitationSwitches);
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

describe('ConnectMailCode', () => {
  let now: number;
  let onResend: jest.Mock;
  let onSuccess: jest.Mock;
  let onBack: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    mockSignInWithMailCode.mockResolvedValue({ accessToken: 'access-token' });
    onResend = jest.fn().mockImplementation(() => Promise.resolve(now));
    onSuccess = jest.fn().mockResolvedValue(undefined);
    onBack = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function renderCode() {
    return render(
      <ConnectMailCode secret="secret" requestedAt={now} onResend={onResend} onSuccess={onSuccess} onBack={onBack} />,
    );
  }

  function enterCode(code = '123456'): void {
    const input = screen.getByLabelText('6-digit code');
    fireEvent.change(input, { target: { value: code } });
    fireEvent.blur(input);
  }

  async function submitCode(code = '123456'): Promise<void> {
    enterCode(code);
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form'));
    });
  }

  it('submits the trimmed code and forwards the access token', async () => {
    renderCode();
    await submitCode(' 123456 ');

    expect(mockSignInWithMailCode).toHaveBeenCalledWith('secret', '123456');
    expect(onSuccess).toHaveBeenCalledWith('access-token');
    expect(screen.getByRole('button', { name: 'Confirm' })).toHaveAttribute('data-loading', 'true');
  });

  it('does not submit a code that is not six digits', async () => {
    renderCode();
    await submitCode('12345');

    expect(mockSignInWithMailCode).not.toHaveBeenCalled();
  });

  it('does not submit an empty code', async () => {
    renderCode();
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form'));
    });

    expect(mockSignInWithMailCode).not.toHaveBeenCalled();
  });

  it('shows an invalid message after a 401 and accepts a retry', async () => {
    mockSignInWithMailCode.mockRejectedValueOnce({ statusCode: 401 });
    renderCode();

    await submitCode();
    expect(screen.getByText('The code is incorrect. Please check it and try again.')).toBeInTheDocument();
    expect(screen.getByLabelText('6-digit code')).toHaveValue('');

    await submitCode('654321');
    expect(mockSignInWithMailCode).toHaveBeenLastCalledWith('secret', '654321');
    expect(onSuccess).toHaveBeenCalledWith('access-token');
  });

  it('locks after five incorrect attempts', async () => {
    mockSignInWithMailCode.mockRejectedValue({ statusCode: 401 });
    renderCode();

    for (let attempt = 1; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
      await submitCode();
      await waitFor(() => expect(mockSignInWithMailCode).toHaveBeenCalledTimes(attempt));
    }
    expect(screen.getByText('The code is incorrect. Please check it and try again.')).toBeInTheDocument();
    expect(screen.getByLabelText('6-digit code')).toBeInTheDocument();

    await submitCode();
    await waitFor(() => expect(mockSignInWithMailCode).toHaveBeenCalledTimes(MAX_CODE_ATTEMPTS));

    expect(screen.getByText('Too many incorrect attempts. Please request a new code.')).toBeInTheDocument();
    expect(screen.queryByLabelText('6-digit code')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send new code' })).toBeInTheDocument();
  });

  it('still accepts a code one millisecond before the validity ends', async () => {
    renderCode();
    now += CODE_VALIDITY_MS - 1;

    await submitCode();

    expect(mockSignInWithMailCode).toHaveBeenCalledWith('secret', '123456');
  });

  it('expires before submit without calling the API', async () => {
    renderCode();
    now += CODE_VALIDITY_MS;

    await submitCode();

    expect(mockSignInWithMailCode).not.toHaveBeenCalled();
    expect(screen.getByText('This code has expired. Please request a new code.')).toBeInTheDocument();
    expect(screen.queryByLabelText('6-digit code')).not.toBeInTheDocument();
  });

  it('becomes expired when time elapses during a failed exchange', async () => {
    const exchange = deferred<{ accessToken: string }>();
    mockSignInWithMailCode.mockReturnValue(exchange.promise);
    renderCode();
    enterCode();
    fireEvent.submit(screen.getByTestId('form'));
    await waitFor(() => expect(mockSignInWithMailCode).toHaveBeenCalled());

    now += CODE_VALIDITY_MS;
    await act(async () => exchange.reject({ statusCode: 401 }));

    expect(screen.getByText('This code has expired. Please request a new code.')).toBeInTheDocument();
  });

  it('reports an expired code rather than a lockout when the last attempt fails after the validity', async () => {
    mockSignInWithMailCode.mockRejectedValue({ statusCode: 401 });
    renderCode();

    for (let attempt = 1; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
      await submitCode();
    }

    const exchange = deferred<{ accessToken: string }>();
    mockSignInWithMailCode.mockReturnValueOnce(exchange.promise);
    enterCode();
    fireEvent.submit(screen.getByTestId('form'));
    await waitFor(() => expect(mockSignInWithMailCode).toHaveBeenCalledTimes(MAX_CODE_ATTEMPTS));

    now += CODE_VALIDITY_MS;
    await act(async () => exchange.reject({ statusCode: 401 }));

    expect(screen.getByText('This code has expired. Please request a new code.')).toBeInTheDocument();
    expect(screen.queryByText('Too many incorrect attempts. Please request a new code.')).not.toBeInTheDocument();
  });

  it.each([
    [429, 'Too many attempts. Please wait a moment and try again.'],
    [500, 'Something went wrong. Please try again.'],
  ])('maps exchange error %s to a generic message without counting an attempt', async (statusCode, message) => {
    mockSignInWithMailCode.mockRejectedValue({ statusCode: 401 });
    renderCode();

    // Three incorrect attempts, then the failure under test, then a fourth incorrect attempt: had the failure been
    // counted, that last attempt would be the fifth and lock the code.
    for (let attempt = 1; attempt < MAX_CODE_ATTEMPTS - 1; attempt += 1) {
      await submitCode();
    }

    mockSignInWithMailCode.mockRejectedValueOnce({ statusCode });
    await submitCode();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByText('The code is incorrect. Please check it and try again.')).not.toBeInTheDocument();

    await submitCode();
    expect(screen.getByText('The code is incorrect. Please check it and try again.')).toBeInTheDocument();
    expect(screen.getByLabelText('6-digit code')).toBeInTheDocument();

    await submitCode();
    expect(screen.getByText('Too many incorrect attempts. Please request a new code.')).toBeInTheDocument();
  });

  it('resends, clears the current status and resets incorrect attempts', async () => {
    mockSignInWithMailCode.mockRejectedValue({ statusCode: 401 });
    renderCode();

    for (let attempt = 1; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
      await submitCode();
      await waitFor(() => expect(mockSignInWithMailCode).toHaveBeenCalledTimes(attempt));
    }

    now += CODE_VALIDITY_MS;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send new code' }));
    });

    expect(onResend).toHaveBeenCalled();
    expect(screen.getByText('We have sent you a new code.')).toBeInTheDocument();
    expect(screen.getByLabelText('6-digit code')).toHaveValue('');

    await submitCode();
    expect(screen.getByText('The code is incorrect. Please check it and try again.')).toBeInTheDocument();
  });

  it.each([
    [429, 'Too many attempts. Please wait a moment and try again.'],
    [500, 'Something went wrong. Please try again.'],
  ])('maps resend error %s and keeps the previous locked status', async (statusCode, message) => {
    mockSignInWithMailCode.mockRejectedValue({ statusCode: 401 });
    onResend.mockRejectedValue({ statusCode });
    renderCode();

    for (let attempt = 1; attempt <= MAX_CODE_ATTEMPTS; attempt += 1) {
      await submitCode();
      await waitFor(() => expect(mockSignInWithMailCode).toHaveBeenCalledTimes(attempt));
    }

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send new code' }));
    });

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByText('Too many incorrect attempts. Please request a new code.')).toBeInTheDocument();
    expect(screen.queryByLabelText('6-digit code')).not.toBeInTheDocument();
  });

  it('calls onBack', () => {
    renderCode();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('does not complete the login when the step is left before the exchange succeeds', async () => {
    const exchange = deferred<{ accessToken: string }>();
    mockSignInWithMailCode.mockReturnValue(exchange.promise);
    const { unmount } = renderCode();
    enterCode();
    fireEvent.submit(screen.getByTestId('form'));
    await waitFor(() => expect(mockSignInWithMailCode).toHaveBeenCalled());

    unmount();
    await act(async () => exchange.resolve({ accessToken: 'access-token' }));

    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('disables Back and Send new code while an exchange is pending', async () => {
    const exchange = deferred<{ accessToken: string }>();
    mockSignInWithMailCode.mockReturnValue(exchange.promise);
    renderCode();
    enterCode();
    fireEvent.submit(screen.getByTestId('form'));
    await waitFor(() => expect(mockSignInWithMailCode).toHaveBeenCalled());

    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send new code' })).toBeDisabled();

    await act(async () => exchange.reject({ statusCode: 401 }));

    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send new code' })).toBeEnabled();
  });

  it('disables Back, Confirm and Send new code while a resend is pending', async () => {
    const resend = deferred<number>();
    onResend.mockReturnValue(resend.promise);
    renderCode();
    enterCode();
    fireEvent.click(screen.getByRole('button', { name: 'Send new code' }));
    await waitFor(() => expect(onResend).toHaveBeenCalled());

    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send new code' })).toBeDisabled();

    await act(async () => resend.resolve(now));

    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send new code' })).toBeEnabled();
  });
});

describe('ConnectMail widget code login', () => {
  const originalPublicUrl = process.env.REACT_APP_PUBLIC_URL;
  const onLogin = jest.fn();
  const onCancel = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.REACT_APP_PUBLIC_URL;
    mockIsWidget.mockReturnValue(true);
    mockUseLocation.mockReturnValue({ search: '?user=user@example.com' });
    mockUseAppParams.mockReturnValue({ recommendationCode: 'REC1', wallet: 'Mail' });
    mockRequestMailLoginCode.mockResolvedValue({ secret: 'first-secret' });
    mockSignInWithMail.mockResolvedValue(undefined);
    mockSignInWithMailCode.mockResolvedValue({ accessToken: 'widget-token' });
    mockSetSession.mockResolvedValue(undefined);
    mockLogout.mockResolvedValue(undefined);
    mockInviteKey = undefined;
    FeatureFlags.walletInvitation = true;
    FeatureFlags.walletPendingInvite = true;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    if (originalPublicUrl === undefined) {
      delete process.env.REACT_APP_PUBLIC_URL;
    } else {
      process.env.REACT_APP_PUBLIC_URL = originalPublicUrl;
    }
  });

  function renderMail(isConnect = false) {
    return render(
      <ConnectMail
        rootRef={createRef<HTMLDivElement>()}
        wallet={'Mail' as WalletType}
        blockchain={undefined}
        isConnect={isConnect}
        onLogin={onLogin}
        onCancel={onCancel}
        onSwitch={jest.fn()}
      />,
    );
  }

  async function requestCode(): Promise<void> {
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form'));
    });
    await screen.findByLabelText('6-digit code');
  }

  it('requests a widget code and completes login through the wallet session', async () => {
    renderMail();
    await requestCode();

    expect(mockRequestMailLoginCode).toHaveBeenCalledWith('user@example.com', 'http://localhost/buy', 'REC1', 'Mail');
    expect(mockSignInWithMail).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form'));
    });

    expect(mockSignInWithMailCode).toHaveBeenCalledWith('first-secret', '123456');
    expect(mockLogout).toHaveBeenCalled();
    expect(mockSetSession).toHaveBeenCalledWith('widget-token');
    expect(mockLogout.mock.invocationCallOrder[0]).toBeLessThan(mockSetSession.mock.invocationCallOrder[0]);
    expect(onLogin).toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
    expect(onLogin.mock.invocationCallOrder[0]).toBeLessThan(onCancel.mock.invocationCallOrder[0]);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('keeps the current session when the code login connects an additional account', async () => {
    renderMail(true);
    await requestCode();

    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form'));
    });

    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockSetSession).toHaveBeenCalledWith('widget-token');
    expect(onLogin).toHaveBeenCalled();
  });

  it('uses the replacement secret after resend', async () => {
    mockRequestMailLoginCode
      .mockResolvedValueOnce({ secret: 'first-secret' })
      .mockResolvedValueOnce({ secret: 'second-secret' });
    renderMail();
    await requestCode();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send new code' }));
    });
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form'));
    });

    expect(mockRequestMailLoginCode).toHaveBeenLastCalledWith(
      'user@example.com',
      'http://localhost/buy',
      'REC1',
      'Mail',
    );
    expect(mockSignInWithMailCode).toHaveBeenCalledWith('second-secret', '123456');
  });

  it('counts the code validity from the moment the code was requested', async () => {
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const request = deferred<{ secret: string }>();
    mockRequestMailLoginCode.mockReturnValue(request.promise);
    renderMail();
    fireEvent.submit(screen.getByTestId('form'));
    await waitFor(() => expect(mockRequestMailLoginCode).toHaveBeenCalled());

    now += CODE_VALIDITY_MS;
    await act(async () => request.resolve({ secret: 'first-secret' }));
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form'));
    });

    expect(mockSignInWithMailCode).not.toHaveBeenCalled();
    expect(screen.getByText('This code has expired. Please request a new code.')).toBeInTheDocument();
  });

  it('counts the validity of a resent code from the moment it was requested', async () => {
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    renderMail();
    await requestCode();

    const resend = deferred<{ secret: string }>();
    mockRequestMailLoginCode.mockReturnValue(resend.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Send new code' }));
    await waitFor(() => expect(mockRequestMailLoginCode).toHaveBeenCalledTimes(2));

    now += CODE_VALIDITY_MS;
    await act(async () => resend.resolve({ secret: 'second-secret' }));
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
    await act(async () => {
      fireEvent.submit(screen.getByTestId('form'));
    });

    expect(mockSignInWithMailCode).not.toHaveBeenCalled();
    expect(screen.getByText('This code has expired. Please request a new code.')).toBeInTheDocument();
  });

  it('returns to the prefilled mail form and drops the current code step', async () => {
    renderMail();
    await requestCode();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.getByLabelText('example@mail.com')).toHaveValue('user@example.com');
    expect(screen.queryByLabelText('6-digit code')).not.toBeInTheDocument();
  });

  it.each([
    [429, 'Too many attempts. Please wait a moment and try again.'],
    [500, 'Something went wrong. Please try again.'],
  ])('maps initial request error %s without rendering server text', async (statusCode, message) => {
    mockRequestMailLoginCode.mockRejectedValue({ statusCode, message: 'server text' });
    renderMail();

    await act(async () => {
      fireEvent.submit(screen.getByTestId('form'));
    });

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText('server text')).not.toBeInTheDocument();
  });

  it('keeps the standalone mail-link flow unchanged', async () => {
    mockIsWidget.mockReturnValue(false);
    renderMail();

    await act(async () => {
      fireEvent.submit(screen.getByTestId('form'));
    });

    expect(mockSignInWithMail).toHaveBeenCalledWith('user@example.com', 'http://localhost/buy', 'REC1', 'Mail');
    expect(mockRequestMailLoginCode).not.toHaveBeenCalled();
    expect(
      await screen.findByText('We have sent an email with further instructions to the address provided.'),
    ).toBeInTheDocument();
  });

  // walletPendingInvite: the DFX API keeps the invite, and a mail sign-in sends its key (DFXswiss/backend#6886)
  describe('with the key of a pending invite', () => {
    beforeEach(() => {
      mockInviteKey = INVITE_KEY;
    });

    it('sends the key with the code request and deletes it once the code sign-in succeeded', async () => {
      mockCall.mockResolvedValue({ secret: 'key-secret' });
      renderMail();
      await requestCode();

      expect(mockRequestMailLoginCode).not.toHaveBeenCalled();
      expect(mockCall).toHaveBeenCalledWith({
        url: 'auth/mail',
        method: 'POST',
        data: {
          mail: 'user@example.com',
          redirectUri: 'http://localhost/buy',
          recommendationCode: 'REC1',
          wallet: 'Mail',
          withCode: true,
          inviteKey: INVITE_KEY,
        },
        token: false,
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Send new code' }));
      });
      expect(mockCall).toHaveBeenCalledTimes(2);
      expect(mockCall.mock.calls[1][0].data.inviteKey).toBe(INVITE_KEY);
      expect(mockInviteRedeemed).not.toHaveBeenCalled();

      fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
      await act(async () => {
        fireEvent.submit(screen.getByTestId('form'));
      });

      expect(mockSignInWithMailCode).toHaveBeenCalledWith('key-secret', '123456');
      expect(mockSetSession).toHaveBeenCalledWith('widget-token');
      expect(mockInviteRedeemed).toHaveBeenCalledWith(INVITE_KEY);
    });

    it('sends the key with the mail link and keeps it until the API reports the invite redeemed', async () => {
      mockIsWidget.mockReturnValue(false);
      mockCall.mockResolvedValue(undefined);
      renderMail();

      await act(async () => {
        fireEvent.submit(screen.getByTestId('form'));
      });

      expect(mockSignInWithMail).not.toHaveBeenCalled();
      expect(mockCall).toHaveBeenCalledWith({
        url: 'auth/mail',
        method: 'POST',
        data: {
          mail: 'user@example.com',
          redirectUri: 'http://localhost/buy',
          recommendationCode: 'REC1',
          wallet: 'Mail',
          inviteKey: INVITE_KEY,
        },
      });
      expect(
        await screen.findByText('We have sent an email with further instructions to the address provided.'),
      ).toBeInTheDocument();
      expect(mockInviteRedeemed).not.toHaveBeenCalled();
    });

    it('sends no key and deletes none while walletPendingInvite is off', async () => {
      FeatureFlags.walletPendingInvite = false;
      renderMail();
      await requestCode();

      expect(mockCall).not.toHaveBeenCalled();
      expect(mockRequestMailLoginCode).toHaveBeenCalledWith('user@example.com', 'http://localhost/buy', 'REC1', 'Mail');

      fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
      await act(async () => {
        fireEvent.submit(screen.getByTestId('form'));
      });

      expect(mockSetSession).toHaveBeenCalledWith('widget-token');
      expect(mockInviteRedeemed).not.toHaveBeenCalled();
    });
  });
});
