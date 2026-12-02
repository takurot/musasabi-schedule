import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { renderServiceWorker } from '../../scripts/pwa-build';

const origin = 'https://musasabi.example';
const script = '/assets/index-ABcdEF12.js';
const style = '/assets/index-HIJKlm34.css';
const font = '/assets/font-NOPqrs56.woff2';
const image = '/assets/logo-TUVwxy78.png';
const paths = [script, style, font, image];

function worker(assetPaths = paths) {
  const listeners = new Map<string, (event: Record<string, unknown>) => void>();
  const source = renderServiceWorker(assetPaths);
  const cacheName = source.match(/musasabi-static-[a-f0-9]{24}/)?.[0];
  const match = vi.fn().mockResolvedValue(undefined);
  const put = vi.fn().mockResolvedValue(undefined);
  const open = vi.fn().mockResolvedValue({ match, put });
  const keys = vi.fn().mockResolvedValue([]);
  const remove = vi.fn().mockResolvedValue(true);
  const skipWaiting = vi.fn().mockResolvedValue(undefined);
  const claim = vi.fn().mockResolvedValue(undefined);
  const fetch = vi.fn();
  runInNewContext(source, {
    self: {
      location: { origin },
      addEventListener: (
        type: string,
        call: (event: Record<string, unknown>) => void,
      ) => listeners.set(type, call),
      skipWaiting,
      clients: { claim },
    },
    caches: { open, keys, delete: remove },
    URL,
    fetch,
  });
  function emit(type: string, data = {}) {
    const pending: Promise<unknown>[] = [];
    const respondWith = vi.fn<(value: Promise<Response>) => void>();
    listeners.get(type)?.({
      ...data,
      respondWith,
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    });
    return { respondWith, pending };
  }
  return {
    cacheName,
    match,
    put,
    open,
    keys,
    remove,
    skipWaiting,
    claim,
    fetch,
    emit,
  };
}

function assetRequest(path = script, overrides = {}) {
  return {
    url: new URL(path, origin).href,
    method: 'GET',
    mode: 'cors',
    destination: 'script',
    cache: 'default',
    redirect: 'follow',
    credentials: 'same-origin',
    headers: new Headers(),
    ...overrides,
  };
}

function assetResponse(
  path = script,
  type = 'text/javascript',
  overrides = {},
) {
  const response = {
    url: new URL(path, origin).href,
    type: 'basic',
    status: 200,
    redirected: false,
    headers: new Headers({
      'Content-Type': type,
      'Cache-Control': 'public, max-age=0, must-revalidate',
    }),
    clone: () => ({ ...response }),
    ...overrides,
  };
  return response;
}

