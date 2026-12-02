CREATE TABLE `event_recurrences` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`frequency` text NOT NULL,
	`weekdays` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "event_recurrences_frequency" CHECK("event_recurrences"."frequency" IN ('weekly','biweekly','monthly')),
	CONSTRAINT "event_recurrences_dates" CHECK("event_recurrences"."start_date" <= "event_recurrences"."end_date")
);
--> statement-breakpoint
ALTER TABLE `events` ADD `recurrence_id` text REFERENCES event_recurrences(id);--> statement-breakpoint
CREATE INDEX `events_team_recurrence_date` ON `events` (`team_id`,`recurrence_id`,`event_date`);