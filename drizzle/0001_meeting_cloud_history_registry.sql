CREATE TABLE `meeting_archive_folders` (
	`owner_id` text NOT NULL,
	`meeting_key` text NOT NULL,
	`folder_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `meeting_key`)
);
--> statement-breakpoint
CREATE TABLE `meeting_number_reservations` (
	`owner_id` text NOT NULL,
	`source_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request_json` text NOT NULL,
	`reference` text NOT NULL,
	`status` text NOT NULL,
	`row_json` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `source_id`, `idempotency_key`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `meeting_number_reservation_reference_unique` ON `meeting_number_reservations` (`owner_id`,`source_id`,`reference`);--> statement-breakpoint
CREATE TABLE `meeting_registry_locks` (
	`owner_id` text NOT NULL,
	`source_id` text NOT NULL,
	`lock_token` text NOT NULL,
	`lock_until` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `source_id`)
);
--> statement-breakpoint
CREATE TABLE `meeting_registry_sources` (
	`owner_id` text NOT NULL,
	`source_id` text NOT NULL,
	`spreadsheet_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `source_id`)
);
