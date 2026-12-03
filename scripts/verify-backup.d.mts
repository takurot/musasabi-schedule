type Environment = 'staging' | 'production';

interface BackupResources {
  name: string;
  vars: Record<'D1_ACCOUNT_ID' | 'D1_DATABASE_ID' | 'D1_DATABASE_NAME', string>;
  r2_buckets: { binding: string; bucket_name: string }[];
  workflows: { binding: string; name: string; class_name: string }[];
}

interface BackupRuntime {
  name: string;
  main: string;
  compatibility_date: string;
  workers_dev: boolean;
  preview_urls: boolean;
  routes: unknown[];
  logpush: boolean;
  observability: {
    enabled: boolean;
    logs: { enabled: boolean; invocation_logs: boolean };
    traces: { enabled: boolean };
  };
  triggers: { crons: string[] };
}

export function readTrackedBackupConfig(): Promise<
  BackupRuntime & { env: Record<Environment, BackupResources> }
>;

export function makeBackupConfig(
  target: string,
  tracked: unknown,
): BackupRuntime & BackupResources;
