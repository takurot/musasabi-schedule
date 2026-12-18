CREATE TABLE `team_owners` (
	`team_id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	FOREIGN KEY (`account_id`,`team_id`) REFERENCES `account_team_memberships`(`account_id`,`team_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `account_team_memberships` ADD `revision` text DEFAULT '' NOT NULL;