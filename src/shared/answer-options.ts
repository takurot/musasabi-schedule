export const attendanceOptions = [
  'unanswered',
  'present',
  'late',
  'early',
  'absent',
] as const;
export const attendanceDetails = ['late', 'early'] as const;

export const carpoolDetails = ['outbound', 'return', 'round_trip'] as const;
export const carpoolOptions = [
  'unanswered',
  'required',
  ...carpoolDetails,
  'not_required',
] as const;

export const attendanceLabels = {
  unanswered: '未回答',
  present: '出席',
  late: '遅刻',
  early: '早退',
  absent: '欠席',
} satisfies Record<(typeof attendanceOptions)[number], string>;

export const carpoolLabels = {
  unanswered: '未回答',
  required: '必要（区分未指定）',
  outbound: '行きのみ',
  return: '帰りのみ',
  round_trip: '往復',
  not_required: '不要',
} satisfies Record<(typeof carpoolOptions)[number], string>;

export const isAttending = (status: (typeof attendanceOptions)[number]) =>
  status === 'present' || status === 'late' || status === 'early';
export const isRideRequested = (status: (typeof carpoolOptions)[number]) =>
  status !== 'unanswered' && status !== 'not_required';

// Apply this display default only when the participant is eligible for a ride.
export const rideWithDefault = (status: (typeof carpoolOptions)[number]) =>
  status === 'unanswered' ? 'not_required' : status;
