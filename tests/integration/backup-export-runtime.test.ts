import { expect, it, vi } from 'vitest';
import {
  exportBackupStep,
  verifyBackupSource,
  type BackupSource,
} from '../../src/backup/d1-export';

const source: BackupSource = {
  accountId: '1'.repeat(32),
  databaseId: '11111111-1111-4111-8111-111111111111',
  databaseName: 'musasabi-fixture',
  token: 'fake-backup-token',
};
const database = `https://api.cloudflare.com/client/v4/accounts/${source.accountId}/d1/database/${source.databaseId}`;

it('uses a fetch mode supported by the fixed Workerd compatibility date', async () => {
  const fixture = encodeURIComponent(
    JSON.stringify({
      success: true,
      result: { uuid: source.databaseId, name: source.databaseName },
    }),
  );
  const transport: typeof fetch = (url, init) => {
    expect(url).toBe(database);
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      `Bearer ${source.token}`,
    );
    // The real Worker fetch parses the production options without any outbound network.
    return fetch(`data:application/json,${fixture}`, init);
  };
  await expect(verifyBackupSource(source, transport)).resolves.toBeUndefined();
});

it('reaches the non-following signed-download status check in Workerd', async () => {
  const signedUrl =
    'https://fixture.r2.cloudflarestorage.com/fixture.sql?X-Amz-Signature=fixture';
  const transport: typeof fetch = async (url, init) => {
    if (url === `${database}/export`)
      return Response.json({
        success: true,
        result: { status: 'complete', result: { signed_url: signedUrl } },
      });
    expect(String(url)).toBe(signedUrl);
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
    await (await fetch('data:text/plain,fixture', init)).text();
    return Response.redirect('https://must-not-fetch.invalid/', 302);
  };
  const put = vi.fn<R2Bucket['put']>();
  const bucket = { head: async () => null, put } as unknown as R2Bucket;
  await expect(
    exportBackupStep(
      source,
      bucket,
      'd1/2026-12-02.sql',
      Date.parse('2026-12-01T18:00:00Z'),
      undefined,
      transport,
    ),
  ).rejects.toThrow('download length or response invalid');
  expect(put).not.toHaveBeenCalled();
});
