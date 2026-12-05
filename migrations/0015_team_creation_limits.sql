CREATE TABLE `team_creation_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`attempts` integer NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT "team_creation_attempts" CHECK("team_creation_limits"."attempts" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE INDEX `team_creation_expiry` ON `team_creation_limits` (`expires_at`);