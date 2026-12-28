import { act, renderHook } from '@testing-library/react';
import { type JSX, PropsWithChildren } from 'react';
import { ThemeContextProvider, useThemeContext } from '../contexts/theme.context';

const KEY = 'dfx.srv.darkMode';

function wrapper({ children }: PropsWithChildren): JSX.Element {
  return <ThemeContextProvider>{children}</ThemeContextProvider>;
}

function themedElements(): boolean[] {
  return [document.documentElement, document.body].map((element) => element.classList.contains('dark'));
}

describe('ThemeContext', () => {
  beforeEach(() => window.localStorage.clear());

  it.each([null, 'false'])('is light when %j is stored', (stored) => {
    if (stored) window.localStorage.setItem(KEY, stored);

    const { result } = renderHook(() => useThemeContext(), { wrapper });

    expect(result.current.isDark).toBe(false);
    expect(result.current.tokens).toMatchObject({ background: '#ffffff', textPrimary: '#111827' });
    expect(themedElements()).toEqual([false, false]);
  });

  it('is dark when dark is stored, and takes the class away with the app', () => {
    window.localStorage.setItem(KEY, 'true');

    const { result, unmount } = renderHook(() => useThemeContext(), { wrapper });

    expect(result.current.isDark).toBe(true);
    expect(result.current.tokens).toMatchObject({
      background: '#072440',
      surface: '#082948',
      textPrimary: '#ffffff',
    });
    expect(themedElements()).toEqual([true, true]);

    unmount();
    expect(themedElements()).toEqual([false, false]);
  });

  it('switches the theme, the classes and the stored choice with setDark', () => {
    const { result } = renderHook(() => useThemeContext(), { wrapper });

    act(() => result.current.setDark(true));
    expect(result.current.isDark).toBe(true);
    expect(themedElements()).toEqual([true, true]);
    expect(window.localStorage.getItem(KEY)).toBe('true');

    act(() => result.current.setDark(false));
    expect(result.current.isDark).toBe(false);
    expect(themedElements()).toEqual([false, false]);
    expect(window.localStorage.getItem(KEY)).toBe('false');
  });

  it('is always light without the provider, as in the widget', () => {
    window.localStorage.setItem(KEY, 'true');
    const { result } = renderHook(() => useThemeContext());

    act(() => result.current.setDark(true));

    expect(result.current.isDark).toBe(false);
    expect(result.current.tokens.background).toBe('#ffffff');
    expect(themedElements()).toEqual([false, false]);
  });
});
