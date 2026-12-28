import { storageSet } from './safe-storage';

// The key of `useStore().darkMode` (hooks/store.hook.ts), written here before React and its hooks exist.
const DARK_MODE_KEY = 'dfx.srv.darkMode';

const THEME_CHOICES = new Map([
  ['dark=1', true],
  ['dark=true', true],
  ['dark=0', false],
  ['dark=false', false],
  ['theme=dark', true],
  ['theme=light', false],
]);

function themeChoice(name: string, value: string): boolean | undefined {
  return THEME_CHOICES.get(`${name}=${value.toLowerCase()}`);
}

/**
 * Takes the theme a link asks for (`?dark=1`, `?dark=0`, `?theme=dark`, `?theme=light`) out of the address and stores
 * it for this and every later visit. `dark` wins over `theme`. A value that names no theme is left alone, and every
 * other parameter keeps its exact text, so a signed link stays valid.
 *
 * Only the standalone app calls this, before its router and the launch URL read the address. The widget never does:
 * there the address belongs to the partner's page.
 */
export function consumeThemeUrl(): void {
  const { origin, pathname, search, hash } = window.location;
  const params = new URLSearchParams(search);
  const choices = ['dark', 'theme'].map((name) => themeChoice(name, params.get(name) ?? ''));
  const dark = choices.find((choice) => choice !== undefined);
  if (dark === undefined) return;

  storageSet('localStorage', DARK_MODE_KEY, String(dark));

  const rest = search
    .slice(1)
    .split('&')
    .filter((part) => {
      const [name, value = ''] = part.split('=');
      return themeChoice(name, value) === undefined;
    })
    .join('&');
  // With the origin: a path such as `//foo` alone would be read as another host, which the browser refuses.
  window.history.replaceState(window.history.state, '', `${origin}${pathname}${rest && `?${rest}`}${hash}`);
}
