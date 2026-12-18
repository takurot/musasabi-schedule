const imagePrefix = 'lunch/';
const lunchImageKey = /^lunch\/[^/]+\/[a-f0-9]{64}$/;
const pageSize = 64;
const observationAge = 86_400_000;
const minimumRecoveryDays = 31;
const observedAt = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";
const unreferenced = `NOT EXISTS (SELECT 1 FROM lunch_menus WHERE image_key=object.value)
  AND NOT EXISTS (SELECT 1 FROM event_lunch_menus WHERE image_key=object.value)
  AND NOT EXISTS (SELECT 1 FROM events WHERE lunch_photo_1_key=object.value)
  AND NOT EXISTS (SELECT 1 FROM events WHERE lunch_photo_2_key=object.value)`;

function recoveryHorizon(setting: string | undefined) {
  if (typeof setting !== 'string' || !/^[1-9][0-9]*$/.test(setting))
    return null;
  const days = Number(setting);
  const horizon = days * observationAge;
  return days >= minimumRecoveryDays && Number.isSafeInteger(horizon)
    ? horizon
    : null;
}

async function retireKeys(db: D1Database, keys: string, horizon: number) {
  const [, , retired] = await db.batch<{ imageKey: string }>([
    db
      .prepare(
        `DELETE FROM lunch_image_gc WHERE retired_at IS NULL AND image_key IN (
         SELECT object.value FROM json_each(?) AS object WHERE NOT (${unreferenced})
       )`,
      )
      .bind(keys),
    db
      .prepare(
        `INSERT INTO lunch_image_gc(image_key,orphaned_at)
       SELECT object.value,${observedAt} FROM json_each(?) AS object
       WHERE ${unreferenced} ON CONFLICT(image_key) DO NOTHING`,
      )
      .bind(keys),
    db
      .prepare(
        `UPDATE lunch_image_gc SET retired_at=coalesce(retired_at,${observedAt})
       WHERE orphaned_at<=${observedAt}-?
         AND image_key IN (SELECT object.value FROM json_each(?) AS object WHERE ${unreferenced})
       RETURNING image_key AS imageKey`,
      )
      .bind(horizon, keys),
  ]);
  return retired.results.map(({ imageKey }) => imageKey);
}

type AuditCursor = { lastKey: string | null; scheduledAt: number };
type ImageBucket = Pick<R2Bucket, 'delete'> & {
  list(options: R2ListOptions): Promise<{
    objects: Pick<R2Object, 'key' | 'uploaded'>[];
    truncated: boolean;
  }>;
};

export async function auditLunchImagePage(
  db: D1Database,
  bucket: ImageBucket,
  scheduledAt: number,
  verifiedRecoveryDays?: string,
) {
  const horizon = recoveryHorizon(verifiedRecoveryDays);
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

  const cutoff =
    (horizon === null ? scheduledAt : Math.min(scheduledAt, Date.now())) -
    observationAge;
  const keys = page.objects
    .filter(
      ({ key, uploaded }) =>
        lunchImageKey.test(key) && uploaded.getTime() <= cutoff,
    )
    .map(({ key }) => key);

  let candidates = 0;
  let retired: string[] = [];
  if (keys.length) {
    const count = await db
      .prepare(
        `SELECT count(*) AS candidates
         FROM json_each(?1) AS object
         WHERE ${unreferenced}`,
      )
      .bind(JSON.stringify(keys))
      .first<number>('candidates');
    if (count === null) throw new Error('Lunch image audit count is missing');
    candidates = count;
    if (horizon !== null)
      retired = await retireKeys(db, JSON.stringify(keys), horizon);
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
  if (retired.length) await bucket.delete(retired);
  return {
    examined: page.objects.length,
    candidates,
    sweepComplete: !page.truncated,
    ...(horizon !== null && { deleted: retired.length }),
  };
}
