CREATE TABLE `__new_event_lunch_menus` (
	`team_id` text NOT NULL,
	`event_id` text NOT NULL,
	`menu_number` integer NOT NULL,
	`name` text,
	`price_yen` integer,
	`description` text,
	`image_key` text,
	`enabled` integer DEFAULT true NOT NULL,
	PRIMARY KEY(`event_id`, `menu_number`),
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`event_id`) REFERENCES `events`(`team_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "event_lunch_menus_number" CHECK(typeof("__new_event_lunch_menus"."menu_number") = 'integer' AND "__new_event_lunch_menus"."menu_number" BETWEEN 1 AND 7)
);
--> statement-breakpoint
INSERT INTO `__new_event_lunch_menus`("team_id", "event_id", "menu_number", "name", "price_yen", "description", "image_key", "enabled") SELECT "team_id", "event_id", "menu_number", "name", "price_yen", "description", "image_key", "enabled" FROM `event_lunch_menus` ORDER BY rowid;--> statement-breakpoint
DROP TABLE `event_lunch_menus`;--> statement-breakpoint
ALTER TABLE `__new_event_lunch_menus` RENAME TO `event_lunch_menus`;--> statement-breakpoint
CREATE TABLE `__new_event_participants` (
	`team_id` text NOT NULL,
	`event_id` text NOT NULL,
	`member_id` text NOT NULL,
	`attendance` text DEFAULT 'unanswered' NOT NULL,
	`carpool` text DEFAULT 'unanswered' NOT NULL,
	`lunch_type` integer DEFAULT 0 NOT NULL,
	`lunch_quantity` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`excluded_at` text,
	`updated_by_name` text,
	`updated_by_role` text,
	`updated_at` text,
	PRIMARY KEY(`event_id`, `member_id`),
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`event_id`) REFERENCES `events`(`team_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`member_id`) REFERENCES `members`(`team_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "participants_attendance_check" CHECK("__new_event_participants"."attendance" IN ('unanswered','present','absent')),
	CONSTRAINT "participants_carpool_check" CHECK("__new_event_participants"."carpool" IN ('unanswered','required','not_required')),
	CONSTRAINT "participants_lunch_check" CHECK(typeof("__new_event_participants"."lunch_type") = 'integer' AND "__new_event_participants"."lunch_type" BETWEEN 0 AND 7),
	CONSTRAINT "participants_lunch_quantity" CHECK("__new_event_participants"."lunch_quantity" IS NULL OR (typeof("__new_event_participants"."lunch_quantity") = 'integer' AND "__new_event_participants"."lunch_quantity" BETWEEN 1 AND 10)),
	CONSTRAINT "participants_version" CHECK(typeof("__new_event_participants"."version") = 'integer' AND "__new_event_participants"."version" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "participants_role" CHECK("__new_event_participants"."updated_by_role" IN ('admin','general')),
	CONSTRAINT "participants_initial_options" CHECK("__new_event_participants"."attendance" = 'present' OR ("__new_event_participants"."carpool" = 'unanswered' AND "__new_event_participants"."lunch_type" = 0))
);
--> statement-breakpoint
INSERT INTO `__new_event_participants`("team_id", "event_id", "member_id", "attendance", "carpool", "lunch_type", "lunch_quantity", "version", "excluded_at", "updated_by_name", "updated_by_role", "updated_at") SELECT "team_id", "event_id", "member_id", "attendance", "carpool", "lunch_type", "lunch_quantity", "version", "excluded_at", "updated_by_name", "updated_by_role", "updated_at" FROM `event_participants` ORDER BY rowid;--> statement-breakpoint
DROP TABLE `event_participants`;--> statement-breakpoint
ALTER TABLE `__new_event_participants` RENAME TO `event_participants`;--> statement-breakpoint
CREATE INDEX `participants_attendance` ON `event_participants` (`team_id`,`event_id`,`attendance`);--> statement-breakpoint
CREATE INDEX `participants_carpool` ON `event_participants` (`team_id`,`event_id`,`carpool`);--> statement-breakpoint
CREATE INDEX `participants_lunch` ON `event_participants` (`team_id`,`event_id`,`lunch_type`);--> statement-breakpoint
CREATE INDEX `participants_member` ON `event_participants` (`team_id`,`member_id`);--> statement-breakpoint
ALTER TABLE `events` ADD `lunch_menu_custom` integer DEFAULT false NOT NULL;