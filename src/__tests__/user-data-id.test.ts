import { INVALID_USER_DATA_ID, isUserDataId, parseUserDataId, requireUserDataId } from 'src/util/user-data-id';

describe('user data id', () => {
  it.each([1, 12, Number.MAX_SAFE_INTEGER])('accepts the positive safe integer %p', (value) => {
    expect(isUserDataId(value)).toBe(true);
    expect(requireUserDataId(value)).toBe(value);
  });

  it.each([NaN, 0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1, '12', undefined, null])('refuses %p', (value) => {
    expect(isUserDataId(value)).toBe(false);
  });

  it.each([NaN, 0, -3, 2.5])('throws before a request is built for %p', (value) => {
    expect(() => requireUserDataId(value)).toThrow(INVALID_USER_DATA_ID);
  });

  it.each([
    ['1', 1],
    ['12', 12],
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
  ])('parses the route id %p', (value, expected) => {
    expect(parseUserDataId(value)).toBe(expected);
  });

  it.each([
    undefined,
    '',
    'NaN',
    'undefined',
    'abc',
    '0',
    '007',
    '-1',
    '1.5',
    '1e3',
    ' 12',
    '12 ',
    '0x1f',
    '9007199254740992',
  ])('parses no id from the route id %p', (value) => {
    expect(parseUserDataId(value)).toBeUndefined();
  });
});
