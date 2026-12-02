CREATE TABLE `event_notifications` (
	`team_id` text NOT NULL,
	`event_id` text NOT NULL,
	`kind` text NOT NULL,
	`source_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`deadline_at` integer,
	PRIMARY KEY(`team_id`, `event_id`, `kind`, `source_key`),
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`event_id`) REFERENCES `events`(`team_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "notifications_kind" CHECK("event_notifications"."kind" IN ('event_created','event_changed','event_cancelled','attendance_due','deadline_reached','carpool_due','lunch_confirmed'))
);
--> statement-breakpoint
CREATE INDEX `notifications_team_created` ON `event_notifications` (`team_id`,`created_at`);