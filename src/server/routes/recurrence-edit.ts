import type { z } from 'zod';
import type { eventInput } from '../../shared/event-input';
import {
  dayDifference,
  shiftDate,
  shiftDeadline,
} from '../../shared/recurrence';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, sessionBindings } from '../security/session';
import { recordEventNotifications } from '../services/event-notifications';
import { rowJSON } from './event-management';
import { initializeLunchSnapshots } from './event-lunch-menus';

const targetIds = `(SELECT json_group_array(member_id) FROM (SELECT member_id FROM event_participants p
  WHERE p.team_id=e.team_id AND p.event_id=e.id AND p.excluded_at IS NULL ORDER BY member_id))`;
export const auditedEvent = `json_set(${rowJSON},'$.targetIds',json(${targetIds}))`;

const columns = {
  title: 'title',
  eventType: 'event_type',
  meetingTime: 'meeting_time',
  startTime: 'start_time',
  endTime: 'end_time',
  location: 'location',
  mapUrl: 'map_url',
  opponent: 'opponent',
  description: 'description',
  carpoolEnabled: 'carpool_enabled',
  lunchEnabled: 'lunch_enabled',
  status: 'status',
} as const;
type EventInput = z.infer<typeof eventInput>;
type Field = keyof typeof columns;
type StoredEvent = Record<Field, string | number | null> & {
  eventDate: string;
  responseDeadline: string | null;
};
type Occurrence = {
  id: string;
  recurrenceId: string;
  snapshot: string;
  updatedAt: string;
};

const timing = ['meetingTime', 'startTime', 'endTime'] as const;
const nextValue = (event: EventInput, field: Field) =>
  typeof event[field] === 'boolean'
    ? Number(event[field])
    : (event[field] ?? null);

