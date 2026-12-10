import type { EventDetail } from '../../shared/schemas';

export function eventResponseState(
  event: Pick<
    EventDetail,
    'status' | 'eventDate' | 'endTime' | 'responseDeadline'
  >,
  now: number,
): 'open' | 'deadline' | 'finished' | 'cancelled' {
  if (event.status !== 'scheduled') return event.status;
  const end = Date.parse(
    `${event.eventDate}T${event.endTime ? `${event.endTime}:00` : '23:59:59'}+09:00`,
  );
  if (!Number.isFinite(end) || now >= end) return 'finished';
  if (
    event.responseDeadline !== null &&
    !(now < Date.parse(event.responseDeadline))
  )
    return 'deadline';
  return 'open';
}
