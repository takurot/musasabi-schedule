import { operation, receiptSnapshot, withOperation } from './operation-receipt';
import { z } from 'zod';
import { operatorName } from '../security/answer-policy';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, digest, sessionBindings } from '../security/session';

const input = z.strictObject({
  preview: z.boolean(),
  confirmation: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
const future = `SELECT e.id,0 AS grade FROM events e JOIN members m ON m.team_id=e.team_id
  WHERE e.team_id=?1 AND m.id=?2 AND m.status='active' AND e.status='scheduled' AND e.deleted_at IS NULL
  AND (e.event_date > date(?3,'+9 hours') OR (e.event_date=date(?3,'+9 hours') AND e.start_time IS NOT NULL AND unixepoch(e.event_date||'T'||e.start_time||':00+09:00','subsec')>unixepoch(?3,'subsec')))
  AND CASE e.target_type WHEN 'all' THEN 1 WHEN 'grades' THEN m.grade IN(SELECT value FROM json_each(e.target_filter))
    WHEN 'groups' THEN m.group_name IN(SELECT value FROM json_each(e.target_filter)) WHEN 'members' THEN m.id IN(SELECT value FROM json_each(e.target_filter)) ELSE 0 END
  AND NOT EXISTS(SELECT 1 FROM event_participants p WHERE p.team_id=e.team_id AND p.event_id=e.id AND p.member_id=m.id)
  ORDER BY e.id LIMIT 501`;
const grades = `SELECT id,grade FROM members WHERE team_id=?1 AND ?2='' AND ?3 IS NOT NULL AND status='active' AND grade BETWEEN 1 AND 5 ORDER BY id LIMIT 501`;
const snapshot = (query: string) =>
  `(SELECT json_group_array(json_array(id,grade)) FROM (${query}))`;

export const bulkMembers =
  (clock: () => number, mode: 'future' | 'advance') => async (c: Ctx) => {
    const actor = c.get('principal'),
      db = c.env.DB,
      team = actor.teamId,
      id = c.req.param('id') ?? '';
    if (
      mode === 'future' &&
      !(await db
        .prepare('SELECT 1 AS found FROM members WHERE team_id=? AND id=?')
        .bind(team, id)
        .first('found'))
    )
      return failure(c, 'NOT_FOUND');
    if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
    const body = input.safeParse(await c.req.json().catch(() => null));
    const name = operatorName(c.req.header('X-Operator-Name'));
    if (!body.success || name === undefined)
      return failure(c, 'INVALID_REQUEST');
    const pending = await operation(c, body.data);
    if (pending.error) return pending.error;
    const { auditId, operationKey, fingerprint } = pending;
    const run = async () => {
      const at = new Date(clock()).toISOString();
      const q = mode === 'future' ? future : grades;
      const rows =
        (await db
          .prepare(`SELECT ${snapshot(q)} AS snapshot`)
          .bind(team, id, at)
          .first<string>('snapshot')) ?? '[]';
      const candidates = JSON.parse(rows) as [string, number][];
      if (candidates.length > 500) return failure(c, 'VALIDATION_ERROR');
      const confirmation = await digest(
        JSON.stringify([mode, team, actor.loginId, id, rows]),
      );
      const preview = {
        confirmation,
        count: candidates.length,
        changes:
          mode === 'advance'
            ? candidates.map(([memberId, from]) => ({
                memberId,
                from,
                to: from + 1,
              }))
            : undefined,
      };
      if (body.data.preview) return success(c, preview);
      if (body.data.confirmation !== confirmation)
        return failure(c, 'VERSION_CONFLICT', preview);
      if (!candidates.length) return success(c, { count: 0 });
      const now = clock(),
        commitAt = new Date(now).toISOString(),
        identity = sessionBindings(actor, now);
      const marker = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';
      const [active, staged, changed] = await db.batch<{ active?: number }>([
        db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
        db
          .prepare(
            `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at,operation_key)
      SELECT ?4,?1,?5,?6,?7,'member',?8,?9,?10,?3,?12 WHERE ${snapshot(q)}=?11 AND ${currentSession}`,
          )
          .bind(
            team,
            id,
            commitAt,
            auditId,
            actor.loginId,
            name ?? '（未設定）',
            mode,
            id || auditId,
            mode === 'advance' ? rows : null,
            receiptSnapshot(
              fingerprint,
              { count: candidates.length },
              mode === 'advance'
                ? preview.changes
                : candidates.map(([eventId]) => eventId),
            ),
            rows,
            operationKey,
            ...identity,
          ),
        mode === 'advance'
          ? db
              .prepare(
                `UPDATE members SET grade=grade+1 WHERE team_id=? AND id IN(SELECT value->>0 FROM json_each(?)) AND ${marker}`,
              )
              .bind(team, rows, auditId)
          : db
              .prepare(
                `INSERT INTO event_participants(team_id,event_id,member_id) SELECT ?,value->>0,? FROM json_each(?) WHERE ${marker}`,
              )
              .bind(team, id, rows, auditId),
        db
          .prepare(
            `SELECT CASE WHEN changes()!=? AND ${marker} THEN json('invalid') END`,
          )
          .bind(candidates.length, auditId),
      ]);
      if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
      if (!staged.meta.changes) return failure(c, 'VERSION_CONFLICT');
      if (changed.meta.changes !== candidates.length)
        throw new Error('Bulk write not committed');
      return success(c, { count: candidates.length });
    };
    return body.data.preview
      ? run()
      : withOperation(c, operationKey, fingerprint, run);
  };
