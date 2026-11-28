import { operation, withOperation } from './operation-receipt';
import { eventInput, targets } from '../../shared/event-input';
import { operatorName } from '../security/answer-policy';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, sessionBindings } from '../security/session';

export const eligible = `m.team_id=?1 AND m.status='active' AND CASE ?2
  WHEN 'all' THEN 1 WHEN 'grades' THEN m.grade IN(SELECT value FROM json_each(?3))
  WHEN 'groups' THEN m.group_name IN(SELECT value FROM json_each(?3))
  WHEN 'members' THEN m.id IN(SELECT value FROM json_each(?3)) ELSE 0 END`;

export const rowJSON = `json_object('id',e.id,'title',e.title,'eventType',e.event_type,'eventDate',e.event_date,'meetingTime',e.meeting_time,'startTime',e.start_time,'endTime',e.end_time,'location',e.location,'mapUrl',e.map_url,'opponent',e.opponent,'description',e.description,'responseDeadline',e.response_deadline,'carpoolEnabled',e.carpool_enabled,'lunchEnabled',e.lunch_enabled,'targetType',e.target_type,'targetFilter',json(e.target_filter),'status',e.status,'deletedAt',e.deleted_at)`;

export const createEvent = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const parsed = eventInput.safeParse(await c.req.json().catch(() => null));
  const names = operatorName(c.req.header('X-Operator-Name'));
  if (!parsed.success || names === undefined)
    return failure(c, 'INVALID_REQUEST');
  const event = parsed.data;
  const target = targets.safeParse(event);
  if (!target.success) return failure(c, 'VALIDATION_ERROR');
  const { targetType, targetFilter } = target.data;
  if (
    targetFilter &&
    new Set<string | number>(targetFilter).size !== targetFilter.length
  )
    return failure(c, 'VALIDATION_ERROR');
  const pending = await operation(c, event);
  if (pending.error) return pending.error;
  const { auditId, operationKey, fingerprint } = pending;
  return withOperation(c, operationKey, fingerprint, async () => {
    const filter = targetFilter ? JSON.stringify(targetFilter) : null;
    const team = actor.teamId;
    const db = c.env.DB,
      now = clock(),
      at = new Date(now).toISOString();
    const id = crypto.randomUUID();
    const identity = sessionBindings(actor, now);
    const [active, targetCount, staged, created, , , , audit] = await db.batch<{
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
          names ?? '（未設定）',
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
          `INSERT INTO events(id,team_id,title,event_type,event_date,meeting_time,start_time,end_time,location,map_url,opponent,description,response_deadline,carpool_enabled,lunch_enabled,target_type,target_filter,status,created_by,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM audit_logs WHERE id=?)`,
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
      db
        .prepare(
          `INSERT INTO event_lunch_menus(team_id,event_id,menu_number,name)
      SELECT team_id,?,menu_number,name FROM lunch_menus m WHERE m.team_id=? AND ?=1 AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?)`,
        )
        .bind(id, team, Number(event.lunchEnabled), auditId),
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
    if (audit.meta.changes !== 1) throw new Error('Event write not committed');
    return success(c, { id });
  });
};

export const deleteEvent = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal');
  const id = c.req.param('id');
  const db = c.env.DB;
  const names = operatorName(c.req.header('X-Operator-Name'));
  if (names === undefined || !id) return failure(c, 'INVALID_REQUEST');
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
        names ?? '（未設定）',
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
  const row = await c.env.DB.prepare(
    `SELECT ${rowJSON} AS json FROM events e WHERE team_id=? AND id=? AND deleted_at IS NULL`,
  )
    .bind(actor.teamId, id)
    .first<string>('json');
  if (!row) return failure(c, 'NOT_FOUND');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const { id: _id, deletedAt: _deleted, ...value } = JSON.parse(row);
  void _id;
  void _deleted;
  return success(
    c,
    eventInput.parse({
      ...value,
      carpoolEnabled: !!value.carpoolEnabled,
      lunchEnabled: !!value.lunchEnabled,
    }),
  );
}
