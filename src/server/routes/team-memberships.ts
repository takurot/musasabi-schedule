import { z } from 'zod';
import { recordFailure } from '../security/failure-limit';
import { type Ctx, failure, success } from '../security/http';
import {
  matchesPassword,
  passwordIterations,
  type Credential,
} from '../security/password';
import { currentSession, sessionBindings } from '../security/session';
import { loginThrottle, loginUnlocked, rateLimited } from './login';

const role = z.enum(['admin', 'general']);
const revision = z.string().max(36);
const patchInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('promote'),
    expectedRole: z.literal('general'),
    revision,
  }),
  z.strictObject({
    action: z.literal('demote'),
    expectedRole: z.literal('admin'),
    revision,
  }),
  z.strictObject({
    action: z.literal('transfer'),
    expectedRole: z.literal('admin'),
    revision,
    password: z.string().min(1).max(1024),
  }),
]);
const deleteInput = z
  .strictObject({ expectedRole: role, revision })
  .transform((value) => ({ ...value, action: 'remove' as const }));

export async function readTeamMemberships(c: Ctx) {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const result = await c.env.DB.prepare(
    `SELECT m.account_id AS accountId,a.login_name AS loginName,l.role,m.revision,
      (o.account_id IS NOT NULL AND l.role='admin') AS isOwner
     FROM account_team_memberships m
     JOIN personal_accounts a ON a.id=m.account_id
     JOIN team_logins l ON l.id=m.login_id
     LEFT JOIN team_owners o ON o.team_id=m.team_id AND o.account_id=m.account_id
     WHERE m.team_id=? ORDER BY a.login_name`,
  )
    .bind(actor.teamId)
    .all<{
      accountId: string;
      loginName: string;
      role: 'admin' | 'general';
      revision: string;
      isOwner: number;
    }>();
  const members = result.results.map((member) => ({
    ...member,
    isOwner: Boolean(member.isOwner),
  }));
  const owner = members.find((member) => member.isOwner);
  return success(c, {
    members,
    ownerStatus: !owner
      ? 'unset'
      : owner.accountId === actor.accountId
        ? 'owner'
        : 'managed',
  });
}

