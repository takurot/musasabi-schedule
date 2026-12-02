import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  exportBackupStep,
  readCompletedBackup,
  verifyBackupSource,
  type BackupSource,
} from '../../src/backup/d1-export';

const source: BackupSource = {
  accountId: '1'.repeat(32),
  databaseId: '11111111-1111-4111-8111-111111111111',
  databaseName: 'musasabi-fixture',
  token: 'fixture-d1-secret',
};
const startTime = Date.parse('2026-12-01T18:00:00.000Z');
const key = 'd1/2026-12-02.sql';
const bookmark = '00000001-00000002-00004e2f-0a83ea2fceebc654de0640c422be4653';
const alternateBookmark =
  '00000002-00000002-00004e2f-0a83ea2fceebc654de0640c422be4653';
const sql = 'SELECT 1;\n';
const bytes = new TextEncoder().encode(sql);
const md5 = createHash('md5').update(bytes).digest('hex');
const checksum = Uint8Array.from(Buffer.from(md5, 'hex')).buffer;
const signedUrl =
  'https://fixture.r2.cloudflarestorage.com/dump.sql?X-Amz-Signature=fixture-r2-secret';
const object = {
  key,
  size: bytes.length,
  version: 'fixture-version',
  customMetadata: {
    sourceDatabaseId: source.databaseId,
    sourceAccountId: source.accountId,
    sourceDatabaseName: source.databaseName,
    snapshotStartedAt: new Date(startTime).toISOString(),
    sqlBytes: String(bytes.length),
  },
  httpMetadata: { contentType: 'application/sql' },
  checksums: { md5: checksum },
};
const endpoint = `https://api.cloudflare.com/client/v4/accounts/${source.accountId}/d1/database/${source.databaseId}`;
const data = (result: unknown) => Response.json({ success: true, result });
const complete = (url = signedUrl) =>
  data({
    success: true,
    type: 'export',
    status: 'complete',
    at_bookmark: bookmark,
    result: { signed_url: url },
  });
const download = (
  body: BodyInit | null = bytes,
  length = String(bytes.length),
  extra: HeadersInit = {},
) => new Response(body, { headers: { 'Content-Length': length, ...extra } });

type Fetcher = NonNullable<Parameters<typeof exportBackupStep>[5]>;
const transport = (...values: Response[]) =>
  vi.fn<Fetcher>().mockImplementation(async () => {
    const value = values.shift();
    if (!value) throw new Error('fixture unexpected network call');
    return value;
  });

type FixtureObject = Omit<typeof object, 'checksums'> & {
  checksums?: { md5?: unknown };
};

function r2(initial: FixtureObject | null = null) {
  let stored = initial;
  const put = vi.fn(
    async (key: string, body: ReadableStream, options: R2PutOptions) => {
      const contents = new Uint8Array(await new Response(body).arrayBuffer());
      stored = {
        key,
        size: contents.length,
        version: object.version,
        customMetadata: options.customMetadata as typeof object.customMetadata,
        httpMetadata: options.httpMetadata as typeof object.httpMetadata,
        checksums: object.checksums,
      };
      expect(contents).toEqual(bytes);
      return stored;
    },
  );
  const head = vi.fn(async () => stored);
  return { bucket: { put, head } as unknown as R2Bucket, put, head };
}

