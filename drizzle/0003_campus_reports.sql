CREATE TABLE IF NOT EXISTS `reports` (`id` text PRIMARY KEY NOT NULL, `owner` text NOT NULL, `data` text NOT NULL, `updated` text NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `report_files` (`id` text PRIMARY KEY NOT NULL, `owner` text NOT NULL, `object_key` text NOT NULL, `name` text NOT NULL, `mime` text NOT NULL, `size` text NOT NULL, `created` text NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `report_access` (`email` text PRIMARY KEY NOT NULL, `name` text NOT NULL, `state` text NOT NULL, `granted_by` text NOT NULL, `updated` text NOT NULL);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `reports_owner_idx` ON `reports` (`owner`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `report_files_owner_idx` ON `report_files` (`owner`);
