import type { CarpoolPlan } from '../../shared/carpool-plan';
import { operatorName } from '../security/answer-policy';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, sessionBindings } from '../security/session';

const inputs = `WITH event AS (
  SELECT team_id,id AS event_id,
    (carpool_enabled=1 AND status='scheduled') AS editable
  FROM events WHERE team_id=? AND id=? AND deleted_at IS NULL
), drivers AS (
  SELECT d.id,d.display_name AS displayName,d.seats,d.version
  FROM event e JOIN event_drivers d
    ON d.team_id=e.team_id AND d.event_id=e.event_id AND d.cancelled_at IS NULL
  ORDER BY d.id
), passengers AS (
  SELECT p.member_id AS id,m.last_name || ' ' || m.first_name AS name
  FROM event e JOIN event_participants p
    ON p.team_id=e.team_id AND p.event_id=e.event_id
  JOIN members m ON m.team_id=p.team_id AND m.id=p.member_id
  WHERE p.excluded_at IS NULL AND p.attendance='present' AND p.carpool='required'
  ORDER BY p.member_id
), proposed AS (
  SELECT e.*,
    json_array(e.editable,
      json((SELECT json_group_array(json_array(id,seats,version)) FROM drivers)),
      json((SELECT json_group_array(id) FROM passengers))
    ) AS input
  FROM event e
)`;

type Driver = Omit<CarpoolPlan['drivers'][number], 'passengers'>;
type Passenger = CarpoolPlan['unassigned'][number];

async function loadPlan(db: D1Database, teamId: string, eventId: string) {
  const row = await db
    .prepare(
      `${inputs}
       SELECT e.editable,e.input,p.input AS previous,p.event_id AS saved,
        (SELECT json_group_array(json_object('id',id,'displayName',displayName,'seats',seats)) FROM drivers) AS drivers,
        (SELECT json_group_array(json_object('id',id,'name',name)) FROM passengers) AS passengers
       FROM proposed e LEFT JOIN event_carpool_plans p
         ON p.team_id=e.team_id AND p.event_id=e.event_id`,
    )
    .bind(teamId, eventId)
    .first<{
      editable: number;
      input: string;
      previous: string | null;
      saved: string | null;
      drivers: string;
      passengers: string;
    }>();
  if (!row) return null;
  const passengers = JSON.parse(row.passengers) as Passenger[];
  const status =
    row.saved === null
      ? 'empty'
      : row.editable && row.input === row.previous
        ? 'current'
        : 'stale';
  let assigned = 0;
  const drivers = (JSON.parse(row.drivers) as Driver[]).map((driver) => {
    const from = assigned;
    if (status === 'current')
      assigned += Math.min(driver.seats, passengers.length - assigned);
    return { ...driver, passengers: passengers.slice(from, assigned) };
  });
  return {
    status,
    editable: row.editable === 1,
    drivers,
    unassigned: passengers.slice(assigned),
  } satisfies CarpoolPlan;
}

export async function readCarpoolPlan(c: Ctx) {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const id = c.req.param('id');
  if (!id) return failure(c, 'NOT_FOUND');
  const plan = await loadPlan(c.env.DB, actor.teamId, id);
  return plan ? success(c, plan) : failure(c, 'NOT_FOUND');
}

export const writeCarpoolPlan = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const eventId = c.req.param('id');
  const operator = operatorName(c.req.header('X-Operator-Name'));
  if (!eventId || operator === undefined) return failure(c, 'INVALID_REQUEST');
  const db = c.env.DB;
  const now = clock();
  const at = new Date(now).toISOString();
  const id = crypto.randomUUID();
  const identity = sessionBindings(actor, now);
  const scope = [actor.teamId, eventId] as const;
  const marker = 'EXISTS (SELECT 1 FROM audit_logs WHERE id=?)';
  const [access] = await db.batch<{ active: number }>([
    db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
    db
      .prepare(
        `${inputs}
         INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,created_at)
         SELECT ?,e.team_id,?,?,'allocate','event_carpool_plan',e.event_id,?
         FROM proposed e LEFT JOIN event_carpool_plans p
           ON p.team_id=e.team_id AND p.event_id=e.event_id
         WHERE e.editable=1 AND p.input IS NOT e.input AND ${currentSession}`,
      )
      .bind(
        ...scope,
        id,
        actor.loginId,
        operator ?? '（未設定）',
        at,
        ...identity,
      ),
    db
      .prepare(
        `${inputs}
         INSERT INTO event_carpool_plans(team_id,event_id,input)
         SELECT team_id,event_id,input FROM proposed WHERE ${marker}
         ON CONFLICT(team_id,event_id) DO UPDATE SET input=excluded.input`,
      )
      .bind(...scope, id),
    db
      .prepare(
        `SELECT CASE WHEN changes()!=1 AND ${marker} THEN json('invalid') END`,
      )
      .bind(id),
    db
      .prepare(
        `UPDATE sessions SET last_used_at=max(last_used_at,?) WHERE id_hash=? AND ${marker}`,
      )
      .bind(at, actor.idHash, id),
  ]);
  if (!access.results[0]?.active) return failure(c, 'UNAUTHORIZED');
  const plan = await loadPlan(db, ...scope);
  if (!plan) return failure(c, 'NOT_FOUND');
  if (!plan.editable) return failure(c, 'EVENT_CLOSED');
  return success(c, plan);
};
