import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const staging = new RegExp(
  `^https://musasabi-v020-staging\\.${label}\\.workers\\.dev$`,
);
const access = new RegExp(`^${label}\\.cloudflareaccess\\.com$`);
const assetPath = /^\/assets\/[A-Za-z0-9_-]+\.(?:js|css)$/;
const pages = ['/login', '/reports'];
const api = '/api/me';
const rounds = 3;
const userAgent = 'musasabi-staging-https-check/1.0';

class CheckError extends Error {}

function assetReferences(html) {
  const paths = new Set();
  for (const [, tag, markup] of html.matchAll(/<(script|link)\b([^>]*)>/gi)) {
    const attrs = new Map(
      [
        ...markup.matchAll(
          /\s([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
        ),
      ].map(([, key, double, single, bare]) => [
        key.toLowerCase(),
        double ?? single ?? bare,
      ]),
    );
    const script = tag.toLowerCase() === 'script';
    const path = attrs.get(script ? 'src' : 'href');
    if (path === undefined) continue;
    if (
      !script &&
      !/^(?:stylesheet|modulepreload)$/i.test(attrs.get('rel') ?? '') &&
      !/\.(?:js|css)(?:[?#]|$)/i.test(path)
    )
      continue;
    if (!assetPath.test(path) || path !== path.trim())
      throw new Error('Invalid asset reference.');
    paths.add(path);
  }
  return [...paths].sort();
}

function artifactAssets(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory))
    throw new CheckError('Use an absolute artifact directory.');
  try {
    const root = realpathSync(directory);
    function file(name) {
      const path = join(root, name);
      if (realpathSync(path) !== path || !statSync(path).isFile())
        throw new Error('Invalid artifact file.');
      return readFileSync(path);
    }
    const references = assetReferences(file('index.html').toString('utf8'));
    if (!references.some((path) => path.endsWith('.js')))
      throw new Error('Missing JavaScript asset.');
    return new Map(
      references.map((path) => [
        path,
        createHash('sha256')
          .update(file(path.slice(1)))
          .digest('hex'),
      ]),
    );
  } catch {
    throw new CheckError(
      'Cannot read the reviewed artifact directory and its assets.',
    );
  }
}

function mime(response) {
  return (response.headers.get('content-type') ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

function noStore(response) {
  const directives = (response.headers.get('cache-control') ?? '')
    .toLowerCase()
    .split(',')
    .map((part) => part.trim());
  return directives.includes('private') && directives.includes('no-store');
}

function accessDenied(response) {
  if (![301, 302, 303, 307, 308].includes(response.status)) return false;
  try {
    const location = new URL(response.headers.get('location'));
    return (
      location.protocol === 'https:' &&
      !location.username &&
      !location.password &&
      !location.port &&
      access.test(location.hostname) &&
      /^\/cdn-cgi\/access\/login(?:\/|$)/.test(location.pathname)
    );
  } catch {
    return false;
  }
}

async function authorizedMatch(response, path, assets) {
  if (path === api) {
    if (
      response.status !== 401 ||
      mime(response) !== 'application/json' ||
      !noStore(response)
    )
      return false;
    const body = await response.json();
    return (
      body?.success === false &&
      body.data === null &&
      body.error?.code === 'UNAUTHORIZED'
    );
  }

  if (response.status !== 200) return false;
  if (pages.includes(path)) {
    if (
      mime(response) !== 'text/html' ||
      !noStore(response) ||
      !/(?:^|;)\s*default-src\s+'self'\s*(?:;|$)/.test(
        response.headers.get('content-security-policy') ?? '',
      )
    )
      return false;
    const references = assetReferences(await response.text());
    return (
      references.length === assets.size &&
      references.every((reference) => assets.has(reference))
    );
  }

  const types = path.endsWith('.css')
    ? ['text/css']
    : ['application/javascript', 'text/javascript'];
  if (!types.includes(mime(response)) || !response.body) return false;
  const digest = createHash('sha256');
  for await (const chunk of response.body) digest.update(chunk);
  return digest.digest('hex') === assets.get(path);
}

export async function verifyStaging(origin, directory, env, fetcher = fetch) {
  if (
    typeof origin !== 'string' ||
    !staging.test(origin) ||
    origin !== new URL(origin).origin
  )
    throw new CheckError('Specify the canonical staging HTTPS origin.');
  if (origin !== env.CF_ACCESS_EXPECTED_ORIGIN)
    throw new CheckError(
      'The trusted staging HTTPS origin must match the target.',
    );
  const clientId = env.CF_ACCESS_CLIENT_ID;
  const clientSecret = env.CF_ACCESS_CLIENT_SECRET;
  if (
    ![clientId, clientSecret].every(
      (value) =>
        typeof value === 'string' && value.length > 0 && !/[^!-~]/.test(value),
    )
  )
    throw new CheckError(
      'Valid Cloudflare Service Auth credentials are required.',
    );

  const assets = artifactAssets(directory);
  const credentials = {
    'CF-Access-Client-Id': clientId,
    'CF-Access-Client-Secret': clientSecret,
  };
  for (let round = 1; round <= rounds; round++) {
    for (const path of [...pages, api, ...assets.keys()]) {
      for (const phase of ['anonymous', 'authorized']) {
        const label = `Round ${round} ${phase} ${path}`;
        let response;
        try {
          response = await fetcher(new URL(path, origin), {
            method: 'GET',
            headers: {
              'User-Agent': userAgent,
              ...(phase === 'authorized' ? credentials : {}),
            },
            redirect: 'manual',
            signal: AbortSignal.timeout(10000),
          });
        } catch {
          throw new CheckError(`${label} request failed.`);
        }
        let expected = false;
        try {
          expected =
            phase === 'anonymous'
              ? accessDenied(response)
              : await authorizedMatch(response, path, assets);
        } catch {
          // Malformed bodies and transfer errors cannot satisfy the check.
        } finally {
          if (response.body && !response.bodyUsed)
            await response.body.cancel().catch(() => {});
        }
        if (!expected)
          throw new CheckError(
            `${label} received unexpected HTTP ${response.status}.`,
          );
      }
    }
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2)
      throw new CheckError(
        'Specify the staging origin and reviewed client artifact directory.',
      );
    await verifyStaging(args[0], args[1], process.env);
    console.log('Staging HTTPS checks passed in all three rounds.');
  } catch (error) {
    console.error(
      error instanceof CheckError
        ? error.message
        : 'Staging HTTPS check failed.',
    );
    process.exitCode = 1;
  }
}
