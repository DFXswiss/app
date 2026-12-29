import { consumeThemeUrl } from '../util/theme-url';

const STATE = { idx: 3 };

function consume(url: string): { url: string; stored: string | null } {
  window.history.replaceState(STATE, '', url);
  consumeThemeUrl();
  const { pathname, search, hash } = window.location;
  return { url: `${pathname}${search}${hash}`, stored: window.localStorage.getItem('dfx.srv.darkMode') };
}

describe('consumeThemeUrl', () => {
  beforeEach(() => window.localStorage.clear());

  it.each([
    ['?dark=1', 'true'],
    ['?dark=true', 'true'],
    ['?dark=TRUE', 'true'],
    ['?dark=0', 'false'],
    ['?dark=false', 'false'],
    ['?theme=dark', 'true'],
    ['?theme=light', 'false'],
    ['?theme=light&dark=1', 'true'],
    ['?theme=dark&dark=0', 'false'],
    ['?dark=%31', 'true'],
    ['?%64ark=1', 'true'],
    ['?theme=%64ark', 'true'],
    ['?dark=1&dark=0', 'true'],
  ])('stores the theme of %s as %s and removes it from the address', (search, stored) => {
    expect(consume(`/buy${search}`)).toEqual({ url: '/buy', stored });
  });

  it('keeps every other parameter, the hash and the history state as they are', () => {
    expect(consume('/buy?a=x%20y&dark=1&b=1+2&c&theme=dark#part')).toEqual({
      url: '/buy?a=x%20y&b=1+2&c#part',
      stored: 'true',
    });
    expect(window.history.state).toEqual(STATE);
  });

  it.each(['', '?lang=en', '?theme=blue', '?dark=', '?dark', '?theme=constructor'])(
    'leaves an address without a theme alone: %j',
    (search) => {
      expect(consume(`/buy${search}`)).toEqual({ url: `/buy${search}`, stored: null });
    },
  );

  it('keeps a path that starts with two slashes on this host', () => {
    expect(consume(`${window.location.origin}//foo?dark=1&lang=en`)).toEqual({ url: '//foo?lang=en', stored: 'true' });
  });

  it.each([
    ['?dark=1&theme=blue', '?theme=blue', 'true'],
    ['?theme=light&dark=1=extra', '?dark=1=extra', 'false'],
    ['?theme=dark&dark=0+', '?dark=0+', 'true'],
    ['?dark=blue&dark=1', '?dark=blue', 'true'],
    ['??dark=0&dark=1', '??dark=0', 'true'],
  ])('leaves the value that names no theme next to one that does: %s', (search, left, stored) => {
    expect(consume(`/buy${search}`)).toEqual({ url: `/buy${left}`, stored });
  });

  it('keeps the exact text of every other part next to an encoded theme', () => {
    expect(consume('/buy?a=x%20y&%64ark=%31&b=1+2&&c=%zz&d==')).toEqual({
      url: '/buy?a=x%20y&b=1+2&&c=%zz&d==',
      stored: 'true',
    });
  });
});