describe('generated service worker', () => {
  it('deduplicates and sorts exact public hashed names and uses deterministic bytes', () => {
    const source = renderServiceWorker(paths);
    expect(source).toBe(
      renderServiceWorker([
        ...paths.toReversed(),
        script,
        '/api/export-abcdef12.js',
        '/assets/old.js',
        '/assets/data-abcdef12.json',
        '/assets/hidden-abcdef12.html',
        '/assets/app-12345678.js?user=1',
      ]),
    );
    expect(source).toContain(`"${script}"`);
    expect(source).toContain(`"${font}"`);
    expect(source).not.toBe(
      renderServiceWorker([...paths, '/assets/lazy-aB98sV76.js']),
    );
  });

  it('leaves navigation, data, mutations, unknown paths and special requests to the browser', () => {
    const sw = worker();
    for (const request of [
      assetRequest(script, { mode: 'navigate' }),
      assetRequest(script, { destination: 'document' }),
      assetRequest(script, { destination: '' }),
      assetRequest(script, { method: 'POST' }),
      assetRequest(script, { method: 'HEAD' }),
      assetRequest(`${script}?generated=1`),
      assetRequest(`${script}?`),
      assetRequest('/api/events/id/lunch-menus/1/image', {
        destination: 'image',
      }),
      assetRequest('/api/notifications'),
      assetRequest('/sw.js'),
      assetRequest('/assets/index-ABcdEF00.js'),
      assetRequest('https://elsewhere.example' + script),
      assetRequest(script, { headers: new Headers({ Range: 'bytes=0-20' }) }),
      assetRequest(script, {
        headers: new Headers({ Authorization: 'Bearer fixture' }),
      }),
      assetRequest(script, { cache: 'no-store' }),
      assetRequest(script, { cache: 'no-cache' }),
      assetRequest(script, { cache: 'reload' }),
      assetRequest(script, {
        headers: new Headers({ 'Cache-Control': 'no-cache' }),
      }),
      assetRequest(script, { redirect: 'manual' }),
      assetRequest(script, { integrity: 'sha256-fixture' }),
      assetRequest(script, { mode: 'cors', credentials: 'include' }),
      assetRequest(style, { destination: 'script' }),
    ]) {
      expect(sw.emit('fetch', { request }).respondWith).not.toHaveBeenCalled();
    }
    expect(sw.open).not.toHaveBeenCalled();
    expect(sw.fetch).not.toHaveBeenCalled();
  });

  it('stores real matching static responses lazily and looks them up with credential-free URL keys', async () => {
    const sw = worker();
    expect(sw.open).not.toHaveBeenCalled();
    for (const [path, destination, mime] of [
      [script, 'script', 'text/javascript; charset=UTF-8'],
      [style, 'style', 'text/css'],
      [font, 'font', 'font/woff2'],
      [image, 'image', 'image/png'],
    ]) {
      const request = assetRequest(
        path,
        destination === 'image' || destination === 'style'
          ? { destination, mode: 'no-cors', credentials: 'include' }
          : { destination },
      );
      const response = assetResponse(path, mime);
      sw.fetch.mockResolvedValueOnce(response);
      const fetch = sw.emit('fetch', { request });
      expect(await fetch.respondWith.mock.calls[0][0]).toBe(response);
      await Promise.all(fetch.pending);
      expect(sw.open).toHaveBeenLastCalledWith(sw.cacheName);
      expect(sw.match).toHaveBeenLastCalledWith(request.url);
      expect(sw.fetch).toHaveBeenLastCalledWith(request);
      expect(sw.put).toHaveBeenLastCalledWith(request.url, response);
    }
    const cached = assetResponse();
    sw.match.mockResolvedValueOnce(cached);
    expect(
      await sw.emit('fetch', { request: assetRequest() }).respondWith.mock
        .calls[0][0],
    ).toBe(cached);
    expect(sw.fetch).toHaveBeenCalledTimes(paths.length);
  });

  it('preserves network responses and rejects partial, private, redirected and mismatched content', async () => {
    const sw = worker();
    const forbiddenHeaders: Record<string, string>[] = [
      {},
      { 'Cache-Control': 'max-age=0, must-revalidate' },
      { 'Cache-Control': 'extension="a,public,b"' },
      { 'Cache-Control': 'public="extension"' },
      { 'Cache-Control': 'PUBLIC, Private="x"' },
      { 'Cache-Control': 'public, no-store' },
      { 'Cache-Control': 'public, no-cache' },
      { 'Cache-Control': 'public', 'Content-Range': 'bytes 0-20/300' },
      { 'Cache-Control': 'public', Vary: 'Accept-Encoding, Cookie' },
      { 'Cache-Control': 'public', Vary: 'Authorization' },
      { 'Cache-Control': 'public', Vary: '*' },
    ];
    for (const response of [
      assetResponse(script, 'text/html'),
      assetResponse(script, 'application/json'),
      assetResponse(script, 'text/javascript', { status: 206 }),
      assetResponse(script, 'text/javascript', { status: 404 }),
      assetResponse(script, 'text/javascript', { redirected: true }),
      assetResponse('/other.js', 'text/javascript'),
      assetResponse(script, 'text/javascript', { type: 'opaque' }),
      ...forbiddenHeaders.map((headers) =>
        assetResponse(script, 'text/javascript', {
          headers: new Headers({
            'Content-Type': 'text/javascript',
            ...headers,
          }),
        }),
      ),
    ]) {
      sw.fetch.mockResolvedValueOnce(response);
      expect(
        await sw.emit('fetch', { request: assetRequest() }).respondWith.mock
          .calls[0][0],
      ).toBe(response);
    }
    expect(sw.put).not.toHaveBeenCalled();
  });

  it('returns good network bytes even if Cache Storage cannot read or write', async () => {
    const sw = worker();
    const response = assetResponse();
    sw.fetch.mockResolvedValue(response);
    sw.open.mockRejectedValueOnce(new Error('cache inaccessible'));
    sw.match.mockRejectedValueOnce(new Error('cache unavailable'));
    sw.put.mockRejectedValueOnce(new Error('quota exceeded'));
    for (let i = 0; i < 2; i++) {
      const fetch = sw.emit('fetch', { request: assetRequest() });
      expect(await fetch.respondWith.mock.calls[0][0]).toBe(response);
      await expect(Promise.all(fetch.pending)).resolves.toBeDefined();
    }
    expect(sw.put).toHaveBeenCalledOnce();
  });

  it('claims clients and removes owned old caches, with no automatic skipWaiting', async () => {
    const sw = worker();
    const old = 'musasabi-static-' + '0'.repeat(24);
    sw.keys.mockResolvedValueOnce([
      old,
      sw.cacheName,
      'other-cache',
      'musasabi-static-unrelated',
    ]);
    await Promise.all(sw.emit('install').pending);
    await Promise.all(sw.emit('message', { data: { type: 'other' } }).pending);
    await Promise.all(sw.emit('activate').pending);
    expect(sw.skipWaiting).not.toHaveBeenCalled();
    expect(sw.claim).toHaveBeenCalledOnce();
    expect(sw.remove).toHaveBeenCalledExactlyOnceWith(old);
    await Promise.all(
      sw.emit('message', { data: { type: 'apply-update' } }).pending,
    );
    expect(sw.skipWaiting).toHaveBeenCalledOnce();
  });
});
