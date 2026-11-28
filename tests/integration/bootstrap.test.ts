import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { exports } from 'cloudflare:workers';

it('MVP-BOOT serves the same-origin health endpoint and binds real D1', async () => {
  const response = await exports.default.fetch('http://localhost/api/health');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    success: true,
    data: { status: 'ok' },
    error: null,
  });
  expect(await env.DB.prepare('SELECT 1 AS ok').first('ok')).toBe(1);
});
