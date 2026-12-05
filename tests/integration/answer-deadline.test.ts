import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const origin = 'https://schedule.test';
const team = 'team-musasabi-demo';
const member = 'demo-member-01';
const tokens = { general: 'c'.repeat(64), admin: 'd'.repeat(64) };
const operator = '架空の訂正担当';
const initialTime = new Date('2026-12-06T00:00:00.000Z');

beforeAll(async () => {
  await migrate(env.DB);
  await seed(env.DB);
  for (const role of ['general', 'admin'] as const) {
    const login = `deadline-${role}`;
    await env.DB.prepare(
      "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,?,?,?,'fixture','fixture',100000)",
    )
      .bind(login, team, role, login)
      .run();
    await env.DB.prepare(
      'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
    )
      .bind(await digest(tokens[role]), login, initialTime.toISOString())
      .run();
  }
});

it.each([
  {
    label: '明示期限',
    end: '11:00',
    deadline: '2026-12-06T01:00:00.000Z',
    at: '2026-12-06T01:00:00.000Z',
    status: 'scheduled',
    code: 'DEADLINE_EXCEEDED',
  },
  {
    label: '期限なし・終了時刻',
    end: '11:00',
    deadline: null,
    at: '2026-12-06T02:00:00.000Z',
    status: 'scheduled',
    code: 'EVENT_CLOSED',
  },
  {
    label: '期限なし・日付のみ',
    end: null,
    deadline: null,
    at: '2026-12-06T14:59:59.000Z',
    status: 'scheduled',
    code: 'EVENT_CLOSED',
  },
  {
    label: '中止・期限未到達',
    end: '11:00',
    deadline: '2026-12-06T01:00:00.000Z',
    at: '2026-12-06T00:30:00.000Z',
    status: 'cancelled',
    code: 'EVENT_CLOSED',
  },
])(
  'TC-019/020 $label: read and write agree at the boundary; admin correction is audited',
  async ({ label, end, deadline, at, status, code }) => {
    const event = `deadline-${label}`;
    // Separate event/entity per case; shared seed supplies only team/member identities.
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO events(id,team_id,title,event_type,event_date,end_time,response_deadline,status) VALUES (?,?,?,'practice','2026-12-06',?,?,'scheduled')",
      ).bind(event, team, label, end, deadline),
      env.DB.prepare(
        'INSERT INTO event_participants(event_id,member_id,team_id) VALUES (?,?,?)',
      ).bind(event, member, team),
    ]);
    const boundary = Date.parse(at);
    let now = boundary - 1;
    const app = createApp({ now: () => now, ip: () => '192.0.2.24' });
    const collection = `/api/events/${encodeURIComponent(event)}/participants`;
    const call = (role: keyof typeof tokens, patch?: object) =>
      app.request(
        `${origin}${collection}${patch ? `/${member}` : ''}`,
        {
          method: patch ? 'PATCH' : 'GET',
          headers: {
            Origin: origin,
            Cookie: `__Host-musasabi=${tokens[role]}`,
            'Content-Type': 'application/json',
            ...(role === 'admin'
              ? { 'X-Operator-Name': encodeURIComponent(operator) }
              : {}),
          },
          body: patch && JSON.stringify(patch),
        },
        {
          DB: env.DB,
          API_RATE_LIMITER: { limit: async () => ({ success: true }) },
        },
      );
    const stored = () =>
      env.DB.prepare(
        'SELECT * FROM event_participants WHERE event_id=? AND member_id=?',
      )
        .bind(event, member)
        .first();
    const auditCount = () =>
      env.DB.prepare('SELECT count(*) AS n FROM audit_logs').first('n');
    const read = async (
      role: keyof typeof tokens,
      editable: boolean,
      version: number,
    ) => {
      const response = await call(role);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        data: { participants: [{ memberId: member, editable, version }] },
      });
    };

    await read('general', true, 1);
    const generalSave = await call('general', {
      version: 1,
      attendance: 'present',
    });
    expect(generalSave.status).toBe(200);
    expect(await generalSave.json()).toMatchObject({
      data: { attendance: 'present', version: 2 },
    });
    if (status === 'cancelled') {
      await env.DB.prepare('UPDATE events SET status=? WHERE id=?')
        .bind(status, event)
        .run();
    }
    now = boundary;
    const before = await stored();
    const initialAudits = await auditCount();
    await read('general', false, 2);
    const denied = await call('general', { version: 2, attendance: 'absent' });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: { code } });
    expect(await stored()).toEqual(before);
    expect(await auditCount()).toBe(initialAudits);

    await read('admin', true, 2);
    const corrected = await call('admin', { version: 2, attendance: 'absent' });
    expect(corrected.status).toBe(200);
    expect(await stored()).toMatchObject({ attendance: 'absent', version: 3 });
    expect(await auditCount()).toBe(Number(initialAudits) + 1);
    const record = await env.DB.prepare(
      "SELECT login_id,operator_name,json_extract(before_json,'$.attendance') AS prior,json_extract(after_json,'$.attendance') AS corrected FROM audit_logs WHERE login_id='deadline-admin' AND entity_type='answer' AND entity_id=json_array(?,?)",
    )
      .bind(event, member)
      .first();
    expect(record).toEqual({
      login_id: 'deadline-admin',
      operator_name: 'deadline-admin',
      prior: 'present',
      corrected: 'absent',
    });
  },
);