beforeEach(() => {
  vi.stubGlobal(
    'FixedLengthStream',
    class {
      readonly readable: ReadableStream;
      readonly writable: WritableStream;
      constructor(size: number) {
        let seen = 0;
        const stream = new TransformStream({
          transform(chunk: Uint8Array, controller) {
            seen += chunk.byteLength;
            if (seen > size) throw new Error('fixture long stream');
            controller.enqueue(chunk);
          },
          flush() {
            if (seen !== size) throw new Error('fixture short stream');
          },
        });
        this.readable = stream.readable;
        this.writable = stream.writable;
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

it('verifies only the exact account-scoped D1 UUID and name with credentials', async () => {
  const fetcher = transport(
    data({ uuid: source.databaseId, name: source.databaseName }),
  );
  await expect(verifyBackupSource(source, fetcher)).resolves.toBeUndefined();
  expect(fetcher).toHaveBeenCalledWith(
    endpoint,
    expect.objectContaining({ redirect: 'manual' }),
  );
  expect(
    new Headers(fetcher.mock.calls[0][1]?.headers).get('Authorization'),
  ).toBe('Bearer ' + source.token);
  const wrong = transport(
    data({ uuid: source.databaseId, name: 'wrong-database' }),
  );
  await expect(verifyBackupSource(source, wrong)).rejects.toThrow('identity');
  const redirected = transport(
    new Response(null, {
      status: 302,
      headers: { Location: 'https://must-not-fetch.invalid/' },
    }),
  );
  await expect(verifyBackupSource(source, redirected)).rejects.toThrow(
    'HTTP 302',
  );
  expect(redirected).toHaveBeenCalledOnce();
});

it('starts and polls the documented D1 contract with one unchanged bookmark', async () => {
  const { bucket, put } = r2();
  const fetcher = transport(
    data({
      success: true,
      type: 'export',
      status: 'active',
      at_bookmark: bookmark,
      messages: [],
    }),
    data({ success: true, at_bookmark: bookmark }),
    data({ success: true, status: 'active', at_bookmark: alternateBookmark }),
  );
  await expect(
    exportBackupStep(source, bucket, key, startTime, undefined, fetcher),
  ).resolves.toEqual({ state: 'waiting', bookmark });
  await expect(
    exportBackupStep(source, bucket, key, startTime, bookmark, fetcher),
  ).resolves.toEqual({ state: 'waiting', bookmark });
  await expect(
    exportBackupStep(source, bucket, key, startTime, bookmark, fetcher),
  ).rejects.toThrow('bookmark');
  expect(fetcher.mock.calls).toHaveLength(3);
  for (const [url, init] of fetcher.mock.calls) {
    expect(url).toBe(endpoint + '/export');
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      'Bearer ' + source.token,
    );
  }
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
    output_format: 'polling',
    dump_options: { compatibility: 'd1' },
  });
  expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
    output_format: 'polling',
    dump_options: { compatibility: 'd1' },
    current_bookmark: bookmark,
  });
  expect(put).not.toHaveBeenCalled();
});

it('streams a completed nested export to private conditional R2 and confirms exact readback', async () => {
  const { bucket, head, put } = r2();
  const fetcher = transport(complete(), download());
  await expect(
    exportBackupStep(source, bucket, key, startTime, bookmark, fetcher),
  ).resolves.toEqual({ state: 'complete', size: bytes.length, md5 });
  expect(fetcher.mock.calls[1][0].toString()).toBe(signedUrl);
  expect(fetcher.mock.calls[1][1]).toMatchObject({
    method: 'GET',
    redirect: 'manual',
  });
  const headers = new Headers(fetcher.mock.calls[1][1]?.headers);
  expect(headers.get('Authorization')).toBeNull();
  expect(headers.get('Accept-Encoding')).toBe('identity');
  expect(put).toHaveBeenCalledWith(
    key,
    expect.any(ReadableStream),
    expect.objectContaining({
      customMetadata: object.customMetadata,
      httpMetadata: object.httpMetadata,
    }),
  );
  expect(
    new Headers(put.mock.calls[0][2].onlyIf as Headers).get('If-None-Match'),
  ).toBe('*');
  expect(head).toHaveBeenCalledWith(key);
});

