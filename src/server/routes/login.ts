import { z } from 'zod';
import { type Ctx, failure, success } from '../security/http';
import { recordFailure } from '../security/failure-limit';
import {
  type Credential,
  loginNamePattern,
  matchesPassword,
  normalizeLoginName,
} from '../security/password';
import {
  cookieValue,
  digest,
  newSession,
  type Role,
} from '../security/session';

const input = z.strictObject({
  loginName: z
    .string()
    .max(320)
    .transform(normalizeLoginName)
    .pipe(z.string().regex(loginNamePattern)),
  password: z.string().min(1).max(1024),
});
type Account = Credential & { id: string };

export const sharedLoginExists = `EXISTS (
  SELECT 1 FROM team_logins l JOIN teams t ON t.id=l.team_id
  WHERE l.login_name=? AND t.shared_login_disabled_at IS NULL
)`;
export const loginUnlocked = `NOT EXISTS (
  SELECT 1 FROM auth_failures WHERE key IN (?,?) AND failures=5 AND expires_at>?
)`;

export function rateLimited(c: Ctx, seconds: number) {
  c.header('Retry-After', String(Math.max(1, Math.ceil(seconds))));
  return failure(c, 'RATE_LIMITED');
}

export async function loginThrottle(
  c: Ctx,
  getIP: (request: Request) => string | null,
  loginName: string,
  now: number,
) {
  const ip = getIP(c.req.raw);
  if (!ip) throw new Error('Missing trusted IP');
  const keys = await Promise.all([
    digest(JSON.stringify(['login', loginName, ip])),
    digest(JSON.stringify(['personal-login', loginName, ip])),
  ]);
  const db = c.env.DB;
  const active = await db
    .prepare(
      `SELECT key,failures,expires_at FROM auth_failures WHERE key IN (?,?) AND expires_at>?
       ORDER BY failures DESC,expires_at DESC LIMIT 1`,
    )
    .bind(...keys, now)
    .first<{ key: string; failures: number; expires_at: number }>();
  return {
    keys,
    key: active?.key ?? keys[0],
    lock: active?.failures === 5 ? active.expires_at : null,
  };
}

export const clearLoginFailures = (db: D1Database, keys: string[]) =>
  db
    .prepare('DELETE FROM auth_failures WHERE key IN (?,?) AND changes()=1')
    .bind(...keys);

export function loginHandler(
  clock: () => number,
  getIP: (request: Request) => string | null,
  personalOnly = false,
) {
  return async (c: Ctx) => {
    const parsed = input.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return failure(c, 'INVALID_REQUEST');
    const { loginName, password } = parsed.data;
    const db = c.env.DB;
    const throttle = await loginThrottle(c, getIP, loginName, clock());
    if (throttle.lock !== null)
      return rateLimited(c, (throttle.lock - clock()) / 1000);

    const [sharedRows, accountRows] = await db.batch<Account>([
      db
        .prepare(
          `SELECT l.id,l.password_hash,l.salt,l.iterations
         FROM team_logins l JOIN teams t ON t.id=l.team_id
         WHERE l.login_name=? AND t.shared_login_disabled_at IS NULL`,
        )
        .bind(loginName),
      db
        .prepare(
          'SELECT id,password_hash,salt,iterations FROM personal_accounts WHERE login_name=?',
        )
        .bind(loginName),
    ]);
    const shared = sharedRows.results[0];
    const account = accountRows.results[0];
    const credential =
      shared && account ? null : (account ?? (personalOnly ? null : shared));
    if (!(await matchesPassword(password, credential ?? null)) || !credential) {
      const now = clock();
      const lock = await recordFailure(db, throttle.key, now);
      return lock === null
        ? failure(c, 'INVALID_CREDENTIALS')
        : rateLimited(c, (lock - now) / 1000);
    }

    const session = await newSession();
    const now = clock();
    const usedAt = new Date(now).toISOString();
    const personal = Boolean(account);
    const insert = account
      ? db
          .prepare(
            `INSERT INTO sessions(id_hash,login_id,last_used_at,account_id)
           SELECT ?,l.id,?,a.id FROM personal_accounts a
           JOIN account_team_memberships m ON m.account_id=a.id
           JOIN team_logins l ON l.id=m.login_id AND l.team_id=m.team_id
           WHERE a.id=? AND a.login_name=? AND a.password_hash=? AND a.salt=? AND a.iterations=?
             AND NOT ${sharedLoginExists} AND ${loginUnlocked}
           ORDER BY (l.role='admin') DESC,m.team_id LIMIT 1
           RETURNING login_id`,
          )
          .bind(
            session.idHash,
            usedAt,
            account.id,
            loginName,
            account.password_hash,
            account.salt,
            account.iterations,
            loginName,
            ...throttle.keys,
            now,
          )
      : db
          .prepare(
            `INSERT INTO sessions(id_hash,login_id,last_used_at)
           SELECT ?,l.id,? FROM team_logins l JOIN teams t ON t.id=l.team_id
           WHERE l.id=? AND l.login_name=? AND l.password_hash=? AND l.salt=? AND l.iterations=?
             AND t.shared_login_disabled_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM personal_accounts WHERE login_name=?)
             AND ${loginUnlocked}
           RETURNING login_id`,
          )
          .bind(
            session.idHash,
            usedAt,
            credential.id,
            loginName,
            credential.password_hash,
            credential.salt,
            credential.iterations,
            loginName,
            ...throttle.keys,
            now,
          );
    const [, , target] = await db.batch<{ team_id: string; role: Role }>([
      insert,
      clearLoginFailures(db, throttle.keys),
      db
        .prepare(
          'SELECT l.team_id,l.role FROM sessions s JOIN team_logins l ON l.id=s.login_id WHERE s.id_hash=?',
        )
        .bind(session.idHash),
    ]);
    const login = target.results[0];
    if (!login) {
      const { lock } = await loginThrottle(c, getIP, loginName, now);
      return lock === null
        ? failure(c, 'INVALID_CREDENTIALS')
        : rateLimited(c, (lock - now) / 1000);
    }
    c.header('Set-Cookie', cookieValue(session.token));
    return success(c, {
      teamId: login.team_id,
      role: login.role,
      ...(personal && { personal: true }),
    });
  };
}

export function trustedClientIP(request: Request): string | null {
  if (typeof request.cf?.colo !== 'string') return null;
  const value = request.headers.get('CF-Connecting-IP');
  if (!value) return null;
  if (
    /^\d{1,3}(\.\d{1,3}){3}$/.test(value) &&
    value.split('.').every((part) => Number(part) <= 255)
  )
    return value.split('.').map(Number).join('.');
  if (!value.includes(':') || !/^[\da-f:.]+$/i.test(value)) return null;
  try {
    return new URL(`https://[${value}]/`).hostname;
  } catch {
    return null;
  }
}
