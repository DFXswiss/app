import { FeatureFlags } from '../config/feature-flags';

// The page side of the installable app, switched by pwaAppShell of the environment's feature file. With the switch
// on, a top-level page of a production build registers the app-shell service worker (src/service-worker.ts) and an
// iPhone or iPad keeps form fields from zooming in. With the switch off, a page registers nothing and changes
// nothing; only a page that a worker of an earlier build still controls unregisters it. The widget build never runs
// this file, and a page in a frame (a partner site that embeds the app) leaves workers alone.
export const APP_SHELL_WORKER_URL = '/service-worker.js';

export interface InstallableAppOptions {
  enabled?: boolean;
  production?: boolean;
  win?: Window;
}

export function startInstallableApp({
  enabled = FeatureFlags.pwaAppShell,
  production = process.env.NODE_ENV === 'production',
  win = window,
}: InstallableAppOptions = {}): void {
  if (enabled) preventInputZoomOnIos(win);
  if (production) registerAppShellWorker(enabled, win);
}

// The development server and Jest serve no /service-worker.js, so only a production build calls this.
export function registerAppShellWorker(enabled: boolean, win: Window): void {
  const container: ServiceWorkerContainer | undefined = win.navigator.serviceWorker;
  if (!container || win.self !== win.top) return;

  if (!enabled) {
    if (container.controller) removeWorkers(container);
    return;
  }

  // A failed registration leaves the app as it is without a worker: it loads every file from the network.
  const register = (): void => {
    container.register(APP_SHELL_WORKER_URL, { scope: '/' }).catch(() => undefined);
  };
  if (win.document.readyState === 'complete') register();
  else win.addEventListener('load', register, { once: true });
}

function removeWorkers(container: ServiceWorkerContainer): void {
  container
    .getRegistrations()
    .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
    .catch(() => undefined);
}

// iOS zooms into a form field whose text is smaller than 16px when it gets the focus, and stays zoomed there; an app
// does not. maximum-scale=1 stops that zoom on iOS, where a person can still zoom with two fingers, because Safari
// ignores the limit for that since iOS 10. Other browsers would also stop zooming with two fingers, so only iOS gets
// it.
export function preventInputZoomOnIos(win: Window): void {
  if (!isIos(win.navigator)) return;
  const viewport = win.document.querySelector('meta[name="viewport"]');
  const content = viewport?.getAttribute('content');
  if (!viewport || !content || content.includes('maximum-scale')) return;
  viewport.setAttribute('content', `${content}, maximum-scale=1`);
}

// iPadOS reports itself as a Mac, which has no touch screen.
export function isIos(nav: Navigator): boolean {
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}
