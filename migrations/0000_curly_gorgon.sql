CREATE TABLE `event_lunch_menus` (
	`team_id` text NOT NULL,
	`event_id` text NOT NULL,
	`menu_number` integer NOT NULL,
	`name` text,
	PRIMARY KEY(`event_id`, `menu_number`),
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`event_id`) REFERENCES `events`(`team_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`menu_number`) REFERENCES `lunch_menus`(`team_id`,`menu_number`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `event_participants` (
	`team_id` text NOT NULL,
	`event_id` text NOT NULL,
	`member_id` text NOT NULL,
	`attendance` text DEFAULT 'unanswered' NOT NULL,
	`carpool` text DEFAULT 'unanswered' NOT NULL,
	`lunch_type` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`excluded_at` text,
	`updated_by_name` text,
	`updated_by_role` text,
	`updated_at` text,
	PRIMARY KEY(`event_id`, `member_id`),
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`event_id`) REFERENCES `events`(`team_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`member_id`) REFERENCES `members`(`team_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "participants_attendance_check" CHECK("event_participants"."attendance" IN ('unanswered','present','absent')),
	CONSTRAINT "participants_carpool_check" CHECK("event_participants"."carpool" IN ('unanswered','required','not_required')),
	CONSTRAINT "participants_lunch_check" CHECK(typeof("event_participants"."lunch_type") = 'integer' AND "event_participants"."lunch_type" BETWEEN 0 AND 5),
	CONSTRAINT "participants_version" CHECK(typeof("event_participants"."version") = 'integer' AND "event_participants"."version" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "participants_role" CHECK("event_participants"."updated_by_role" IN ('admin','general')),
	CONSTRAINT "participants_initial_options" CHECK("event_participants"."attendance" = 'present' OR ("event_participants"."carpool" = 'unanswered' AND "event_participants"."lunch_type" = 0))
);
--> statement-breakpoint
CREATE INDEX `participants_attendance` ON `event_participants` (`team_id`,`event_id`,`attendance`);--> statement-breakpoint
CREATE INDEX `participants_carpool` ON `event_participants` (`team_id`,`event_id`,`carpool`);--> statement-breakpoint
CREATE INDEX `participants_lunch` ON `event_participants` (`team_id`,`event_id`,`lunch_type`);--> statement-breakpoint
CREATE INDEX `participants_member` ON `event_participants` (`team_id`,`member_id`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`title` text NOT NULL,
	`event_type` text NOT NULL,
	`event_date` text NOT NULL,
	`meeting_time` text,
	`start_time` text,
	`end_time` text,
	`location` text,
	`map_url` text,
	`opponent` text,
	`description` text,
	`response_deadline` text,
	`carpool_enabled` integer DEFAULT true NOT NULL,
	`lunch_enabled` integer DEFAULT true NOT NULL,
	`target_type` text DEFAULT 'all' NOT NULL,
	`target_filter` text,
	`status` text DEFAULT 'scheduled' NOT NULL,
	`created_by` text DEFAULT 'seed' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "events_date" CHECK("events"."event_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "events_meeting_time" CHECK("events"."meeting_time" GLOB '[0-9][0-9]:[0-9][0-9]'),
	CONSTRAINT "events_start_time" CHECK("events"."start_time" GLOB '[0-9][0-9]:[0-9][0-9]'),
	CONSTRAINT "events_end_time" CHECK("events"."end_time" GLOB '[0-9][0-9]:[0-9][0-9]'),
	CONSTRAINT "events_deadline" CHECK("events"."response_deadline" GLOB '????-??-??T??:??:??*Z' AND julianday("events"."response_deadline") IS NOT NULL OR "events"."response_deadline" IS NULL),
	CONSTRAINT "events_flags" CHECK("events"."carpool_enabled" IN (0,1) AND "events"."lunch_enabled" IN (0,1)),
	CONSTRAINT "events_status" CHECK("events"."status" IN ('scheduled','cancelled')),
	CONSTRAINT "events_target_type" CHECK("events"."target_type" IN ('all','grades','groups','members'))
);
--> statement-breakpoint
CREATE INDEX `events_team_date` ON `events` (`team_id`,`event_date`);--> statement-breakpoint
CREATE INDEX `events_team_deleted` ON `events` (`team_id`,`deleted_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `events_team_id` ON `events` (`team_id`,`id`);--> statement-breakpoint
CREATE TABLE `lunch_menus` (
	`team_id` text NOT NULL,
	`menu_number` integer NOT NULL,
	`name` text,
	PRIMARY KEY(`team_id`, `menu_number`),
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "lunch_menus_number" CHECK(typeof("lunch_menus"."menu_number") = 'integer' AND "lunch_menus"."menu_number" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`last_name` text NOT NULL,
	`first_name` text NOT NULL,
	`furigana` text,
	`grade` integer NOT NULL,
	`group_name` text,
	`status` text DEFAULT 'active' NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "members_grade" CHECK(typeof("members"."grade") = 'integer' AND "members"."grade" BETWEEN 1 AND 6),
	CONSTRAINT "members_status" CHECK("members"."status" IN ('active','inactive','withdrawn','graduated'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `members_team_id` ON `members` (`team_id`,`id`);--> statement-breakpoint
CREATE TABLE `teams` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
