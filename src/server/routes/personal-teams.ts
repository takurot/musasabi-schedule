import { z } from 'zod';
import { personalPassword } from '../../shared/personal-password';
import { type Ctx, failure, success } from '../security/http';
import {
  createCredential,
  loginNamePattern,
  matchesPassword,
  normalizeLoginName,
  passwordIterations,
  type Credential,
} from '../security/password';
import {
  cookieValue,
  currentSession,
  digest,
  newSession,
  sessionBindings,
  type Role,
} from '../security/session';
import { recordFailure } from '../security/failure-limit';
import { reserveTeamCreation } from '../security/team-creation-limit';
import {
  clearLoginFailures,
  loginHandler,
  loginThrottle,
  loginUnlocked,
  rateLimited,
  sharedLoginExists,
} from './login';

const day = 86_400_000;
const loginName = z
  .string()
  .max(320)
  .transform(normalizeLoginName)
  .pipe(z.string().regex(loginNamePattern));
const teamName = z
  .string()
  .max(240)
  .trim()
  .refine(
    (value) =>
      [...value].length >= 1 &&
      [...value].length <= 80 &&
      !/[\p{Cc}\p{Cs}]/u.test(value),
  );
const inviteCode = z.string().regex(/^[a-f0-9]{64}$/);
const teamId = z.string().regex(/^[-_a-zA-Z0-9]{1,80}$/);
const credentials = { loginName, password: personalPassword };
const signup = z.union([
  z.strictObject({ ...credentials, teamName }),
  z.strictObject({ ...credentials, inviteCode }),
]);
const teamInput = z.strictObject({ teamName });
const inviteInput = z.strictObject({ inviteCode });
const switchInput = z.strictObject({ teamId });
const emptyInput = z.strictObject({});
const accountBelowTeamLimit = `NOT EXISTS (
  SELECT 1 FROM account_team_memberships WHERE account_id=? LIMIT 1 OFFSET 9
)`;
type TeamSession = { teamId: string; role: Role; accountId: string };
const json = (c: Ctx) => c.req.json().catch(() => null);

const validInvitation =
  'EXISTS (SELECT 1 FROM team_invites WHERE token_hash=? AND team_id=? AND expires_at>?)';

async function findInvite(db: D1Database, code: string, now: number) {
  const hash = await digest(code);
  const team = await db
    .prepare(
      'SELECT team_id FROM team_invites WHERE token_hash=? AND expires_at>?',
    )
    .bind(hash, now)
    .first<string>('team_id');
  return team === null ? null : { team, hash };
}

function teamRoles(db: D1Database, team: string, existingRoles: Role[]) {
  return existingRoles.map((role) => {
    const id = crypto.randomUUID();
    return db
      .prepare(
        `INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
      SELECT ?,id,?,?,'','',? FROM teams WHERE id=?
      ON CONFLICT(team_id,role) DO NOTHING`,
      )
      .bind(id, role, '!' + id, passwordIterations, team);
  });
}

function provisionTeam(
  db: D1Database,
  account: string,
  team: string,
  name: string,
  guard: string,
  bindings: readonly unknown[],
) {
  return [
    db
      .prepare(`INSERT INTO teams(id,name) SELECT ?,? WHERE ${guard}`)
      .bind(team, name, ...bindings),
    ...teamRoles(db, team, ['admin', 'general']),
    db
      .prepare(
        `INSERT INTO lunch_menus(team_id,menu_number,name)
      SELECT t.id,m.value,'弁当' || m.value
      FROM teams t CROSS JOIN json_each('[1,2,3,4,5]') m WHERE t.id=?`,
      )
      .bind(team),
    db
      .prepare(
        `INSERT INTO account_team_memberships(account_id,team_id,login_id,revision)
       SELECT ?,team_id,id,? FROM team_logins WHERE team_id=? AND role='admin'`,
      )
      .bind(account, crypto.randomUUID(), team),
    db
      .prepare(
        'INSERT INTO team_owners(team_id,account_id) SELECT id,? FROM teams WHERE id=?',
      )
      .bind(account, team),
  ];
}

function activate(
  db: D1Database,
  account: string,
  team: string,
  tokenHash: string,
  now: number,
  guard = '1',
  bindings: readonly unknown[] = [],
) {
  return db
    .prepare(
      `INSERT INTO sessions(id_hash,login_id,last_used_at,account_id)
     SELECT ?,m.login_id,?,m.account_id FROM account_team_memberships m
     WHERE m.account_id=? AND m.team_id=? AND ${guard} RETURNING login_id`,
    )
    .bind(tokenHash, new Date(now).toISOString(), account, team, ...bindings);
}

