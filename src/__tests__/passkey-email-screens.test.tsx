// What the wallet screens show for an account of an e-mail address and a password (wallet-api feature emailPasswordLogin): the
// settings without the passkey entries, the password change confirmed by the current password (with the address asked
// for when the session holds none), the unlock step of a reopened e-mail account and the way from the welcome step.
const LANGUAGES = [{ id: 2, symbol: 'EN', name: 'English', foreignName: 'English' }];

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
    availableLanguages: LANGUAGES,
    language: LANGUAGES[0],
    changeLanguage: jest.fn(),
    locale: 'en-US',
  }),
}));

jest.mock('../hooks/navigation.hook', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: { prd: 'app.dfx.swiss', dev: 'dev-app.dfx.swiss', stg: 'stg-app.dfx.swiss', loc: 'localhost' },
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

import { act, fireEvent, render, screen } from '@testing-library/react';
import { createRef, type ReactNode, type RefObject } from 'react';
import { GlassDesignContext } from '../components/home/wallet/passkey-glass/context';
import PasskeyPassword, { PasskeyPasswordSheet } from '../components/home/wallet/passkey-password';
import PasskeySettingsSheet from '../components/home/wallet/passkey-settings-sheet';
import { FeatureFlags } from '../config/feature-flags';
import PasskeyWelcome from '../components/home/wallet/passkey-welcome';

const OLD = 'old password 1';
const NEW = 'new password 22';

function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function settings(emailAccount?: boolean) {
  const props = {
    busy: false,
    currency: 'CHF' as const,
    onCurrencyChange: jest.fn(),
    onWords: jest.fn(),
    onImports: jest.fn(),
    onPassword: jest.fn(),
    onRefresh: jest.fn(),
    onStatus: jest.fn(),
    onDiagnostics: jest.fn(),
    onAnotherPasskey: jest.fn(),
    onSignOut: jest.fn(),
    onRevoke: jest.fn(),
    onCancel: jest.fn(),
    onClose: jest.fn(),
    emailAccount,
  };
  render(<PasskeySettingsSheet {...props} />);
  return props;
}

function sheet(email?: { address?: string }) {
  const onChange = jest.fn().mockResolvedValue(undefined);
  render(
    <PasskeyPasswordSheet
      onChange={onChange}
      loadDeviceUntil={() => Promise.resolve(undefined)}
      onForgetDevice={() => Promise.resolve()}
      onClose={jest.fn()}
      accountId="account-1"
      email={email}
    />,
  );
  return onChange;
}

async function change(): Promise<void> {
  type('Current password', OLD);
  type('New password', NEW);
  type('Confirm password', NEW);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
  });
}

