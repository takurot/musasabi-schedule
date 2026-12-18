import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const script = fileURLToPath(
  new URL('../../scripts/order-d1-snapshot.py', import.meta.url),
);
const migrations = fileURLToPath(new URL('../../migrations', import.meta.url));
const dump = `PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE "child" (id INTEGER PRIMARY KEY AUTOINCREMENT, parent_id TEXT REFERENCES parent(id), note TEXT, payload BLOB);
INSERT INTO "child" VALUES (1,'p','line one; and ''quote''\r\nline two\rline three',X'00ff');
CREATE TABLE "parent" (id TEXT PRIMARY KEY);
INSERT INTO "parent" VALUES ('p'), ('extra');
CREATE INDEX "child_parent" ON "child"(parent_id);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES ('child',9);
`;

function fixture(run: (input: string, output: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'musasabi-restore-'));
  try {
    run(join(directory, 'dump.sql'), join(directory, 'restore.sql'));
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

function normalize(input: string, output: string) {
  const result = spawnSync('python3', [script, input, output], {
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return result;
}

it('orders provider statements for a blank restore, preserves values and keeps the AUTOINCREMENT watermark', () => {
  fixture((input, output) => {
    writeFileSync(input, dump);
    const result = normalize(input, output);
    expect(result.status, result.stderr).toBe(0);
    const sql = readFileSync(output, 'utf8');
    expect(sql.indexOf('CREATE TABLE "parent"')).toBeLessThan(
      sql.indexOf('CREATE TABLE "child"'),
    );
    expect(sql.indexOf('INSERT INTO "parent"')).toBeLessThan(
      sql.indexOf('INSERT INTO "child"'),
    );
    const replay = spawnSync(
      'python3',
      [
        '-c',
        `import pathlib, sqlite3, sys
connection = sqlite3.connect(':memory:')
connection.execute('PRAGMA foreign_keys=ON')
with pathlib.Path(sys.argv[1]).open(encoding='utf-8', newline='') as stream:
    connection.executescript(stream.read())
assert connection.execute('SELECT note, payload FROM child').fetchone() == ("line one; and 'quote'\\r\\nline two\\rline three", b'\\x00\\xff')
assert connection.execute('INSERT INTO child(parent_id) VALUES (?)', ('p',)).lastrowid == 10
assert not connection.execute('PRAGMA foreign_key_check').fetchall()
`,
        output,
      ],
      { encoding: 'utf8' },
    );
    expect(replay.status, replay.stderr).toBe(0);
    expect(normalize(input, output).status).toBe(1);
    expect(readFileSync(output, 'utf8')).toBe(sql);
  });
});

it('replays the current application schema and a synthetic Wrangler migration ledger', () => {
  fixture((input, output) => {
    const generated = spawnSync(
      'python3',
      [
        '-c',
        `import pathlib, sqlite3, sys
database = sqlite3.connect(':memory:')
database.execute('PRAGMA foreign_keys=ON')
database.execute('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TEXT DEFAULT CURRENT_TIMESTAMP)')
for migration in sorted(pathlib.Path(sys.argv[1]).glob('*.sql')):
    database.executescript(migration.read_text(encoding='utf-8'))
    database.execute('INSERT INTO d1_migrations (name) VALUES (?)', (migration.name,))
database.execute('INSERT INTO teams (id,name) VALUES (?,?)', ('synthetic-team', '架空チーム'))
database.execute("INSERT INTO team_logins (id,team_id,role,login_name,password_hash,salt,iterations) VALUES ('admin','synthetic-team','admin','!admin','','',1)")
database.execute("INSERT INTO personal_accounts VALUES ('owner','fixture-owner','hash','salt',1)")
database.execute("INSERT INTO account_team_memberships (account_id,team_id,login_id,revision) VALUES ('owner','synthetic-team','admin','synthetic-revision')")
database.execute("INSERT INTO team_owners VALUES ('synthetic-team','owner')")
with pathlib.Path(sys.argv[2]).open('w', encoding='utf-8') as stream:
    for statement in database.iterdump():
        stream.write(statement + '\\n')
`,
        migrations,
        input,
      ],
      { encoding: 'utf8' },
    );
    expect(generated.status, generated.stderr).toBe(0);
    const result = normalize(input, output);
    expect(result.status, result.stderr).toBe(0);
    const sql = readFileSync(output, 'utf8');
    expect(sql).toContain('架空チーム');
    expect(sql.indexOf('INSERT INTO "account_team_memberships"')).toBeLessThan(
      sql.indexOf('INSERT INTO "team_owners"'),
    );
    const replay = spawnSync(
      'python3',
      [
        '-c',
        `import pathlib, sqlite3, sys
connection = sqlite3.connect(':memory:')
connection.execute('PRAGMA foreign_keys=ON')
connection.executescript(pathlib.Path(sys.argv[1]).read_text(encoding='utf-8'))
assert connection.execute('SELECT team_id, account_id FROM team_owners').fetchone() == ('synthetic-team', 'owner')
assert not connection.execute('PRAGMA foreign_key_check').fetchall()
`,
        output,
      ],
      { encoding: 'utf8' },
    );
    expect(replay.status, replay.stderr).toBe(0);
  });
});

it.each([
  `ATTACH DATABASE 'synthetic-redact-me' AS q;`,
  `SELECT load_extension('synthetic-redact-me');`,
  `CREATE TRIGGER invalid AFTER INSERT ON parent BEGIN SELECT 1; END;`,
  `INSERT INTO parent SELECT 'synthetic-redact-me';`,
  `INSERT INTO parent VALUES ((SELECT 'synthetic-redact-me'));`,
  `CREATE TABLE a(id INTEGER PRIMARY KEY, b REFERENCES b(id)); CREATE TABLE b(id INTEGER PRIMARY KEY, a REFERENCES a(id));`,
  dump.replace("('p'), ('extra')", "('orphaned')"),
  dump + `INSERT INTO parent VALUES ('synthetic-redact-me'`,
])('rejects unsupported or invalid SQL without publishing an output', (sql) => {
  fixture((input, output) => {
    writeFileSync(input, sql);
    const result = normalize(input, output);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/restore/i);
    expect(result.stderr).not.toContain('synthetic-redact-me');
    expect(() => readFileSync(output)).toThrow(/ENOENT/);
  });
});
