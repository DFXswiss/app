// Component-level: TfaScreen tries handleMergedError first in every catch, and keeps existing
// error handling when it returns false.

const mockKycSetup2fa = jest.fn();
const mockKycVerify2fa = jest.fn();
const mockAuthSetup2fa = jest.fn();
const mockAuthVerify2fa = jest.fn();
const mockGoBack = jest.fn();
const mockHandleMergedError = jest.fn(() => false);
const mockCopy = jest.fn();
let mockTokenValidator: ((value: string) => true | string) | undefined;

let mockSearch = '?code=SLAVE_CODE';
let mockFormData: { token: string } = { token: '123456' };
let mockState: { sessionMode?: boolean; level?: string } | undefined;
let mockUser: { kyc: { hash: string } } | undefined;

jest.mock('@dfx.swiss/react', () => ({
  useKyc: () => ({ setup2fa: mockKycSetup2fa, verify2fa: mockKycVerify2fa }),
  useAuth: () => ({ setup2fa: mockAuthSetup2fa, verify2fa: mockAuthVerify2fa }),
  useUserContext: () => ({ user: mockUser }),
  TfaLevel: { BASIC: 'Basic', STRICT: 'Strict' },
  TfaType: { APP: 'App', MAIL: 'Mail' },
  Utils: { createRules: () => ({}) },
  Validations: {
    Required: undefined,
    Custom: (validator: (value: string) => true | string) => {
      mockTokenValidator = validator;
      return undefined;
    },
  },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  CopyButton: ({ onCopy }: any) => (
    <button type="button" onClick={onCopy}>
      Copy
    </button>
  ),
  Form: ({ children }: any) => <div>{children}</div>,
  SpinnerSize: { LG: 'lg' },
  StyledButton: ({ label, onClick, type, disabled }: any) => (
    <button type={type || 'button'} onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
  StyledButtonWidth: { MIN: 'min', FULL: 'full' },
  StyledInput: ({ forceError, forceErrorMessage }: any) =>
    forceError ? <div data-testid="token-error">{forceErrorMessage}</div> : null,
  StyledLoadingSpinner: () => <div role="progressbar" />,
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ search: mockSearch, state: mockState }),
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
  useClipboard: () => ({ copy: mockCopy }),
}));

jest.mock('src/hooks/guard.hook', () => ({
  useUserGuard: jest.fn(),
}));

