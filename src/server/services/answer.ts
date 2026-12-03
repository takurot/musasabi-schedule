import type { AnswerPatch, AnswerValues } from '../../shared/schemas';

export function mergeAnswer(
  previous: AnswerValues,
  patch: AnswerPatch,
  enabled: { carpoolEnabled: boolean; lunchEnabled: boolean },
): AnswerValues | null {
  const attendance = patch.attendance ?? previous.attendance;
  const leaving = previous.attendance === 'present' && attendance !== 'present';
  const carpool = patch.carpool ?? (leaving ? 'unanswered' : previous.carpool);
  const lunchType = patch.lunchType ?? (leaving ? 0 : previous.lunchType);
  const lunchQuantity =
    patch.lunchQuantity ?? (lunchType === 0 ? 0 : previous.lunchQuantity || 1);
  if ((lunchType === 0) !== (lunchQuantity === 0)) return null;
  if (
    (!enabled.carpoolEnabled || attendance !== 'present') &&
    carpool !== 'unanswered'
  )
    return null;
  if ((!enabled.lunchEnabled || attendance !== 'present') && lunchType !== 0)
    return null;
  return { attendance, carpool, lunchType, lunchQuantity };
}