function requireProvisionedSession(
  db: D1Database,
  team: string,
  account: string,
  session: string,
) {
  return db
    .prepare(
      `SELECT CASE WHEN EXISTS (SELECT 1 FROM teams WHERE id=?)
        AND NOT EXISTS (
          SELECT 1 FROM team_owners o JOIN sessions s ON s.account_id=o.account_id
          JOIN team_logins l ON l.id=s.login_id AND l.team_id=o.team_id AND l.role='admin'
          WHERE o.team_id=? AND o.account_id=? AND s.id_hash=?
        ) THEN json('invalid') END`,
    )
    .bind(team, team, account, session);
}

function finishActivation(c: Ctx, token: string, target: TeamSession) {
  c.header('Set-Cookie', cookieValue(token));
  return success(c, { ...target, personal: true });
}

function deletePriorSession(db: D1Database, oldId: string, newId: string) {
  return db
    .prepare(
      'DELETE FROM sessions WHERE id_hash=? AND EXISTS (SELECT 1 FROM sessions WHERE id_hash=?)',
    )
    .bind(oldId, newId);
}

function redeemInvitation(
  db: D1Database,
  account: string,
  team: string,
  hash: string,
  now: number,
  actorGuard: string,
  actorBindings: readonly unknown[],
) {
  return db
    .prepare(
      `INSERT INTO account_team_memberships(account_id,team_id,login_id,revision)
     SELECT ?,team_id,id,? FROM team_logins WHERE team_id=? AND role='general'
     AND ${validInvitation} AND ${actorGuard}
     ON CONFLICT(account_id,team_id) DO NOTHING`,
    )
    .bind(
      account,
      crypto.randomUUID(),
      team,
      hash,
      team,
      now,
      ...actorBindings,
    );
}

function consumeInvitation(db: D1Database, hash: string, sessionId: string) {
  return db
    .prepare(
      'DELETE FROM team_invites WHERE token_hash=? AND EXISTS (SELECT 1 FROM sessions WHERE id_hash=?)',
    )
    .bind(hash, sessionId);
}