describe('the screens of an e-mail account', () => {
  describe('settings', () => {
    // The groups are open (switch walletSettingsGroups off) unless a test switches them on; the last test checks the
    // groups that open in place.
    const shippedGroups = FeatureFlags.walletSettingsGroups;
    beforeEach(() => {
      FeatureFlags.walletSettingsGroups = false;
    });
    afterAll(() => {
      FeatureFlags.walletSettingsGroups = shippedGroups;
    });

    it('show Change password and Sign out, and no passkey entry', () => {
      const props = settings(true);
      expect(screen.getByText('E-mail and password')).toBeInTheDocument();
      expect(screen.queryByText('Passkey on this device')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Check passkey status' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Use another passkey' })).not.toBeInTheDocument();
      expect(screen.queryByText('Danger zone')).not.toBeInTheDocument();
      expect(screen.queryByText('Block passkey')).not.toBeInTheDocument();
      expect(screen.getByText('Locks the wallet. Your e-mail address and password open it again.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
      expect(props.onPassword).toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
      expect(props.onSignOut).toHaveBeenCalled();
    });

    it('keep the passkey entries of every other account', () => {
      settings(false);
      expect(screen.getByText('Passkey on this device')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Check passkey status' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Use another passkey' })).toBeInTheDocument();
      expect(screen.getByText('Danger zone')).toBeInTheDocument();
      expect(screen.getByText('Locks the wallet. Your passkey opens it again.')).toBeInTheDocument();
    });

    it('show no passkey entry in the groups that open in place either', () => {
      FeatureFlags.walletSettingsGroups = true;
      const props = settings(true);
      fireEvent.click(screen.getByRole('button', { name: 'Security' }));
      fireEvent.click(screen.getByRole('button', { name: 'Help' }));
      expect(screen.getByRole('button', { name: 'Reload data' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Check passkey status' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Use another passkey' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Danger zone' })).not.toBeInTheDocument();
      expect(screen.queryByText('Block passkey')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
      expect(props.onPassword).toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
      expect(props.onSignOut).toHaveBeenCalled();
    });
  });

  describe('the password change', () => {
    it('is confirmed by the current password and saves under the address as username', async () => {
      const onChange = sheet({ address: 'person@example.com' });
      expect(screen.getByText('Your current password confirms the change.')).toBeInTheDocument();
      expect(
        screen.queryByText('Your browser then asks for your passkey to confirm the change.'),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('passkey-password-username')).toHaveValue('person@example.com');
      expect(screen.queryByLabelText('E-mail address')).not.toBeInTheDocument();
      await change();
      expect(onChange).toHaveBeenCalledWith(OLD, NEW, 'person@example.com');
      expect(screen.getByRole('status')).toHaveTextContent('The password was changed.');
    });

    it('asks for the address when the session holds none, and refuses one of the wrong shape', async () => {
      const onChange = sheet({});
      expect(screen.queryByTestId('passkey-password-username')).not.toBeInTheDocument();
      const address = screen.getByLabelText('E-mail address');
      expect(address).toHaveAttribute('type', 'email');
      expect(address).toHaveAttribute('autocomplete', 'username');
      type('E-mail address', 'not an address');
      fireEvent.keyDown(address, { key: 'Enter' });
      expect(screen.getByText('Please enter a valid e-mail address.')).toBeInTheDocument();
      await change();
      expect(onChange).not.toHaveBeenCalled();
      type('E-mail address', ' person@example.com ');
      type('Current password', OLD);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
      });
      expect(onChange).toHaveBeenCalledWith(OLD, NEW, 'person@example.com');
    });

    it('stays the passkey change of a password wallet', async () => {
      const onChange = sheet(undefined);
      expect(screen.getByText('Your browser then asks for your passkey to confirm the change.')).toBeInTheDocument();
      expect(screen.getByTestId('passkey-password-username')).toHaveValue('DFX Wallet account-1');
      await change();
      expect(onChange).toHaveBeenCalledWith(OLD, NEW, undefined);
    });
  });

  it('the unlock step of a reopened e-mail account names no passkey', () => {
    render(
      <PasskeyPassword
        mode="unlock"
        busy={false}
        rememberDays={7}
        remember
        onRememberChange={jest.fn()}
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
        email
      />,
    );
    expect(screen.getByText('Enter the password of your e-mail wallet.')).toBeInTheDocument();
    expect(screen.getByText('Keep the wallet unlocked on this device for 7 days.')).toBeInTheDocument();
    expect(screen.queryByText(/passkey/i)).not.toBeInTheDocument();
  });

  it('the set step keeps its sentences', () => {
    render(
      <PasskeyPassword
        mode="set"
        busy={false}
        rememberDays={7}
        remember
        onRememberChange={jest.fn()}
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
        email
      />,
    );
    expect(screen.getByRole('heading', { name: 'Set your wallet password' })).toBeInTheDocument();
  });

  // Owner decision of 2026-12-30: shorter texts and grouped fields; the same checks and answers.
  describe('the password steps in the glass design', () => {
    const glass = (children: ReactNode) => (
      <GlassDesignContext.Provider value={createRef<Set<string>>() as RefObject<Set<string>>}>
        {children}
      </GlassDesignContext.Provider>
    );
    const step = (mode: 'set' | 'unlock', onRememberChange = jest.fn()) =>
      render(
        glass(
          <PasskeyPassword
            mode={mode}
            busy={false}
            rememberDays={7}
            remember
            onRememberChange={onRememberChange}
            onSubmit={jest.fn()}
            onCancel={jest.fn()}
          />,
        ),
      );

    it('sets the password with one line that nobody can reset it', () => {
      const onRememberChange = jest.fn();
      step('set', onRememberChange);
      expect(screen.getByRole('heading', { name: 'Set your password' })).toBeInTheDocument();
      expect(screen.getByText('Write it down. Nobody can reset it.')).toBeInTheDocument();
      expect(screen.queryByText(/Nobody can reset a lost password/)).not.toBeInTheDocument();
      const keep = screen.getByLabelText('Keep unlocked for 7 days');
      expect(keep).toBeChecked();
      fireEvent.click(keep);
      expect(onRememberChange).toHaveBeenCalledWith(false);
    });

    it('unlocks with the known sentence', () => {
      step('unlock');
      expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
      expect(screen.getByText('Enter the password of this wallet.')).toBeInTheDocument();
    });

    it('groups the fields of the password change in cards', () => {
      render(
        glass(
          <PasskeyPasswordSheet
            onChange={jest.fn()}
            loadDeviceUntil={() => Promise.resolve(undefined)}
            onForgetDevice={() => Promise.resolve()}
            onClose={jest.fn()}
            accountId="account-1"
            email={{}}
          />,
        ),
      );
      const card = (label: string) => screen.getByLabelText(label).closest('.passkey-step-card');
      expect(card('E-mail address')).not.toBeNull();
      expect(card('Current password')).not.toBeNull();
      expect(card('New password')).toBe(card('Current password'));
      expect(card('Confirm password')).toBe(card('Current password'));
    });
  });

  describe('the welcome step', () => {
    function welcome(onEmail?: () => void) {
      render(
        <PasskeyWelcome
          name="Main"
          onNameChange={jest.fn()}
          onCreate={jest.fn()}
          onBack={jest.fn()}
          onEmail={onEmail}
        />,
      );
    }

    it('offers the e-mail account while the switch is on', () => {
      const onEmail = jest.fn();
      welcome(onEmail);
      fireEvent.click(screen.getByRole('button', { name: 'Use e-mail and password instead' }));
      expect(onEmail).toHaveBeenCalled();
    });

    it('offers nothing of it while the switch is off', () => {
      welcome(undefined);
      expect(screen.queryByRole('button', { name: 'Use e-mail and password instead' })).not.toBeInTheDocument();
    });
  });
});
