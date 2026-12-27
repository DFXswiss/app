import { useSessionContext } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import type { JSX } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { FeatureFlags } from '../config/feature-flags';
import { useAppHandlingContext } from '../contexts/app-handling.context';
import HomeScreen from '../screens/home.screen';
import { isHomeScreenState } from '../util/home-screen-state';
import { launchedAtRootWithQuery } from '../util/launch-url';

export default function RootRoute(): JSX.Element {
  const { isEmbedded, isInitialized: isAppInitialized, canClose } = useAppHandlingContext();
  const { isInitialized: isSessionInitialized, isLoggedIn } = useSessionContext();
  const { search, state } = useLocation();

  if (!FeatureFlags.rootLoginRedirect) return <HomeScreen />;
  if (isEmbedded) return <HomeScreen />;
  if (search !== '' || launchedAtRootWithQuery() || isHomeScreenState(state)) return <HomeScreen />;
  if (!isAppInitialized || !isSessionInitialized) {
    return (
      <div className="mt-4">
        <StyledLoadingSpinner size={SpinnerSize.LG} />
      </div>
    );
  }
  if (canClose) return <HomeScreen />;

  return <Navigate to={isLoggedIn ? '/account' : '/login'} replace />;
}