export const signupPersonal =
  (clock: () => number, ip: (request: Request) => string | null) =>
  async (c: Ctx) => {
    const parsed = signup.safeParse(await json(c));
    if (!parsed.success) return failure(c, 'INVALID_REQUEST');
    const input = parsed.data,
      db = c.env.DB;
    const now = clock();
    if ('teamName' in input) {
      const retryAt = await reserveTeamCreation(
        db,
        ip(c.req.raw),
        'signup',
        now,
      );
      if (retryAt !== null) return rateLimited(c, (retryAt - now) / 1000);
    }
    const target =
      'teamName' in input
        ? {
            role: 'admin' as const,
            team: crypto.randomUUID(),
            name: input.teamName,
          }
        : await findInvite(db, input.inviteCode, now).then(
            (invite) =>
              invite && {
                role: 'general' as const,
                team: invite.team,
                hash: invite.hash,
              },
          );
    if (!target) return failure(c, 'NOT_FOUND');
    const existing = await db
      .prepare(
        `SELECT a.id,a.password_hash,a.salt,a.iterations,
        EXISTS (SELECT 1 FROM account_team_memberships m WHERE m.account_id=a.id) AS hasTeams
       FROM personal_accounts a WHERE a.login_name=?`,
      )
      .bind(input.loginName)
      .first<Credential & { id: string; hasTeams: number }>();
    const account = existing?.id ?? crypto.randomUUID();
    const register: D1PreparedStatement[] = [];
    let guard = 'EXISTS (SELECT 1 FROM personal_accounts WHERE id=?)';
    let parameters: unknown[] = [account];
    let reclaimKeys: string[] | null = null;
    if (existing) {
      if (existing.hasTeams) return failure(c, 'VERSION_CONFLICT');
      const {
        key,
        keys,
        lock: earlyLock,
      } = await loginThrottle(c, ip, input.loginName, clock());
      reclaimKeys = keys;
      if (earlyLock !== null)
        return rateLimited(c, (earlyLock - clock()) / 1000);
      if (!(await matchesPassword(input.password, existing))) {
        const at = clock();
        const lock = await recordFailure(db, key, at);
        return lock === null
          ? failure(c, 'VERSION_CONFLICT')
          : rateLimited(c, (lock - at) / 1000);
      }
      guard = `EXISTS (SELECT 1 FROM personal_accounts WHERE id=? AND password_hash=? AND salt=? AND iterations=?)
        AND NOT EXISTS (SELECT 1 FROM account_team_memberships WHERE account_id=?)
        AND NOT ${sharedLoginExists} AND ${loginUnlocked}`;
      parameters = [
        account,
        existing.password_hash,
        existing.salt,
        existing.iterations,
        account,
        input.loginName,
        ...keys,
        now,
      ];
    } else {
      const credential = await createCredential(input.password);
      register.push(
        db
          .prepare(
            `INSERT INTO personal_accounts(id,login_name,password_hash,salt,iterations)
         SELECT ?,?,?,?,? WHERE NOT ${sharedLoginExists}
           AND ${target.role === 'general' ? validInvitation : '1'}
         ON CONFLICT(login_name) DO NOTHING`,
          )
          .bind(
            account,
            input.loginName,
            credential.passwordHash,
            credential.salt,
            credential.iterations,
            input.loginName,
            ...(target.role === 'general'
              ? [target.hash, target.team, now]
              : []),
          ),
      );
    }

    const session = await newSession();
    const membership =
      target.role === 'admin'
        ? provisionTeam(
            db,
            account,
            target.team,
            target.name,
            guard,
            parameters,
          )
        : [
            redeemInvitation(
              db,
              account,
              target.team,
              target.hash,
              now,
              guard,
              parameters,
            ),
          ];
    const results = await db.batch([
      ...register,
      ...membership,
      activate(
        db,
        account,
        target.team,
        session.idHash,
        now,
        target.role === 'admin' ? '1' : 'changes()=1',
      ),
      ...(target.role === 'admin'
        ? [requireProvisionedSession(db, target.team, account, session.idHash)]
        : []),
      ...(reclaimKeys ? [clearLoginFailures(db, reclaimKeys)] : []),
      ...(target.role === 'general'
        ? [consumeInvitation(db, target.hash, session.idHash)]
        : []),
    ]);
    if (results[register.length + membership.length].results.length !== 1) {
      if (
        target.role === 'general' &&
        !(await db
          .prepare(`SELECT 1 WHERE ${validInvitation}`)
          .bind(target.hash, target.team, clock())
          .first())
      )
        return failure(c, 'NOT_FOUND');
      return failure(c, 'VERSION_CONFLICT');
    }
    return finishActivation(c, session.token, {
      teamId: target.team,
      role: target.role,
      accountId: account,
    });
  };

export const loginPersonal = (
  clock: () => number,
  getIP: (request: Request) => string | null,
) => loginHandler(clock, getIP, true);

export async function readAccountTeams(c: Ctx) {
  const actor = c.get('principal'),
    db = c.env.DB;
  const query = actor.accountId
    ? db
        .prepare(
          `SELECT t.id AS teamId,t.name AS teamName,l.role
        FROM account_team_memberships m JOIN team_logins l ON l.id=m.login_id
        JOIN teams t ON t.id=m.team_id WHERE m.account_id=? ORDER BY t.name,t.id`,
        )
        .bind(actor.accountId)
    : db
        .prepare(
          `SELECT t.id AS teamId,t.name AS teamName,l.role
        FROM team_logins l JOIN teams t ON t.id=l.team_id WHERE l.id=?`,
        )
        .bind(actor.loginId);
  return success(c, { teams: (await query.all()).results });
}

export const createAccountTeam =
  (clock: () => number, ip: (request: Request) => string | null) =>
  async (c: Ctx) => {
    const actor = c.get('principal'),
      db = c.env.DB;
    if (!actor.accountId) return failure(c, 'FORBIDDEN');
    const parsed = teamInput.safeParse(await json(c));
    if (!parsed.success) return failure(c, 'INVALID_REQUEST');
    const now = clock();
    const retryAt = await reserveTeamCreation(
      db,
      ip(c.req.raw),
      'account',
      now,
    );
    if (retryAt !== null) return rateLimited(c, (retryAt - now) / 1000);

    const team = crypto.randomUUID(),
      session = await newSession();
    const identity = [...sessionBindings(actor, now), actor.accountId];
    const [decision, created] = await db.batch<{
      active: number;
      underLimit: number;
    }>([
      db
        .prepare(
          `SELECT ${currentSession} AS active, ${accountBelowTeamLimit} AS underLimit`,
        )
        .bind(...identity),
      ...provisionTeam(
        db,
        actor.accountId,
        team,
        parsed.data.teamName,
        `${currentSession} AND ${accountBelowTeamLimit}`,
        identity,
      ),
      activate(db, actor.accountId, team, session.idHash, now),
      requireProvisionedSession(db, team, actor.accountId, session.idHash),
      deletePriorSession(db, actor.idHash, session.idHash),
    ]);
    if (!decision.results[0]?.active) return failure(c, 'UNAUTHORIZED');
    if (!decision.results[0].underLimit) return failure(c, 'FORBIDDEN');
    if (created.meta.changes !== 1)
      throw new Error('Team creation did not commit');
    return finishActivation(c, session.token, {
      teamId: team,
      role: 'admin',
      accountId: actor.accountId,
    });
  };