it('rejects terminal, malformed, or untrusted responses with no payload or credential leakage', async () => {
  const { bucket, put } = r2();
  for (const reply of [
    data({ success: false, status: 'error', error: source.token }),
    data({ success: true, status: 'complete', signed_url: signedUrl }),
    data({ success: true, at_bookmark: signedUrl }),
    data({ success: true, status: 'pending', at_bookmark: bookmark }),
    data({ success: true, status: 'active' }),
    data({
      success: true,
      status: 'active',
      at_bookmark: bookmark,
      result: { signed_url: signedUrl },
    }),
    complete(
      'https://fixture.r2.cloudflarestorage.com.evil.test/dump.sql?q=private',
    ),
    complete(
      'https://user:password@fixture.r2.cloudflarestorage.com/dump.sql?q=private',
    ),
    complete('https://fixture.r2.cloudflarestorage.com:81/dump.sql?q=private'),
    complete('http://fixture.r2.cloudflarestorage.com/dump.sql?q=private'),
  ]) {
    const fetcher = transport(reply);
    const error = await exportBackupStep(
      source,
      bucket,
      key,
      startTime,
      undefined,
      fetcher,
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toMatch(
      /fixture-d1-secret|fixture-r2-secret|private|password/,
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  }
  const transportError = vi
    .fn<Fetcher>()
    .mockRejectedValue(new Error(signedUrl));
  await expect(
    exportBackupStep(source, bucket, key, startTime, undefined, transportError),
  ).rejects.not.toThrow('fixture-r2-secret');
  expect(put).not.toHaveBeenCalled();
});

it('never commits an unknown, oversize, encoded, redirected or truncated download', async () => {
  for (const reply of [
    new Response(bytes),
    download(bytes, '0'),
    download(bytes, '01'),
    download(bytes, String(5 * 1024 ** 3)),
    download(bytes, String(bytes.length), { 'Content-Encoding': 'gzip' }),
    new Response(null, {
      status: 302,
      headers: { Location: 'https://evil.test/' },
    }),
    download(bytes, String(bytes.length + 1)),
    download(bytes, String(bytes.length - 1)),
  ]) {
    const { bucket } = r2();
    await expect(
      exportBackupStep(
        source,
        bucket,
        key,
        startTime,
        bookmark,
        transport(complete(), reply),
      ),
    ).rejects.toThrow();
    await expect(readCompletedBackup(bucket, key, source)).resolves.toBeNull();
  }
});

it('accepts matching pre-existing archives but refuses damaged readback', async () => {
  await expect(
    readCompletedBackup(r2(object).bucket, key, source),
  ).resolves.toEqual({ size: bytes.length, md5 });
  for (const existing of [
    { ...object, size: object.size + 1 },
    { ...object, checksums: undefined },
    { ...object, checksums: {} },
    { ...object, checksums: { md5 } },
    { ...object, checksums: { md5: new ArrayBuffer(15) } },
    {
      ...object,
      customMetadata: {
        ...object.customMetadata,
        sourceDatabaseId: 'different',
      },
    },
    {
      ...object,
      customMetadata: {
        ...object.customMetadata,
        snapshotStartedAt: '2026-12-01T14:59:59.999Z',
      },
    },
  ]) {
    await expect(
      readCompletedBackup(r2(existing).bucket, key, source),
    ).rejects.toThrow('readback');
  }
  const { bucket, head, put } = r2();
  head.mockResolvedValue(null);
  await expect(
    exportBackupStep(
      source,
      bucket,
      key,
      startTime,
      bookmark,
      transport(complete(), download()),
    ),
  ).rejects.toThrow('readback');
  expect(put).toHaveBeenCalledOnce();
});

it('rejects a missing or different MD5 across PUT and HEAD for the same object version', async () => {
  for (const checksum of [undefined, new ArrayBuffer(16)]) {
    const { bucket, head } = r2();
    head
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ ...object, checksums: { md5: checksum } });
    await expect(
      exportBackupStep(
        source,
        bucket,
        key,
        startTime,
        bookmark,
        transport(complete(), download()),
      ),
    ).rejects.toThrow('readback');
  }
});

it('handles an early conditional writer conflict without replacing the winning snapshot', async () => {
  const earlier = {
    ...object,
    customMetadata: {
      ...object.customMetadata,
      snapshotStartedAt: new Date(startTime - 1).toISOString(),
    },
  };
  const { bucket, head, put } = r2();
  put.mockImplementation(async () => null as never);
  head.mockResolvedValueOnce(null).mockResolvedValue(earlier);
  await expect(
    exportBackupStep(
      source,
      bucket,
      key,
      startTime,
      bookmark,
      transport(complete(), download()),
    ),
  ).resolves.toEqual({ state: 'complete', size: bytes.length, md5 });
  expect(put).toHaveBeenCalledOnce();
});
