import { env, exports } from 'cloudflare:workers';
import { beforeAll, expect, it, vi } from 'vitest';
import { migrate, seed } from './fixtures';
import { createApp } from '../../src/server/index';

const origin = 'https://schedule.test';
const app = createApp({ ip: () => '192.0.2.1' });
const localFetch = (input: string, init?: RequestInit) =>
  app.request(input, init, {
    ...env,
    API_RATE_LIMITER: { limit: async () => ({ success: true }) },
  });
beforeAll(async () => {
  await migrate(env.DB);
  await seed(env.DB);
});

it('TC-023 requires a current session before returning a protected event', async () => {
  const response = await localFetch(`${origin}/api/events/demo-event-01`);
  expect(response.status).toBe(401);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toMatchObject({
    error: { code: 'UNAUTHORIZED' },
  });
});

it('TC-032 checks Origin on login before parsing or accessing D1', async () => {
  for (const value of [null, 'null', 'https://other.test']) {
    const response = await exports.default.fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: value === null ? {} : { Origin: value },
      body: 'not JSON',
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: 'FORBIDDEN' },
    });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  }
});

it('resolves team and role from an active digest and revokes it on logout', async () => {
  const token = 'a'.repeat(64);
  const digest = Array.from(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)),
    ),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
  await env.DB.prepare(
    "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES ('boundary-login','team-musasabi-demo','general','boundary-login','fixture','fixture',100000)",
  ).run();
  await env.DB.prepare(
    'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
  )
    .bind(digest, 'boundary-login', new Date(Date.now() - 60_000).toISOString())
    .run();
  const cookie = `__Host-musasabi=${token}`;
  const read = await localFetch(`${origin}/api/me`, {
    headers: { Cookie: cookie },
  });
  expect(read.status).toBe(200);
  expect(await read.json()).toMatchObject({
    data: { teamId: 'team-musasabi-demo', role: 'general' },
  });
  expect(read.headers.get('Set-Cookie')).toMatch(
    /; Secure; HttpOnly; SameSite=Lax/,
  );
  expect(
    (
      await localFetch(`${origin}/api/auth/logout`, {
        method: 'POST',
        headers: { Origin: origin, Cookie: cookie },
      })
    ).status,
  ).toBe(200);
  expect(
    await env.DB.prepare('SELECT id_hash FROM sessions WHERE id_hash=?')
      .bind(digest)
      .first(),
  ).toBeNull();
  expect(
    (
      await localFetch(`${origin}/api/me`, {
        headers: { Cookie: cookie },
      })
    ).status,
  ).toBe(401);
});

it('keeps minimal health reachable without session or client IP', async () => {
  expect((await exports.default.fetch(`${origin}/api/health`)).status).toBe(
    200,
  );
});

it('limits ordinary API requests separately, and refuses unknown source identity', async () => {
  const rejected = await app.request(`${origin}/api/me`, undefined, {
    ...env,
    API_RATE_LIMITER: {
      limit: async ({ key }) => ({ success: key !== '192.0.2.1' }),
    },
  });
  expect(rejected.status).toBe(429);
  expect(rejected.headers.get('Retry-After')).toBe('60');
  expect(rejected.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(
    (
      await createApp({ ip: () => null }).request(
        `${origin}/api/me`,
        { headers: { 'X-Forwarded-For': '192.0.2.1' } },
        env,
      )
    ).status,
  ).toBe(500);
});

it('applies the IP-wide limiter to both login routes before credential lookup', async () => {
  const unavailable = vi.fn(async () => ({ success: false }));
  for (const path of ['/api/auth/login', '/api/auth/personal/login']) {
    const result = await app.request(
      origin + path,
      {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          loginName: 'fixture-login-name',
          password: 'fixture password',
        }),
      },
      { ...env, API_RATE_LIMITER: { limit: unavailable } },
    );
    expect(result.status).toBe(429);
    expect(result.headers.get('Retry-After')).toBe('60');
  }
  expect(unavailable.mock.calls).toHaveLength(2);
});

it('adds CSP to HTML served from the assets binding', async () => {
  const response = await app.request(`${origin}/`, undefined, {
    ...env,
    ASSETS: {
      fetch: async () =>
        new Response('<html></html>', {
          headers: { 'Content-Type': 'text/html' },
        }),
    },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Security-Policy')).toContain(
    "script-src 'self'",
  );
  expect(response.headers.get('Content-Security-Policy')).toContain(
    "frame-ancestors 'none'",
  );
  expect(response.headers.get('Content-Security-Policy')).toContain(
    "worker-src 'self'; manifest-src 'self'",
  );
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
});

it('serves only the actual PWA entry assets and always revalidates the worker', async () => {
  let assetType = 'text/javascript; charset=utf-8';
  const assets = async (input: RequestInfo | URL) => {
    const request = new Request(input);
    expect(request.headers.has('If-None-Match')).toBe(false);
    return new Response(request.method === 'HEAD' ? null : 'asset', {
      headers: {
        'Content-Type': assetType,
        'Cache-Control': 'public, max-age=31536000',
      },
    });
  };
  const read = (path: string, method = 'GET') =>
    app.request(
      `${origin}${path}`,
      {
        method,
        headers: { 'If-None-Match': '"stale"' },
      },
      { ...env, ASSETS: { fetch: assets } },
    );
  for (const method of ['GET', 'HEAD']) {
    const sw = await read('/sw.js', method);
    expect(sw.status).toBe(200);
    expect(sw.headers.get('Content-Type')).toMatch(/javascript/);
    expect(sw.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(sw.headers.get('Cache-Control')).toBe('no-cache');
  }
  assetType = 'application/manifest+json';
  expect((await read('/manifest.webmanifest')).status).toBe(200);
  assetType = 'text/html';
  for (const path of [
    '/sw.js',
    '/sw.js?cache=ignored',
    '/manifest.webmanifest',
  ]) {
    const missing = await read(path);
    expect(missing.status).toBe(404);
    expect(missing.headers.get('Content-Type')).not.toContain('text/html');
  }
  expect((await read('/sw.js', 'POST')).status).toBe(404);
});
