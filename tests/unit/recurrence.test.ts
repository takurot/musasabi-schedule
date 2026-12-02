import { describe, expect, it } from 'vitest';
import {
  dayDifference,
  occurrenceDates,
  shiftDate,
  shiftDeadline,
} from '../../src/shared/recurrence';
import { eventRecurrenceInput } from '../../src/shared/event-input';

describe('event recurrence calendar', () => {
  it('uses selected JST weekdays and includes both ends of the period', () => {
    expect(
      occurrenceDates('2026-12-05', {
        frequency: 'weekly',
        weekdays: [6, 0],
        endDate: '2026-12-13',
      }),
    ).toEqual(['2026-12-05', '2026-12-06', '2026-12-12', '2026-12-13']);
  });

  it('anchors biweekly recurrence to Monday of the start week', () => {
    expect(
      occurrenceDates('2026-12-06', {
        frequency: 'biweekly',
        weekdays: [0, 1],
        endDate: '2026-12-28',
      }),
    ).toEqual(['2026-12-06', '2026-12-14', '2026-12-20', '2026-12-28']);
  });

  it('uses the weekday ordinal from the start day and skips missing fifth days', () => {
    expect(
      occurrenceDates('2026-01-29', {
        frequency: 'monthly',
        weekdays: [4, 5],
        endDate: '2026-05-31',
      }),
    ).toEqual(['2026-01-29', '2026-01-30', '2026-04-30', '2026-05-29']);
  });

  it('clamps the leap day anniversary and rejects invalid dates and empty series', () => {
    const weekly = { frequency: 'weekly', weekdays: [4] } as const;
    expect(
      occurrenceDates('2028-02-29', {
        ...weekly,
        weekdays: [...weekly.weekdays],
        endDate: '2029-02-28',
      }),
    ).toHaveLength(52);
    expect(
      occurrenceDates('2028-02-29', {
        ...weekly,
        weekdays: [4],
        endDate: '2029-03-01',
      }),
    ).toBeNull();
    expect(
      occurrenceDates('2026-12-05', {
        ...weekly,
        weekdays: [4],
        endDate: '2026-12-04',
      }),
    ).toBeNull();
    expect(
      occurrenceDates('2026-12-05', {
        ...weekly,
        weekdays: [4],
        endDate: '2026-12-06',
      }),
    ).toBeNull();
    expect(
      occurrenceDates('2026-02-29', {
        ...weekly,
        weekdays: [4],
        endDate: '2026-03-05',
      }),
    ).toBeNull();
  });

  it('allows precisely 100 events and rejects the next occurrence', () => {
    const weekly = {
      frequency: 'weekly',
      weekdays: [0, 1, 2, 3, 4, 5, 6],
    } as const;
    expect(
      occurrenceDates('2026-01-01', {
        ...weekly,
        weekdays: [...weekly.weekdays],
        endDate: '2026-04-10',
      }),
    ).toHaveLength(100);
    expect(
      occurrenceDates('2026-01-01', {
        ...weekly,
        weekdays: [...weekly.weekdays],
        endDate: '2026-04-11',
      }),
    ).toBeNull();
  });

  it('validates distinct weekday selection at the request boundary', () => {
    for (const weekdays of [[], [1, 1], [-1], [7], [2.5]]) {
      expect(
        eventRecurrenceInput.safeParse({
          frequency: 'weekly',
          weekdays,
          endDate: '2026-12-12',
        }).success,
      ).toBe(false);
    }
    expect(
      eventRecurrenceInput.safeParse({
        frequency: 'weekly',
        weekdays: [0, 6],
        endDate: '2026-12-12',
      }).success,
    ).toBe(true);
  });

  it('shifts dates and deadlines by whole calendar days', () => {
    expect(dayDifference('2026-12-07', '2026-12-05')).toBe(2);
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDate('2026-12-01', -1)).toBe('2026-11-30');
    expect(shiftDate('9999-12-31', 1)).toBeNull();
    expect(shiftDeadline('2026-12-04T18:00:00Z', 2)).toBe(
      '2026-12-06T18:00:00.000Z',
    );
    expect(shiftDeadline('2026-12-04T18:00:00.123456Z', 2)).toBe(
      '2026-12-06T18:00:00.123456Z',
    );
    expect(shiftDeadline('9999-12-31T00:00:00Z', 1)).toBeNull();
  });
});
