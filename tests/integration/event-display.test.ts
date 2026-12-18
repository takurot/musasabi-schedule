import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server';
import { digest } from '../../src/server/security/session';
import { hex } from '../../src/server/security/password';
import { migrate } from './fixtures';

const origin = 'https://schedule.test';
const now = Date.parse('2026-12-03T00:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.166' });
const tokens = {
  admin: 'a'.repeat(64),
  general: 'b'.repeat(64),
  other: 'c'.repeat(64),
};
const event = '/api/events/display-fixture/display';
const png = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  ),
  (byte) => byte.charCodeAt(0),
);
const replacementPng = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQVDIGAACuAGcVHqFfAAAAAElFTkSuQmCC',
  ),
  (byte) => byte.charCodeAt(0),
);
const bucket = () =>
  (env as typeof env & { LUNCH_IMAGES: R2Bucket }).LUNCH_IMAGES;

function request(
  path: string,
  who: keyof typeof tokens,
  method = 'GET',
  body?: BodyInit,
  extraHeaders?: HeadersInit,
  images = bucket(),
) {
  const headers = new Headers(extraHeaders);
  headers.set('Origin', origin);
  headers.set('Cookie', `__Host-musasabi=${tokens[who]}`);
  return app.request(
    origin + path,
    { method, headers, body },
    {
      ...env,
      LUNCH_IMAGES: images,
      API_RATE_LIMITER: { limit: async () => ({ success: true }) },
    },
  );
}

const duty = (
  surname: string | null,
  baseline: string | null,
  who: keyof typeof tokens = 'admin',
  path = event,
) =>
  request(path + '/duty', who, 'PATCH', JSON.stringify({ surname, baseline }), {
    'Content-Type': 'application/json',
  });

const put = (
  path: string,
  baseline = 'empty',
  who: keyof typeof tokens = 'admin',
  body: BodyInit = png,
) =>
  request(path, who, 'PUT', body, {
    'Content-Type': 'image/png',
    'If-Match': `"${baseline}"`,
  });

beforeAll(async () => {
  await migrate(env.DB);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO teams(id,name) VALUES ('display-team','架空'),('display-other','別チーム')",
    ),
    env.DB
      .prepare(`INSERT INTO members(id,team_id,last_name,first_name,grade,status,display_order) VALUES
      ('d1','display-team','山田','太郎',5,'active',10),
      ('d2','display-team','山田','花子',4,'active',1),
      ('d3','display-team','鈴木','太郎',2,'active',2),
      ('d4','display-team','離籍','選手',2,'inactive',1),
      ('d5','display-other','別姓','選手',2,'active',1),
      ('d0','display-team','阿部','選手',1,'active',3),
      ('d7','display-team','伊藤','選手',1,'active',0)`),
    env.DB
      .prepare(`INSERT INTO events(id,team_id,title,event_type,event_date,lunch_enabled,status,duty_surname) VALUES
      ('display-fixture','display-team','現在','practice','2026-12-05',1,'scheduled',NULL),
      ('display-fixture-past','display-team','過去','practice','2026-12-01',1,'scheduled',NULL),
      ('display-fixture-cancelled','display-team','中止','practice','2026-12-05',1,'cancelled',NULL),
      ('display-other-event','display-other','別予定','practice','2026-12-05',0,'scheduled','別姓')`),
  ]);
  for (const who of ['admin', 'general', 'other'] as const) {
    await env.DB.prepare(
      `INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
      VALUES (?,?,?,?,'fixture','fixture',100000)`,
    )
      .bind(
        who,
        who === 'other' ? 'display-other' : 'display-team',
        who === 'general' ? 'general' : 'admin',
        who,
      )
      .run();
    await env.DB.prepare(
      'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
    )
      .bind(await digest(tokens[who]), who, new Date(now).toISOString())
      .run();
  }
});

