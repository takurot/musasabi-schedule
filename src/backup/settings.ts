import type { BackupSource } from './d1-export';

export const backupCron = '0 18 * * *';
export type BackupRequest = { scheduledTime: number };
export type BackupBindings = {
  D1_ACCOUNT_ID: string;
  D1_DATABASE_ID: string;
  D1_DATABASE_NAME: string;
  D1_BACKUP_API_TOKEN?: string;
  BACKUP_BUCKET: R2Bucket;
  BACKUP_WORKFLOW: Workflow<BackupRequest>;
};

type SourceBindings = Omit<BackupBindings, 'BACKUP_WORKFLOW'>;

export function backupSource(env: SourceBindings): BackupSource {
  const {
    D1_ACCOUNT_ID: accountId,
    D1_DATABASE_ID: databaseId,
    D1_DATABASE_NAME: databaseName,
    D1_BACKUP_API_TOKEN: token,
  } = env;
  if (
    !/^(?!0+$)[a-f0-9]{32}$/.test(accountId) ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(databaseId) ||
    databaseId === '00000000-0000-0000-0000-000000000000' ||
    !/^musasabi-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(databaseName) ||
    databaseName.length > 63 ||
    !token ||
    /[\s\p{Cc}]/u.test(token)
  ) {
    throw new Error('Invalid D1 backup configuration');
  }
  return { accountId, databaseId, databaseName, token };
}

export function jstBackupDay(time: number) {
  const date = new Date(time + 9 * 60 * 60 * 1000);
  if (
    !Number.isSafeInteger(time) ||
    time <= 0 ||
    !(date.getUTCFullYear() <= 9999)
  )
    throw new Error('Invalid D1 backup schedule');
  return date.toISOString().slice(0, 10);
}
