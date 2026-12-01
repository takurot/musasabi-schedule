const migrations = import.meta.glob<string>('../../migrations/*.sql', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const seeds = import.meta.glob<string>('../../scripts/seed.sql', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const initialMigration = '../../migrations/0000_curly_gorgon.sql';
const a0Migration = '../../migrations/0001_team_auth.sql';
const auditKeyMigration = '../../migrations/0004_audit_operation_key.sql';

export async function migrate(
  db: D1Database,
  phase:
    | 'all'
    | 'initial'
    | 'after-initial'
    | 'a0'
    | 'before-audit-key'
    | 'audit-key'
    | 'through-audit-key'
    | 'after-audit-key' = 'all',
) {
  const names =
    phase === 'initial'
      ? [initialMigration]
      : Object.keys(migrations)
          .filter((name) => {
            if (phase === 'audit-key') return name === auditKeyMigration;
            if (phase === 'before-audit-key') return name < auditKeyMigration;
            if (phase === 'through-audit-key') return name <= auditKeyMigration;
            if (phase === 'after-audit-key') return name > auditKeyMigration;
            if (phase === 'a0') return name <= a0Migration;
            return phase === 'all' || name > initialMigration;
          })
          .sort();
  for (const name of names) await apply(db, migrations[name]);
}
export async function seed(db: D1Database) {
  for (const source of Object.values(seeds)) await apply(db, source);
}
function apply(db: D1Database, file: string) {
  return db.batch(
    file
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => db.prepare(s)),
  );
}
