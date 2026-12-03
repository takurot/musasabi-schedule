import { beforeEach, expect, it, vi } from 'vitest';
import type { WorkflowStep } from 'cloudflare:workers';
import {
  exportBackupStep,
  readCompletedBackup,
  verifyBackupSource,
} from '../../src/backup/d1-export';
import { runBackup, scheduleBackup } from '../../src/backup/workflow';

vi.mock('../../src/backup/d1-export', () => ({
  exportBackupStep: vi.fn(),
  readCompletedBackup: vi.fn(),
  verifyBackupSource: vi.fn(),
}));

const time = Date.parse('2026-12-01T18:00:00Z');
const fixture = {
  D1_ACCOUNT_ID: 'f'.repeat(32),
  D1_DATABASE_ID: 'eeeeeeee-eeee-4eee-aeee-eeeeeeeeeeee',
  D1_DATABASE_NAME: 'musasabi-synthetic-restore',
  D1_BACKUP_API_TOKEN: 'synthetic-token-for-backup-tests',
  BACKUP_BUCKET: {} as R2Bucket,
};
const scheduled = { cron: '0 18 * * *', scheduledTime: time };
const instanceId = 'd1-2026-12-02';
const key = 'd1/2026-12-02.sql';
const md5 = 'ab'.repeat(16);
const source = {
  accountId: fixture.D1_ACCOUNT_ID,
  databaseId: fixture.D1_DATABASE_ID,
  databaseName: fixture.D1_DATABASE_NAME,
  token: fixture.D1_BACKUP_API_TOKEN,
};

function steps() {
  const perform = vi.fn(
    async (_name: string, _config: unknown, fn: () => Promise<unknown>) => fn(),
  );
  const sleep = vi.fn(async () => {});
  return {
    perform,
    sleep,
    step: { do: perform, sleep } as unknown as WorkflowStep,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readCompletedBackup).mockResolvedValue(null);
});

it('starts one named private workflow per JST date and treats only this instance duplicate as success', async () => {
  const createBatch = vi
    .fn()
    .mockResolvedValue({ created: [{ id: instanceId }], errors: [] });
  const env = { ...fixture, BACKUP_WORKFLOW: { createBatch } };
  await scheduleBackup(scheduled, env);
  expect(createBatch).toHaveBeenCalledWith({
    instances: [{ id: instanceId, params: { scheduledTime: time } }],
  });
  await scheduleBackup({ ...scheduled, cron: '*/15 * * * *' }, env);
  expect(createBatch).toHaveBeenCalledTimes(1);
  createBatch.mockResolvedValue({
    created: [],
    errors: [{ index: 0, id: instanceId, code: 10405 }],
  });
  await expect(scheduleBackup(scheduled, env)).resolves.toBeUndefined();
  for (const errors of [
    [{ index: 0, id: instanceId, code: 10415 }],
    [{ index: 0, id: 'another-day', code: 10405 }],
    [],
  ]) {
    createBatch.mockResolvedValue({ created: [], errors });
    await expect(scheduleBackup(scheduled, env)).rejects.toThrow(
      'D1 backup workflow was not started',
    );
  }
});

it('checks an existing object before D1 export and validates configuration without naming the secret', async () => {
  const { step } = steps();
  vi.mocked(readCompletedBackup).mockResolvedValue({ size: 120, md5 });
  await expect(
    runBackup({ scheduledTime: time }, fixture, step, () => time),
  ).resolves.toEqual({ backupDay: '2026-12-02', size: 120, md5 });
  expect(readCompletedBackup).toHaveBeenCalledWith(
    fixture.BACKUP_BUCKET,
    key,
    source,
  );
  expect(verifyBackupSource).not.toHaveBeenCalled();
  expect(exportBackupStep).not.toHaveBeenCalled();
  await expect(
    runBackup(
      { scheduledTime: time },
      { ...fixture, D1_ACCOUNT_ID: '0'.repeat(32) },
      step,
      () => time,
    ),
  ).rejects.toThrow('Invalid D1 backup configuration');
});

it('starts once with no platform retries and carries only the bookmark when polling', async () => {
  const { perform, sleep, step } = steps();
  vi.mocked(exportBackupStep)
    .mockResolvedValueOnce({ state: 'waiting', bookmark: 'backup-point' })
    .mockResolvedValueOnce({ state: 'complete', size: 350, md5 });
  await expect(
    runBackup({ scheduledTime: time }, fixture, step, () => time + 10),
  ).resolves.toEqual({ backupDay: '2026-12-02', size: 350, md5 });
  expect(verifyBackupSource).toHaveBeenCalledOnce();
  expect(exportBackupStep).toHaveBeenNthCalledWith(
    1,
    source,
    fixture.BACKUP_BUCKET,
    key,
    time + 10,
  );
  expect(exportBackupStep).toHaveBeenNthCalledWith(
    2,
    source,
    fixture.BACKUP_BUCKET,
    key,
    time + 10,
    'backup-point',
  );
  expect(
    perform.mock.calls.find(
      ([stepName]) => stepName === 'Start the D1 export',
    )?.[1],
  ).toMatchObject({ retries: { limit: 0 } });
  expect(sleep).toHaveBeenCalledOnce();
});

it('never restarts an ambiguous POST and rejects a stale scheduled day and exhausted polling', async () => {
  const { step, sleep } = steps();
  vi.mocked(exportBackupStep).mockRejectedValueOnce(
    new Error('D1 export request failed'),
  );
  await expect(
    runBackup({ scheduledTime: time }, fixture, step, () => time),
  ).rejects.toThrow('D1 export request failed');
  expect(exportBackupStep).toHaveBeenCalledOnce();
  await expect(
    runBackup({ scheduledTime: time }, fixture, step, () => time + 86_400_000),
  ).rejects.toThrow('D1 backup schedule is stale');
  expect(exportBackupStep).toHaveBeenCalledOnce();
  vi.mocked(exportBackupStep).mockResolvedValue({
    state: 'waiting',
    bookmark: 'unchanged-point',
  });
  await expect(
    runBackup({ scheduledTime: time }, fixture, step, () => time),
  ).rejects.toThrow('D1 backup polling timed out');
  expect(sleep).toHaveBeenCalledTimes(32);
});
