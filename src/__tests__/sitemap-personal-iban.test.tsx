jest.mock('@dfx.swiss/react', () => ({
  FiatPaymentMethod: { BANK: 'Bank' },
  PersonalIbanProvider: { FRICK: 'Frick' },
}));

jest.mock('@dfx.swiss/react-components', () => ({
  StyledVerticalStack: ({ children }: any) => <div>{children}</div>,
}));

jest.mock('../hooks/guard.hook', () => ({
  useAdminGuard: () => undefined,
}));

jest.mock('../hooks/layout-config.hook', () => ({
  useLayoutOptions: () => undefined,
}));

import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeatureFlags } from '../config/feature-flags';
import SitemapScreen from '../screens/sitemap.screen';

describe('Sitemap personal-iban navigation', () => {
  it('lists the partner onboarding-fee screen', () => {
    render(
      <MemoryRouter>
        <SitemapScreen />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Partner Onboarding Fee (/partner/onboarding-fee)' })).toHaveAttribute(
      'href',
      '/partner/onboarding-fee',
    );
  });

  describe('switch debugQuery', () => {
    const original = FeatureFlags.debugQuery;

    afterEach(() => {
      FeatureFlags.debugQuery = original;
    });

    function renderSitemap(): void {
      render(
        <MemoryRouter>
          <SitemapScreen />
        </MemoryRouter>,
      );
    }

    it('lists the debug query under Support Dashboard while the switch is on', () => {
      FeatureFlags.debugQuery = true;
      renderSitemap();

      const link = screen.getByRole('link', { name: 'Debug Query (/support/debug)' });
      expect(link).toHaveAttribute('href', '/support/debug');
      expect(link.closest('div')).toHaveTextContent('Support Dashboard');
    });

    it('leaves the debug query out while the switch is off', () => {
      FeatureFlags.debugQuery = false;
      renderSitemap();

      expect(screen.queryByRole('link', { name: 'Debug Query (/support/debug)' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Support Templates (/templates)' })).toBeInTheDocument();
    });
  });

  it.each([true, false])('lists the key pair login only while its switch is on (%s)', (on) => {
    const original = FeatureFlags.agentWalletLogin;
    FeatureFlags.agentWalletLogin = on;
    render(
      <MemoryRouter>
        <SitemapScreen />
      </MemoryRouter>,
    );
    FeatureFlags.agentWalletLogin = original;

    expect(screen.queryAllByRole('link', { name: 'Login (Key pair) (/login/key-pair)' })).toHaveLength(on ? 1 : 0);
    expect(screen.getByRole('link', { name: 'Login (Wallet) (/login/wallet)' })).toBeInTheDocument();
  });

  // the hardware-key pages have no switch of this app: the API serves their routes in both positions of its switch
  // hardwareKeyLogin
  describe('hardware-key pages', () => {
    it('lists the hardware-key pages under Admin', () => {
      render(
        <MemoryRouter>
          <SitemapScreen />
        </MemoryRouter>,
      );

      const keys = screen.getByRole('link', { name: 'Hardware keys (/admin/hardware-keys)' });
      expect(keys).toHaveAttribute('href', '/admin/hardware-keys');
      expect(keys.closest('div')).toHaveTextContent('Admin');
      expect(screen.getByRole('link', { name: 'Staff sign-in (/hardware-key)' })).toHaveAttribute(
        'href',
        '/hardware-key',
      );
      expect(screen.getByRole('link', { name: 'Add a further YubiKey (/hardware-key/add)' })).toHaveAttribute(
        'href',
        '/hardware-key/add',
      );
      expect(
        screen.getByRole('link', { name: 'Approve your YubiKey for the dashboard (/hardware-key/approve)' }),
      ).toHaveAttribute('href', '/hardware-key/approve');
    });
  });

  // the WalletPartner statistics follow the signal of a company sign-in, which a staff session never has, so no link
  // of this app leads there (src/util/payment-summary-capability.util.ts)
  it('lists no link to the WalletPartner statistics', () => {
    render(
      <MemoryRouter>
        <SitemapScreen />
      </MemoryRouter>,
    );

    expect(
      screen.getAllByRole('link').filter((link) => link.getAttribute('href')?.startsWith('/partner-dashboard')),
    ).toEqual([]);
  });

  it('carries only personal-iban into the Buy link', () => {
    render(
      <MemoryRouter initialEntries={['/sitemap?personal-iban=frick&mail=customer@example.com']}>
        <SitemapScreen />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Buy (/buy)' })).toHaveAttribute('href', '/buy?personal-iban=frick');
  });
});
