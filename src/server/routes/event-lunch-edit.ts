import { eventLunchMenuEdit } from '../../shared/lunch-menu';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, digest, sessionBindings } from '../security/session';
import {
  eventMenuSnapshot,
  lunchMenuEditOpen,
  saveEventLunchMenus,
} from './event-lunch-menus';
import { operation, withOperation } from './operation-receipt';

const visible = 'e.team_id=? AND e.id=? AND e.deleted_at IS NULL';
const marker = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';
const editable = `e.lunch_enabled=1 AND ${lunchMenuEditOpen('?')}`;
const menuNumbersRetained = `NOT EXISTS(SELECT 1 FROM event_lunch_menus l
  WHERE l.team_id=e.team_id AND l.event_id=e.id AND l.menu_number>?)`;

export const editEventLunchMenus = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const id = c.req.param('id');
  if (!id) return failure(c, 'NOT_FOUND');
  const parsed = eventLunchMenuEdit.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return failure(c, 'INVALID_REQUEST');
  const { editBaseline, menus } = parsed.data;
  const pending = await operation(c, parsed.data);
  if (pending.error) return pending.error;
  const { auditId, operationKey, fingerprint } = pending;
  const db = c.env.DB;
  const target = [actor.teamId, id] as const;

  return withOperation(c, operationKey, fingerprint, async () => {
    const previous = await db
      .prepare(
        `SELECT ${eventMenuSnapshot} AS snapshot FROM events e WHERE ${visible}`,
      )
      .bind(...target)
      .first<string>('snapshot');
    if (previous === null) return failure(c, 'NOT_FOUND');
    if ((await digest(previous)) !== editBaseline)
      return failure(c, 'VERSION_CONFLICT');
    const now = clock();
    const at = new Date(now).toISOString();
    const identity = sessionBindings(actor, now);
    const [active, state, staged, updated] = await db.batch<{
      active?: number;
      editable?: number;
      retained?: number;
    }>([
      db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
      db
        .prepare(
          `SELECT (${editable}) AS editable,(${menuNumbersRetained}) AS retained
          FROM events e WHERE ${visible}`,
        )
        .bind(now, menus.length, ...target),
      db
        .prepare(
          `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,created_at,operation_key)
          SELECT ?,e.team_id,?,?,'update_lunch_menus','event',e.id,${eventMenuSnapshot},?,?
          FROM events e WHERE ${visible} AND ${editable}
          AND (${eventMenuSnapshot})=? AND ${menuNumbersRetained} AND ${currentSession}`,
        )
        .bind(
          auditId,
          actor.loginId,
          actor.loginName,
          at,
          operationKey,
          ...target,
          now,
          previous,
          menus.length,
          ...identity,
        ),
      db
        .prepare(
          `UPDATE events SET lunch_menu_custom=1,updated_at=? WHERE team_id=? AND id=? AND ${marker}`,
        )
        .bind(at, ...target, auditId),
      db
        .prepare(
          `SELECT CASE WHEN changes()!=1 AND ${marker} THEN json('invalid') END`,
        )
        .bind(auditId),
      ...saveEventLunchMenus(db, actor.teamId, [id], auditId, menus),
      db
        .prepare(
          `UPDATE audit_logs SET after_json=(SELECT json_object(
            'changes',json(${eventMenuSnapshot}),'operationDigest',?,'result',json_object('id',e.id))
          FROM events e WHERE ${visible}) WHERE id=?`,
        )
        .bind(fingerprint, ...target, auditId),
      db
        .prepare(
          `SELECT CASE WHEN EXISTS(SELECT 1 FROM audit_logs WHERE id=? AND after_json IS NULL)
          THEN json('invalid') END`,
        )
        .bind(auditId),
    ]);
    if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
    if (!state.results[0]) return failure(c, 'NOT_FOUND');
    if (!state.results[0].editable) return failure(c, 'EVENT_CLOSED');
    if (!state.results[0].retained) return failure(c, 'VALIDATION_ERROR');
    if (!staged.meta.changes) return failure(c, 'VERSION_CONFLICT');
    if (updated.meta.changes !== 1)
      throw new Error('Lunch menu edit not committed');
    return success(c, { id });
  });
};
