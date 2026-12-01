import { z } from 'zod';
import { auditFilters, type AuditEntry } from '../../shared/audit-list';
import { failure, success, type Ctx } from '../security/http';
import { digest } from '../security/session';

const search = auditFilters.safeExtend({
  limit: z
    .string()
    .regex(/^(?:[1-9]|[1-9][0-9]|100)$/)
    .transform(Number)
    .optional(),
  cursor: z
    .string()
    .max(384)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});
const cursorSchema = z.tuple([
  z.string().regex(/^[a-f0-9]{64}$/),
  z.iso.datetime({ precision: 3 }),
  z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
]);

function decodeCursor(value: string) {
  try {
    return cursorSchema.parse(
      JSON.parse(atob(value.replaceAll('-', '+').replaceAll('_', '/'))),
    );
  } catch {
    return undefined;
  }
}

const nextJstMidnight = (date: string, nextDay = false) =>
  new Date(
    Date.parse(`${date}T00:00:00+09:00`) + (nextDay ? 86_400_000 : 0),
  ).toISOString();

export async function auditList(c: Ctx) {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const params = [...new URL(c.req.url).searchParams];
  if (new Set(params.map(([key]) => key)).size !== params.length)
    return failure(c, 'INVALID_REQUEST');
  const input = search.safeParse(Object.fromEntries(params));
  if (!input.success) return failure(c, 'INVALID_REQUEST');
  const { operator, entityType, entityId, from, to, limit, cursor } =
    input.data;
  if (cursor && !limit) return failure(c, 'INVALID_REQUEST');
  const canonicalId =
    entityType === 'answer' && entityId
      ? JSON.stringify(JSON.parse(entityId))
      : entityId;
  const predicates = ['team_id=?'];
  const bindings: (string | number)[] = [actor.teamId];
  const filters = [
    ['operator_name=?', operator],
    ['entity_type=?', entityType],
    ['entity_id=?', canonicalId],
    ['created_at>=?', from && nextJstMidnight(from)],
    ['created_at<?', to && nextJstMidnight(to, true)],
  ] as const;
  for (const [predicate, value] of filters) {
    if (value !== undefined) {
      predicates.push(predicate);
      bindings.push(value);
    }
  }
  // Context binding detects accidental reuse; it is not authorization. Every
  // row is still selected only by the authenticated team's bound predicate.
  const scope =
    limit &&
    (await digest(
      JSON.stringify([
        actor.teamId,
        operator,
        entityType,
        canonicalId,
        from,
        to,
        limit,
      ]),
    ));
  if (cursor) {
    const key = decodeCursor(cursor);
    if (!key || key[0] !== scope) return failure(c, 'INVALID_REQUEST');
    predicates.push('(created_at,id)<(?,?)');
    bindings.push(key[1], key[2]);
  }
  const { results } = await c.env.DB.prepare(
    `SELECT id,login_id AS loginId,operator_name AS operatorName,action,entity_type AS entityType,entity_id AS entityId,created_at AS createdAt FROM audit_logs WHERE ${predicates.join(' AND ')} ORDER BY created_at DESC,id DESC LIMIT ?`,
  )
    .bind(...bindings, limit ? limit + 1 : 100)
    .all<AuditEntry>();
  if (!limit) return success(c, { entries: results });
  const entries = results.slice(0, limit);
  const last = entries.at(-1);
  const nextCursor =
    last && results.length > limit
      ? btoa(JSON.stringify([scope, last.createdAt, last.id]))
          .replaceAll('+', '-')
          .replaceAll('/', '_')
          .replace(/=+$/, '')
      : null;
  return success(c, { entries, nextCursor });
}
