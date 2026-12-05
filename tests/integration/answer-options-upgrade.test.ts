import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { seed } from './fixtures';

const migrations = import.meta.glob<string>('../../migrations/*.sql', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const prior = '../../migrations/0014_';
const apply = (source: string) =>
  env.DB.batch(
    source
      .split('--> statement-breakpoint')
      .map((sql) => sql.trim())
      .filter(Boolean)
      .map((sql) => env.DB.prepare(sql)),
  );

it('upgrades existing answers and keeps detailed options atomic and compatible with earlier clients', async () => {
  const names = Object.keys(migrations).sort();
  for (const migration of names.filter((name) => name < prior))
    await apply(migrations[migration]);
  await seed(env.DB);

  const team = 'team-musasabi-demo';
  const event = 'demo-event-01';
  const member = 'demo-member-01';
  const token = 'a'.repeat(64);
  const target = [team, event, member] as const;
  const targetWhere = 'WHERE team_id=? AND event_id=? AND member_id=?';
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE event_participants
      SET attendance='present',carpool='required',lunch_type=1,lunch_quantity=2,
        remarks='架空の備考',version=5
      ${targetWhere}`,
    ).bind(...target),
    env.DB.prepare(
      `INSERT INTO team_logins
      (id,team_id,role,login_name,password_hash,salt,iterations)
      VALUES ('fixture-detail-login',?,'admin','fixture-detail','fixture','fixture',100000)`,
    ).bind(team),
    env.DB.prepare(
      `INSERT INTO sessions(id_hash,login_id,last_used_at)
      VALUES (?,'fixture-detail-login','2026-12-01T00:00:00.000Z')`,
    ).bind(await digest(token)),
  ]);

  const previousColumns =
    'attendance,carpool,lunch_type,lunch_quantity,remarks,version';
  const stored = (columns = previousColumns) =>
    env.DB.prepare(`SELECT ${columns} FROM event_participants ${targetWhere}`)
      .bind(...target)
      .first();
  const before = await stored();
  const changes = names.filter((name) => name.startsWith(prior));
  expect(changes).toHaveLength(1);
  await apply(migrations[changes[0]]);
  expect(await stored()).toEqual(before);
  const detailColumns = previousColumns + ',attendance_detail,carpool_detail';
  expect(await stored(detailColumns)).toMatchObject({
    attendance_detail: null,
    carpool_detail: null,
  });
  expect(
    (await env.DB.prepare('PRAGMA foreign_key_check').all()).results,
  ).toEqual([]);
  await expect(
    env.DB.prepare(
      `UPDATE event_participants
      SET carpool='not_required',carpool_detail='outbound' ${targetWhere}`,
    )
      .bind(...target)
      .run(),
  ).rejects.toThrow('CHECK');

  const origin = 'http://localhost';
  const app = createApp({
    ip: () => '192.0.2.4',
    now: () => Date.parse('2026-12-01T00:00:00Z'),
  });
  const bindings = {
    DB: env.DB,
    API_RATE_LIMITER: { limit: async () => ({ success: true }) },
  };
  const participants = `${origin}/api/events/${event}/participants`;
  const headers = { Cookie: `__Host-musasabi=${token}` };
  const patch = (body: object) =>
    app.request(
      `${participants}/${member}`,
      {
        method: 'PATCH',
        headers: {
          ...headers,
          Origin: origin,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
      bindings,
    );

  const response = await patch({
    version: 5,
    attendance: 'late',
    carpool: 'outbound',
  });
  expect(response.status).toBe(200);
  const detailed = {
    attendance: 'present',
    attendanceDetail: 'late',
    carpool: 'required',
    carpoolDetail: 'outbound',
    lunchQuantity: 2,
    remarks: '架空の備考',
    version: 6,
  };
  expect(await response.json()).toMatchObject({ data: detailed });
  expect(await stored(detailColumns)).toMatchObject({
    attendance: 'present',
    attendance_detail: 'late',
    carpool: 'required',
    carpool_detail: 'outbound',
    lunch_quantity: 2,
    version: 6,
  });
  expect(
    await (await app.request(participants, { headers }, bindings)).json(),
  ).toMatchObject({
    data: {
      participants: expect.arrayContaining([
        expect.objectContaining({ ...detailed, memberId: member }),
      ]),
    },
  });

  const collision = await patch({ version: 5, attendance: 'absent' });
  expect(collision.status).toBe(409);
  expect(await collision.json()).toMatchObject({
    error: { code: 'VERSION_CONFLICT', details: detailed },
  });
  const replay = await patch({
    version: 6,
    attendance: 'present',
    carpool: 'required',
  });
  expect(replay.status).toBe(200);
  expect(await replay.json()).toMatchObject({
    data: { ...detailed, version: 7 },
  });
  const invalid = await patch({
    version: 7,
    carpool: 'not_required',
    carpoolDetail: 'outbound',
  });
  expect(invalid.status).toBe(422);
  const reset = await patch({
    version: 7,
    attendance: 'present',
    attendanceDetail: null,
    carpool: 'required',
    carpoolDetail: null,
  });
  expect(reset.status).toBe(200);
  expect(await stored(detailColumns)).toMatchObject({
    attendance_detail: null,
    carpool_detail: null,
    lunch_quantity: 2,
    version: 8,
  });
  const early = await patch({
    version: 8,
    attendance: 'present',
    attendanceDetail: 'early',
    carpool: 'return',
  });
  expect(early.status).toBe(200);
  expect(await early.json()).toMatchObject({
    data: {
      attendance: 'present',
      attendanceDetail: 'early',
      carpool: 'required',
      carpoolDetail: 'return',
      lunchQuantity: 2,
      version: 9,
    },
  });
  const blank = await patch({ version: 9, attendance: 'unanswered' });
  expect(blank.status).toBe(200);
  expect(await stored(detailColumns)).toMatchObject({
    attendance: 'unanswered',
    attendance_detail: null,
    carpool: 'unanswered',
    carpool_detail: null,
    lunch_type: 0,
    lunch_quantity: null,
    remarks: '架空の備考',
    version: 10,
  });
  const audit = await env.DB.prepare(
    `SELECT before_json,after_json FROM audit_logs
    WHERE team_id=? AND entity_type='answer' AND json_extract(after_json,'$.version')=?
  `,
  )
    .bind(team, 6)
    .first<{ before_json: string; after_json: string }>();
  expect(JSON.parse(audit!.before_json)).toMatchObject({
    attendance: 'present',
    carpool: 'required',
  });
  expect(JSON.parse(audit!.after_json)).toMatchObject({
    attendance: 'late',
    carpool: 'outbound',
  });
});
