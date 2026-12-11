import { describe, expect, test } from 'vitest';
import { eventResponseState } from '../../src/client/lib/event-response';

describe('event response state', () => {
  const event = {
    status: 'scheduled' as const,
    eventDate: '2026-12-06',
    endTime: null,
    responseDeadline: null,
  };
  const now = Date.parse('2026-12-06T10:00:00+09:00');

  test('keeps a scheduled event open through the end of its JST date', () => {
    expect(eventResponseState(event, now)).toBe('open');
    expect(
      eventResponseState(event, Date.parse('2026-12-07T00:00:00+09:00')),
    ).toBe('finished');
  });

  test('preserves explicitly closed and cancelled events', () => {
    for (const status of ['finished', 'cancelled'] as const) {
      expect(eventResponseState({ ...event, status }, now)).toBe(status);
    }
  });

  test('honors existing end times and deadlines at the boundary', () => {
    expect(eventResponseState({ ...event, endTime: '10:00' }, now)).toBe(
      'finished',
    );
    expect(
      eventResponseState(
        { ...event, responseDeadline: '2026-12-06T01:00:00.000Z' },
        now,
      ),
    ).toBe('deadline');
  });
});
