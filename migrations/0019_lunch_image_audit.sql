CREATE TABLE `lunch_image_audit_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`last_key` text,
	`scheduled_at` integer NOT NULL,
	CONSTRAINT "lunch_image_audit_single_cursor" CHECK("lunch_image_audit_state"."id" = 1)
);
--> statement-breakpoint
CREATE INDEX `event_lunch_menus_image_ref` ON `event_lunch_menus` (`image_key`) WHERE "event_lunch_menus"."image_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `events_lunch_photo_1_ref` ON `events` (`lunch_photo_1_key`) WHERE "events"."lunch_photo_1_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `events_lunch_photo_2_ref` ON `events` (`lunch_photo_2_key`) WHERE "events"."lunch_photo_2_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `lunch_menus_image_ref` ON `lunch_menus` (`image_key`) WHERE "lunch_menus"."image_key" IS NOT NULL;