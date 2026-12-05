import {
  answerLunchOrders,
  type AnswerPatch,
  type AnswerValues,
  type LunchOrder,
} from '../../shared/schemas';

function mergeLunch(
  previous: AnswerValues,
  patch: AnswerPatch,
  leaving: boolean,
): LunchOrder[] | null {
  if (patch.lunchOrders !== undefined)
    return [...patch.lunchOrders].sort((a, b) => a.menuNumber - b.menuNumber);

  const previousOrders = answerLunchOrders(previous);
  const hasScalarChange =
    patch.lunchType !== undefined || patch.lunchQuantity !== undefined;
  if (previousOrders.length > 1)
    return leaving || hasScalarChange ? null : previousOrders;
  if (!leaving && !hasScalarChange) return previousOrders;

  const menuNumber = patch.lunchType ?? (leaving ? 0 : previous.lunchType);
  const quantity =
    patch.lunchQuantity ?? (menuNumber === 0 ? 0 : previous.lunchQuantity || 1);
  if ((menuNumber === 0) !== (quantity === 0)) return null;
  return menuNumber === 0 ? [] : [{ menuNumber, quantity }];
}

export function mergeAnswer(
  previous: AnswerValues,
  patch: AnswerPatch,
  enabled: { carpoolEnabled: boolean; lunchEnabled: boolean },
):
  | (AnswerValues & { lunchOrders: LunchOrder[]; remarks: string | null })
  | null {
  const attendance = patch.attendance ?? previous.attendance;
  const leaving = previous.attendance === 'present' && attendance !== 'present';
  const carpool = patch.carpool ?? (leaving ? 'unanswered' : previous.carpool);
  const lunchOrders = mergeLunch(previous, patch, leaving);
  if (
    (!enabled.carpoolEnabled || attendance !== 'present') &&
    carpool !== 'unanswered'
  )
    return null;
  if (
    !lunchOrders ||
    ((!enabled.lunchEnabled || attendance !== 'present') && lunchOrders.length)
  )
    return null;
  const [first] = lunchOrders;
  const remarks =
    patch.remarks === undefined
      ? (previous.remarks ?? null)
      : patch.remarks?.trim() || null;
  return {
    attendance,
    carpool,
    lunchType: first?.menuNumber ?? 0,
    lunchQuantity: first?.quantity ?? 0,
    lunchOrders,
    remarks,
  };
}
