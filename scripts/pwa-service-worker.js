const scope = /** @type {ServiceWorkerGlobalScope} */ (
  /** @type {unknown} */ (self)
);

/** @type {Partial<Record<string, [RequestDestination, ...string[]]>>} */
const formats = {
  js: [
    'script',
    'text/javascript',
    'application/javascript',
    'application/x-javascript',
  ],
  mjs: [
    'script',
    'text/javascript',
    'application/javascript',
    'application/x-javascript',
  ],
  css: ['style', 'text/css'],
  woff: ['font', 'font/woff', 'application/font-woff'],
  woff2: ['font', 'font/woff2', 'application/font-woff2'],
  ttf: ['font', 'font/ttf', 'application/x-font-ttf'],
  otf: ['font', 'font/otf', 'application/x-font-opentype'],
  png: ['image', 'image/png'],
  jpg: ['image', 'image/jpeg'],
  jpeg: ['image', 'image/jpeg'],
  gif: ['image', 'image/gif'],
  webp: ['image', 'image/webp'],
  avif: ['image', 'image/avif'],
  svg: ['image', 'image/svg+xml'],
  ico: ['image', 'image/x-icon', 'image/vnd.microsoft.icon'],
};

/** @param {Headers} headers */
const cacheControlBlocksStorage = (headers) =>
  /(?:^|,)\s*(?:private|no-cache|no-store)\s*(?:=|,|$)/i.test(
    headers.get('Cache-Control') ?? '',
  );

/** @param {Headers} headers */
function explicitlyPublic(headers) {
  // Commas inside quoted extension values do not separate directives.
  const directives = (headers.get('Cache-Control') ?? '').replace(
    /"(?:[^"\\]|\\.)*"/g,
    '=',
  );
  return (
    !directives.includes('"') && /(?:^|,)\s*public\s*(?:,|$)/i.test(directives)
  );
}

/** @param {Request} request */
function requestFormat(request) {
  const url = new URL(request.url);
  if (
    request.method !== 'GET' ||
    request.mode === 'navigate' ||
    request.redirect !== 'follow' ||
    request.integrity ||
    (request.credentials === 'include' && request.mode !== 'no-cors') ||
    ['no-store', 'no-cache', 'reload', 'only-if-cached'].includes(
      request.cache,
    ) ||
    request.headers.has('Authorization') ||
    request.headers.has('Range') ||
    cacheControlBlocksStorage(request.headers) ||
    url.origin !== scope.location.origin ||
    url.href !== `${url.origin}${url.pathname}` ||
    !ASSET_PATHS.has(url.pathname)
  )
    return;

  const extension = url.pathname.slice(url.pathname.lastIndexOf('.') + 1);
  const format = formats[extension];
  if (!format) return;
  const [destination, ...types] = format;
  if (request.destination === destination) return types;
}

/**
 * @param {Response} response
 * @param {string} url
 * @param {string[]} types
 */
function cacheable(response, url, types) {
  const contentType = response.headers
    .get('Content-Type')
    ?.split(';')[0]
    .trim()
    .toLowerCase();
  const vary = response.headers.get('Vary')?.toLowerCase().split(',') ?? [];
  return (
    response.type === 'basic' &&
    response.status === 200 &&
    !response.redirected &&
    response.url === url &&
    !response.headers.has('Content-Range') &&
    explicitlyPublic(response.headers) &&
    !cacheControlBlocksStorage(response.headers) &&
    vary.every((field) => field.trim() === 'accept-encoding') &&
    contentType !== undefined &&
    types.includes(contentType)
  );
}

/**
 * @param {FetchEvent} event
 * @param {string[]} types
 */
async function serveAsset(event, types) {
  const { request } = event;
  // Use only the public URL as the key; never persist the caller's request headers.
  const key = request.url;
  let cache;
  try {
    cache = await caches.open(CACHE_NAME);
    const stored = await cache.match(key);
    if (stored && cacheable(stored, key, types)) return stored;
  } catch {
    // A disabled or unavailable cache must not interrupt loading the asset.
  }
  const response = await fetch(request);
  if (cache && cacheable(response, key, types)) {
    event.waitUntil(cache.put(key, response.clone()).catch(() => {}));
  }
  return response;
}

scope.addEventListener('fetch', (event) => {
  const types = requestFormat(event.request);
  if (types) event.respondWith(serveAsset(event, types));
});

scope.addEventListener('message', (event) => {
  if (event.data?.type === 'apply-update') event.waitUntil(scope.skipWaiting());
});

scope.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const obsolete = (await caches.keys()).filter(
          (key) =>
            key !== CACHE_NAME && /^musasabi-static-[a-f0-9]{24}$/.test(key),
        );
        await Promise.all(obsolete.map((key) => caches.delete(key)));
      } catch {
        // Claim clients even when the browser refuses cache operations.
      }
      await scope.clients.claim();
    })(),
  );
});
