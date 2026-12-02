import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, relative, resolve, sep } from 'node:path';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';
import { renderServiceWorker } from '../../scripts/pwa-build';
import { assertRenderedContrast } from './contrast';

const clientDir = resolve('dist/client');
const editorPath = '/admin/events/new';
const updateAsset = '/assets/pwa-fixture-ABcdEF12.js';
const releaseHeader = 'x-pwa-fixture-release';
const types: Record<string, string> = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

async function serveReleases() {
  const [document, firstWorker, files] = await Promise.all([
    readFile(resolve(clientDir, 'index.html')),
    readFile(resolve(clientDir, 'sw.js'), 'utf8'),
    readdir(resolve(clientDir, 'assets'), {
      recursive: true,
      withFileTypes: true,
    }),
  ]);
  const assets = new Map(
    files
      .filter((file) => file.isFile())
      .map((file) => {
        const path = resolve(file.parentPath, file.name);
        return [`/${relative(clientDir, path).split(sep).join('/')}`, path];
      }),
  );
  const secondWorker = renderServiceWorker([...assets.keys(), updateAsset]);
  // The app stays byte-for-byte the same. Only the SW inventory and the HTTP
  // response marker change; Chromium downloads each version from this server.
  expect(secondWorker).not.toBe(firstWorker);
  for (const path of [
    '/manifest.webmanifest',
    '/icons/musasabi-180.png',
    '/icons/musasabi-192.png',
    '/icons/musasabi-512.png',
  ])
    assets.set(path, resolve(clientDir, `.${path}`));
  const workers = { initial: firstWorker, update: secondWorker, missing: null };
  let release: keyof typeof workers = 'initial';

  const server = createServer(async (request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    const send = (
      status: number,
      contentType: string,
      body: string | Buffer,
    ) => {
      response.writeHead(status, {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': path === '/sw.js' ? 'no-cache' : 'private, no-store',
        [releaseHeader]: release,
      });
      response.end(body);
    };
    if (request.method !== 'GET') return send(405, 'text/plain', '');
    if (path === editorPath) return send(200, 'text/html', document);
    if (path === '/sw.js') {
      const worker = workers[release];
      return worker === null
        ? send(404, 'text/plain', '')
        : send(200, 'text/javascript', worker);
    }
    if (path === '/api/me') {
      return send(
        200,
        'application/json',
        JSON.stringify({
          success: true,
          data: { teamId: 'synthetic-pwa-team', role: 'admin' },
          error: null,
        }),
      );
    }
    if (path === updateAsset && release === 'update')
      return send(200, 'text/javascript', 'export {};');
    const asset = assets.get(path);
    if (!asset) return send(404, 'text/plain', '');
    try {
      send(
        200,
        types[extname(path)] ?? 'application/octet-stream',
        await readFile(asset),
      );
    } catch (error) {
      response.destroy(error instanceof Error ? error : undefined);
    }
  });
  await new Promise<void>((ready, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', ready);
  });

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${editorPath}`,
    publish: (next: keyof typeof workers) => {
      release = next;
    },
    close: () =>
      new Promise<void>((done, reject) => {
        server.close((error) => (error ? reject(error) : done()));
        server.closeAllConnections();
      }),
  };
}

const draft = (page: Page) => page.getByLabel('予定名');
const update = (page: Page) =>
  page.getByRole('button', { name: '更新して再読み込み', exact: true });
const mainNavigations = (page: Page) => {
  let count = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) count++;
  });
  return () => count;
};

async function checkForUpdate(page: Page) {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) throw new Error('No service worker registration');
    await registration.update();
  });
}

async function applyUpdate(page: Page, published: string) {
  await update(page).click();
  const dialog = page.getByRole('alertdialog', {
    name: 'アプリを更新しますか？',
  });
  await expect(dialog).toContainText(
    '再読み込みすると未保存の入力が失われます。',
  );
  const [response] = await Promise.all([
    page.waitForResponse(
      (result) =>
        result.request().isNavigationRequest() &&
        result.request().frame() === page.mainFrame() &&
        result.headers()[releaseHeader] === published,
    ),
    dialog.getByRole('button', { name: '再読み込みする', exact: true }).click(),
  ]);
  expect(response.status()).toBe(200);
  await expect(draft(page)).toHaveValue('');
  await expect(update(page)).toHaveCount(0);
}

test('PWA-UPDATE reloads only the consenting tab across an update and rollback', async ({
  page,
  context,
}, info) => {
  const releases = await serveReleases();
  try {
    const other = await context.newPage();
    const visits = mainNavigations(page);
    const otherVisits = mainNavigations(other);
    const colorScheme = info.project.name === 'mobile' ? 'dark' : 'light';
    await test.step('初回インストールと別タブの未保存入力', async () => {
      for (const tab of [page, other]) {
        await tab.emulateMedia({ colorScheme });
        const response = await tab.goto(releases.url);
        expect(response?.headers()[releaseHeader]).toBe('initial');
        await expect(draft(tab)).toBeVisible();
        await expect
          .poll(() =>
            tab.evaluate(() => Boolean(navigator.serviceWorker.controller)),
          )
          .toBe(true);
        await expect(update(tab)).toHaveCount(0);
      }
      expect(visits()).toBe(1);
      expect(otherVisits()).toBe(1);
      await draft(page).fill('架空の操作タブ入力');
      await draft(other).fill('架空の別タブ入力');
      await other.evaluate(() => {
        let changes = 0;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          document.documentElement.dataset.controllerChanges = String(
            ++changes,
          );
        });
      });
    });

    await test.step('次版を取得し、同意したタブだけ再読み込み', async () => {
      await page.bringToFront();
      releases.publish('update');
      await checkForUpdate(page);
      await expect(update(page)).toBeVisible();
      await assertRenderedContrast(update(page), 'pwa update');
      await applyUpdate(page, 'update');
      await expect(other.locator('html')).toHaveAttribute(
        'data-controller-changes',
        '1',
      );
      await expect(update(other)).toBeVisible();
      await expect(draft(other)).toHaveValue('架空の別タブ入力');
      expect(visits()).toBe(2);
      expect(otherVisits()).toBe(1);
    });

    await test.step('既配信の版へ戻し、別タブでも明示して更新', async () => {
      releases.publish('initial');
      await checkForUpdate(page);
      await expect(update(page)).toBeVisible();
      await applyUpdate(page, 'initial');
      expect(visits()).toBe(3);
      await expect(other.locator('html')).toHaveAttribute(
        'data-controller-changes',
        '2',
      );
      await expect(update(other)).toBeVisible();
      await expect(draft(other)).toHaveValue('架空の別タブ入力');
      expect(otherVisits()).toBe(1);
      await other.bringToFront();
      await applyUpdate(other, 'initial');
      expect(otherVisits()).toBe(2);
    });

    await test.step('SW 未配信へ戻しても文書と API はネットワークで取得', async () => {
      releases.publish('missing');
      await expect(checkForUpdate(other)).rejects.toThrow();
      expect(otherVisits()).toBe(2);
      const response = await other.reload();
      expect(response?.headers()[releaseHeader]).toBe('missing');
      expect(response?.headers()['cache-control']).toBe('private, no-store');
      await expect(draft(other)).toBeVisible();
      const result = await other.evaluate(async (releaseHeader) => {
        const result = await fetch('/api/me');
        return {
          status: result.status,
          release: result.headers.get(releaseHeader),
          cache: result.headers.get('cache-control'),
          body: await result.json(),
        };
      }, releaseHeader);
      expect(result).toMatchObject({
        status: 200,
        release: 'missing',
        cache: 'private, no-store',
        body: { success: true, data: { teamId: 'synthetic-pwa-team' } },
      });
      const stored = await other.evaluate(async () => {
        const entries = await Promise.all(
          (await caches.keys()).map(async (key) =>
            (await caches.open(key)).keys(),
          ),
        );
        return entries.flat().map((request) => request.url);
      });
      expect(stored).toEqual([]);
      await expect(update(other)).toHaveCount(0);
    });
  } finally {
    await releases.close();
  }
});
