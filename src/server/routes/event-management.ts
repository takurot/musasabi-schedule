import { operation, withOperation } from './operation-receipt';
import {
  createEventInput,
  eventInput,
  managedEventInput,
  targets,
} from '../../shared/event-input';
import {
  dayDifference,
  occurrenceDates,
  shiftDeadline,
} from '../../shared/recurrence';
import { eventMenuSnapshot, saveEventLunchMenus } from './event-lunch-menus';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, digest, sessionBindings } from '../security/session';
import { recordEventNotifications } from '../services/event-notifications';

export const eligible = `m.team_id=?1 AND m.status='active' AND CASE ?2
  WHEN 'all' THEN 1 WHEN 'grades' THEN m.grade IN(SELECT value FROM json_each(?3))
  WHEN 'groups' THEN m.group_name IN(SELECT value FROM json_each(?3))
  WHEN 'members' THEN m.id IN(SELECT value FROM json_each(?3)) ELSE 0 END`;

export const rowJSON = `json_object('id',e.id,'title',e.title,'eventType',e.event_type,'eventDate',e.event_date,'meetingTime',e.meeting_time,'startTime',e.start_time,'endTime',e.end_time,'location',e.location,'mapUrl',e.map_url,'opponent',e.opponent,'description',e.description,'responseDeadline',e.response_deadline,'carpoolEnabled',e.carpool_enabled,'lunchEnabled',e.lunch_enabled,'targetType',e.target_type,'targetFilter',json(e.target_filter),'status',e.status,'deletedAt',e.deleted_at,'lunchMenus',json(${eventMenuSnapshot}))`;

export const recurrenceEditBaseline = (snapshot: string, updatedAt: string) =>
  digest(JSON.stringify([snapshot, updatedAt]));

