CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`login_id` text NOT NULL,
	`operator_name` text,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`before_json` text,
	`after_json` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`team_id`,`login_id`) REFERENCES `team_logins`(`team_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `audit_logs_team_created` ON `audit_logs` (`team_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_team_entity` ON `audit_logs` (`team_id`,`entity_type`,`entity_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id_hash` text PRIMARY KEY NOT NULL,
	`login_id` text NOT NULL,
	`last_used_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`login_id`) REFERENCES `team_logins`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sessions_login` ON `sessions` (`login_id`);--> statement-breakpoint
CREATE INDEX `sessions_last_used_at` ON `sessions` (`last_used_at`);--> statement-breakpoint
CREATE TABLE `team_logins` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`role` text NOT NULL,
	`login_name` text NOT NULL,
	`password_hash` text NOT NULL,
	`salt` text NOT NULL,
	`iterations` integer NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "team_logins_role" CHECK("team_logins"."role" IN ('admin','general')),
	CONSTRAINT "team_logins_iterations" CHECK(typeof("team_logins"."iterations") = 'integer' AND "team_logins"."iterations" BETWEEN 1 AND 9007199254740991)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_logins_login_name` ON `team_logins` (`login_name`);--> statement-breakpoint
CREATE UNIQUE INDEX `team_logins_team_role` ON `team_logins` (`team_id`,`role`);--> statement-breakpoint
CREATE UNIQUE INDEX `team_logins_team_id` ON `team_logins` (`team_id`,`id`);--> statement-breakpoint
CREATE TABLE `team_settings` (
	`team_id` text PRIMARY KEY NOT NULL,
	`member_name_display` text DEFAULT 'full_name' NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "team_settings_member_name_display" CHECK("team_settings"."member_name_display" IN ('full_name','last_name'))
);
