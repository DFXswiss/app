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
import PasskeyPassword, {
  PasskeyPasswordForm,
  PasskeyPasswordSheet,
  passkeyNewPasswordError,
  passkeyPasswordError,
  passkeyPasswordRateLimited,
  passkeyPasswordWrong,
} from '../components/home/wallet/passkey-password';

const GOOD = 'correct horse battery';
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

  it('checks a new password with the rule of the wallet package', () => {
    expect(passkeyNewPasswordError('short')).toBe('The password needs at least {{min}} characters.');
    expect(passkeyNewPasswordError(GOOD)).toBeUndefined();
  });
});

describe('PasskeyPassword', () => {
  it('sets a new password only when it follows the rule and the confirmation matches', () => {
    const onSubmit = jest.fn();
    render(<PasskeyPassword mode="set" busy={false} onSubmit={onSubmit} onCancel={jest.fn()} />);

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
    expect(onSubmit).toHaveBeenCalledWith(GOOD);
  });

  it('unlocks with any non-empty password and leaves the check to the wallet package', () => {
    const onSubmit = jest.fn();
    const onCancel = jest.fn();
    render(<PasskeyPassword mode="unlock" busy={false} onSubmit={onSubmit} onCancel={onCancel} />);

    expect(screen.getByRole('heading', { name: 'Unlock your wallet' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Confirm password')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
    press('Unlock');
    expect(onSubmit).not.toHaveBeenCalled();

    type('Password', 'short');
    fireEvent.keyDown(screen.getByLabelText('Password'), { key: 'a' });
    fireEvent.keyDown(screen.getByLabelText('Password'), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith('short');

    press('Cancel');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('shows the work in progress, ignores a second submit and clears a wrong password', () => {
    const onSubmit = jest.fn();
    const { rerender } = render(<PasskeyPassword mode="unlock" busy={true} onSubmit={onSubmit} onCancel={jest.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Securing your wallet. This can take a few seconds…');
    type('Password', GOOD);
    press('Unlock');
    expect(onSubmit).not.toHaveBeenCalled();

    rerender(
      <PasskeyPassword
        mode="unlock"
        busy={false}
        error="This password is not correct."
        onSubmit={onSubmit}
        onCancel={jest.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('This password is not correct.');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Password')).toHaveFocus();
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

    type('Current password', 'old password 1');
    fireEvent.keyDown(screen.getByLabelText('Current password'), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith(GOOD, 'old password 1');
  });

  it('clears the current password after a failure and shows a finished change', () => {
    const { rerender } = render(
      <PasskeyPasswordForm mode="change" busy={false} onSubmit={jest.fn()} onCancel={jest.fn()} />,
    );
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
  async function fill(): Promise<void> {
    type('Current password', 'old password 1');
    type('New password', GOOD);
    type('Confirm password', GOOD);
    await act(async () => press('Change password'));
  }

  it('runs the change, shows it and empties the form', async () => {
    const onChange = jest.fn().mockResolvedValue(undefined);
    render(<PasskeyPasswordSheet onChange={onChange} onClose={jest.fn()} />);

    await fill();

    expect(onChange).toHaveBeenCalledWith('old password 1', GOOD);
    expect(screen.getByRole('status')).toHaveTextContent('The password was changed.');
    expect(screen.getByLabelText('New password')).toHaveValue('');
  });

  it('shows the message of a known failure, or the generic one', async () => {
    const onChange = jest.fn().mockRejectedValueOnce(WRONG).mockRejectedValueOnce(new Error('offline'));
    render(<PasskeyPasswordSheet onChange={onChange} onClose={jest.fn()} />);

    await fill();
    expect(screen.getByRole('alert')).toHaveTextContent('This password is not correct.');

    await fill();
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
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
    const { unmount } = render(<PasskeyPasswordSheet onChange={onChange} onClose={onClose} />);

    await fill();
    await act(async () => press('Change password'));
    expect(onChange).toHaveBeenCalledTimes(1);

    // The header button waits while the change runs; the button under the form closes the sheet.
    const [header, bottom] = screen.getAllByRole('button', { name: 'Close' });
    expect(header).toBeDisabled();
    fireEvent.click(bottom);
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => finish());
  });

  it('ignores a failure that comes after it closed', async () => {
    let fail: (error: unknown) => void = () => undefined;
    const onChange = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const { unmount } = render(<PasskeyPasswordSheet onChange={onChange} onClose={jest.fn()} />);

    await fill();
    unmount();
    await act(async () => fail(WRONG));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
