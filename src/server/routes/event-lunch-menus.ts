import {
  defaultLunchMenuNumbers,
  lunchMenuNumbers,
  type EventLunchMenuDraft,
} from '../../shared/lunch-menu';
import { answerDenial } from '../security/answer-policy';
import { lunchQuantityForMenu } from '../repositories/lunch-count';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, digest, sessionBindings } from '../security/session';
import { projectLunchMenu, type LunchMenuRow } from './lunch-menus';

const snapshotMenuColumns =
  'menu_number,name,price_yen,description,image_key,enabled';
const snapshotMenuValues =
  'm.menu_number,m.name,m.price_yen,m.description,m.image_key,m.enabled';
const visible = 'e.team_id=? AND e.id=? AND e.deleted_at IS NULL';
export const lunchMenuEditOpen = (now: string) =>
  `${answerDenial("'general'", now)} IS NULL`;
const open = `e.lunch_enabled=1 AND ${lunchMenuEditOpen('?')}`;
const refreshOpen = `e.lunch_menu_custom=0 AND ${open}`;
const numbers = JSON.stringify(defaultLunchMenuNumbers);
const presetValues =
  'n.value,m.name,m.price_yen,m.description,m.image_key,coalesce(m.enabled,1)';
const preset = `CROSS JOIN json_each(?) n LEFT JOIN lunch_menus m ON m.team_id=e.team_id AND m.menu_number=n.value`;

// Excluded answers can be restored when the event target changes.
export const savedLunchQuantity = (menu: string) =>
  `(SELECT coalesce(sum(${lunchQuantityForMenu(menu)}),0) FROM event_participants p
    WHERE p.team_id=e.team_id AND p.event_id=e.id)`;

export function saveEventLunchMenus(
  db: D1Database,
  teamId: string,
  eventIds: string[],
  auditId: string,
  menus: EventLunchMenuDraft[] | undefined,
) {
  const target = `FROM json_each(?) t JOIN events e ON e.team_id=? AND e.id=t.value`;
  const marker = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';
  const statement = menus
    ? db
        .prepare(
          `INSERT INTO event_lunch_menus(team_id,event_id,menu_number,name,price_yen,description,enabled)
        SELECT e.team_id,e.id,d.value->>'$.menuNumber',d.value->>'$.name',d.value->>'$.priceYen',
          d.value->>'$.description',d.value->>'$.enabled'
        ${target} CROSS JOIN json_each(?) d WHERE ${marker}
        ON CONFLICT(event_id,menu_number) DO UPDATE SET name=excluded.name,price_yen=excluded.price_yen,
          description=excluded.description,enabled=excluded.enabled
        WHERE event_lunch_menus.team_id=excluded.team_id`,
        )
        .bind(JSON.stringify(eventIds), teamId, JSON.stringify(menus), auditId)
    : db
        .prepare(
          `INSERT INTO event_lunch_menus(team_id,event_id,${snapshotMenuColumns})
        SELECT e.team_id,e.id,${presetValues} ${target} ${preset} WHERE ${marker}`,
        )
        .bind(JSON.stringify(eventIds), teamId, numbers, auditId);
  return [
    statement,
    db
      .prepare(
        `SELECT CASE WHEN changes()!=? AND ${marker} THEN json('invalid') END`,
      )
      .bind(
        (menus?.length ?? defaultLunchMenuNumbers.length) * eventIds.length,
        auditId,
      ),
  ];
}

export function initializeLunchSnapshots(
  db: D1Database,
  auditIds: string[],
  now: number,
) {
  return db
    .prepare(
      `INSERT INTO event_lunch_menus(team_id,event_id,${snapshotMenuColumns})
       SELECT e.team_id,e.id,${presetValues} FROM audit_logs a
       JOIN events e ON e.team_id=a.team_id AND e.id=a.entity_id
       ${preset}
       WHERE a.id IN (SELECT value FROM json_each(?)) AND a.entity_type='event'
       AND json_extract(a.before_json,'$.lunchEnabled')=0 AND ${open}
       AND NOT EXISTS(SELECT 1 FROM event_participants p WHERE p.team_id=e.team_id AND p.event_id=e.id AND p.lunch_type>0)
       AND NOT EXISTS(SELECT 1 FROM event_lunch_menus s WHERE s.team_id=e.team_id AND s.event_id=e.id)`,
    )
    .bind(numbers, JSON.stringify(auditIds), now);
}

