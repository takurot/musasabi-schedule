import { hex } from './password';

export const sessionLifetime = 30 * 24 * 60 * 60 * 1000;
export const sessionCookie = '__Host-musasabi';
export type Role = 'admin' | 'general';
export type Principal = {
  loginId: string;
  loginName: string;
  teamId: string;
  role: Role;
  idHash: string;
  accountId?: string | null;
};

export async function digest(value: string) {
  return hex(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
    ),
  );
}

export function tokenFrom(request: Request) {
  const matches = request.headers
    .get('Cookie')
    ?.split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${sessionCookie}=`));
  if (matches?.length !== 1) return null;
  const token = matches[0].slice(sessionCookie.length + 1);
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

export function cookieValue(token: string, maxAge = sessionLifetime / 1000) {
  return `${sessionCookie}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

export const sessionCutoff = (now: number) =>
  new Date(now - sessionLifetime).toISOString();

// Use the direct D1 binding (primary), never a read-replica session.
const activeMembership = `(
  (s.account_id IS NULL AND EXISTS (
    SELECT 1 FROM team_logins shared JOIN teams t ON t.id=shared.team_id
    WHERE shared.id=s.login_id AND t.shared_login_disabled_at IS NULL
  )) OR EXISTS (
    SELECT 1 FROM account_team_memberships m
    WHERE m.account_id=s.account_id AND m.login_id=s.login_id
  )
)`;

export async function authenticate(
  db: D1Database,
  token: string,
  now: number,
  touch = true,
) {
  const idHash = await digest(token);
  if (!touch)
    return db
      .prepare(
        `SELECT s.id_hash AS idHash,l.id AS loginId,l.team_id AS teamId,l.role,s.account_id AS accountId,
          coalesce((SELECT login_name FROM personal_accounts WHERE id=s.account_id),l.login_name) AS loginName
    FROM sessions s JOIN team_logins l ON l.id=s.login_id WHERE s.id_hash=? AND s.last_used_at>? AND ${activeMembership}`,
      )
      .bind(idHash, sessionCutoff(now))
      .first<Principal>();
  return db
    .prepare(
      `UPDATE sessions AS s SET last_used_at=max(last_used_at,?)
    WHERE id_hash=? AND last_used_at>? AND ${activeMembership}
    RETURNING id_hash AS idHash, login_id AS loginId, account_id AS accountId,
      (SELECT team_id FROM team_logins WHERE id=login_id) AS teamId,
      (SELECT role FROM team_logins WHERE id=login_id) AS role,
      coalesce((SELECT login_name FROM personal_accounts WHERE id=account_id),
        (SELECT login_name FROM team_logins WHERE id=login_id)) AS loginName`,
    )
    .bind(new Date(now).toISOString(), idHash, sessionCutoff(now))
    .first<Principal>();
}

// Bound as digest, login ID, team ID, role and session cutoff (in that order).
export const currentSession = `EXISTS (
  SELECT 1 FROM sessions s JOIN team_logins l ON l.id=s.login_id
  WHERE s.id_hash=? AND l.id=? AND l.team_id=? AND l.role=? AND s.last_used_at>? AND ${activeMembership}
)`;
export const sessionBindings = (principal: Principal, now: number) =>
  [
    principal.idHash,
    principal.loginId,
    principal.teamId,
    principal.role,
    sessionCutoff(now),
  ] as const;

export async function newSession() {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  return { token, idHash: await digest(token) };
}
