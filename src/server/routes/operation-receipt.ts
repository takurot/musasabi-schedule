import { z } from 'zod';
import { failure, success, type Ctx } from '../security/http';
import { digest } from '../security/session';

const validate = z.uuid();
const keyFor = (c: Ctx, key: string) => {
  const actor = c.get('principal');
  return digest(
    JSON.stringify(
      actor.accountId
        ? ['personal-management', actor.teamId, actor.accountId, key]
        : ['management', actor.teamId, actor.loginId, key],
    ),
  );
};
const resultSchema = z.object({
  operationDigest: z.string(),
  result: z.object({ id: z.string().optional(), count: z.number().optional() }),
});
const receiptAt = async (c: Ctx, operationKey: string) => {
  const actor = c.get('principal');
  // A v0.2 development receipt stored in id remains readable, never a write marker.
  const json = await c.env.DB.prepare(
    `SELECT after_json FROM audit_logs WHERE team_id=? AND login_id=?
     AND (operation_key=? OR (operation_key IS NULL AND id=?))
     ORDER BY operation_key IS NULL LIMIT 1`,
  )
    .bind(actor.teamId, actor.loginId, operationKey, operationKey)
    .first<string>('after_json');
  if (!json) return null;
  const parsed = resultSchema.safeParse(JSON.parse(json));
  return parsed.success ? parsed.data : null;
};

export async function operation(c: Ctx, input: unknown) {
  const key = c.req.header('X-Operation-Id');
  const auditId = crypto.randomUUID();
  if (!key) return { auditId, operationKey: null, fingerprint: null } as const;
  if (!validate.safeParse(key).success)
    return { error: failure(c, 'INVALID_REQUEST') } as const;
  const operationKey = await keyFor(c, key);
  const fingerprint = await digest(
    JSON.stringify([c.req.method, c.req.path, input]),
  );
  return { auditId, operationKey, fingerprint } as const;
}

export async function committedOperation(
  c: Ctx,
  operationKey: string | null,
  fingerprint: string | null,
) {
  if (!operationKey || !fingerprint) return null;
  const stored = await receiptAt(c, operationKey);
  if (!stored) return null;
  return stored.operationDigest === fingerprint
    ? success(c, stored.result)
    : failure(c, 'VERSION_CONFLICT');
}

export async function readOperation(c: Ctx) {
  if (c.get('principal').role !== 'admin') return failure(c, 'FORBIDDEN');
  const key = c.req.param('key');
  if (!key || !validate.safeParse(key).success) return failure(c, 'NOT_FOUND');
  const result = await receiptAt(c, await keyFor(c, key));
  return result ? success(c, result.result) : failure(c, 'NOT_FOUND');
}

export function receiptSnapshot(
  fingerprint: string | null,
  result: { id?: string; count?: number },
  changes: unknown,
) {
  return JSON.stringify(
    fingerprint ? { operationDigest: fingerprint, result, changes } : changes,
  );
}

export async function withOperation(
  c: Ctx,
  operationKey: string | null,
  fingerprint: string | null,
  run: () => Promise<Response>,
) {
  const prior = await committedOperation(c, operationKey, fingerprint);
  if (prior) return prior;
  try {
    const response = await run();
    if (response.status !== 409) return response;
    return (await committedOperation(c, operationKey, fingerprint)) ?? response;
  } catch (error) {
    const committed = await committedOperation(c, operationKey, fingerprint);
    if (committed) return committed;
    throw error;
  }
}
