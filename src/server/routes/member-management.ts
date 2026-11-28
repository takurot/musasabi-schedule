import { operation, receiptSnapshot, withOperation } from './operation-receipt';
import { z } from 'zod';
import {
  memberInput,
  memberPatch,
  type MemberInput,
} from '../../shared/member-input';
import { operatorName } from '../security/answer-policy';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, sessionBindings } from '../security/session';
import { parseMembersCsv } from './member-csv';

const columns = `id,last_name AS lastName,first_name AS firstName,grade,furigana,group_name AS groupName,status,jersey_number AS jerseyNumber,joined_at AS joinedAt,left_at AS leftAt,display_order AS displayOrder`;
const names = `id,team_id,last_name,first_name,grade,furigana,group_name,status,jersey_number,joined_at,left_at,display_order`;
const bound = (row: MemberInput) => [
  row.lastName,
  row.firstName,
  row.grade,
  row.furigana ?? null,
  row.groupName ?? null,
  row.status,
  row.jerseyNumber ?? null,
  row.joinedAt ?? null,
  row.leftAt ?? null,
  row.displayOrder ?? null,
];
const csvInput = z.strictObject({
  csv: z.string().min(1).max(32_000),
  preview: z.boolean(),
});
const marker = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';

export async function listMembers(c: Ctx) {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const response = await c.env.DB.prepare(
    `SELECT ${columns} FROM members WHERE team_id=? ORDER BY display_order IS NULL,display_order,grade,last_name,first_name,id LIMIT 500`,
  )
    .bind(actor.teamId)
    .all();
  return success(c, { members: response.results });
}

export async function listChildChoices(c: Ctx) {
  const actor = c.get('principal');
  const response = await c.env.DB.prepare(
    `SELECT m.id,CASE WHEN s.member_name_display='last_name' AND ?='general' THEN m.last_name ELSE m.last_name || ' ' || m.first_name END AS name
    FROM members m LEFT JOIN team_settings s ON s.team_id=m.team_id WHERE m.team_id=? AND m.status='active' ORDER BY m.grade,m.id LIMIT 500`,
  )
    .bind(actor.role, actor.teamId)
    .all();
  return success(c, { members: response.results });
}

export const manageMembers =
  (clock: () => number, mode: 'create' | 'edit' | 'import') =>
  async (c: Ctx) => {
    const actor = c.get('principal'),
      db = c.env.DB,
      team = actor.teamId,
      id = c.req.param('id');
    const original =
      mode === 'edit'
        ? await db
            .prepare(`SELECT ${columns} FROM members WHERE team_id=? AND id=?`)
            .bind(team, id)
            .first<MemberInput & { id: string }>()
        : null;
    if (mode === 'edit' && !original) return failure(c, 'NOT_FOUND');
    if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
    const name = operatorName(c.req.header('X-Operator-Name'));
    if (name === undefined) return failure(c, 'INVALID_REQUEST');
    const body: unknown = await c.req.json().catch(() => null);
    let values: MemberInput[];
    if (mode === 'import') {
      const parsed = csvInput.safeParse(body);
      if (!parsed.success) return failure(c, 'INVALID_REQUEST');
      const result = parseMembersCsv(parsed.data.csv);
      if (result.errors)
        return failure(c, 'VALIDATION_ERROR', { rows: result.errors });
      values = result.members;
      if (parsed.data.preview) return success(c, { members: values });
    } else if (mode === 'edit') {
      const changes = memberPatch.safeParse(body);
      if (
        !changes.success ||
        Object.keys(changes.data).length === 0 ||
        !original
      )
        return failure(c, 'INVALID_REQUEST');
      const { id: _id, ...previous } = original;
      void _id;
      values = [{ ...previous, ...changes.data }];
    } else {
      const parsed = memberInput.safeParse(body);
      if (!parsed.success) return failure(c, 'INVALID_REQUEST');
      values = [parsed.data];
    }
    const pending = await operation(c, body);
    if (pending.error) return pending.error;
    const { auditId, operationKey, fingerprint } = pending;
    return withOperation(c, operationKey, fingerprint, async () => {
      const keys = values.map(() => id ?? crypto.randomUUID());
      const entity = mode === 'import' ? auditId : keys[0],
        now = clock(),
        at = new Date(now).toISOString(),
        identity = sessionBindings(actor, now);
      const outputs = values.map((value, i) => ({ id: keys[i], ...value }));
      const after = JSON.stringify(outputs);
      const outcome =
        mode === 'import' ? { count: values.length } : { id: keys[0] };
      const constrain = original
        ? `AND EXISTS (SELECT 1 FROM members WHERE team_id=? AND id=? AND ${['last_name', 'first_name', 'grade', 'furigana', 'group_name', 'status', 'jersey_number', 'joined_at', 'left_at', 'display_order'].map((column) => `${column} IS ?`).join(' AND ')})`
        : '';
      const audit = db
        .prepare(
          `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at,operation_key)
    SELECT ?,?,?,?,?,'member',?,?,?,?,? WHERE ${currentSession} ${constrain}`,
        )
        .bind(
          auditId,
          team,
          actor.loginId,
          name ?? '（未設定）',
          mode === 'edit' ? 'update' : mode,
          entity,
          original ? JSON.stringify(original) : null,
          receiptSnapshot(fingerprint, outcome, outputs),
          at,
          operationKey,
          ...identity,
          ...(original ? [team, original.id, ...bound(original)] : []),
        );
      const updates = values.flatMap((value, i) => {
        const write = original
          ? db
              .prepare(
                `UPDATE members SET last_name=?,first_name=?,grade=?,furigana=?,group_name=?,status=?,jersey_number=?,joined_at=?,left_at=?,display_order=? WHERE team_id=? AND id=? AND ${marker}`,
              )
              .bind(...bound(value), team, keys[i], auditId)
          : db
              .prepare(
                `INSERT INTO members(${names}) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${marker}`,
              )
              .bind(keys[i], team, ...bound(value), auditId);
        return [
          write,
          db
            .prepare(
              `SELECT CASE WHEN changes()!=1 AND ${marker} THEN json('invalid') END`,
            )
            .bind(auditId),
        ];
      });
      // Each CSV row is bounded; a single JSON INSERT avoids splitting atomic work.
      const importWrite =
        mode === 'import'
          ? [
              db
                .prepare(
                  `INSERT INTO members(${names})
    SELECT value->>'$.id',?,value->>'$.lastName',value->>'$.firstName',value->>'$.grade',value->>'$.furigana',value->>'$.groupName',value->>'$.status',value->>'$.jerseyNumber',value->>'$.joinedAt',value->>'$.leftAt',value->>'$.displayOrder'
    FROM json_each(?) WHERE ${marker}`,
                )
                .bind(team, after, auditId),
              db
                .prepare(
                  `SELECT CASE WHEN changes()!=? AND ${marker} THEN json('invalid') END`,
                )
                .bind(values.length, auditId),
            ]
          : updates;
      const [active, staged, write] = await db.batch<{ active?: number }>([
        db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
        audit,
        ...importWrite,
      ]);
      if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
      if (!staged.meta.changes) return failure(c, 'VERSION_CONFLICT');
      if (write.meta.changes !== values.length)
        throw new Error('Member write did not commit');
      return success(c, outcome);
    });
  };
