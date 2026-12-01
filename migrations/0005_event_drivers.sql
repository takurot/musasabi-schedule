CREATE TABLE `event_drivers` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`event_id` text NOT NULL,
	`display_name` text NOT NULL,
	`seats` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`cancelled_at` text,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`event_id`) REFERENCES `events`(`team_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "event_drivers_name" CHECK(length(trim("event_drivers"."display_name")) BETWEEN 1 AND 60),
	CONSTRAINT "event_drivers_seats" CHECK(typeof("event_drivers"."seats") = 'integer' AND "event_drivers"."seats" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "event_drivers_version" CHECK(typeof("event_drivers"."version") = 'integer' AND "event_drivers"."version" BETWEEN 1 AND 9007199254740991)
);
--> statement-breakpoint
CREATE INDEX `event_drivers_event` ON `event_drivers` (`team_id`,`event_id`,`cancelled_at`);