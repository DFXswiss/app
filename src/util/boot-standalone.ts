import { createElement } from 'react';
import ReactDOM from 'react-dom/client';
import Main from '../Main';
import { BootErrorBoundary, renderHardBlockedPage } from '../components/boot-error-boundary';
import { removeCachedLanguage } from '../translations';
import { installChunkErrorHandling, reportClientError } from './client-error';
import { rememberLaunchUrl } from './launch-url';
import { installStorageFallback, isStorageBlocked, isStorageHardBlocked } from './safe-storage';
import { consumeThemeUrl } from './theme-url';
import { installTranslationDomGuard } from './translation-dom-guard';
import { prepareUrlLogin } from './url-login';

export function startStandaloneApp(): void {
  installStorageFallback();
  // The theme is no part of the launch: taken out first, `/?dark=1` starts like `/`, and a login link that drops its
  // parameters still sets the theme.
  consumeThemeUrl();
  // Capture the launch URL before prepareUrlLogin or app handling removes parameters.
  rememberLaunchUrl(window.location.pathname, window.location.search);

  const rootEl = document.getElementById('root');
  if (!rootEl) return;

  if (isStorageHardBlocked()) {
    renderHardBlockedPage(rootEl);
    reportClientError(new Error('Storage blocked'), window.location.pathname);
    return;
  }

  // Login credentials in the URL are decided on BEFORE React initializes, so the @dfx.swiss/react package never
  // loads a session the link replaces. A link never replaces the session of another account without the visitor's
  // confirmation, and a malformed link leaves the current session alone (url-login.ts).
  prepareUrlLogin();

  // The standalone app's own origin: a language the i18next detector cached there earlier is removed (languageFromAccount).
  removeCachedLanguage();

  // A memory shim makes the chunk-reload guard ephemeral: reload wipes it, so a
  // leftover chunk error would loop. Report still happens via the error boundary.
  if (!isStorageBlocked()) {
    installChunkErrorHandling();
  }

  // Before React renders: browser page translation must not crash the app (translation-dom-guard.ts).
  installTranslationDomGuard();

  ReactDOM.createRoot(rootEl).render(createElement(BootErrorBoundary, null, createElement(Main)));
}
