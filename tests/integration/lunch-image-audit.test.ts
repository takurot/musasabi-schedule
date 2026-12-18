import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import worker from '../../src/server/index';
import { auditLunchImagePage } from '../../src/server/services/lunch-image-audit';
import { migrate } from './fixtures';

const day = 86_400_000;
const horizon = 31 * day;
const optIn = '31';
const key = (suffix: string) => `lunch/fixture-team/${suffix.repeat(64)}`;

beforeAll(async () => {
  await migrate(env.DB);
});

const fixtures: string[] = [];

async function upload(path: string) {
  fixtures.push(path);
  const object = await env.LUNCH_IMAGES.put(path, 'fixture');
  if (!object) throw new Error('Fixture upload did not commit');
  return object;
}

afterEach(async () => {
  await env.LUNCH_IMAGES.delete(fixtures.splice(0));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM lunch_image_audit_state'),
    env.DB.prepare('DELETE FROM lunch_image_gc'),
  ]);
});

it('counts old unreferenced lunch images without deleting objects or excluding any kind of reference', async () => {
  const preset = key('1');
  const snapshot = key('2');
  const photoOne = key('3');
  const photoTwo = key('4');
  const orphan = key('5');
  const invalid = 'lunch/fixture-team/unknown';
  const otherPrefix = 'backup/archive';
  const bucket = env.LUNCH_IMAGES;
  for (const path of [
    preset,
    snapshot,
    photoOne,
    photoTwo,
    orphan,
    invalid,
    otherPrefix,
  ]) {
    await upload(path);
  }
  const atBoundary = (await bucket.head(orphan))!.uploaded.getTime() + day;
  const db = env.DB;
  await db.batch([
    db.prepare(
      "INSERT INTO teams(id,name) VALUES ('fixture-team','Fixture team')",
    ),
    db
      .prepare(
        "INSERT INTO lunch_menus(team_id,menu_number,image_key,enabled) VALUES ('fixture-team',1,?,0)",
      )
      .bind(preset),
    db
      .prepare(
        `INSERT INTO events(id,team_id,title,event_type,event_date,status,deleted_at,lunch_photo_1_key,lunch_photo_2_key)
       VALUES ('fixture-event','fixture-team','Past fixture','practice','2026-11-01','cancelled','2026-11-02T00:00:00Z',?,?)`,
      )
      .bind(photoOne, photoTwo),
    db
      .prepare(
        "INSERT INTO event_lunch_menus(team_id,event_id,menu_number,image_key,enabled) VALUES ('fixture-team','fixture-event',1,?,0)",
      )
      .bind(snapshot),
  ]);

  expect(await auditLunchImagePage(db, bucket, atBoundary - 1)).toEqual({
    examined: 6,
    candidates: 0,
    sweepComplete: true,
  });
  expect(await auditLunchImagePage(db, bucket, atBoundary)).toEqual({
    examined: 6,
    candidates: 1,
    sweepComplete: true,
  });
  for (const path of [
    preset,
    snapshot,
    photoOne,
    photoTwo,
    orphan,
    invalid,
    otherPrefix,
  ]) {
    expect(await bucket.head(path)).not.toBeNull();
  }

  const aged = Date.now() - horizon - day;
  for (const path of [preset, snapshot, photoOne, photoTwo, orphan]) {
    await db
      .prepare('INSERT INTO lunch_image_gc(image_key,orphaned_at) VALUES (?,?)')
      .bind(path, aged)
      .run();
  }
  expect(
    await auditLunchImagePage(db, agedBucket(), atBoundary + 1, optIn),
  ).toMatchObject({ examined: 6, candidates: 1, deleted: 1 });
  expect(await bucket.head(orphan)).toBeNull();
  for (const path of [
    preset,
    snapshot,
    photoOne,
    photoTwo,
    invalid,
    otherPrefix,
  ])
    expect(await bucket.head(path)).not.toBeNull();
});

