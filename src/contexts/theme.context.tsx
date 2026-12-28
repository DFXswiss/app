import { createContext, PropsWithChildren, type JSX, useContext, useLayoutEffect, useMemo, useState } from 'react';
import { useStore } from '../hooks/store.hook';

// The palette for inline styles, where Tailwind classes are not practical. The light values are the ones the dashboard
// always used; the dark values are colours of tailwind.config.js.
export interface ThemeTokens {
  background: string;
  surface: string;
  surfaceMuted: string;
  textPrimary: string;
  textMuted: string;
  border: string;
}

const LIGHT_TOKENS: ThemeTokens = {
  background: '#ffffff',
  surface: '#ffffff',
  surfaceMuted: '#f3f4f6',
  textPrimary: '#111827',
  textMuted: '#6b7280',
  border: '#e5e7eb',
};

const DARK_TOKENS: ThemeTokens = {
  background: '#072440', // dfxBlue.800
  surface: '#082948', // dfxBlue.700
  surfaceMuted: '#0A355C', // dfxBlue.500
  textPrimary: '#ffffff',
  textMuted: '#9AA5B8', // dfxGray.700
  border: '#0A355C', // dfxBlue.500
};

interface ThemeContextInterface {
  isDark: boolean;
  setDark: (value: boolean) => void;
  tokens: ThemeTokens;
}

// Without a provider the theme is light: the widget lives on a partner's page and never has a dark mode.
const ThemeContext = createContext<ThemeContextInterface>({
  isDark: false,
  setDark: () => undefined,
  tokens: LIGHT_TOKENS,
});

export function useThemeContext(): ThemeContextInterface {
  return useContext(ThemeContext);
}

/**
 * The theme of the standalone app (Main.tsx). It starts with the stored choice, which a link parameter may have written
 * just before (util/theme-url.ts), and carries it as the class `dark` on html and body.
 */
export function ThemeContextProvider({ children }: PropsWithChildren): JSX.Element {
  const { darkMode } = useStore();
  const [isDark, setIsDark] = useState(() => darkMode.get() ?? false);

  // Before the first paint, so a dark page does not flash white.
  useLayoutEffect(() => {
    const elements = [document.documentElement, document.body];
    elements.forEach((element) => element.classList.toggle('dark', isDark));
    return () => elements.forEach((element) => element.classList.remove('dark'));
  }, [isDark]);

  const context = useMemo<ThemeContextInterface>(
    () => ({
      isDark,
      setDark: (value) => {
        darkMode.set(value);
        setIsDark(value);
      },
      tokens: isDark ? DARK_TOKENS : LIGHT_TOKENS,
    }),
    [isDark],
  );

  return <ThemeContext.Provider value={context}>{children}</ThemeContext.Provider>;
}
