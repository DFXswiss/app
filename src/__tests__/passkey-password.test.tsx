jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

// The package's rule for a new password: at least ten characters (PASSWORD_MIN_LENGTH of @dfx.swiss/wallet).
jest.mock('@dfx.swiss/wallet', () => ({
  PASSWORD_MIN_LENGTH: 10,
  checkNewPassword: (password: string) => {
    if ([...password.normalize('NFKC')].length < 10) {
      throw Object.assign(new Error('The password needs at least 10 characters'), { code: 'weak-password' });
    }
  },
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import PasskeyPassword, {
  PasskeyPasswordForm,
  PasskeyPasswordSheet,
  passkeyNewPasswordError,
  passkeyPasswordError,
  passkeyPasswordFeatureOff,
  passkeyPasswordRateLimited,
  passkeyPasswordUsername,
  passkeyPasswordWrong,
} from '../components/home/wallet/passkey-password';

const GOOD = 'correct horse battery';

// The login step as ConnectPasskey holds it: the checkbox's value lives with the caller, and the submit hands the
// password on together with that value.
function Screen({
  onSubmit,
  ...props
}: {
  mode: 'set' | 'unlock';
  busy: boolean;
  error?: string;
  notice?: string;
  rememberDays: number;
  onSubmit: (password: string, remember: boolean) => void;
  onCancel?: () => void;
  accountId?: string;
}): JSX.Element {
  const [remember, setRemember] = useState(true);
  return (
    <PasskeyPassword
      {...props}
      remember={remember}
      onRememberChange={setRemember}
      onSubmit={(password) => onSubmit(password, remember)}
    />
  );
}
const WRONG = { code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' };

function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function press(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

describe('password errors', () => {
  it('recognises a wrong password only by the unreadable slot of the package', () => {
    expect(passkeyPasswordWrong(WRONG)).toBe(true);
    expect(passkeyPasswordWrong({ code: 'encrypted-secret-unreadable', reason: 'no-slot' })).toBe(false);
    expect(passkeyPasswordWrong(new Error('x'))).toBe(false);
    expect(passkeyPasswordWrong(undefined)).toBe(false);
    expect(passkeyPasswordWrong(null)).toBe(false);
    expect(passkeyPasswordWrong('slot-auth-failed')).toBe(false);
  });

  it('recognises the rate limit of wallet-api by its code or status', () => {
    expect(passkeyPasswordRateLimited({ code: 'WalletSeedRateLimited' })).toBe(true);
    expect(passkeyPasswordRateLimited({ statusCode: 429 })).toBe(true);
    expect(passkeyPasswordRateLimited({ statusCode: 403, code: 'WalletFeatureDisabled' })).toBe(false);
    expect(passkeyPasswordRateLimited(null)).toBe(false);
  });

  it('names the message of each known failure and leaves the others to the caller', () => {
    expect(passkeyPasswordError(WRONG)).toBe('This password is not correct.');
    expect(passkeyPasswordError({ code: 'weak-password' })).toBe('The password needs at least {{min}} characters.');
    expect(passkeyPasswordError({ statusCode: 429 })).toBe('Too many attempts. Please wait a while and try again.');
    expect(passkeyPasswordError(new Error('offline'))).toBeUndefined();
  });

  it('recognises wallet-api without the password wallet by its code or a missing route', () => {
    expect(passkeyPasswordFeatureOff({ statusCode: 403, code: 'WalletFeatureDisabled' })).toBe(true);
    expect(passkeyPasswordFeatureOff({ statusCode: 404 })).toBe(true);
    expect(passkeyPasswordFeatureOff({ statusCode: 403, code: 'Forbidden' })).toBe(false);
    expect(passkeyPasswordFeatureOff(undefined)).toBe(false);
  });

  it('checks a new password with the rule of the wallet package', () => {
    expect(passkeyNewPasswordError('short')).toBe('The password needs at least {{min}} characters.');
    expect(passkeyNewPasswordError(GOOD)).toBeUndefined();
  });
});

describe('PasskeyPassword', () => {
  it('sets a new password only when it follows the rule and the confirmation matches', () => {
    const onSubmit = jest.fn();
    render(<Screen mode="set" busy={false} rememberDays={7} onSubmit={onSubmit} onCancel={jest.fn()} />);

    expect(screen.getByRole('heading', { name: 'Set your wallet password' })).toBeInTheDocument();
    expect(screen.getByText(/Nobody can reset a lost password/)).toBeInTheDocument();
    expect(screen.getByText('At least 10 characters.')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveFocus();
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'new-password');

    type('Password', 'short');
    press('Set password');
    expect(screen.getByRole('alert')).toHaveTextContent('The password needs at least 10 characters.');
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');

    type('Password', GOOD);
    type('Confirm password', `${GOOD}!`);
    press('Set password');
    expect(screen.getByRole('alert')).toHaveTextContent('The passwords do not match.');
    expect(onSubmit).not.toHaveBeenCalled();

    type('Confirm password', GOOD);
    fireEvent.keyDown(screen.getByLabelText('Confirm password'), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith(GOOD, true);
  });

  it('keeps the wallet unlocked on this device unless the customer unticks it', () => {
    const onSubmit = jest.fn();
    render(<Screen mode="unlock" busy={false} rememberDays={7} onSubmit={onSubmit} onCancel={jest.fn()} />);
    const box = screen.getByLabelText(
      'Keep the wallet unlocked on this device for 7 days. Signing in with your passkey is still required.',
    );
    expect(box).toBeChecked();
    type('Password', GOOD);
    press('Unlock');
    expect(onSubmit).toHaveBeenLastCalledWith(GOOD, true);

    fireEvent.click(box);
    expect(box).not.toBeChecked();
    press('Unlock');
    expect(onSubmit).toHaveBeenLastCalledWith(GOOD, false);
  });

  it('shows why the step shows when the caller names it', () => {
    render(
      <Screen
        mode="unlock"
        busy={false}
        notice="The password of this wallet is already set. Enter it to open the wallet."
        rememberDays={7}
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
      />,
    );
    expect(
      screen.getByText('The password of this wallet is already set. Enter it to open the wallet.'),
    ).toBeInTheDocument();
  });

  it('cannot change the choice while the password step runs', () => {
    render(<Screen mode="set" busy={true} rememberDays={7} onSubmit={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByRole('checkbox')).toBeDisabled();
  });

  it('unlocks with any non-empty password and leaves the check to the wallet package', () => {
    const onSubmit = jest.fn();
    const onCancel = jest.fn();
    render(<Screen mode="unlock" busy={false} rememberDays={7} onSubmit={onSubmit} onCancel={onCancel} />);

    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Confirm password')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
    press('Unlock');
    expect(onSubmit).not.toHaveBeenCalled();
    // An empty field says what is missing instead of doing nothing.
    expect(screen.getByRole('alert')).toHaveTextContent('Please enter the password.');
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');

    type('Password', 'short');
    fireEvent.keyDown(screen.getByLabelText('Password'), { key: 'a' });
    fireEvent.keyDown(screen.getByLabelText('Password'), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith('short', true);

    // The way back of the step is at the top left; the form has no Cancel of its own.
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.getByTestId('passkey-flow-back')).toContainElement(screen.getByRole('button', { name: 'Back' }));
    press('Back');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  // Outside a wallet page (/login) the arrow of the app header is the way back: without onCancel the step draws none,
  // neither at the top left nor inline.
  it('draws no way back without onCancel', () => {
    render(<Screen mode="unlock" busy={false} rememberDays={7} onSubmit={jest.fn()} />);
    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use another passkey' })).not.toBeInTheDocument();
  });

  // On /login the step offers the other login as an action below its form (no second way back): "Use another passkey",
  // for an e-mail account "Use a passkey instead".
  it.each([
    [false, 'Use another passkey'],
    [true, 'Use a passkey instead'],
  ])('offers the other login as an action of its own (e-mail account: %s)', (email, label) => {
    const onOtherLogin = jest.fn();
    render(
      <PasskeyPassword
        mode="unlock"
        busy={false}
        rememberDays={7}
        remember={false}
        onRememberChange={jest.fn()}
        onSubmit={jest.fn()}
        onOtherLogin={onOtherLogin}
        email={email}
      />,
    );
    expect(screen.queryByTestId('passkey-flow-back')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Unlock', label]);
    press(label);
    expect(onOtherLogin).toHaveBeenCalledTimes(1);
  });

  it('shows the work in progress, ignores a second submit and clears a wrong password', () => {
    const onSubmit = jest.fn();
    const { rerender } = render(
      <Screen mode="unlock" busy={true} rememberDays={7} onSubmit={onSubmit} onCancel={jest.fn()} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Securing your wallet. This can take a few seconds…');
    type('Password', GOOD);
    press('Unlock');
    expect(onSubmit).not.toHaveBeenCalled();

    rerender(
      <Screen
        mode="unlock"
        busy={false}
        error="This password is not correct."
        rememberDays={7}
        onSubmit={onSubmit}
        onCancel={jest.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('This password is not correct.');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Password')).toHaveFocus();
  });
});

// Without a username next to the password field, Chrome offered to update an unrelated saved login of this origin (an
// address of the CLI login) with the wallet password. Every password step names the wallet for the password manager.
function expectWalletUsername(accountId?: string): void {
  const usernames = document.querySelectorAll('input[autocomplete="username"]');
  expect(usernames).toHaveLength(1);
  const username = usernames[0] as HTMLInputElement;
  expect(username).toHaveAttribute('type', 'text');
  expect(username).toHaveValue(accountId ? `DFX Wallet ${accountId}` : 'DFX Wallet');
  expect(username.readOnly).toBe(true);
  expect(username).toHaveAttribute('tabindex', '-1');
  expect(username).toHaveAttribute('aria-hidden', 'true');
  // Present in the page, only visually hidden: a field with display:none is skipped by some password managers.
  expect(username).toHaveClass('sr-only');
  expect(username).not.toHaveAttribute('hidden');
  expect(username.style.display).not.toBe('none');
  // It comes before the password fields, as a password manager expects the username.
  const firstPassword = document.querySelector('input[type="password"]') as HTMLInputElement;
  expect(username.compareDocumentPosition(firstPassword) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

describe('the username for the password manager', () => {
  it('names the wallet by its wallet-api account, or the app alone without one', () => {
    expect(passkeyPasswordUsername('account-1')).toBe('DFX Wallet account-1');
    expect(passkeyPasswordUsername(undefined)).toBe('DFX Wallet');
    expect(passkeyPasswordUsername('')).toBe('DFX Wallet');
  });

  it.each(['set', 'unlock'] as const)('is part of the login step in the mode %s', (mode) => {
    render(
      <Screen mode={mode} busy={false} rememberDays={7} onSubmit={jest.fn()} onCancel={jest.fn()} accountId="acc-7" />,
    );
    expectWalletUsername('acc-7');
    // The password field keeps its focus and the hidden field is no textbox of the screen.
    expect(screen.getByLabelText('Password')).toHaveFocus();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('is part of the change sheet', async () => {
    await act(async () => {
      render(
        <PasskeyPasswordSheet
          onChange={jest.fn()}
          loadDeviceUntil={() => Promise.resolve(undefined)}
          onForgetDevice={() => Promise.resolve()}
          onClose={jest.fn()}
          accountId="acc-8"
        />,
      );
    });
    expectWalletUsername('acc-8');
  });

  it('falls back to the app name when the form gets no account', () => {
    render(<PasskeyPasswordForm mode="unlock" busy={false} onSubmit={jest.fn()} onCancel={jest.fn()} />);
    expectWalletUsername(undefined);
  });
});

describe('PasskeyPasswordForm in the mode change', () => {
  it('asks for the current and the new password and names the passkey step-up', () => {
    const onSubmit = jest.fn();
    render(<PasskeyPasswordForm mode="change" busy={false} onSubmit={onSubmit} onCancel={jest.fn()} />);

    expect(screen.getByLabelText('Current password')).toHaveFocus();
    expect(screen.getByText('Your browser then asks for your passkey to confirm the change.')).toBeInTheDocument();
    type('New password', GOOD);
    type('Confirm password', GOOD);
    press('Change password');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Please enter the password.');
    expect(screen.getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'true');

    type('Current password', 'old password 1');
    fireEvent.keyDown(screen.getByLabelText('Current password'), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith(GOOD, 'old password 1');
  });

  it('clears the current password after a failure and shows a finished change', () => {
    const { rerender } = render(
      <PasskeyPasswordForm mode="change" busy={false} onSubmit={jest.fn()} onCancel={jest.fn()} />,
    );
    // A submit marks the form as touched; the failure below resets that.
    press('Change password');
    type('Current password', 'old password 1');
    rerender(
      <PasskeyPasswordForm
        mode="change"
        busy={false}
        error="This password is not correct."
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
      />,
    );
    expect(screen.getByLabelText('Current password')).toHaveValue('');
    // The emptied field is not marked as missing until the next submit.
    expect(screen.getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'false');

    rerender(
      <PasskeyPasswordForm
        mode="change"
        busy={false}
        done="The password was changed."
        onSubmit={jest.fn()}
        onCancel={jest.fn()}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('The password was changed.');
  });
});

describe('PasskeyPasswordSheet', () => {
  const noDevice = () => Promise.resolve(undefined);
  const forget = () => Promise.resolve();

  async function fill(): Promise<void> {
    type('Current password', 'old password 1');
    type('New password', GOOD);
    type('Confirm password', GOOD);
    await act(async () => press('Change password'));
  }

  it('runs the change, shows it and empties the form', async () => {
    const onChange = jest.fn().mockResolvedValue(undefined);
    render(
      <PasskeyPasswordSheet
        onChange={onChange}
        loadDeviceUntil={noDevice}
        onForgetDevice={forget}
        onClose={jest.fn()}
      />,
    );

    await fill();

    // No address: the account is a password wallet of a passkey, not an e-mail account.
    expect(onChange).toHaveBeenCalledWith('old password 1', GOOD, undefined);
    expect(screen.getByRole('status')).toHaveTextContent('The password was changed.');
    expect(screen.getByLabelText('New password')).toHaveValue('');
  });

  it('shows the message of a known failure, or the generic one', async () => {
    const onChange = jest.fn().mockRejectedValueOnce(WRONG).mockRejectedValueOnce(new Error('offline'));
    render(
      <PasskeyPasswordSheet
        onChange={onChange}
        loadDeviceUntil={noDevice}
        onForgetDevice={forget}
        onClose={jest.fn()}
      />,
    );

    await fill();
    expect(screen.getByRole('alert')).toHaveTextContent('This password is not correct.');

    await fill();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Something went wrong. Your bitcoin is safe. Please try again.',
    );
    expect(screen.queryByText('offline')).not.toBeInTheDocument();
  });

  it('runs one change at a time and ignores the answer after it closed', async () => {
    let finish: () => void = () => undefined;
    const onChange = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const onClose = jest.fn();
    const { unmount } = render(
      <PasskeyPasswordSheet onChange={onChange} loadDeviceUntil={noDevice} onForgetDevice={forget} onClose={onClose} />,
    );

    await fill();
    await act(async () => press('Change password'));
    expect(onChange).toHaveBeenCalledTimes(1);

    // The Close at the top left (the only one) waits while the change runs, so the sheet shows which password is valid
    // afterwards; Escape does nothing either.
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toBeDisabled();
    fireEvent.click(close);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    unmount();
    await act(async () => finish());
  });

  it('ignores Escape and a click beside the sheet while a change runs, and closes on them afterwards', async () => {
    let finish: () => void = () => undefined;
    const onChange = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const onClose = jest.fn();
    render(
      <PasskeyPasswordSheet onChange={onChange} loadDeviceUntil={noDevice} onForgetDevice={forget} onClose={onClose} />,
    );
    await fill();
    const backdrop = screen.getByRole('dialog').parentElement as HTMLElement;
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => finish());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('ignores a failure that comes after it closed', async () => {
    let fail: (error: unknown) => void = () => undefined;
    const onChange = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const { unmount } = render(
      <PasskeyPasswordSheet
        onChange={onChange}
        loadDeviceUntil={noDevice}
        onForgetDevice={forget}
        onClose={jest.fn()}
      />,
    );

    await fill();
    unmount();
    await act(async () => fail(WRONG));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('shows until when this device keeps the wallet unlocked and ends it on request', async () => {
    const until = new Date('2026-12-15T10:00:00Z');
    const onForgetDevice = jest.fn().mockResolvedValue(undefined);
    await act(async () => {
      render(
        <PasskeyPasswordSheet
          onChange={jest.fn()}
          loadDeviceUntil={() => Promise.resolve(until)}
          onForgetDevice={onForgetDevice}
          onClose={jest.fn()}
        />,
      );
    });
    expect(screen.getByTestId('passkey-password-device')).toHaveTextContent(
      `Unlocked on this device until ${until.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`,
    );

    await act(async () => press('Ask for the password on this device'));
    expect(onForgetDevice).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('passkey-password-device')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('This device now asks for the password at the next sign-in.');
  });

  it('shows nothing about this device when it keeps no key or cannot say', async () => {
    await act(async () => {
      render(
        <PasskeyPasswordSheet
          onChange={jest.fn()}
          loadDeviceUntil={() => Promise.reject(new Error('blocked'))}
          onForgetDevice={forget}
          onClose={jest.fn()}
        />,
      );
    });
    expect(screen.queryByTestId('passkey-password-device')).not.toBeInTheDocument();
  });

  it('shows the generic error when the device key cannot be removed, and runs one removal at a time', async () => {
    let fail: (error: unknown) => void = () => undefined;
    const onForgetDevice = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
    );
    await act(async () => {
      render(
        <PasskeyPasswordSheet
          onChange={jest.fn()}
          loadDeviceUntil={() => Promise.resolve(new Date('2026-12-15T10:00:00Z'))}
          onForgetDevice={onForgetDevice}
          onClose={jest.fn()}
        />,
      );
    });
    await act(async () => press('Ask for the password on this device'));
    await act(async () => press('Ask for the password on this device'));
    expect(onForgetDevice).toHaveBeenCalledTimes(1);
    await act(async () => fail(new Error('blocked')));
    expect(screen.getByRole('status')).toHaveTextContent(
      'Something went wrong. Your bitcoin is safe. Please try again.',
    );
    expect(screen.getByTestId('passkey-password-device')).toBeInTheDocument();
  });

  it('ignores the device answers that come after it closed', async () => {
    let answer: (value: Date | undefined) => void = () => undefined;
    const first = render(
      <PasskeyPasswordSheet
        onChange={jest.fn()}
        loadDeviceUntil={() =>
          new Promise<Date | undefined>((resolve) => {
            answer = resolve;
          })
        }
        onForgetDevice={forget}
        onClose={jest.fn()}
      />,
    );
    first.unmount();
    await act(async () => answer(new Date('2026-12-15T10:00:00Z')));

    let done: () => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    const onForgetDevice = jest
      .fn()
      .mockReturnValueOnce(
        new Promise<void>((resolve) => {
          done = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
      );
    for (const settle of [() => done(), () => fail(new Error('blocked'))]) {
      let view: ReturnType<typeof render> | undefined;
      await act(async () => {
        view = render(
          <PasskeyPasswordSheet
            onChange={jest.fn()}
            loadDeviceUntil={() => Promise.resolve(new Date('2026-12-15T10:00:00Z'))}
            onForgetDevice={onForgetDevice}
            onClose={jest.fn()}
          />,
        );
      });
      await act(async () => press('Ask for the password on this device'));
      view?.unmount();
      await act(async () => settle());
    }
    expect(onForgetDevice).toHaveBeenCalledTimes(2);
  });
});
