CREATE TABLE `auth_failures` (
	`key` text PRIMARY KEY NOT NULL,
	`failures` integer NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT "auth_failures_count" CHECK("auth_failures"."failures" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE INDEX `auth_failures_expiry` ON `auth_failures` (`expires_at`);