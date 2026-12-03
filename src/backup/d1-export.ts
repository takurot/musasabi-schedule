export type BackupSource = {
  accountId: string;
  databaseId: string;
  databaseName: string;
  token: string;
};

type Archive = { size: number; md5: string };
type ExportStep =
  { state: 'waiting'; bookmark: string } | ({ state: 'complete' } & Archive);

const bookmarkFormat = /^(?:[a-f0-9]{8}-){3}[a-f0-9]{32}$/;
const archiveKeyFormat = /^d1\/\d{4}-\d{2}-\d{2}\.sql$/;
const sqlContentType = 'application/sql';
const maxArchiveBytes = 5 * 1024 ** 3 - 5 * 1024 ** 2;
const jstOffsetMs = 9 * 60 * 60 * 1000;
const apiTimeoutMs = 15_000;
const downloadTimeoutMs = 5 * 60 * 1000;

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const validBookmark = (value: unknown): value is string =>
  typeof value === 'string' && bookmarkFormat.test(value);

const validSize = (size: number) =>
  Number.isSafeInteger(size) && size > 0 && size <= maxArchiveBytes;

function archiveMd5(object: R2Object) {
  const checksum = object.checksums?.md5;
  if (!(checksum instanceof ArrayBuffer) || checksum.byteLength !== 16)
    return null;
  return Array.from(new Uint8Array(checksum), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

function belongsToDay(key: string, ms: number) {
  const jstDate = new Date(ms + jstOffsetMs);
  return (
    Number.isSafeInteger(ms) &&
    ms > 0 &&
    Number.isFinite(jstDate.getTime()) &&
    key === `d1/${jstDate.toISOString().slice(0, 10)}.sql`
  );
}

function databaseUrl(source: BackupSource) {
  if (
    !/^[a-f0-9]{32}$/.test(source.accountId) ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(source.databaseId) ||
    !/^[a-z0-9][a-z0-9_-]{0,127}$/.test(source.databaseName) ||
    !source.token ||
    /\s/.test(source.token)
  )
    throw new Error('Invalid D1 backup source');
  return `https://api.cloudflare.com/client/v4/accounts/${source.accountId}/d1/database/${source.databaseId}`;
}

async function d1Result(
  source: BackupSource,
  fetcher: typeof fetch,
  body?: string,
) {
  const endpoint = databaseUrl(source) + (body === undefined ? '' : '/export');
  const headers = new Headers({ Authorization: `Bearer ${source.token}` });
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetcher(endpoint, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body,
      // The fixed Workerd compatibility date supports manual redirect handling.
      redirect: 'manual',
      signal: AbortSignal.timeout(apiTimeoutMs),
    });
  } catch {
    throw new Error('D1 backup API request failed');
  }
  if (response.status !== 200 || response.redirected) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`D1 backup API HTTP ${response.status}`);
  }

  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new Error('Invalid D1 backup API response');
  }
  const envelope = record(value);
  const result = record(envelope?.result);
  if (envelope?.success !== true || !result)
    throw new Error('Invalid D1 backup API response');
  return result;
}

export async function verifyBackupSource(
  source: BackupSource,
  fetcher = fetch,
) {
  const result = await d1Result(source, fetcher);
  if (result.uuid !== source.databaseId || result.name !== source.databaseName)
    throw new Error('D1 backup source identity did not match');
}

async function confirmedObject(
  bucket: R2Bucket,
  key: string,
  source: BackupSource,
) {
  if (!archiveKeyFormat.test(key))
    throw new Error('Invalid D1 backup archive key');
  let stored: R2Object | null;
  try {
    stored = await bucket.head(key);
  } catch {
    throw new Error('Backup archive readback failed');
  }
  if (!stored) return null;

  const metadata = stored.customMetadata;
  const timestamp = metadata?.snapshotStartedAt;
  const startedAt = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
  const md5 = archiveMd5(stored);
  if (
    stored.key !== key ||
    !validSize(stored.size) ||
    !md5 ||
    !belongsToDay(key, startedAt) ||
    timestamp !== new Date(startedAt).toISOString() ||
    metadata?.sourceAccountId !== source.accountId ||
    metadata?.sourceDatabaseId !== source.databaseId ||
    metadata?.sourceDatabaseName !== source.databaseName ||
    metadata?.sqlBytes !== String(stored.size) ||
    stored.httpMetadata?.contentType !== sqlContentType
  )
    throw new Error('Backup archive readback did not match');
  return {
    archive: { size: stored.size, md5 },
    version: stored.version,
    snapshotStartedAt: timestamp,
  };
}

export async function readCompletedBackup(
  bucket: R2Bucket,
  key: string,
  source: BackupSource,
) {
  const stored = await confirmedObject(bucket, key, source);
  return stored?.archive ?? null;
}

