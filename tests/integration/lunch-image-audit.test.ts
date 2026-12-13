import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import worker from '../../src/server/index';
import { auditLunchImagePage } from '../../src/server/services/lunch-image-audit';
import { migrate } from './fixtures';

const day = 86_400_000;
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
  await env.DB.prepare('DELETE FROM lunch_image_audit_state').run();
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
});

it('leaves a failed listing available for a retry at the same scheduled time', async () => {
  const path = key('a');
  const { uploaded } = await upload(path);
  const now = uploaded.getTime() + day;
  const listFailure = {
    list: async () => {
      throw new Error('Synthetic listing failure');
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
