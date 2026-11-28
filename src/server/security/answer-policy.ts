// The same predicate drives read editability and the final D1 write decision.
// `e` is the current event row; `role` and `now` are bound SQL operands.
export function answerDenial(role: string, now: string) {
  const milliseconds = (value: string) =>
    `CAST(round(unixepoch(${value},'subsec')*1000) AS INTEGER)`;
  const eventEnd = milliseconds(
    "e.event_date || 'T' || coalesce(e.end_time || ':00','23:59:59') || '+09:00'",
  );
  const deadline = milliseconds('e.response_deadline');
  return `(SELECT CASE WHEN policy_role='admin' THEN NULL
    WHEN e.status='cancelled' OR ${eventEnd} IS NULL OR policy_now>=${eventEnd} THEN 'EVENT_CLOSED'
    WHEN e.response_deadline IS NOT NULL AND (${deadline} IS NULL OR policy_now>=${deadline}) THEN 'DEADLINE_EXCEEDED'
    ELSE NULL END FROM (SELECT ${role} AS policy_role, ${now} AS policy_now))`;
}

export function operatorName(header: string | undefined) {
  if (header === undefined || header === '') return null;
  if (!/^[\x20-\x7E]+$/.test(header)) return undefined;
  try {
    const value = decodeURIComponent(header);
    if (/\p{Cc}/u.test(value) || [...value].length > 20) return undefined;
    return value.trim() || null;
  } catch {
    return undefined;
  }
}
