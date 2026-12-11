import {
  committedOperation,
  operation,
  receiptSnapshot,
  withOperation,
} from './operation-receipt';
import { z } from 'zod';
import {
  activeMemberLimit,
  memberInput,
  memberPatch,
  memberStatus,
  type MemberInput,
} from '../../shared/member-input';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, sessionBindings } from '../security/session';
import { parseMembersCsv } from './member-csv';
import { compareMemberDisplay } from '../../shared/member-order';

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
const listQuery = z.strictObject({
  status: memberStatus.optional(),
  cursor: z.string().min(1).max(128).optional(),
});
const pageSize = 500;

export async function listMembers(c: Ctx) {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const query = listQuery.safeParse(c.req.query());
  if (!query.success) return failure(c, 'INVALID_REQUEST');
  const { status, cursor } = query.data;
  const response = await c.env.DB.prepare(
    `SELECT ${columns} FROM members WHERE team_id=? AND id>? ${status ? 'AND status=?' : ''}
      ORDER BY id LIMIT ?`,
  )
    .bind(actor.teamId, cursor ?? '', ...(status ? [status] : []), pageSize + 1)
    .all<MemberInput & { id: string }>();
  const members = response.results.slice(0, pageSize);
  return success(c, {
    nextCursor:
      response.results.length > pageSize ? members[pageSize - 1].id : null,
    members: members.sort(compareMemberDisplay),
  });
}

export const manageMembers =
  (clock: () => number, mode: 'create' | 'edit' | 'import') =>
  async (c: Ctx) => {
    const actor = c.get('principal'),
      db = c.env.DB,
      team = actor.teamId,
      id = c.req.param('id');
    if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
    const original =
      mode === 'edit'
        ? await db
            .prepare(`SELECT ${columns} FROM members WHERE team_id=? AND id=?`)
            .bind(team, id)
            .first<MemberInput & { id: string }>()
        : null;
    if (mode === 'edit' && !original) return failure(c, 'NOT_FOUND');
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
      const unchanged = original
        ? `EXISTS (SELECT 1 FROM members WHERE team_id=? AND id=? AND ${['last_name', 'first_name', 'grade', 'furigana', 'group_name', 'status', 'jersey_number', 'joined_at', 'left_at', 'display_order'].map((column) => `${column} IS ?`).join(' AND ')})`
        : '1';
      const originalBindings = original
        ? [team, original.id, ...bound(original)]
        : [];
      const activeAdded =
        values.filter((value) => value.status === 'active').length -
        Number(original?.status === 'active');
      const withinCapacity =
        "(?<=0 OR (SELECT count(*) FROM members WHERE team_id=? AND status='active')+?<=?)";
      const capacityBindings = [
        activeAdded,
        team,
        activeAdded,
        activeMemberLimit,
      ];
      const audit = db
        .prepare(
          `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at,operation_key)
    SELECT ?,?,?,?,?,'member',?,?,?,?,? WHERE ${currentSession} AND ${unchanged} AND ${withinCapacity}`,
        )
        .bind(
          auditId,
          team,
          actor.loginId,
          actor.loginName,
          mode === 'edit' ? 'update' : mode,
          entity,
          original ? JSON.stringify(original) : null,
          receiptSnapshot(fingerprint, outcome, outputs),
          at,
          operationKey,
          ...identity,
          ...originalBindings,
          ...capacityBindings,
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
      const [checks, staged, write] = await db.batch<{
        active: number;
        unchanged: number;
        withinCapacity: number;
      }>([
        db
          .prepare(
            `SELECT ${currentSession} AS active, ${unchanged} AS unchanged, ${withinCapacity} AS withinCapacity`,
          )
          .bind(...identity, ...originalBindings, ...capacityBindings),
        audit,
        ...importWrite,
      ]);
      const {
        active,
        unchanged: current,
        withinCapacity: hasRoom,
      } = checks.results[0];
      if (!active) return failure(c, 'UNAUTHORIZED');
      if (!current) return failure(c, 'VERSION_CONFLICT');
      if (!hasRoom) {
        return (
          (await committedOperation(c, operationKey, fingerprint)) ??
          failure(c, 'VALIDATION_ERROR', { activeMemberLimit })
        );
      }
      if (!staged.meta.changes) return failure(c, 'VERSION_CONFLICT');
      if (write.meta.changes !== values.length)
        throw new Error('Member write did not commit');
      return success(c, outcome);
    });
  };
