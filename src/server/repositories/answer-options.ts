export const attendanceValue = (prefix = '') =>
  `coalesce(${prefix}attendance_detail,${prefix}attendance)`;

export const carpoolValue = (prefix = '') =>
  `coalesce(${prefix}carpool_detail,${prefix}carpool)`;

export const carpoolWithDefault = (ride: string, eligible: string) =>
  `CASE WHEN ${eligible} THEN 'not_required' ELSE ${ride} END`;

export const effectiveCarpoolValue = (prefix: string, enabled: string) =>
  carpoolWithDefault(
    carpoolValue(prefix),
    `${enabled}=1 AND ${prefix}attendance='present' AND ${prefix}carpool='unanswered'`,
  );
