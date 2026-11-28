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
export async function migrate(db: D1Database) {
  for (const name of Object.keys(migrations).sort())
    await apply(db, migrations[name]);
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