export const createEvent = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const parsed = createEventInput.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return failure(c, 'INVALID_REQUEST');
  const { recurrence, ...event } = parsed.data;
  if (event.eventLunchMenus && !event.lunchEnabled)
    return failure(c, 'VALIDATION_ERROR');
  const target = targets.safeParse(event);
  if (!target.success) return failure(c, 'VALIDATION_ERROR');
  const { targetType, targetFilter } = target.data;
  if (
    targetFilter &&
    new Set<string | number>(targetFilter).size !== targetFilter.length
  )
    return failure(c, 'VALIDATION_ERROR');
  const pending = await operation(c, parsed.data);
  if (pending.error) return pending.error;
  const { auditId, operationKey, fingerprint } = pending;
  if (recurrence) {
    const dates = occurrenceDates(event.eventDate, recurrence);
    if (!dates) return failure(c, 'VALIDATION_ERROR');
    const occurrences = dates.map(
      (date, index) =>
        [
          crypto.randomUUID(),
          index === 0 ? auditId : crypto.randomUUID(),
          date,
          event.responseDeadline
            ? shiftDeadline(
                event.responseDeadline,
                dayDifference(date, event.eventDate),
              )
            : null,
        ] as const,
    );
    if (
      event.responseDeadline &&
      occurrences.some(([, , , deadline]) => deadline === null)
    )
      return failure(c, 'VALIDATION_ERROR');
    return withOperation(c, operationKey, fingerprint, () =>
      createSeries(c, {
        event,
        recurrence,
        occurrences,
        target: target.data,
        name: actor.loginName,
        receipt: pending,
        now: clock(),
      }),
    );
  }
  return withOperation(c, operationKey, fingerprint, async () => {
    const filter = targetFilter ? JSON.stringify(targetFilter) : null;
    const team = actor.teamId;
    const db = c.env.DB,
      now = clock(),
      at = new Date(now).toISOString();
    const id = crypto.randomUUID();
    const identity = sessionBindings(actor, now);
    const [active, targetCount, staged, created] = await db.batch<{
      active?: number;
      matches?: number;
    }>([
      db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
      db
        .prepare(`SELECT count(*) AS matches FROM members m WHERE ${eligible}`)
        .bind(team, targetType, filter),
      db
        .prepare(
          `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,created_at,operation_key)
       SELECT ?,?,?,?,'create','event',?,?,? WHERE ${currentSession}
       AND (SELECT count(*) FROM members m WHERE m.team_id=? AND m.status='active')<=500
       AND (? != 'members' OR (SELECT count(*) FROM members WHERE team_id=? AND status='active' AND id IN (SELECT value FROM json_each(?)))=?)`,
        )
        .bind(
          auditId,
          team,
          actor.loginId,
          actor.loginName,
          id,
          at,
          operationKey,
          ...identity,
          team,
          targetType,
          team,
          filter,
          targetFilter?.length ?? 0,
        ),
      db
        .prepare(
          `INSERT INTO events(id,team_id,title,event_type,event_date,meeting_time,start_time,end_time,location,map_url,opponent,description,response_deadline,carpool_enabled,lunch_enabled,lunch_menu_custom,target_type,target_filter,status,created_by,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM audit_logs WHERE id=?)`,
        )
        .bind(
          id,
          team,
          event.title,
          event.eventType,
          event.eventDate,
          event.meetingTime ?? null,
          event.startTime ?? null,
          event.endTime ?? null,
          event.location ?? null,
          event.mapUrl ?? null,
          event.opponent ?? null,
          event.description ?? null,
          event.responseDeadline ?? null,
          Number(event.carpoolEnabled),
          Number(event.lunchEnabled),
          Number(!!event.eventLunchMenus),
          targetType,
          filter,
          event.status,
          actor.loginId,
          at,
          at,
          auditId,
        ),
      db
        .prepare(
          "SELECT CASE WHEN changes()!=1 AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?) THEN json('invalid') END",
        )
        .bind(auditId),
      db
        .prepare(
          `INSERT INTO event_participants(team_id,event_id,member_id)
      SELECT m.team_id,?4,m.id FROM members m WHERE ${eligible} AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?5)`,
        )
        .bind(team, targetType, filter, id, auditId),
      ...(event.lunchEnabled
        ? saveEventLunchMenus(db, team, [id], auditId, event.eventLunchMenus)
        : []),
      db
        .prepare(
          `UPDATE audit_logs SET after_json=(SELECT CASE WHEN ? IS NULL THEN ${rowJSON}
           ELSE json_set(${rowJSON},'$.operationDigest',?,'$.result',json_object('id',e.id)) END
           FROM events e WHERE e.team_id=? AND e.id=?) WHERE id=?`,
        )
        .bind(fingerprint, fingerprint, team, id, auditId),
      db
        .prepare(
          "SELECT CASE WHEN changes()!=1 AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?) THEN json('invalid') END",
        )
        .bind(auditId),
      db
        .prepare(
          "SELECT CASE WHEN EXISTS(SELECT 1 FROM audit_logs WHERE id=? AND after_json IS NULL) THEN json('invalid') END",
        )
        .bind(auditId),
      ...recordEventNotifications(db, team, [auditId], now),
    ]);
    if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
    if (
      targetType === 'members' &&
      targetCount.results[0]?.matches !== targetFilter?.length
    )
      return failure(c, 'VALIDATION_ERROR');
    if (!staged.meta.changes) return failure(c, 'VALIDATION_ERROR');
    if (created.meta.changes !== 1)
      throw new Error('Event write not committed');
    return success(c, { id });
  });
};

type Recurrence = NonNullable<
  ReturnType<typeof createEventInput.parse>['recurrence']
>;
type Occurrence = readonly [
  id: string,
  auditId: string,
  date: string,
  deadline: string | null,
];

