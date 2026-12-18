CREATE TABLE `lunch_image_gc` (
	`image_key` text PRIMARY KEY NOT NULL,
	`orphaned_at` integer NOT NULL,
	`retired_at` integer
);
