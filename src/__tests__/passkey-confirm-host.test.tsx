// The password prompt of an e-mail account's payment confirmation lives once in App (passkey-confirm-host.tsx): a payment
// the open wallet signs outside the wallet screen (a sale from /sell, tx-helper.hook.ts) asks through it as well, and a
// lock, a sign-out or another sign-in cancels it, without ConnectPasskey.
jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({
    translate: (_namespace: string, text: string, values?: Record<string, string>) =>
      text.replace(/{{(\w+)}}/g, (match, key: string) => values?.[key] ?? match),
  }),
}));

jest.mock('@dfx.swiss/wallet', () => ({
  RP_IDS: {},
  PASSWORD_MIN_LENGTH: 10,
  checkNewPassword: () => undefined,
  normalizeEmail: (email: unknown) => (typeof email === 'string' ? email.trim().toLowerCase() : ''),
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'fs';
import { join } from 'path';
import PasskeyConfirmHost, { cancelConfirmationOnSessionEnd } from '../components/home/wallet/passkey-confirm-host';
import {
  cancelConfirmationPassword,
  currentConfirmationRequest,
  requestConfirmationPassword,
} from '../components/home/wallet/passkey-confirm-request';
import {
  getOpenPasskey,
  setOpenPasskey,
  updateOpenPasskey,
  type OpenPasskey,
} from '../components/home/wallet/passkey-session';

function emailSession(token: string): OpenPasskey {
  return { token, accountId: `account-${token}`, bitcoinNetwork: 'mainnet', email: { address: 'person@example.com' } };
}

afterEach(() => {
  act(() => {
    cancelConfirmationPassword();
    setOpenPasskey(undefined);
  });
});

describe('PasskeyConfirmHost', () => {
  it('shows the prompt of a payment the open e-mail wallet signs outside the wallet screen', async () => {
    act(() => setOpenPasskey(emailSession('t1')));
    // Only the host is mounted, as on /sell: no ConnectPasskey.
    render(<PasskeyConfirmHost />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    let answer!: Promise<unknown>;
    act(() => {
      // What the gate of wallet-client.ts (emailConfirmation) asks for every payment of an e-mail session.
      answer = requestConfirmationPassword();
    });
    expect(await screen.findByRole('dialog', { name: 'Confirm the payment' })).toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await expect(answer).resolves.toEqual({ password: 'correct horse battery' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('cancels the prompt when the wallet is locked, and the payment is released', async () => {
    act(() => setOpenPasskey(emailSession('t1')));
    render(<PasskeyConfirmHost />);
    let answer!: Promise<unknown>;
    act(() => {
      answer = requestConfirmationPassword();
    });
    expect(await screen.findByRole('dialog', { name: 'Confirm the payment' })).toBeInTheDocument();
    act(() => setOpenPasskey(undefined));
    await expect(answer).rejects.toMatchObject({ code: 'send-cancelled' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('cancelConfirmationOnSessionEnd', () => {
  it('cancels on a lock and on another sign-in, not on a change of the same session', async () => {
    act(() => setOpenPasskey(emailSession('t1')));
    const stop = cancelConfirmationOnSessionEnd();
    try {
      const kept = requestConfirmationPassword();
      updateOpenPasskey(getOpenPasskey() as OpenPasskey, { receiveIndex: 3 });
      expect(currentConfirmationRequest()).toBeDefined();
      setOpenPasskey(emailSession('t2'));
      await expect(kept).rejects.toMatchObject({ code: 'send-cancelled' });

      const locked = requestConfirmationPassword();
      setOpenPasskey(undefined);
      await expect(locked).rejects.toMatchObject({ code: 'send-cancelled' });
    } finally {
      stop();
    }
    // Ended: a later lock cancels nothing through it.
    setOpenPasskey(emailSession('t3'));
    const later = requestConfirmationPassword();
    stop();
    setOpenPasskey(undefined);
    expect(currentConfirmationRequest()).toBeDefined();
    cancelConfirmationPassword();
    await expect(later).rejects.toMatchObject({ code: 'send-cancelled' });
  });
});

describe('the place of the prompt', () => {
  const source = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');

  it('is mounted once, in App, and never by the wallet screen', () => {
    expect(source('App.tsx').match(/<PasskeyConfirmHost \/>/g)).toHaveLength(1);
    expect(source('components/home/wallet/connect-passkey.tsx')).not.toMatch(/PasskeyConfirmPassword/);
    expect(source('components/home/wallet/connect-passkey.tsx')).not.toMatch(/cancelConfirmationPassword/);
  });
});
