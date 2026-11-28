import { stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { stdin } from 'node:process';
import { getPlatformProxy } from 'wrangler';
import {
  createCredential,
  loginNamePattern,
  normalizeLoginName,
} from '../src/server/security/password.ts';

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

async function run(args) {
  const [mode, state, team, role, rawName] = args;
  const name = normalizeLoginName(rawName ?? '');
  if (
    args.length !== 5 ||
    mode !== '--local' ||
    !isAbsolute(state) ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(team) ||
    (role !== 'admin' && role !== 'general') ||
    !loginNamePattern.test(name)
  )
    throw new Error('Invalid invocation');
  if (!(await stat(state)).isDirectory())
    throw new Error('Invalid local state');
  const credential = await createCredential(await passwordFromStdin());
  const proxy = await getPlatformProxy({
    configPath: 'wrangler.jsonc',
    persist: { path: join(state, 'v3') },
    remoteBindings: false,
  });
  try {
    const result = await proxy.env.DB.prepare(
      `INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
       SELECT ?,id,?,?,?,?,? FROM teams WHERE id=?`,
    )
      .bind(
        crypto.randomUUID(),
        role,
        name,
        credential.passwordHash,
        credential.salt,
        credential.iterations,
        team,
      )
      .run();
    if (result.meta.changes !== 1) throw new Error('Target team not found');
  } finally {
    await proxy.dispose();
  }
}

try {
  await run(process.argv.slice(2));
  console.log('Local login created.');
} catch {
  console.error(
    'Local login creation failed. Use --local <absolute-state-dir> <team-id> <admin|general> <login-name> and a non-echoing stdin pipe. Check the migration, team and duplicates.',
  );
  process.exitCode = 1;
}
