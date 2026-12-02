ALTER TABLE `event_lunch_menus` ADD `price_yen` integer;--> statement-breakpoint
ALTER TABLE `event_lunch_menus` ADD `description` text;--> statement-breakpoint
ALTER TABLE `event_lunch_menus` ADD `image_key` text;--> statement-breakpoint
ALTER TABLE `event_lunch_menus` ADD `enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `lunch_menus` ADD `price_yen` integer;--> statement-breakpoint
ALTER TABLE `lunch_menus` ADD `description` text;--> statement-breakpoint
ALTER TABLE `lunch_menus` ADD `image_key` text;--> statement-breakpoint
ALTER TABLE `lunch_menus` ADD `enabled` integer DEFAULT true NOT NULL;