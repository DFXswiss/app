const mockAuth: { role: string | null; signedIn: boolean } = { role: 'Admin', signedIn: true };

jest.mock('@dfx.swiss/react', () => ({
  useAuthContext: () => ({ session: mockAuth.signedIn ? { role: mockAuth.role } : null }),
  UserRole: {
    ADMIN: 'Admin',
    REALUNIT: 'RealUnit',
    COMPLIANCE: 'Compliance',
    SUPPORT: 'Support',
  },
}));

jest.mock('src/contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (_ns: string, key: string) => key }),
}));

import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RealunitWorkspace } from 'src/components/realunit/workspace';
import { FeatureFlags } from 'src/config/feature-flags';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/realunit" element={<RealunitWorkspace />}>
          <Route index element={<div>index</div>} />
          <Route path="quotes/:id" element={<div>quote</div>} />
          <Route path="promo/:id" element={<div>promo</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('RealunitSectionNav', () => {
  const originalStaffRoleAccess = FeatureFlags.realUnitStaffRoleAccess;

  beforeEach(() => {
    mockAuth.role = 'Admin';
    mockAuth.signedIn = true;
    FeatureFlags.realUnitStaffRoleAccess = false;
  });

  afterAll(() => {
    FeatureFlags.realUnitStaffRoleAccess = originalStaffRoleAccess;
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

  it('shows a support user only the quotes link', () => {
    mockAuth.role = 'Support';
    renderAt('/realunit/quotes/42');
    expect(screen.getByRole('link', { name: 'Pending Transactions' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link', { name: 'Overview' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Treasury' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'RealUnit Support' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Promo codes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Referrals' })).not.toBeInTheDocument();
  });

  it('hides every link when there is no session', () => {
    mockAuth.signedIn = false;
    renderAt('/realunit');
    expect(screen.queryByRole('link', { name: 'Pending Transactions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Overview' })).not.toBeInTheDocument();
  });

  it.each([true, false])('hides every link for the User role, which cannot open RealUnit (switch on: %p)', (on) => {
    FeatureFlags.realUnitStaffRoleAccess = on;
    mockAuth.role = 'User';
    renderAt('/realunit');
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('hides every link for the RealUnit role while realUnitStaffRoleAccess is off', () => {
    FeatureFlags.realUnitStaffRoleAccess = false;
    mockAuth.role = 'RealUnit';
    renderAt('/realunit');
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('shows the RealUnit role every section link while realUnitStaffRoleAccess is on', () => {
    FeatureFlags.realUnitStaffRoleAccess = true;
    mockAuth.role = 'RealUnit';
    renderAt('/realunit');
    expect(screen.getAllByRole('link')).toHaveLength(10);
    expect(screen.getByRole('link', { name: 'Pending Transactions' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Referrals' })).toBeInTheDocument();
  });

  it('shows Compliance every section link', () => {
    mockAuth.role = 'Compliance';
    renderAt('/realunit');
    expect(screen.getAllByRole('link')).toHaveLength(10);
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
