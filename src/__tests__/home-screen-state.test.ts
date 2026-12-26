import { HOME_SCREEN_STATE, isHomeScreenState } from '../util/home-screen-state';

it.each([
  ['the shared marker', HOME_SCREEN_STATE, true],
  ['an equivalent object', { homeScreen: true }, true],
  ['null', null, false],
  ['undefined', undefined, false],
  ['an empty object', {}, false],
  ['a false marker', { homeScreen: false }, false],
  ['a string marker', { homeScreen: 'true' }, false],
  ['a string', 'homeScreen', false],
])('recognizes %s', (_name, state, expected) => {
  expect(isHomeScreenState(state)).toBe(expected);
});
