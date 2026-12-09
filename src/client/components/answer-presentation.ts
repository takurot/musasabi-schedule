import { carpoolLabels } from '../../shared/answer-options';

export const compactCarpoolLabels = {
  ...carpoolLabels,
  required: '区分未指定',
  outbound: '行き',
  return: '帰り',
  not_required: '-',
};
