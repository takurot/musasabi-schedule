import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { stdin } from 'node:process';
import {
  createCredential,
  loginNamePattern,
  normalizeLoginName,
} from '../src/server/security/password.ts';

const insertLogin = `INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
       SELECT ?,id,?,?,?,?,? FROM teams WHERE id=?`;

async function passwordFromStdin() {
  // A TTY would echo the secret; ask the caller for a safe, non-echoing pipe.
  if (stdin.isTTY) throw new Error('Use a non-echoing pipe');
  const chunks = [];
  let size = 0;
  for await (const chunk of stdin) {
    size += chunk.length;
    if (size > 4098) throw new Error('Password input too large');
    chunks.push(chunk);
  }
  const password = new TextDecoder('utf-8', { fatal: true })
    .decode(Buffer.concat(chunks))
    .replace(/\r?\n$/, '');
  if (
    [...password].length < 10 ||
    password.length > 1024 ||
    /[\r\n]/.test(password)
  )
    throw new Error('Invalid password');
  return password;
}

async function loginParameters(team, role, name) {
  const { passwordHash, salt, iterations } = await createCredential(
    await passwordFromStdin(),
  );
  return [
    crypto.randomUUID(),
    role,
    name,
    passwordHash,
    salt,
    iterations,
    team,
  ];
}

async function localLogin(state, team, role, name) {
  if (!(await stat(state)).isDirectory())
    throw new Error('Invalid local state');
  const params = await loginParameters(team, role, name);
  const { getPlatformProxy } = await import('wrangler');
  const proxy = await getPlatformProxy({
    configPath: 'wrangler.jsonc',
    persist: { path: join(state, 'v3') },
    remoteBindings: false,
  });
  try {
    const result = await proxy.env.DB.prepare(insertLogin)
      .bind(...params)
      .run();
    if (result.meta.changes !== 1) throw new Error('Target team not found');
  } finally {
    await proxy.dispose();
  }
}

async function d1Request(url, token, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('D1 API error');
  const body = await response.json();
  if (body?.success !== true) throw new Error('D1 API error');
  return body.result;
}

async function remoteLogin(configPath, team, role, name) {
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const { accountId, databaseId, databaseName } = config;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (
    Object.keys(config).length !== 3 ||
    typeof accountId !== 'string' ||
    !/^[a-f0-9]{32}$/.test(accountId) ||
    typeof databaseId !== 'string' ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(databaseId) ||
    typeof databaseName !== 'string' ||
    !databaseName ||
    !token?.trim()
  )
    throw new Error('Invalid remote target');

  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}`;
  const database = await d1Request(url, token);
  if (database?.uuid !== databaseId || database.name !== databaseName)
    throw new Error('Unexpected database identity');

  const params = (await loginParameters(team, role, name)).map(String);
  const result = await d1Request(`${url}/query`, token, {
    method: 'POST',
    body: JSON.stringify({ sql: insertLogin + ' RETURNING id', params }),
  });
  const written = result?.[0];
  if (
    !Array.isArray(result) ||
    result.length !== 1 ||
    written?.success !== true ||
    written.meta?.changes !== 1 ||
    written.results?.length !== 1 ||
    written.results[0]?.id !== params[0]
  )
    throw new Error('Login write not confirmed');
}

async function run(args) {
  const [mode, target, team, role, rawName] = args;
  const name = normalizeLoginName(rawName ?? '');
  if (
    args.length !== 5 ||
    !['--local', '--remote'].includes(mode) ||
    !isAbsolute(target) ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(team) ||
    (role !== 'admin' && role !== 'general') ||
    !loginNamePattern.test(name)
  )
    throw new Error('Invalid invocation');
  if (mode === '--remote') return remoteLogin(target, team, role, name);
  return localLogin(target, team, role, name);
}

const args = process.argv.slice(2);
const remote = args[0] === '--remote';
try {
  await run(args);
  console.log(remote ? 'Remote login created.' : 'Local login created.');
} catch {
  console.error(
    remote
      ? 'Remote login creation failed or could not be confirmed. Use --remote <absolute-target-json> <team-id> <admin|general> <login-name>, a D1 API token in CLOUDFLARE_API_TOKEN, and a non-echoing stdin pipe. Check the target and existing login before retrying.'
      : 'Local login creation failed. Use --local <absolute-state-dir> <team-id> <admin|general> <login-name> and a non-echoing stdin pipe. Check the migration, team and duplicates.',
  );
  process.exitCode = 1;
}
