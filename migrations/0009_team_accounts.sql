CREATE TABLE `account_team_memberships` (
	`account_id` text NOT NULL,
	`team_id` text NOT NULL,
	`login_id` text NOT NULL,
	PRIMARY KEY(`account_id`, `team_id`),
	FOREIGN KEY (`account_id`) REFERENCES `personal_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`login_id`) REFERENCES `team_logins`(`team_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `account_team_memberships_team` ON `account_team_memberships` (`team_id`,`account_id`);--> statement-breakpoint
CREATE TABLE `personal_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`login_name` text NOT NULL,
	`password_hash` text NOT NULL,
	`salt` text NOT NULL,
	`iterations` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `personal_accounts_login_name_unique` ON `personal_accounts` (`login_name`);--> statement-breakpoint
CREATE TABLE `team_invites` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `team_invites_expiry` ON `team_invites` (`expires_at`);--> statement-breakpoint
ALTER TABLE `sessions` ADD `account_id` text REFERENCES personal_accounts(id);--> statement-breakpoint
CREATE INDEX `sessions_account_login` ON `sessions` (`account_id`,`login_id`);