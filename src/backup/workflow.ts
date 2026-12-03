import type { WorkflowStep } from 'cloudflare:workers';
import {
  exportBackupStep,
  readCompletedBackup,
  verifyBackupSource,
} from './d1-export';
import {
  backupCron,
  backupSource,
  jstBackupDay,
  type BackupBindings,
  type BackupRequest,
} from './settings';

export async function scheduleBackup(
  controller: Pick<ScheduledController, 'cron' | 'scheduledTime'>,
  env: {
    BACKUP_WORKFLOW: Pick<BackupBindings['BACKUP_WORKFLOW'], 'createBatch'>;
  },
) {
  if (controller.cron !== backupCron) return;
  const day = jstBackupDay(controller.scheduledTime);
  const id = `d1-${day}`;
  const result = await env.BACKUP_WORKFLOW.createBatch({
    instances: [{ id, params: { scheduledTime: controller.scheduledTime } }],
  }).catch(() => null);
  if (!Array.isArray(result?.created) || !Array.isArray(result.errors))
    throw new Error('D1 backup workflow was not started');
  if (
    result.created.length === 1 &&
    result.created[0].id === id &&
    result.errors.length === 0
  )
    return;
  const duplicate = result.errors[0];
  if (
    result.created.length === 0 &&
    result.errors.length === 1 &&
    duplicate?.index === 0 &&
    duplicate.id === id &&
    duplicate.code === 10405
  )
    return;
  throw new Error('D1 backup workflow was not started');
}

export async function runBackup(
  request: BackupRequest,
  env: Omit<BackupBindings, 'BACKUP_WORKFLOW'>,
  step: WorkflowStep,
  clock = Date.now,
) {
  const source = backupSource(env);
  const backupDay = jstBackupDay(request.scheduledTime);
  const key = `d1/${backupDay}.sql`;
  const bucket = env.BACKUP_BUCKET;
  const previous = await step.do(
    'Check existing backup',
    { timeout: '30 seconds' },
    () => readCompletedBackup(bucket, key, source),
  );
  if (previous) return { backupDay, ...previous };

  // A timed-out starting request may already have locked the D1 export.
  const started = await step.do(
    'Start the D1 export',
    { retries: { limit: 0, delay: '1 second' }, timeout: '10 minutes' },
    async () => {
      await verifyBackupSource(source);
      const startedAt = clock();
      if (jstBackupDay(startedAt) !== backupDay)
        throw new Error('D1 backup schedule is stale');
      const progress = await exportBackupStep(source, bucket, key, startedAt);
      return { startedAt, progress };
    },
  );

  let progress = started.progress;
  for (
    let attempt = 1;
    progress.state === 'waiting' && attempt <= 32;
    attempt++
  ) {
    await step.sleep(`Wait for D1 export ${attempt}`, '15 seconds');
    const { bookmark } = progress;
    progress = await step.do(
      `Read D1 export ${attempt}`,
      { retries: { limit: 2, delay: '10 seconds' }, timeout: '10 minutes' },
      () => exportBackupStep(source, bucket, key, started.startedAt, bookmark),
    );
  }
  if (progress.state !== 'complete')
    throw new Error('D1 backup polling timed out');
  return { backupDay, size: progress.size, md5: progress.md5 };
}
