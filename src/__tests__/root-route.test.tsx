import { fireEvent, render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import RootRoute from '../components/root-route';
import { FeatureFlags } from '../config/feature-flags';
import { HOME_SCREEN_STATE } from '../util/home-screen-state';

const mockSession = { isInitialized: true, isLoggedIn: false };
const mockHandling = { isEmbedded: false, isInitialized: true, canClose: false };
let mockLaunchedAtRootWithQuery = false;

jest.mock('@dfx.swiss/react', () => ({
  useSessionContext: () => mockSession,
}));

jest.mock('@dfx.swiss/react-components', () => ({
  SpinnerSize: { LG: 'lg' },
  StyledLoadingSpinner: ({ size }: { size: string }) => <div data-testid="spinner" data-size={size} />,
}));

jest.mock('../contexts/app-handling.context', () => ({
  useAppHandlingContext: () => mockHandling,
}));

jest.mock('../util/launch-url', () => ({
  launchedAtRootWithQuery: () => mockLaunchedAtRootWithQuery,
}));

jest.mock('../screens/home.screen', () => ({
  __esModule: true,
  default: () => <div>home screen</div>,
}));

function Marker({ name }: { name: string }): JSX.Element {
  const { pathname, search } = useLocation();
  return <div>{`${name}:${pathname}${search}`}</div>;
}

function LoginMarker(): JSX.Element {
  const navigate = useNavigate();
  return (
    <div>
      <Marker name="login" />
      <button type="button" onClick={() => navigate(-1)}>
        back
      </button>
    </div>
  );
}

function renderRoot(entry = '/', previousEntry?: string, state?: unknown) {
  const currentEntry = state === undefined ? entry : { pathname: entry, state };
  const initialEntries = previousEntry === undefined ? [currentEntry] : [previousEntry, currentEntry];
  return render(
    <MemoryRouter initialEntries={initialEntries} initialIndex={initialEntries.length - 1}>
      <Routes>
        <Route path="/" element={<RootRoute />} />
        <Route path="/before" element={<Marker name="before" />} />
        <Route path="/login" element={<LoginMarker />} />
        <Route path="/account" element={<Marker name="account" />} />
      </Routes>
    </MemoryRouter>,
  );
}

const originalRootLoginRedirect = FeatureFlags.rootLoginRedirect;

beforeEach(() => {
  FeatureFlags.rootLoginRedirect = true;
  mockHandling.isEmbedded = false;
  mockHandling.isInitialized = true;
  mockHandling.canClose = false;
  mockSession.isInitialized = true;
  mockSession.isLoggedIn = false;
  mockLaunchedAtRootWithQuery = false;
});

afterEach(() => {
  FeatureFlags.rootLoginRedirect = originalRootLoginRedirect;
});

it('shows the home screen while the switch is off', () => {
  FeatureFlags.rootLoginRedirect = false;

  renderRoot();

  expect(screen.getByText('home screen')).toBeInTheDocument();
});

it('shows the home screen while the app is embedded', () => {
  mockHandling.isEmbedded = true;

  renderRoot();

  expect(screen.getByText('home screen')).toBeInTheDocument();
});

it('shows the home screen while the root has a query string', () => {
  renderRoot('/?lang=en');

  expect(screen.getByText('home screen')).toBeInTheDocument();
});

it('shows the home screen when the page load opened the root with a query string', () => {
  mockLaunchedAtRootWithQuery = true;

  renderRoot();

  expect(screen.getByText('home screen')).toBeInTheDocument();
});

it.each([
  ['signed-out', false],
  ['signed-in', true],
])('shows the home screen for Back state before initialization for a %s visitor', (_name, isLoggedIn) => {
  mockHandling.isInitialized = false;
  mockSession.isInitialized = false;
  mockSession.isLoggedIn = isLoggedIn;

  renderRoot('/', undefined, HOME_SCREEN_STATE);

  expect(screen.getByText('home screen')).toBeInTheDocument();
  expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
  expect(screen.queryByText(/^login:/)).not.toBeInTheDocument();
  expect(screen.queryByText(/^account:/)).not.toBeInTheDocument();
});

it('shows the large loading spinner until app handling is initialized', () => {
  mockHandling.isInitialized = false;

  renderRoot();

  expect(screen.getByTestId('spinner')).toHaveAttribute('data-size', 'lg');
  expect(screen.getByTestId('spinner').parentElement).toHaveClass('mt-4');
  expect(screen.queryByText(/^login:/)).not.toBeInTheDocument();
  expect(screen.queryByText(/^account:/)).not.toBeInTheDocument();
});

it('shows the large loading spinner until the session is initialized', () => {
  mockSession.isInitialized = false;

  renderRoot();

  expect(screen.getByTestId('spinner')).toHaveAttribute('data-size', 'lg');
  expect(screen.getByTestId('spinner').parentElement).toHaveClass('mt-4');
  expect(screen.queryByText(/^login:/)).not.toBeInTheDocument();
  expect(screen.queryByText(/^account:/)).not.toBeInTheDocument();
});

it('shows the home screen when it can return to a partner', () => {
  mockHandling.canClose = true;

  renderRoot();

  expect(screen.getByText('home screen')).toBeInTheDocument();
});

it('replaces the bare root with /login for a signed-out visitor', () => {
  renderRoot('/', '/before');

  expect(screen.getByText('login:/login')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'back' }));
  expect(screen.getByText('before:/before')).toBeInTheDocument();
  expect(screen.queryByText('home screen')).not.toBeInTheDocument();
});

it.each([
  ['null', null],
  ['an empty object', {}],
  ['a false marker', { homeScreen: false }],
  ['a string', 'homeScreen'],
])('still redirects a signed-out visitor when the root state is %s', (_name, state) => {
  renderRoot('/', undefined, state);

  expect(screen.getByText('login:/login')).toBeInTheDocument();
  expect(screen.queryByText('home screen')).not.toBeInTheDocument();
  expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
});

it('replaces the bare root with /account for a signed-in visitor', () => {
  mockSession.isLoggedIn = true;

  renderRoot();

  expect(screen.getByText('account:/account')).toBeInTheDocument();
});
