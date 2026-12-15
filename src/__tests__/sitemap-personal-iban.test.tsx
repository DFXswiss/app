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

  describe('switch staffHardwareKey', () => {
    const original = FeatureFlags.staffHardwareKey;

    afterEach(() => {
      FeatureFlags.staffHardwareKey = original;
    });

    function renderSitemap(): void {
      render(
        <MemoryRouter>
          <SitemapScreen />
        </MemoryRouter>,
      );
    }

    it('lists the hardware-key pages under Admin while the switch is on', () => {
      FeatureFlags.staffHardwareKey = true;
      renderSitemap();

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
    });

    it('leaves the hardware-key pages out while the switch is off', () => {
      FeatureFlags.staffHardwareKey = false;
      renderSitemap();

      expect(screen.queryByRole('link', { name: 'Hardware keys (/admin/hardware-keys)' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Staff sign-in (/hardware-key)' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Add a further YubiKey (/hardware-key/add)' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Sitemap (/sitemap)' })).toBeInTheDocument();
    });
  });

  describe('switch partnerDashboard', () => {
    const original = FeatureFlags.partnerDashboard;

    afterEach(() => {
      FeatureFlags.partnerDashboard = original;
    });

    function renderSitemap(): void {
      render(
        <MemoryRouter>
          <SitemapScreen />
        </MemoryRouter>,
      );
    }

    it('lists the partner dashboard under Partner while the switch is on', () => {
      FeatureFlags.partnerDashboard = true;
      renderSitemap();

      const link = screen.getByRole('link', { name: 'Partner Dashboard (/partner-dashboard)' });
      expect(link).toHaveAttribute('href', '/partner-dashboard');
      expect(link.closest('div')).toHaveTextContent('Partner');
    });

    it('leaves the partner dashboard out while the switch is off', () => {
      FeatureFlags.partnerDashboard = false;
      renderSitemap();

      expect(screen.queryByRole('link', { name: 'Partner Dashboard (/partner-dashboard)' })).not.toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: 'Partner Onboarding Fee (/partner/onboarding-fee)' }),
      ).toBeInTheDocument();
    });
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