function exportUrl(value: unknown) {
  let url: URL | null = null;
  if (typeof value === 'string') {
    try {
      url = new URL(value);
    } catch {
      // Report a bounded diagnostic without echoing the URL.
    }
  }
  if (
    !url ||
    url.protocol !== 'https:' ||
    !url.hostname.endsWith('.r2.cloudflarestorage.com') ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !url.search ||
    url.pathname === '/'
  )
    throw new Error('Invalid D1 backup download URL');
  return url.href;
}

async function downloadArchive(url: string, fetcher: typeof fetch) {
  let response: Response;
  try {
    response = await fetcher(url, {
      method: 'GET',
      headers: { 'Accept-Encoding': 'identity' },
      redirect: 'manual',
      signal: AbortSignal.timeout(downloadTimeoutMs),
    });
  } catch {
    throw new Error('D1 backup download failed');
  }
  const declared = response.headers.get('Content-Length');
  const encoding = response.headers.get('Content-Encoding');
  const size = declared && /^[1-9]\d*$/.test(declared) ? Number(declared) : NaN;
  if (
    response.status !== 200 ||
    response.redirected ||
    !response.body ||
    (encoding !== null && encoding.toLowerCase() !== 'identity') ||
    !validSize(size)
  ) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error('D1 backup download length or response invalid');
  }
  return { body: response.body, size };
}

async function storeArchive(
  source: BackupSource,
  bucket: R2Bucket,
  key: string,
  startedAt: number,
  { body, size }: Awaited<ReturnType<typeof downloadArchive>>,
) {
  const stream = new FixedLengthStream(size);
  const abort = new AbortController();
  const transferred = body
    .pipeTo(stream.writable, { signal: abort.signal })
    .then(
      () => true,
      () => false,
    );
  const stopTransfer = () => {
    abort.abort();
    if (!stream.readable.locked)
      void stream.readable.cancel().catch(() => undefined);
  };
  const snapshotStartedAt = new Date(startedAt).toISOString();
  let uploaded: R2Object | null;
  try {
    uploaded = await bucket.put(key, stream.readable, {
      onlyIf: new Headers({ 'If-None-Match': '*' }),
      httpMetadata: { contentType: sqlContentType },
      customMetadata: {
        sourceAccountId: source.accountId,
        sourceDatabaseId: source.databaseId,
        sourceDatabaseName: source.databaseName,
        snapshotStartedAt,
        sqlBytes: String(size),
      },
    });
  } catch {
    stopTransfer();
    throw new Error('Backup archive upload failed');
  }
  if (!uploaded) {
    stopTransfer();
    const winner = await confirmedObject(bucket, key, source);
    if (!winner) throw new Error('Backup archive readback missing');
    return winner.archive;
  }

  if (!(await transferred) || uploaded.size !== size)
    throw new Error('Backup archive upload length did not match');
  const md5 = archiveMd5(uploaded);
  const stored = await confirmedObject(bucket, key, source);
  if (
    !md5 ||
    !stored ||
    stored.version !== uploaded.version ||
    stored.archive.size !== size ||
    stored.archive.md5 !== md5 ||
    stored.snapshotStartedAt !== snapshotStartedAt
  )
    throw new Error('Backup archive readback did not match');
  return stored.archive;
}

export async function exportBackupStep(
  source: BackupSource,
  bucket: R2Bucket,
  key: string,
  startedAt: number,
  bookmark?: string,
  fetcher = fetch,
): Promise<ExportStep> {
  if (!archiveKeyFormat.test(key) || !belongsToDay(key, startedAt))
    throw new Error('Invalid D1 backup date');
  if (bookmark !== undefined && !validBookmark(bookmark))
    throw new Error('Invalid D1 backup bookmark');
  const result = await d1Result(
    source,
    fetcher,
    JSON.stringify({
      output_format: 'polling',
      dump_options: { compatibility: 'd1' },
      current_bookmark: bookmark,
    }),
  );
  if (
    result.status === 'error' ||
    (result.success !== undefined && result.success !== true)
  )
    throw new Error('D1 backup export failed');
  if (result.type !== undefined && result.type !== 'export')
    throw new Error('Invalid D1 backup export type');
  const current = result.at_bookmark;
  if (
    current !== undefined &&
    (!validBookmark(current) || (bookmark && current !== bookmark))
  )
    throw new Error('Invalid D1 backup bookmark');
  if (
    (result.status === undefined || result.status === 'active') &&
    result.result === undefined &&
    validBookmark(current)
  )
    return { state: 'waiting', bookmark: current };
  if (result.status !== 'complete')
    throw new Error('Invalid D1 backup export state');
  const url = exportUrl(record(result.result)?.signed_url);
  const earlier = await confirmedObject(bucket, key, source);
  if (earlier) return { state: 'complete', ...earlier.archive };

  const download = await downloadArchive(url, fetcher);
  return {
    state: 'complete',
    ...(await storeArchive(source, bucket, key, startedAt, download)),
  };
}