export async function editRecurrence(
  c: Ctx,
  id: string,
  previous: Pick<Occurrence, 'snapshot' | 'updatedAt'>,
  changes: EventInput,
  provided: object,
  scope: 'following' | 'all',
  audit: {
    auditId: string;
    operationKey: string | null;
    fingerprint: string | null;
    operator: string;
  },
  clock: () => number,
) {
  const actor = c.get('principal');
  const team = actor.teamId;
  const db = c.env.DB;
  const occurrences = await db
    .prepare(
      `SELECT e.id,e.recurrence_id AS recurrenceId,${rowJSON} AS snapshot,e.updated_at AS updatedAt
       FROM events a JOIN event_recurrences r ON r.id=a.recurrence_id AND r.team_id=a.team_id
       JOIN events e ON e.recurrence_id=r.id AND e.team_id=r.team_id
       WHERE a.team_id=? AND a.id=? AND a.deleted_at IS NULL AND e.deleted_at IS NULL
       AND (?='all' OR e.event_date>=a.event_date) ORDER BY e.event_date,e.id LIMIT 101`,
    )
    .bind(team, id, scope)
    .all<Occurrence>();
  const rows = occurrences.results;
  const anchor = rows.find((row) => row.id === id);
  if (!anchor || rows.length > 100) return failure(c, 'VALIDATION_ERROR');
  if (
    anchor.snapshot !== previous.snapshot ||
    anchor.updatedAt !== previous.updatedAt
  )
    return failure(c, 'VERSION_CONFLICT');

  const before = JSON.parse(previous.snapshot) as StoredEvent;
  const fields = (Object.keys(columns) as Field[]).filter(
    (key) =>
      Object.hasOwn(provided, key) && nextValue(changes, key) !== before[key],
  );
  const delta = dayDifference(changes.eventDate, before.eventDate);
  const deadlineChanged =
    Object.hasOwn(provided, 'responseDeadline') &&
    (changes.responseDeadline ?? null) !== before.responseDeadline;
  const patches = [];
  for (const row of rows) {
    const event = JSON.parse(row.snapshot) as StoredEvent;
    const date = shiftDate(event.eventDate, delta);
    if (date === null) return failure(c, 'VALIDATION_ERROR');
    const deadline = deadlineChanged
      ? (changes.responseDeadline ?? null)
      : event.responseDeadline;
    const offset = deadlineChanged
      ? dayDifference(date, changes.eventDate)
      : delta;
    const shifted =
      deadline !== null && offset ? shiftDeadline(deadline, offset) : deadline;
    if (deadline !== null && shifted === null)
      return failure(c, 'VALIDATION_ERROR');
    const start = fields.includes('startTime')
      ? changes.startTime
      : event.startTime;
    const end = fields.includes('endTime') ? changes.endTime : event.endTime;
    if (typeof start === 'string' && typeof end === 'string' && start >= end)
      return failure(c, 'VALIDATION_ERROR');

    const rescheduled =
      delta !== 0 ||
      timing.some(
        (field) =>
          fields.includes(field) && nextValue(changes, field) !== event[field],
      );
    patches.push({
      id: row.id,
      auditId: row.id === id ? audit.auditId : crypto.randomUUID(),
      date,
      deadline: shifted,
      action: rescheduled ? 'reschedule' : 'update',
      carpoolChanged:
        rescheduled ||
        (['carpoolEnabled', 'status'] as const).some(
          (field) =>
            fields.includes(field) &&
            nextValue(changes, field) !== event[field],
        ),
    });
  }

  // Compare the exact snapshots and set inside the transaction. Group snapshot
  // arguments so even large event descriptions stay below D1's per-value limit.
  const guards = [];
  for (let i = 0; i < rows.length; i += 10) {
    const group = rows.slice(i, i + 10);
    guards.push({ rows: JSON.stringify(group), size: group.length });
  }
  const matchGroup = `(SELECT count(*) FROM events e JOIN json_each(?) s ON e.id=json_extract(s.value,'$.id')
    WHERE e.team_id=? AND e.recurrence_id=? AND e.updated_at=json_extract(s.value,'$.updatedAt')
    AND (${rowJSON})=json_extract(s.value,'$.snapshot'))=?`;
  const payload = JSON.stringify(patches);
  const setFields = fields.map((key) => `${columns[key]}=?,`).join('');
  const now = clock();
  const at = new Date(now).toISOString();
  const identity = sessionBindings(actor, now);
  const marker = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';
  const [active, staged, , updated] = await db.batch<{ active?: number }>([
    db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
    db
      .prepare(
        `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,created_at,operation_key)
         SELECT ?,e.team_id,?,?,?,'event',e.id,${auditedEvent},?,? FROM events e
         WHERE e.team_id=? AND e.id=? AND e.recurrence_id=? AND e.deleted_at IS NULL AND ${currentSession}
         AND EXISTS (SELECT 1 FROM event_recurrences r WHERE r.id=e.recurrence_id AND r.team_id=e.team_id)
         AND (SELECT count(*) FROM events s WHERE s.team_id=e.team_id AND s.recurrence_id=e.recurrence_id
           AND s.deleted_at IS NULL AND (?='all' OR s.event_date>=e.event_date))=?
         AND ${guards.map(() => matchGroup).join(' AND ')}`,
      )
      .bind(
        audit.auditId,
        actor.loginId,
        audit.operator,
        patches.find((patch) => patch.id === id)?.action ?? 'update',
        at,
        audit.operationKey,
        team,
        id,
        anchor.recurrenceId,
        ...identity,
        scope,
        rows.length,
        ...guards.flatMap(({ rows, size }) => [
          rows,
          team,
          anchor.recurrenceId,
          size,
        ]),
      ),
    db
      .prepare(
        `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,created_at)
         SELECT json_extract(p.value,'$.auditId'),e.team_id,?,?,json_extract(p.value,'$.action'),'event',e.id,${auditedEvent},?
         FROM events e JOIN json_each(?) p ON e.id=json_extract(p.value,'$.id')
         WHERE e.team_id=? AND e.recurrence_id=? AND e.id!=? AND ${marker}`,
      )
      .bind(
        actor.loginId,
        audit.operator,
        at,
        payload,
        team,
        anchor.recurrenceId,
        id,
        audit.auditId,
      ),
    db
      .prepare(
        `UPDATE events AS e SET ${setFields} event_date=json_extract(p.value,'$.date'),
         response_deadline=json_extract(p.value,'$.deadline'),updated_at=?
         FROM json_each(?) p WHERE e.id=json_extract(p.value,'$.id')
         AND e.team_id=? AND e.recurrence_id=? AND ${marker}`,
      )
      .bind(
        ...fields.map((key) => nextValue(changes, key)),
        at,
        payload,
        team,
        anchor.recurrenceId,
        audit.auditId,
      ),
    db
      .prepare(
        `SELECT CASE WHEN changes()!=? AND ${marker} THEN json('invalid') END`,
      )
      .bind(rows.length, audit.auditId),
    db
      .prepare(
        `UPDATE event_carpool_plans SET input=NULL WHERE team_id=? AND ${marker}
        AND event_id IN (SELECT value->>'$.id' FROM json_each(?) WHERE value->>'$.carpoolChanged'=1)`,
      )
      .bind(team, audit.auditId, payload),
    ...(fields.includes('lunchEnabled') && changes.lunchEnabled
      ? [
          initializeLunchSnapshots(
            db,
            patches.map(({ auditId }) => auditId),
            now,
          ),
        ]
      : []),
    db
      .prepare(
        `UPDATE audit_logs SET after_json=(SELECT CASE WHEN audit_logs.id=? AND ? IS NOT NULL
           THEN json_set(${auditedEvent},'$.operationDigest',?,'$.result',json_object('id',e.id))
           ELSE ${auditedEvent} END
           FROM events e WHERE e.team_id=audit_logs.team_id AND e.id=audit_logs.entity_id)
         WHERE id IN (SELECT json_extract(value,'$.auditId') FROM json_each(?)) AND ${marker}`,
      )
      .bind(
        audit.auditId,
        audit.fingerprint,
        audit.fingerprint,
        payload,
        audit.auditId,
      ),
    db
      .prepare(
        `SELECT CASE WHEN ${marker} AND (changes()!=? OR EXISTS(SELECT 1 FROM audit_logs
         WHERE id IN (SELECT json_extract(value,'$.auditId') FROM json_each(?)) AND after_json IS NULL))
         THEN json('invalid') END`,
      )
      .bind(audit.auditId, rows.length, payload),
    ...recordEventNotifications(
      db,
      team,
      patches.map(({ auditId }) => auditId),
      now,
    ),
  ]);
  if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
  if (!staged.meta.changes) return failure(c, 'VERSION_CONFLICT');
  if (updated.meta.changes !== rows.length)
    throw new Error('Series edit not committed');
  return success(c, { id });
}