export const readEventLunchMenus = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal');
  const id = c.req.param('id');
  if (!id) return failure(c, 'NOT_FOUND');
  const { results } = await c.env.DB.prepare(
    `SELECT n.value AS menuNumber,m.name,m.price_yen AS priceYen,m.description,m.enabled,m.image_key AS imageKey,
       (?='admin' AND ${lunchMenuEditOpen('?')}) AS editAllowed,
       ${eventMenuSnapshot} AS menuSnapshot,
       (e.lunch_enabled=1 AND e.lunch_menu_custom=0) AS legacyRefresh,
       (SELECT coalesce(sum(${lunchQuantityForMenu('n.value')}),0) FROM event_participants p
        WHERE p.team_id=e.team_id AND p.event_id=e.id AND p.excluded_at IS NULL
        AND p.attendance='present') AS orderedQuantity,
       ${actor.role === 'admin' ? savedLunchQuantity('n.value') : '0'} AS protectedOrderQuantity
     FROM events e CROSS JOIN json_each(?) n
     LEFT JOIN event_lunch_menus m ON m.team_id=e.team_id AND m.event_id=e.id AND m.menu_number=n.value
     WHERE ${visible} AND (n.value<=? OR m.menu_number IS NOT NULL) ORDER BY n.value`,
  )
    .bind(
      actor.role,
      clock(),
      JSON.stringify(lunchMenuNumbers),
      actor.teamId,
      id,
      defaultLunchMenuNumbers.length,
    )
    .all<
      LunchMenuRow & {
        editAllowed: 0 | 1;
        menuSnapshot: string;
        legacyRefresh: 0 | 1;
        orderedQuantity: number;
        protectedOrderQuantity: number;
      }
    >();
  if (!results.length) return failure(c, 'NOT_FOUND');
  const editAllowed = !!results[0].editAllowed;
  return success(c, {
    ...(actor.role === 'admin' && {
      editBaseline: await digest(results[0].menuSnapshot),
    }),
    editAllowed,
    refreshAllowed: editAllowed && !!results[0].legacyRefresh,
    menus: results.map((row) => ({
      ...projectLunchMenu(
        row.menuNumber,
        row,
        `/api/events/${encodeURIComponent(id)}/lunch-menus/${row.menuNumber}/image`,
      ),
      orderedQuantity: row.orderedQuantity,
      ...(actor.role === 'admin' && {
        protectedOrderQuantity: row.protectedOrderQuantity,
      }),
    })),
  });
};

const menuState = (table: 'event_lunch_menus' | 'lunch_menus') =>
  `(SELECT json_group_array(json_array(${snapshotMenuValues})) FROM
    (SELECT ${snapshotMenuColumns} FROM ${table}
     WHERE team_id=e.team_id${table === 'event_lunch_menus' ? ' AND event_id=e.id' : ''}
     ORDER BY menu_number) m)`;
export const eventMenuSnapshot = menuState('event_lunch_menus');

export const refreshEventLunchMenus =
  (clock: () => number) => async (c: Ctx) => {
    const actor = c.get('principal');
    const id = c.req.param('id');
    if (!id) return failure(c, 'NOT_FOUND');
    const db = c.env.DB;
    const target = [actor.teamId, id] as const;
    const now = clock();
    const auditId = crypto.randomUUID();
    const marker = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';
    const identity = sessionBindings(actor, now);
    const [active, decision] = await db.batch<{
      active?: number;
      editable?: number;
    }>([
      db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
      db
        .prepare(
          `SELECT (${refreshOpen}) AS editable FROM events e WHERE ${visible}`,
        )
        .bind(now, ...target),
      db
        .prepare(
          `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at)
         SELECT ?,e.team_id,?,?,'refresh_lunch_menus','event',e.id,${menuState('event_lunch_menus')},${menuState('lunch_menus')},?
         FROM events e WHERE ${visible} AND ${refreshOpen} AND ${currentSession} AND ?='admin'
         AND EXISTS(SELECT ${snapshotMenuValues} FROM lunch_menus m WHERE m.team_id=e.team_id
          EXCEPT SELECT ${snapshotMenuValues} FROM event_lunch_menus m WHERE m.team_id=e.team_id AND m.event_id=e.id)`,
        )
        .bind(
          auditId,
          actor.loginId,
          actor.loginName,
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