export function changeTeamMembership(
  clock: () => number,
  ip: (request: Request) => string | null,
  method: 'patch' | 'delete',
) {
  return async (c: Ctx) => {
    const actor = c.get('principal');
    if (actor.role !== 'admin' || !actor.accountId)
      return failure(c, 'FORBIDDEN');
    const account = z.uuid().safeParse(c.req.param('accountId'));
    if (!account.success) return failure(c, 'NOT_FOUND');
    const db = c.env.DB;
    const owner = `EXISTS (SELECT 1 FROM team_owners WHERE team_id=? AND account_id=?)
      AND EXISTS (SELECT 1 FROM sessions WHERE id_hash=? AND account_id=?)`;
    const ownerBindings = [
      actor.teamId,
      actor.accountId,
      actor.idHash,
      actor.accountId,
    ];
    const authority = () =>
      db
        .prepare(`SELECT ${currentSession} AS active, ${owner} AS owner`)
        .bind(...sessionBindings(actor, clock()), ...ownerBindings)
        .first<{ active: number; owner: number }>();
    const raw = await c.req.json().catch(() => null);
    const parsed =
      method === 'patch'
        ? patchInput.safeParse(raw)
        : deleteInput.safeParse(raw);
    if (!parsed.success) {
      const current = await authority();
      if (!current?.active) return failure(c, 'UNAUTHORIZED');
      return failure(c, current.owner ? 'INVALID_REQUEST' : 'FORBIDDEN');
    }
    const input = parsed.data;
    const { action } = input;
    let credentialGuard = '1';
    let credentialBindings: unknown[] = [];
    let throttleKeys: string[] | undefined;
    if (action === 'transfer') {
      const current = await authority();
      if (!current?.active) return failure(c, 'UNAUTHORIZED');
      if (!current.owner) return failure(c, 'FORBIDDEN');
      const throttle = await loginThrottle(c, ip, actor.loginName, clock());
      if (throttle.lock !== null) {
        const latest = await authority();
        if (!latest?.active) return failure(c, 'UNAUTHORIZED');
        if (!latest.owner) return failure(c, 'FORBIDDEN');
        return rateLimited(c, (throttle.lock - clock()) / 1000);
      }
      const credential = await db
        .prepare(
          'SELECT password_hash,salt,iterations FROM personal_accounts WHERE id=?',
        )
        .bind(actor.accountId)
        .first<Credential>();
      if (!credential || !(await matchesPassword(input.password, credential))) {
        const at = clock();
        const lock = await recordFailure(
          db,
          throttle.key,
          at,
          sessionBindings(actor, at),
        );
        if (lock === 'unauthorized') return failure(c, 'UNAUTHORIZED');
        return lock === null
          ? failure(c, 'FORBIDDEN')
          : rateLimited(c, (lock - at) / 1000);
      }
      throttleKeys = throttle.keys;
      credentialGuard = `EXISTS (SELECT 1 FROM personal_accounts
        WHERE id=? AND password_hash=? AND salt=? AND iterations=? AND login_name=?)`;
      credentialBindings = [
        actor.accountId,
        credential.password_hash,
        credential.salt,
        credential.iterations,
        actor.loginName,
      ];
    }

    const now = clock();
    const session = sessionBindings(actor, now);
    const target = [account.data, actor.teamId] as const;
    const targetGuard = `account_id=? AND team_id=? AND revision=?
      AND login_id IN (SELECT id FROM team_logins WHERE team_id=? AND role=?)
      AND NOT EXISTS (SELECT 1 FROM team_owners WHERE team_id=? AND account_id=?)`;
    const targetBindings = [
      ...target,
      input.revision,
      actor.teamId,
      input.expectedRole,
      actor.teamId,
      account.data,
    ];
    const unlocked = throttleKeys ? loginUnlocked : '1';
    const lockBindings = throttleKeys ? [...throttleKeys, now] : [];
    const auditId = crypto.randomUUID();
    const marker = 'EXISTS (SELECT 1 FROM audit_logs WHERE id=?)';
    const nextRole = action === 'promote' ? 'admin' : 'general';
    const before =
      action === 'transfer'
        ? { role: 'admin', ownerAccountId: actor.accountId }
        : { role: input.expectedRole };
    const after =
      action === 'transfer'
        ? { role: 'admin', ownerAccountId: account.data }
        : { role: nextRole };

    const update =
      action === 'transfer'
        ? db
            .prepare(
              `UPDATE team_owners SET account_id=? WHERE team_id=? AND account_id=? AND ${marker}`,
            )
            .bind(account.data, actor.teamId, actor.accountId, auditId)
        : action === 'remove'
          ? db
              .prepare(
                `DELETE FROM account_team_memberships WHERE account_id=? AND team_id=? AND ${marker}`,
              )
              .bind(...target, auditId)
          : db
              .prepare(
                `UPDATE account_team_memberships SET revision=?,
            login_id=(SELECT id FROM team_logins WHERE team_id=? AND role=?)
            WHERE account_id=? AND team_id=? AND ${marker}`,
              )
              .bind(
                crypto.randomUUID(),
                actor.teamId,
                nextRole,
                ...target,
                auditId,
              );
    const affectedAccounts =
      action === 'transfer' ? [account.data, actor.accountId] : [account.data];
    const targetSessions = `account_id IN (${affectedAccounts.map(() => '?').join(',')})
      AND login_id IN (SELECT id FROM team_logins WHERE team_id=?)`;
    const sessionTargets = [...affectedAccounts, actor.teamId];
    const [decision, audited] = await db.batch<{
      active: number;
      owner: number;
      credentialValid: number;
      lockedUntil: number | null;
    }>([
      db
        .prepare(
          `SELECT ${currentSession} AS active, ${owner} AS owner,
        ${credentialGuard} AS credentialValid,
        ${throttleKeys ? '(SELECT max(expires_at) FROM auth_failures WHERE key IN (?,?) AND failures=5 AND expires_at>?)' : 'NULL'} AS lockedUntil`,
        )
        .bind(
          ...session,
          ...ownerBindings,
          ...credentialBindings,
          ...lockBindings,
        ),
      db
        .prepare(
          `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at)
         SELECT ?,team_id,?,?,?,'team_membership',account_id,?,?,?
         FROM account_team_memberships WHERE ${targetGuard}
         AND ${currentSession} AND ${owner} AND ${credentialGuard} AND ${unlocked}`,
        )
        .bind(
          auditId,
          actor.loginId,
          actor.loginName,
          'team_membership.' + action,
          JSON.stringify(before),
          action === 'remove' ? null : JSON.stringify(after),
          new Date(now).toISOString(),
          ...targetBindings,
          ...session,
          ...ownerBindings,
          ...credentialBindings,
          ...lockBindings,
        ),
      ...(action === 'demote'
        ? [
            db
              .prepare(
                `INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
           SELECT ?,?,'general',?,'','',? WHERE ${marker}
           ON CONFLICT(team_id,role) DO NOTHING`,
              )
              .bind(
                crypto.randomUUID(),
                actor.teamId,
                '!' + crypto.randomUUID(),
                passwordIterations,
                auditId,
              ),
          ]
        : []),
      update,
      db
        .prepare(
          `SELECT CASE WHEN changes()!=1 AND ${marker} THEN json('invalid') END`,
        )
        .bind(auditId),
      ...(action === 'transfer'
        ? [
            db
              .prepare(
                `UPDATE account_team_memberships SET revision=?
          WHERE team_id=? AND account_id IN (?,?) AND ${marker}`,
              )
              .bind(
                crypto.randomUUID(),
                actor.teamId,
                ...affectedAccounts,
                auditId,
              ),
            db
              .prepare(
                `SELECT CASE WHEN changes()!=2 AND ${marker} THEN json('invalid') END`,
              )
              .bind(auditId),
          ]
        : []),
      db
        .prepare(`DELETE FROM sessions WHERE ${targetSessions} AND ${marker}`)
        .bind(...sessionTargets, auditId),
      db
        .prepare(
          `SELECT CASE WHEN EXISTS (SELECT 1 FROM sessions WHERE ${targetSessions})
        AND ${marker} THEN json('invalid') END`,
        )
        .bind(...sessionTargets, auditId),
      ...(throttleKeys
        ? [
            db
              .prepare(
                `DELETE FROM auth_failures WHERE key IN (?,?) AND ${marker}`,
              )
              .bind(...throttleKeys, auditId),
          ]
        : []),
    ]);
    const result = decision.results[0];
    if (!result?.active) return failure(c, 'UNAUTHORIZED');
    if (!result.owner || !result.credentialValid)
      return failure(c, 'FORBIDDEN');
    if (result.lockedUntil)
      return rateLimited(c, (result.lockedUntil - now) / 1000);
    if (audited.meta.changes !== 1) return failure(c, 'VERSION_CONFLICT');
    if (action === 'transfer') return success(c, { transferred: true });
    if (action === 'remove') return success(c, { removed: true });
    return success(c, { role: nextRole });
  };
}
