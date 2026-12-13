import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = join(root, 'migrations');
const metadata = join(source, 'meta');
const { entries } = JSON.parse(
  readFileSync(join(metadata, '_journal.json'), 'utf8'),
);

assert.ok(
  Array.isArray(entries) && entries.length > 0,
  'Missing migration journal entries.',
);
for (const [index, entry] of entries.entries()) {
  assert.equal(
    entry.idx,
    index,
    'Migration journal indices must be sequential.',
  );
  assert.match(entry.tag, new RegExp(`^${String(index).padStart(4, '0')}_`));
  assert.ok(
    Number.isSafeInteger(entry.when) &&
      (index === 0 || entry.when > entries[index - 1].when),
    'Migration timestamps must be strictly increasing.',
  );
}
assert.deepEqual(
  readdirSync(source)
    .filter((name) => name.endsWith('.sql'))
    .sort(),
  entries.map(({ tag }) => `${tag}.sql`),
  'Migration SQL files must match the journal.',
);
assert.deepEqual(
  readdirSync(metadata)
    .filter((name) => name.endsWith('_snapshot.json'))
    .sort(),
  entries.map(({ tag }) => `${tag.split('_')[0]}_snapshot.json`),
  'Migration snapshots must match the journal.',
);

/** @param {string[]} statements */
function schemaShape(statements) {
  const db = new DatabaseSync(':memory:');
  try {
    for (const sql of statements) db.exec(sql);
    const objects = db
      .prepare(
        "SELECT type, name, tbl_name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name",
      )
      .all();
    const columns = db.prepare(
      'SELECT name, type, "notnull", dflt_value, pk, hidden FROM pragma_table_xinfo(?) ORDER BY name',
    );
    const foreignKeys = db.prepare(
      'SELECT "table", "from", "to", seq, on_update, on_delete, match FROM pragma_foreign_key_list(?) ORDER BY "from", "table", "to", seq',
    );
    const indexes = db.prepare(
      'SELECT name, "unique", origin, partial FROM pragma_index_list(?) ORDER BY name',
    );
    const indexColumns = db.prepare(
      'SELECT name, "desc", coll, "key" FROM pragma_index_xinfo(?) ORDER BY seqno',
    );
    return objects.map((object) => {
      const name = String(object.name);
      if (object.type !== 'table') return object;
      return {
        ...object,
        columns: columns.all(name),
        foreignKeys: foreignKeys.all(name),
        indexes: indexes.all(name).map((index) => ({
          ...index,
          columns: indexColumns.all(String(index.name)),
        })),
      };
    });
  } finally {
    db.close();
  }
}

const scratch = mkdtempSync(join(tmpdir(), 'musasabi-migrations-'));
try {
  const out = relative(root, join(scratch, 'migrations'));
  cpSync(source, join(root, out), { recursive: true });
  const kit = join(root, 'node_modules/drizzle-kit/bin.cjs');
  const args = ['--dialect', 'sqlite', '--out', out];
  const options = {
    cwd: root,
    encoding: /** @type {const} */ ('utf8'),
    timeout: 30_000,
  };
  const history = execFileSync(
    process.execPath,
    [kit, 'check', ...args],
    options,
  );
  assert.match(history, /Everything's fine/, history);
  const drift = execFileSync(
    process.execPath,
    [kit, 'generate', ...args, '--schema', './src/server/db/schema.ts'],
    options,
  );
  assert.ok(
    drift.includes('No schema changes, nothing to migrate'),
    `Drizzle did not confirm that the schema matches migration history.
${drift}`,
  );
  const reference = execFileSync(
    process.execPath,
    [
      kit,
      'export',
      '--dialect',
      'sqlite',
      '--schema',
      './src/server/db/schema.ts',
    ],
    options,
  );
  assert.deepEqual(
    schemaShape(
      entries.map(({ tag }) =>
        readFileSync(join(source, `${tag}.sql`), 'utf8'),
      ),
    ),
    schemaShape([reference]),
    'Migration SQL must produce the tables, columns, foreign keys and indexes declared in the Drizzle schema.',
  );
  console.log('Migration journal, snapshots and SQLite schema checks passed.');
} finally {
  rmSync(scratch, { force: true, recursive: true });
}
