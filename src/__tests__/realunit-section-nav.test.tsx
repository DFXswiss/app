// The RealUnit section tabs follow the RealUnit staff capabilities the API returns for the session (GET /v2/user), never
// a role of the app.

type Area = { available: boolean; missingPrerequisite?: string };
const mockAccess: { state: string; dashboard: Area; quotes: Area } = {
  state: 'ready',
  dashboard: { available: true },
  quotes: { available: true },
};

jest.mock('src/hooks/realunit-access.hook', () => ({
  useRealunitAccess: () => ({
    state: mockAccess.state,
    capabilities: {
      dashboard: mockAccess.dashboard,
      quotes: mockAccess.quotes,
      canConfirmPayment: false,
      canGrantManualPrize: false,
      canManageTransferCostLimits: false,
    },
  }),
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

const mockNavigate = jest.fn();
jest.mock('src/hooks/navigation.hook', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { render, screen } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { RealunitSectionNav } from 'src/components/realunit/section-nav';
import { RealunitWorkspace, realunitAreaOf } from 'src/components/realunit/workspace';

// The tabs alone, without the workspace's gate, so every position of the tabs themselves shows.
function NavLayout(): JSX.Element {
  return (
    <>
      <RealunitSectionNav />
      <Outlet />
    </>
  );
}

function renderAt(path: string, layout: JSX.Element = <NavLayout />) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/realunit" element={layout}>
          <Route index element={<div>index</div>} />
          <Route path="quotes/:id" element={<div>quote</div>} />
          <Route path="promo/:id" element={<div>promo</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('RealunitSectionNav', () => {
  beforeEach(() => {
    mockAccess.state = 'ready';
    mockAccess.dashboard = { available: true };
    mockAccess.quotes = { available: true };
  });

  it('renders ten section links and marks Overview current on /realunit', () => {
    renderAt('/realunit');
    expect(screen.getByRole('link', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Treasury' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Insights' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Holders' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pending Transactions' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Received Transactions' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'RealUnit Support' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'RealUnit Compliance' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Promo codes' })).toHaveAttribute('href', '/realunit/promo');
    expect(screen.getByRole('link', { name: 'Referrals' })).toHaveAttribute('href', '/realunit/referral');
    expect(screen.getAllByRole('link')).toHaveLength(10);
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Treasury' })).toHaveAttribute('href', '/realunit/treasury');
  });

  it('shows only the quotes link to a session the API grants the quotes alone (Support)', () => {
    mockAccess.dashboard = { available: false };
    renderAt('/realunit/quotes/42');
    expect(screen.getByRole('link', { name: 'Pending Transactions' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('shows every dashboard link but the quotes when the API grants the dashboard alone', () => {
    mockAccess.quotes = { available: false };
    renderAt('/realunit');
    expect(screen.getAllByRole('link')).toHaveLength(9);
    expect(screen.queryByRole('link', { name: 'Pending Transactions' })).not.toBeInTheDocument();
  });

  it.each([
    ['while the capabilities load', 'loading', { available: true }],
    ['signed out', 'loggedOut', { available: true }],
    ['without the capabilities (an older API, a denied role)', 'ready', { available: false }],
    ['while only the staff KYC clearance is missing', 'ready', { available: false, missingPrerequisite: 'StaffKyc' }],
  ])('hides every link %s', (_case, state, area) => {
    mockAccess.state = state;
    mockAccess.dashboard = area;
    mockAccess.quotes = area;
    renderAt('/realunit');
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('marks Promo codes, not Referrals, current on a promo redemption detail', () => {
    renderAt('/realunit/promo/7');
    expect(screen.getByRole('link', { name: 'Promo codes' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Referrals' })).not.toHaveAttribute('aria-current', 'page');
  });

  it('marks Pending Transactions current on a nested quotes route', () => {
    renderAt('/realunit/quotes/42');
    expect(screen.getByRole('link', { name: 'Pending Transactions' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current', 'page');
  });
});

describe('RealunitWorkspace', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    mockAccess.state = 'ready';
    mockAccess.dashboard = { available: true };
    mockAccess.quotes = { available: true };
  });

  it.each([
    ['/realunit', 'dashboard'],
    ['/realunit/treasury', 'dashboard'],
    ['/realunit/quotes', 'quotes'],
    ['/realunit/quotes/42', 'quotes'],
    ['/realunit/Quotes/42', 'quotes'],
    ['/realunit/quotesx', 'dashboard'],
  ])('asks the API for the area of %s: %s', (path, area) => {
    expect(realunitAreaOf(path)).toBe(area);
  });

  it('shows the tabs and the screen of a granted dashboard route', () => {
    renderAt('/realunit', <RealunitWorkspace />);
    expect(screen.getByText('index')).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(10);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('opens a quotes route on the quotes alone (Support) and sends the same session away from the dashboard', () => {
    mockAccess.dashboard = { available: false };
    const { unmount } = renderAt('/realunit/quotes/42', <RealunitWorkspace />);
    expect(screen.getByText('quote')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    unmount();

    renderAt('/realunit', <RealunitWorkspace />);
    expect(screen.queryByText('index')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
  });

  it('sends a session without the quotes away from a quotes route, though it has the dashboard', () => {
    mockAccess.quotes = { available: false };
    renderAt('/realunit/quotes/42', <RealunitWorkspace />);
    expect(screen.queryByText('quote')).not.toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
  });

  it('shows neither tabs nor screen while the capabilities load', () => {
    mockAccess.state = 'loading';
    renderAt('/realunit', <RealunitWorkspace />);
    expect(screen.queryByText('index')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
