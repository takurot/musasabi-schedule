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
  console.log('Migration journal, snapshots and Drizzle schema agree.');
} finally {
  rmSync(scratch, { force: true, recursive: true });
}
