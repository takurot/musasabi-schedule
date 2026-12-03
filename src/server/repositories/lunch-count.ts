// Rows from older Workers leave the count NULL. An existing menu orders one portion.
export const lunchCount = (prefix = 'p.') =>
  `CASE WHEN ${prefix}lunch_type>0 THEN coalesce(${prefix}lunch_quantity,1) ELSE 0 END`;