async function createSeries(
  c: Ctx,
  {
    event,
    recurrence,
    occurrences,
    target,
    name,
    receipt,
    now,
  }: {
    event: ReturnType<typeof eventInput.parse>;
    recurrence: Recurrence;
    occurrences: Occurrence[];
    target: ReturnType<typeof targets.parse>;
    name: string;
    receipt: {
      auditId: string;
      operationKey: string | null;
      fingerprint: string | null;
    };
    now: number;
  },
) {
  const actor = c.get('principal');
  const { teamId, loginId } = actor;
  const { DB: db } = c.env;
  const { auditId, operationKey, fingerprint } = receipt;
  const { targetType, targetFilter } = target;
  const filter = targetFilter ? JSON.stringify(targetFilter) : null;
  const identity = sessionBindings(actor, now);
  const at = new Date(now).toISOString();
  const recurrenceId = crypto.randomUUID();
  const id = occurrences[0][0];
  const rows = JSON.stringify(occurrences);
  const marker = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';
  const requireChanges = (count: number) =>
    db
      .prepare(
        `SELECT CASE WHEN changes()!=? AND ${marker} THEN json('invalid') END`,
      )
      .bind(count, auditId);
  const enabledLunch = Number(event.lunchEnabled);
  const [active, staged] = await db.batch<{ active?: number }>([
    db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
    db
      .prepare(
        `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,created_at,operation_key)
      SELECT ?,?,?,?,'create','event',?,?,? WHERE ${currentSession}
      AND (SELECT count(*) FROM members WHERE team_id=? AND status='active')<=500
      AND (? != 'members' OR (SELECT count(*) FROM members WHERE team_id=? AND status='active' AND id IN (SELECT value FROM json_each(?)))=?)`,
      )
      .bind(
        auditId,
        teamId,
        loginId,
        name,
        id,
        at,
        operationKey,
        ...identity,
        teamId,
        targetType,
        teamId,
        filter,
        targetFilter?.length ?? 0,
      ),
    db
      .prepare(
        `INSERT INTO event_recurrences(id,team_id,frequency,weekdays,start_date,end_date)
      SELECT ?,?,?,?,?,? WHERE ${marker}`,
      )
      .bind(
        recurrenceId,
        teamId,
        recurrence.frequency,
        JSON.stringify(recurrence.weekdays),
        event.eventDate,
        recurrence.endDate,
        auditId,
      ),
    requireChanges(1),
    db
      .prepare(
        `INSERT INTO events(id,team_id,title,event_type,event_date,meeting_time,start_time,end_time,location,map_url,opponent,description,response_deadline,carpool_enabled,lunch_enabled,lunch_menu_custom,target_type,target_filter,status,created_by,created_at,updated_at,recurrence_id)
      SELECT json_extract(o.value,'$[0]'),?,?,?,json_extract(o.value,'$[2]'),?,?,?,?,?,?,?,json_extract(o.value,'$[3]'),?,?,?,?,?,?,?,?,?,?
      FROM json_each(?) o WHERE ${marker}`,
      )
      .bind(
        teamId,
        event.title,
        event.eventType,
        event.meetingTime ?? null,
        event.startTime ?? null,
        event.endTime ?? null,
        event.location ?? null,
        event.mapUrl ?? null,
        event.opponent ?? null,
        event.description ?? null,
        Number(event.carpoolEnabled),
        enabledLunch,
        Number(!!event.eventLunchMenus),
        targetType,
        filter,
        event.status,
        loginId,
        at,
        at,
        recurrenceId,
        rows,
        auditId,
      ),
    requireChanges(occurrences.length),
    db
      .prepare(
        `INSERT INTO event_participants(team_id,event_id,member_id)
      SELECT m.team_id,json_extract(o.value,'$[0]'),m.id FROM members m CROSS JOIN json_each(?4) o
      WHERE ${eligible} AND ${marker}`,
      )
      .bind(teamId, targetType, filter, rows, auditId),
    db
      .prepare(
        `SELECT CASE WHEN changes() != (SELECT count(*) FROM members m WHERE ${eligible}) * ?4
      AND ${marker} THEN json('invalid') END`,
      )
      .bind(teamId, targetType, filter, occurrences.length, auditId),
    ...(event.lunchEnabled
      ? saveEventLunchMenus(
          db,
          teamId,
          occurrences.map(([eventId]) => eventId),
          auditId,
          event.eventLunchMenus,
        )
      : []),
    db
      .prepare(
        `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,after_json,created_at)
      SELECT json_extract(o.value,'$[1]'),e.team_id,?,?,'create','event',e.id,${rowJSON},?
      FROM json_each(?) o JOIN events e ON e.id=json_extract(o.value,'$[0]')
      WHERE e.team_id=? AND o.key>0 AND ${marker}`,
      )
      .bind(loginId, name, at, rows, teamId, auditId),
    requireChanges(occurrences.length - 1),
    db
      .prepare(
        `UPDATE audit_logs SET after_json=(SELECT CASE WHEN ? IS NULL THEN ${rowJSON}
      ELSE json_set(${rowJSON},'$.operationDigest',?,'$.result',json_object('id',e.id)) END
      FROM events e WHERE e.team_id=? AND e.id=?) WHERE id=?`,
      )
      .bind(fingerprint, fingerprint, teamId, id, auditId),
    requireChanges(1),
    db
      .prepare(
        "SELECT CASE WHEN EXISTS(SELECT 1 FROM audit_logs WHERE id=? AND after_json IS NULL) THEN json('invalid') END",
      )
      .bind(auditId),
    ...recordEventNotifications(
      db,
      teamId,
      occurrences.map(([, noticeAuditId]) => noticeAuditId),
      now,
    ),
  ]);
  if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
  if (!staged.meta.changes) return failure(c, 'VALIDATION_ERROR');
  return success(c, { id });
}

