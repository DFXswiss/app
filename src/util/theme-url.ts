import { storageSet } from './safe-storage';

// The key of `useStore().darkMode` (hooks/store.hook.ts), written here before React and its hooks exist.
const DARK_MODE_KEY = 'dfx.srv.darkMode';

const THEME_VALUES: Record<string, Record<string, boolean>> = {
  dark: { '1': true, true: true, '0': false, false: false },
  theme: { dark: true, light: false },
};

function themeChoice(name: string, value: string): boolean | undefined {
  return THEME_VALUES[name]?.[value.toLowerCase()];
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
  const { pathname, search, hash } = window.location;
  const params = new URLSearchParams(search);
  const choices = Object.keys(THEME_VALUES).map((name) => themeChoice(name, params.get(name) ?? ''));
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
  window.history.replaceState(window.history.state, '', `${pathname}${rest && `?${rest}`}${hash}`);
}
