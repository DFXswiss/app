import { bucketOpensOverTime, formatRate, NO_VALUE, OPENS_HOURS_SHOWN } from 'src/util/newsletter.util';

describe('formatRate', () => {
  it.each([
    [0, '0.0%'],
    [1, '100.0%'],
    [0.4237, '42.4%'],
    [0.00049, '0.0%'],
    [0.0005, '0.1%'],
  ])('shows the factor %p as %p', (rate, text) => {
    expect(formatRate(rate)).toBe(text);
  });

  it('shows a dash for a rate the API could not compute', () => {
    expect(formatRate(null)).toBe(NO_VALUE);
    expect(NO_VALUE).toBe('–');
  });
});

describe('bucketOpensOverTime', () => {
  const hours = (count: number, opens = (hour: number) => hour + 1) =>
    Array.from({ length: count }, (_, hour) => ({ hour, uniqueOpens: opens(hour) }));

  it('shows the first twelve hours one by one', () => {
    expect(OPENS_HOURS_SHOWN).toBe(12);
  });

  it('returns nothing when there was no open', () => {
    expect(bucketOpensOverTime([])).toEqual({ hours: [], later: undefined });
  });

  it('keeps every hour up to the last hour with an open and has no later row', () => {
    expect(bucketOpensOverTime(hours(3))).toEqual({
      hours: [
        { hour: 0, uniqueOpens: 1 },
        { hour: 1, uniqueOpens: 2 },
        { hour: 2, uniqueOpens: 3 },
      ],
      later: undefined,
    });
  });

  it('keeps exactly twelve hours without a later row when hour 11 is the last', () => {
    const result = bucketOpensOverTime(hours(12));

    expect(result.hours).toHaveLength(12);
    expect(result.hours[11]).toEqual({ hour: 11, uniqueOpens: 12 });
    expect(result.later).toBeUndefined();
  });

  it('sums every hour from twelve on into the later row', () => {
    const result = bucketOpensOverTime(hours(15));

    expect(result.hours).toHaveLength(12);
    expect(result.hours.map((h) => h.hour)).toEqual(Array.from({ length: 12 }, (_, i) => i));
    expect(result.later).toBe(13 + 14 + 15);
  });

  it('shows a later row of 0 when the late hours have no opens', () => {
    expect(bucketOpensOverTime(hours(13, (hour) => (hour < 12 ? 1 : 0))).later).toBe(0);
  });

  it('fills gaps with 0 and does not depend on the order of the entries', () => {
    const result = bucketOpensOverTime([
      { hour: 20, uniqueOpens: 4 },
      { hour: 2, uniqueOpens: 5 },
      { hour: 0, uniqueOpens: 7 },
    ]);

    expect(result.hours).toEqual([
      { hour: 0, uniqueOpens: 7 },
      { hour: 1, uniqueOpens: 0 },
      { hour: 2, uniqueOpens: 5 },
      ...Array.from({ length: 9 }, (_, i) => ({ hour: i + 3, uniqueOpens: 0 })),
    ]);
    expect(result.later).toBe(4);
  });
});
