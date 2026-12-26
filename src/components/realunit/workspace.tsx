import { Outlet, useLocation } from 'react-router-dom';
import { RealunitArea } from 'src/util/realunit-capability.util';
import { RealunitAccessGate } from './realunit-access-gate';
import { RealunitSectionNav } from './section-nav';

// The area of the API a RealUnit route needs: the pending transactions (/realunit/quotes and its details) need the
// quotes, every other /realunit route the dashboard.
export function realunitAreaOf(pathname: string): RealunitArea {
  return /^\/realunit\/quotes(?:\/|$)/i.test(pathname) ? 'quotes' : 'dashboard';
}

// The layout of every /realunit route: it opens only for a session the API granted the route's area
// (RealunitAccessGate, from the capabilities of GET /v2/user); the app holds no role list for it.
export function RealunitWorkspace(): JSX.Element {
  const { pathname } = useLocation();

  return (
    <RealunitAccessGate area={realunitAreaOf(pathname)}>
      <div className="w-full max-w-screen-xl mx-auto flex flex-col gap-6 text-left">
        <RealunitSectionNav />
        <Outlet />
      </div>
    </RealunitAccessGate>
  );
}
