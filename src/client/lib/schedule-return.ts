import { isEventType } from '../../shared/event-input';
import { validMonth } from '../../shared/jst';

export function scheduleReturn(query: URLSearchParams) {
  const month = query.get('month');
  if (!month || !validMonth(month)) return undefined;

  const result = new URLSearchParams({ month });
  const type = query.get('type');
  if (type && isEventType(type)) result.set('type', type);
  if (query.get('view') === 'calendar') result.set('view', 'calendar');
  return result;
}
