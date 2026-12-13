import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const origin = 'https://musasabi-v020-staging.fixture.workers.dev';
const credentials = {
  CF_ACCESS_CLIENT_ID: 'fixture-client-id',
  CF_ACCESS_CLIENT_SECRET: 'fixture-client-secret',
  CF_ACCESS_EXPECTED_ORIGIN: origin,
};
const js = '/assets/index-test.js';
const css = '/assets/index-test.css';
const html = `<!doctype html><html lang="ja"><head>
<script type="module" src="${js}"></script>
<link rel="stylesheet" href='${css}'>
</head><body></body></html>`;
const assets = {
  [js]: ['text/javascript', 'console.log("fixture");\n'],
  [css]: ['text/css', 'body { color: inherit; }\n'],
};

function setup(t, artifact = html) {
  const dir = mkdtempSync(join(tmpdir(), 'musasabi-staging-check-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), artifact);
  for (const [path, [, content]] of Object.entries(assets)) {
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

/** @param {(path: string, authorized: boolean, callCount: number) => Response | undefined} [override] */
function fixture(override = () => undefined) {
  const calls = [];
  const fetcher = async (url, options) => {
    assert.equal(new URL(url).origin, origin);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.ok(options.signal instanceof AbortSignal);
    const path = new URL(url).pathname;
    const request = new Headers(options.headers);
    assert.equal(request.get('user-agent'), 'musasabi-staging-https-check/1.0');
    const authorized = request.has('cf-access-client-id');
    const pair = [
      request.get('cf-access-client-id'),
      request.get('cf-access-client-secret'),
    ];
    assert.deepEqual(
      pair,
      authorized
        ? [credentials.CF_ACCESS_CLIENT_ID, credentials.CF_ACCESS_CLIENT_SECRET]
        : [null, null],
    );
    calls.push({ path, authorized });
    const replacement = override(path, authorized, calls.length);
    if (replacement) return replacement;
    if (!authorized) {
      return Response.redirect(
        'https://fixture.cloudflareaccess.com/cdn-cgi/access/login/staging',
        302,
      );
    }
    if (path === '/api/me') {
      return Response.json(
        { success: false, data: null, error: { code: 'UNAUTHORIZED' } },
        { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
      );
    }
    const found = assets[path];
    if (found) {
      return new Response(found[1], {
        headers: { 'Content-Type': found[0] },
      });
    }
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Content-Security-Policy': "default-src 'self'",
      },
    });
  };
  return { calls, fetcher };
}

const load = () => import('../scripts/staging-https-check.mjs');

test('checks all anonymous and authorized routes three times over validated GETs', async (t) => {
  const { verifyStaging } = await load();
  const { calls, fetcher } = fixture();
  await verifyStaging(origin, setup(t), credentials, fetcher);
  assert.equal(calls.length, 30);
  for (const path of ['/login', '/reports', '/api/me', js, css]) {
    for (const authorized of [false, true]) {
      assert.equal(
        calls.filter(
          (call) => call.path === path && call.authorized === authorized,
        ).length,
        3,
      );
    }
  }
});

test('rejects alternate origins, paths, ports and userinfo before any request', async (t) => {
  const { verifyStaging } = await load();
  const dir = setup(t);
  const { calls, fetcher } = fixture();
  for (const invalid of [
    origin.replace('staging', 'production'),
    origin.replace('https', 'http'),
    origin.replace('fixture', 'fixture.other'),
    origin.replace('https://', 'https://user@'),
    `${origin}:443`,
    `${origin}/login`,
    `${origin}\n`,
    `${origin}?interstitial`,
  ]) {
    await assert.rejects(
      verifyStaging(invalid, dir, credentials, fetcher),
      /staging HTTPS origin/i,
    );
  }
  for (const artifact of ['relative/client', join(dir, 'missing')]) {
    await assert.rejects(
      verifyStaging(origin, artifact, credentials, fetcher),
      /artifact directory/i,
    );
  }
  await assert.rejects(
    verifyStaging(
      origin,
      dir,
      { ...credentials, CF_ACCESS_CLIENT_SECRET: '' },
      fetcher,
    ),
    /service auth/i,
  );
  await assert.rejects(
    verifyStaging(
      origin,
      dir,
      { ...credentials, CF_ACCESS_CLIENT_SECRET: 'value\n' },
      fetcher,
    ),
    /service auth/i,
  );
  assert.equal(calls.length, 0);
});

test('requires the credential source to identify the exact staging account', async (t) => {
  const { verifyStaging } = await load();
  const dir = setup(t);
  const { calls, fetcher } = fixture();
  for (const expected of [undefined, origin.replace('fixture', 'untrusted')]) {
    await assert.rejects(
      verifyStaging(
        origin,
        dir,
        { ...credentials, CF_ACCESS_EXPECTED_ORIGIN: expected },
        fetcher,
      ),
      /trusted staging HTTPS origin/i,
    );
  }
  assert.equal(calls.length, 0);
});

test('generic HTML 403 is not positive proof of an Access denial', async (t) => {
  const { verifyStaging } = await load();
  const { calls, fetcher } = fixture((path, authorized) =>
    path === '/login' && !authorized
      ? new Response('<html>Denied</html>', {
          status: 403,
          headers: { 'Content-Type': 'text/html' },
        })
      : undefined,
  );
  await assert.rejects(
    verifyStaging(origin, setup(t), credentials, fetcher),
    /anonymous.*\/login.*HTTP 403/i,
  );
  assert.deepEqual(calls, [{ path: '/login', authorized: false }]);
});

test('rejects untrusted asset paths and files before any request', async (t) => {
  const { verifyStaging } = await load();
  for (const reference of [
    'https://elsewhere.example/assets/index.js',
    '//elsewhere.example/assets/index.js',
    '/assets/../index.js',
    '/assets/nested/index.js',
    '/assets/index.js?alternate',
  ]) {
    const dir = setup(t, html.replace(js, reference));
    const { calls, fetcher } = fixture();
    await assert.rejects(
      verifyStaging(origin, dir, credentials, fetcher),
      /artifact/i,
    );
    assert.equal(calls.length, 0);
  }
  const dir = setup(t);
  rmSync(join(dir, js));
  symlinkSync(join(dir, css), join(dir, js));
  const { calls, fetcher } = fixture();
  await assert.rejects(
    verifyStaging(origin, dir, credentials, fetcher),
    /artifact/i,
  );
  assert.equal(calls.length, 0);
});

test('a transient 404 fails the current probe without retrying', async (t) => {
  const { verifyStaging } = await load();
  const dir = setup(t);
  const { calls, fetcher } = fixture((path, authorized) =>
    path === '/reports' && authorized
      ? new Response('<html>Not found</html>', { status: 404 })
      : undefined,
  );
  await assert.rejects(
    verifyStaging(origin, dir, credentials, fetcher),
    /round 1.*authorized.*\/reports.*HTTP 404/i,
  );
  assert.deepEqual(calls.at(-1), { path: '/reports', authorized: true });
  assert.equal(
    calls.filter((call) => call.path === '/reports' && call.authorized).length,
    1,
  );
});

test('fails on denial lookalikes, unexpected HTML references, byte drift and fallback', async (t) => {
  const { verifyStaging } = await load();
  const dir = setup(t);
  /** @type {[string, boolean, () => Response, RegExp][]} */
  const cases = [
    [
      '/login',
      false,
      () => new Response('', { status: 404 }),
      /anonymous.*\/login.*HTTP 404/i,
    ],
    [
      '/login',
      false,
      () => Response.redirect('https://fixture.cloudflareaccess.com/other'),
      /anonymous.*\/login.*HTTP 302/i,
    ],
    [
      '/api/me',
      false,
      () => Response.json({ success: false }, { status: 403 }),
      /anonymous.*\/api\/me.*HTTP 403/i,
    ],
    [
      '/reports',
      true,
      () =>
        new Response(html.replace(js, '/assets/new.js'), {
          headers: {
            'Content-Type': 'text/html',
            'Cache-Control': 'private, no-store',
            'Content-Security-Policy': "default-src 'self'",
          },
        }),
      /authorized.*\/reports.*HTTP 200/i,
    ],
    [
      js,
      true,
      () =>
        new Response('other bytes', {
          headers: { 'Content-Type': 'text/javascript' },
        }),
      /authorized.*index-test\.js.*HTTP 200/i,
    ],
    [
      css,
      true,
      () => new Response(html, { headers: { 'Content-Type': 'text/html' } }),
      /authorized.*index-test\.css.*HTTP 200/i,
    ],
    [
      '/api/me',
      true,
      () =>
        Response.json(
          { success: false, data: null, error: { code: 'FORBIDDEN' } },
          { status: 401, headers: { 'Cache-Control': 'private,no-store' } },
        ),
      /authorized.*\/api\/me.*HTTP 401/i,
    ],
  ];
  for (const [route, authorized, build, expected] of cases) {
    const { fetcher } = fixture((path, allowed) =>
      path === route && allowed === authorized ? build() : undefined,
    );
    await assert.rejects(
      verifyStaging(origin, dir, credentials, fetcher),
      expected,
    );
  }
});

test('sanitizes hidden transport failure and CLI exit output', async (t) => {
  const { verifyStaging } = await load();
  const dir = setup(t);
  await assert.rejects(
    verifyStaging(origin, dir, credentials, async () => {
      throw new Error(credentials.CF_ACCESS_CLIENT_SECRET);
    }),
    (error) =>
      error instanceof Error &&
      /round 1.*anonymous.*\/login.*request failed/i.test(error.message) &&
      !error.message.includes(credentials.CF_ACCESS_CLIENT_SECRET),
  );
  const entry = new URL('../scripts/staging-https-check.mjs', import.meta.url);
  const result = spawnSync(
    process.execPath,
    [entry.pathname, 'https://unexpected.example', dir],
    {
      encoding: 'utf8',
      env: credentials,
    },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /staging HTTPS origin/i);
  assert.doesNotMatch(result.stderr, /fixture-client/);
});