it('resumes the next bounded page, ignores a replay, and starts a new sweep after the end', async () => {
  const bucket = env.LUNCH_IMAGES;
  for (let index = 0; index < 65; index++) {
    const hash = index.toString(16).padStart(64, '0');
    await upload(`lunch/fixture-team/${hash}`);
  }
  const now = Date.now() + 2 * day;
  const db = env.DB;
  expect(await auditLunchImagePage(db, bucket, now)).toEqual({
    examined: 64,
    candidates: 64,
    sweepComplete: false,
  });
  expect(await auditLunchImagePage(db, bucket, now)).toBeNull();
  expect(await auditLunchImagePage(db, bucket, now + 1)).toEqual({
    examined: 1,
    candidates: 1,
    sweepComplete: true,
  });
  expect(await auditLunchImagePage(db, bucket, now + 2)).toEqual({
    examined: 64,
    candidates: 64,
    sweepComplete: false,
  });

  await db
    .prepare(
      `INSERT INTO lunch_image_gc(image_key,orphaned_at)
    SELECT value,? FROM json_each(?)`,
    )
    .bind(Date.now() - horizon - day, JSON.stringify(fixtures))
    .run();
  expect(
    await auditLunchImagePage(db, agedBucket(), now + 3, optIn),
  ).toMatchObject({ examined: 1, deleted: 1, sweepComplete: true });
  expect((await bucket.list()).objects).toHaveLength(64);
  expect(
    await auditLunchImagePage(db, agedBucket(), now + 4, optIn),
  ).toMatchObject({ examined: 64, deleted: 64 });
  expect((await bucket.list()).objects).toHaveLength(0);
});

it('leaves a failed listing available for a retry at the same scheduled time', async () => {
  const path = key('a');
  const { uploaded } = await upload(path);
  const now = uploaded.getTime() + day;
  const listFailure = {
    list: async () => {
      throw new Error('Synthetic listing failure');
    },
    delete: async () => {
      throw new Error('Unexpected deletion');
    },
  };
  await expect(auditLunchImagePage(env.DB, listFailure, now)).rejects.toThrow(
    'Synthetic listing failure',
  );
  expect(await auditLunchImagePage(env.DB, env.LUNCH_IMAGES, now)).toEqual({
    examined: 1,
    candidates: 1,
    sweepComplete: true,
  });
});

it('reports a completed Cron page once using only counts', async () => {
  const fullKey = key('b');
  const { uploaded } = await upload(fullKey);
  const controller = createScheduledController({
    cron: '*/15 * * * *',
    scheduledTime: uploaded.getTime() + day,
  });
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    await worker.scheduled(controller, env);
    await worker.scheduled(controller, env);
    expect(log.mock.calls).toEqual([
      [
        {
          code: 'LUNCH_IMAGE_AUDIT',
          examined: 1,
          candidates: 1,
          sweepComplete: true,
        },
      ],
    ]);
    expect(await env.LUNCH_IMAGES.head(fullKey)).not.toBeNull();
  } finally {
    log.mockRestore();
  }
});

function agedBucket(
  deleteObjects = (paths: string[]) => env.LUNCH_IMAGES.delete(paths),
) {
  return {
    async list(options?: R2ListOptions) {
      const page = await env.LUNCH_IMAGES.list(options);
      return {
        ...page,
        objects: page.objects.map((object) => ({
          key: object.key,
          uploaded: new Date(Date.now() - 3 * day),
        })),
      };
    },
    delete: deleteObjects,
  };
}

it('starts the recovery clock at D1 observation, then retires only unreferenced keys', async () => {
  const orphan = key('c');
  const retained = key('d');
  const fresh = key('e');
  await upload(orphan);
  await upload(retained);
  const { uploaded } = await upload(fresh);
  const db = env.DB;
  await db
    .prepare("INSERT INTO teams(id,name) VALUES ('gc-team','Fixture')")
    .run();
  await db
    .prepare(
      "INSERT INTO lunch_menus(team_id,menu_number,image_key,enabled) VALUES ('gc-team',1,?,0)",
    )
    .bind(retained)
    .run();
  const bucket = agedBucket();
  const list = bucket.list;
  bucket.list = async (options) => {
    const page = await list(options);
    return {
      ...page,
      objects: page.objects.map((object) =>
        object.key === fresh ? { ...object, uploaded } : object,
      ),
    };
  };
  const scheduled = Date.now() - day;
  const before = Date.now();
  await auditLunchImagePage(db, bucket, scheduled, optIn);
  const row = await db
    .prepare(`SELECT orphaned_at AS at FROM lunch_image_gc WHERE image_key=?`)
    .bind(orphan)
    .first<{ at: number }>();
  expect(row!.at).toBeGreaterThanOrEqual(before);
  expect(row!.at).toBeLessThanOrEqual(Date.now());
  expect(
    await db
      .prepare(
        `SELECT count(*) AS n FROM lunch_image_gc WHERE image_key IN (?,?)`,
      )
      .bind(retained, fresh)
      .first('n'),
  ).toBe(0);

  await db
    .prepare(`UPDATE lunch_image_gc SET orphaned_at=? WHERE image_key=?`)
    .bind(Date.now() - horizon + day, orphan)
    .run();
  await auditLunchImagePage(db, bucket, scheduled + 1, optIn);
  expect(await env.LUNCH_IMAGES.head(orphan)).not.toBeNull();
  await db
    .prepare(`UPDATE lunch_image_gc SET orphaned_at=? WHERE image_key=?`)
    .bind(Date.now() - horizon - 1000, orphan)
    .run();
  await auditLunchImagePage(db, bucket, scheduled + 2, optIn);
  expect(await env.LUNCH_IMAGES.head(orphan)).toBeNull();
  expect(await env.LUNCH_IMAGES.head(retained)).not.toBeNull();
  expect(await env.LUNCH_IMAGES.head(fresh)).not.toBeNull();
  expect(
    await db
      .prepare(`SELECT retired_at FROM lunch_image_gc WHERE image_key=?`)
      .bind(orphan)
      .first('retired_at'),
  ).not.toBeNull();
});

