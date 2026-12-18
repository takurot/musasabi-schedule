import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { hex } from '../../src/server/security/password';
import { auditLunchImagePage } from '../../src/server/services/lunch-image-audit';
import { migrate } from './fixtures';

const origin = 'https://schedule.test';
const now = Date.parse('2026-12-01T00:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.40' });
const team = 'lunch-fixture';
const otherTeam = 'lunch-other-team';
const tokens = {
  admin: 'a'.repeat(64),
  general: 'b'.repeat(64),
  other: 'c'.repeat(64),
};
const menuApi = '/api/lunch-menus';
const menu = '/api/lunch-menus/1';
const image = menu + '/image';
const historicalImage = '/api/events/lunch-fixture-event/lunch-menus/1/image';
const values = {
  name: '架空の弁当',
  priceYen: 0,
  description: '昼食',
  enabled: false,
};
const empty = {
  name: null,
  priceYen: null,
  description: null,
  enabled: true,
  imageUrl: null,
};

const decode = (encoded: string) =>
  Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
const png = decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
);
const jpeg = decode(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAAAAAGCf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AD3VTB3/2Q==',
);

const bucket = () =>
  (env as typeof env & { LUNCH_IMAGES: R2Bucket }).LUNCH_IMAGES;
function request(
  method: string,
  path: string,
  who?: keyof typeof tokens,
  body?: BodyInit,
  extraHeaders?: HeadersInit,
  images = bucket(),
) {
  const headers = new Headers(extraHeaders);
  headers.set('Origin', origin);
  if (who) headers.set('Cookie', `__Host-musasabi=${tokens[who]}`);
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
const patch = (who: keyof typeof tokens, data: unknown = values, path = menu) =>
  request('PATCH', path, who, JSON.stringify(data), {
    'Content-Type': 'application/json',
  });
const put = (
  body: BodyInit,
  type: string,
  who: keyof typeof tokens = 'admin',
) => request('PUT', image, who, body, { 'Content-Type': type });
const key = () =>
  env.DB.prepare(
    'SELECT image_key FROM lunch_menus WHERE team_id=? AND menu_number=1',
  )
    .bind(team)
    .first<string>('image_key');
const audit = () =>
  env.DB.prepare(
    "SELECT team_id AS team, entity_id AS menu, action FROM audit_logs WHERE entity_type='lunch_menu' ORDER BY rowid",
  )
    .all()
    .then(({ results }) => results);

beforeAll(async () => {
  await migrate(env.DB);
  for (const id of [team, otherTeam])
    await env.DB.prepare('INSERT INTO teams(id,name) VALUES (?,?)')
      .bind(id, '架空')
      .run();
  for (const who of ['admin', 'general', 'other'] as const) {
    await env.DB.prepare(
      "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,?,?,?,'fixture','fixture',100000)",
    )
      .bind(
        who,
        who === 'other' ? otherTeam : team,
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
  await env.DB.prepare(
    "INSERT INTO events(id,team_id,title,event_type,event_date,lunch_enabled) VALUES ('lunch-fixture-event',?,'架空','practice','2026-12-06',1)",
  )
    .bind(team)
    .run();
});

it('offers five independent slots and validates mutations at the slot and team boundary', async () => {
  const expected = [1, 2, 3, 4, 5].map((menuNumber) => ({
    menuNumber,
    ...empty,
  }));
  expect((await request('GET', menuApi)).status).toBe(401);
  expect((await request('GET', menuApi, 'general')).status).toBe(403);
  expect(await (await request('GET', menuApi, 'admin')).json()).toMatchObject({
    data: { menus: expected },
  });
  expect((await patch('general')).status).toBe(403);
  expect((await patch('admin', values, menuApi + '/01')).status).toBe(400);
  expect((await patch('admin', { ...values, teamId: otherTeam })).status).toBe(
    422,
  );
  expect(
    (await patch('admin', { ...values, priceYen: 1_000_000_000 })).status,
  ).toBe(422);
  expect(await audit()).toEqual([]);

  const response = await patch('admin');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    data: { menuNumber: 1, imageUrl: null, ...values },
  });
  expect(await (await request('GET', menuApi, 'other')).json()).toMatchObject({
    data: { menus: expected },
  });
  expect(await audit()).toEqual([{ team, menu: '1', action: 'update' }]);
  expect((await patch('admin')).status).toBe(200);
  expect(await audit()).toEqual([{ team, menu: '1', action: 'update' }]);
});

it('bounds actual image bytes and validates structure and dimensions before touching R2', async () => {
  expect((await put(png, 'image/png', 'general')).status).toBe(403);
  expect((await put(png, 'text/html')).status).toBe(422);
  expect((await put(png.slice(0, 24), 'image/png')).status).toBe(422);
  expect((await put(jpeg, 'image/png')).status).toBe(422);
  const tooWide = png.slice();
  new DataView(tooWide.buffer).setUint32(16, 4097);
  expect((await put(tooWide, 'image/png')).status).toBe(422);
  const corrupted = png.slice();
  corrupted[43] ^= 1; // Flip an IDAT payload bit without changing its stored CRC.
  expect((await put(corrupted, 'image/png')).status).toBe(422);
  const oversized = new Uint8Array(1_048_577);
  oversized.set(png);
  expect(
    (
      await request('PUT', image, 'admin', oversized, {
        'Content-Type': 'image/png',
        'Content-Length': '1',
      })
    ).status,
  ).toBe(422);
  expect((await bucket().list()).objects).toHaveLength(0);
});

it('keeps previous snapshots and current references after replace, failed write and remove', async () => {
  const orphanKey = `lunch/${team}/${hex(new Uint8Array(await crypto.subtle.digest('SHA-256', png)))}`;
  await env.DB.prepare(
    'INSERT INTO lunch_image_gc(image_key,orphaned_at) VALUES (?,1)',
  )
    .bind(orphanKey)
    .run();
  const created = await put(png, 'image/png');
  expect(created.status).toBe(200);
  expect(await created.json()).toMatchObject({
    data: {
      imageUrl: expect.stringMatching(
        /^\/api\/lunch-menus\/1\/image\?v=[a-f0-9]{64}$/,
      ),
    },
  });
  const originalKey = await key();
  if (!originalKey) throw new Error('Fixture image reference not written');
  expect(originalKey).toBe(orphanKey);
  expect(
    await env.DB.prepare(
      'SELECT orphaned_at FROM lunch_image_gc WHERE image_key=?',
    )
      .bind(orphanKey)
      .first(),
  ).toBeNull();
  const originalVersion = `?v=${originalKey.slice(-64)}`;
  const stored = await bucket().head(originalKey);
  expect(stored).not.toBeNull();
  expect((await put(png, 'image/png')).status).toBe(200);
  expect(await key()).toBe(originalKey);
  expect((await bucket().head(originalKey))?.version).toBe(stored?.version);
  expect((await bucket().list()).objects).toHaveLength(1);
  await env.DB.prepare(
    "INSERT INTO event_lunch_menus(team_id,event_id,menu_number,image_key) VALUES (?,'lunch-fixture-event',1,?)",
  )
    .bind(team, originalKey)
    .run();

  const failedPut = {
    put: async () => {
      throw new Error('fixture write error');
    },
  } as unknown as R2Bucket;
  const before = await audit();
  expect(
    (
      await request(
        'PUT',
        image,
        'admin',
        jpeg,
        { 'Content-Type': 'image/jpeg' },
        failedPut,
      )
    ).status,
  ).toBe(500);
  expect(await key()).toBe(originalKey);
  expect(await audit()).toEqual(before);

  expect((await put(jpeg, 'image/jpeg')).status).toBe(200);
  const replacementKey = await key();
  if (!replacementKey) throw new Error('Fixture replacement was not written');
  expect(replacementKey).not.toBe(originalKey);
  const replacementVersion = `?v=${replacementKey.slice(-64)}`;
  expect((await request('GET', image, 'general')).status).toBe(403);
  expect((await request('GET', image + originalVersion, 'other')).status).toBe(
    404,
  );
  expect((await request('GET', image + originalVersion, 'admin')).status).toBe(
    404,
  );
  expect((await request('GET', image + '?v=', 'admin')).status).toBe(400);
  expect(
    (
      await request(
        'GET',
        image + replacementVersion + '&v=' + replacementKey.slice(-64),
        'admin',
      )
    ).status,
  ).toBe(400);
  expect((await request('GET', historicalImage, 'other')).status).toBe(404);
  expect((await request('GET', historicalImage)).status).toBe(401);
  const current = await request('GET', image + replacementVersion, 'admin');
  expect(current.headers.get('Content-Type')).toBe('image/jpeg');
  expect(new Uint8Array(await current.arrayBuffer())).toEqual(jpeg);
  expect((await request('GET', image, 'admin')).status).toBe(200);

  expect((await request('DELETE', image, 'admin')).status).toBe(200);
  expect(await key()).toBeNull();
  expect((await request('GET', image, 'admin')).status).toBe(404);
  const history = await request(
    'GET',
    historicalImage + originalVersion,
    'general',
  );
  expect(history.status).toBe(200);
  expect(history.headers.get('Content-Type')).toBe('image/png');
  expect(history.headers.get('Cache-Control')).toBe('private, no-store');
  expect(history.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(new Uint8Array(await history.arrayBuffer())).toEqual(png);
  expect((await bucket().list()).objects).toHaveLength(2);

  expect((await put(jpeg, 'image/jpeg')).status).toBe(200);
  expect(
    (
      await request(
        'POST',
        '/api/events/lunch-fixture-event/lunch-menus/refresh',
        'admin',
      )
    ).status,
  ).toBe(200);
  expect(
    (await request('GET', historicalImage + originalVersion, 'general')).status,
  ).toBe(404);
  const refreshed = await request(
    'GET',
    historicalImage + replacementVersion,
    'general',
  );
  expect(refreshed.status).toBe(200);
  expect(new Uint8Array(await refreshed.arrayBuffer())).toEqual(jpeg);
});

it('does not commit an image reference if the admin session is revoked during upload', async () => {
  const hash = await digest(tokens.other);
  const actual = bucket();
  const revokeDuringUpload = {
    put: async (key: string, bytes: Uint8Array, options: R2PutOptions) => {
      const uploaded = await actual.put(key, bytes, options);
      await env.DB.prepare('DELETE FROM sessions WHERE id_hash=?')
        .bind(hash)
        .run();
      return uploaded;
    },
    head: actual.head.bind(actual),
  } as unknown as R2Bucket;
  const before = await audit();
  try {
    expect(
      (
        await request(
          'PUT',
          image,
          'other',
          png,
          { 'Content-Type': 'image/png' },
          revokeDuringUpload,
        )
      ).status,
    ).toBe(401);
    expect(
      await env.DB.prepare(
        'SELECT image_key FROM lunch_menus WHERE team_id=? AND menu_number=1',
      )
        .bind(otherTeam)
        .first(),
    ).toBeNull();
    expect(await audit()).toEqual(before);
  } finally {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
    )
      .bind(hash, 'other', new Date(now).toISOString())
      .run();
  }
});

it('rejects a GC retirement during upload and allows a same-byte retry on a fresh key', async () => {
  const actual = bucket();
  const db = env.DB;
  let retired = '';
  const race = {
    put: async (imageKey: string, bytes: Uint8Array, options: R2PutOptions) => {
      const stored = await actual.put(imageKey, bytes, options);
      retired = imageKey;
      const day = 86_400_000;
      const sweepAt = Date.now();
      await db
        .prepare(
          'INSERT INTO lunch_image_gc(image_key,orphaned_at) VALUES (?,?)',
        )
        .bind(imageKey, sweepAt - 32 * day)
        .run();
      const page = {
        list: async () => ({
          objects: [{ key: imageKey, uploaded: new Date(sweepAt - 2 * day) }],
          truncated: false,
        }),
        delete: actual.delete.bind(actual),
      };
      expect(await auditLunchImagePage(db, page, sweepAt, '31')).toMatchObject({
        deleted: 1,
      });
      return stored;
    },
    head: actual.head.bind(actual),
  } as unknown as R2Bucket;
  const before = await audit();
  const currentKey = () =>
    db
      .prepare(
        'SELECT image_key FROM lunch_menus WHERE team_id=? AND menu_number=1',
      )
      .bind(otherTeam)
      .first<string>('image_key');
  const upload = (images = actual) =>
    request(
      'PUT',
      image,
      'other',
      png,
      { 'Content-Type': 'image/png' },
      images,
    );
  const previous = await currentKey();
  expect((await upload(race)).status).toBe(409);
  expect(await currentKey()).toEqual(previous);
  expect(await audit()).toEqual(before);

  expect((await upload()).status).toBe(200);
  const fresh = await currentKey();
  expect(fresh).toMatch(/^lunch\/[^/]+\/[a-f0-9]{64}$/);
  expect(fresh).not.toBe(retired);
  const checksum = (await actual.head(fresh!))?.checksums.sha256;
  expect(checksum && hex(new Uint8Array(checksum))).toBe(retired.slice(-64));
  const saved = await audit();
  expect((await upload()).status).toBe(200);
  expect(await currentKey()).toEqual(fresh);
  expect(await audit()).toEqual(saved);
  expect(await actual.head(retired)).toBeNull();
  const response = await request('GET', image, 'other');
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(png);
});