it('keeps the selected surname as an event snapshot and authorizes each change', async () => {
  expect((await request(event, 'other')).status).toBe(404);
  const general = await request(event, 'general');
  const display = await general.json<{ data: unknown }>();
  expect(display.data).not.toHaveProperty('dutyOptions');
  expect(display).toMatchObject({
    data: { dutySurname: null, editableDuty: false, editablePhotos: false },
  });
  const month = async (who: keyof typeof tokens) => {
    const response = await request('/api/events?month=2026-12', who);
    expect(response.status).toBe(200);
    const { data } = await response.json<{
      data: { events: { id: string }[] };
    }>();
    return data.events;
  };
  const current = await request(event, 'admin');
  expect(await current.json()).toMatchObject({
    data: {
      dutySurname: null,
      dutyOptions: ['山田', '鈴木', '阿部', '伊藤'],
      editableDuty: true,
      editablePhotos: true,
    },
  });
  expect((await duty('山田', null, 'general')).status).toBe(403);
  expect((await duty('別姓', null)).status).toBe(422);
  expect((await duty('離籍', null)).status).toBe(422);
  expect(await month('general')).toContainEqual(
    expect.objectContaining({ id: 'display-fixture', dutySurname: null }),
  );
  expect((await duty('山田', null)).status).toBe(200);
  expect((await duty('鈴木', null)).status).toBe(409);

  await env.DB.prepare(
    "UPDATE members SET status='inactive' WHERE last_name='山田'",
  ).run();
  const retained = await request(event, 'admin');
  expect(await retained.json()).toMatchObject({
    data: { dutySurname: '山田', dutyOptions: ['鈴木', '阿部', '伊藤'] },
  });
  for (const who of ['general', 'admin'] as const) {
    const entries = await month(who);
    expect(entries).toContainEqual(
      expect.objectContaining({ id: 'display-fixture', dutySurname: '山田' }),
    );
    expect(entries).not.toContainEqual(
      expect.objectContaining({ id: 'display-other-event' }),
    );
  }
  expect(await month('other')).toEqual([
    expect.objectContaining({ id: 'display-other-event', dutySurname: '別姓' }),
  ]);
  expect((await duty(null, '山田')).status).toBe(200);
  expect(await month('general')).toContainEqual(
    expect.objectContaining({ id: 'display-fixture', dutySurname: null }),
  );
  expect(
    (
      await duty(
        '鈴木',
        null,
        'admin',
        '/api/events/display-fixture-past/display',
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await duty(
        '鈴木',
        null,
        'admin',
        '/api/events/display-fixture-cancelled/display',
      )
    ).status,
  ).toBe(403);
  const rows = await env.DB.prepare(
    `SELECT count(*) as n FROM audit_logs
    WHERE team_id='display-team' AND entity_id='display-fixture' AND action='update_event_duty'`,
  ).first<number>('n');
  expect(rows).toBe(2);
});

it('keeps the two private photo slots independent and honors the current object version', async () => {
  const first = event + '/photos/1';
  const second = event + '/photos/2';
  expect((await put(first, 'empty', 'general')).status).toBe(403);
  expect((await put(first, 'empty', 'other')).status).toBe(404);
  expect((await put(first, 'empty', 'admin', 'invalid')).status).toBe(422);
  expect(
    (await put('/api/events/display-fixture-past/display/photos/1')).status,
  ).toBe(403);

  const writes = await Promise.all([put(first), put(first)]);
  expect(writes.map((response) => response.status).sort()).toEqual([200, 409]);
  const save = writes.find((response) => response.ok);
  const reply = (await save?.json()) as {
    data: { url: string; revision: string };
  };
  expect(reply.data.url).toBe(first + '?v=' + reply.data.revision);
  expect((await put(second)).status).toBe(200);
  expect((await request(reply.data.url, 'other')).status).toBe(404);

  const asset = await request(reply.data.url, 'general');
  expect(asset.status).toBe(200);
  expect(asset.headers.get('Cache-Control')).toBe('private, no-store');
  expect(new Uint8Array(await asset.arrayBuffer())).toEqual(png);
  expect(
    (await request(first + '?v=' + '0'.repeat(64), 'general')).status,
  ).toBe(404);

  const oldKey = await env.DB.prepare(
    "SELECT lunch_photo_1_key FROM events WHERE id='display-fixture'",
  ).first<string>('lunch_photo_1_key');
  await env.DB.prepare(
    "INSERT INTO event_lunch_menus(team_id,event_id,menu_number,image_key) VALUES ('display-team','display-fixture',1,?)",
  )
    .bind(oldKey)
    .run();

  const replacement = await put(
    first,
    reply.data.revision,
    'admin',
    replacementPng,
  );
  expect(replacement.status).toBe(200);
  const next = (await replacement.json()) as typeof reply;
  expect(next.data.revision).not.toBe(reply.data.revision);
  expect((await request(reply.data.url, 'general')).status).toBe(404);
  const nextAsset = await request(next.data.url, 'general');
  expect(new Uint8Array(await nextAsset.arrayBuffer())).toEqual(replacementPng);
  const remove = (revision: string) =>
    request(first, 'admin', 'DELETE', undefined, {
      'If-Match': `"${revision}"`,
    });
  expect((await remove(reply.data.revision)).status).toBe(409);
  const removed = await remove(next.data.revision);
  expect(removed.status).toBe(200);
  expect(await removed.json()).toMatchObject({
    data: { slot: 1, url: null, revision: null },
  });
  expect((await request(next.data.url, 'general')).status).toBe(404);
  expect(
    (await request(second + '?v=' + reply.data.revision, 'general')).status,
  ).toBe(200);
  expect(
    (
      await request(
        '/api/events/display-fixture/lunch-menus/1/image?v=' +
          reply.data.revision,
        'general',
      )
    ).status,
  ).toBe(200);
  const rows = await env.DB.prepare(
    "SELECT count(*) AS n FROM audit_logs WHERE team_id='display-team' AND entity_id='display-fixture' AND action='update_event_lunch_photo'",
  ).first<number>('n');
  expect(rows).toBe(4);
  expect(
    (await bucket().list({ prefix: 'lunch/display-team/' })).objects,
  ).toHaveLength(2);
});

it('resets an orphan observation when a photo commits and rejects a retired key in the guarded batch', async () => {
  const db = env.DB;
  const path = event + '/photos/1';
  const hash = hex(
    new Uint8Array(await crypto.subtle.digest('SHA-256', replacementPng)),
  );
  const key = 'lunch/display-team/' + hash;
  await db
    .prepare('INSERT INTO lunch_image_gc(image_key,orphaned_at) VALUES (?,1)')
    .bind(key)
    .run();
  expect((await put(path, 'empty', 'admin', replacementPng)).status).toBe(200);
  expect(
    await db
      .prepare('SELECT orphaned_at FROM lunch_image_gc WHERE image_key=?')
      .bind(key)
      .first(),
  ).toBeNull();
  expect(
    (
      await request(path, 'admin', 'DELETE', undefined, {
        'If-Match': `"${hash}"`,
      })
    ).status,
  ).toBe(200);

  const actual = bucket();
  const race = {
    put: async (imageKey: string, bytes: Uint8Array, options: R2PutOptions) => {
      const stored = await actual.put(imageKey, bytes, options);
      await db
        .prepare('INSERT INTO lunch_image_gc VALUES (?,1,2)')
        .bind(imageKey)
        .run();
      await actual.delete(imageKey);
      return stored;
    },
    head: actual.head.bind(actual),
  } as unknown as R2Bucket;
  const count = () =>
    db
      .prepare(
        "SELECT count(*) AS n FROM audit_logs WHERE action='update_event_lunch_photo'",
      )
      .first('n');
  const previous = await count();
  const conflict = await request(
    path,
    'admin',
    'PUT',
    replacementPng,
    { 'Content-Type': 'image/png', 'If-Match': '"empty"' },
    race,
  );
  expect(conflict.status).toBe(409);
  expect(await count()).toBe(previous);
  expect((await request(path + '?v=' + hash, 'admin')).status).toBe(404);
  expect((await put(path, 'empty', 'admin', replacementPng)).status).toBe(200);
});