export const joinAccountTeam = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal'),
    db = c.env.DB;
  if (!actor.accountId) return failure(c, 'FORBIDDEN');
  const parsed = inviteInput.safeParse(await json(c));
  if (!parsed.success) return failure(c, 'INVALID_REQUEST');
  const session = await newSession(),
    now = clock();
  const target = await findInvite(db, parsed.data.inviteCode, now);
  if (!target) return failure(c, 'NOT_FOUND');
  const [joined] = await db.batch([
    redeemInvitation(
      db,
      actor.accountId,
      target.team,
      target.hash,
      now,
      currentSession,
      sessionBindings(actor, now),
    ),
    activate(
      db,
      actor.accountId,
      target.team,
      session.idHash,
      now,
      'changes()=1',
    ),
    consumeInvitation(db, target.hash, session.idHash),
    deletePriorSession(db, actor.idHash, session.idHash),
  ]);
  if (joined.meta.changes !== 1) {
    return (await findInvite(db, parsed.data.inviteCode, clock()))
      ? failure(c, 'VERSION_CONFLICT')
      : failure(c, 'NOT_FOUND');
  }
  return finishActivation(c, session.token, {
    teamId: target.team,
    role: 'general',
    accountId: actor.accountId,
  });
};

export const switchAccountTeam = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal'),
    db = c.env.DB;
  if (!actor.accountId) return failure(c, 'FORBIDDEN');
  const parsed = switchInput.safeParse(await json(c));
  if (!parsed.success) return failure(c, 'INVALID_REQUEST');
  const { teamId } = parsed.data;
  const session = await newSession(),
    now = clock();
  const actorBindings = sessionBindings(actor, now);
  const [verified, , target] = await db.batch<{ active?: number; role?: Role }>(
    [
      db.prepare(`SELECT ${currentSession} AS active`).bind(...actorBindings),
      activate(
        db,
        actor.accountId,
        teamId,
        session.idHash,
        now,
        currentSession,
        actorBindings,
      ),
      db
        .prepare(
          'SELECT l.role FROM sessions s JOIN team_logins l ON l.id=s.login_id WHERE s.id_hash=?',
        )
        .bind(session.idHash),
      deletePriorSession(db, actor.idHash, session.idHash),
    ],
  );
  if (!verified.results[0]?.active) return failure(c, 'UNAUTHORIZED');
  const role = target.results[0]?.role;
  if (!role) return failure(c, 'NOT_FOUND');
  return finishActivation(c, session.token, {
    teamId,
    role,
    accountId: actor.accountId,
  });
};

export const createTeamInvite = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal'),
    db = c.env.DB;
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  if (!emptyInput.safeParse(await json(c)).success)
    return failure(c, 'INVALID_REQUEST');
  const { token, idHash } = await newSession();
  const now = clock();
  const expiresAt = now + day;
  const anchor = crypto.randomUUID();
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO team_invites(token_hash,team_id,expires_at) SELECT ?,?,? WHERE ${currentSession}`,
      )
      .bind(idHash, actor.teamId, expiresAt, ...sessionBindings(actor, now)),
    db
      .prepare(
        `INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
       SELECT ?,team_id,'general','!' || ?,'','',? FROM team_invites WHERE token_hash=?
       ON CONFLICT(team_id,role) DO NOTHING`,
      )
      .bind(anchor, anchor, passwordIterations, idHash),
    db
      .prepare(
        `DELETE FROM team_invites
         WHERE token_hash IN (SELECT token_hash FROM team_invites WHERE team_id=? AND expires_at<=? ORDER BY expires_at LIMIT 100)
         AND EXISTS (SELECT 1 FROM team_invites WHERE token_hash=?)`,
      )
      .bind(actor.teamId, now, idHash),
  ]);
  return inserted.meta.changes === 1
    ? success(c, { code: token, expiresAt: new Date(expiresAt).toISOString() })
    : failure(c, 'UNAUTHORIZED');
};