jest.mock('src/hooks/layout-config.hook', () => ({
  useLayoutOptions: () => undefined,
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

import { act, render, screen, waitFor } from '@testing-library/react';
import TfaScreen from 'src/screens/tfa.screen';
import { AccountErrorCode } from 'src/util/account-error-code';

describe('TfaScreen handleMergedError', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleMergedError.mockReturnValue(false);
    mockSearch = '?code=SLAVE_CODE';
    mockFormData = { token: '123456' };
    mockState = undefined;
    mockUser = undefined;
    mockKycSetup2fa.mockResolvedValue({ type: 'Mail', secret: '', uri: '' });
    mockKycVerify2fa.mockResolvedValue(undefined);
    mockAuthSetup2fa.mockResolvedValue({ type: 'Mail', secret: '', uri: '' });
    mockAuthVerify2fa.mockResolvedValue(undefined);
  });

  it('setup2fa/load catch: handleMergedError true skips setError', async () => {
    const error = { statusCode: 401, switchToCode: 'MASTER', message: 'unauthorized' };
    mockKycSetup2fa.mockRejectedValue(error);
    mockHandleMergedError.mockReturnValue(true);

    render(<TfaScreen />);

    await waitFor(() => {
      expect(mockHandleMergedError).toHaveBeenCalledWith(error);
    });
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('setup2fa/load catch: handleMergedError false keeps setError', async () => {
    const error = { statusCode: 401, switchToCode: 'MASTER', message: 'unauthorized' };
    mockKycSetup2fa.mockRejectedValue(error);

    render(<TfaScreen />);

    expect(await screen.findByTestId('error-hint')).toBeInTheDocument();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('unauthorized');
    expect(mockHandleMergedError).toHaveBeenCalledWith(error);
  });

  it('setup2fa/load catch: the code TFA_ALREADY_SET_UP does not set error', async () => {
    const error = { statusCode: 409, code: AccountErrorCode.TFA_ALREADY_SET_UP, message: '2FA already set up' };
    mockKycSetup2fa.mockRejectedValue(error);

    render(<TfaScreen />);

    await waitFor(() => {
      expect(mockHandleMergedError).toHaveBeenCalledWith(error);
    });
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('setup2fa/load catch: the code TFA_ALREADY_SET_UP does not set error whatever the message says', async () => {
    mockKycSetup2fa.mockRejectedValue({ statusCode: 409, code: AccountErrorCode.TFA_ALREADY_SET_UP, message: 'x' });

    render(<TfaScreen />);

    await waitFor(() => expect(mockKycSetup2fa).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('setup2fa/load catch: the "2FA already set up" message without its code sets error', async () => {
    mockKycSetup2fa.mockRejectedValue({ statusCode: 409, message: '2FA already set up' });

    render(<TfaScreen />);

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('2FA already set up');
  });

  it('setup2fa/load catch: does not call handleMergedError for a response that arrives after unmount', async () => {
    const error = { statusCode: 401, switchToCode: 'MASTER', message: 'unauthorized' };
    let rejectSetup2fa: (e: unknown) => void = () => undefined;
    mockKycSetup2fa.mockReturnValue(
      new Promise((_, reject) => {
        rejectSetup2fa = reject;
      }),
    );

    const { unmount } = render(<TfaScreen />);
    unmount();

    await act(async () => {
      rejectSetup2fa(error);
      await Promise.resolve();
    });

    expect(mockHandleMergedError).not.toHaveBeenCalled();
  });

  it('setup2fa/load catch: a re-run after kycCode changes does not un-cancel a still-pending prior run', async () => {
    const error = { statusCode: 401, switchToCode: 'MASTER', message: 'unauthorized' };
    let rejectFirstSetup2fa: (e: unknown) => void = () => undefined;
    mockKycSetup2fa.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectFirstSetup2fa = reject;
        }),
    );
    mockKycSetup2fa.mockResolvedValue({ type: 'Mail', secret: '', uri: '' });

    const { rerender } = render(<TfaScreen />);

    mockSearch = '?code=OTHER_MASTER_CODE';
    rerender(<TfaScreen />);

    await act(async () => {
      rejectFirstSetup2fa(error);
      await Promise.resolve();
    });

    expect(mockHandleMergedError).not.toHaveBeenCalled();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
  });

  it('setup2fa/load then: a stale resolve after a re-run does not overwrite the newer setup info', async () => {
    let resolveFirstSetup2fa: (info: unknown) => void = () => undefined;
    mockKycSetup2fa.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstSetup2fa = resolve;
        }),
    );
    mockKycSetup2fa.mockResolvedValueOnce({ type: 'App', secret: 'SECOND_SECRET', uri: 'otpauth://second' });

    const { rerender } = render(<TfaScreen />);

    mockSearch = '?code=OTHER_MASTER_CODE';
    rerender(<TfaScreen />);

    await screen.findByText('SECOND_SECRET');

    await act(async () => {
      resolveFirstSetup2fa({ type: 'App', secret: 'STALE_SECRET', uri: 'otpauth://stale' });
      await Promise.resolve();
    });

    expect(screen.queryByText('STALE_SECRET')).not.toBeInTheDocument();
    expect(screen.getByText('SECOND_SECRET')).toBeInTheDocument();
  });

  it('verify2fa/onSubmit catch: handleMergedError true skips setError', async () => {
    mockKycSetup2fa.mockResolvedValue({ type: 'Mail', secret: '', uri: '' });
    const error = { statusCode: 401, switchToCode: 'MASTER', message: 'unauthorized' };
    mockKycVerify2fa.mockRejectedValue(error);
    mockHandleMergedError.mockReturnValue(true);
    mockFormData = { token: '123456' };

    render(<TfaScreen />);
    const next = await screen.findByRole('button', { name: 'Next' });

    await act(async () => {
      next.click();
    });

    await waitFor(() => {
      expect(mockHandleMergedError).toHaveBeenCalledWith(error);
    });
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(screen.queryByText('Invalid or expired code')).not.toBeInTheDocument();
  });

  it('verify2fa/onSubmit catch: handleMergedError false keeps setError for non-403', async () => {
    mockKycSetup2fa.mockResolvedValue({ type: 'Mail', secret: '', uri: '' });
    const error = { statusCode: 500, switchToCode: 'MASTER', message: 'unauthorized' };
    mockKycVerify2fa.mockRejectedValue(error);
    mockFormData = { token: '123456' };

    render(<TfaScreen />);
    const next = await screen.findByRole('button', { name: 'Next' });

    await act(async () => {
      next.click();
    });

    expect(await screen.findByTestId('error-hint')).toBeInTheDocument();
    expect(mockHandleMergedError).toHaveBeenCalledWith(error);
  });

  it('verify2fa/onSubmit catch: handleMergedError false with statusCode 403 marks the token invalid instead of setting error', async () => {
    mockKycSetup2fa.mockResolvedValue({ type: 'Mail', secret: '', uri: '' });
    const error = { statusCode: 403, switchToCode: 'MASTER', message: 'unauthorized' };
    mockKycVerify2fa.mockRejectedValue(error);
    mockFormData = { token: '123456' };

    render(<TfaScreen />);
    const next = await screen.findByRole('button', { name: 'Next' });

    await act(async () => {
      next.click();
    });

    expect(await screen.findByTestId('token-error')).toHaveTextContent('Invalid or expired code');
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    expect(mockHandleMergedError).toHaveBeenCalledWith(error);
  });

  it('verify2fa/onSubmit then: goes back after a verified token', async () => {
    render(<TfaScreen />);
    const next = await screen.findByRole('button', { name: 'Next' });

    await act(async () => {
      next.click();
    });

    await waitFor(() => expect(mockGoBack).toHaveBeenCalledTimes(1));
    expect(mockKycVerify2fa).toHaveBeenCalledWith('SLAVE_CODE', '123456');
  });

  it('accepts only a six-digit token', async () => {
    render(<TfaScreen />);
    await screen.findByRole('button', { name: 'Next' });

    expect(mockTokenValidator?.('123456')).toBe(true);
    expect(mockTokenValidator?.('12345')).toBe('pattern');
    expect(mockTokenValidator?.(undefined as unknown as string)).toBe('pattern');
  });

  it('copies the app secret', async () => {
    mockKycSetup2fa.mockResolvedValue({ type: 'App', secret: 'APP_SECRET', uri: 'otpauth://app' });

    render(<TfaScreen />);
    const copy = await screen.findByRole('button', { name: 'Copy' });

    await act(async () => {
      copy.click();
    });

    expect(mockCopy).toHaveBeenCalledWith('APP_SECRET');
  });

  it('uses the session endpoints with the level of the navigation state', async () => {
    mockState = { sessionMode: true, level: 'Strict' };
    mockAuthSetup2fa.mockResolvedValue({ type: 'App', secret: 'S', uri: 'otpauth://s' });

    render(<TfaScreen />);
    const next = await screen.findByRole('button', { name: 'Next' });
    expect(screen.getByText('Enter the 6-digit dynamic code from your authenticator app')).toBeInTheDocument();

    await act(async () => {
      next.click();
    });

    expect(mockAuthSetup2fa).toHaveBeenCalledWith('Strict');
    expect(mockAuthVerify2fa).toHaveBeenCalledWith('123456');
    expect(mockKycSetup2fa).not.toHaveBeenCalled();
    expect(mockKycVerify2fa).not.toHaveBeenCalled();
  });

  it("falls back to the signed-in user's KYC hash without a code in the URL", async () => {
    mockSearch = '';
    mockUser = { kyc: { hash: 'USER_HASH' } };

    render(<TfaScreen />);
    await screen.findByRole('button', { name: 'Next' });

    expect(mockKycSetup2fa).toHaveBeenCalledWith('USER_HASH', undefined);
  });

  it('starts no setup without any KYC code', async () => {
    mockSearch = '';

    render(<TfaScreen />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockKycSetup2fa).not.toHaveBeenCalled();
    expect(mockAuthSetup2fa).not.toHaveBeenCalled();
  });

  it.each([
    ['setup', () => mockKycSetup2fa.mockRejectedValue({ statusCode: 500 })],
    ['verify', () => mockKycVerify2fa.mockRejectedValue({ statusCode: 500 })],
  ])('shows Unknown error for a %s failure without a message', async (step, arrange) => {
    arrange();

    render(<TfaScreen />);
    if (step === 'verify') {
      const next = await screen.findByRole('button', { name: 'Next' });
      await act(async () => {
        next.click();
      });
    }

    expect(await screen.findByTestId('error-hint')).toHaveTextContent('Unknown error');
  });
});
