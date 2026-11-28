import type { AnswerValues, ConfirmedAnswer } from '../../shared/schemas';

const answerColumns =
  'event_id AS eventId,member_id AS memberId,attendance,carpool,lunch_type AS lunchType,version,updated_at AS updatedAt';
const condition = `team_id=? AND event_id=? AND member_id=? AND excluded_at IS NULL
  AND EXISTS (SELECT 1 FROM events e WHERE e.team_id=event_participants.team_id AND e.id=event_participants.event_id AND e.deleted_at IS NULL)`;
export async function currentAnswer(
  db: D1Database,
  team: string,
  eventId: string,
  memberId: string,
) {
  return db
    .prepare(
      `SELECT ${answerColumns},
    (SELECT carpool_enabled FROM events e WHERE e.team_id=event_participants.team_id AND e.id=event_participants.event_id) AS carpoolEnabled,
    (SELECT lunch_enabled FROM events e WHERE e.team_id=event_participants.team_id AND e.id=event_participants.event_id) AS lunchEnabled
    FROM event_participants WHERE ${condition}`,
    )
    .bind(team, eventId, memberId)
    .first<ConfirmedAnswer & { carpoolEnabled: 0 | 1; lunchEnabled: 0 | 1 }>();
}
export async function saveAnswer(
  db: D1Database,
  team: string,
  eventId: string,
  memberId: string,
  version: number,
  values: AnswerValues,
) {
  const { attendance, carpool, lunchType } = values;
  return db
    .prepare(
      `UPDATE event_participants SET attendance=?,carpool=?,lunch_type=?,version=version+1,updated_at=?,updated_by_role='admin',updated_by_name=NULL
    WHERE ${condition} AND version=? RETURNING ${answerColumns}`,
    )
    .bind(
      attendance,
      carpool,
      lunchType,
      new Date().toISOString(),
      team,
      eventId,
      memberId,
      version,
    )
    .first<ConfirmedAnswer>();
}