it('leaves a durable tombstone when R2 fails and retries only with valid opt-in', async () => {
  const path = key('f');
  await upload(path);
  const db = env.DB;
  const now = Date.now();
  await db
    .prepare(`INSERT INTO lunch_image_gc(image_key,orphaned_at) VALUES (?,?)`)
    .bind(path, now - horizon - 1000)
    .run();
  const failing = agedBucket(async () => {
    throw new Error('Synthetic delete failure');
  });
  await expect(auditLunchImagePage(db, failing, now, optIn)).rejects.toThrow(
    'Synthetic delete failure',
  );
  expect(
    await db
      .prepare(`SELECT retired_at FROM lunch_image_gc WHERE image_key=?`)
      .bind(path)
      .first('retired_at'),
  ).not.toBeNull();
  expect(await auditLunchImagePage(db, failing, now, optIn)).toBeNull();
  const auditOnly = [undefined, '30', '31.0', ' 31', 'Infinity', '31\n'];
  for (const [offset, setting] of auditOnly.entries()) {
    await auditLunchImagePage(db, failing, now + offset, setting);
    expect(await env.LUNCH_IMAGES.head(path)).not.toBeNull();
  }
  const retryAt = now + auditOnly.length;
  expect(
    await auditLunchImagePage(db, agedBucket(), retryAt, '60'),
  ).toMatchObject({ deleted: 0 });
  expect(await env.LUNCH_IMAGES.head(path)).not.toBeNull();
  const preserveFrom = (time: number) =>
    db
      .prepare('UPDATE lunch_image_gc SET orphaned_at=? WHERE image_key=?')
      .bind(time, path)
      .run();
  await preserveFrom(now);
  expect(
    await auditLunchImagePage(db, agedBucket(), retryAt + 1, optIn),
  ).toMatchObject({ deleted: 0 });
  expect(await env.LUNCH_IMAGES.head(path)).not.toBeNull();
  await preserveFrom(now - horizon - 1000);
  expect(
    await auditLunchImagePage(db, agedBucket(), retryAt + 2, optIn),
  ).toMatchObject({ deleted: 1 });
  expect(
    await auditLunchImagePage(db, agedBucket(), retryAt + 2, optIn),
  ).toBeNull();
  expect(await env.LUNCH_IMAGES.head(path)).toBeNull();
  expect(
    await db
      .prepare(`SELECT retired_at FROM lunch_image_gc WHERE image_key=?`)
      .bind(path)
      .first('retired_at'),
  ).not.toBeNull();
});

it('does not delete when D1 cannot commit a tombstone, and can replay that page', async () => {
  const path = key('0');
  await upload(path);
  const db = env.DB;
  const now = Date.now();
  await db
    .prepare('INSERT INTO lunch_image_gc(image_key,orphaned_at) VALUES (?,?)')
    .bind(path, now - horizon - day)
    .run();
  await db
    .prepare(
      `CREATE TRIGGER fail_lunch_retirement BEFORE UPDATE OF retired_at
    ON lunch_image_gc BEGIN SELECT RAISE(ABORT,'Synthetic retirement failure'); END`,
    )
    .run();
  try {
    await expect(
      auditLunchImagePage(db, agedBucket(), now, optIn),
    ).rejects.toThrow('Synthetic retirement failure');
    expect(await env.LUNCH_IMAGES.head(path)).not.toBeNull();
    expect(
      await db
        .prepare('SELECT retired_at FROM lunch_image_gc WHERE image_key=?')
        .bind(path)
        .first('retired_at'),
    ).toBeNull();
  } finally {
    await db.prepare('DROP TRIGGER fail_lunch_retirement').run();
  }
  expect(await auditLunchImagePage(db, agedBucket(), now, optIn)).toMatchObject(
    { deleted: 1 },
  );
});
