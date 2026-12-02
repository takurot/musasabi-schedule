import { lunchMenuNumbers } from '../../shared/lunch-menu';
import { answerDenial, operatorName } from '../security/answer-policy';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, sessionBindings } from '../security/session';
import { projectLunchMenu, type LunchMenuRow } from './lunch-menus';

export const snapshotMenuColumns =
  'menu_number,name,price_yen,description,image_key,enabled';
export const snapshotMenuValues =
  'm.menu_number,m.name,m.price_yen,m.description,m.image_key,m.enabled';
const visible = 'e.team_id=? AND e.id=? AND e.deleted_at IS NULL';
const open = `e.lunch_enabled=1 AND e.status='scheduled' AND (${answerDenial("'general'", '?')}) IS NULL`;

export function initializeLunchSnapshots(
  db: D1Database,
  auditIds: string[],
  now: number,
) {
  return db
    .prepare(
      `INSERT INTO event_lunch_menus(team_id,event_id,${snapshotMenuColumns})
       SELECT m.team_id,e.id,${snapshotMenuValues} FROM audit_logs a
       JOIN events e ON e.team_id=a.team_id AND e.id=a.entity_id
       JOIN lunch_menus m ON m.team_id=e.team_id
       WHERE a.id IN (SELECT value FROM json_each(?)) AND a.entity_type='event'
       AND json_extract(a.before_json,'$.lunchEnabled')=0 AND ${open}
       AND NOT EXISTS(SELECT 1 FROM event_participants p WHERE p.team_id=e.team_id AND p.event_id=e.id AND p.lunch_type>0)
       AND NOT EXISTS(SELECT 1 FROM event_lunch_menus s WHERE s.team_id=e.team_id AND s.event_id=e.id)`,
    )
    .bind(JSON.stringify(auditIds), now);
}

export const readEventLunchMenus = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal');
  const id = c.req.param('id');
  if (!id) return failure(c, 'NOT_FOUND');
  const { results } = await c.env.DB.prepare(
    `SELECT m.menu_number AS menuNumber,m.name,m.price_yen AS priceYen,m.description,
          m.enabled,m.image_key AS imageKey,(?='admin' AND ${open}) AS refreshAllowed
     FROM events e LEFT JOIN event_lunch_menus m ON m.team_id=e.team_id AND m.event_id=e.id
     WHERE ${visible} ORDER BY m.menu_number`,
  )
    .bind(actor.role, clock(), actor.teamId, id)
    .all<LunchMenuRow & { refreshAllowed: 0 | 1 }>();
  if (!results.length) return failure(c, 'NOT_FOUND');
  const byNumber = new Map(results.map((row) => [row.menuNumber, row]));
  return success(c, {
    refreshAllowed: !!results[0].refreshAllowed,
    menus: lunchMenuNumbers.map((number) =>
      projectLunchMenu(
        number,
        byNumber.get(number),
        `/api/events/${encodeURIComponent(id)}/lunch-menus/${number}/image`,
      ),
    ),
  });
};

const menuState = (table: 'event_lunch_menus' | 'lunch_menus') =>
  `(SELECT json_group_array(json_array(${snapshotMenuValues})) FROM ${table} m
    WHERE m.team_id=e.team_id${table === 'event_lunch_menus' ? ' AND m.event_id=e.id' : ''})`;

export const refreshEventLunchMenus =
  (clock: () => number) => async (c: Ctx) => {
    const actor = c.get('principal');
    const id = c.req.param('id');
    if (!id) return failure(c, 'NOT_FOUND');
    const db = c.env.DB;
    const target = [actor.teamId, id] as const;
    const now = clock();
    const name = operatorName(c.req.header('X-Operator-Name'));
    if (name === undefined) return failure(c, 'INVALID_REQUEST');
    const auditId = crypto.randomUUID();
    const marker = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';
    const identity = sessionBindings(actor, now);
    const [active, decision] = await db.batch<{
      active?: number;
      editable?: number;
    }>([
      db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
      db
        .prepare(`SELECT (${open}) AS editable FROM events e WHERE ${visible}`)
        .bind(now, ...target),
      db
        .prepare(
          `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at)
         SELECT ?,e.team_id,?,?,'refresh_lunch_menus','event',e.id,${menuState('event_lunch_menus')},${menuState('lunch_menus')},?
         FROM events e WHERE ${visible} AND ${open} AND ${currentSession} AND ?='admin'
         AND EXISTS(SELECT ${snapshotMenuValues} FROM lunch_menus m WHERE m.team_id=e.team_id
          EXCEPT SELECT ${snapshotMenuValues} FROM event_lunch_menus m WHERE m.team_id=e.team_id AND m.event_id=e.id)`,
        )
        .bind(
          auditId,
          actor.loginId,
          name ?? '（未設定）',
          new Date(now).toISOString(),
          ...target,
          now,
          ...identity,
          actor.role,
        ),
      db
        .prepare(
          `INSERT INTO event_lunch_menus(team_id,event_id,${snapshotMenuColumns})
         SELECT m.team_id,?,${snapshotMenuValues} FROM lunch_menus m WHERE m.team_id=? AND ${marker}
         ON CONFLICT(event_id,menu_number) DO UPDATE SET name=excluded.name,price_yen=excluded.price_yen,
           description=excluded.description,image_key=excluded.image_key,enabled=excluded.enabled
         WHERE event_lunch_menus.team_id=excluded.team_id`,
        )
        .bind(id, actor.teamId, auditId),
      db
        .prepare(
          `SELECT CASE WHEN ${marker} AND changes() != (SELECT count(*) FROM lunch_menus WHERE team_id=?) THEN json('invalid') END`,
        )
        .bind(auditId, actor.teamId),
    ]);
    if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
    if (!decision.results[0]) return failure(c, 'NOT_FOUND');
    if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
    if (!decision.results[0].editable) return failure(c, 'EVENT_CLOSED');
    return readEventLunchMenus(() => now)(c);
  };
