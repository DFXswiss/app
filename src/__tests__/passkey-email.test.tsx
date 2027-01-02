// The e-mail steps of the wallet (wallet-api feature emailPasswordLogin): what the person types is checked here, every answer of
// wallet-api and the package gets its sentence. connect-passkey-email.test.tsx covers the steps inside the login screen.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

jest.mock('@dfx.swiss/wallet', () => ({
  PASSWORD_MIN_LENGTH: 10,
  // The package's address rule (normalizeEmail of DFXswiss/packages#356), as the installed release will have it.
  normalizeEmail: (email: unknown) => {
    const normalized = typeof email === 'string' ? email.normalize('NFC').trim().toLowerCase() : '';
    if (
      [...normalized].length > 254 ||
      /[\s\p{Cc}]/u.test(normalized) ||
      !/^[^@]+@[^@.]+(\.[^@.]+)+$/u.test(normalized)
    ) {
      throw Object.assign(new Error('Enter a valid e-mail address'), { code: 'invalid-email' });
    }
    return normalized;
  },
  checkNewPassword: (password: string) => {
    if (password.length < 10) throw Object.assign(new Error('weak'), { code: 'weak-password' });
  },
}));

// wallet-api's config (GET /v1/wallet/config), which names the features it offers.
const mockWalletConfig = jest.fn();
jest.mock('../components/home/wallet/wallet-client', () => ({
  createWalletClient: () => ({ walletConfig: () => mockWalletConfig() }),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { createRef, type RefObject } from 'react';
import PasskeyEmailStep, {
  lastEmailAccountOfTab,
  PASSKEY_EMAIL_FEATURE_OFF,
  PASSKEY_EMAIL_LOGIN_FAILED,
  PASSKEY_EMAIL_TAKEN,
  passkeyEmailErrorText,
  passkeyEmailRetryAfter,
  rememberEmailAccount,
  type PasskeyEmailStepProps,
} from '../components/home/wallet/passkey-email';
import {
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_RATE_LIMITED,
  PASSKEY_ERROR_UNREACHABLE,
} from '../components/home/wallet/passkey-error-text';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import { normalizePasskeyEmail, passkeyEmailError } from '../components/home/wallet/passkey-password';
import { PASSKEY_WALLET_NAME_REJECTED } from '../components/home/wallet/passkey-wallet-name';
import { FeatureFlags } from '../config/feature-flags';

const flags = { ...FeatureFlags };
const PASSWORD = 'correct horse battery';

function props(overrides: Partial<PasskeyEmailStepProps> = {}): PasskeyEmailStepProps {
  return {
    mode: 'login',
    busy: false,
    initialName: 'DFX Wallet 2026-12-15 10:00',
    rememberDays: 7,
    remember: true,
    onRememberChange: jest.fn(),
    onLogin: jest.fn(),
    onCreate: jest.fn(),
    onSwitch: jest.fn(),
    onBack: jest.fn(),
    ...overrides,
  };
}

function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function press(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

describe('passkey-email', () => {
  afterEach(() => {
    Object.assign(FeatureFlags, flags);
    rememberEmailAccount(undefined);
  });

  it('keeps the last e-mail account of the tab in memory only', () => {
    expect(lastEmailAccountOfTab()).toBeUndefined();
    rememberEmailAccount({ address: 'person@example.com' });
    expect(lastEmailAccountOfTab()).toEqual({ address: 'person@example.com' });
    rememberEmailAccount({});
    expect(lastEmailAccountOfTab()).toEqual({ address: undefined });
    rememberEmailAccount(undefined);
    expect(lastEmailAccountOfTab()).toBeUndefined();
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('person@example.com');
  });

  it('says how the payment ended that the lock stopped, beside the reason of the lock', () => {
    const notice = { key: 'You signed out of your wallet.' };
    const view = render(<PasskeyEmailStep {...props({ notice, endedPayment: 'It ended.' })} />);
    expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('You signed out of your wallet.');
    expect(screen.getByRole('alert')).toHaveTextContent('It ended.');
    view.rerender(<PasskeyEmailStep {...props({ notice })} />);
    expect(screen.queryByText('It ended.')).not.toBeInTheDocument();
  });

  describe('the address rule', () => {
    it.each([
      ['person@example.com', undefined],
      ['  person@example.com  ', undefined],
      ['person@example', 'Please enter a valid e-mail address.'],
      ['person example@example.com', 'Please enter a valid e-mail address.'],
      ['', 'Please enter a valid e-mail address.'],
      [`${'a'.repeat(250)}@b.ch`, 'Please enter a valid e-mail address.'],
    ])('%s', (address, error) => {
      expect(passkeyEmailError(address)).toBe(error);
    });

    it('trims the address', () => {
      expect(normalizePasskeyEmail('  person@example.com ')).toBe('person@example.com');
    });
  });

  describe('passkeyEmailRetryAfter', () => {
    it.each([
      [{ retryAfter: 90 }, 90],
      [{ body: { retryAfter: 30 } }, 30],
      [{ cause: { retryAfter: 600 } }, 600],
      [{ retryAfter: 0 }, undefined],
      [{ retryAfter: '60' }, undefined],
      [{ retryAfter: Number.POSITIVE_INFINITY }, undefined],
      [{ body: { body: { body: { retryAfter: 5 } } } }, undefined],
      [undefined, undefined],
      ['text', undefined],
    ])('%j: %s', (error, seconds) => {
      expect(passkeyEmailRetryAfter(error)).toBe(seconds);
    });
  });

  describe('passkeyEmailErrorText', () => {
    it.each([
      [{ statusCode: 401, code: 'EmailLoginFailed' }, { key: PASSKEY_EMAIL_LOGIN_FAILED }],
      [{ code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' }, { key: PASSKEY_EMAIL_LOGIN_FAILED }],
      [{ statusCode: 409, code: 'EmailTaken' }, { key: PASSKEY_EMAIL_TAKEN }],
      [{ statusCode: 400, code: 'EmailInvalid' }, { key: 'Please enter a valid e-mail address.' }],
      [{ code: 'invalid-email' }, { key: 'Please enter a valid e-mail address.' }],
      [
        { statusCode: 429, code: 'EmailLoginRateLimited', retryAfter: 61 },
        { key: 'Too many attempts. Please try again in {{minutes}} minutes.', values: { minutes: '2' } },
      ],
      [
        { statusCode: 429, code: 'EmailLoginRateLimited', retryAfter: 5 },
        { key: 'Too many attempts. Please try again in 1 minute.' },
      ],
      [
        { statusCode: 429, code: 'EmailLoginRateLimited', retryAfter: 60 },
        { key: 'Too many attempts. Please try again in 1 minute.' },
      ],
      [{ statusCode: 429, code: 'EmailLoginRateLimited' }, { key: PASSKEY_ERROR_RATE_LIMITED }],
      [{ statusCode: 403, code: 'WalletFeatureDisabled' }, { key: PASSKEY_EMAIL_FEATURE_OFF }],
      [{ code: 'invalid-wallet-name' }, { key: PASSKEY_WALLET_NAME_REJECTED }],
      [{ statusCode: 0 }, { key: PASSKEY_ERROR_UNREACHABLE }],
      [{ statusCode: 404 }, { key: PASSKEY_ERROR_UNREACHABLE }],
      [new Error('boom'), { key: PASSKEY_ERROR_FALLBACK }],
    ])('%j', (error, text) => {
      expect(passkeyEmailErrorText(error)).toEqual(text);
    });
  });

  describe('the login step', () => {
    it('checks what was typed before it signs in, then hands over the trimmed address', () => {
      const onLogin = jest.fn();
      render(<PasskeyEmailStep {...props({ onLogin })} />);
      expect(screen.getByRole('heading', { name: 'Log in with e-mail and password' })).toBeInTheDocument();
      expect(screen.getByLabelText('E-mail address')).toHaveFocus();
      expect(screen.getByLabelText('E-mail address')).toHaveAttribute('autocomplete', 'username');
      expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
      expect(screen.queryByLabelText('Wallet name')).not.toBeInTheDocument();
      press('Log in');
      expect(onLogin).not.toHaveBeenCalled();
      expect(screen.getByText('Please enter a valid e-mail address.')).toBeInTheDocument();
      expect(screen.getByText('Please enter the password.')).toBeInTheDocument();
      type('E-mail address', ' person@example.com ');
      type('Password', PASSWORD);
      fireEvent.keyDown(screen.getByLabelText('Password'), { key: 'Enter' });
      expect(onLogin).toHaveBeenCalledWith('person@example.com', PASSWORD);
    });

    it('starts on the password when the address is known and shows why it shows', () => {
      render(
        <PasskeyEmailStep
          {...props({
            initialAddress: 'person@example.com',
            notice: {
              key: 'Your wallet was locked after {{minutes}} minutes without activity.',
              values: { minutes: '15' },
            },
          })}
        />,
      );
      expect(screen.getByLabelText('Password')).toHaveFocus();
      expect(screen.getByLabelText('E-mail address')).toHaveValue('person@example.com');
      expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('locked after 15 minutes');
    });

    it('clears the password after a failure and keeps the address', () => {
      const view = render(<PasskeyEmailStep {...props({ initialAddress: 'person@example.com' })} />);
      type('Password', 'wrong password');
      view.rerender(
        <PasskeyEmailStep
          {...props({ initialAddress: 'person@example.com', error: { key: PASSKEY_EMAIL_LOGIN_FAILED } })}
        />,
      );
      expect(screen.getByLabelText('Password')).toHaveValue('');
      expect(screen.getByLabelText('E-mail address')).toHaveValue('person@example.com');
      expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_EMAIL_LOGIN_FAILED);
      expect(screen.queryByText('Please enter the password.')).not.toBeInTheDocument();
    });

    it('shows the busy line while the password is checked and takes no second submit', () => {
      const onLogin = jest.fn();
      render(<PasskeyEmailStep {...props({ busy: true, onLogin, error: { key: PASSKEY_EMAIL_LOGIN_FAILED } })} />);
      expect(screen.getByRole('status')).toHaveTextContent('Checking your password. This can take a few seconds…');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Log in' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Create a new wallet' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Use a passkey instead' })).toBeEnabled();
      expect(screen.getByLabelText('E-mail address')).toBeDisabled();
      expect(screen.getByLabelText('Keep the wallet unlocked on this device for 7 days.')).toBeDisabled();
      fireEvent.keyDown(screen.getByLabelText('Password'), { key: 'Enter' });
      expect(onLogin).not.toHaveBeenCalled();
    });

    it('goes to the create step with the address, back to the passkey, and passes the device choice on', () => {
      const onSwitch = jest.fn();
      const onBack = jest.fn();
      const onRememberChange = jest.fn();
      render(<PasskeyEmailStep {...props({ onSwitch, onBack, onRememberChange })} />);
      type('E-mail address', 'person@example.com ');
      press('Create a new wallet');
      expect(onSwitch).toHaveBeenCalledWith('person@example.com');
      press('Use a passkey instead');
      expect(onBack).toHaveBeenCalled();
      fireEvent.click(screen.getByLabelText('Keep the wallet unlocked on this device for 7 days.'));
      expect(onRememberChange).toHaveBeenCalledWith(false);
    });

    // Outside a wallet page (/login) the arrow of the app header is the way back: the step draws no second one, and the
    // passkey stays reachable as its last action, also while a step runs (it gives that step up).
    it('offers the passkey among its actions instead of at the top left outside a wallet page', () => {
      const onBack = jest.fn();
      render(<PasskeyEmailStep {...props({ busy: true, onBack, backAtTopLeft: false })} />);
      expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
      const toPasskey = screen.getAllByRole('button', { name: 'Use a passkey instead' });
      expect(toPasskey).toHaveLength(1);
      expect(toPasskey[0]).toBeEnabled();
      expect(screen.getByTestId('passkey-flow-actions')).toContainElement(toPasskey[0]);
      press('Use a passkey instead');
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('a key other than Enter does not submit', () => {
      const onLogin = jest.fn();
      render(<PasskeyEmailStep {...props({ onLogin, initialAddress: 'person@example.com' })} />);
      type('Password', PASSWORD);
      fireEvent.keyDown(screen.getByLabelText('Password'), { key: 'a' });
      expect(onLogin).not.toHaveBeenCalled();
    });
  });

  describe('the create step', () => {
    it('checks the password rule, the repeat and the wallet name, then creates with the trimmed name', () => {
      const onCreate = jest.fn();
      render(<PasskeyEmailStep {...props({ mode: 'create', onCreate })} />);
      expect(screen.getByRole('heading', { name: 'Create a wallet with e-mail and password' })).toBeInTheDocument();
      expect(screen.getByText(/Nobody can reset a lost password/)).toBeInTheDocument();
      expect(screen.getByText('At least 10 characters.')).toBeInTheDocument();
      expect(screen.getByLabelText('Wallet name')).toHaveValue('DFX Wallet 2026-12-15 10:00');
      expect(screen.getByTestId('passkey-email-card')).toHaveTextContent('DFX Wallet 2026-12-15 10:00');
      type('E-mail address', 'person@example.com');
      type('Password', 'short');
      press('Create wallet');
      expect(screen.getByText('The password needs at least 10 characters.')).toBeInTheDocument();
      // The repeat is judged only once the password itself is good.
      expect(screen.queryByText('The passwords do not match.')).not.toBeInTheDocument();
      type('Password', PASSWORD);
      type('Confirm password', 'another password');
      press('Create wallet');
      expect(screen.getByText('The passwords do not match.')).toBeInTheDocument();
      type('Confirm password', PASSWORD);
      type('Wallet name', '   ');
      press('Create wallet');
      expect(screen.getByText('Please enter a wallet name.')).toBeInTheDocument();
      expect(screen.getByLabelText('Wallet name')).toHaveAttribute('aria-invalid', 'true');
      expect(onCreate).not.toHaveBeenCalled();
      type('Wallet name', '  Savings  ');
      fireEvent.keyDown(screen.getByLabelText('Wallet name'), { key: 'Enter' });
      expect(onCreate).toHaveBeenCalledWith('person@example.com', PASSWORD, 'Savings');
    });

    it('a key other than Enter in the name field does not create', () => {
      const onCreate = jest.fn();
      render(<PasskeyEmailStep {...props({ mode: 'create', onCreate })} />);
      fireEvent.keyDown(screen.getByLabelText('Wallet name'), { key: 'x' });
      expect(onCreate).not.toHaveBeenCalled();
    });

    it('keeps the password after a refusal and shows it', async () => {
      const view = render(<PasskeyEmailStep {...props({ mode: 'create' })} />);
      type('Password', PASSWORD);
      await act(async () => {
        view.rerender(<PasskeyEmailStep {...props({ mode: 'create', error: { key: PASSKEY_EMAIL_TAKEN } })} />);
      });
      expect(screen.getByLabelText('Password')).toHaveValue(PASSWORD);
      expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_EMAIL_TAKEN);
    });

    it('shows its busy line and goes to the login step', () => {
      const onSwitch = jest.fn();
      const view = render(<PasskeyEmailStep {...props({ mode: 'create', busy: true, onSwitch })} />);
      expect(screen.getByRole('status')).toHaveTextContent('Securing your wallet. This can take a few seconds…');
      expect(screen.getByLabelText('Wallet name')).toBeDisabled();
      view.rerender(<PasskeyEmailStep {...props({ mode: 'create', onSwitch, initialAddress: 'a@b.ch' })} />);
      press('I already have a wallet with this e-mail address');
      expect(onSwitch).toHaveBeenCalledWith('');
    });
  });

  describe('the glass design', () => {
    const step = (overrides: Partial<PasskeyEmailStepProps> = {}) => (
      <GlassDesignContext.Provider value={createRef<Set<string>>() as RefObject<Set<string>>}>
        <PasskeyEmailStep {...props(overrides)} />
      </GlassDesignContext.Provider>
    );

    it('logs in on a sheet with the fields in one card, and closing it leads back', () => {
      const onLogin = jest.fn();
      const onBack = jest.fn();
      const onRememberChange = jest.fn();
      render(step({ onLogin, onBack, onRememberChange }));
      const sheet = screen.getByRole('dialog', { name: 'Log in with e-mail and password' });
      const card = sheet.querySelector('.passkey-step-card');
      expect(card).toContainElement(screen.getByLabelText('E-mail address'));
      expect(card).toContainElement(screen.getByLabelText('Password'));
      expect(
        screen.queryByText('Open your wallet with the e-mail address and the password you chose for it.'),
      ).toBeNull();
      fireEvent.click(screen.getByLabelText('Keep unlocked for 7 days'));
      expect(onRememberChange).toHaveBeenCalledWith(false);
      type('E-mail address', 'person@example.com');
      type('Password', PASSWORD);
      press('Log in');
      expect(onLogin).toHaveBeenCalledWith('person@example.com', PASSWORD);
      press('Close');
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('shows on the sheet why it opened, what runs and what failed', () => {
      const notice = { key: 'Your wallet was locked.' };
      const view = render(step({ notice, busy: true }));
      expect(screen.getByTestId('passkey-login-notice')).toHaveTextContent('Your wallet was locked.');
      expect(screen.getByRole('status')).toHaveTextContent('Checking your password. This can take a few seconds…');
      expect(screen.getByLabelText('Keep unlocked for 7 days')).toBeDisabled();
      view.rerender(step({ error: { key: PASSKEY_EMAIL_LOGIN_FAILED } }));
      expect(screen.getByRole('alert')).toHaveTextContent(PASSKEY_EMAIL_LOGIN_FAILED);
    });

    it('creates on the page, with the short line for the device', () => {
      render(step({ mode: 'create' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByRole('heading', { name: 'Create a wallet with e-mail and password' })).toBeInTheDocument();
      expect(screen.getByText(/Nobody can reset a lost password/)).toBeInTheDocument();
      expect(screen.getByLabelText('Keep unlocked for 7 days')).toBeChecked();
    });
  });
});
