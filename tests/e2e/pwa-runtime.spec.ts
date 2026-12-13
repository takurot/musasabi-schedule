import { login } from './login';
import { expect, test } from '@playwright/test';

test('PWA registers on the real Worker and stores only immutable static assets', async ({
  page,
  context,
}) => {
  await login(page);
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  const manifest = await page.request.get('/manifest.webmanifest');
  expect(manifest.status()).toBe(200);
  expect(manifest.headers()['content-type']).toContain(
    'application/manifest+json',
  );
  expect(await manifest.json()).toMatchObject({
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    lang: 'ja',
    icons: [
      expect.objectContaining({ sizes: '192x192' }),
      expect.objectContaining({ sizes: '512x512' }),
    ],
  });
  const cdp = await context.newCDPSession(page);
  const browserManifest = await cdp.send('Page.getAppManifest');
  expect(new URL(browserManifest.url).pathname).toBe('/manifest.webmanifest');
  expect(browserManifest.errors).toEqual([]);
  await cdp.detach();
  for (const size of [180, 192, 512]) {
    const icon = await page.request.get(`/icons/musasabi-${size}.png`);
    expect(icon.status()).toBe(200);
    expect(icon.headers()['content-type']).toMatch(/^image\/png(?:;|$)/);
    const bytes = await icon.body();
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([
      size,
      size,
    ]);
  }
  const sw = await page.request.get('/sw.js');
  expect(sw.status()).toBe(200);
  expect(sw.headers()['cache-control']).toBe('no-cache');
  expect(sw.headers()['content-type']).toMatch(/javascript/);
  await page.goto('/events/demo-event-01');
  const asset = await page
    .locator('script[type="module"][src]')
    .getAttribute('src');
  expect(asset).toMatch(/^\/assets\//);
  const cachePaths = () =>
    page.evaluate(async () => {
      const names = (await caches.keys()).filter((name) =>
        name.startsWith('musasabi-static-'),
      );
      return (
        await Promise.all(
          names.map(async (name) =>
            (await (await caches.open(name)).keys()).map(
              (request) => new URL(request.url).pathname,
            ),
          ),
        )
      ).flat();
    });
  await expect.poll(cachePaths).toContain(asset);

  const imagePath = '/api/lunch-menus/4/image';
  const headers = { Origin: new URL(page.url()).origin };
  try {
    const testImages = await page.request.put(imagePath, {
      headers: {
        ...headers,
        'Content-Type': 'image/png',
      },
      data: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
        'base64',
      ),
    });
    expect(testImages.status()).toBe(200);
    const {
      data: { imageUrl },
    } = (await testImages.json()) as { data: { imageUrl: string } };
    const uncached = await page.evaluate(async (image) => {
      const paths = [
        '/login',
        '/events/demo-event-01',
        '/api/me',
        '/api/events/demo-event-01/participants',
        image,
      ];
      const responses = await Promise.all(paths.map((path) => fetch(path)));
      await Promise.all(responses.map((response) => response.arrayBuffer()));
      return responses.map(({ status, headers }) => [
        status,
        headers.get('Cache-Control'),
      ]);
    }, imageUrl);
    expect(uncached).toEqual(
      Array.from({ length: 5 }, () => [200, 'private, no-store']),
    );
    const stored = await cachePaths();
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.every((path) => path.startsWith('/assets/'))).toBe(true);
  } finally {
    const removed = await page.request.delete(imagePath, { headers });
    expect(removed.ok()).toBe(true);
  }

  const member = page.locator('[data-answer-row="demo-member-20"]');
  const attendance = member.getByRole('combobox', { name: /の出欠$/ });
  await expect(attendance).toBeEnabled();
  const answerVersion = async () => {
    const r = await page.request.get('/api/events/demo-event-01/participants');
    expect(r.status()).toBe(200);
    const body = (await r.json()) as {
      data: { participants: { memberId: string; version: number }[] };
    };
    return body.data.participants.find(
      (row) => row.memberId === 'demo-member-20',
    )?.version;
  };
  const version = await answerVersion();
  expect(version).toEqual(expect.any(Number));
  let patches = 0;
  page.on('request', (request) => {
    if (request.method() === 'PATCH') patches++;
  });
  await context.setOffline(true);
  try {
    await expect(
      page.getByText('⦸ オフラインです。変更できません。'),
    ).toBeVisible();
    await expect(attendance).toBeDisabled();
    const carpool = member.getByRole('combobox', { name: /の乗合$/ });
    if (await carpool.count()) await expect(carpool).toBeDisabled();
    const lunch = member.getByRole('button', { name: /のお弁当を編集/ });
    if (await lunch.count()) await expect(lunch).toBeDisabled();
    await expect(
      page.getByRole('dialog', { name: 'お弁当の注文', exact: true }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        fetch('/api/me').then(
          () => false,
          () => true,
        ),
      ),
    ).toBe(true);
    expect(patches).toBe(0);
  } finally {
    await context.setOffline(false);
  }
  expect(await answerVersion()).toBe(version);
});
