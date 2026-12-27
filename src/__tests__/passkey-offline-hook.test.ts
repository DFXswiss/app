import { installHandbookDisplayHook, showWalletDisplay } from '../components/home/wallet/passkey-offline';

// The non-production hook of the offline display copy (the handbook shot of /wallet/new with a kept wallet), as the
// session hook of passkey-session.ts: never in production, never without a window.
describe('installHandbookDisplayHook', () => {
  it('skips production and a missing window', () => {
    const target = {} as Window;
    installHandbookDisplayHook(target, 'production');
    expect('__dfxShowWalletDisplay' in target).toBe(false);
    expect(() => installHandbookDisplayHook(undefined, 'test')).not.toThrow();
  });

  it('installs showWalletDisplay when env is test', () => {
    const target = {} as Window;
    installHandbookDisplayHook(target, 'test');
    expect(target.__dfxShowWalletDisplay).toBe(showWalletDisplay);
  });

  it('installs nothing in a production bundle, whatever env is passed', () => {
    const previous = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = 'production';
    try {
      const target = {} as Window;
      installHandbookDisplayHook(target, 'test');
      expect('__dfxShowWalletDisplay' in target).toBe(false);
    } finally {
      (process.env as Record<string, string>).NODE_ENV = previous as string;
    }
  });

  it('is installed on the window of the app outside production', () => {
    expect(window.__dfxShowWalletDisplay).toBe(showWalletDisplay);
  });
});
