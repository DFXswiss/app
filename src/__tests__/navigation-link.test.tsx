// Menu links run through the real useNavigation, so the query string carried on the current
// route (e.g. ?feature=Passkey) survives a click — the same rule the home Wallet tile relies on.

// navigation.hook -> util/utils imports the SDK, whose ESM bundle Jest does not load here even though
// transformIgnorePatterns already lets @dfx.swiss through. utils only touches the SDK inside helpers
// this spec never calls (relativeUrl / isAbsoluteUrl stay real), so an empty module is enough — the
// same stub client-error, lnurl and promo-panel use.
jest.mock('@dfx.swiss/react', () => ({}));

jest.mock('@dfx.swiss/react-components', () => ({
  DfxIcon: ({ icon }: { icon: string }) => <span data-testid={`icon-${icon}`} />,
  IconColor: { RED: 'red' },
  IconVariant: { WALLET: 'wallet', HOME: 'home' },
  StyledLink: ({ label, url, onClick }: { label: string; url?: string; onClick?: () => void }) => (
    <a data-testid="styled-link" data-url={url} onClick={onClick}>
      {label}
    </a>
  ),
}));

jest.mock('src/contexts/app-handling.context', () => ({
  useAppHandlingContext: () => ({ redirectPath: undefined, setRedirectPath: jest.fn(), params: {} }),
}));

import { IconVariant } from '@dfx.swiss/react-components';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { NavigationLink } from 'src/components/navigation-link';
import { FeatureFlags } from 'src/config/feature-flags';

function Location(): JSX.Element {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
}

function renderLink(url: string, onClose: () => void, entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <NavigationLink icon={IconVariant.WALLET} label="Wallet" url={url} target="_self" onClose={onClose} />
      <Location />
    </MemoryRouter>,
  );
}

describe('NavigationLink', () => {
  it('opens /wallet from the menu and keeps the current query string', () => {
    const onClose = jest.fn();
    renderLink('/wallet', onClose, '/buy?feature=Passkey&wallet=abc');

    expect(screen.getByTestId('icon-wallet')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('styled-link'));

    expect(screen.getByTestId('location')).toHaveTextContent('/wallet?feature=Passkey&wallet=abc');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('hands absolute URLs to the link and only closes the menu', () => {
    const onClose = jest.fn();
    renderLink('https://dfx.swiss', onClose, '/buy?feature=Passkey');

    const link = screen.getByTestId('styled-link');
    expect(link).toHaveAttribute('data-url', 'https://dfx.swiss');
    fireEvent.click(link);

    expect(screen.getByTestId('location')).toHaveTextContent('/buy?feature=Passkey');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe('switch internalPages', () => {
    const shipped = FeatureFlags.internalPages;

    afterEach(() => {
      FeatureFlags.internalPages = shipped;
    });

    it('shows and opens the entry of a staff page while the switch is on', () => {
      FeatureFlags.internalPages = true;
      renderLink('/compliance', jest.fn(), '/buy');
      fireEvent.click(screen.getByTestId('styled-link'));

      expect(screen.getByTestId('location')).toHaveTextContent('/compliance');
    });

    it.each([
      '/compliance',
      '/%63ompliance?tab=kyc',
      '/compliance/%2e/..',
      'compliance/%2E%2e/..',
      '/buy/.%2e/compliance',
      '/compliance/%2e.',
    ])('shows the entry of the staff page %s only while the switch is on', (url) => {
      FeatureFlags.internalPages = true;
      const { unmount } = renderLink(url, jest.fn(), '/buy');
      expect(screen.getByTestId('styled-link')).toBeInTheDocument();
      unmount();

      FeatureFlags.internalPages = false;
      renderLink(url, jest.fn(), '/buy');

      expect(screen.queryByTestId('styled-link')).not.toBeInTheDocument();
      expect(screen.queryByTestId('icon-wallet')).not.toBeInTheDocument();
    });

    it.each([
      '/account',
      '/support',
      '/hardware-key',
      '/hardware-key/add',
      'https://dfx.swiss/compliance',
      '/compliance%2Fuser',
      '/%zz',
      '/sell/%2e/..',
      '/buy/%2e%2e/../compliance',
    ])('shows the entry %s in both positions', (url) => {
      for (const on of [true, false]) {
        FeatureFlags.internalPages = on;
        const { unmount } = renderLink(url, jest.fn(), '/buy');
        expect(screen.getByTestId('styled-link')).toBeInTheDocument();
        unmount();
      }
    });
  });
});
