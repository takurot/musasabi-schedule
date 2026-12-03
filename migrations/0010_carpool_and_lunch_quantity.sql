CREATE TABLE `event_carpool_plans` (
	`team_id` text NOT NULL,
	`event_id` text NOT NULL,
	`input` text,
	PRIMARY KEY(`team_id`, `event_id`),
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`,`event_id`) REFERENCES `events`(`team_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `event_participants` ADD COLUMN `lunch_quantity` INTEGER
  CONSTRAINT participants_lunch_quantity CHECK (
    lunch_quantity IS NULL OR (typeof(lunch_quantity) = 'integer' AND lunch_quantity BETWEEN 1 AND 10)
  );
