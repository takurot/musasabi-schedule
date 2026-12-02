// Before/after snapshots share a projection. The operation receipt is
// metadata, and array order does not change who an event targets.
function comparableEvent(snapshot: string) {
  const payload = `json_remove(${snapshot},'$.operationDigest','$.result')`;
  return `CASE WHEN json_type(${snapshot},'$.targetFilter')='array'
    THEN json_set(${payload},'$.targetFilter',json(
      (SELECT json_group_array(value) FROM (
        SELECT DISTINCT value,type FROM json_each(${snapshot},'$.targetFilter') ORDER BY type,value
      ))
    )) ELSE ${payload} END`;
}

export function recordEventNotifications(
  db: D1Database,
  teamId: string,
  auditIds: string[],
  now: number,
): D1PreparedStatement[] {
  const candidates = `WITH candidates AS (
    SELECT a.team_id,a.entity_id AS event_id,a.id AS source_key,
      CASE
        WHEN a.action='create' THEN 'event_created'
        WHEN json_extract(a.before_json,'$.status') IS NOT 'cancelled'
          AND json_extract(a.after_json,'$.status')='cancelled' THEN 'event_cancelled'
        WHEN (${comparableEvent('a.before_json')}) IS NOT (${comparableEvent('a.after_json')})
          THEN 'event_changed'
      END AS kind
    FROM audit_logs a JOIN events e ON e.team_id=a.team_id AND e.id=a.entity_id
    WHERE a.team_id=? AND a.id IN (SELECT value FROM json_each(?))
      AND a.entity_type='event' AND a.after_json IS NOT NULL AND e.deleted_at IS NULL
      AND (a.action='create' OR (a.action IN ('update','reschedule') AND a.before_json IS NOT NULL))
  )`;
  const auditSelection = [teamId, JSON.stringify(auditIds)] as const;
  return [
    db
      .prepare(
        `${candidates}
      INSERT INTO event_notifications(team_id,event_id,source_key,kind,created_at)
      SELECT team_id,event_id,source_key,kind,? FROM candidates WHERE kind IS NOT NULL
      ON CONFLICT(team_id,event_id,kind,source_key) DO NOTHING`,
      )
      .bind(...auditSelection, now),
    db
      .prepare(
        `${candidates}
      SELECT CASE WHEN EXISTS(
        SELECT 1 FROM candidates c WHERE c.kind IS NOT NULL AND NOT EXISTS(
          SELECT 1 FROM event_notifications n
          WHERE n.team_id=c.team_id AND n.event_id=c.event_id AND n.kind=c.kind AND n.source_key=c.source_key
        )
      ) THEN json('invalid') END`,
      )
      .bind(...auditSelection),
  ];
}
