export const attendanceValue = (prefix = '') =>
  `coalesce(${prefix}attendance_detail,${prefix}attendance)`;

export const carpoolValue = (prefix = '') =>
  `coalesce(${prefix}carpool_detail,${prefix}carpool)`;
