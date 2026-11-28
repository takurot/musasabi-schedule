ALTER TABLE `audit_logs` ADD `operation_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `audit_logs_operation_key` ON `audit_logs` (`team_id`,`login_id`,`operation_key`);