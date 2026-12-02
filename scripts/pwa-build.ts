import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

const hashedAsset =
  /^\/assets\/[\w.-]+-[\w-]{8}\.(?:js|mjs|css|woff2?|ttf|otf|png|jpe?g|gif|webp|avif|svg|ico)$/;

export function renderServiceWorker(assetPaths: readonly string[]): string {
  const template = readFileSync(
    new URL('./pwa-service-worker.js', import.meta.url),
    'utf8',
  );
  const inventory = JSON.stringify(
    [...new Set(assetPaths.filter((path) => hashedAsset.test(path)))].sort(),
  );
  const revision = createHash('sha256')
    .update(template)
    .update('\0')
    .update(inventory)
    .digest('hex')
    .slice(0, 24);
  return `const CACHE_NAME = "musasabi-static-${revision}";\nconst ASSET_PATHS = new Set(${inventory});\n${template}`;
}

export function staticServiceWorker(): Plugin {
  return {
    name: 'musasabi-static-service-worker',
    apply: 'build',
    applyToEnvironment: (environment) => environment.name === 'client',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: renderServiceWorker(
            Object.keys(bundle).map((file) => `/${file}`),
          ),
        });
      },
    },
  };
}
