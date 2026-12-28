// The password prompt of an e-mail account's payment confirmation and its request: the gate asks, the visitor answers or
// cancels (the payment is then released by the wallet package), a wrong password shows on the next request.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

jest.mock('@dfx.swiss/wallet', () => ({
  PASSWORD_MIN_LENGTH: 10,
  checkNewPassword: () => undefined,
  normalizeEmail: (email: unknown) => {
    const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!/^[^@\s]+@[^@.\s]+(\.[^@.\s]+)+$/.test(normalized)) {
      throw Object.assign(new Error('Enter a valid e-mail address'), { code: 'invalid-email' });
    }
    return normalized;
  },
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import PasskeyConfirmPassword from '../components/home/wallet/passkey-confirm-password';
import {
  answerConfirmationPassword,
  cancelConfirmationPassword,
  confirmationCancelled,
  currentConfirmationRequest,
  exposeConfirmationRequest,
  PASSKEY_CONFIRM_CANCELLED,
  requestConfirmationPassword,
  subscribeConfirmationRequest,
} from '../components/home/wallet/passkey-confirm-request';

function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('the confirmation request', () => {
  afterEach(() => {
    cancelConfirmationPassword();
  });

  it('answers the open request and tells its listeners', async () => {
    const listener = jest.fn();
    const stop = subscribeConfirmationRequest(listener);
    const answer = requestConfirmationPassword();
    expect(currentConfirmationRequest()).toEqual(expect.objectContaining({ askAddress: false, error: undefined }));
    answerConfirmationPassword({ password: 'pw' });
    await expect(answer).resolves.toEqual({ password: 'pw' });
    expect(currentConfirmationRequest()).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    // Nothing open: answering and cancelling change nothing.
    answerConfirmationPassword({ password: 'late' });
    cancelConfirmationPassword();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('is on window outside production only, for the handbook and the mocked specs', () => {
    expect(window.__dfxHandbookConfirmationPassword).toBe(requestConfirmationPassword);
    const production = {} as Window;
    exposeConfirmationRequest('production', production);
    expect(production.__dfxHandbookConfirmationPassword).toBeUndefined();
    const development = {} as Window;
    exposeConfirmationRequest('development', development);
    expect(development.__dfxHandbookConfirmationPassword).toBe(requestConfirmationPassword);
  });

  it('cancels with send-cancelled, also an open request a newer one replaces', async () => {
    const first = requestConfirmationPassword();
    const second = requestConfirmationPassword({ askAddress: true });
    await expect(first).rejects.toMatchObject({ code: 'send-cancelled', message: PASSKEY_CONFIRM_CANCELLED });
    cancelConfirmationPassword();
    await expect(second).rejects.toMatchObject({ code: 'send-cancelled' });
    expect(confirmationCancelled()).toMatchObject({ code: 'send-cancelled' });
  });
});

describe('PasskeyConfirmPassword', () => {
  afterEach(() => {
    act(() => cancelConfirmationPassword());
  });

  it('shows nothing without a request', () => {
    render(<PasskeyConfirmPassword />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks for the password, refuses an empty one and confirms with it', async () => {
    render(<PasskeyConfirmPassword />);
    let answer!: Promise<unknown>;
    act(() => {
      answer = requestConfirmationPassword();
    });
    // wallet-glass.css finds this sheet, which opens beside the wallet's own frame, by the class.
    expect(screen.getByRole('dialog', { name: 'Confirm the payment' })).toHaveClass('passkey-confirm-sheet');
    expect(screen.getByText('Enter the password of your wallet to confirm this payment.')).toBeInTheDocument();
    expect(screen.queryByLabelText('E-mail address')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(screen.getByText('Please enter the password.')).toBeInTheDocument();
    type('Password', 'correct horse battery');
    act(() => {
      fireEvent.keyDown(screen.getByLabelText('Password'), { key: 'Enter' });
    });
    await expect(answer).resolves.toEqual({ password: 'correct horse battery' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the refusal of the previous password and starts with an empty field', async () => {
    render(<PasskeyConfirmPassword />);
    act(() => {
      void requestConfirmationPassword().catch(() => undefined);
    });
    type('Password', 'wrong password 0');
    act(() => {
      void requestConfirmationPassword({
        error: { code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' },
      }).catch(() => undefined);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('This password is not correct.');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it("shows wallet-api's refusal of the sign-in that sends the confirmation key", () => {
    render(<PasskeyConfirmPassword />);
    act(() => {
      void requestConfirmationPassword({
        askAddress: true,
        error: Object.assign(new Error('EmailLoginFailed'), { statusCode: 401, code: 'EmailLoginFailed' }),
      }).catch(() => undefined);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('The e-mail address or the password is not correct.');
  });

  it('shows nothing for a refusal it has no sentence for', () => {
    render(<PasskeyConfirmPassword />);
    act(() => {
      void requestConfirmationPassword({ error: new Error('other') }).catch(() => undefined);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('asks for the address as well when the wallet signs in again', async () => {
    render(<PasskeyConfirmPassword />);
    let answer!: Promise<unknown>;
    act(() => {
      answer = requestConfirmationPassword({ askAddress: true });
    });
    expect(screen.getByText(/signs in again to confirm payments/)).toBeInTheDocument();
    type('Password', 'correct horse battery');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(screen.getByText('Please enter a valid e-mail address.')).toBeInTheDocument();
    type('E-mail address', ' person@example.com ');
    act(() => {
      fireEvent.keyDown(screen.getByLabelText('E-mail address'), { key: 'Enter' });
    });
    await expect(answer).resolves.toEqual({ password: 'correct horse battery', address: 'person@example.com' });
  });

  it('releases the payment when the visitor closes the prompt', async () => {
    render(<PasskeyConfirmPassword />);
    let answer!: Promise<unknown>;
    act(() => {
      answer = requestConfirmationPassword();
    });
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    await expect(answer).rejects.toMatchObject({ code: 'send-cancelled' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
