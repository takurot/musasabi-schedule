export const attendanceBreakdownKeys = [
  'present',
  'late',
  'early',
  'absent',
  'unanswered',
] as const;

export const carpoolBreakdownKeys = [
  'outbound',
  'return',
  'round_trip',
  'required',
  'not_required',
  'unanswered',
] as const;

// API totals include the detailed responses in present and required.
export function attendanceBreakdown({
  present,
  late = 0,
  early = 0,
  absent,
  unanswered,
}: {
  present: number;
  late?: number;
  early?: number;
  absent: number;
  unanswered: number;
}) {
  return { present: present - late - early, late, early, absent, unanswered };
}

export function carpoolBreakdown({
  required,
  outbound = 0,
  returnOnly = 0,
  roundTrip = 0,
  notRequired,
  unanswered,
}: {
  required: number;
  outbound?: number;
  returnOnly?: number;
  roundTrip?: number;
  notRequired: number;
  unanswered: number;
}) {
  return {
    outbound,
    return: returnOnly,
    round_trip: roundTrip,
    required: required - outbound - returnOnly - roundTrip,
    not_required: notRequired,
    unanswered,
  };
}
