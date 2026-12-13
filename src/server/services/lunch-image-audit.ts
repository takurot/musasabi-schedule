const imagePrefix = 'lunch/';
const lunchImageKey = /^lunch\/[^/]+\/[a-f0-9]{64}$/;
const pageSize = 64;
const observationAge = 86_400_000;

type AuditCursor = { lastKey: string | null; scheduledAt: number };

export async function auditLunchImagePage(
  db: D1Database,
  bucket: Pick<R2Bucket, 'list'>,
  scheduledAt: number,
) {
  const current = await db
    .prepare(
      'SELECT last_key AS lastKey, scheduled_at AS scheduledAt FROM lunch_image_audit_state WHERE id=1',
    )
    .first<AuditCursor>();
  if (current && current.scheduledAt >= scheduledAt) return null;

  const page = await bucket.list({
    prefix: imagePrefix,
    limit: pageSize,
    startAfter: current?.lastKey ?? undefined,
  });
  const lastKey = page.truncated ? page.objects.at(-1)?.key : null;
  if (
    lastKey === undefined ||
    (lastKey !== null && lastKey === current?.lastKey)
  )
    throw new Error('Lunch image audit could not advance');

  const keys = page.objects
    .filter(
      ({ key, uploaded }) =>
        lunchImageKey.test(key) &&
        uploaded.getTime() <= scheduledAt - observationAge,
    )
    .map(({ key }) => key);

  let candidates = 0;
  if (keys.length) {
    const count = await db
      .prepare(
        `SELECT count(*) AS candidates
         FROM json_each(?1) AS object
         WHERE NOT EXISTS (SELECT 1 FROM lunch_menus WHERE image_key=object.value)
           AND NOT EXISTS (SELECT 1 FROM event_lunch_menus WHERE image_key=object.value)
           AND NOT EXISTS (SELECT 1 FROM events WHERE lunch_photo_1_key=object.value)
           AND NOT EXISTS (SELECT 1 FROM events WHERE lunch_photo_2_key=object.value)`,
      )
      .bind(JSON.stringify(keys))
      .first<number>('candidates');
    if (count === null) throw new Error('Lunch image audit count is missing');
    candidates = count;
  }

  const result = await db
    .prepare(
      `INSERT INTO lunch_image_audit_state(id,last_key,scheduled_at) VALUES (1,?1,?2)
       ON CONFLICT(id) DO UPDATE SET last_key=excluded.last_key, scheduled_at=excluded.scheduled_at
       WHERE lunch_image_audit_state.scheduled_at IS ?3`,
    )
    .bind(lastKey, scheduledAt, current?.scheduledAt ?? null)
    .run();
  if (result.meta.changes === 0) return null;
  return {
    examined: page.objects.length,
    candidates,
    sweepComplete: !page.truncated,
  };
}