export const deleteEvent = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal');
  const id = c.req.param('id');
  const db = c.env.DB;
  if (!id) return failure(c, 'INVALID_REQUEST');
  const now = clock(),
    at = new Date(now).toISOString(),
    receipt = crypto.randomUUID();
  const identity = sessionBindings(actor, now);
  const [active, exists, , write] = await db.batch<{
    active?: number;
    found?: number;
  }>([
    db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
    db
      .prepare(
        'SELECT 1 AS found FROM events WHERE team_id=? AND id=? AND deleted_at IS NULL',
      )
      .bind(actor.teamId, id),
    db
      .prepare(
        `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at)
      SELECT ?,e.team_id,?,?,'delete','event',e.id,${rowJSON},json_set(${rowJSON},'$.deletedAt',?),? FROM events e
      WHERE e.team_id=? AND e.id=? AND e.deleted_at IS NULL AND ?='admin' AND ${currentSession}`,
      )
      .bind(
        receipt,
        actor.loginId,
        actor.loginName,
        at,
        at,
        actor.teamId,
        id,
        actor.role,
        ...identity,
      ),
    db
      .prepare(
        'UPDATE events SET deleted_at=?,updated_at=? WHERE team_id=? AND id=? AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?)',
      )
      .bind(at, at, actor.teamId, id, receipt),
    db
      .prepare(
        "SELECT CASE WHEN changes() != 1 AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?) THEN json('invalid') END",
      )
      .bind(receipt),
  ]);
  if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
  if (!exists.results[0]?.found) return failure(c, 'NOT_FOUND');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  if (write.meta.changes !== 1) throw new Error('Event write not committed');
  return success(c, { id });
};

export async function eventEditData(c: Ctx) {
  const actor = c.get('principal'),
    id = c.req.param('id');
  const includeRecurrence = c.req.query('includeRecurrence') === '1';
  const recurrenceField = includeRecurrence
    ? `, (SELECT r.id FROM event_recurrences r WHERE r.team_id=e.team_id AND r.id=e.recurrence_id) AS recurrenceId,
       (SELECT json_group_array(json_array(event_date,response_deadline)) FROM (
         SELECT event_date,response_deadline FROM events occurrence
         WHERE occurrence.team_id=e.team_id AND occurrence.recurrence_id=e.recurrence_id
         AND occurrence.deleted_at IS NULL AND occurrence.response_deadline IS NOT NULL
         ORDER BY event_date,response_deadline LIMIT 100)) AS recurrenceDeadlines`
    : '';
  const row = await c.env.DB.prepare(
    `SELECT ${rowJSON} AS json, e.updated_at AS updatedAt${recurrenceField} FROM events e WHERE team_id=? AND id=? AND deleted_at IS NULL`,
  )
    .bind(actor.teamId, id)
    .first<{
      json: string;
      updatedAt: string;
      recurrenceId?: string | null;
      recurrenceDeadlines?: string;
    }>();
  if (!row) return failure(c, 'NOT_FOUND');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const {
    id: _id,
    deletedAt: _deleted,
    lunchMenus: _menus,
    ...value
  } = JSON.parse(row.json);
  void _id;
  void _deleted;
  void _menus;
  const input = {
    ...value,
    carpoolEnabled: !!value.carpoolEnabled,
    lunchEnabled: !!value.lunchEnabled,
  };
  if (!includeRecurrence) return success(c, eventInput.parse(input));
  const recurrenceId = row.recurrenceId ?? null;
  const editBaseline = await recurrenceEditBaseline(row.json, row.updatedAt);
  return success(
    c,
    managedEventInput.parse({
      ...input,
      recurrenceId,
      editBaseline,
      ...(recurrenceId &&
        row.recurrenceDeadlines && {
          recurrenceDeadlines: JSON.parse(row.recurrenceDeadlines),
        }),
    }),
  );
}
