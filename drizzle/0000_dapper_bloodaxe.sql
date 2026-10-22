CREATE TABLE `google_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`account` text NOT NULL,
	`access_token_ciphertext` text NOT NULL,
	`refresh_token_ciphertext` text,
	`expires_at` integer NOT NULL,
	`scopes` text NOT NULL,
	`status` text DEFAULT 'connected' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `google_dispatch_roots` (
	`owner_id` text PRIMARY KEY NOT NULL,
	`folder_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `google_oauth_states` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`state_hash` text NOT NULL,
	`nonce_hash` text NOT NULL,
	`verifier_ciphertext` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `google_oauth_states_state_hash_unique` ON `google_oauth_states` (`state_hash`);--> statement-breakpoint
CREATE TABLE `meeting_dispatch_jobs` (
	`owner_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`status` text NOT NULL,
	`plan_json` text,
	`files_json` text,
	`folder_id` text,
	`root_folder_id` text,
	`folder_url` text,
	`message_id` text,
	`error_code` text,
	`lock_token` text,
	`lock_until` integer,
	`created_at` integer,
	`updated_at` integer,
	`sent_at` integer,
	PRIMARY KEY(`owner_id`, `fingerprint`)
);
