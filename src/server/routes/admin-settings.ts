import { z } from 'zod';
import { operatorName } from '../security/answer-policy';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, sessionBindings } from '../security/session';

const settings = z.strictObject({
  memberNameDisplay: z.enum(['full_name', 'last_name']),
});
export async function readSettings(c: Ctx) {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const value = await c.env.DB.prepare(
    'SELECT member_name_display FROM team_settings WHERE team_id=?',
  )
    .bind(actor.teamId)
    .first('member_name_display');
  return success(c, { memberNameDisplay: value ?? 'full_name' });
}
export const writeSettings = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal'),
    db = c.env.DB;
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const name = operatorName(c.req.header('X-Operator-Name'));
  const input = settings.safeParse(await c.req.json().catch(() => null));
  if (name === undefined || !input.success)
    return failure(c, 'INVALID_REQUEST');
  const value = input.data.memberNameDisplay,
    now = clock(),
    at = new Date(now).toISOString(),
    receipt = crypto.randomUUID();
  const identity = sessionBindings(actor, now);
  const [active, staged, changed] = await db.batch<{ active?: number }>([
    db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
    db
      .prepare(
        `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at)
      SELECT ?,?,?,?,'update','team_settings',?,json_object('memberNameDisplay',coalesce((SELECT member_name_display FROM team_settings WHERE team_id=?),'full_name')),json_object('memberNameDisplay',?),? WHERE ${currentSession}`,
      )
      .bind(
        receipt,
        actor.teamId,
        actor.loginId,
        name ?? '（未設定）',
        actor.teamId,
        actor.teamId,
        value,
        at,
        ...identity,
      ),
    db
      .prepare(
        `INSERT INTO team_settings(team_id,member_name_display) SELECT ?,? WHERE EXISTS(SELECT 1 FROM audit_logs WHERE id=?)
      ON CONFLICT(team_id) DO UPDATE SET member_name_display=excluded.member_name_display`,
      )
      .bind(actor.teamId, value, receipt),
    db
      .prepare(
        "SELECT CASE WHEN changes()!=1 AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?) THEN json('invalid') END",
      )
      .bind(receipt),
  ]);
  if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
  if (staged.meta.changes !== 1 || changed.meta.changes !== 1)
    throw new Error('Settings update did not commit');
  return success(c, input.data);
};
export async function auditList(c: Ctx) {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const { results } = await c.env.DB.prepare(
    `SELECT id,login_id AS loginId,operator_name AS operatorName,action,entity_type AS entityType,entity_id AS entityId,created_at AS createdAt FROM audit_logs WHERE team_id=? ORDER BY created_at DESC,id DESC LIMIT 100`,
  )
    .bind(actor.teamId)
    .all();
  return success(c, { entries: results });
}
