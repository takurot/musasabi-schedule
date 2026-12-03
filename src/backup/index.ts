import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from 'cloudflare:workers';
import type { BackupBindings, BackupRequest } from './settings';
import { runBackup, scheduleBackup } from './workflow';

export class D1Backup extends WorkflowEntrypoint<
  BackupBindings,
  BackupRequest
> {
  async run(event: Readonly<WorkflowEvent<BackupRequest>>, step: WorkflowStep) {
    return runBackup(event.payload, this.env, step);
  }
}

export default {
  async scheduled(controller, env) {
    await scheduleBackup(controller, env);
  },
} satisfies ExportedHandler<BackupBindings>;
