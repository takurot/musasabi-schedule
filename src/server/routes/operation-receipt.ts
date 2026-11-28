import { z } from 'zod';
import { failure, success, type Ctx } from '../security/http';
import { digest } from '../security/session';

const validate = z.uuid();
const keyFor = (c: Ctx, key: string) => {
  const actor = c.get('principal');
  return digest(
    JSON.stringify(['management', actor.teamId, actor.loginId, key]),
  );
};
const resultSchema = z.object({
  operationDigest: z.string(),
  result: z.object({ id: z.string().optional(), count: z.number().optional() }),
});
const receiptAt = async (c: Ctx, id: string) => {
  const actor = c.get('principal');
  const json = await c.env.DB.prepare(
    'SELECT after_json FROM audit_logs WHERE id=? AND team_id=? AND login_id=?',
  )
    .bind(id, actor.teamId, actor.loginId)
    .first<string>('after_json');
  if (!json) return null;
  const parsed = resultSchema.safeParse(JSON.parse(json));
  return parsed.success ? parsed.data : null;
};

export async function operation(c: Ctx, input: unknown) {
  const key = c.req.header('X-Operation-Id');
  if (!key) return { id: crypto.randomUUID(), fingerprint: null } as const;
  if (!validate.safeParse(key).success)
    return { error: failure(c, 'INVALID_REQUEST') } as const;
  const id = await keyFor(c, key);
  const fingerprint = await digest(
    JSON.stringify([c.req.method, c.req.path, input]),
  );
  return { id, fingerprint } as const;
}

export async function committedOperation(
  c: Ctx,
  id: string,
  fingerprint: string | null,
) {
  if (!fingerprint) return null;
  const stored = await receiptAt(c, id);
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
  id: string,
  fingerprint: string | null,
  run: () => Promise<Response>,
) {
  const prior = await committedOperation(c, id, fingerprint);
  if (prior) return prior;
  try {
    const response = await run();
    if (response.status !== 409) return response;
    return (await committedOperation(c, id, fingerprint)) ?? response;
  } catch (error) {
    const committed = await committedOperation(c, id, fingerprint);
    if (committed) return committed;
    throw error;
  }
}
